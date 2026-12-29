-- Phase 10: Distillation Bridge job tracking table (SQLite & PostgreSQL compatible)
CREATE TABLE IF NOT EXISTS distillation_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  teacher_model_id TEXT NOT NULL,
  teacher_type TEXT NOT NULL DEFAULT 'provider_api' CHECK (
    teacher_type IN ('open_weight', 'provider_api', 'local', 'custom')
  ),
  student_name TEXT NOT NULL,
  source_space_id TEXT,
  source_dataset_id TEXT,
  task_type TEXT NOT NULL CHECK (task_type IN ('instruction', 'chat', 'qa')),
  target_record_count INTEGER NOT NULL,
  quality_threshold INTEGER NOT NULL DEFAULT 60,
  custom_template TEXT,
  template_version TEXT NOT NULL DEFAULT '1.0.0',
  auto_train INTEGER NOT NULL DEFAULT 0,
  auto_eval INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'generating',
      'validating',
      'dataset_ready',
      'training',
      'evaluating',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  generated_count INTEGER NOT NULL DEFAULT 0,
  accepted_count INTEGER NOT NULL DEFAULT 0,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  teacher_cost_cents REAL NOT NULL DEFAULT 0,
  dataset_id TEXT,
  dataset_version_id TEXT,
  finetune_job_id TEXT,
  student_model_id TEXT,
  eval_run_id TEXT,
  teacher_eval_run_id TEXT,
  error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_distillation_jobs_tenant_created
  ON distillation_jobs(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_distillation_jobs_tenant_status
  ON distillation_jobs(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_distillation_jobs_tenant_dataset
  ON distillation_jobs(tenant_id, dataset_id);
