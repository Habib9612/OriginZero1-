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
import {
  CacheInvalidateSchema,
  CreateApiKeySchema,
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
  app.use(express.json({limit: '64kb'}));

  const authRegistry = new AuthRegistry(config.auth);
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
      if (tenant?.authMode !== 'admin_key') {
        return res.status(403).json({
          error: authRegistry.hasAdminConfigured()
            ? 'Admin API key required to mint new tenant keys.'
            : 'Admin key creation is disabled until ORIGINZERO_ADMIN_KEY is configured.',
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

  app.post('/api/keys/revoke', requireRegistryAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const {apiKey} = req.body || {};
    if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
      return res.status(400).json({error: 'API key required for revocation.', code: 'VALIDATION_ERROR'});
    }
    const outcome = authRegistry.revokeApiKeyForTenant(apiKey, tenant);
    if (outcome.forbidden) {
      return res.status(403).json({
        error: 'Forbidden: you may only revoke API keys owned by your tenant.',
        code: 'FORBIDDEN',
      });
    }
    return res.json({ok: true, revoked: outcome.revoked});
  });

  app.get('/api/db/health', requireRegistryAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const health = checkDatabaseHealth();
    return res.json({
      ...health,
      dbPath: tenant.authMode === 'admin_key' ? health.dbPath : path.basename(health.dbPath),
    });
  });

  app.post('/api/db/backup', requireRegistryAuth, (req, res) => {
    const tenant = (req as RequestWithTenant).tenant;
    if (config.isProduction || authRegistry.hasAdminConfigured()) {
      if (tenant?.authMode !== 'admin_key') {
        return res.status(403).json({
          error: authRegistry.hasAdminConfigured()
            ? 'Admin API key required to create database backups.'
            : 'Database backups are disabled until ORIGINZERO_ADMIN_KEY is configured.',
          code: 'FORBIDDEN',
        });
      }
    } else if (!tenant || (tenant.authMode !== 'preview_session' && tenant.authMode !== 'api_key')) {
      return res.status(401).json({
        error: 'Authentication required to create database backups.',
        code: 'UNAUTHORIZED',
      });
    }
    const result = createDatabaseBackup();
    logStructured('info', 'db_backup_requested', {
      tenantId: tenant.tenantId,
      success: result.success,
      sizeBytes: result.sizeBytes,
    });
    return res.status(result.success ? 200 : 500).json({
      ...result,
      backupPath:
        tenant.authMode === 'admin_key'
          ? result.backupPath
          : result.backupPath
            ? path.basename(result.backupPath)
            : '',
    });
  });

  app.post('/api/benchmark', requireTenantAuth, async (req, res) => {
    const {url} = req.body || {};
    const targetUrl = typeof url === 'string' && url.trim() ? url.trim() : 'https://example.com';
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
      const succeeded = result.decision.resultStatus === 'success';
      const usedBrowser = result.selectedLayer === 'live_browser';
      const freshness =
        result.cacheStatus === 'HIT'
          ? 'Cached (GHOST HIT)'
          : result.cacheStatus === 'REVALIDATED_304'
            ? 'Revalidated (304)'
            : 'Real-time';
      const resourceConsumption =
        result.selectedLayer === 'ghost_cache' || result.selectedLayer === 'ghost_revalidated'
          ? 'Minimal (Cache hit / 304)'
          : usedBrowser
            ? 'High (Headless Chromium context)'
            : result.tierCode === 'tier_1_feed'
              ? 'Minimal (Structured feed/JSON)'
              : 'Low (Direct HTTP + Readability)';

      // Return only measured single-run execution telemetry (no simulated/hardcoded engines)
      return res.json({
        url: targetUrl,
        measured: true,
        sampleCount: 1,
        results: [
          {
            engine: 'OriginZero Auto (Hybrid)',
            success: succeeded,
            p50LatencyMs: totalMs,
            p95LatencyMs: totalMs,
            qualityScore: result.qualityScore,
            freshness,
            browserFallbackFreq: usedBrowser ? '100%' : '0%',
            resourceConsumption,
            selectedLayer: result.selectedLayer,
            httpStatus: result.httpStatus,
            resultStatus: result.decision.resultStatus,
            measured: true,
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

  app.post('/api/waitlist', (req, res) => {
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
    return res.status(201).json({ok: true, submission: record});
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
    createBenchmarkRouter(engine, {
      allowLocalFixtures: Boolean(options.allowLoopbackForTests),
    })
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
      const distPath = path.resolve(__dirname, 'dist');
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
            logStructured('warn', 'originzero_production_admin_key_unset', {
              note: 'ORIGINZERO_ADMIN_KEY is unset in production; admin-only endpoints remain disabled (fail-closed) until configured.',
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
