-- =============================================================================
-- OriginZero Migration 015 (UP): GIE-04 — Relationship Intelligence & KG
-- Dual-driver compatible (PostgreSQL & SQLite) & strictly additive.
-- Does NOT modify mi_kg_entities, its UNIQUE constraint, mi_kg_edges,
-- or mi_chunk_embeddings. No graph database or pgvector required.
-- =============================================================================

CREATE TABLE IF NOT EXISTS gid_relationship_mentions (
  mention_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_group_key TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  raw_artifact_id TEXT,
  raw_artifact_version_id TEXT,
  temporal_snapshot_id TEXT,
  block_id TEXT,
  char_start INTEGER,
  char_end INTEGER,
  exact_quote TEXT NOT NULL,
  subject_text TEXT NOT NULL,
  predicate_text TEXT NOT NULL,
  object_text TEXT NOT NULL,
  subject_entity_id TEXT,
  object_entity_id TEXT,
  subject_linking_confidence DOUBLE PRECISION,
  object_linking_confidence DOUBLE PRECISION,
  language TEXT NOT NULL DEFAULT 'und',
  script TEXT NOT NULL DEFAULT 'Latn',
  extraction_method TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  extraction_confidence DOUBLE PRECISION NOT NULL,
  content_fingerprint_sha256 TEXT NOT NULL,
  source_rights_json TEXT NOT NULL DEFAULT '{}',
  is_inference INTEGER NOT NULL DEFAULT 0,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_rel_mentions_doc
  ON gid_relationship_mentions(tenant_scope, source_document_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gid_rel_mentions_fp
  ON gid_relationship_mentions(tenant_scope, content_fingerprint_sha256);

CREATE TABLE IF NOT EXISTS gid_relationship_candidates (
  candidate_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  mention_id TEXT NOT NULL REFERENCES gid_relationship_mentions(mention_id) ON DELETE CASCADE,
  subject_entity_id TEXT,
  object_entity_id TEXT,
  subject_type_uri TEXT,
  object_type_uri TEXT,
  predicate_uri TEXT,
  proposed_predicate_key TEXT NOT NULL,
  ontology_id TEXT NOT NULL,
  ontology_version_id TEXT NOT NULL,
  candidate_kind TEXT NOT NULL DEFAULT 'direct' CHECK (candidate_kind IN ('direct', 'inferred', 'structured')),
  extraction_confidence DOUBLE PRECISION NOT NULL,
  entity_linking_confidence DOUBLE PRECISION NOT NULL,
  evidence_quality DOUBLE PRECISION NOT NULL,
  overall_assessment TEXT NOT NULL CHECK (overall_assessment IN ('strong_support', 'moderate_support', 'weak_support', 'insufficient_evidence', 'conflicting')),
  probability_calibrated INTEGER NOT NULL DEFAULT 0,
  validation_valid INTEGER NOT NULL DEFAULT 0,
  validation_issues_json TEXT NOT NULL DEFAULT '[]',
  properties_json TEXT NOT NULL DEFAULT '{}',
  valid_from TEXT,
  valid_until TEXT,
  observed_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'needs_review', 'rejected', 'unknown_predicate')),
  assertion_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_rel_candidates_status
  ON gid_relationship_candidates(tenant_scope, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gid_rel_candidates_subject
  ON gid_relationship_candidates(tenant_scope, subject_entity_id);

CREATE INDEX IF NOT EXISTS idx_gid_rel_candidates_object
  ON gid_relationship_candidates(tenant_scope, object_entity_id);

CREATE TABLE IF NOT EXISTS gid_relationship_assertions (
  assertion_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  assertion_key TEXT NOT NULL,
  subject_entity_id TEXT NOT NULL,
  predicate_uri TEXT NOT NULL,
  predicate_key TEXT NOT NULL,
  object_entity_id TEXT NOT NULL,
  is_symmetric INTEGER NOT NULL DEFAULT 0,
  is_transitive INTEGER NOT NULL DEFAULT 0,
  inverse_predicate_uri TEXT,
  ontology_id TEXT NOT NULL,
  ontology_version_id TEXT NOT NULL,
  assertion_kind TEXT NOT NULL DEFAULT 'direct' CHECK (assertion_kind IN ('direct', 'inferred', 'derived_inverse')),
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified', 'corroborated', 'verified', 'contested', 'deprecated')),
  extraction_confidence DOUBLE PRECISION NOT NULL,
  entity_linking_confidence DOUBLE PRECISION NOT NULL,
  evidence_quality DOUBLE PRECISION NOT NULL,
  overall_assessment TEXT NOT NULL CHECK (overall_assessment IN ('strong_support', 'moderate_support', 'weak_support', 'insufficient_evidence', 'conflicting')),
  probability_calibrated INTEGER NOT NULL DEFAULT 0,
  observed_at TEXT NOT NULL,
  valid_from TEXT,
  valid_until TEXT,
  first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  last_verified_at TEXT,
  independent_corroboration_count INTEGER NOT NULL DEFAULT 0,
  total_observation_count INTEGER NOT NULL DEFAULT 0,
  contradiction_count INTEGER NOT NULL DEFAULT 0,
  properties_json TEXT NOT NULL DEFAULT '{}',
  signals_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_rel_assertions_key
  ON gid_relationship_assertions(tenant_scope, assertion_key);

CREATE INDEX IF NOT EXISTS idx_gid_rel_assertions_out
  ON gid_relationship_assertions(tenant_scope, subject_entity_id, predicate_uri, verification_status);

CREATE INDEX IF NOT EXISTS idx_gid_rel_assertions_in
  ON gid_relationship_assertions(tenant_scope, object_entity_id, predicate_uri, verification_status);

CREATE INDEX IF NOT EXISTS idx_gid_rel_assertions_temporal
  ON gid_relationship_assertions(tenant_scope, valid_from, valid_until);

CREATE TABLE IF NOT EXISTS gid_relationship_evidence (
  evidence_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  assertion_id TEXT NOT NULL REFERENCES gid_relationship_assertions(assertion_id) ON DELETE CASCADE,
  mention_id TEXT,
  source_id TEXT NOT NULL,
  source_group_key TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  raw_artifact_id TEXT,
  raw_artifact_version_id TEXT,
  evidence_record_id TEXT,
  temporal_snapshot_id TEXT,
  exact_quote TEXT NOT NULL,
  char_start INTEGER,
  char_end INTEGER,
  evidence_kind TEXT NOT NULL DEFAULT 'direct' CHECK (evidence_kind IN ('direct', 'indirect', 'structured_api', 'inferred')),
  polarity TEXT NOT NULL DEFAULT 'supports' CHECK (polarity IN ('supports', 'contradicts')),
  source_reliability_tier TEXT NOT NULL DEFAULT 'standard' CHECK (source_reliability_tier IN ('primary_regulatory', 'peer_reviewed', 'authoritative_api', 'standard', 'weak_unverified')),
  extraction_method TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  source_rights_json TEXT NOT NULL DEFAULT '{}',
  content_fingerprint_sha256 TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_rel_evidence_assertion
  ON gid_relationship_evidence(tenant_scope, assertion_id, polarity);

CREATE TABLE IF NOT EXISTS gid_relationship_observations (
  observation_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  assertion_id TEXT NOT NULL REFERENCES gid_relationship_assertions(assertion_id) ON DELETE CASCADE,
  evidence_id TEXT NOT NULL REFERENCES gid_relationship_evidence(evidence_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  source_group_key TEXT NOT NULL,
  content_fingerprint_sha256 TEXT NOT NULL,
  polarity TEXT NOT NULL DEFAULT 'supports' CHECK (polarity IN ('supports', 'contradicts')),
  is_independent INTEGER NOT NULL DEFAULT 1,
  dedup_reason TEXT,
  valid_from TEXT,
  valid_until TEXT,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_rel_observations_assertion
  ON gid_relationship_observations(tenant_scope, assertion_id, observed_at DESC);

CREATE INDEX IF NOT EXISTS idx_gid_rel_observations_dedup
  ON gid_relationship_observations(tenant_scope, assertion_id, content_fingerprint_sha256);

CREATE TABLE IF NOT EXISTS gid_relationship_properties (
  property_row_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  assertion_id TEXT NOT NULL REFERENCES gid_relationship_assertions(assertion_id) ON DELETE CASCADE,
  property_key TEXT NOT NULL,
  data_type TEXT NOT NULL,
  value_json TEXT NOT NULL,
  source_evidence_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_rel_properties_unique
  ON gid_relationship_properties(assertion_id, property_key);

CREATE TABLE IF NOT EXISTS gid_relationship_history (
  history_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  assertion_id TEXT,
  candidate_id TEXT,
  event_type TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  previous_status TEXT,
  new_status TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_rel_history_assertion
  ON gid_relationship_history(tenant_scope, assertion_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gid_relationship_review_queue (
  review_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  review_kind TEXT NOT NULL CHECK (review_kind IN (
    'ambiguous_predicate',
    'unknown_predicate',
    'ontology_violation',
    'conflicting_evidence',
    'weak_source_support',
    'temporal_uncertainty',
    'duplicate_suspect',
    'high_impact_assertion',
    'unsupported_inference'
  )),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'deferred')),
  candidate_id TEXT,
  assertion_id TEXT,
  reason TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  requested_by_user_id TEXT,
  decided_by_user_id TEXT,
  decision_notes TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_rel_reviews_status
  ON gid_relationship_review_queue(tenant_scope, status, created_at DESC);
