/**
 * OriginZero Temporal Intelligence — Authenticated REST API Router (`/api/temporal`).
 *
 * Enforces on every route:
 *  - Server-side authentication & tenant ownership (middleware mounted by server.ts)
 *  - Strict Zod input validation & bounded pagination/payload sizes
 *  - Reuse of OriginZero SSRF protections (no raw unsafe fetch)
 *  - Safe error responses (never leaks stack traces or secrets)
 */
import express, {type Request, type Response, type NextFunction} from 'express';
import {z} from 'zod';
import {SsrfBlockedError} from '../security/ssrf.ts';
import type {TenantContext} from '../types.ts';
import type {TemporalIntelligenceService} from './snapshotService.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'insignificant']);

const CaptureSnapshotSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  projectId: z.string().trim().max(64).optional(),
  policy: z.enum(['balanced', 'lowest_cost', 'lowest_latency', 'max_freshness']).optional(),
  bypassCache: z.boolean().optional(),
  allowBrowser: z.boolean().optional(),
  archiveRawHtml: z.boolean().optional(),
});

const CompareSchema = z.object({
  previousSnapshotId: z.string().trim().min(1).max(64).optional(),
  currentSnapshotId: z.string().trim().min(1).max(64).optional(),
  url: z.string().trim().min(1).max(2048).optional(),
  format: z.enum(['json', 'markdown']).optional().default('json'),
});

const CreateMonitorSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  projectId: z.string().trim().max(64).optional(),
  label: z.string().trim().max(120).optional(),
  intervalSeconds: z.number().int().min(1).max(30 * 86_400).optional(),
  respectRobots: z.boolean().optional().default(true),
  notifyOnSeverity: SeveritySchema.optional().default('medium'),
  webhookUrl: z.string().trim().max(2048).optional().nullable(),
  captureImmediately: z.boolean().optional().default(true),
});

const RetentionSchema = z.object({
  retentionDays: z.number().int().min(1).max(3650).optional(),
  maxSnapshotsPerUrl: z.number().int().min(1).max(5000).optional(),
});

function handleTemporalError(err: unknown, res: Response) {
  if (err instanceof SsrfBlockedError) {
    return res.status(400).json({
      error: err.message,
      code: 'SSRF_BLOCKED',
    });
  }
  const status = typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 500;
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : 'TEMPORAL_ERROR';
  const message =
    status < 500 && err instanceof Error
      ? err.message
      : 'Unable to complete temporal intelligence request.';
  return res.status(status).json({error: message, code});
}

function resolveTenantScope(req: RequestWithTenant): {
  tenantId: string;
  projectId: string | null;
  concurrencyLimit: number;
} {
  const tenant = req.tenant;
  if (!tenant) {
    throw Object.assign(new Error('Authentication required.'), {
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
  }
  return {
    tenantId: tenant.tenantId,
    projectId: tenant.projectId ?? null,
    concurrencyLimit: tenant.concurrencyLimit ?? 4,
  };
}

export function createTemporalRouter(
  service: TemporalIntelligenceService,
  options: {
    beforeMutate?: (req: Request, res: Response, next: NextFunction) => void;
    beforeRead?: (req: Request, res: Response, next: NextFunction) => void;
  } = {}
) {
  const router = express.Router();
  const mutateGuard = options.beforeMutate ?? ((_req, _res, next) => next());
  const readGuard = options.beforeRead ?? ((_req, _res, next) => next());

  // POST /api/temporal/snapshot
  router.post('/snapshot', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const parsed = CaptureSnapshotSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid snapshot request.',
          code: 'VALIDATION_ERROR',
        });
      }
      const scope = resolveTenantScope(req);
      // Enforce API key project scope if bound
      const effectiveProjectId = scope.projectId ?? parsed.data.projectId ?? null;
      if (scope.projectId && parsed.data.projectId && parsed.data.projectId !== scope.projectId) {
        return res.status(403).json({
          error: 'API key cannot access a different project scope.',
          code: 'PROJECT_SCOPE_MISMATCH',
        });
      }

      const result = await service.captureSnapshot({
        tenantId: scope.tenantId,
        projectId: effectiveProjectId,
        url: parsed.data.url,
        concurrencyLimit: scope.concurrencyLimit,
        policy: parsed.data.policy,
        bypassCache: parsed.data.bypassCache,
        allowBrowser: parsed.data.allowBrowser,
        archiveRawHtml: parsed.data.archiveRawHtml,
      });

      return res.status(201).json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // GET /api/temporal/history
  router.get('/history', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const scope = resolveTenantScope(req);
      const url = typeof req.query.url === 'string' ? req.query.url : undefined;
      const requestedProject = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const offsetRaw = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;

      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.trunc(limitRaw))) : 50;
      const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;

      const result = await service.getHistory({
        tenantId: scope.tenantId,
        url,
        projectId: scope.projectId ?? requestedProject ?? null,
        limit,
        offset,
      });
      return res.json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // GET /api/temporal/snapshot/:id
  router.get('/snapshot/:id', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const scope = resolveTenantScope(req);
      const snapshotId = String(req.params.id || '').trim();
      if (!snapshotId || snapshotId.length > 64) {
        return res.status(400).json({error: 'Invalid snapshot ID.', code: 'INVALID_ID'});
      }
      const includeRawHtml = req.query.includeRawHtml === 'true';
      const snapshot = await service.getSnapshot(scope.tenantId, snapshotId, {includeRawHtml});
      if (!snapshot) {
        return res.status(404).json({error: 'Snapshot not found.', code: 'SNAPSHOT_NOT_FOUND'});
      }
      if (scope.projectId && snapshot.projectId && snapshot.projectId !== scope.projectId) {
        return res.status(403).json({error: 'Access denied for this project.', code: 'FORBIDDEN'});
      }
      return res.json({snapshot});
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // POST /api/temporal/compare
  router.post('/compare', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const parsed = CompareSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid compare request.',
          code: 'VALIDATION_ERROR',
        });
      }
      const scope = resolveTenantScope(req);
      const result = await service.compare({
        tenantId: scope.tenantId,
        previousSnapshotId: parsed.data.previousSnapshotId,
        currentSnapshotId: parsed.data.currentSnapshotId,
        url: parsed.data.url,
        format: parsed.data.format,
      });
      if (scope.projectId) {
        const p = result.comparison.previousSnapshot.projectId;
        const c = result.comparison.currentSnapshot.projectId;
        if ((p && p !== scope.projectId) || (c && c !== scope.projectId)) {
          return res.status(403).json({error: 'Access denied for this project.', code: 'FORBIDDEN'});
        }
      }
      return res.json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // GET /api/temporal/changes
  router.get('/changes', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const scope = resolveTenantScope(req);
      const severityRaw = typeof req.query.severity === 'string' ? req.query.severity : undefined;
      const severityParsed = severityRaw ? SeveritySchema.safeParse(severityRaw) : null;
      if (severityParsed && !severityParsed.success) {
        return res.status(400).json({error: 'Invalid severity filter.', code: 'VALIDATION_ERROR'});
      }
      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const offsetRaw = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;

      const result = await service.getChanges({
        tenantId: scope.tenantId,
        projectId: scope.projectId ?? (typeof req.query.projectId === 'string' ? req.query.projectId : null),
        url: typeof req.query.url === 'string' ? req.query.url : undefined,
        severity: severityParsed?.success ? severityParsed.data : undefined,
        changeType: typeof req.query.changeType === 'string' ? req.query.changeType : undefined,
        monitorId: typeof req.query.monitorId === 'string' ? req.query.monitorId : undefined,
        fromIso: typeof req.query.from === 'string' ? req.query.from : undefined,
        toIso: typeof req.query.to === 'string' ? req.query.to : undefined,
        limit: Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.trunc(limitRaw))) : 50,
        offset: Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0,
      });
      return res.json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // POST /api/temporal/monitor
  router.post('/monitor', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const parsed = CreateMonitorSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid monitor request.',
          code: 'VALIDATION_ERROR',
        });
      }
      const scope = resolveTenantScope(req);
      if (scope.projectId && parsed.data.projectId && parsed.data.projectId !== scope.projectId) {
        return res.status(403).json({
          error: 'API key cannot access a different project scope.',
          code: 'PROJECT_SCOPE_MISMATCH',
        });
      }
      const result = await service.createOrUpdateMonitor({
        tenantId: scope.tenantId,
        projectId: scope.projectId ?? parsed.data.projectId ?? null,
        url: parsed.data.url,
        label: parsed.data.label ?? null,
        intervalSeconds: parsed.data.intervalSeconds,
        respectRobots: parsed.data.respectRobots,
        notifyOnSeverity: parsed.data.notifyOnSeverity,
        webhookUrl: parsed.data.webhookUrl ?? null,
        captureImmediately: parsed.data.captureImmediately,
      });
      return res.status(201).json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // GET /api/temporal/monitor
  router.get('/monitor', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const scope = resolveTenantScope(req);
      const requestedProject = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      const monitors = await service.listMonitors(
        scope.tenantId,
        scope.projectId ?? requestedProject ?? null
      );
      return res.json({monitors, total: monitors.length});
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // POST /api/temporal/monitor/:id/refresh
  router.post('/monitor/:id/refresh', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const scope = resolveTenantScope(req);
      const monitorId = String(req.params.id || '').trim();
      const result = await service.refreshMonitor(scope.tenantId, monitorId);
      return res.json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // DELETE /api/temporal/monitor/:id
  router.delete('/monitor/:id', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const scope = resolveTenantScope(req);
      const monitorId = String(req.params.id || '').trim();
      const deleted = await service.deleteMonitor(scope.tenantId, monitorId);
      if (!deleted) {
        return res.status(404).json({error: 'Monitor not found.', code: 'MONITOR_NOT_FOUND'});
      }
      return res.json({ok: true, monitorId});
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  // POST /api/temporal/retention/run
  router.post('/retention/run', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const parsed = RetentionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid retention policy payload.',
          code: 'VALIDATION_ERROR',
        });
      }
      const scope = resolveTenantScope(req);
      const result = await service.applyRetentionPolicy({
        tenantId: scope.tenantId,
        retentionDays: parsed.data.retentionDays,
        maxSnapshotsPerUrl: parsed.data.maxSnapshotsPerUrl,
      });
      return res.json(result);
    } catch (err) {
      return handleTemporalError(err, res);
    }
  });

  return router;
}
