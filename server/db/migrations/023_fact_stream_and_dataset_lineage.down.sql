-- =============================================================================
-- OriginZero Migration 023 (DOWN): Phase 5 rollback
-- =============================================================================

ALTER TABLE mi_subscription_plans DROP COLUMN IF EXISTS max_live_checks_per_day;
ALTER TABLE mi_subscription_plans DROP COLUMN IF EXISTS max_watch_checks_per_day;
ALTER TABLE mi_subscription_plans DROP COLUMN IF EXISTS max_watches;

DROP INDEX IF EXISTS idx_mi_dataset_records_source_url;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS stale_delta_id;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS stale_at;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS source_fact_id;
ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS source_url;
ALTER TABLE mi_datasets DROP COLUMN IF EXISTS drift_threshold_pct;

DROP TABLE IF EXISTS fact_watch_check_logs;
DROP TABLE IF EXISTS fact_deltas;
DROP TABLE IF EXISTS fact_watches;
DROP TABLE IF EXISTS fact_watch_targets;
