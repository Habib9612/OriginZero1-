-- =============================================================================
-- OriginZero Migration 023 (UP): Phase 5 — Fact-Delta Stream & Dataset Lineage
-- Additive tables and nullable/defaulted columns for dual-driver SQLite & PG.
-- =============================================================================

CREATE TABLE IF NOT EXISTS fact_watch_targets (
  target_id TEXT PRIMARY KEY,
  canonical_url TEXT NOT NULL UNIQUE,
  normalized_topic TEXT,
  watch_type TEXT NOT NULL DEFAULT 'url',
  feed_url TEXT,
  js_required INTEGER NOT NULL DEFAULT 0,
  last_etag TEXT,
  last_last_modified TEXT,
  last_snapshot_hash TEXT,
  last_snapshot_id TEXT,
  last_checked_at TEXT,
  last_delta_at TEXT,
  consecutive_304s INTEGER NOT NULL DEFAULT 0,
  cadence_seconds INTEGER NOT NULL DEFAULT 3600,
  next_check_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fact_watch_targets_due
  ON fact_watch_targets(status, next_check_at ASC);

CREATE TABLE IF NOT EXISTS fact_watches (
  watch_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  target_id TEXT NOT NULL REFERENCES fact_watch_targets(target_id) ON DELETE CASCADE,
  url_or_topic TEXT NOT NULL,
  canonical_target TEXT NOT NULL,
  watch_type TEXT NOT NULL DEFAULT 'url',
  fact_selectors_json TEXT NOT NULL DEFAULT '[]',
  check_interval_hint INTEGER NOT NULL DEFAULT 3600,
  js_required INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  last_checked_at TEXT,
  last_delta_at TEXT,
  consecutive_304s INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fact_watches_tenant_status
  ON fact_watches(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fact_watches_target
  ON fact_watches(target_id, status);

CREATE TABLE IF NOT EXISTS fact_deltas (
  delta_id TEXT PRIMARY KEY,
  watch_id TEXT NOT NULL REFERENCES fact_watches(watch_id) ON DELETE CASCADE,
  target_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  url TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  change_type TEXT NOT NULL,
  fact_selector TEXT,
  previous_value TEXT NOT NULL DEFAULT '',
  current_value TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1.0,
  certificate TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fact_deltas_watch_detected
  ON fact_deltas(tenant_id, watch_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_fact_deltas_tenant_detected
  ON fact_deltas(tenant_id, detected_at DESC);

CREATE TABLE IF NOT EXISTS fact_watch_check_logs (
  check_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  watch_id TEXT,
  tier_used TEXT NOT NULL,
  outcome TEXT NOT NULL,
  checked_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fact_watch_check_logs_daily
  ON fact_watch_check_logs(tenant_id, checked_date, tier_used);

ALTER TABLE mi_datasets ADD COLUMN IF NOT EXISTS drift_threshold_pct REAL;
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS source_url TEXT;
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS source_fact_id TEXT;
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS stale_at TEXT;
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS stale_delta_id TEXT;

CREATE INDEX IF NOT EXISTS idx_mi_dataset_records_source_url
  ON mi_dataset_records(source_url);

ALTER TABLE mi_subscription_plans ADD COLUMN IF NOT EXISTS max_watches INTEGER NOT NULL DEFAULT 5;
ALTER TABLE mi_subscription_plans ADD COLUMN IF NOT EXISTS max_watch_checks_per_day INTEGER NOT NULL DEFAULT 100;
ALTER TABLE mi_subscription_plans ADD COLUMN IF NOT EXISTS max_live_checks_per_day INTEGER NOT NULL DEFAULT 5;
