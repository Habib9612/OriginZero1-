import {Router, type Request, type RequestHandler} from 'express';
import {SsrfBlockedError, type SsrfValidationOptions} from '../security/ssrf.ts';
import type {TenantContext} from '../types.ts';
import type {SourceIntelligenceRegistry} from './service.ts';
import {
  DiscoverRequestSchema,
  DomainParamSchema,
  RecommendRequestSchema,
} from './types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

export function createRegistryRouter(options: {
  registry: SourceIntelligenceRegistry;
  allowLoopbackForTests?: boolean;
  beforeDiscover?: RequestHandler;
}): Router {
  const router = Router();
  const {registry} = options;
  const ssrfOptions: SsrfValidationOptions | undefined = options.allowLoopbackForTests
    ? {allowLoopbackForTests: true}
    : undefined;

  router.get('/domains', async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.trunc(rawLimit))) : 50;
    const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 120) : '';

    const domains = await registry.listDomainsAsync(tenant.tenantId, limit, search);
    return res.json({
      tenantId: tenant.tenantId,
      domains,
    });
  });

  router.get('/domain/:hostname', async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsedHost = DomainParamSchema.safeParse(req.params.hostname);
    if (!parsedHost.success) {
      return res.status(400).json({
        error: parsedHost.error.issues[0]?.message || 'Invalid hostname.',
        code: 'VALIDATION_ERROR',
      });
    }

    const detail = await registry.getDomainDetailAsync(tenant.tenantId, parsedHost.data);
    return res.json(detail);
  });

  const discoverMiddleware: RequestHandler[] = options.beforeDiscover ? [options.beforeDiscover] : [];

  router.post('/discover', ...discoverMiddleware, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = DiscoverRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid discovery request.',
        code: 'VALIDATION_ERROR',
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
      const result = await registry.discoverDomain(parsed.data.url, {
        tenantScope: tenant.tenantId,
        refresh: parsed.data.refresh,
        ssrfOptions,
        signal: abortController.signal,
      });
      return res.status(200).json(result);
    } catch (err) {
      if (abortController.signal.aborted) return;
      if (err instanceof SsrfBlockedError) {
        return res.status(400).json({
          error: err.message,
          code: err.code,
        });
      }
      const message = err instanceof Error ? err.message : 'Discovery probe failed.';
      return res.status(502).json({
        error: message,
        code: 'DISCOVERY_ERROR',
      });
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/recommend', async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    const parsed = RecommendRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid recommendation request.',
        code: 'VALIDATION_ERROR',
      });
    }

    try {
      const result = await registry.recommendStrategyAsync(
        tenant.tenantId,
        parsed.data.url,
        parsed.data.policy,
        ssrfOptions
      );
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        return res.status(400).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Recommendation failed.',
        code: 'RECOMMENDATION_ERROR',
      });
    }
  });

  router.get('/shadow-metrics', (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    try {
      const metrics = registry.getShadowMetrics(tenant.tenantId);
      return res.json(metrics);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to retrieve shadow metrics.',
        code: 'SHADOW_METRICS_ERROR',
      });
    }
  });

  return router;
}
