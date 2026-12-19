import express, {type Request, type Response} from 'express';
import { runFullIntegrationAudit } from '../integrations/registry.ts';
import { runApiBenchmark } from '../integrations/benchmarkRunner.ts';

export const integrationRoutes = express.Router();

integrationRoutes.get('/api/integrations/status', async (_req: Request, res: Response) => {
  try {
    const audit = await runFullIntegrationAudit();
    res.json({ success: true, ...audit });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to run integration doctor' });
  }
});

integrationRoutes.post('/api/integrations/benchmark', async (req: Request, res: Response) => {
  try {
    const count = typeof req.body?.requestsPerEndpoint === 'number' ? req.body.requestsPerEndpoint : 15;
    const port = Number(process.env.PORT) || 3000;
    const result = await runApiBenchmark(port, Math.min(50, Math.max(5, count)));
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to run benchmark' });
  }
});
