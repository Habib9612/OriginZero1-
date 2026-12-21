-- OriginZero GIE-05: Verification, Contradiction Detection & Evidence-Based Reasoning Engine
-- Strictly additive dual-driver migration (PostgreSQL DDL).
-- Zero modifications to mi_kg_entities, mi_kg_edges, mi_chunk_embeddings, Raw Vault, or EvidenceService tables.

CREATE TABLE IF NOT EXISTS gie_claims (
  claim_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  claim_type TEXT NOT NULL CHECK (claim_type IN ('entity_to_entity', 'entity_to_value')),
  epistemic_kind TEXT NOT NULL DEFAULT 'direct_observation' CHECK (epistemic_kind IN ('direct_observation', 'logical_derivation', 'probabilistic_inference', 'unverified_hypothesis')),
  subject_entity_id TEXT,
  subject_label TEXT NOT NULL,
  subject_type_uri TEXT,
  predicate_key TEXT NOT NULL,
  predicate_uri TEXT,
  object_kind TEXT NOT NULL CHECK (object_kind IN ('entity', 'literal')),
  object_entity_id TEXT,
  object_label TEXT,
  object_type_uri TEXT,
  literal_value_text TEXT,
  literal_numeric_value DOUBLE PRECISION,
  literal_unit TEXT,
  literal_currency TEXT,
  literal_data_type TEXT,
  qualifier_scope_json TEXT NOT NULL DEFAULT '{}',
  normalized_statement TEXT NOT NULL,
  original_wording TEXT NOT NULL,
  domain_key TEXT NOT NULL DEFAULT 'general',
  claim_category TEXT NOT NULL DEFAULT 'general',
  impact_level TEXT NOT NULL DEFAULT 'standard' CHECK (impact_level IN ('low', 'standard', 'high', 'critical')),
  ontology_id TEXT NOT NULL,
  ontology_version_id TEXT NOT NULL,
  extraction_method TEXT NOT NULL,
  extraction_version TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'UNASSESSED' CHECK (verification_status IN (
    'UNASSESSED',
    'INSUFFICIENT_EVIDENCE',
    'SUPPORTED',
    'CORROBORATED',
    'VERIFIED',
    'CONTESTED',
    'CONTRADICTED',
    'OUTDATED',
    'HISTORICAL',
    'INFERRED',
    'REJECTED',
    'HUMAN_REVIEW_REQUIRED'
  )),
  freshness_status TEXT NOT NULL DEFAULT 'UNKNOWN_FRESHNESS' CHECK (freshness_status IN (
    'CURRENT_RECENTLY_VERIFIED',
    'CURRENT_STALE_VERIFICATION',
    'HISTORICAL',
    'EXPIRED',
    'UNKNOWN_FRESHNESS'
  )),
  review_status TEXT NOT NULL DEFAULT 'none' CHECK (review_status IN ('none', 'pending', 'approved', 'rejected', 'deferred')),
  confidence_json TEXT NOT NULL DEFAULT '{}',
  probability_calibrated INTEGER NOT NULL DEFAULT 0,
  source_relationship_id TEXT,
  first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  valid_from TEXT,
  valid_until TEXT,
  last_verified_at TEXT,
  latest_assessment_id TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_claims_tenant_key ON gie_claims(tenant_scope, claim_key);
CREATE INDEX IF NOT EXISTS idx_gie_claims_subject_pred ON gie_claims(tenant_scope, subject_entity_id, predicate_key);
CREATE INDEX IF NOT EXISTS idx_gie_claims_status ON gie_claims(tenant_scope, verification_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gie_claims_freshness ON gie_claims(tenant_scope, freshness_status);
CREATE INDEX IF NOT EXISTS idx_gie_claims_rel ON gie_claims(tenant_scope, source_relationship_id);

CREATE TABLE IF NOT EXISTS gie_claim_observations (
  observation_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  claim_id TEXT NOT NULL REFERENCES gie_claims(claim_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  source_group_key TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  origin_fingerprint_sha256 TEXT NOT NULL,
  original_wording TEXT NOT NULL,
  extraction_method TEXT NOT NULL,
  extraction_version TEXT NOT NULL,
  polarity TEXT NOT NULL CHECK (polarity IN ('supports', 'contradicts', 'neutral')),
  is_independent INTEGER NOT NULL DEFAULT 1,
  dedup_reason TEXT,
  observed_at TEXT NOT NULL,
  published_at TEXT,
  reported_period TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_claim_obs_claim ON gie_claim_observations(tenant_scope, claim_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_gie_claim_obs_fp ON gie_claim_observations(tenant_scope, origin_fingerprint_sha256);

CREATE TABLE IF NOT EXISTS gie_source_assessments (
  assessment_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_group_key TEXT NOT NULL,
  context_domain TEXT NOT NULL DEFAULT 'general',
  claim_predicate_key TEXT,
  identifiable_organization INTEGER NOT NULL DEFAULT 0,
  source_role TEXT NOT NULL DEFAULT 'secondary' CHECK (source_role IN ('primary', 'secondary', 'aggregator', 'syndicated', 'user_generated', 'internal_customer')),
  is_original_publication INTEGER NOT NULL DEFAULT 1,
  transparency_score DOUBLE PRECISION NOT NULL,
  specificity_score DOUBLE PRECISION NOT NULL,
  historical_accuracy_score DOUBLE PRECISION,
  conflict_of_interest_flag INTEGER NOT NULL DEFAULT 0,
  conflict_of_interest_note TEXT,
  licence_id TEXT,
  commercial_reuse_allowed INTEGER,
  ai_training_eligible INTEGER,
  contextual_reliability_score DOUBLE PRECISION NOT NULL,
  probability_calibrated INTEGER NOT NULL DEFAULT 0,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  assessed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_src_assess_lookup ON gie_source_assessments(tenant_scope, source_id, context_domain, assessed_at DESC);

CREATE TABLE IF NOT EXISTS gie_claim_evidence (
  evidence_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  claim_id TEXT NOT NULL REFERENCES gie_claims(claim_id) ON DELETE CASCADE,
  observation_id TEXT REFERENCES gie_claim_observations(observation_id) ON DELETE SET NULL,
  source_id TEXT NOT NULL,
  source_group_key TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  source_organization TEXT,
  source_role TEXT NOT NULL DEFAULT 'secondary' CHECK (source_role IN ('primary', 'secondary', 'aggregator', 'syndicated', 'user_generated', 'internal_customer')),
  is_original_publication INTEGER NOT NULL DEFAULT 1,
  origin_source_id TEXT,
  derived_from_source_ids_json TEXT NOT NULL DEFAULT '[]',
  raw_artifact_id TEXT,
  raw_artifact_version_id TEXT,
  evidence_record_id TEXT,
  temporal_snapshot_id TEXT,
  relationship_evidence_id TEXT,
  exact_quote TEXT NOT NULL,
  char_start INTEGER,
  char_end INTEGER,
  evidence_directness TEXT NOT NULL CHECK (evidence_directness IN ('direct', 'indirect', 'structured_api', 'inferred')),
  polarity TEXT NOT NULL CHECK (polarity IN ('supports', 'contradicts')),
  is_independent INTEGER NOT NULL DEFAULT 1,
  independence_reason TEXT,
  content_fingerprint_sha256 TEXT NOT NULL,
  published_at TEXT,
  observed_at TEXT NOT NULL,
  reported_period TEXT,
  is_audited INTEGER,
  is_estimate INTEGER,
  geographic_scope TEXT,
  definition_note TEXT,
  source_metadata_json TEXT NOT NULL DEFAULT '{}',
  source_rights_json TEXT NOT NULL DEFAULT '{}',
  quality_score DOUBLE PRECISION NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_claim_ev_claim ON gie_claim_evidence(tenant_scope, claim_id, polarity);
CREATE INDEX IF NOT EXISTS idx_gie_claim_ev_fp ON gie_claim_evidence(tenant_scope, content_fingerprint_sha256);

CREATE TABLE IF NOT EXISTS gie_claim_assessments (
  assessment_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  claim_id TEXT NOT NULL REFERENCES gie_claims(claim_id) ON DELETE CASCADE,
  previous_status TEXT,
  assigned_status TEXT NOT NULL,
  freshness_status TEXT NOT NULL,
  epistemic_kind TEXT NOT NULL,
  confidence_json TEXT NOT NULL,
  probability_calibrated INTEGER NOT NULL DEFAULT 0,
  explanation_json TEXT NOT NULL,
  stage_results_json TEXT NOT NULL,
  evidence_considered_ids_json TEXT NOT NULL DEFAULT '[]',
  evidence_excluded_json TEXT NOT NULL DEFAULT '[]',
  supporting_source_ids_json TEXT NOT NULL DEFAULT '[]',
  contradicting_source_ids_json TEXT NOT NULL DEFAULT '[]',
  independent_support_count INTEGER NOT NULL DEFAULT 0,
  independent_contradict_count INTEGER NOT NULL DEFAULT 0,
  contradiction_ids_json TEXT NOT NULL DEFAULT '[]',
  ontology_version_id TEXT NOT NULL,
  assessor_type TEXT NOT NULL CHECK (assessor_type IN ('deterministic_pipeline', 'human_reviewer', 'system_reassessment')),
  assessor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  assessed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_claim_assess_claim ON gie_claim_assessments(tenant_scope, claim_id, assessed_at DESC);

CREATE TABLE IF NOT EXISTS gie_contradictions (
  contradiction_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  primary_claim_id TEXT NOT NULL REFERENCES gie_claims(claim_id) ON DELETE CASCADE,
  conflicting_claim_id TEXT REFERENCES gie_claims(claim_id) ON DELETE CASCADE,
  primary_evidence_id TEXT,
  conflicting_evidence_id TEXT,
  contradiction_type TEXT NOT NULL CHECK (contradiction_type IN (
    'DIRECT',
    'TEMPORAL',
    'ENTITY_RESOLUTION',
    'RELATIONSHIP',
    'NUMERIC',
    'SEMANTIC',
    'NON_CONTRADICTION'
  )),
  is_true_contradiction INTEGER NOT NULL DEFAULT 1,
  severity TEXT NOT NULL CHECK (severity IN ('none', 'low', 'medium', 'high', 'critical')),
  resolution_hint TEXT,
  explanation TEXT NOT NULL,
  factors_considered_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'explained_non_conflict', 'resolved_by_review', 'superseded')),
  detected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_contra_primary ON gie_contradictions(tenant_scope, primary_claim_id, status);
CREATE INDEX IF NOT EXISTS idx_gie_contra_pair ON gie_contradictions(tenant_scope, primary_claim_id, conflicting_claim_id);

CREATE TABLE IF NOT EXISTS gie_reasoning_derivations (
  derivation_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  output_claim_id TEXT REFERENCES gie_claims(claim_id) ON DELETE SET NULL,
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  epistemic_kind TEXT NOT NULL CHECK (epistemic_kind IN ('logical_derivation', 'probabilistic_inference', 'unverified_hypothesis')),
  subject_entity_id TEXT,
  predicate_key TEXT NOT NULL,
  object_entity_id TEXT,
  object_literal TEXT,
  conclusion_text TEXT NOT NULL,
  input_claim_ids_json TEXT NOT NULL DEFAULT '[]',
  input_relationship_ids_json TEXT NOT NULL DEFAULT '[]',
  ontology_version_id TEXT NOT NULL,
  assumptions_json TEXT NOT NULL DEFAULT '[]',
  confidence_json TEXT NOT NULL DEFAULT '{}',
  limitations_json TEXT NOT NULL DEFAULT '[]',
  probability_calibrated INTEGER NOT NULL DEFAULT 0,
  derived_by TEXT NOT NULL,
  derived_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_reason_tenant ON gie_reasoning_derivations(tenant_scope, derived_at DESC);
CREATE INDEX IF NOT EXISTS idx_gie_reason_output_claim ON gie_reasoning_derivations(tenant_scope, output_claim_id);

CREATE TABLE IF NOT EXISTS gie_verification_reviews (
  review_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  claim_id TEXT NOT NULL REFERENCES gie_claims(claim_id) ON DELETE CASCADE,
  review_kind TEXT NOT NULL CHECK (review_kind IN (
    'conflicting_evidence',
    'high_impact_claim',
    'weak_source_quality',
    'uncertain_entity_identity',
    'high_risk_inference',
    'ambiguous_temporal',
    'insufficient_evidence'
  )),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'deferred')),
  previous_status TEXT NOT NULL,
  new_status TEXT,
  reason TEXT NOT NULL,
  evidence_considered_json TEXT NOT NULL DEFAULT '[]',
  requested_by_user_id TEXT,
  reviewer_id TEXT,
  reviewer_org_id TEXT,
  decision_reason TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_ver_rev_status ON gie_verification_reviews(tenant_scope, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gie_ver_rev_claim ON gie_verification_reviews(tenant_scope, claim_id);
