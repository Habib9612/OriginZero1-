-- OriginZero Model Intelligence: Async Ingestion Jobs Queue Tracking
-- Strictly additive migration (PostgreSQL DDL).

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_tenant_created
  ON ingestion_jobs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_tenant_file
  ON ingestion_jobs(tenant_id, file_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_status
  ON ingestion_jobs(status, updated_at DESC);
