/**
 * OriginZero Model Intelligence — Phase 7 Dataset Intelligence Express Routes.
 */
import {type NextFunction, type Request, type Response, type RequestHandler, Router} from 'express';
import {DatasetError} from './types.ts';
import type {DatasetService} from './datasetService.ts';

function getTenant(req: Request): {tenantId: string; projectId: string | null; userId: string | null} {
  const t = (req as any).tenant;
  return {
    tenantId: String(t?.tenantId ?? ''),
    projectId: t?.projectId ? String(t.projectId) : null,
    userId: t?.userId ? String(t.userId) : null,
  };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof DatasetError) {
    res.status(err.statusCode).json({error: err.message, code: err.code});
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal dataset error.';
  res.status(500).json({error: msg, code: 'DATASET_ERROR'});
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => sendError(res, err));
  };
}

export function createDatasetsRouter(
  service: DatasetService,
  options?: {beforeRead?: RequestHandler[]; beforeMutate?: RequestHandler[]}
): Router {
  const router = Router();
  const readGuards = options?.beforeRead ?? [];
  const mutateGuards = options?.beforeMutate ?? [];

  router.get(
    '/',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId, projectId} = getTenant(req);
      const datasets = await service.listDatasets(tenantId, projectId);
      res.json({datasets});
    })
  );

  router.post(
    '/',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, projectId, userId} = getTenant(req);
      const body = req.body ?? {};
      const dataset = await service.createDataset({
        tenantId,
        projectId: body.projectId ?? projectId,
        name: String(body.name ?? ''),
        description: body.description,
        datasetType: body.datasetType,
        userId,
      });
      res.status(201).json({dataset});
    })
  );

  router.get(
    '/:datasetId',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const dataset = await service.getDataset(tenantId, String(req.params.datasetId));
      if (!dataset) {
        res.status(404).json({error: 'Dataset not found.', code: 'DATASET_NOT_FOUND'});
        return;
      }
      const versions = await service.store.listVersions(tenantId, dataset.datasetId);
      res.json({dataset, versions});
    })
  );

  router.post(
    '/:datasetId/generate',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const body = req.body ?? {};
      const spaceIds = Array.isArray(body.spaceIds) ? body.spaceIds.map(String) : [];
      if (spaceIds.length === 0) {
        res.status(400).json({error: 'At least one Knowledge Space ID is required to generate dataset.', code: 'INVALID_SPACES'});
        return;
      }
      const version = await service.generateDatasetVersion({
        tenantId,
        datasetId: String(req.params.datasetId),
        spaceIds,
        datasetType: body.datasetType,
        maxRecords: body.maxRecords ? Number(body.maxRecords) : undefined,
        userId,
      });
      res.status(201).json({version});
    })
  );

  router.post(
    '/:datasetId/synthesize',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const body = req.body ?? {};
      const mode = String(body.mode ?? 'instruction_augmentation') as any;
      const spaceIds = Array.isArray(body.spaceIds) ? body.spaceIds.map(String) : undefined;
      const seedRecords = Array.isArray(body.seedRecords) ? body.seedRecords : undefined;
      const result = await service.generateSyntheticRecords({
        tenantId,
        datasetId: String(req.params.datasetId),
        mode,
        count: body.count !== undefined ? Number(body.count) : undefined,
        spaceIds,
        evalRunId: typeof body.evalRunId === 'string' ? body.evalRunId : null,
        seedRecords,
        userId,
      });
      res.status(201).json({
        version: result.version,
        records: result.records,
        syntheticEngine: result.syntheticEngine,
        count: result.records.length,
      });
    })
  );

  router.get(
    '/:datasetId/records',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const versionId = typeof req.query.versionId === 'string' ? req.query.versionId : undefined;
      const status = typeof req.query.status === 'string' ? (req.query.status as any) : undefined;
      const generationSource =
        req.query.generationSource === 'synthetic' || req.query.generationSource === 'space'
          ? req.query.generationSource
          : undefined;
      const records = await service.listRecords(tenantId, String(req.params.datasetId), versionId, {
        status,
        generationSource,
      });
      res.json({records});
    })
  );

  router.patch(
    '/:datasetId/records/:recordId',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const body = req.body ?? {};
      let updated = null;
      if (body.validationStatus !== undefined) {
        updated = await service.updateRecordStatus(
          tenantId,
          String(req.params.recordId),
          body.validationStatus,
          body.reviewNotes
        );
      } else {
        updated = await service.updateRecordContent(tenantId, String(req.params.recordId), {
          prompt: body.prompt,
          completion: body.completion,
          context: body.context,
        });
      }
      if (!updated) {
        res.status(404).json({error: 'Dataset record not found.', code: 'RECORD_NOT_FOUND'});
        return;
      }
      res.json({record: updated});
    })
  );

  router.get(
    '/:datasetId/export',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const versionId = typeof req.query.versionId === 'string' ? req.query.versionId : undefined;
      const format = typeof req.query.format === 'string' ? (req.query.format as any) : 'jsonl';
      const rawSplit = typeof req.query.split === 'string' ? req.query.split : 'all';
      if (rawSplit !== 'train' && rawSplit !== 'val' && rawSplit !== 'all') {
        res.status(400).json({error: 'Invalid split parameter. Expected train, val, or all.', code: 'INVALID_SPLIT'});
        return;
      }
      const rawRatio = typeof req.query.splitRatio === 'string' ? Number(req.query.splitRatio) : undefined;
      if (rawRatio !== undefined && (!Number.isFinite(rawRatio) || rawRatio <= 0 || rawRatio >= 1)) {
        res.status(400).json({error: 'Invalid splitRatio parameter. Must be strictly between 0 and 1.', code: 'INVALID_SPLIT_RATIO'});
        return;
      }
      const result = await service.exportDataset(
        tenantId,
        String(req.params.datasetId),
        versionId,
        format,
        {split: rawSplit, splitRatio: rawRatio}
      );
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('X-Dataset-Split', result.split);
      res.setHeader('X-Dataset-Split-Ratio', String(result.splitRatio));
      res.setHeader('X-Dataset-Record-Count', String(result.recordCount));
      res.send(result.body);
    })
  );

  router.delete(
    '/:datasetId',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const deleted = await service.deleteDataset(tenantId, String(req.params.datasetId));
      if (!deleted) {
        res.status(404).json({error: 'Dataset not found.', code: 'DATASET_NOT_FOUND'});
        return;
      }
      res.json({deleted: true});
    })
  );

  return router;
}
