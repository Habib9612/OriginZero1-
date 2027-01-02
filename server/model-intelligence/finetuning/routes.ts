/**
 * OriginZero Model Intelligence — Provider Fine-Tuning Express Routes.
 */
import {type NextFunction, type Request, type RequestHandler, type Response, Router} from 'express';
import {FinetuneError} from './types.ts';
import type {FinetuningService} from './finetuningService.ts';

function getTenant(req: Request): {tenantId: string; projectId: string | null; userId: string | null} {
  const t = (req as any).tenant;
  return {
    tenantId: String(t?.tenantId ?? ''),
    projectId: t?.projectId ? String(t.projectId) : null,
    userId: t?.userId ? String(t.userId) : null,
  };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof FinetuneError) {
    res.status(err.statusCode).json({error: err.message, code: err.code});
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal fine-tuning error.';
  res.status(500).json({error: msg, code: 'FINETUNE_ERROR'});
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => sendError(res, err));
  };
}

export function createFinetuningRouter(
  service: FinetuningService,
  options?: {beforeRead?: RequestHandler[]; beforeMutate?: RequestHandler[]}
): Router {
  const router = Router();
  const readGuards = options?.beforeRead ?? [];
  const mutateGuards = options?.beforeMutate ?? [];

  router.get(
    '/capabilities',
    ...readGuards,
    handle(async (_req, res) => {
      const localLora = await service.getLocalCapabilities();
      res.json({
        providers: service.getProviderCapabilities(),
        localLora,
      });
    })
  );

  router.get(
    '/jobs',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const datasetId = typeof req.query.datasetId === 'string' ? req.query.datasetId : undefined;
      const enabled = service.isEnabled();
      const capabilities = service.getProviderCapabilities();
      const jobs = await service.listJobs(tenantId, datasetId);
      const compatibleModels = await service.listCompatibleModels(tenantId);
      res.json({
        enabled,
        capabilities,
        jobs,
        compatibleModels: compatibleModels.map((m) => ({
          modelId: m.modelId,
          provider: m.provider,
          modelName: m.modelName,
          displayName: m.displayName,
        })),
      });
    })
  );

  router.post(
    '/preflight',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const body = req.body ?? {};
      const preflight = await service.runPreflight(tenantId, {
        datasetId: String(body.datasetId ?? ''),
        versionId: typeof body.versionId === 'string' ? body.versionId : undefined,
        provider: typeof body.provider === 'string' ? body.provider : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        baseModel: typeof body.baseModel === 'string' ? body.baseModel : undefined,
        valSplitRatio: body.valSplitRatio !== undefined ? Number(body.valSplitRatio) : undefined,
        hyperparameters:
          body.hyperparameters && typeof body.hyperparameters === 'object'
            ? body.hyperparameters
            : undefined,
      });
      res.json({preflight});
    })
  );

  router.post(
    '/jobs',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, projectId, userId} = getTenant(req);
      const body = req.body ?? {};
      const job = await service.createJob({
        tenantId,
        projectId: typeof body.projectId === 'string' ? body.projectId : projectId,
        datasetId: String(body.datasetId ?? ''),
        versionId: typeof body.versionId === 'string' ? body.versionId : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        provider: typeof body.provider === 'string' ? body.provider : undefined,
        baseModel: typeof body.baseModel === 'string' ? body.baseModel : undefined,
        suffix: typeof body.suffix === 'string' ? body.suffix : undefined,
        displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
        adapterName: typeof body.adapterName === 'string' ? body.adapterName : undefined,
        valSplitRatio: body.valSplitRatio !== undefined ? Number(body.valSplitRatio) : undefined,
        datasetFormat:
          body.datasetFormat === 'alpaca' ||
          body.datasetFormat === 'sharegpt' ||
          body.datasetFormat === 'chat'
            ? body.datasetFormat
            : undefined,
        hyperparameters:
          body.hyperparameters && typeof body.hyperparameters === 'object'
            ? body.hyperparameters
            : undefined,
        userId,
      });
      res.status(201).json({job});
    })
  );

  router.get(
    '/jobs/:id',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const syncParam = String(req.query.sync ?? 'true').toLowerCase();
      const job = await service.getJob(tenantId, String(req.params.id), {
        sync: syncParam !== 'false',
        userId,
      });
      if (!job) {
        res.status(404).json({error: 'Fine-tuning job not found.', code: 'JOB_NOT_FOUND'});
        return;
      }
      res.json({job});
    })
  );

  router.post(
    '/jobs/:id/cancel',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const job = await service.cancelJob(tenantId, String(req.params.id), userId);
      res.json({job});
    })
  );

  return router;
}
