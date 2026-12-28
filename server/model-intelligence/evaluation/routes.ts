/**
 * OriginZero Model Intelligence — Phase 7 Model Evaluation Express Routes.
 */
import {type NextFunction, type Request, type Response, type RequestHandler, Router} from 'express';
import {EvaluationError} from './types.ts';
import type {EvaluationService} from './evaluationService.ts';

function getTenant(req: Request): {tenantId: string; projectId: string | null; userId: string | null} {
  const t = (req as any).tenant;
  return {
    tenantId: String(t?.tenantId ?? ''),
    projectId: t?.projectId ? String(t.projectId) : null,
    userId: t?.userId ? String(t.userId) : null,
  };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof EvaluationError) {
    res.status(err.statusCode).json({error: err.message, code: err.code});
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal evaluation error.';
  res.status(500).json({error: msg, code: 'EVALUATION_ERROR'});
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => sendError(res, err));
  };
}

export function createEvaluationRouter(
  service: EvaluationService,
  options?: {beforeRead?: RequestHandler[]; beforeMutate?: RequestHandler[]}
): Router {
  const router = Router();
  const readGuards = options?.beforeRead ?? [];
  const mutateGuards = options?.beforeMutate ?? [];

  router.get(
    '/runs',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const datasetId = typeof req.query.datasetId === 'string' ? req.query.datasetId : undefined;
      const runs = await service.listRuns(tenantId, datasetId);
      res.json({runs, comparisonEvalEnabled: service.isComparisonEnabled()});
    })
  );

  router.post(
    '/compare',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, projectId, userId} = getTenant(req);
      const body = req.body ?? {};
      const split =
        body.split === 'train' || body.split === 'val' || body.split === 'all'
          ? body.split
          : 'val';
      const run = await service.compareModels({
        tenantId,
        projectId: body.projectId ?? projectId,
        name: typeof body.name === 'string' ? body.name : undefined,
        datasetId: String(body.datasetId ?? ''),
        versionId: typeof body.versionId === 'string' ? body.versionId : undefined,
        baseModelId: String(body.baseModelId ?? ''),
        tunedModelId: String(body.tunedModelId ?? ''),
        split,
        splitRatio: body.splitRatio !== undefined ? Number(body.splitRatio) : undefined,
        regressionThresholdPct:
          body.regressionThresholdPct !== undefined ? Number(body.regressionThresholdPct) : undefined,
        userId,
      });
      res.status(201).json({run});
    })
  );

  router.post(
    '/runs',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, projectId, userId} = getTenant(req);
      const body = req.body ?? {};
      const run = await service.runEvaluation({
        tenantId,
        projectId: body.projectId ?? projectId,
        name: String(body.name ?? 'Model Benchmark Run'),
        datasetId: String(body.datasetId ?? ''),
        versionId: String(body.versionId ?? ''),
        modelId: String(body.modelId ?? ''),
        userId,
      });
      res.status(201).json({run});
    })
  );

  router.get(
    '/runs/:runId',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const run = await service.store.getRunById(tenantId, String(req.params.runId));
      if (!run) {
        res.status(404).json({error: 'Evaluation run not found.', code: 'RUN_NOT_FOUND'});
        return;
      }
      const results = await service.getRunResults(tenantId, run.runId);
      const recommendations = await service.listRecommendations(tenantId, run.runId);
      res.json({run, results, recommendations});
    })
  );

  router.get(
    '/recommendations',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const recommendations = await service.listRecommendations(tenantId);
      res.json({recommendations});
    })
  );

  return router;
}
