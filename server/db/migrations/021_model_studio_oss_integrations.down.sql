-- =============================================================================
-- OriginZero Migration 021 (DOWN): Model Studio OSS Integrations
-- =============================================================================

DROP INDEX IF EXISTS idx_mi_ds_records_source;
DROP INDEX IF EXISTS idx_mi_eval_runs_type;

ALTER TABLE mi_dataset_records DROP COLUMN IF EXISTS generation_source;

ALTER TABLE mi_evaluation_runs DROP COLUMN IF EXISTS regression_detected;
ALTER TABLE mi_evaluation_runs DROP COLUMN IF EXISTS comparison_report_json;
ALTER TABLE mi_evaluation_runs DROP COLUMN IF EXISTS dataset_split;
ALTER TABLE mi_evaluation_runs DROP COLUMN IF EXISTS tuned_model_id;
ALTER TABLE mi_evaluation_runs DROP COLUMN IF EXISTS base_model_id;
ALTER TABLE mi_evaluation_runs DROP COLUMN IF EXISTS run_type;

ALTER TABLE mi_finetune_jobs DROP COLUMN IF EXISTS error_hint;
ALTER TABLE mi_finetune_jobs DROP COLUMN IF EXISTS comparison_eval_run_id;
ALTER TABLE mi_finetune_jobs DROP COLUMN IF EXISTS val_split_ratio;
ALTER TABLE mi_finetune_jobs DROP COLUMN IF EXISTS adapter_name;

ALTER TABLE mi_model_usage DROP COLUMN IF EXISTS cost_source;
ALTER TABLE mi_model_usage DROP COLUMN IF EXISTS actual_cost_usd;
