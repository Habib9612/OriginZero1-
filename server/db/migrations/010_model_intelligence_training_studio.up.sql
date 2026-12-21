-- =============================================================================
-- OriginZero Migration 010 (UP): Model Intelligence — Phase 7 Training Studio & Evaluation
-- Tables:
--   - mi_datasets (tenant/project-scoped dataset metadata)
--   - mi_dataset_versions (immutable dataset version manifests)
--   - mi_dataset_records (individual training / evaluation records with full lineage & quality)
--   - mi_evaluation_runs (BYOM model evaluation execution records)
--   - mi_evaluation_results (per-record evaluation metrics and evidence references)
--   - mi_improvement_recommendations (actionable RAG, prompt, dataset, and model recommendations)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_datasets (
  dataset_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  name TEXT NOT NULL,
  description TEXT,
  dataset_type TEXT NOT NULL DEFAULT 'qa',
  status TEXT NOT NULL DEFAULT 'draft',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_datasets_tenant
  ON mi_datasets(tenant_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_dataset_versions (
  version_id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES mi_datasets(dataset_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0,
  manifest_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE(dataset_id, version_number)
);

CREATE TABLE IF NOT EXISTS mi_dataset_records (
  record_id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES mi_datasets(dataset_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES mi_dataset_versions(version_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  completion TEXT NOT NULL,
  context TEXT,
  source_metadata_json TEXT NOT NULL DEFAULT '{}',
  quality_scores_json TEXT NOT NULL DEFAULT '{}',
  validation_status TEXT NOT NULL DEFAULT 'pending_review',
  review_notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ds_records_version
  ON mi_dataset_records(tenant_id, dataset_id, version_id, validation_status);

CREATE TABLE IF NOT EXISTS mi_evaluation_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  name TEXT NOT NULL,
  dataset_id TEXT NOT NULL REFERENCES mi_datasets(dataset_id) ON DELETE CASCADE,
  dataset_version_id TEXT NOT NULL REFERENCES mi_dataset_versions(version_id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  metrics_summary_json TEXT NOT NULL DEFAULT '{}',
  total_cost_usd REAL NOT NULL DEFAULT 0.0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  avg_latency_ms REAL NOT NULL DEFAULT 0.0,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_eval_runs_tenant
  ON mi_evaluation_runs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_evaluation_results (
  result_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES mi_evaluation_runs(run_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  record_id TEXT NOT NULL REFERENCES mi_dataset_records(record_id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  expected_completion TEXT NOT NULL,
  actual_completion TEXT NOT NULL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  latency_ms REAL NOT NULL DEFAULT 0.0,
  token_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
  passed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_eval_results_run
  ON mi_evaluation_results(tenant_id, run_id, passed);

CREATE TABLE IF NOT EXISTS mi_improvement_recommendations (
  recommendation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT REFERENCES mi_evaluation_runs(run_id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  actionable_guidance TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_recommendations_tenant
  ON mi_improvement_recommendations(tenant_id, created_at DESC);
