import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Request} from 'express';
import {
  ConfigurationError,
  getSanitizedConfigSummary,
  loadOriginZeroConfig,
  type OriginZeroConfig,
} from './server/config/env.ts';
import {IntelligenceEngine, mapRetrievalErrorToHttp} from './server/intelligence/routerEngine.ts';
import {logStructured, telemetryStore} from './server/observability/telemetry.ts';
import {AuthRegistry, createAuthMiddleware} from './server/security/auth.ts';
import {TenantRateLimiter} from './server/security/rateLimiter.ts';
import {ResendEmailService} from './server/email/resendService.ts';
import {
  CacheInvalidateSchema,
  CreateApiKeySchema,
  EmailTestRequestSchema,
  RetrieveRequestSchema,
  type TenantContext,
  WaitlistRequestSchema,
} from './server/types.ts';
import {checkDatabaseHealth, createDatabaseBackup} from './server/db/maintenance.ts';
import {persistentDb} from './server/db/persistentDb.ts';
import {createRegistryRouter} from './server/registry/routes.ts';
import {createBenchmarkRouter} from './server/benchmark/routes.ts';
import {SourceIntelligenceRegistry} from './server/registry/service.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = fs.existsSync(path.resolve(__dirname, 'dist'))
  ? __dirname
  : path.resolve(__dirname, '..');
const waitlistSubmissions: Array<{email: string; workload: string; volume: string; submittedAt: string}> = [];

type RequestWithTenant = Request & {tenant?: TenantContext};

export async function createOriginZeroApp(options: {
  config?: OriginZeroConfig;
  allowLoopbackForTests?: boolean;
  skipVite?: boolean;
  enableRegistryScheduler?: boolean;
} = {}) {
  const config = options.config ?? loadOriginZeroConfig();
  if (config.isProduction && config.auth.adminKey && config.auth.adminKey.trim().length < 16) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_ADMIN_KEY must be at least 16 characters in production mode.'
    );
  }
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline HTTP security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    if (config.isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Strict CORS allowlist on /api/* (never wildcard on authenticated API endpoints)
  const allowedCorsOrigins = new Set(config.security.corsAllowedOrigins);
  app.use('/api', (req, res, next) => {
    const reqOrigin = req.header('origin');
    if (!reqOrigin) {
      return next();
    }

    res.setHeader('Vary', 'Origin');
    let parsedOrigin: string | null = null;
    try {
      parsedOrigin = new URL(reqOrigin).origin;
    } catch {
      parsedOrigin = null;
    }

    const hostHeader = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();
    const protoHeader = (req.header('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    const selfOrigin = hostHeader ? `${protoHeader}://${hostHeader}` : null;
    const isSameHost = Boolean(parsedOrigin && selfOrigin && parsedOrigin === selfOrigin);
    const isExplicitlyAllowed = Boolean(parsedOrigin && allowedCorsOrigins.has(parsedOrigin));

    if (isExplicitlyAllowed || isSameHost) {
      res.setHeader('Access-Control-Allow-Origin', parsedOrigin!);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-API-Key, X-OriginZero-Preview'
      );
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      return next();
    }

    if (req.method === 'OPTIONS') {
      return res.status(403).json({
        error: 'Origin not allowed by CORS policy.',
        code: 'CORS_FORBIDDEN',
      });
    }
    return next();
  });

  app.use(express.json({limit: '64kb'}));
  app.use((err: unknown, _req: Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as {status?: number}).status === 400) {
      return res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
      });
    }
    return next(err);
  });

  const emailService = new ResendEmailService(config);
  const authRegistry = new AuthRegistry(config.auth);
  const tenantRateLimiter = new TenantRateLimiter(config.auth.tenantRateLimitPerMin);
  const registry = new SourceIntelligenceRegistry({
    enabled: process.env.ORIGINZERO_REGISTRY_ENABLED !== 'false',
    schedulerEnabled: Boolean(options.enableRegistryScheduler),
    ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
  });
  const engine = new IntelligenceEngine({config, registry});
  const requireTenantAuth = createAuthMiddleware(authRegistry, {
    allowAnonymousPreviewFallback: config.auth.allowAnonymousPreviewFallback,
  });
  const requireRegistryAuth = createAuthMiddleware(authRegistry, {
    allowAnonymousPreviewFallback: false,
  });

  app.get('/api/health', (_req, res) => {
    const cacheBackend = engine.ghost.getBackendMode();
    const browserMode = engine.browserRenderer.mode;
    res.json({
      status: 'ok',
      engine: 'originzero-v2',
      environment: config.environment,
      cacheBackend,
      browserMode,
      layers: {
        ghost: 'operational',
        lite: 'operational',
        edge: 'operational',
        live: browserMode === 'disabled' ? 'disabled' : 'operational',
      },
      auth: {
        requireApiKey: config.auth.requireApiKey,
        adminConfigured: authRegistry.hasAdminConfigured(),
      },
    });
  });

  // Issues an isolated, short-lived preview session token for interactive browser users.
  app.post('/api/auth/session', (_req, res) => {
    if (config.auth.requireApiKey) {
      return res.status(403).json({
        error: 'Preview sessions are disabled when ORIGINZERO_REQUIRE_API_KEY=true.',
        code: 'FORBIDDEN',
      });
    }
    const session = authRegistry.issuePreviewSessionToken();
    return res.status(201).json(session);
  });

  // Issues a scoped tenant API key (requires admin key when ORIGINZERO_ADMIN_KEY is configured or in production).
  app.post('/api/keys', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant;
    if (config.isProduction || authRegistry.hasAdminConfigured()) {
      if (!authRegistry.hasAdminConfigured()) {
        return res.status(403).json({
          error: 'Admin API key is not configured on this server.',
          code: 'FORBIDDEN',
        });
      }
      if (tenant?.authMode !== 'admin_key') {
        return res.status(403).json({
          error: 'Admin API key required to mint new tenant keys.',
          code: 'FORBIDDEN',
        });
      }
    } else if (!tenant || (tenant.authMode !== 'preview_session' && tenant.authMode !== 'api_key')) {
      return res.status(401).json({
        error: 'Authentication required to create API keys.',
        code: 'UNAUTHORIZED',
      });
    }
    const parsed = CreateApiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid key request.',
        code: 'VALIDATION_ERROR',
      });
    }
    const issued = authRegistry.issueTenantApiKey(parsed.data.label);
    logStructured('info', 'api_key_issued', {tenantId: issued.tenantId, label: issued.label});
    return res.status(201).json(issued);
  });


  app.get('/api/keys', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const all = authRegistry.listKeySummaries();
    const keys =
      tenant.authMode === 'admin_key'
        ? all
        : all.filter((k) => k.tenantId === tenant.tenantId);
    // Never return keyHash or raw secrets.
    return res.json({
      tenantId: tenant.tenantId,
      authMode: tenant.authMode,
      keys: keys.map((k) => ({
        tenantId: k.tenantId,
        keyPrefix: k.keyPrefix,
        label: k.label,
        isAdmin: k.isAdmin,
        isRevoked: k.isRevoked,
        concurrencyLimit: k.concurrencyLimit,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt,
      })),
    });
  });

  app.get('/api/usage', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const rows =
      tenant.authMode === 'admin_key' && typeof req.query.tenantId === 'string'
        ? persistentDb.getUsageStatistics(req.query.tenantId)
        : persistentDb.getUsageStatistics(tenant.tenantId);
    const totals = rows.reduce(
      (acc, r) => {
        acc.requestsCount += r.requestsCount || 0;
        acc.cacheHitsCount += r.cacheHitsCount || 0;
        acc.costUnitsSum += r.costUnitsSum || 0;
        acc.failedCount += r.failedCount || 0;
        return acc;
      },
      {requestsCount: 0, cacheHitsCount: 0, costUnitsSum: 0, failedCount: 0}
    );
    return res.json({tenantId: tenant.tenantId, days: rows, totals});
  });

  app.post('/api/retrieve', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = RetrieveRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid retrieval payload.',
        code: 'VALIDATION_ERROR',
        retryable: false,
      });
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };
    res.on('close', onClose);

    try {
      const rate = tenantRateLimiter.check(tenant.tenantId);
      res.set('X-RateLimit-Limit', String(rate.limit));
      res.set('X-RateLimit-Remaining', String(rate.remaining));
      res.set('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Tenant rate limit exceeded. Retry after the reset window.',
          code: 'RATE_LIMITED',
          retryable: true,
        });
      }

      const result = await engine.retrieve({
        tenantId: tenant.tenantId,
        tenantConcurrencyLimit: tenant.concurrencyLimit,
        url: parsed.data.url,
        policy: parsed.data.policy,
        bypassCache: parsed.data.bypassCache,
        allowBrowser: parsed.data.allowBrowser,
        maxAgeSeconds: parsed.data.maxAgeSeconds,
        signal: abortController.signal,
        ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
      });

      res.set('X-OriginZero-Request-Id', result.requestId);
      res.set('X-OriginZero-Trace-Id', result.traceId);
      res.set('X-OriginZero-Layer', result.selectedLayer);
      res.set('X-OriginZero-Cache', result.cacheStatus);
      return res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      const mapped = mapRetrievalErrorToHttp(err);
      logStructured('warn', 'retrieval_error', {
        tenantId: tenant.tenantId,
        code: mapped.code,
        status: mapped.status,
      });
      return res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    } finally {
      res.off('close', onClose);
    }
  });

  app.get('/api/cache/stats', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    return res.json(engine.ghost.getStats(tenant.tenantId));
  });

  app.post('/api/cache/invalidate', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = CacheInvalidateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({error: 'Invalid cache invalidation request.', code: 'VALIDATION_ERROR'});
    }

    const removed = await engine.ghost.invalidate(
      tenant.tenantId,
      parsed.data.all ? undefined : parsed.data.url
    );
    return res.json({
      ok: true,
      tenantId: tenant.tenantId,
      removed,
      stats: engine.ghost.getStats(tenant.tenantId),
    });
  });

  app.get('/api/metrics', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const summary = telemetryStore.getSummary(
      tenant.authMode === 'admin_key' ? undefined : tenant.tenantId
    );
    return res.json({
      tenantId: tenant.tenantId,
      cache: engine.ghost.getStats(tenant.tenantId),
      telemetry: summary,
    });
  });

  app.get('/api/history', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    try {
      const stmt = (persistentDb as any).db.prepare(
        'SELECT * FROM retrieval_history WHERE tenant_id = ? ORDER BY timestamp DESC LIMIT 25'
      );
      const rows = stmt.all(tenant.tenantId) as any[];
      return res.json({
        tenantId: tenant.tenantId,
        history: rows.map((r) => ({
          requestId: r.request_id,
          url: r.hostname,
          layer: r.layer,
          cacheStatus: r.cache_status,
          latencyMs: r.latency_ms,
          qualityScore: r.quality_score,
          timestamp: r.timestamp,
        })),
      });
    } catch {
      return res.json({tenantId: tenant.tenantId, history: []});
    }
  });

  app.post('/api/keys/revoke', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const body = (req.body || {}) as {apiKey?: unknown; tenantId?: unknown};
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const targetTenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';

    if (!apiKey && !targetTenantId) {
      return res.status(400).json({
        error: 'Provide apiKey or tenantId for revocation.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (apiKey) {
      const outcome = authRegistry.revokeApiKeyForTenant(apiKey, tenant);
      if (outcome.forbidden) {
        return res.status(403).json({
          error: 'Cannot revoke an API key belonging to another tenant.',
          code: 'FORBIDDEN',
        });
      }
      return res.json({ok: true, revoked: outcome.revoked});
    }

    const outcome = authRegistry.revokeApiKeysForTenantId(targetTenantId, tenant);
    if (outcome.forbidden) {
      return res.status(403).json({
        error: 'Cannot revoke an API key belonging to another tenant or root admin.',
        code: 'FORBIDDEN',
      });
    }
    return res.json({ok: true, revoked: outcome.revoked, tenantId: targetTenantId});
  });

  app.get('/api/db/health', requireTenantAuth, (_req, res) => {
    return res.json(checkDatabaseHealth());
  });

  app.post('/api/db/backup', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if ((config.isProduction || authRegistry.hasAdminConfigured()) && tenant.authMode !== 'admin_key') {
      return res.status(403).json({
        error: 'Admin API key required to trigger database backups.',
        code: 'FORBIDDEN',
      });
    }
    const result = createDatabaseBackup();
    return res.json(result);
  });

  app.post('/api/benchmark', requireTenantAuth, async (req, res) => {
    const parsedUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const targetUrl = parsedUrl || 'https://example.com';
    const tenant = (req as RequestWithTenant).tenant!;

    const startTime = performance.now();
    try {
      const result = await engine.retrieve({
        tenantId: tenant.tenantId,
        tenantConcurrencyLimit: tenant.concurrencyLimit,
        url: targetUrl,
        policy: 'balanced',
        bypassCache: false,
        allowBrowser: true,
        ssrfOptions: options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
      });

      const totalMs = Math.max(1, Math.round(performance.now() - startTime));
      const isHttpOk = (result.httpStatus >= 200 && result.httpStatus < 300) || result.httpStatus === 304;
      const isSuccess = isHttpOk && result.decision.resultStatus === 'success';

      return res.json({
        url: targetUrl,
        measured: true,
        sampleCount: 1,
        results: [
          {
            engine: 'OriginZero Auto (Hybrid)',
            success: isSuccess,
            httpStatus: result.httpStatus,
            resultStatus: result.decision.resultStatus,
            p50LatencyMs: totalMs,
            p95LatencyMs: totalMs,
            qualityScore: result.qualityScore,
            freshness: result.cacheStatus === 'HIT' ? 'Cached' : 'Real-time',
            browserFallbackFreq: result.fallbackUsed ? '100%' : '0%',
            resourceConsumption: `Adaptive (${result.selectedLayer})`,
          },
        ],
      });
    } catch (err) {
      const mapped = mapRetrievalErrorToHttp(err);
      return res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
        retryable: mapped.retryable,
      });
    }
  });

  app.post('/api/waitlist', async (req, res) => {
    const parsed = WaitlistRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid submission fields.',
        code: 'VALIDATION_ERROR',
      });
    }

    const record = {
      email: parsed.data.email,
      workload: parsed.data.workload,
      volume: parsed.data.volume,
      submittedAt: new Date().toISOString(),
    };
    waitlistSubmissions.push(record);
    try {
      persistentDb.saveWaitlist(record);
    } catch (dbErr) {
      logStructured('warn', 'waitlist_db_persist_failed', {
        error: dbErr instanceof Error ? dbErr.message : 'Unknown DB error',
      });
    }

    let emailQueued = false;
    if (emailService.isConfigured()) {
      try {
        const mail = await emailService.sendWaitlistWelcomeEmail({
          email: record.email,
          workload: record.workload,
          volume: record.volume,
          submittedAt: record.submittedAt,
        });
        emailQueued = mail.sent;
        if (!mail.sent) {
          logStructured('warn', 'waitlist_email_not_sent', {reason: mail.reason || 'unknown'});
        }
      } catch (mailErr) {
        logStructured('warn', 'waitlist_email_failed', {
          error: mailErr instanceof Error ? mailErr.message : 'Unknown mail error',
        });
      }
    }

    return res.status(201).json({ok: true, submission: record, emailQueued});
  });

  app.get('/api/email/status', requireTenantAuth, (_req, res) => {
    return res.json(emailService.getStatus());
  });

  app.post('/api/email/test', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if ((config.isProduction || authRegistry.hasAdminConfigured()) && tenant.authMode !== 'admin_key') {
      return res.status(403).json({
        error: 'Admin API key required to send test transactional emails.',
        code: 'FORBIDDEN',
      });
    }

    const parsed = EmailTestRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid email test payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    const result = await emailService.sendTestEmail(parsed.data);
    if (!result.sent) {
      return res.status(result.statusCode || 503).json({
        ok: false,
        sent: false,
        error: result.reason || 'Email delivery unavailable.',
        code: result.statusCode === 503 ? 'EMAIL_UNCONFIGURED' : 'EMAIL_SEND_FAILED',
      });
    }
    return res.json({ok: true, sent: true, id: result.id});
  });

  app.use(
    '/api/registry',
    requireRegistryAuth,
    createRegistryRouter({
      registry,
      allowLoopbackForTests: options.allowLoopbackForTests,
    })
  );

  app.use(
    '/api/benchmarks',
    requireTenantAuth,
    createBenchmarkRouter(engine)
  );

  if (!options.skipVite) {
    if (!config.isProduction) {
      app.get('/@vite/client', (_req, res) => {
        res.set({
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        });
        res.type('application/javascript').send(`import "/@vite/env";
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(id) {
  return id;
}
export class ErrorOverlay {}
`);
      });

      let viteMiddlewaresPromise: Promise<express.RequestHandler> | null = null;
      const getViteMiddlewares = () => {
        if (!viteMiddlewaresPromise) {
          viteMiddlewaresPromise = import('vite')
            .then(async ({createServer: createViteServer}) => {
              const vite = await createViteServer({
                server: {
                  middlewareMode: true,
                  allowedHosts: true,
                  hmr: false,
                  ws: false,
                  watch: config.server.disableHmr ? null : undefined,
                },
                appType: 'spa',
              });
              return vite.middlewares as unknown as express.RequestHandler;
            })
            .catch((err) => {
              viteMiddlewaresPromise = null;
              throw err;
            });
        }
        return viteMiddlewaresPromise;
      };

      getViteMiddlewares().catch((err) => {
        console.error('Failed to initialize Vite middleware:', err);
      });

      app.use(async (req, res, next) => {
        try {
          const middlewares = await getViteMiddlewares();
          middlewares(req, res, next);
        } catch (err) {
          next(err);
        }
      });
    } else {
      const distPath = path.resolve(projectRoot, 'dist');
      app.use(express.static(distPath, {index: false}));
      app.get('*', (_req, res) => {
        res.set({
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        });
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return {app, engine, authRegistry, registry, config};
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  try {
    const {bootstrapRuntimeSecrets} = await import('./server/config/secretsManager.ts');
    await bootstrapRuntimeSecrets();
    const bootConfig = loadOriginZeroConfig();
    createOriginZeroApp({
      config: bootConfig,
      enableRegistryScheduler: process.env.ORIGINZERO_REGISTRY_SCHEDULER_ENABLED !== 'false',
    })
      .then(({app, engine, config}) => {
        const server = app.listen(config.server.port, '0.0.0.0', () => {
          const summary = getSanitizedConfigSummary(config, {
            cacheBackend: engine.ghost.getBackendMode(),
            browserMode: engine.browserRenderer.mode,
          });
          logStructured('info', 'originzero_startup', summary);
          if (config.isProduction && !config.auth.adminKey) {
            logStructured('warn', 'originzero_production_no_admin_key', {
              note: 'ORIGINZERO_ADMIN_KEY unset in production; API key minting and DB backups remain disabled fail-closed.',
            });
          }
          if (config.isProduction && config.auth.sessionSecretSource === 'generated_ephemeral') {
            logStructured('warn', 'originzero_production_ephemeral_secret', {
              note: 'ORIGINZERO_SESSION_SECRET unset in production; using ephemeral per-process CSPRNG secret.',
            });
          }
          console.log(`OriginZero server listening on http://0.0.0.0:${config.server.port}`);
        });

        const shutdown = async () => {
          server.close();
          await engine.close();
          process.exit(0);
        };
        process.on('SIGTERM', () => void shutdown());
        process.on('SIGINT', () => void shutdown());
      })
      .catch((err) => {
        console.error('Fatal startup error in OriginZero:', err instanceof Error ? err.message : err);
        process.exit(1);
      });
  } catch (err) {
    console.error('Fatal startup error in OriginZero:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
