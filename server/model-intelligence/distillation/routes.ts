/**
 * OriginZero Model Intelligence — Phase 10 Distillation Bridge REST Router.
 * Mounted at `/api/model-intelligence/distillation`.
 * Strictly gated by ORIGINZERO_DISTILLATION_ENABLED=true (returns 404 when off).
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import type {DistillationService} from './service.ts';
import {DistillationError, type DistillationTaskType} from './types.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant?.tenantId) {
    throw new DistillationError('Authentication required.', 401, 'UNAUTHENTICATED');
  }
  return req.tenant;
}

function sendSafeError(res: Response, err: unknown, fallbackCode: string, fallbackMessage: string) {
  if (err instanceof DistillationError) {
    return res.status(err.statusCode).json({error: err.message, code: err.code});
  }
  return res.status(500).json({error: fallbackMessage, code: fallbackCode});
}

export function createDistillationRouter(
  service: DistillationService,
  guards: {beforeRead?: Middleware[]; beforeMutate?: Middleware[]} = {}
) {
  const router = express.Router();
  const readGuards: Middleware[] = guards.beforeRead ?? [];
  const mutateGuards: Middleware[] = guards.beforeMutate ?? [];

  // Hard feature-flag gate: return 404 when ORIGINZERO_DISTILLATION_ENABLED != 'true'
  router.use((_req, res, next) => {
    if (!service.isEnabled()) {
      return res.status(404).json({
        error: 'Distillation bridge is disabled. Set ORIGINZERO_DISTILLATION_ENABLED=true to enable.',
        code: 'DISTILLATION_DISABLED',
      });
    }
    return next();
  });

  // POST /api/model-intelligence/distillation/jobs
  router.post('/jobs', ...mutateGuards, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const job = await service.createJob({
        tenantId: tenant.tenantId,
        projectId: tenant.projectId ?? null,
        teacherModelId: typeof body.teacherModelId === 'string' ? body.teacherModelId : '',
        studentName: typeof body.studentName === 'string' ? body.studentName : undefined,
        sourceSpaceId: typeof body.sourceSpaceId === 'string' ? body.sourceSpaceId : null,
        sourceDatasetId: typeof body.sourceDatasetId === 'string' ? body.sourceDatasetId : null,
        taskType: (typeof body.taskType === 'string' ? body.taskType : 'instruction') as DistillationTaskType,
        targetRecordCount: Number(body.targetRecordCount ?? 0),
        qualityThreshold: body.qualityThreshold === undefined ? undefined : Number(body.qualityThreshold),
        customTemplate: typeof body.customTemplate === 'string' ? body.customTemplate : null,
        autoTrain: Boolean(body.autoTrain),
        autoEval: Boolean(body.autoEval),
        userId: tenant.userId ?? null,
      });
      return res.status(201).json({job});
    } catch (err) {
      return sendSafeError(res, err, 'DISTILLATION_CREATE_FAILED', 'Unable to create distillation job.');
    }
  });

  // GET /api/model-intelligence/distillation/jobs
  router.get('/jobs', ...readGuards, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const jobs = await service.listJobs(tenant.tenantId);
      return res.json({jobs});
    } catch (err) {
      return sendSafeError(res, err, 'DISTILLATION_LIST_FAILED', 'Unable to list distillation jobs.');
    }
  });

  // GET /api/model-intelligence/distillation/jobs/:id
  router.get('/jobs/:id', ...readGuards, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const job = await service.getJob(tenant.tenantId, String(req.params.id));
      if (!job) {
        return res.status(404).json({error: 'Distillation job not found.', code: 'JOB_NOT_FOUND'});
      }
      return res.json({job});
    } catch (err) {
      return sendSafeError(res, err, 'DISTILLATION_GET_FAILED', 'Unable to load distillation job.');
    }
  });

  // POST /api/model-intelligence/distillation/jobs/:id/cancel
  router.post('/jobs/:id/cancel', ...mutateGuards, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const job = await service.cancelJob(tenant.tenantId, String(req.params.id));
      return res.json({job});
    } catch (err) {
      return sendSafeError(res, err, 'DISTILLATION_CANCEL_FAILED', 'Unable to cancel distillation job.');
    }
  });

  // GET /api/model-intelligence/distillation/jobs/:id/comparison
  router.get('/jobs/:id/comparison', ...readGuards, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const comparison = await service.getComparison(tenant.tenantId, String(req.params.id));
      return res.json({comparison});
    } catch (err) {
      return sendSafeError(
        res,
        err,
        'DISTILLATION_COMPARISON_FAILED',
        'Unable to load distillation comparison.'
      );
    }
  });

  return router;
}
