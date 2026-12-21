-- =============================================================================
-- OriginZero Migration 002 (UP): Temporal Intelligence Subsystem
-- Tables:
--   - temporal_content_blobs (content-addressed, gzip-compressed, deduplicated)
--   - temporal_snapshots     (immutable historical captures, tenant-isolated)
--   - temporal_changes       (deterministic, evidence-backed change records)
--   - temporal_monitors      (configurable URL monitors with backoff & ETag state)
--   - temporal_monitor_checks (check & failure history)
-- =============================================================================

CREATE TABLE IF NOT EXISTS temporal_content_blobs (
  content_hash TEXT PRIMARY KEY,
  encoding TEXT NOT NULL DEFAULT 'identity',
  byte_size INTEGER NOT NULL,
  compressed_bytes INTEGER NOT NULL,
  body BYTEA NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS temporal_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  canonical_url TEXT NOT NULL,
  original_url TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL REFERENCES temporal_content_blobs(content_hash),
  normalized_hash TEXT NOT NULL REFERENCES temporal_content_blobs(content_hash),
  raw_html_hash TEXT REFERENCES temporal_content_blobs(content_hash),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  retrieval_strategy TEXT NOT NULL,
  quality_score INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  source_last_modified TEXT,
  source_etag TEXT,
  extraction_version TEXT NOT NULL,
  storage_location TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0,
  compressed_bytes INTEGER NOT NULL DEFAULT 0,
  deduplicated INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  has_raw_html INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_tenant_url_time
  ON temporal_snapshots(tenant_id, canonical_url, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_tenant_time
  ON temporal_snapshots(tenant_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_content_hash
  ON temporal_snapshots(content_hash);
CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_normalized_hash
  ON temporal_snapshots(normalized_hash);

CREATE TABLE IF NOT EXISTS temporal_monitors (
  monitor_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  canonical_url TEXT NOT NULL,
  original_url TEXT NOT NULL,
  label TEXT,
  interval_seconds INTEGER NOT NULL DEFAULT 3600,
  status TEXT NOT NULL DEFAULT 'active',
  respect_robots INTEGER NOT NULL DEFAULT 1,
  notify_on_severity TEXT NOT NULL DEFAULT 'medium',
  webhook_url TEXT,
  last_etag TEXT,
  last_modified_header TEXT,
  last_content_hash TEXT,
  last_snapshot_id TEXT,
  last_check_at TEXT,
  last_success_at TEXT,
  next_check_at TEXT NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_temporal_monitors_tenant
  ON temporal_monitors(tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_monitors_due
  ON temporal_monitors(status, next_check_at ASC);

CREATE TABLE IF NOT EXISTS temporal_changes (
  change_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  monitor_id TEXT REFERENCES temporal_monitors(monitor_id) ON DELETE SET NULL,
  canonical_url TEXT NOT NULL,
  previous_snapshot_id TEXT NOT NULL REFERENCES temporal_snapshots(snapshot_id) ON DELETE CASCADE,
  current_snapshot_id TEXT NOT NULL REFERENCES temporal_snapshots(snapshot_id) ON DELETE CASCADE,
  change_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  summary TEXT NOT NULL,
  first_observed_at TEXT NOT NULL,
  last_observed_unchanged_at TEXT,
  estimated_interval_earliest TEXT,
  estimated_interval_latest TEXT NOT NULL,
  similarity_score DOUBLE PRECISION,
  evidence_json TEXT NOT NULL,
  detected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_temporal_changes_tenant_detected
  ON temporal_changes(tenant_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_changes_tenant_url
  ON temporal_changes(tenant_id, canonical_url, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_changes_monitor
  ON temporal_changes(monitor_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_changes_severity
  ON temporal_changes(tenant_id, severity, detected_at DESC);

CREATE TABLE IF NOT EXISTS temporal_monitor_checks (
  check_id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES temporal_monitors(monitor_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  snapshot_id TEXT,
  changes_detected INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_temporal_monitor_checks_monitor
  ON temporal_monitor_checks(monitor_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_monitor_checks_tenant
  ON temporal_monitor_checks(tenant_id, checked_at DESC);
