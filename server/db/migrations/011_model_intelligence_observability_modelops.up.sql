-- =============================================================================
-- OriginZero Migration 011 (UP): Phase 8 — Continuous Intelligence, AI Observability & ModelOps
-- Tables:
--   - mi_observability_traces (correlated end-to-end execution traces across pipelines)
--   - mi_observability_spans (hierarchical span breakdown within a trace)
--   - mi_observability_metrics (time-windowed aggregated metrics & SLIs)
--   - mi_observability_settings (tenant retention & privacy configuration)
--   - mi_monitoring_rules (continuous evaluation, freshness, drift & cost threshold rules)
--   - mi_monitoring_runs (execution history for scheduled/event-triggered monitoring)
--   - mi_alerts (tenant-scoped operational & quality alerts)
--   - mi_alert_events (immutable alert lifecycle & notification delivery log)
--   - mi_drift_reports (source freshness, data quality, knowledge quality & governance drift)
--   - mi_diagnostic_reports (deterministic root-cause analysis reports)
-- =============================================================================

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

CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_tenant_created
  ON mi_observability_traces(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_correlation
  ON mi_observability_traces(tenant_id, correlation_id);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_op
  ON mi_observability_traces(tenant_id, operation_type, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_obs_traces_retention
  ON mi_observability_traces(retention_expires_at);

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

CREATE INDEX IF NOT EXISTS idx_mi_obs_spans_trace
  ON mi_observability_spans(trace_id, started_at ASC);
CREATE INDEX IF NOT EXISTS idx_mi_obs_spans_tenant
  ON mi_observability_spans(tenant_id, operation_stage);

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

CREATE INDEX IF NOT EXISTS idx_mi_obs_metrics_lookup
  ON mi_observability_metrics(tenant_id, metric_name, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_mi_mon_rules_tenant
  ON mi_monitoring_rules(tenant_id, is_enabled, schedule_cadence);
CREATE INDEX IF NOT EXISTS idx_mi_mon_rules_due
  ON mi_monitoring_rules(is_enabled, next_run_at);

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

CREATE INDEX IF NOT EXISTS idx_mi_mon_runs_tenant
  ON mi_monitoring_runs(tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_mon_runs_rule
  ON mi_monitoring_runs(rule_id, started_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_mi_diag_tenant
  ON mi_diagnostic_reports(tenant_id, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_mi_alerts_tenant_status
  ON mi_alerts(tenant_id, status, severity, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_mi_alert_events_alert
  ON mi_alert_events(alert_id, created_at ASC);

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

CREATE INDEX IF NOT EXISTS idx_mi_drift_tenant
  ON mi_drift_reports(tenant_id, created_at DESC);
