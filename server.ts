import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Request} from 'express';
import {
  ConfigurationError,
  getSanitizedConfigSummary,
  loadOriginZeroConfig,
  type OriginZeroConfig,
} from './server/config/env.ts';
import {bootstrapRuntimeSecrets} from './server/config/secretsManager.ts';
import {IntelligenceEngine, mapRetrievalErrorToHttp} from './server/intelligence/routerEngine.ts';
import {logStructured, telemetryStore} from './server/observability/telemetry.ts';
import {AuthRegistry, createAuthMiddleware, TenantRateLimiter} from './server/security/auth.ts';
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
import {ResendEmailService} from './server/email/resendService.ts';
import {createRegistryRouter} from './server/registry/routes.ts';
import {createBenchmarkRouter} from './server/benchmark/routes.ts';
import {SourceIntelligenceRegistry} from './server/registry/service.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const waitlistSubmissions: Array<{email: string; workload: string; volume: string; submittedAt: string}> = [];

type RequestWithTenant = Request & {tenant?: TenantContext};

export async function createOriginZeroApp(options: {
  config?: OriginZeroConfig;
  allowLoopbackForTests?: boolean;
  skipVite?: boolean;
  enableRegistryScheduler?: boolean;
  secretsProvider?: 'infisical' | 'env';
} = {}) {
  const config = options.config ?? loadOriginZeroConfig();
  if (config.isProduction && config.auth.adminKey && config.auth.adminKey.trim().length < 16) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_ADMIN_KEY must be at least 16 characters in production mode.'
    );
  }
  const app = express();
  app.disable('x-powered-by');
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

  const authRegistry = new AuthRegistry(config.auth);
  const rateLimiter = new TenantRateLimiter(config.auth.tenantRateLimitPerMinute);
  const rateLimitTenant = rateLimiter.middleware();
  const secretsProvider =
    options.secretsProvider ?? (config.secretsManager.infisicalConfigured ? 'infisical' : 'env');
  const emailService = new ResendEmailService(config);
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
      secretsProvider,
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

  app.get('/api/keys', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    return res.json({
      tenantId: tenant.tenantId,
      authMode: tenant.authMode,
      keys: authRegistry.listKeySummaries(tenant),
    });
  });

  // Issues a scoped tenant API key (requires admin key when ORIGINZERO_ADMIN_KEY is configured or in production).
  app.post('/api/keys', requireTenantAuth, rateLimitTenant, (req, res) => {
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

  app.post('/api/retrieve', requireTenantAuth, rateLimitTenant, async (req, res) => {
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

  app.get('/api/usage', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const daily = persistentDb.getUsageStatistics(tenant.tenantId);
    const totals = daily.reduce(
      (acc, row) => ({
        requestsCount: acc.requestsCount + row.requestsCount,
        cacheHitsCount: acc.cacheHitsCount + row.cacheHitsCount,
        costUnitsSum: Number((acc.costUnitsSum + row.costUnitsSum).toFixed(4)),
        failedCount: acc.failedCount + row.failedCount,
      }),
      {requestsCount: 0, cacheHitsCount: 0, costUnitsSum: 0, failedCount: 0}
    );
    return res.json({
      tenantId: tenant.tenantId,
      totals,
      daily,
    });
  });

  app.post('/api/keys/revoke', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const {apiKey, tenantId: targetTenantId} = req.body || {};

    if (typeof apiKey === 'string' && apiKey.trim()) {
      const result = authRegistry.revokeApiKeyForTenant(apiKey, tenant);
      if (result.forbidden) {
        return res.status(403).json({
          error: 'Cannot revoke an API key belonging to another tenant.',
          code: 'FORBIDDEN',
        });
      }
      return res.json({ok: true, revoked: result.revoked});
    }

    if (typeof targetTenantId === 'string' && targetTenantId.trim()) {
      const result = authRegistry.revokeTenantById(targetTenantId.trim(), tenant);
      if (result.forbidden) {
        return res.status(403).json({
          error: 'Cannot revoke an API key belonging to another tenant.',
          code: 'FORBIDDEN',
        });
      }
      return res.json({ok: true, revoked: result.revoked});
    }

    return res.status(400).json({error: 'API key or tenantId required for revocation.', code: 'VALIDATION_ERROR'});
  });

  app.get('/api/db/health', requireTenantAuth, (_req, res) => {
    return res.json(checkDatabaseHealth());
  });

  app.post('/api/db/backup', requireTenantAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if ((config.isProduction || Boolean(config.auth.adminKey)) && tenant.authMode !== 'admin_key') {
      return res.status(403).json({
        error: 'Admin API key required to trigger database backups.',
        code: 'FORBIDDEN',
      });
    }
    const result = createDatabaseBackup();
    return res.json(result);
  });

  app.post('/api/benchmark', requireTenantAuth, rateLimitTenant, async (req, res) => {
    const targetUrl = typeof req.body?.url === 'string' && req.body.url.trim()
      ? req.body.url.trim()
      : 'https://example.com';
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
      const success = isHttpOk && result.decision?.resultStatus === 'success';
      const resultStatus = result.decision?.resultStatus ?? (success ? 'success' : 'failed');

      return res.json({
        url: targetUrl,
        measured: true,
        sampleCount: 1,
        results: [
          {
            engine: 'OriginZero Auto (Hybrid)',
            success,
            httpStatus: result.httpStatus,
            resultStatus,
            p50LatencyMs: totalMs,
            p95LatencyMs: totalMs,
            qualityScore: result.qualityScore,
            freshness: result.cacheStatus === 'HIT' ? 'Cached' : 'Real-time',
            browserFallbackFreq: result.selectedLayer === 'live_browser' ? '100%' : '0%',
            resourceConsumption:
              result.selectedLayer === 'live_browser'
                ? 'High (Headless Chromium)'
                : result.tierCode === 'tier_1_feed'
                  ? 'Minimal (Feed / Cache)'
                  : 'Low (Adaptive HTTP + Readability)',
          },
        ],
      });
    } catch (err) {
      const mapped = mapRetrievalErrorToHttp(err);
      return res.status(mapped.status).json({
        error: mapped.error,
        code: mapped.code,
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

    let waitlistSynced = false;
    const waitlistKey = config.waitlist.key;
    if (waitlistKey && config.environment !== 'test') {
      try {
        const body = new URLSearchParams({
          email: parsed.data.email,
          workload: parsed.data.workload,
          volume: parsed.data.volume,
          ...(parsed.data.referralCode ? {referral_code: parsed.data.referralCode} : {}),
          ...(parsed.data.utmSource ? {utm_source: parsed.data.utmSource} : {}),
          ...(parsed.data.utmCampaign ? {utm_campaign: parsed.data.utmCampaign} : {}),
          ...(parsed.data.signupPage ? {signup_page: parsed.data.signupPage} : {}),
        });
        const upstreamRes = await fetch(
          `https://waitlister.me/s/${encodeURIComponent(waitlistKey)}`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            body: body.toString(),
            signal: AbortSignal.timeout(4500),
          }
        );
        waitlistSynced = upstreamRes.ok || (upstreamRes.status >= 300 && upstreamRes.status < 400);
        if (!waitlistSynced) {
          logStructured('warn', 'waitlist_provider_sync_failed', {
            status: upstreamRes.status,
          });
        }
      } catch (syncErr) {
        logStructured('warn', 'waitlist_provider_sync_failed', {
          error: syncErr instanceof Error ? syncErr.message : 'Upstream waitlist error',
        });
      }
    }

    let emailNotificationQueued = false;
    if (emailService.isConfigured() && config.environment !== 'test') {
      emailNotificationQueued = true;
      void emailService.sendWaitlistWelcomeEmail(record);
    }

    return res.status(201).json({
      ok: true,
      submission: record,
      waitlistSynced,
      emailQueued: emailNotificationQueued,
      emailNotificationQueued,
    });
  });

  app.get('/api/email/status', requireTenantAuth, (_req, res) => {
    return res.json(emailService.getStatus());
  });

  app.post('/api/email/test', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if ((config.isProduction || Boolean(config.auth.adminKey)) && tenant.authMode !== 'admin_key') {
      return res.status(403).json({
        error: 'Admin API key required to send test emails.',
        code: 'FORBIDDEN',
      });
    }

    const parsed = EmailTestRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid email payload.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (!emailService.isConfigured()) {
      return res.status(503).json({
        error: 'Email delivery is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL on the server.',
        code: 'EMAIL_NOT_CONFIGURED',
      });
    }

    const result = await emailService.sendTestEmail(parsed.data);
    if (!result.sent) {
      return res.status(result.statusCode || 502).json({
        error: result.error || 'Email delivery failed.',
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    return res.status(200).json({
      ok: true,
      id: result.id,
    });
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
    rateLimitTenant,
    createBenchmarkRouter(engine, {allowLocalFixtures: options.allowLoopbackForTests})
  );

  app.use('/api', (_req, res) => {
    return res.status(404).json({error: 'API route not found.', code: 'NOT_FOUND'});
  });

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
      const distPath = path.resolve(__dirname, 'dist');
      app.use(
        '/assets',
        express.static(path.join(distPath, 'assets'), {
          index: false,
          maxAge: '1y',
          immutable: true,
        })
      );
      app.use(express.static(distPath, {index: false}));
      app.get('*', (_req, res) => {
        res.set({
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        });
        res.sendFile(path.join(distPath, 'index.html'), {
          etag: false,
          lastModified: false,
        });
      });
    }
  }

  return {app, engine, authRegistry, registry, config};
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  (async () => {
    try {
      const secretsStatus = await bootstrapRuntimeSecrets();
      const bootConfig = loadOriginZeroConfig();
      const {app, engine, config} = await createOriginZeroApp({
        config: bootConfig,
        secretsProvider: secretsStatus.provider,
        enableRegistryScheduler: process.env.ORIGINZERO_REGISTRY_SCHEDULER_ENABLED !== 'false',
      });

      const server = app.listen(config.server.port, '0.0.0.0', () => {
        const summary = getSanitizedConfigSummary(config, {
          cacheBackend: engine.ghost.getBackendMode(),
          browserMode: engine.browserRenderer.mode,
          secretsProvider: secretsStatus.provider,
        });
        logStructured('info', 'originzero_startup', summary);
        if (config.isProduction && !config.auth.adminKey) {
          logStructured('warn', 'originzero_production_no_admin_key', {
            note: 'ORIGINZERO_ADMIN_KEY unset in production; API key minting and DB backups remain disabled fail-closed.',
          });
        }
        if (
          config.isProduction &&
          (config.auth.sessionSecretSource === 'generated_ephemeral' ||
            config.auth.apiSigningSecretSource === 'generated_ephemeral')
        ) {
          logStructured('warn', 'originzero_production_ephemeral_secret', {
            note: 'ORIGINZERO_SESSION_SECRET / ORIGINZERO_API_SECRET unset in production; using ephemeral per-process CSPRNG secrets.',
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
    } catch (err) {
      console.error('Fatal startup error in OriginZero:', err instanceof Error ? err.message : err);
      process.exit(1);
    }
  })();
}
