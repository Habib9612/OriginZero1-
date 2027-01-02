/**
 * OriginZero GIE-07 — Acquisition & Signals Route Registration.
 *
 * Mounted on `/api/v1/gie` behind `ORIGINZERO_GIE_ENABLED` and `requireTenantAuth`.
 * `POST /acquisition/runs` is rate-limited per tenant to protect extraction cost.
 */
import type express from 'express';
import type {NextFunction, Request, RequestHandler, Response} from 'express';
import {z} from 'zod';
import type {TenantContext} from '../../types.ts';
import type {GieActor} from '../types.ts';
import type {AcquisitionService} from './acquisitionService.ts';
import type {SignalStatus, SignalType} from './types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

const createRunSchema = z.object({
  sourceType: z.enum(['url', 'document', 'snapshot']),
  sourceRef: z.string().min(1).max(1024),
  html: z.string().max(300_000).optional(),
  text: z.string().max(300_000).optional(),
  feedXml: z.string().max(300_000).optional(),
  retrievalLayer: z.string().max(64).optional(),
  ontologyId: z.string().max(64).optional(),
  minConfidence: z.number().min(0).max(1).optional(),
});

const rejectSignalSchema = z.object({
  reason: z.string().max(1000).optional(),
});

const RUN_RATE_LIMIT_WINDOW_MS = 60_000;
const RUN_RATE_LIMIT_MAX = 15;

export function registerAcquisitionRoutes(
  router: express.Router,
  deps: {
    acquisitionService: AcquisitionService;
    resolveActor: (req: RequestWithTenant) => Promise<GieActor>;
    wrapAsync: (
      fn: (req: RequestWithTenant, res: Response, next: NextFunction) => Promise<unknown>
    ) => RequestHandler;
  }
): void {
  const {acquisitionService, resolveActor, wrapAsync} = deps;
  const runTimestampsByTenant = new Map<string, number[]>();

  function checkRunRateLimit(tenantId: string): boolean {
    const now = Date.now();
    const cutoff = now - RUN_RATE_LIMIT_WINDOW_MS;
    const recent = (runTimestampsByTenant.get(tenantId) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= RUN_RATE_LIMIT_MAX) {
      runTimestampsByTenant.set(tenantId, recent);
      return false;
    }
    recent.push(now);
    runTimestampsByTenant.set(tenantId, recent);
    return true;
  }

  // POST /api/v1/gie/acquisition/runs
  router.post(
    '/acquisition/runs',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      if (!checkRunRateLimit(actor.tenantId)) {
        return res.status(429).json({
          error: 'Acquisition rate limit exceeded. Try again in a minute.',
          code: 'RATE_LIMITED',
        });
      }
      const parsed = createRunSchema.parse(req.body ?? {});
      const result = await acquisitionService.runAcquisition(parsed, actor);
      return res.status(201).json(result);
    })
  );

  // GET /api/v1/gie/acquisition/runs
  router.get(
    '/acquisition/runs',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Number(req.query.limit) || 50;
      const runs = await acquisitionService.listRuns(actor, limit);
      return res.json({runs});
    })
  );

  // GET /api/v1/gie/acquisition/runs/:id
  router.get(
    '/acquisition/runs/:id',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const detail = await acquisitionService.getRunDetail(req.params.id, actor);
      return res.json(detail);
    })
  );

  // GET /api/v1/gie/acquisition/signals?status=&type=
  router.get(
    '/acquisition/signals',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const status =
        rawStatus === 'pending' ||
        rawStatus === 'proposed' ||
        rawStatus === 'rejected' ||
        rawStatus === 'accepted'
          ? (rawStatus as SignalStatus)
          : undefined;
      const rawType = typeof req.query.type === 'string' ? req.query.type.trim() : '';
      const signalType =
        rawType === 'entity' || rawType === 'relationship' || rawType === 'claim'
          ? (rawType as SignalType)
          : undefined;
      const limit = Number(req.query.limit) || 100;
      const signals = await acquisitionService.listSignals(actor, {status, signalType, limit});
      return res.json({signals});
    })
  );

  // POST /api/v1/gie/acquisition/signals/:id/propose
  router.post(
    '/acquisition/signals/:id/propose',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const result = await acquisitionService.proposeSignal(req.params.id, actor);
      return res.json(result);
    })
  );

  // POST /api/v1/gie/acquisition/signals/:id/reject
  router.post(
    '/acquisition/signals/:id/reject',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = rejectSignalSchema.parse(req.body ?? {});
      const signal = await acquisitionService.rejectSignal(
        req.params.id,
        parsed.reason ?? '',
        actor
      );
      return res.json({signal});
    })
  );

  // GET /api/v1/gie/acquisition/stats
  router.get(
    '/acquisition/stats',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const stats = await acquisitionService.getStats(actor);
      return res.json({stats});
    })
  );
}
