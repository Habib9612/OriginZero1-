-- OriginZero GIE-07: Global Acquisition & Signals
-- Strictly additive migration with tenant-scoped indexes and content-hash dedupe.

CREATE TABLE IF NOT EXISTS gie_acquisition_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('url', 'document', 'snapshot')),
  source_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  signals_extracted INTEGER NOT NULL DEFAULT 0,
  proposals_created INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_gie_acq_runs_tenant_created
  ON gie_acquisition_runs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gie_signals (
  signal_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES gie_acquisition_runs(run_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  signal_type TEXT NOT NULL CHECK (signal_type IN ('entity', 'relationship', 'claim')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'proposed', 'rejected', 'accepted')),
  review_ref_id TEXT,
  review_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE (tenant_id, content_hash)
);

CREATE INDEX IF NOT EXISTS idx_gie_signals_tenant_status
  ON gie_signals(tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gie_signals_content_hash
  ON gie_signals(content_hash);

CREATE INDEX IF NOT EXISTS idx_gie_signals_run_id
  ON gie_signals(run_id);
