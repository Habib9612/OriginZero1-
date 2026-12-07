import {Router} from 'express';
import {BENCHMARK_DATASET, BENCHMARK_DATASET_VERSION} from './dataset.ts';
import {BenchmarkEngine} from './engine.ts';
import {persistentDb} from '../db/persistentDb.ts';

export interface BenchmarkRouterOptions {
  allowLocalFixtures?: boolean;
}

export function createBenchmarkRouter(engine: any, options: BenchmarkRouterOptions = {}): Router {
  const router = Router();
  const benchmarkEngine = new BenchmarkEngine(engine);
  const allowLocalFixtures = Boolean(options.allowLocalFixtures);

  // Get test dataset items and categories
  router.get('/dataset', (_req, res) => {
    return res.json({
      datasetVersion: BENCHMARK_DATASET_VERSION,
      totalItems: BENCHMARK_DATASET.length,
      categories: Array.from(new Set(BENCHMARK_DATASET.map((i) => i.category))),
      items: BENCHMARK_DATASET,
    });
  });

  // Run benchmark evaluation
  router.post('/run', async (req, res) => {
    try {
      const includeCompetitors = Boolean(req.body?.includeCompetitors);
      const subsetCategories = Array.isArray(req.body?.subsetCategories)
        ? req.body.subsetCategories
        : undefined;
      const runRecord = await benchmarkEngine.runBenchmark({
        includeCompetitors,
        subsetCategories,
        allowLocalFixtures,
      });
      return res.status(201).json(runRecord);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Benchmark execution failed',
        code: 'BENCHMARK_ERROR',
      });
    }
  });

  // List historical benchmark runs
  router.get('/history', (_req, res) => {
    try {
      const runs = persistentDb.listBenchmarkRuns(25);
      return res.json({runs});
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load benchmark history',
        code: 'DB_ERROR',
      });
    }
  });

  // Get specific run detail and item results
  router.get('/run/:runId', (req, res) => {
    try {
      const detail = persistentDb.getBenchmarkRun(req.params.runId);
      if (!detail) {
        return res.status(404).json({error: 'Benchmark run not found', code: 'NOT_FOUND'});
      }
      return res.json(detail);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load benchmark run detail',
        code: 'DB_ERROR',
      });
    }
  });

  return router;
}
