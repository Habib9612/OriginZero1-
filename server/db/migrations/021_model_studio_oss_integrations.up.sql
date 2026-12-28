-- =============================================================================
-- OriginZero Migration 021 (UP): Model Studio OSS Integrations
--   1. LiteLLM real cost tracking on mi_model_usage
--   2. LLaMA-Factory adapter / split / eval-link / error-hint metadata on mi_finetune_jobs
--   3. Comparison evaluation runs & regression flags on mi_evaluation_runs
--   4. Generation source tracking ('space' | 'synthetic') on mi_dataset_records
-- =============================================================================

-- 1. Model usage actual cost & source (modeled estimated_cost_usd remains fallback)
ALTER TABLE mi_model_usage ADD COLUMN actual_cost_usd REAL;
ALTER TABLE mi_model_usage ADD COLUMN cost_source TEXT;

-- 2. Fine-tuning job metadata for local adapters, val split tracking, eval link & error hints
ALTER TABLE mi_finetune_jobs ADD COLUMN adapter_name TEXT;
ALTER TABLE mi_finetune_jobs ADD COLUMN val_split_ratio REAL;
ALTER TABLE mi_finetune_jobs ADD COLUMN comparison_eval_run_id TEXT;
ALTER TABLE mi_finetune_jobs ADD COLUMN error_hint TEXT;

-- 3. Evaluation comparison run support
ALTER TABLE mi_evaluation_runs ADD COLUMN run_type TEXT NOT NULL DEFAULT 'single';
ALTER TABLE mi_evaluation_runs ADD COLUMN base_model_id TEXT;
ALTER TABLE mi_evaluation_runs ADD COLUMN tuned_model_id TEXT;
ALTER TABLE mi_evaluation_runs ADD COLUMN dataset_split TEXT;
ALTER TABLE mi_evaluation_runs ADD COLUMN comparison_report_json TEXT;
ALTER TABLE mi_evaluation_runs ADD COLUMN regression_detected INTEGER NOT NULL DEFAULT 0;

-- 4. Dataset generation source ('space' | 'synthetic')
ALTER TABLE mi_dataset_records ADD COLUMN generation_source TEXT NOT NULL DEFAULT 'space';

CREATE INDEX IF NOT EXISTS idx_mi_eval_runs_type
  ON mi_evaluation_runs(tenant_id, run_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mi_ds_records_source
  ON mi_dataset_records(tenant_id, dataset_id, generation_source);
