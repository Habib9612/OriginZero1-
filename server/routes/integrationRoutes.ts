import express, {type Request, type Response, type RequestHandler} from 'express';
import { runFullIntegrationAudit } from '../integrations/registry.ts';
import { runApiBenchmark } from '../integrations/benchmarkRunner.ts';
import {createOrcMountedRouter} from '../bootstrap/orc.ts';

function extractForwardedAuthHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of ['authorization', 'x-api-key', 'x-customer-session', 'cookie'] as const) {
    const value = req.header(name);
    if (value) {
      headers[name] = value;
    }
  }
  return headers;
}

export function createIntegrationRoutes(options?: {
  requireTenantAuth?: RequestHandler;
  benchmarkRateLimiter?: RequestHandler;
}): express.Router {
  const router = express.Router();

  if (options?.requireTenantAuth) {
    router.use('/api/integrations', options.requireTenantAuth);
  }

  // ORC: verification-first conductor (ORIGINZERO_ORC_ENABLED=false by default)
  const {router: orcRouter} = createOrcMountedRouter();
  if (options?.requireTenantAuth) {
    router.use('/api/v1/orc', options.requireTenantAuth, orcRouter);
  } else {
    router.use('/api/v1/orc', orcRouter);
  }

  router.get('/api/integrations/status', async (_req: Request, res: Response) => {
    try {
      const audit = await runFullIntegrationAudit();
      res.json({ success: true, ...audit });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to run integration doctor' });
    }
  });

  const benchmarkHandlers: RequestHandler[] = [];
  if (options?.benchmarkRateLimiter) {
    benchmarkHandlers.push(options.benchmarkRateLimiter);
  }
  benchmarkHandlers.push(async (req: Request, res: Response) => {
    try {
      const count = typeof req.body?.requestsPerEndpoint === 'number' ? req.body.requestsPerEndpoint : 15;
      const port = req.socket?.localPort || Number(process.env.PORT) || 3000;
      const forwardHeaders = extractForwardedAuthHeaders(req);
      const result = await runApiBenchmark(port, Math.min(50, Math.max(5, count)), forwardHeaders);
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to run benchmark' });
    }
  });

  router.post('/api/integrations/benchmark', ...benchmarkHandlers);

  return router;
}

export const integrationRoutes = createIntegrationRoutes();
