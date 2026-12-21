-- =============================================================================
-- OriginZero Migration 013 (UP): GIE-02 — Ontology Foundation & Schema Registry
-- Dual-driver compatible (PostgreSQL & SQLite) & strictly additive.
-- Does NOT modify existing mi_kg_entities, mi_kg_edges, or mi_chunk_embeddings.
-- =============================================================================

CREATE TABLE IF NOT EXISTS gid_ontologies (
  ontology_id TEXT PRIMARY KEY,
  level TEXT NOT NULL CHECK (level IN ('core', 'domain', 'customer')),
  namespace_uri TEXT NOT NULL UNIQUE,
  domain_key TEXT,
  tenant_scope TEXT NOT NULL,
  parent_ontology_id TEXT,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  active_version_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_ontologies_scope
  ON gid_ontologies(tenant_scope, level, is_active);

CREATE INDEX IF NOT EXISTS idx_gid_ontologies_parent
  ON gid_ontologies(parent_ontology_id);

CREATE TABLE IF NOT EXISTS gid_ontology_versions (
  version_id TEXT PRIMARY KEY,
  ontology_id TEXT NOT NULL REFERENCES gid_ontologies(ontology_id) ON DELETE CASCADE,
  semver TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'deprecated', 'rolled_back')),
  parent_version_id TEXT,
  definition_json TEXT NOT NULL,
  shacl_shapes_ttl TEXT NOT NULL DEFAULT '',
  content_hash_sha256 TEXT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  published_by_user_id TEXT,
  published_at TEXT,
  rolled_back_from_version_id TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_ontology_versions_semver
  ON gid_ontology_versions(ontology_id, semver);

CREATE INDEX IF NOT EXISTS idx_gid_ontology_versions_status
  ON gid_ontology_versions(ontology_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS gid_ontology_types (
  type_row_id TEXT PRIMARY KEY,
  ontology_id TEXT NOT NULL REFERENCES gid_ontologies(ontology_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES gid_ontology_versions(version_id) ON DELETE CASCADE,
  type_key TEXT NOT NULL,
  uri TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('domain_entity', 'event', 'artifact', 'epistemic_meta', 'analytical_meta')),
  parent_type_uri TEXT,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  properties_json TEXT NOT NULL DEFAULT '[]',
  is_abstract INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_ontology_types_version_key
  ON gid_ontology_types(version_id, type_key);

CREATE INDEX IF NOT EXISTS idx_gid_ontology_types_uri
  ON gid_ontology_types(uri);

CREATE TABLE IF NOT EXISTS gid_ontology_predicates (
  predicate_row_id TEXT PRIMARY KEY,
  ontology_id TEXT NOT NULL REFERENCES gid_ontologies(ontology_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES gid_ontology_versions(version_id) ON DELETE CASCADE,
  predicate_key TEXT NOT NULL,
  uri TEXT NOT NULL,
  predicate_kind TEXT NOT NULL CHECK (predicate_kind IN ('domain', 'taxonomic', 'epistemic', 'provenance')),
  domain_uris_json TEXT NOT NULL DEFAULT '[]',
  range_uris_json TEXT NOT NULL DEFAULT '[]',
  cardinality TEXT NOT NULL DEFAULT 'many_to_many' CHECK (cardinality IN ('one_to_one', 'one_to_many', 'many_to_one', 'many_to_many')),
  inverse_predicate_uri TEXT,
  is_temporal INTEGER NOT NULL DEFAULT 1,
  requires_verified_for_auto INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_ontology_predicates_version_key
  ON gid_ontology_predicates(version_id, predicate_key);

CREATE INDEX IF NOT EXISTS idx_gid_ontology_predicates_uri
  ON gid_ontology_predicates(uri);

CREATE TABLE IF NOT EXISTS gid_ontology_audit_events (
  audit_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  ontology_id TEXT,
  version_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  previous_version_id TEXT,
  new_version_id TEXT,
  reason TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gid_ontology_audit_scope
  ON gid_ontology_audit_events(tenant_scope, ontology_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gid_source_policies (
  policy_id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  source_category TEXT NOT NULL CHECK (source_category IN ('regulatory', 'scientific', 'open_web', 'archive', 'customer_connector', 'upload')),
  tenant_scope TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  source_url TEXT,
  licence_id TEXT NOT NULL,
  copyright_notice TEXT NOT NULL DEFAULT '',
  tos_url TEXT,
  tos_reviewed_at TEXT,
  robots_policy TEXT NOT NULL DEFAULT 'strict_respect' CHECK (robots_policy IN ('strict_respect', 'api_contract', 'customer_authorized', 'not_applicable')),
  privacy_classification TEXT NOT NULL DEFAULT 'potential_pii_redact' CHECK (privacy_classification IN ('none', 'public_figures_only', 'potential_pii_redact', 'prohibited')),
  legal_basis TEXT NOT NULL CHECK (legal_basis IN ('public_domain', 'open_licence', 'contractual_consent', 'customer_controller')),
  retention_days INTEGER NOT NULL DEFAULT 365,
  deletion_required_on_revoke INTEGER NOT NULL DEFAULT 1,
  commercial_reuse_allowed INTEGER NOT NULL DEFAULT 0,
  ai_training_eligible INTEGER NOT NULL DEFAULT 0,
  rate_limit_rps DOUBLE PRECISION NOT NULL DEFAULT 1,
  required_user_agent TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_source_policies_scope_key
  ON gid_source_policies(tenant_scope, source_key);

CREATE INDEX IF NOT EXISTS idx_gid_source_policies_active
  ON gid_source_policies(tenant_scope, is_active, commercial_reuse_allowed);
