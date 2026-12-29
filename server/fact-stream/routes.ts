/**
 * OriginZero Phase 5 — Fact-Delta Stream Express Routes (`/api/watches`).
 *
 * Returns 404 when `ORIGINZERO_FACT_STREAM_ENABLED` is false.
 */
import {type NextFunction, type Request, type RequestHandler, type Response, Router} from 'express';
import {z} from 'zod';
import {SsrfBlockedError} from '../security/ssrf.ts';
import type {TenantContext} from '../types.ts';
import {FactStreamError} from './types.ts';
import type {WatchService} from './watchService.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

const CreateWatchSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  watchType: z.enum(['url', 'topic']).optional(),
  topicQuery: z.string().trim().max(200).optional(),
  label: z.string().trim().max(120).optional(),
  selectorSpec: z.record(z.string(), z.unknown()).nullable().optional(),
  cadence: z.enum(['realtime', 'hourly', 'daily', 'weekly', 'adaptive']).optional(),
  checkIntervalHint: z.number().int().min(60).max(2592000).optional(),
  jsRequired: z.boolean().optional(),
  checkImmediately: z.boolean().optional(),
  deliveryChannels: z
    .object({
      webhookUrl: z.string().trim().url().max(1024).nullable().optional(),
      webhookSecret: z.string().trim().max(256).nullable().optional(),
      datasetIds: z.array(z.string().trim().max(64)).max(20).optional(),
      minConfidence: z.number().min(0).max(1).optional(),
    })
    .optional(),
});

const UpdateWatchSchema = z.object({
  label: z.string().trim().max(120).optional(),
  selectorSpec: z.record(z.string(), z.unknown()).nullable().optional(),
  cadence: z.enum(['realtime', 'hourly', 'daily', 'weekly', 'adaptive']).optional(),
  checkIntervalHint: z.number().int().min(60).max(2592000).optional(),
  status: z.enum(['active', 'paused']).optional(),
  deliveryChannels: z
    .object({
      webhookUrl: z.string().trim().url().max(1024).nullable().optional(),
      webhookSecret: z.string().trim().max(256).nullable().optional(),
      datasetIds: z.array(z.string().trim().max(64)).max(20).optional(),
      minConfidence: z.number().min(0).max(1).optional(),
    })
    .optional(),
});

function getTenantScope(req: Request): {tenantId: string; projectId: string | null; userId: string | null} {
  const t = (req as RequestWithTenant).tenant;
  return {
    tenantId: String(t?.orgId || t?.tenantId || ''),
    projectId: t?.projectId ? String(t.projectId) : null,
    userId: t?.userId ? String(t.userId) : null,
  };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof SsrfBlockedError) {
    res.status(400).json({error: err.message, code: 'SSRF_BLOCKED'});
    return;
  }
  if (err instanceof FactStreamError) {
    res.status(err.statusCode).json({error: err.message, code: err.code});
    return;
  }
  const msg = err instanceof Error ? err.message : 'Fact-Delta Stream error.';
  res.status(500).json({error: msg, code: 'FACT_STREAM_ERROR'});
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => sendError(res, err));
  };
}

export function createWatchRouter(
  service: WatchService,
  options: {
    isEnabled: () => boolean;
    beforeRead?: RequestHandler[];
    beforeMutate?: RequestHandler[];
  }
): Router {
  const router = Router();
  const readGuards = options.beforeRead ?? [];
  const mutateGuards = options.beforeMutate ?? [];

  router.use((_req, res, next) => {
    if (!options.isEnabled()) {
      return res.status(404).json({
        error: 'Fact-Delta Stream is disabled on this deployment (set ORIGINZERO_FACT_STREAM_ENABLED=true).',
        code: 'FACT_STREAM_DISABLED',
      });
    }
    return next();
  });

  router.post(
    '/',
    ...mutateGuards,
    handle(async (req, res) => {
      const parsed = CreateWatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid watch configuration.',
          code: 'VALIDATION_ERROR',
        });
        return;
      }
      const {tenantId, projectId, userId} = getTenantScope(req);
      const outcome = await service.createWatch({
        tenantId,
        projectId,
        userId,
        ...parsed.data,
      });
      res.status(201).json(outcome);
    })
  );

  router.get(
    '/',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId, projectId} = getTenantScope(req);
      const [watches, deltas, summary] = await Promise.all([
        service.listWatches(tenantId, projectId),
        service.store.listDeltasForTenant(tenantId, {limit: 50}),
        service.store.getTenantCheckSummary(tenantId),
      ]);
      res.json({watches, deltas, summary});
    })
  );

  router.get(
    '/:watchId',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenantScope(req);
      const watch = await service.getWatch(tenantId, String(req.params.watchId));
      if (!watch) {
        res.status(404).json({error: 'Watch not found.', code: 'WATCH_NOT_FOUND'});
        return;
      }
      res.json({watch});
    })
  );

  router.patch(
    '/:watchId',
    ...mutateGuards,
    handle(async (req, res) => {
      const parsed = UpdateWatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid watch update payload.',
          code: 'VALIDATION_ERROR',
        });
        return;
      }
      const {tenantId} = getTenantScope(req);
      const updated = await service.updateWatch(tenantId, String(req.params.watchId), parsed.data);
      if (!updated) {
        res.status(404).json({error: 'Watch not found.', code: 'WATCH_NOT_FOUND'});
        return;
      }
      res.json({watch: updated});
    })
  );

  router.delete(
    '/:watchId',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenantScope(req);
      const deleted = await service.deleteWatch(tenantId, String(req.params.watchId));
      if (!deleted) {
        res.status(404).json({error: 'Watch not found.', code: 'WATCH_NOT_FOUND'});
        return;
      }
      res.json({deleted: true});
    })
  );

  router.get(
    '/:watchId/deltas',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenantScope(req);
      const since = typeof req.query.since === 'string' && req.query.since.trim() ? req.query.since.trim() : undefined;
      const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.trunc(rawLimit))) : 50;
      const deltas = await service.listDeltasForWatch(tenantId, String(req.params.watchId), {
        since,
        limit,
      });
      res.json({deltas});
    })
  );

  router.post(
    '/:watchId/check',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenantScope(req);
      const outcome = await service.triggerWatchCheck(tenantId, String(req.params.watchId));
      res.json(outcome);
    })
  );

  router.post(
    '/deltas/:deltaId/verify',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenantScope(req);
      const delta = await service.store.getDeltaById(tenantId, String(req.params.deltaId));
      if (!delta) {
        res.status(404).json({error: 'Fact delta not found.', code: 'DELTA_NOT_FOUND'});
        return;
      }
      const valid = service.verifyDelta(delta);
      res.json({
        deltaId: delta.deltaId,
        watchId: delta.watchId,
        valid,
        algorithm: 'hmac-sha256',
        certificateHmac: delta.certificateHmac,
        prevHash: delta.prevHash,
        currHash: delta.currHash,
        detectedAt: delta.detectedAt,
      });
    })
  );

  return router;
}
