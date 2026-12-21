-- =============================================================================
-- OriginZero Migration 007 (UP): Model Intelligence — Phase 4 Retrieval Runs
-- Table:
--   - mi_retrieval_runs (metadata-only history of governed retrieval requests;
--                        never stores raw unauthorized document contents)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_retrieval_runs (
  retrieval_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  space_ids_json TEXT NOT NULL DEFAULT '[]',
  query_text TEXT NOT NULL,
  query_normalized TEXT NOT NULL,
  mode_requested TEXT NOT NULL,
  mode_used TEXT NOT NULL,
  top_k INTEGER NOT NULL DEFAULT 10,
  candidate_count INTEGER NOT NULL DEFAULT 0,
  result_count INTEGER NOT NULL DEFAULT 0,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  reranker_used TEXT,
  embedding_available INTEGER NOT NULL DEFAULT 0,
  degraded_to_lexical INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  embedding_latency_ms INTEGER NOT NULL DEFAULT 0,
  reranking_latency_ms INTEGER NOT NULL DEFAULT 0,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  results_summary_json TEXT NOT NULL DEFAULT '[]',
  error_code TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_retrieval_runs_tenant_created
  ON mi_retrieval_runs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_retrieval_runs_tenant_actor
  ON mi_retrieval_runs(tenant_id, actor_id, created_at DESC);
