-- =============================================================================
-- OriginZero Migration 027 (DOWN): Phase 12 — Dataset Freshness, License & Verification
-- =============================================================================

DROP INDEX IF EXISTS idx_mi_dataset_records_license;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS content_hash;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS retrieved_at;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS license_source;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS source_license;
ALTER TABLE mi_datasets DROP COLUMN IF EXISTS verified_at;
ALTER TABLE mi_datasets DROP COLUMN IF EXISTS freshness_computed_at;
ALTER TABLE mi_datasets DROP COLUMN IF EXISTS freshness_score;
