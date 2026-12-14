import {Router, type Request, type RequestHandler} from 'express';
import {BENCHMARK_DATASET, BENCHMARK_DATASET_VERSION} from './dataset.ts';
import {BenchmarkEngine} from './engine.ts';
import {getDatabase} from '../db/index.ts';
import type {TenantContext} from '../types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

export interface BenchmarkRouterOptions {
  allowLocalFixtures?: boolean;
  beforeRun?: RequestHandler;
}

export function createBenchmarkRouter(engine: any, options: BenchmarkRouterOptions = {}): Router {
  const router = Router();
  const benchmarkEngine = new BenchmarkEngine(engine);
  const allowLocalFixtures = Boolean(options.allowLocalFixtures);
  const runMiddleware: RequestHandler[] = options.beforeRun ? [options.beforeRun] : [];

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
  router.post('/run', ...runMiddleware, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }

    const requestedProjectId =
      typeof req.body?.projectId === 'string' && req.body.projectId.trim()
        ? req.body.projectId.trim()
        : null;
    let effectiveProjectId: string | null = tenant.projectId ?? null;
    if (tenant.projectId) {
      if (requestedProjectId && requestedProjectId !== tenant.projectId) {
        return res.status(403).json({
          error: 'Forbidden: project-scoped API key cannot run benchmarks for another project.',
          code: 'FORBIDDEN',
        });
      }
      effectiveProjectId = tenant.projectId;
    } else if (requestedProjectId) {
      const proj = await getDatabase().getProject(requestedProjectId);
      const allowedOrg = tenant.orgId || tenant.tenantId;
      if (!proj || (proj.orgId !== allowedOrg && tenant.authMode !== 'admin_key')) {
        return res.status(403).json({
          error: 'Forbidden: projectId does not belong to this workspace.',
          code: 'FORBIDDEN',
        });
      }
      effectiveProjectId = proj.projectId;
    }

    try {
      const includeCompetitors = Boolean(req.body?.includeCompetitors);
      const subsetCategories = Array.isArray(req.body?.subsetCategories)
        ? req.body.subsetCategories
        : undefined;
      const runRecord = await benchmarkEngine.runBenchmark({
        includeCompetitors,
        subsetCategories,
        allowLocalFixtures,
        tenantId: tenant.tenantId,
        projectId: effectiveProjectId,
      });
      return res.status(201).json(runRecord);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Benchmark execution failed',
        code: 'BENCHMARK_ERROR',
      });
    }
  });

  // List historical benchmark runs scoped to tenant/project
  router.get('/history', async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    const rawProjectId =
      typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : undefined;
    if (tenant.projectId && rawProjectId && rawProjectId !== tenant.projectId) {
      return res.status(403).json({
        error: 'Forbidden: project-scoped API key cannot access another project.',
        code: 'FORBIDDEN',
      });
    }
    const db = getDatabase();
    const effectiveProjectId = tenant.projectId ?? rawProjectId;
    if (effectiveProjectId) {
      const proj = await db.getProject(effectiveProjectId);
      const allowedOrg = tenant.orgId || tenant.tenantId;
      if (!proj || (proj.orgId !== allowedOrg && tenant.authMode !== 'admin_key')) {
        return res.status(403).json({
          error: 'Forbidden: projectId does not belong to this workspace.',
          code: 'FORBIDDEN',
        });
      }
    }
    try {
      const runs = await db.listBenchmarkRuns(25, {
        tenantId: tenant.tenantId,
        projectId: effectiveProjectId,
        isAdmin: tenant.authMode === 'admin_key',
      });
      return res.json({runs});
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load benchmark history',
        code: 'DB_ERROR',
      });
    }
  });

  // Get specific run detail and item results (enforces tenant & project ownership)
  router.get('/run/:runId', async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    try {
      const detail = await getDatabase().getBenchmarkRun(req.params.runId);
      if (!detail) {
        return res.status(404).json({error: 'Benchmark run not found', code: 'NOT_FOUND'});
      }
      if (tenant.authMode !== 'admin_key') {
        if (detail.run.tenantId !== tenant.tenantId) {
          return res.status(403).json({
            error: 'Forbidden: benchmark run belongs to another tenant.',
            code: 'FORBIDDEN',
          });
        }
        if (tenant.projectId && detail.run.projectId !== tenant.projectId) {
          return res.status(403).json({
            error: 'Forbidden: benchmark run belongs to another project.',
            code: 'FORBIDDEN',
          });
        }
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
