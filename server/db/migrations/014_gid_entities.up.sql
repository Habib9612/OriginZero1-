-- =============================================================================
-- OriginZero Migration 014 (UP): GIE-03 — Entity Intelligence & Resolution
-- Dual-driver compatible (PostgreSQL & SQLite) & strictly additive.
-- Does NOT modify existing mi_kg_entities, its UNIQUE constraint,
-- mi_kg_edges, or mi_chunk_embeddings.
-- =============================================================================

CREATE TABLE IF NOT EXISTS gid_entities (
  entity_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  entity_type_uri TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'und',
  script TEXT NOT NULL DEFAULT 'Latn',
  description TEXT NOT NULL DEFAULT '',
  ontology_id TEXT NOT NULL,
  ontology_version_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'deprecated', 'pending_review')),
  merged_into_entity_id TEXT,
  context_profile_json TEXT NOT NULL DEFAULT '{}',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  known_relations_json TEXT NOT NULL DEFAULT '[]',
  embedding_json TEXT,
  embedding_model TEXT,
  embedding_version TEXT,
  embedding_dim INTEGER,
  first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_entities_scope_type
  ON gid_entities(tenant_scope, entity_type_uri, status);

CREATE INDEX IF NOT EXISTS idx_gid_entities_scope_norm
  ON gid_entities(tenant_scope, normalized_name, status);

CREATE INDEX IF NOT EXISTS idx_gid_entities_merged_into
  ON gid_entities(merged_into_entity_id);

CREATE TABLE IF NOT EXISTS gid_entity_aliases (
  alias_id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES gid_entities(entity_id) ON DELETE CASCADE,
  tenant_scope TEXT NOT NULL,
  alias_text TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  alias_kind TEXT NOT NULL DEFAULT 'alternative' CHECK (alias_kind IN ('canonical', 'legal_name', 'acronym', 'abbreviation', 'historical', 'transliteration', 'localized', 'alternative', 'brand')),
  language TEXT NOT NULL DEFAULT 'und',
  script TEXT NOT NULL DEFAULT 'Latn',
  is_primary INTEGER NOT NULL DEFAULT 0,
  source_ref TEXT,
  confidence REAL NOT NULL DEFAULT 1.0,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_entity_aliases_unique
  ON gid_entity_aliases(entity_id, normalized_alias, alias_kind, language);

CREATE INDEX IF NOT EXISTS idx_gid_entity_aliases_lookup
  ON gid_entity_aliases(tenant_scope, normalized_alias);

CREATE TABLE IF NOT EXISTS gid_entity_identifiers (
  identifier_id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES gid_entities(entity_id) ON DELETE CASCADE,
  tenant_scope TEXT NOT NULL,
  namespace TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  is_verified INTEGER NOT NULL DEFAULT 0,
  source_ref TEXT,
  confidence REAL NOT NULL DEFAULT 1.0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_entity_identifiers_scope_ns_val
  ON gid_entity_identifiers(tenant_scope, namespace, normalized_value, entity_id);

CREATE INDEX IF NOT EXISTS idx_gid_entity_identifiers_lookup
  ON gid_entity_identifiers(tenant_scope, namespace, normalized_value);

CREATE INDEX IF NOT EXISTS idx_gid_entity_identifiers_entity
  ON gid_entity_identifiers(entity_id);

CREATE TABLE IF NOT EXISTS gid_entity_blocks (
  block_row_id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES gid_entities(entity_id) ON DELETE CASCADE,
  tenant_scope TEXT NOT NULL,
  block_kind TEXT NOT NULL CHECK (block_kind IN ('prefix', 'token', 'acronym', 'trigram', 'translit')),
  block_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_entity_blocks_unique
  ON gid_entity_blocks(entity_id, block_kind, block_key);

CREATE INDEX IF NOT EXISTS idx_gid_entity_blocks_lookup
  ON gid_entity_blocks(tenant_scope, block_kind, block_key);

CREATE TABLE IF NOT EXISTS gid_entity_mentions (
  mention_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  mention_text TEXT NOT NULL,
  normalized_mention TEXT NOT NULL,
  proposed_type_uri TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  block_id TEXT,
  char_start INTEGER,
  char_end INTEGER,
  context_window TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'und',
  script TEXT NOT NULL DEFAULT 'Latn',
  extraction_method TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  confidence REAL NOT NULL,
  ontology_id TEXT NOT NULL,
  ontology_version_id TEXT NOT NULL,
  extracted_identifiers_json TEXT NOT NULL DEFAULT '[]',
  resolution_id TEXT,
  resolved_entity_id TEXT,
  status TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (status IN ('unconfirmed', 'resolved', 'needs_review', 'rejected')),
  recognized_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_entity_mentions_doc
  ON gid_entity_mentions(tenant_scope, source_document_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gid_entity_mentions_norm
  ON gid_entity_mentions(tenant_scope, normalized_mention);

CREATE TABLE IF NOT EXISTS gid_entity_resolutions (
  resolution_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  mention_id TEXT,
  input_name TEXT NOT NULL,
  normalized_input TEXT NOT NULL,
  proposed_type_uri TEXT,
  decision TEXT NOT NULL CHECK (decision IN (
    'EXACT_MATCH',
    'HIGH_CONFIDENCE_MATCH',
    'POSSIBLE_MATCH',
    'NO_MATCH',
    'AMBIGUOUS',
    'CONFLICTING_IDENTIFIERS',
    'HUMAN_REVIEW_REQUIRED'
  )),
  selected_entity_id TEXT,
  score REAL NOT NULL,
  log_odds REAL NOT NULL,
  threshold_profile TEXT NOT NULL,
  ontology_id TEXT NOT NULL,
  ontology_version_id TEXT NOT NULL,
  signals_json TEXT NOT NULL DEFAULT '{}',
  candidates_json TEXT NOT NULL DEFAULT '[]',
  explanation_json TEXT NOT NULL DEFAULT '[]',
  latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_entity_resolutions_scope
  ON gid_entity_resolutions(tenant_scope, decision, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gid_entity_resolutions_entity
  ON gid_entity_resolutions(tenant_scope, selected_entity_id);

CREATE TABLE IF NOT EXISTS gid_entity_merge_events (
  merge_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  operation_kind TEXT NOT NULL CHECK (operation_kind IN ('merge', 'split')),
  surviving_entity_id TEXT NOT NULL,
  absorbed_entity_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
  reason TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  reversed_at TEXT,
  reversed_by_actor_id TEXT,
  reversal_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_entity_merges_scope
  ON gid_entity_merge_events(tenant_scope, surviving_entity_id, status);

CREATE INDEX IF NOT EXISTS idx_gid_entity_merges_absorbed
  ON gid_entity_merge_events(tenant_scope, absorbed_entity_id);

CREATE TABLE IF NOT EXISTS gid_entity_identity_history (
  history_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  previous_state_json TEXT,
  new_state_json TEXT,
  related_entity_id TEXT,
  merge_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_entity_history_entity
  ON gid_entity_identity_history(tenant_scope, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gid_entity_review_queue (
  review_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  review_kind TEXT NOT NULL CHECK (review_kind IN ('resolution_disambiguation', 'identifier_conflict', 'merge_approval', 'split_request')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'deferred')),
  resolution_id TEXT,
  mention_id TEXT,
  primary_entity_id TEXT,
  candidate_entity_id TEXT,
  reason TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  requested_by_user_id TEXT,
  decided_by_user_id TEXT,
  decision_notes TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_entity_reviews_status
  ON gid_entity_review_queue(tenant_scope, status, created_at DESC);
