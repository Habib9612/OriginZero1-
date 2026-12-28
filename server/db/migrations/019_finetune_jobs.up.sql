-- OriginZero Model Intelligence — Fine-Tuning Jobs (Migration 019)
-- Provider fine-tuning jobs created from approved Training Studio dataset versions.

CREATE TABLE IF NOT EXISTS mi_finetune_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  dataset_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  base_model TEXT NOT NULL,
  credential_id TEXT,
  endpoint_url TEXT,
  training_file_id TEXT,
  provider_job_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  fine_tuned_model TEXT,
  registered_model_id TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  hyperparameters_json TEXT NOT NULL DEFAULT '{}',
  cost REAL,
  error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_tenant_created
  ON mi_finetune_jobs(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_tenant_status
  ON mi_finetune_jobs(tenant_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_tenant_dataset
  ON mi_finetune_jobs(tenant_id, dataset_id, version_id);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_provider_job
  ON mi_finetune_jobs(tenant_id, provider_job_id);
