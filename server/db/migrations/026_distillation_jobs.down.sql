-- Rollback Phase 10: Distillation Bridge job tracking table
DROP INDEX IF EXISTS idx_distillation_jobs_tenant_dataset;
DROP INDEX IF EXISTS idx_distillation_jobs_tenant_status;
DROP INDEX IF EXISTS idx_distillation_jobs_tenant_created;
DROP TABLE IF EXISTS distillation_jobs;
