-- =============================================================================
-- OriginZero Migration 027 (UP): Phase 12 — Dataset Freshness, License & Verification
-- Additive columns on mi_datasets and mi_dataset_records (SQLite & PostgreSQL parity).
-- =============================================================================

ALTER TABLE mi_datasets ADD COLUMN IF NOT EXISTS freshness_score INTEGER;
ALTER TABLE mi_datasets ADD COLUMN IF NOT EXISTS freshness_computed_at TEXT;
ALTER TABLE mi_datasets ADD COLUMN IF NOT EXISTS verified_at TEXT;

ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS source_license TEXT;
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS license_source TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS retrieved_at TEXT;
ALTER TABLE mi_dataset_records ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_mi_dataset_records_license
  ON mi_dataset_records(tenant_id, dataset_id, source_license);
