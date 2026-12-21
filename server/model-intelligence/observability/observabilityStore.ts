/**
 * OriginZero Model Intelligence — Phase 8 Dual-Driver Observability & ModelOps Store.
 *
 * Supports SQLite and PostgreSQL using parameterized queries and strict tenant isolation.
 * Automatically sanitizes credentials, tokens, and raw private content from attributes/metadata.
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {redactUrl} from '../../security/ssrf.ts';
import {
  ObservabilityError,
  type AlertEventRecord,
  type AlertRecord,
  type AlertSeverity,
  type AlertStatus,
  type CostSource,
  type DiagnosticReportRecord,
  type DriftFinding,
  type DriftReportRecord,
  type ErrorCategory,
  type MonitoringCadence,
  type MonitoringRuleRecord,
  type MonitoringRuleType,
  type MonitoringRunRecord,
  type MonitoringThresholds,
  type ObservabilityMetricRecord,
  type ObservabilitySettingsRecord,
  type ObservabilitySpanRecord,
  type ObservabilityTraceRecord,
  type SupportingEvidenceItem,
  type TraceOperationType,
  type TraceStatus,
} from './types.ts';

export const SQLITE_OBSERVABILITY_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_observability_traces (
  trace_id TEXT PRIMARY KEY,
  correlation_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  actor_type TEXT NOT NULL DEFAULT 'system',
  actor_id TEXT NOT NULL DEFAULT 'system',
  operation_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  error_category TEXT,
  error_message TEXT,
  provider TEXT,
  model_name TEXT,
  model_id TEXT,
  retrieval_strategy TEXT,
  connector_id TEXT,
  space_id TEXT,
  workspace_id TEXT,
  dataset_id TEXT,
  dataset_version_id TEXT,
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL,
  cost_source TEXT NOT NULL DEFAULT 'unknown',
  duration_ms REAL NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  retention_expires_at TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_tenant_created ON mi_observability_traces(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_correlation ON mi_observability_traces(tenant_id, correlation_id);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_op ON mi_observability_traces(tenant_id, operation_type, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_retention ON mi_observability_traces(retention_expires_at);

CREATE TABLE IF NOT EXISTS mi_observability_spans (
  span_id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL REFERENCES mi_observability_traces(trace_id) ON DELETE CASCADE,
  parent_span_id TEXT,
  tenant_id TEXT NOT NULL,
  span_name TEXT NOT NULL,
  operation_stage TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  error_category TEXT,
  error_message TEXT,
  duration_ms REAL NOT NULL DEFAULT 0,
  attributes_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_obs_spans_trace ON mi_observability_spans(trace_id, started_at ASC);
CREATE INDEX IF NOT EXISTS idx_mi_obs_spans_tenant ON mi_observability_spans(tenant_id, operation_stage);

CREATE TABLE IF NOT EXISTS mi_observability_metrics (
  metric_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  metric_name TEXT NOT NULL,
  metric_type TEXT NOT NULL DEFAULT 'gauge',
  value REAL NOT NULL,
  dimensions_json TEXT NOT NULL DEFAULT '{}',
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_obs_metrics_lookup ON mi_observability_metrics(tenant_id, metric_name, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_observability_settings (
  tenant_id TEXT PRIMARY KEY,
  trace_retention_days INTEGER NOT NULL DEFAULT 30,
  metric_retention_days INTEGER NOT NULL DEFAULT 90,
  store_prompt_previews INTEGER NOT NULL DEFAULT 0,
  notification_preferences_json TEXT NOT NULL DEFAULT '{}',
  updated_by_user_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mi_monitoring_rules (
  rule_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  name TEXT NOT NULL,
  rule_type TEXT NOT NULL DEFAULT 'continuous_eval',
  schedule_cadence TEXT NOT NULL DEFAULT 'daily',
  dataset_id TEXT,
  dataset_version_id TEXT,
  model_id TEXT,
  workspace_id TEXT,
  connector_id TEXT,
  space_id TEXT,
  thresholds_json TEXT NOT NULL DEFAULT '{}',
  notification_channels_json TEXT NOT NULL DEFAULT '["dashboard"]',
  is_enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_mon_rules_tenant ON mi_monitoring_rules(tenant_id, is_enabled, schedule_cadence);
CREATE INDEX IF NOT EXISTS idx_mi_mon_rules_due ON mi_monitoring_rules(is_enabled, next_run_at);

CREATE TABLE IF NOT EXISTS mi_monitoring_runs (
  run_id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES mi_monitoring_rules(rule_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  trigger_reason TEXT NOT NULL DEFAULT 'scheduled',
  status TEXT NOT NULL DEFAULT 'running',
  checks_executed INTEGER NOT NULL DEFAULT 0,
  breaches_detected INTEGER NOT NULL DEFAULT 0,
  eval_run_id TEXT,
  summary_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_mi_mon_runs_tenant ON mi_monitoring_runs(tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_mon_runs_rule ON mi_monitoring_runs(rule_id, started_at DESC);

CREATE TABLE IF NOT EXISTS mi_diagnostic_reports (
  diagnostic_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  alert_id TEXT,
  eval_run_id TEXT,
  trace_id TEXT,
  problem_summary TEXT NOT NULL,
  affected_component TEXT NOT NULL,
  likely_cause TEXT NOT NULL,
  confidence_level TEXT NOT NULL DEFAULT 'medium',
  supporting_evidence_json TEXT NOT NULL DEFAULT '[]',
  recommended_action TEXT NOT NULL,
  deterministic_rules_matched_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_diag_tenant ON mi_diagnostic_reports(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_alerts (
  alert_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  rule_id TEXT REFERENCES mi_monitoring_rules(rule_id) ON DELETE SET NULL,
  monitoring_run_id TEXT REFERENCES mi_monitoring_runs(run_id) ON DELETE SET NULL,
  source_component TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  status TEXT NOT NULL DEFAULT 'open',
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  metric_name TEXT,
  threshold_value REAL,
  actual_value REAL,
  affected_resource_type TEXT,
  affected_resource_id TEXT,
  diagnostic_report_id TEXT REFERENCES mi_diagnostic_reports(diagnostic_id) ON DELETE SET NULL,
  acknowledged_by_user_id TEXT,
  acknowledged_at TEXT,
  resolved_by_user_id TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_alerts_tenant_status ON mi_alerts(tenant_id, status, severity, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_alert_events (
  event_id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL REFERENCES mi_alerts(alert_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_id TEXT,
  channel TEXT,
  outcome TEXT NOT NULL DEFAULT 'delivered',
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_alert_events_alert ON mi_alert_events(alert_id, created_at ASC);

CREATE TABLE IF NOT EXISTS mi_drift_reports (
  drift_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  scope_type TEXT NOT NULL DEFAULT 'tenant',
  scope_id TEXT,
  status TEXT NOT NULL DEFAULT 'healthy',
  freshness_score REAL NOT NULL DEFAULT 100,
  quality_score REAL NOT NULL DEFAULT 100,
  knowledge_score REAL NOT NULL DEFAULT 100,
  governance_score REAL NOT NULL DEFAULT 100,
  stale_resources_count INTEGER NOT NULL DEFAULT 0,
  failed_syncs_count INTEGER NOT NULL DEFAULT 0,
  extraction_failures_count INTEGER NOT NULL DEFAULT 0,
  empty_docs_count INTEGER NOT NULL DEFAULT 0,
  outdated_chunks_count INTEGER NOT NULL DEFAULT 0,
  missing_embeddings_count INTEGER NOT NULL DEFAULT 0,
  broken_evidence_count INTEGER NOT NULL DEFAULT 0,
  revoked_access_count INTEGER NOT NULL DEFAULT 0,
  training_blocked_count INTEGER NOT NULL DEFAULT 0,
  findings_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_drift_tenant ON mi_drift_reports(tenant_id, created_at DESC);
`;

export const SQLITE_OBSERVABILITY_DOWN_SQL = `
DROP TABLE IF EXISTS mi_drift_reports;
DROP TABLE IF EXISTS mi_alert_events;
DROP TABLE IF EXISTS mi_alerts;
DROP TABLE IF EXISTS mi_diagnostic_reports;
DROP TABLE IF EXISTS mi_monitoring_runs;
DROP TABLE IF EXISTS mi_monitoring_rules;
DROP TABLE IF EXISTS mi_observability_settings;
DROP TABLE IF EXISTS mi_observability_metrics;
DROP TABLE IF EXISTS mi_observability_spans;
DROP TABLE IF EXISTS mi_observability_traces;
`;

const initializedSqliteDbs = new WeakSet<DatabaseSync>();

export function applySqliteObservabilitySchema(db: DatabaseSync): void {
  if (initializedSqliteDbs.has(db)) return;
  db.exec(SQLITE_OBSERVABILITY_UP_SQL);
  initializedSqliteDbs.add(db);
}

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const FORBIDDEN_TELEMETRY_KEYS = new Set([
  'apikey',
  'api_key',
  'secret',
  'password',
  'passwd',
  'token',
  'access_token',
  'refresh_token',
  'credential',
  'ciphertext',
  'ciphertextb64',
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-goog-api-key',
  'privatekey',
  'rawtext',
  'rawcontent',
  'documentcontent',
  'contenttext',
  'messages',
  'prompt',
  'completion',
  'response',
  'answer',
]);

function scrubInlineSecrets(val: string): string {
  if (/^(?:Bearer\s+\S+|sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AIza[0-9A-Za-z_-]{10,})$/i.test(val.trim())) {
    return '[REDACTED_SECRET]';
  }
  return val
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{6,}/gi, 'Bearer [REDACTED_SECRET]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[REDACTED_SECRET]')
    .replace(/\bghp_[A-Za-z0-9]{8,}/g, '[REDACTED_SECRET]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]');
}

export function sanitizeTelemetryPayload(
  obj: Record<string, unknown> | undefined | null
): Record<string, unknown> {
  if (!obj || typeof obj !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    const lower = key.toLowerCase();
    if (
      FORBIDDEN_TELEMETRY_KEYS.has(lower) ||
      /secret|password|token|apikey|api_key|credential|auth_header/i.test(lower)
    ) {
      clean[key] = '[REDACTED]';
      continue;
    }
    if (typeof val === 'string') {
      if (lower.includes('url') && (val.startsWith('http://') || val.startsWith('https://'))) {
        clean[key] = redactUrl(val);
      } else {
        const scrubbed = scrubInlineSecrets(val);
        clean[key] = scrubbed.length > 400 ? `${scrubbed.slice(0, 400)}…` : scrubbed;
      }
    } else if (
      typeof val === 'number' ||
      typeof val === 'boolean' ||
      val === null
    ) {
      clean[key] = val;
    } else if (Array.isArray(val)) {
      clean[key] = val.slice(0, 25);
    } else if (typeof val === 'object') {
      clean[key] = sanitizeTelemetryPayload(val as Record<string, unknown>);
    }
  }
  return clean;
}

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

export class ObservabilityStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      applySqliteObservabilitySchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
    const raw = (pDb as any).rawDb ?? (pDb as any).db;
    if (!raw) {
      throw new ObservabilityError('Database handle unavailable for observability.', 503, 'DB_UNAVAILABLE');
    }
    applySqliteObservabilitySchema(raw);
    return {driver: 'sqlite', db: raw};
  }

  async queryAll(sql: string, params: unknown[] = []): Promise<any[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      return backend.db.prepare(sql).all(...(params as any[])) as any[];
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return res.rows as any[];
  }

  async queryOne(sql: string, params: unknown[] = []): Promise<any | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{changes: number}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const info = backend.db.prepare(sql).run(...(params as any[])) as {changes?: number | bigint};
      return {changes: Number(info.changes ?? 0)};
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return {changes: Number(res.rowCount ?? 0)};
  }

  async tableExists(tableName: string): Promise<boolean> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
        .get(tableName) as {name?: string} | undefined;
      return Boolean(row?.name);
    }
    const res = await backend.db.executeQuery(
      `SELECT to_regclass($1) AS tbl`,
      [tableName]
    );
    return Boolean(res.rows[0]?.tbl);
  }

  // ── Settings & Retention ───────────────────────────────────────────────────

  async getSettings(tenantId: string): Promise<ObservabilitySettingsRecord> {
    const row = await this.queryOne(
      `SELECT * FROM mi_observability_settings WHERE tenant_id = ? LIMIT 1`,
      [tenantId]
    );
    if (!row) {
      return {
        tenantId,
        traceRetentionDays: 30,
        metricRetentionDays: 90,
        storePromptPreviews: false,
        notificationPreferences: {
          dashboardEnabled: true,
          emailEnabled: false,
          emailRecipients: [],
          webhookEnabled: false,
          webhookUrl: null,
          minSeverity: 'warning',
        },
        updatedByUserId: null,
        updatedAt: new Date(0).toISOString(),
      };
    }
    const prefs = safeJsonParse<Partial<ObservabilitySettingsRecord['notificationPreferences']>>(
      row.notification_preferences_json,
      {}
    );
    return {
      tenantId: String(row.tenant_id),
      traceRetentionDays: Number(row.trace_retention_days ?? 30),
      metricRetentionDays: Number(row.metric_retention_days ?? 90),
      storePromptPreviews: Number(row.store_prompt_previews ?? 0) === 1,
      notificationPreferences: {
        dashboardEnabled: prefs.dashboardEnabled ?? true,
        emailEnabled: prefs.emailEnabled ?? false,
        emailRecipients: Array.isArray(prefs.emailRecipients) ? prefs.emailRecipients : [],
        webhookEnabled: prefs.webhookEnabled ?? false,
        webhookUrl: prefs.webhookUrl ?? null,
        minSeverity: (prefs.minSeverity as AlertSeverity) ?? 'warning',
      },
      updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : null,
      updatedAt: String(row.updated_at),
    };
  }

  async upsertSettings(input: {
    tenantId: string;
    traceRetentionDays?: number;
    metricRetentionDays?: number;
    storePromptPreviews?: boolean;
    notificationPreferences?: Partial<ObservabilitySettingsRecord['notificationPreferences']>;
    updatedByUserId?: string | null;
  }): Promise<ObservabilitySettingsRecord> {
    const current = await this.getSettings(input.tenantId);
    const traceDays = Math.min(365, Math.max(1, Math.trunc(input.traceRetentionDays ?? current.traceRetentionDays)));
    const metricDays = Math.min(730, Math.max(1, Math.trunc(input.metricRetentionDays ?? current.metricRetentionDays)));
    const storePrompts = input.storePromptPreviews ?? current.storePromptPreviews;
    const prefs = {
      ...current.notificationPreferences,
      ...(input.notificationPreferences ?? {}),
    };
    const now = new Date().toISOString();

    await this.execute(
      `INSERT INTO mi_observability_settings (
        tenant_id, trace_retention_days, metric_retention_days, store_prompt_previews,
        notification_preferences_json, updated_by_user_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        trace_retention_days = excluded.trace_retention_days,
        metric_retention_days = excluded.metric_retention_days,
        store_prompt_previews = excluded.store_prompt_previews,
        notification_preferences_json = excluded.notification_preferences_json,
        updated_by_user_id = excluded.updated_by_user_id,
        updated_at = excluded.updated_at`,
      [
        input.tenantId,
        traceDays,
        metricDays,
        storePrompts ? 1 : 0,
        JSON.stringify(prefs),
        input.updatedByUserId ?? null,
        now,
      ]
    );
    return this.getSettings(input.tenantId);
  }

  // ── Traces & Spans ─────────────────────────────────────────────────────────

  private mapTraceRow(row: any): ObservabilityTraceRecord {
    return {
      traceId: String(row.trace_id),
      correlationId: String(row.correlation_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      actorType: String(row.actor_type ?? 'system'),
      actorId: String(row.actor_id ?? 'system'),
      operationType: String(row.operation_type) as TraceOperationType,
      status: String(row.status) as TraceStatus,
      errorCategory: row.error_category ? (String(row.error_category) as ErrorCategory) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      provider: row.provider ? String(row.provider) : null,
      modelName: row.model_name ? String(row.model_name) : null,
      modelId: row.model_id ? String(row.model_id) : null,
      retrievalStrategy: row.retrieval_strategy ? String(row.retrieval_strategy) : null,
      connectorId: row.connector_id ? String(row.connector_id) : null,
      spaceId: row.space_id ? String(row.space_id) : null,
      workspaceId: row.workspace_id ? String(row.workspace_id) : null,
      datasetId: row.dataset_id ? String(row.dataset_id) : null,
      datasetVersionId: row.dataset_version_id ? String(row.dataset_version_id) : null,
      evidenceRefs: safeJsonParse<string[]>(row.evidence_refs_json, []),
      inputTokens: Number(row.input_tokens ?? 0),
      outputTokens: Number(row.output_tokens ?? 0),
      estimatedCostUsd: row.estimated_cost_usd !== null && row.estimated_cost_usd !== undefined
        ? Number(row.estimated_cost_usd)
        : null,
      costSource: String(row.cost_source ?? 'unknown') as CostSource,
      durationMs: Number(row.duration_ms ?? 0),
      metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
      retentionExpiresAt: row.retention_expires_at ? String(row.retention_expires_at) : null,
      startedAt: String(row.started_at),
      completedAt: String(row.completed_at),
      createdAt: String(row.created_at),
    };
  }

  private mapSpanRow(row: any): ObservabilitySpanRecord {
    return {
      spanId: String(row.span_id),
      traceId: String(row.trace_id),
      parentSpanId: row.parent_span_id ? String(row.parent_span_id) : null,
      tenantId: String(row.tenant_id),
      spanName: String(row.span_name),
      operationStage: String(row.operation_stage),
      status: String(row.status) as TraceStatus,
      errorCategory: row.error_category ? (String(row.error_category) as ErrorCategory) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      durationMs: Number(row.duration_ms ?? 0),
      attributes: safeJsonParse<Record<string, string | number | boolean | null>>(row.attributes_json, {}),
      startedAt: String(row.started_at),
      completedAt: String(row.completed_at),
    };
  }

  async insertTraceWithSpans(input: {
    traceId?: string;
    correlationId: string;
    tenantId: string;
    projectId?: string | null;
    actorType?: string;
    actorId?: string;
    operationType: TraceOperationType;
    status: TraceStatus;
    errorCategory?: ErrorCategory | null;
    errorMessage?: string | null;
    provider?: string | null;
    modelName?: string | null;
    modelId?: string | null;
    retrievalStrategy?: string | null;
    connectorId?: string | null;
    spaceId?: string | null;
    workspaceId?: string | null;
    datasetId?: string | null;
    datasetVersionId?: string | null;
    evidenceRefs?: string[];
    inputTokens?: number;
    outputTokens?: number;
    estimatedCostUsd?: number | null;
    costSource?: CostSource;
    durationMs: number;
    metadata?: Record<string, unknown>;
    retentionDays?: number;
    startedAt: string;
    completedAt: string;
    spans?: Array<{
      spanId?: string;
      parentSpanId?: string | null;
      spanName: string;
      operationStage: string;
      status: TraceStatus;
      errorCategory?: ErrorCategory | null;
      errorMessage?: string | null;
      durationMs: number;
      attributes?: Record<string, unknown>;
      startedAt: string;
      completedAt: string;
    }>;
  }): Promise<ObservabilityTraceRecord> {
    const traceId = input.traceId || `tr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const now = new Date().toISOString();
    const retentionDays = input.retentionDays ?? 30;
    const expiresAt = new Date(Date.now() + retentionDays * 86_400_000).toISOString();
    const cleanMeta = sanitizeTelemetryPayload(input.metadata);
    const safeErrorMsg = input.errorMessage ? input.errorMessage.slice(0, 500) : null;

    await this.execute(
      `INSERT INTO mi_observability_traces (
        trace_id, correlation_id, tenant_id, project_id, actor_type, actor_id,
        operation_type, status, error_category, error_message,
        provider, model_name, model_id, retrieval_strategy, connector_id,
        space_id, workspace_id, dataset_id, dataset_version_id,
        evidence_refs_json, input_tokens, output_tokens, estimated_cost_usd, cost_source,
        duration_ms, metadata_json, retention_expires_at, started_at, completed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        traceId,
        input.correlationId,
        input.tenantId,
        input.projectId ?? null,
        input.actorType ?? 'system',
        input.actorId ?? 'system',
        input.operationType,
        input.status,
        input.errorCategory ?? null,
        safeErrorMsg,
        input.provider ?? null,
        input.modelName ?? null,
        input.modelId ?? null,
        input.retrievalStrategy ?? null,
        input.connectorId ?? null,
        input.spaceId ?? null,
        input.workspaceId ?? null,
        input.datasetId ?? null,
        input.datasetVersionId ?? null,
        JSON.stringify((input.evidenceRefs ?? []).slice(0, 50)),
        Math.max(0, Math.trunc(input.inputTokens ?? 0)),
        Math.max(0, Math.trunc(input.outputTokens ?? 0)),
        input.estimatedCostUsd ?? null,
        input.costSource ?? (input.estimatedCostUsd !== null && input.estimatedCostUsd !== undefined ? 'estimated' : 'unknown'),
        Number(Math.max(0, input.durationMs).toFixed(2)),
        JSON.stringify(cleanMeta),
        expiresAt,
        input.startedAt,
        input.completedAt,
        now,
      ]
    );

    for (const s of input.spans ?? []) {
      const spanId = s.spanId || `sp_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      const cleanAttrs = sanitizeTelemetryPayload(s.attributes);
      await this.execute(
        `INSERT INTO mi_observability_spans (
          span_id, trace_id, parent_span_id, tenant_id, span_name, operation_stage,
          status, error_category, error_message, duration_ms, attributes_json, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          spanId,
          traceId,
          s.parentSpanId ?? null,
          input.tenantId,
          s.spanName,
          s.operationStage,
          s.status,
          s.errorCategory ?? null,
          s.errorMessage ? s.errorMessage.slice(0, 500) : null,
          Number(Math.max(0, s.durationMs).toFixed(2)),
          JSON.stringify(cleanAttrs),
          s.startedAt,
          s.completedAt,
        ]
      );
    }

    return (await this.getTraceById(input.tenantId, traceId))!;
  }

  async getTraceById(tenantId: string, traceId: string): Promise<ObservabilityTraceRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_observability_traces WHERE tenant_id = ? AND trace_id = ? LIMIT 1`,
      [tenantId, traceId]
    );
    return row ? this.mapTraceRow(row) : null;
  }

  async listSpansForTrace(tenantId: string, traceId: string): Promise<ObservabilitySpanRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_observability_spans WHERE tenant_id = ? AND trace_id = ? ORDER BY started_at ASC`,
      [tenantId, traceId]
    );
    return rows.map((r) => this.mapSpanRow(r));
  }

  async listTraces(
    tenantId: string,
    filters: {
      projectId?: string | null;
      correlationId?: string;
      operationType?: TraceOperationType;
      status?: TraceStatus;
      provider?: string;
      connectorId?: string;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<{traces: ObservabilityTraceRecord[]; total: number}> {
    const where: string[] = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];

    if (filters.projectId) {
      where.push('project_id = ?');
      params.push(filters.projectId);
    }
    if (filters.correlationId) {
      where.push('correlation_id = ?');
      params.push(filters.correlationId);
    }
    if (filters.operationType) {
      where.push('operation_type = ?');
      params.push(filters.operationType);
    }
    if (filters.status) {
      where.push('status = ?');
      params.push(filters.status);
    }
    if (filters.provider) {
      where.push('provider = ?');
      params.push(filters.provider);
    }
    if (filters.connectorId) {
      where.push('connector_id = ?');
      params.push(filters.connectorId);
    }

    const whereSql = where.join(' AND ');
    const countRow = await this.queryOne(
      `SELECT COUNT(*) AS cnt FROM mi_observability_traces WHERE ${whereSql}`,
      params
    );
    const total = Number(countRow?.cnt ?? 0);

    const limit = Math.min(200, Math.max(1, filters.limit ?? 50));
    const offset = Math.max(0, filters.offset ?? 0);
    const rows = await this.queryAll(
      `SELECT * FROM mi_observability_traces WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return {
      traces: rows.map((r) => this.mapTraceRow(r)),
      total,
    };
  }

  async pruneExpiredTraces(tenantId: string, nowIso = new Date().toISOString()): Promise<number> {
    const res = await this.execute(
      `DELETE FROM mi_observability_traces WHERE tenant_id = ? AND retention_expires_at IS NOT NULL AND retention_expires_at <= ?`,
      [tenantId, nowIso]
    );
    return res.changes;
  }

  // ── Metrics ────────────────────────────────────────────────────────────────

  async recordMetric(input: {
    tenantId: string;
    projectId?: string | null;
    metricName: string;
    metricType?: 'counter' | 'gauge' | 'histogram';
    value: number;
    dimensions?: Record<string, string>;
    windowStart?: string;
    windowEnd?: string;
  }): Promise<ObservabilityMetricRecord> {
    const metricId = `met_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const wStart = input.windowStart ?? now;
    const wEnd = input.windowEnd ?? now;
    await this.execute(
      `INSERT INTO mi_observability_metrics (
        metric_id, tenant_id, project_id, metric_name, metric_type, value, dimensions_json, window_start, window_end, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        metricId,
        input.tenantId,
        input.projectId ?? null,
        input.metricName,
        input.metricType ?? 'gauge',
        input.value,
        JSON.stringify(input.dimensions ?? {}),
        wStart,
        wEnd,
        now,
      ]
    );
    return {
      metricId,
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      metricName: input.metricName,
      metricType: input.metricType ?? 'gauge',
      value: input.value,
      dimensions: input.dimensions ?? {},
      windowStart: wStart,
      windowEnd: wEnd,
      createdAt: now,
    };
  }

  async listMetrics(
    tenantId: string,
    metricName?: string,
    limit = 100
  ): Promise<ObservabilityMetricRecord[]> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (metricName) {
      clauses.push('metric_name = ?');
      params.push(metricName);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_observability_metrics WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      [...params, Math.min(500, Math.max(1, limit))]
    );
    return rows.map((r) => ({
      metricId: String(r.metric_id),
      tenantId: String(r.tenant_id),
      projectId: r.project_id ? String(r.project_id) : null,
      metricName: String(r.metric_name),
      metricType: String(r.metric_type) as 'counter' | 'gauge' | 'histogram',
      value: Number(r.value),
      dimensions: safeJsonParse<Record<string, string>>(r.dimensions_json, {}),
      windowStart: String(r.window_start),
      windowEnd: String(r.window_end),
      createdAt: String(r.created_at),
    }));
  }

  // ── Monitoring Rules & Runs ────────────────────────────────────────────────

  private mapRuleRow(row: any): MonitoringRuleRecord {
    return {
      ruleId: String(row.rule_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      name: String(row.name),
      ruleType: String(row.rule_type) as MonitoringRuleType,
      scheduleCadence: String(row.schedule_cadence) as MonitoringCadence,
      datasetId: row.dataset_id ? String(row.dataset_id) : null,
      datasetVersionId: row.dataset_version_id ? String(row.dataset_version_id) : null,
      modelId: row.model_id ? String(row.model_id) : null,
      workspaceId: row.workspace_id ? String(row.workspace_id) : null,
      connectorId: row.connector_id ? String(row.connector_id) : null,
      spaceId: row.space_id ? String(row.space_id) : null,
      thresholds: safeJsonParse<MonitoringThresholds>(row.thresholds_json, {}),
      notificationChannels: safeJsonParse<string[]>(row.notification_channels_json, ['dashboard']),
      isEnabled: Number(row.is_enabled ?? 1) === 1,
      lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
      nextRunAt: row.next_run_at ? String(row.next_run_at) : null,
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async createMonitoringRule(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    ruleType: MonitoringRuleType;
    scheduleCadence: MonitoringCadence;
    datasetId?: string | null;
    datasetVersionId?: string | null;
    modelId?: string | null;
    workspaceId?: string | null;
    connectorId?: string | null;
    spaceId?: string | null;
    thresholds: MonitoringThresholds;
    notificationChannels?: string[];
    isEnabled?: boolean;
    nextRunAt?: string | null;
    createdByUserId?: string | null;
  }): Promise<MonitoringRuleRecord> {
    const ruleId = `mrule_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_monitoring_rules (
        rule_id, tenant_id, project_id, name, rule_type, schedule_cadence,
        dataset_id, dataset_version_id, model_id, workspace_id, connector_id, space_id,
        thresholds_json, notification_channels_json, is_enabled, last_run_at, next_run_at,
        created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      [
        ruleId,
        input.tenantId,
        input.projectId ?? null,
        input.name.trim(),
        input.ruleType,
        input.scheduleCadence,
        input.datasetId ?? null,
        input.datasetVersionId ?? null,
        input.modelId ?? null,
        input.workspaceId ?? null,
        input.connectorId ?? null,
        input.spaceId ?? null,
        JSON.stringify(input.thresholds ?? {}),
        JSON.stringify(input.notificationChannels ?? ['dashboard']),
        input.isEnabled === false ? 0 : 1,
        input.nextRunAt ?? null,
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getMonitoringRule(input.tenantId, ruleId))!;
  }

  async getMonitoringRule(tenantId: string, ruleId: string): Promise<MonitoringRuleRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_monitoring_rules WHERE tenant_id = ? AND rule_id = ? LIMIT 1`,
      [tenantId, ruleId]
    );
    return row ? this.mapRuleRow(row) : null;
  }

  async listMonitoringRules(tenantId: string, projectId?: string | null): Promise<MonitoringRuleRecord[]> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (projectId) {
      clauses.push('project_id = ?');
      params.push(projectId);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_monitoring_rules WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC`,
      params
    );
    return rows.map((r) => this.mapRuleRow(r));
  }

  async listDueMonitoringRules(nowIso: string, limit = 20): Promise<MonitoringRuleRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_monitoring_rules
       WHERE is_enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
       ORDER BY next_run_at ASC LIMIT ?`,
      [nowIso, limit]
    );
    return rows.map((r) => this.mapRuleRow(r));
  }

  async listEventMonitoringRules(
    tenantId: string,
    cadence: MonitoringCadence
  ): Promise<MonitoringRuleRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_monitoring_rules
       WHERE tenant_id = ? AND is_enabled = 1 AND schedule_cadence = ?`,
      [tenantId, cadence]
    );
    return rows.map((r) => this.mapRuleRow(r));
  }

  async updateMonitoringRuleSchedule(
    tenantId: string,
    ruleId: string,
    updates: {
      isEnabled?: boolean;
      lastRunAt?: string | null;
      nextRunAt?: string | null;
      thresholds?: MonitoringThresholds;
      scheduleCadence?: MonitoringCadence;
    }
  ): Promise<MonitoringRuleRecord | null> {
    const existing = await this.getMonitoringRule(tenantId, ruleId);
    if (!existing) return null;
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE mi_monitoring_rules
       SET is_enabled = ?, last_run_at = ?, next_run_at = ?, thresholds_json = ?, schedule_cadence = ?, updated_at = ?
       WHERE tenant_id = ? AND rule_id = ?`,
      [
        updates.isEnabled !== undefined ? (updates.isEnabled ? 1 : 0) : existing.isEnabled ? 1 : 0,
        updates.lastRunAt !== undefined ? updates.lastRunAt : existing.lastRunAt,
        updates.nextRunAt !== undefined ? updates.nextRunAt : existing.nextRunAt,
        JSON.stringify(updates.thresholds ?? existing.thresholds),
        updates.scheduleCadence ?? existing.scheduleCadence,
        now,
        tenantId,
        ruleId,
      ]
    );
    return this.getMonitoringRule(tenantId, ruleId);
  }

  async deleteMonitoringRule(tenantId: string, ruleId: string): Promise<boolean> {
    const res = await this.execute(
      `DELETE FROM mi_monitoring_rules WHERE tenant_id = ? AND rule_id = ?`,
      [tenantId, ruleId]
    );
    return res.changes > 0;
  }

  async createMonitoringRun(input: {
    ruleId: string;
    tenantId: string;
    projectId?: string | null;
    triggerReason: string;
  }): Promise<MonitoringRunRecord> {
    const runId = `mrun_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_monitoring_runs (
        run_id, rule_id, tenant_id, project_id, trigger_reason, status, checks_executed, breaches_detected,
        eval_run_id, summary_json, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, 'running', 0, 0, NULL, ?, ?, NULL)`,
      [runId, input.ruleId, input.tenantId, input.projectId ?? null, input.triggerReason, JSON.stringify({breaches: []}), now]
    );
    return (await this.getMonitoringRun(input.tenantId, runId))!;
  }

  async completeMonitoringRun(
    tenantId: string,
    runId: string,
    updates: {
      status: MonitoringRunRecord['status'];
      checksExecuted: number;
      breachesDetected: number;
      evalRunId?: string | null;
      summary: MonitoringRunRecord['summary'];
    }
  ): Promise<MonitoringRunRecord | null> {
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE mi_monitoring_runs
       SET status = ?, checks_executed = ?, breaches_detected = ?, eval_run_id = ?, summary_json = ?, completed_at = ?
       WHERE tenant_id = ? AND run_id = ?`,
      [
        updates.status,
        updates.checksExecuted,
        updates.breachesDetected,
        updates.evalRunId ?? null,
        JSON.stringify(updates.summary),
        now,
        tenantId,
        runId,
      ]
    );
    return this.getMonitoringRun(tenantId, runId);
  }

  async getMonitoringRun(tenantId: string, runId: string): Promise<MonitoringRunRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_monitoring_runs WHERE tenant_id = ? AND run_id = ? LIMIT 1`,
      [tenantId, runId]
    );
    if (!row) return null;
    return {
      runId: String(row.run_id),
      ruleId: String(row.rule_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      triggerReason: String(row.trigger_reason),
      status: String(row.status) as MonitoringRunRecord['status'],
      checksExecuted: Number(row.checks_executed ?? 0),
      breachesDetected: Number(row.breaches_detected ?? 0),
      evalRunId: row.eval_run_id ? String(row.eval_run_id) : null,
      summary: safeJsonParse(row.summary_json, {breaches: []}),
      startedAt: String(row.started_at),
      completedAt: row.completed_at ? String(row.completed_at) : null,
    };
  }

  async listMonitoringRuns(tenantId: string, ruleId?: string, limit = 50): Promise<MonitoringRunRecord[]> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (ruleId) {
      clauses.push('rule_id = ?');
      params.push(ruleId);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_monitoring_runs WHERE ${clauses.join(' AND ')} ORDER BY started_at DESC LIMIT ?`,
      [...params, Math.min(200, Math.max(1, limit))]
    );
    return rows.map((row) => ({
      runId: String(row.run_id),
      ruleId: String(row.rule_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      triggerReason: String(row.trigger_reason),
      status: String(row.status) as MonitoringRunRecord['status'],
      checksExecuted: Number(row.checks_executed ?? 0),
      breachesDetected: Number(row.breaches_detected ?? 0),
      evalRunId: row.eval_run_id ? String(row.eval_run_id) : null,
      summary: safeJsonParse(row.summary_json, {breaches: []}),
      startedAt: String(row.started_at),
      completedAt: row.completed_at ? String(row.completed_at) : null,
    }));
  }

  // ── Alerts & Events ────────────────────────────────────────────────────────

  private mapAlertRow(row: any): AlertRecord {
    return {
      alertId: String(row.alert_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      ruleId: row.rule_id ? String(row.rule_id) : null,
      monitoringRunId: row.monitoring_run_id ? String(row.monitoring_run_id) : null,
      sourceComponent: String(row.source_component),
      severity: String(row.severity) as AlertSeverity,
      status: String(row.status) as AlertStatus,
      title: String(row.title),
      description: String(row.description),
      metricName: row.metric_name ? String(row.metric_name) : null,
      thresholdValue: row.threshold_value !== null && row.threshold_value !== undefined ? Number(row.threshold_value) : null,
      actualValue: row.actual_value !== null && row.actual_value !== undefined ? Number(row.actual_value) : null,
      affectedResourceType: row.affected_resource_type ? String(row.affected_resource_type) : null,
      affectedResourceId: row.affected_resource_id ? String(row.affected_resource_id) : null,
      diagnosticReportId: row.diagnostic_report_id ? String(row.diagnostic_report_id) : null,
      acknowledgedByUserId: row.acknowledged_by_user_id ? String(row.acknowledged_by_user_id) : null,
      acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
      resolvedByUserId: row.resolved_by_user_id ? String(row.resolved_by_user_id) : null,
      resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async createAlert(input: {
    tenantId: string;
    projectId?: string | null;
    ruleId?: string | null;
    monitoringRunId?: string | null;
    sourceComponent: string;
    severity: AlertSeverity;
    title: string;
    description: string;
    metricName?: string | null;
    thresholdValue?: number | null;
    actualValue?: number | null;
    affectedResourceType?: string | null;
    affectedResourceId?: string | null;
    diagnosticReportId?: string | null;
  }): Promise<AlertRecord> {
    const alertId = `alrt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_alerts (
        alert_id, tenant_id, project_id, rule_id, monitoring_run_id, source_component,
        severity, status, title, description, metric_name, threshold_value, actual_value,
        affected_resource_type, affected_resource_id, diagnostic_report_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        alertId,
        input.tenantId,
        input.projectId ?? null,
        input.ruleId ?? null,
        input.monitoringRunId ?? null,
        input.sourceComponent,
        input.severity,
        input.title,
        input.description,
        input.metricName ?? null,
        input.thresholdValue ?? null,
        input.actualValue ?? null,
        input.affectedResourceType ?? null,
        input.affectedResourceId ?? null,
        input.diagnosticReportId ?? null,
        now,
        now,
      ]
    );
    return (await this.getAlertById(input.tenantId, alertId))!;
  }

  async getAlertById(tenantId: string, alertId: string): Promise<AlertRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_alerts WHERE tenant_id = ? AND alert_id = ? LIMIT 1`,
      [tenantId, alertId]
    );
    return row ? this.mapAlertRow(row) : null;
  }

  async listAlerts(
    tenantId: string,
    filters: {status?: AlertStatus; severity?: AlertSeverity; projectId?: string | null; limit?: number} = {}
  ): Promise<AlertRecord[]> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (filters.status) {
      clauses.push('status = ?');
      params.push(filters.status);
    }
    if (filters.severity) {
      clauses.push('severity = ?');
      params.push(filters.severity);
    }
    if (filters.projectId) {
      clauses.push('project_id = ?');
      params.push(filters.projectId);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_alerts WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      [...params, Math.min(200, Math.max(1, filters.limit ?? 100))]
    );
    return rows.map((r) => this.mapAlertRow(r));
  }

  async updateAlertStatus(
    tenantId: string,
    alertId: string,
    status: AlertStatus,
    actorId: string | null,
    diagnosticReportId?: string | null
  ): Promise<AlertRecord | null> {
    const existing = await this.getAlertById(tenantId, alertId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const ackBy = status === 'acknowledged' ? actorId : existing.acknowledgedByUserId;
    const ackAt = status === 'acknowledged' ? now : existing.acknowledgedAt;
    const resBy = status === 'resolved' ? actorId : existing.resolvedByUserId;
    const resAt = status === 'resolved' ? now : existing.resolvedAt;
    const diagId = diagnosticReportId !== undefined ? diagnosticReportId : existing.diagnosticReportId;

    await this.execute(
      `UPDATE mi_alerts
       SET status = ?, acknowledged_by_user_id = ?, acknowledged_at = ?,
           resolved_by_user_id = ?, resolved_at = ?, diagnostic_report_id = ?, updated_at = ?
       WHERE tenant_id = ? AND alert_id = ?`,
      [status, ackBy, ackAt, resBy, resAt, diagId, now, tenantId, alertId]
    );
    return this.getAlertById(tenantId, alertId);
  }

  async attachDiagnosticToAlert(tenantId: string, alertId: string, diagnosticReportId: string): Promise<void> {
    await this.execute(
      `UPDATE mi_alerts SET diagnostic_report_id = ?, updated_at = ? WHERE tenant_id = ? AND alert_id = ?`,
      [diagnosticReportId, new Date().toISOString(), tenantId, alertId]
    );
  }

  async recordAlertEvent(input: {
    alertId: string;
    tenantId: string;
    eventType: AlertEventRecord['eventType'];
    actorId?: string | null;
    channel?: string | null;
    outcome?: string;
    details?: Record<string, unknown>;
  }): Promise<AlertEventRecord> {
    const eventId = `aev_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_alert_events (
        event_id, alert_id, tenant_id, event_type, actor_id, channel, outcome, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        eventId,
        input.alertId,
        input.tenantId,
        input.eventType,
        input.actorId ?? null,
        input.channel ?? null,
        input.outcome ?? 'delivered',
        JSON.stringify(sanitizeTelemetryPayload(input.details)),
        now,
      ]
    );
    return {
      eventId,
      alertId: input.alertId,
      tenantId: input.tenantId,
      eventType: input.eventType,
      actorId: input.actorId ?? null,
      channel: input.channel ?? null,
      outcome: input.outcome ?? 'delivered',
      details: input.details ?? {},
      createdAt: now,
    };
  }

  async listAlertEvents(tenantId: string, alertId: string): Promise<AlertEventRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_alert_events WHERE tenant_id = ? AND alert_id = ? ORDER BY created_at ASC`,
      [tenantId, alertId]
    );
    return rows.map((r) => ({
      eventId: String(r.event_id),
      alertId: String(r.alert_id),
      tenantId: String(r.tenant_id),
      eventType: String(r.event_type) as AlertEventRecord['eventType'],
      actorId: r.actor_id ? String(r.actor_id) : null,
      channel: r.channel ? String(r.channel) : null,
      outcome: String(r.outcome),
      details: safeJsonParse<Record<string, unknown>>(r.details_json, {}),
      createdAt: String(r.created_at),
    }));
  }

  // ── Drift Reports ──────────────────────────────────────────────────────────

  async saveDriftReport(input: {
    tenantId: string;
    projectId?: string | null;
    scopeType: DriftReportRecord['scopeType'];
    scopeId?: string | null;
    status: DriftReportRecord['status'];
    freshnessScore: number;
    qualityScore: number;
    knowledgeScore: number;
    governanceScore: number;
    staleResourcesCount: number;
    failedSyncsCount: number;
    extractionFailuresCount: number;
    emptyDocsCount: number;
    outdatedChunksCount: number;
    missingEmbeddingsCount: number;
    brokenEvidenceCount: number;
    revokedAccessCount: number;
    trainingBlockedCount: number;
    findings: DriftFinding[];
  }): Promise<DriftReportRecord> {
    const driftId = `drf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_drift_reports (
        drift_id, tenant_id, project_id, scope_type, scope_id, status,
        freshness_score, quality_score, knowledge_score, governance_score,
        stale_resources_count, failed_syncs_count, extraction_failures_count,
        empty_docs_count, outdated_chunks_count, missing_embeddings_count,
        broken_evidence_count, revoked_access_count, training_blocked_count,
        findings_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        driftId,
        input.tenantId,
        input.projectId ?? null,
        input.scopeType,
        input.scopeId ?? null,
        input.status,
        input.freshnessScore,
        input.qualityScore,
        input.knowledgeScore,
        input.governanceScore,
        input.staleResourcesCount,
        input.failedSyncsCount,
        input.extractionFailuresCount,
        input.emptyDocsCount,
        input.outdatedChunksCount,
        input.missingEmbeddingsCount,
        input.brokenEvidenceCount,
        input.revokedAccessCount,
        input.trainingBlockedCount,
        JSON.stringify(input.findings),
        now,
      ]
    );
    return {
      driftId,
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      scopeType: input.scopeType,
      scopeId: input.scopeId ?? null,
      status: input.status,
      freshnessScore: input.freshnessScore,
      qualityScore: input.qualityScore,
      knowledgeScore: input.knowledgeScore,
      governanceScore: input.governanceScore,
      staleResourcesCount: input.staleResourcesCount,
      failedSyncsCount: input.failedSyncsCount,
      extractionFailuresCount: input.extractionFailuresCount,
      emptyDocsCount: input.emptyDocsCount,
      outdatedChunksCount: input.outdatedChunksCount,
      missingEmbeddingsCount: input.missingEmbeddingsCount,
      brokenEvidenceCount: input.brokenEvidenceCount,
      revokedAccessCount: input.revokedAccessCount,
      trainingBlockedCount: input.trainingBlockedCount,
      findings: input.findings,
      createdAt: now,
    };
  }

  async listDriftReports(tenantId: string, limit = 30): Promise<DriftReportRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_drift_reports WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantId, Math.min(100, Math.max(1, limit))]
    );
    return rows.map((r) => ({
      driftId: String(r.drift_id),
      tenantId: String(r.tenant_id),
      projectId: r.project_id ? String(r.project_id) : null,
      scopeType: String(r.scope_type) as DriftReportRecord['scopeType'],
      scopeId: r.scope_id ? String(r.scope_id) : null,
      status: String(r.status) as DriftReportRecord['status'],
      freshnessScore: Number(r.freshness_score),
      qualityScore: Number(r.quality_score),
      knowledgeScore: Number(r.knowledge_score),
      governanceScore: Number(r.governance_score),
      staleResourcesCount: Number(r.stale_resources_count),
      failedSyncsCount: Number(r.failed_syncs_count),
      extractionFailuresCount: Number(r.extraction_failures_count),
      emptyDocsCount: Number(r.empty_docs_count),
      outdatedChunksCount: Number(r.outdated_chunks_count),
      missingEmbeddingsCount: Number(r.missing_embeddings_count),
      brokenEvidenceCount: Number(r.broken_evidence_count),
      revokedAccessCount: Number(r.revoked_access_count),
      trainingBlockedCount: Number(r.training_blocked_count),
      findings: safeJsonParse<DriftFinding[]>(r.findings_json, []),
      createdAt: String(r.created_at),
    }));
  }

  // ── Diagnostic Reports ─────────────────────────────────────────────────────

  async saveDiagnosticReport(input: {
    tenantId: string;
    projectId?: string | null;
    alertId?: string | null;
    evalRunId?: string | null;
    traceId?: string | null;
    problemSummary: string;
    affectedComponent: string;
    likelyCause: string;
    confidenceLevel: DiagnosticReportRecord['confidenceLevel'];
    supportingEvidence: SupportingEvidenceItem[];
    recommendedAction: string;
    deterministicRulesMatched: string[];
  }): Promise<DiagnosticReportRecord> {
    const diagnosticId = `diag_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_diagnostic_reports (
        diagnostic_id, tenant_id, project_id, alert_id, eval_run_id, trace_id,
        problem_summary, affected_component, likely_cause, confidence_level,
        supporting_evidence_json, recommended_action, deterministic_rules_matched_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        diagnosticId,
        input.tenantId,
        input.projectId ?? null,
        input.alertId ?? null,
        input.evalRunId ?? null,
        input.traceId ?? null,
        input.problemSummary,
        input.affectedComponent,
        input.likelyCause,
        input.confidenceLevel,
        JSON.stringify(input.supportingEvidence),
        input.recommendedAction,
        JSON.stringify(input.deterministicRulesMatched),
        now,
      ]
    );
    return {
      diagnosticId,
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      alertId: input.alertId ?? null,
      evalRunId: input.evalRunId ?? null,
      traceId: input.traceId ?? null,
      problemSummary: input.problemSummary,
      affectedComponent: input.affectedComponent,
      likelyCause: input.likelyCause,
      confidenceLevel: input.confidenceLevel,
      supportingEvidence: input.supportingEvidence,
      recommendedAction: input.recommendedAction,
      deterministicRulesMatched: input.deterministicRulesMatched,
      createdAt: now,
    };
  }

  async listDiagnosticReports(tenantId: string, limit = 50): Promise<DiagnosticReportRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_diagnostic_reports WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantId, Math.min(200, Math.max(1, limit))]
    );
    return rows.map((r) => ({
      diagnosticId: String(r.diagnostic_id),
      tenantId: String(r.tenant_id),
      projectId: r.project_id ? String(r.project_id) : null,
      alertId: r.alert_id ? String(r.alert_id) : null,
      evalRunId: r.eval_run_id ? String(r.eval_run_id) : null,
      traceId: r.trace_id ? String(r.trace_id) : null,
      problemSummary: String(r.problem_summary),
      affectedComponent: String(r.affected_component),
      likelyCause: String(r.likely_cause),
      confidenceLevel: String(r.confidence_level) as DiagnosticReportRecord['confidenceLevel'],
      supportingEvidence: safeJsonParse<SupportingEvidenceItem[]>(r.supporting_evidence_json, []),
      recommendedAction: String(r.recommended_action),
      deterministicRulesMatched: safeJsonParse<string[]>(r.deterministic_rules_matched_json, []),
      createdAt: String(r.created_at),
    }));
  }
}
