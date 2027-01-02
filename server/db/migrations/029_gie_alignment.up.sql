-- =============================================================================
-- OriginZero Migration 029 (UP): GIE-06 Ontology Alignment & Promotion
-- (Note: Version 021 is already occupied by 021_model_studio_oss_integrations.)
-- Strictly additive; SQLite & PostgreSQL parity.
-- =============================================================================

CREATE TABLE IF NOT EXISTS gie_alignment_proposals (
  proposal_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  source_ontology_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL,
  target_ontology_id TEXT NOT NULL,
  local_uri TEXT NOT NULL,
  target_uri TEXT NOT NULL,
  relation TEXT NOT NULL CHECK (relation IN ('exactMatch', 'closeMatch', 'narrowMatch', 'broadMatch')),
  confidence DOUBLE PRECISION NOT NULL,
  rationale_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_alignment_scope_ont
  ON gie_alignment_proposals(tenant_scope, source_ontology_id, status, confidence DESC);

CREATE INDEX IF NOT EXISTS idx_gie_alignment_scope_status
  ON gie_alignment_proposals(tenant_scope, status, created_at DESC);

CREATE TABLE IF NOT EXISTS gie_promotion_requests (
  request_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  source_ontology_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL,
  type_uris_json TEXT NOT NULL DEFAULT '[]',
  target_level TEXT NOT NULL CHECK (target_level IN ('domain', 'core')),
  target_domain_key TEXT,
  justification TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'merged')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  merged_version_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_promotion_scope_status
  ON gie_promotion_requests(tenant_scope, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gie_promotion_status_created
  ON gie_promotion_requests(status, created_at DESC);
