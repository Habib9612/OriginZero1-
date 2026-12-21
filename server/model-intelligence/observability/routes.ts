/**
 * OriginZero Model Intelligence — Phase 8 Observability, Monitoring,
 * Alerting & Diagnostics Express Routers.
 */
import express, {type Request, type RequestHandler, type Response, Router} from 'express';
import {normalizeAndValidateUrlSyntax, SsrfBlockedError} from '../../security/ssrf.ts';
import type {TenantContext} from '../../types.ts';
import type {AlertingService} from './alertingService.ts';
import type {DiagnosticsEngine} from './diagnosticsEngine.ts';
import type {FreshnessDriftEngine} from './freshnessDriftEngine.ts';
import type {ModelPerformanceEngine} from './modelPerformanceEngine.ts';
import type {MonitoringScheduler} from './monitoringScheduler.ts';
import type {ObservabilityService} from './observabilityService.ts';
import type {BackupService} from '../operations/backupService.ts';
import type {ReadinessService} from '../operations/readinessService.ts';
import {getActiveDatabaseDriver} from '../../db/index.ts';
import {
  type AlertSeverity,
  type AlertStatus,
  type MonitoringCadence,
  type MonitoringRuleType,
  ObservabilityError,
  type TraceOperationType,
  type TraceStatus,
} from './types.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

export interface ObservabilityRouteGuards {
  beforeRead?: RequestHandler[];
  beforeMutate?: RequestHandler[];
  allowLoopbackForTests?: boolean;
}

const ROLE_RANK: Record<'viewer' | 'editor' | 'admin' | 'owner', number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

function requireTenantPrincipal(req: RequestWithTenant): {
  tenantId: string;
  projectId: string | null;
  userId: string | null;
  roleLevel: 'viewer' | 'editor' | 'admin' | 'owner';
} {
  const t = req.tenant;
  if (!t?.tenantId) {
    throw new ObservabilityError('Authentication required.', 401, 'UNAUTHENTICATED');
  }
  let roleLevel: 'viewer' | 'editor' | 'admin' | 'owner' = 'viewer';
  if (t.authMode === 'admin_key' || t.authMode === 'preview_session') {
    roleLevel = 'owner';
  } else {
    const raw = String((t as any).orgRole ?? (t as any).role ?? '').toLowerCase();
    if (raw === 'owner') roleLevel = 'owner';
    else if (raw === 'admin') roleLevel = 'admin';
    else if (raw === 'editor' || raw === 'member') roleLevel = 'editor';
    else if (raw === 'viewer') roleLevel = 'viewer';
    else if (t.authMode === 'api_key') roleLevel = 'editor';
  }
  return {
    tenantId: String(t.tenantId),
    projectId: t.projectId ? String(t.projectId) : null,
    userId: t.userId ? String(t.userId) : t.apiKeyId ? String(t.apiKeyId) : null,
    roleLevel,
  };
}

function assertRole(
  actual: 'viewer' | 'editor' | 'admin' | 'owner',
  required: 'viewer' | 'editor' | 'admin' | 'owner'
): void {
  if (ROLE_RANK[actual] < ROLE_RANK[required]) {
    throw new ObservabilityError(
      `Requires ${required} or higher permissions for this ModelOps action.`,
      403,
      'FORBIDDEN'
    );
  }
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof ObservabilityError) {
    res.status(err.statusCode).json({error: err.message, code: err.code});
    return;
  }
  if (err instanceof SsrfBlockedError) {
    res.status(400).json({error: err.message, code: err.code});
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal observability error.';
  res.status(500).json({error: msg, code: 'OBSERVABILITY_ERROR'});
}

function asyncHandler(fn: (req: RequestWithTenant, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => {
    void fn(req as RequestWithTenant, res).catch((err) => sendError(res, err));
  };
}

const VALID_RULE_TYPES = new Set<MonitoringRuleType>([
  'continuous_eval',
  'freshness',
  'drift',
  'cost',
  'latency',
]);

const VALID_CADENCES = new Set<MonitoringCadence>([
  'manual',
  'daily',
  'weekly',
  'on_source_update',
  'on_model_change',
  'on_prompt_change',
  'on_retrieval_change',
]);

const VALID_SEVERITIES = new Set<AlertSeverity>(['info', 'warning', 'critical']);

export function createObservabilityRouter(
  deps: {
    observabilityService: ObservabilityService;
    performanceEngine: ModelPerformanceEngine;
    readinessService?: ReadinessService;
    backupService?: BackupService;
    getVaultRootDir?: () => string | null;
    getSqliteDbPath?: () => string | null;
  },
  guards: ObservabilityRouteGuards = {}
): Router {
  const router = express.Router();
  const readGuards = guards.beforeRead ?? [];
  const mutateGuards = guards.beforeMutate ?? [];

  router.get(
    '/overview',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const projectId =
        typeof req.query.projectId === 'string' && req.query.projectId
          ? req.query.projectId
          : principal.projectId;
      const overview = await deps.performanceEngine.getDashboardOverview(principal.tenantId, projectId);
      res.json({overview});
    })
  );

  router.get(
    '/traces',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
      const result = await deps.observabilityService.listTraces(principal.tenantId, {
        projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
        correlationId: typeof req.query.correlationId === 'string' ? req.query.correlationId : undefined,
        operationType:
          typeof req.query.operationType === 'string'
            ? (req.query.operationType as TraceOperationType)
            : undefined,
        status: typeof req.query.status === 'string' ? (req.query.status as TraceStatus) : undefined,
        provider: typeof req.query.provider === 'string' ? req.query.provider : undefined,
        connectorId: typeof req.query.connectorId === 'string' ? req.query.connectorId : undefined,
        limit,
        offset,
      });
      res.json(result);
    })
  );

  router.get(
    '/traces/:traceId',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const detail = await deps.observabilityService.getTraceDetail(
        principal.tenantId,
        String(req.params.traceId)
      );
      if (!detail) {
        throw new ObservabilityError('Trace not found.', 404, 'TRACE_NOT_FOUND');
      }
      res.json(detail);
    })
  );

  router.get(
    '/metrics',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const metricName = typeof req.query.metricName === 'string' ? req.query.metricName : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100) || 100));
      const metrics = await deps.observabilityService.listMetrics(principal.tenantId, metricName, limit);
      res.json({metrics});
    })
  );

  router.post(
    '/metrics',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const metricName = String(body.metricName ?? '').trim();
      const value = Number(body.value);
      if (!metricName || !Number.isFinite(value)) {
        throw new ObservabilityError('metricName and numeric value are required.', 400, 'INVALID_METRIC');
      }
      const metric = await deps.observabilityService.recordMetric({
        tenantId: principal.tenantId,
        projectId: typeof body.projectId === 'string' ? body.projectId : principal.projectId,
        metricName,
        metricType:
          body.metricType === 'counter' || body.metricType === 'histogram' ? body.metricType : 'gauge',
        value,
        dimensions: body.dimensions && typeof body.dimensions === 'object' ? body.dimensions : {},
      });
      res.status(201).json({metric});
    })
  );

  router.get(
    '/settings',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const settings = await deps.observabilityService.getSettings(principal.tenantId);
      res.json({settings});
    })
  );

  router.put(
    '/settings',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'admin');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;

      const prefs =
        body.notificationPreferences && typeof body.notificationPreferences === 'object'
          ? (body.notificationPreferences as Record<string, any>)
          : undefined;

      if (prefs?.webhookUrl && typeof prefs.webhookUrl === 'string' && prefs.webhookUrl.trim()) {
        normalizeAndValidateUrlSyntax(prefs.webhookUrl, {
          allowLoopbackForTests: guards.allowLoopbackForTests,
        });
      }

      if (prefs?.minSeverity && !VALID_SEVERITIES.has(prefs.minSeverity)) {
        throw new ObservabilityError('Invalid minSeverity.', 400, 'INVALID_SETTINGS');
      }

      const settings = await deps.observabilityService.updateSettings({
        tenantId: principal.tenantId,
        traceRetentionDays:
          body.traceRetentionDays !== undefined ? Number(body.traceRetentionDays) : undefined,
        metricRetentionDays:
          body.metricRetentionDays !== undefined ? Number(body.metricRetentionDays) : undefined,
        storePromptPreviews:
          body.storePromptPreviews !== undefined ? Boolean(body.storePromptPreviews) : undefined,
        notificationPreferences: prefs
          ? {
              dashboardEnabled:
                prefs.dashboardEnabled !== undefined ? Boolean(prefs.dashboardEnabled) : undefined,
              emailEnabled: prefs.emailEnabled !== undefined ? Boolean(prefs.emailEnabled) : undefined,
              emailRecipients: Array.isArray(prefs.emailRecipients)
                ? prefs.emailRecipients.map((e: unknown) => String(e).trim()).filter(Boolean)
                : undefined,
              webhookEnabled:
                prefs.webhookEnabled !== undefined ? Boolean(prefs.webhookEnabled) : undefined,
              webhookUrl:
                prefs.webhookUrl === null
                  ? null
                  : typeof prefs.webhookUrl === 'string'
                    ? prefs.webhookUrl.trim() || null
                    : undefined,
              minSeverity: prefs.minSeverity,
            }
          : undefined,
        updatedByUserId: principal.userId,
      });
      res.json({settings});
    })
  );

  router.post(
    '/prune',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'admin');
      const result = await deps.observabilityService.pruneExpiredTraces(principal.tenantId);
      res.json(result);
    })
  );

  router.get(
    '/readiness',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'admin');
      if (!deps.readinessService) {
        throw new ObservabilityError(
          'Production readiness service is not configured.',
          503,
          'READINESS_UNAVAILABLE'
        );
      }
      const readiness = await deps.readinessService.getReport(principal.tenantId);
      res.json({readiness});
    })
  );

  router.post(
    '/backups/verify',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'admin');
      if (!deps.backupService) {
        throw new ObservabilityError(
          'Backup verification service is not configured.',
          503,
          'BACKUP_UNAVAILABLE'
        );
      }
      const driver = getActiveDatabaseDriver();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const verifyVault = body.verifyVault !== false;
      const createSnapshot = Boolean(body.createSnapshot);

      let vaultIntegrity = null;
      const vaultRoot = deps.getVaultRootDir?.() ?? null;
      if (verifyVault && vaultRoot) {
        let expectedKeys: string[] = [];
        try {
          const rows = (await deps.observabilityService.store.queryAll(
            `SELECT DISTINCT storage_key FROM mi_artifact_versions WHERE tenant_id = ? AND storage_driver = 'local'`,
            [principal.tenantId]
          )) as Array<{storage_key?: string}>;
          expectedKeys = rows.map((r) => String(r.storage_key ?? '')).filter(Boolean);
        } catch {
          expectedKeys = [];
        }
        vaultIntegrity = await deps.backupService.verifyLocalRawVaultIntegrity(
          vaultRoot,
          expectedKeys
        );
      }

      let sqliteBackup = null;
      const sqlitePath = deps.getSqliteDbPath?.() ?? null;
      if (createSnapshot && driver === 'sqlite' && sqlitePath) {
        sqliteBackup = await deps.backupService.createSqliteBackup(sqlitePath);
      }

      res.json({
        driver,
        status: deps.backupService.readStatus(),
        ...(vaultIntegrity ? {vaultIntegrity} : {}),
        ...(sqliteBackup ? {sqliteBackup} : {}),
        ...(driver === 'postgres' ? {postgresGuidance: deps.backupService.getPostgresBackupGuidance()} : {}),
      });
    })
  );

  return router;
}

export function createMonitoringRouter(
  deps: {
    monitoringScheduler: MonitoringScheduler;
    driftEngine: FreshnessDriftEngine;
    performanceEngine: ModelPerformanceEngine;
  },
  guards: ObservabilityRouteGuards = {}
): Router {
  const router = express.Router();
  const readGuards = guards.beforeRead ?? [];
  const mutateGuards = guards.beforeMutate ?? [];

  router.get(
    '/rules',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const rules = await deps.monitoringScheduler.store.listMonitoringRules(
        principal.tenantId,
        typeof req.query.projectId === 'string' ? req.query.projectId : undefined
      );
      res.json({rules});
    })
  );

  router.post(
    '/rules',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const name = String(body.name ?? '').trim();
      const ruleType = String(body.ruleType ?? '') as MonitoringRuleType;
      const scheduleCadence = String(body.scheduleCadence ?? 'daily') as MonitoringCadence;

      if (!name) {
        throw new ObservabilityError('Rule name is required.', 400, 'INVALID_RULE');
      }
      if (!VALID_RULE_TYPES.has(ruleType)) {
        throw new ObservabilityError('Unsupported monitoring ruleType.', 400, 'INVALID_RULE');
      }
      if (!VALID_CADENCES.has(scheduleCadence)) {
        throw new ObservabilityError('Unsupported scheduleCadence.', 400, 'INVALID_RULE');
      }

      const rule = await deps.monitoringScheduler.createRule({
        tenantId: principal.tenantId,
        projectId: typeof body.projectId === 'string' ? body.projectId : principal.projectId,
        name,
        ruleType,
        scheduleCadence,
        datasetId: typeof body.datasetId === 'string' ? body.datasetId : null,
        datasetVersionId: typeof body.datasetVersionId === 'string' ? body.datasetVersionId : null,
        modelId: typeof body.modelId === 'string' ? body.modelId : null,
        workspaceId: typeof body.workspaceId === 'string' ? body.workspaceId : null,
        connectorId: typeof body.connectorId === 'string' ? body.connectorId : null,
        spaceId: typeof body.spaceId === 'string' ? body.spaceId : null,
        thresholds: body.thresholds && typeof body.thresholds === 'object' ? body.thresholds : {},
        notificationChannels: Array.isArray(body.notificationChannels)
          ? body.notificationChannels.map(String)
          : ['dashboard'],
        isEnabled: body.isEnabled !== false,
        createdByUserId: principal.userId,
      });
      res.status(201).json({rule});
    })
  );

  router.patch(
    '/rules/:ruleId',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      if (body.scheduleCadence !== undefined && !VALID_CADENCES.has(body.scheduleCadence)) {
        throw new ObservabilityError('Unsupported scheduleCadence.', 400, 'INVALID_RULE');
      }
      const updated = await deps.monitoringScheduler.store.updateMonitoringRuleSchedule(
        principal.tenantId,
        String(req.params.ruleId),
        {
          isEnabled: body.isEnabled !== undefined ? Boolean(body.isEnabled) : undefined,
          thresholds: body.thresholds && typeof body.thresholds === 'object' ? body.thresholds : undefined,
          scheduleCadence: body.scheduleCadence,
        }
      );
      if (!updated) {
        throw new ObservabilityError('Monitoring rule not found.', 404, 'RULE_NOT_FOUND');
      }
      res.json({rule: updated});
    })
  );

  router.delete(
    '/rules/:ruleId',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const deleted = await deps.monitoringScheduler.store.deleteMonitoringRule(
        principal.tenantId,
        String(req.params.ruleId)
      );
      if (!deleted) {
        throw new ObservabilityError('Monitoring rule not found.', 404, 'RULE_NOT_FOUND');
      }
      res.json({deleted: true});
    })
  );

  router.post(
    '/rules/:ruleId/run',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const rule = await deps.monitoringScheduler.store.getMonitoringRule(
        principal.tenantId,
        String(req.params.ruleId)
      );
      if (!rule) {
        throw new ObservabilityError('Monitoring rule not found.', 404, 'RULE_NOT_FOUND');
      }
      const run = await deps.monitoringScheduler.executeRule(rule, 'manual');
      res.status(201).json({run});
    })
  );

  router.get(
    '/runs',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const ruleId = typeof req.query.ruleId === 'string' ? req.query.ruleId : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
      const runs = await deps.monitoringScheduler.store.listMonitoringRuns(
        principal.tenantId,
        ruleId,
        limit
      );
      res.json({runs});
    })
  );

  router.get(
    '/models/performance',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const models = await deps.performanceEngine.getModelPerformance(
        principal.tenantId,
        typeof req.query.projectId === 'string' ? req.query.projectId : principal.projectId
      );
      res.json({models});
    })
  );

  router.get(
    '/drift/reports',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20) || 20));
      const reports = await deps.monitoringScheduler.store.listDriftReports(principal.tenantId, limit);
      res.json({reports});
    })
  );

  router.post(
    '/drift/analyze',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const report = await deps.driftEngine.analyzeTenant({
        tenantId: principal.tenantId,
        projectId: typeof body.projectId === 'string' ? body.projectId : principal.projectId,
        scopeType:
          body.scopeType === 'space' ||
          body.scopeType === 'connector' ||
          body.scopeType === 'temporal' ||
          body.scopeType === 'dataset'
            ? body.scopeType
            : 'tenant',
        scopeId: typeof body.scopeId === 'string' ? body.scopeId : null,
        staleThresholdHours:
          body.staleThresholdHours !== undefined ? Number(body.staleThresholdHours) : 24,
        saveReport: true,
      });
      res.status(201).json({report});
    })
  );

  return router;
}

export function createAlertsRouter(
  alertingService: AlertingService,
  guards: ObservabilityRouteGuards = {}
): Router {
  const router = express.Router();
  const readGuards = guards.beforeRead ?? [];
  const mutateGuards = guards.beforeMutate ?? [];

  router.get(
    '/',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const status =
        req.query.status === 'open' ||
        req.query.status === 'acknowledged' ||
        req.query.status === 'resolved'
          ? (req.query.status as AlertStatus)
          : undefined;
      const severity =
        typeof req.query.severity === 'string' && VALID_SEVERITIES.has(req.query.severity as AlertSeverity)
          ? (req.query.severity as AlertSeverity)
          : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100) || 100));
      const alerts = await alertingService.listAlerts(principal.tenantId, {
        status,
        severity,
        projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
        limit,
      });
      res.json({alerts});
    })
  );

  router.get(
    '/:alertId/events',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const alert = await alertingService.store.getAlertById(
        principal.tenantId,
        String(req.params.alertId)
      );
      if (!alert) {
        throw new ObservabilityError('Alert not found.', 404, 'ALERT_NOT_FOUND');
      }
      const events = await alertingService.listAlertEvents(principal.tenantId, alert.alertId);
      res.json({alert, events});
    })
  );

  router.post(
    '/:alertId/acknowledge',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const alert = await alertingService.acknowledgeAlert(
        principal.tenantId,
        String(req.params.alertId),
        principal.userId
      );
      if (!alert) {
        throw new ObservabilityError('Alert not found.', 404, 'ALERT_NOT_FOUND');
      }
      res.json({alert});
    })
  );

  router.post(
    '/:alertId/resolve',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const alert = await alertingService.resolveAlert(
        principal.tenantId,
        String(req.params.alertId),
        principal.userId
      );
      if (!alert) {
        throw new ObservabilityError('Alert not found.', 404, 'ALERT_NOT_FOUND');
      }
      res.json({alert});
    })
  );

  return router;
}

export function createDiagnosticsRouter(
  diagnosticsEngine: DiagnosticsEngine,
  store: AlertingService['store'],
  guards: ObservabilityRouteGuards = {}
): Router {
  const router = express.Router();
  const readGuards = guards.beforeRead ?? [];
  const mutateGuards = guards.beforeMutate ?? [];

  router.get(
    '/',
    ...readGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
      const reports = await store.listDiagnosticReports(principal.tenantId, limit);
      res.json({reports});
    })
  );

  router.post(
    '/analyze',
    ...mutateGuards,
    asyncHandler(async (req, res) => {
      const principal = requireTenantPrincipal(req);
      assertRole(principal.roleLevel, 'editor');
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const report = await diagnosticsEngine.diagnose({
        tenantId: principal.tenantId,
        projectId: typeof body.projectId === 'string' ? body.projectId : principal.projectId,
        alertId: typeof body.alertId === 'string' ? body.alertId : null,
        evalRunId: typeof body.evalRunId === 'string' ? body.evalRunId : null,
        traceId: typeof body.traceId === 'string' ? body.traceId : null,
        problemSummary: typeof body.problemSummary === 'string' ? body.problemSummary : undefined,
        lookbackHours: body.lookbackHours !== undefined ? Number(body.lookbackHours) : 48,
      });
      if (body.alertId && typeof body.alertId === 'string') {
        await store.attachDiagnosticToAlert(principal.tenantId, body.alertId, report.diagnosticId);
      }
      res.status(201).json({report});
    })
  );

  return router;
}
