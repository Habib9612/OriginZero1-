-- =============================================================================
-- OriginZero Migration 011 (DOWN): Phase 8 — Continuous Intelligence, AI Observability & ModelOps
-- =============================================================================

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
