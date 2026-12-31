/**
 * OriginZero Model Intelligence — Phase 7 Dataset Intelligence Express Routes.
 */
import {type NextFunction, type Request, type Response, type RequestHandler, Router} from 'express';
import type {IntelligenceEngine} from '../../intelligence/routerEngine.ts';
import {isDatasetFreshnessEnabled} from './freshness.ts';
import {isLicenseTrackingEnabled} from './license.ts';
import {DatasetError} from './types.ts';
import type {DatasetService} from './datasetService.ts';
import {isVerifiedDatasetsEnabled} from './verification.ts';
import {isGieEnabled} from '../../global-intelligence/config.ts';
import type {GieActor} from '../../global-intelligence/types.ts';
import type {VerificationService} from '../../global-intelligence/verification/verificationService.ts';
import type {ClaimEvidenceRecord, ClaimVerificationStatus} from '../../global-intelligence/verification/types.ts';
import {CLAIM_BACKED_ELIGIBLE_STATUSES} from './claimBackedGenerator.ts';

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
  options?: {
    beforeRead?: RequestHandler[];
    beforeMutate?: RequestHandler[];
    isLineageEnabled?: () => boolean;
    isDriftTriggersEnabled?: () => boolean;
    engine?: IntelligenceEngine;
    allowLoopbackForTests?: boolean;
    gieVerificationService?: VerificationService;
    isGieEnabled?: () => boolean;
  }
): Router {
  const router = Router();
  const readGuards = options?.beforeRead ?? [];
  const mutateGuards = options?.beforeMutate ?? [];
  const checkGieEnabled = options?.isGieEnabled ?? (() => isGieEnabled());
  const isLineageEnabled =
    options?.isLineageEnabled ??
    (() => process.env.ORIGINZERO_DATASET_LINEAGE_ENABLED?.trim().toLowerCase() === 'true');
  const isDriftTriggersEnabled =
    options?.isDriftTriggersEnabled ??
    (() => process.env.ORIGINZERO_DRIFT_TRIGGERS_ENABLED?.trim().toLowerCase() === 'true');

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
      res.json({
        dataset,
        versions,
        ...(isDatasetFreshnessEnabled() && dataset.freshness ? {freshness: dataset.freshness} : {}),
        ...(isLicenseTrackingEnabled() && dataset.licenseSummary ? {licenseSummary: dataset.licenseSummary} : {}),
        ...(isVerifiedDatasetsEnabled() && dataset.verification ? {verification: dataset.verification} : {}),
      });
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

  router.post(
    '/:datasetId/from-claims',
    ...mutateGuards,
    handle(async (req, res) => {
      if (!checkGieEnabled()) {
        res.status(503).json({
          error: 'Global Intelligence Engine (GIE) is disabled. Set ORIGINZERO_GIE_ENABLED=true to enable claim-backed dataset generation.',
          code: 'GIE_DISABLED',
        });
        return;
      }
      const gieService = options?.gieVerificationService;
      if (!gieService) {
        res.status(503).json({
          error: 'GIE verification service is unavailable on this deployment.',
          code: 'GIE_UNAVAILABLE',
        });
        return;
      }
      const {tenantId, userId} = getTenant(req);
      const t = (req as any).tenant;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawStatus = typeof body.status === 'string' && body.status.trim() ? body.status.trim().toUpperCase() : undefined;
      if (rawStatus && !CLAIM_BACKED_ELIGIBLE_STATUSES.includes(rawStatus as ClaimVerificationStatus)) {
        res.status(400).json({
          error: `Invalid status filter "${rawStatus}". Allowed values: ${CLAIM_BACKED_ELIGIBLE_STATUSES.join(', ')}.`,
          code: 'INVALID_STATUS_FILTER',
        });
        return;
      }
      const predicateKey =
        typeof body.predicateKey === 'string' && body.predicateKey.trim()
          ? body.predicateKey.trim().slice(0, 120)
          : undefined;
      const domainLabel =
        typeof body.domainLabel === 'string' && body.domainLabel.trim()
          ? body.domainLabel.trim().slice(0, 120)
          : null;
      const spaceId =
        typeof body.spaceId === 'string' && body.spaceId.trim()
          ? body.spaceId.trim().slice(0, 120)
          : null;
      const rawMax = body.maxRecords !== undefined ? Number(body.maxRecords) : 50;
      const maxRecords = Number.isFinite(rawMax) ? Math.max(1, Math.min(200, Math.floor(rawMax))) : 50;

      const actor: GieActor = {
        tenantId,
        userId,
        apiKeyId: t?.apiKeyId ? String(t.apiKeyId) : null,
        authMode:
          t?.authMode === 'api_key' || t?.authMode === 'admin_key' || t?.authMode === 'preview_session'
            ? t.authMode
            : 'customer_session',
        orgRole: t?.orgRole ? String(t.orgRole) : null,
        isPlatformAdmin: Boolean(t?.isPlatformAdmin),
      };

      const claims = await gieService.listClaims(actor, {
        status: rawStatus as ClaimVerificationStatus | undefined,
        predicateKey,
        limit: 200,
      });

      const evidenceByClaimId = new Map<string, ClaimEvidenceRecord[]>();
      await Promise.all(
        claims.map(async (claim) => {
          const detail = await gieService.getClaimDetail(claim.claimId, actor);
          evidenceByClaimId.set(claim.claimId, [
            ...detail.supportingEvidence,
            ...detail.contradictingEvidence,
          ]);
        })
      );

      const result = await service.generateFromGieClaims({
        tenantId,
        datasetId: String(req.params.datasetId),
        claims,
        evidenceByClaimId,
        maxRecords,
        domainLabel,
        spaceId,
        userId,
      });

      res.status(201).json({
        version: result.version,
        records: result.records,
        count: result.records.length,
        summary: result.summary,
        syntheticEngine: result.syntheticEngine,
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
      const license =
        isLicenseTrackingEnabled() && typeof req.query.license === 'string' && req.query.license.trim()
          ? req.query.license.trim()
          : undefined;
      const records = await service.listRecords(tenantId, String(req.params.datasetId), versionId, {
        status,
        generationSource,
        license,
      });
      res.json({records});
    })
  );

  router.post(
    '/:datasetId/records/set-license',
    ...mutateGuards,
    handle(async (req, res) => {
      if (!isLicenseTrackingEnabled()) {
        res.status(404).json({
          error: 'License tracking is disabled (set ORIGINZERO_LICENSE_TRACKING=true).',
          code: 'LICENSE_TRACKING_DISABLED',
        });
        return;
      }
      const {tenantId} = getTenant(req);
      const body = req.body ?? {};
      const recordIds = Array.isArray(body.recordIds) ? body.recordIds.map(String) : undefined;
      const sourceLicense =
        body.sourceLicense === null || body.sourceLicense === undefined
          ? null
          : String(body.sourceLicense);
      const result = await service.bulkSetRecordLicense(tenantId, String(req.params.datasetId), {
        recordIds,
        sourceLicense,
      });
      res.json(result);
    })
  );

  router.patch(
    '/:datasetId/records/:recordId',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const datasetId = String(req.params.datasetId);
      const recordId = String(req.params.recordId);
      const body = req.body ?? {};
      let updated = null;

      if (body.sourceLicense !== undefined && isLicenseTrackingEnabled()) {
        updated = await service.updateRecordLicense(
          tenantId,
          datasetId,
          recordId,
          body.sourceLicense === null ? null : String(body.sourceLicense)
        );
        if (!updated) {
          res.status(404).json({error: 'Dataset record not found.', code: 'RECORD_NOT_FOUND'});
          return;
        }
      }

      if (body.validationStatus !== undefined) {
        updated = await service.updateRecordStatus(
          tenantId,
          recordId,
          body.validationStatus,
          body.reviewNotes
        );
      } else if (body.prompt !== undefined || body.completion !== undefined || body.context !== undefined) {
        updated = await service.updateRecordContent(tenantId, recordId, {
          prompt: body.prompt,
          completion: body.completion,
          context: body.context,
        });
      }

      if (!updated) {
        if (body.sourceLicense !== undefined && !isLicenseTrackingEnabled()) {
          res.status(404).json({
            error: 'License tracking is disabled (set ORIGINZERO_LICENSE_TRACKING=true).',
            code: 'LICENSE_TRACKING_DISABLED',
          });
          return;
        }
        updated = await service.updateRecordContent(tenantId, recordId, {});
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

  router.get(
    '/:datasetId/staleness',
    ...readGuards,
    handle(async (req, res) => {
      if (!isLineageEnabled()) {
        res.status(404).json({
          error: 'Dataset lineage is disabled (set ORIGINZERO_DATASET_LINEAGE_ENABLED=true).',
          code: 'DATASET_LINEAGE_DISABLED',
        });
        return;
      }
      const {tenantId} = getTenant(req);
      const versionId = typeof req.query.versionId === 'string' ? req.query.versionId : undefined;
      const summary = await service.getStalenessSummary(
        tenantId,
        String(req.params.datasetId),
        versionId
      );
      if (!summary) {
        res.status(404).json({error: 'Dataset not found.', code: 'DATASET_NOT_FOUND'});
        return;
      }
      res.json(summary);
    })
  );

  router.get(
    '/:datasetId/verification',
    ...readGuards,
    handle(async (req, res) => {
      if (!isVerifiedDatasetsEnabled()) {
        res.status(404).json({
          error: 'Verified datasets check is disabled (set ORIGINZERO_VERIFIED_DATASETS=true).',
          code: 'VERIFIED_DATASETS_DISABLED',
        });
        return;
      }
      const {tenantId} = getTenant(req);
      const verification = await service.getDatasetVerification(
        tenantId,
        String(req.params.datasetId)
      );
      res.json(verification);
    })
  );

  router.post(
    '/:datasetId/re-retrieve',
    ...mutateGuards,
    handle(async (req, res) => {
      if (!isLineageEnabled() && !isDatasetFreshnessEnabled() && !isVerifiedDatasetsEnabled()) {
        res.status(404).json({
          error: 'Dataset lineage/freshness is disabled (set ORIGINZERO_DATASET_LINEAGE_ENABLED=true or ORIGINZERO_DATASET_FRESHNESS=true).',
          code: 'DATASET_LINEAGE_DISABLED',
        });
        return;
      }
      if (!options?.engine) {
        res.status(503).json({
          error: 'Web retrieval engine unavailable for re-retrieval.',
          code: 'ENGINE_UNAVAILABLE',
        });
        return;
      }
      const {tenantId, userId} = getTenant(req);
      const result = await service.reRetrieveStaleSources({
        tenantId,
        datasetId: String(req.params.datasetId),
        engine: options.engine,
        userId,
        allowLoopbackForTests: options.allowLoopbackForTests,
      });
      res.status(201).json(result);
    })
  );

  router.patch(
    '/:datasetId/drift-threshold',
    ...mutateGuards,
    handle(async (req, res) => {
      if (!isDriftTriggersEnabled()) {
        res.status(404).json({
          error: 'Drift triggers are disabled (set ORIGINZERO_DRIFT_TRIGGERS_ENABLED=true).',
          code: 'DRIFT_TRIGGERS_DISABLED',
        });
        return;
      }
      const {tenantId} = getTenant(req);
      const rawThreshold = req.body?.driftThresholdPct;
      const threshold =
        rawThreshold === null || rawThreshold === undefined || rawThreshold === ''
          ? null
          : Number(rawThreshold);
      const dataset = await service.updateDriftThreshold(
        tenantId,
        String(req.params.datasetId),
        threshold
      );
      if (!dataset) {
        res.status(404).json({error: 'Dataset not found.', code: 'DATASET_NOT_FOUND'});
        return;
      }
      res.json({dataset});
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
