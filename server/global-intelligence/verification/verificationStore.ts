/**
 * OriginZero GIE-05 — Dual-Driver Verification Store (SQLite & PostgreSQL).
 *
 * Strictly additive: accesses ONLY `gie_claims`, `gie_claim_observations`,
 * `gie_claim_assessments`, `gie_claim_evidence`, `gie_contradictions`,
 * `gie_reasoning_derivations`, `gie_verification_reviews`, and `gie_source_assessments`.
 * Parameterized SQL (`?` -> `$1` on Postgres) and strict `tenant_scope` isolation.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {GieError} from '../types.ts';
import type {
  AssessmentExplanation,
  ClaimAssessmentRecord,
  ClaimConfidenceComponents,
  ClaimEvidencePolarity,
  ClaimEvidenceRecord,
  ClaimEvidenceRights,
  ClaimObjectKind,
  ClaimObservationRecord,
  ClaimQualifierScope,
  ClaimRecord,
  ClaimType,
  ClaimVerificationStatus,
  ContradictionRecord,
  ContradictionRecordStatus,
  ContradictionSeverity,
  ContradictionType,
  EpistemicKind,
  EvidenceDirectness,
  ExcludedEvidenceNote,
  FreshnessStatus,
  ImpactLevel,
  PipelineStageResult,
  ReasoningDerivationRecord,
  SourceAssessmentRecord,
  SourceRole,
  VerificationReviewKind,
  VerificationReviewRecord,
  VerificationReviewStatus,
} from './types.ts';

export const SQLITE_GIE_VERIFICATION_UP_SQL = `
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
  literal_numeric_value REAL,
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
    'UNASSESSED', 'INSUFFICIENT_EVIDENCE', 'SUPPORTED', 'CORROBORATED', 'VERIFIED',
    'CONTESTED', 'CONTRADICTED', 'OUTDATED', 'HISTORICAL', 'INFERRED', 'REJECTED', 'HUMAN_REVIEW_REQUIRED'
  )),
  freshness_status TEXT NOT NULL DEFAULT 'UNKNOWN_FRESHNESS' CHECK (freshness_status IN (
    'CURRENT_RECENTLY_VERIFIED', 'CURRENT_STALE_VERIFICATION', 'HISTORICAL', 'EXPIRED', 'UNKNOWN_FRESHNESS'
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
  transparency_score REAL NOT NULL,
  specificity_score REAL NOT NULL,
  historical_accuracy_score REAL,
  conflict_of_interest_flag INTEGER NOT NULL DEFAULT 0,
  conflict_of_interest_note TEXT,
  licence_id TEXT,
  commercial_reuse_allowed INTEGER,
  ai_training_eligible INTEGER,
  contextual_reliability_score REAL NOT NULL,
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
  quality_score REAL NOT NULL,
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
    'DIRECT', 'TEMPORAL', 'ENTITY_RESOLUTION', 'RELATIONSHIP', 'NUMERIC', 'SEMANTIC', 'NON_CONTRADICTION'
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
    'conflicting_evidence', 'high_impact_claim', 'weak_source_quality', 'uncertain_entity_identity',
    'high_risk_inference', 'ambiguous_temporal', 'insufficient_evidence'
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
`;

type DbBackend =
  | {driver: 'postgres'; db: PostgresDatabaseAdapter}
  | {driver: 'sqlite'; db: DatabaseSync};

const initializedSqliteDbs = new WeakSet<DatabaseSync>();

function ensureSqliteSchema(db: DatabaseSync): void {
  if (initializedSqliteDbs.has(db)) return;
  db.exec(SQLITE_GIE_VERIFICATION_UP_SQL);
  initializedSqliteDbs.add(db);
}

function toPgSql(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function asBoolOrNull(v: unknown): boolean | null {
  if (v === null || v === undefined) return null;
  return Number(v) === 1 || v === true;
}

function mapClaim(r: Record<string, unknown>): ClaimRecord {
  return {
    claimId: String(r.claim_id),
    tenantScope: String(r.tenant_scope),
    claimKey: String(r.claim_key),
    claimType: String(r.claim_type) as ClaimType,
    epistemicKind: String(r.epistemic_kind) as EpistemicKind,
    subjectEntityId: r.subject_entity_id ? String(r.subject_entity_id) : null,
    subjectLabel: String(r.subject_label),
    subjectTypeUri: r.subject_type_uri ? String(r.subject_type_uri) : null,
    predicateKey: String(r.predicate_key),
    predicateUri: r.predicate_uri ? String(r.predicate_uri) : null,
    objectKind: String(r.object_kind) as ClaimObjectKind,
    objectEntityId: r.object_entity_id ? String(r.object_entity_id) : null,
    objectLabel: r.object_label ? String(r.object_label) : null,
    objectTypeUri: r.object_type_uri ? String(r.object_type_uri) : null,
    literalValueText: r.literal_value_text ? String(r.literal_value_text) : null,
    literalNumericValue:
      r.literal_numeric_value !== null && r.literal_numeric_value !== undefined
        ? Number(r.literal_numeric_value)
        : null,
    literalUnit: r.literal_unit ? String(r.literal_unit) : null,
    literalCurrency: r.literal_currency ? String(r.literal_currency) : null,
    literalDataType: r.literal_data_type ? String(r.literal_data_type) : null,
    qualifierScope: safeJson<ClaimQualifierScope>(r.qualifier_scope_json, {}),
    normalizedStatement: String(r.normalized_statement),
    originalWording: String(r.original_wording),
    domainKey: String(r.domain_key),
    claimCategory: String(r.claim_category),
    impactLevel: String(r.impact_level) as ImpactLevel,
    ontologyId: String(r.ontology_id),
    ontologyVersionId: String(r.ontology_version_id),
    extractionMethod: String(r.extraction_method),
    extractionVersion: String(r.extraction_version),
    verificationStatus: String(r.verification_status) as ClaimVerificationStatus,
    freshnessStatus: String(r.freshness_status) as FreshnessStatus,
    reviewStatus: String(r.review_status) as VerificationReviewStatus,
    confidence: safeJson<ClaimConfidenceComponents>(r.confidence_json, {
      extractionConfidence: 0,
      entityResolutionConfidence: 0,
      sourceQualityAssessment: 0,
      evidenceDirectness: 0,
      corroborationQuality: 0,
      temporalConsistency: 0,
      contradictionSeverity: 0,
      overallVerificationScore: 0,
      probabilityCalibrated: false,
      formulaNote: '',
      limitations: [],
    }),
    probabilityCalibrated: false,
    sourceRelationshipId: r.source_relationship_id ? String(r.source_relationship_id) : null,
    firstObservedAt: String(r.first_observed_at),
    lastObservedAt: String(r.last_observed_at),
    validFrom: r.valid_from ? String(r.valid_from) : null,
    validUntil: r.valid_until ? String(r.valid_until) : null,
    lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : null,
    latestAssessmentId: r.latest_assessment_id ? String(r.latest_assessment_id) : null,
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapObservation(r: Record<string, unknown>): ClaimObservationRecord {
  return {
    observationId: String(r.observation_id),
    tenantScope: String(r.tenant_scope),
    claimId: String(r.claim_id),
    sourceId: String(r.source_id),
    sourceGroupKey: String(r.source_group_key),
    sourceDocumentId: String(r.source_document_id),
    originFingerprintSha256: String(r.origin_fingerprint_sha256),
    originalWording: String(r.original_wording),
    extractionMethod: String(r.extraction_method),
    extractionVersion: String(r.extraction_version),
    polarity: String(r.polarity) as 'supports' | 'contradicts' | 'neutral',
    isIndependent: Number(r.is_independent) === 1 || r.is_independent === true,
    dedupReason: r.dedup_reason ? String(r.dedup_reason) : null,
    observedAt: String(r.observed_at),
    publishedAt: r.published_at ? String(r.published_at) : null,
    reportedPeriod: r.reported_period ? String(r.reported_period) : null,
    createdAt: String(r.created_at),
  };
}

function mapEvidence(r: Record<string, unknown>): ClaimEvidenceRecord {
  return {
    evidenceId: String(r.evidence_id),
    tenantScope: String(r.tenant_scope),
    claimId: String(r.claim_id),
    observationId: r.observation_id ? String(r.observation_id) : null,
    sourceId: String(r.source_id),
    sourceGroupKey: String(r.source_group_key),
    sourceDocumentId: String(r.source_document_id),
    sourceOrganization: r.source_organization ? String(r.source_organization) : null,
    sourceRole: String(r.source_role) as SourceRole,
    isOriginalPublication: Number(r.is_original_publication) === 1 || r.is_original_publication === true,
    originSourceId: r.origin_source_id ? String(r.origin_source_id) : null,
    derivedFromSourceIds: safeJson<string[]>(r.derived_from_source_ids_json, []),
    rawArtifactId: r.raw_artifact_id ? String(r.raw_artifact_id) : null,
    rawArtifactVersionId: r.raw_artifact_version_id ? String(r.raw_artifact_version_id) : null,
    evidenceRecordId: r.evidence_record_id ? String(r.evidence_record_id) : null,
    temporalSnapshotId: r.temporal_snapshot_id ? String(r.temporal_snapshot_id) : null,
    relationshipEvidenceId: r.relationship_evidence_id ? String(r.relationship_evidence_id) : null,
    exactQuote: String(r.exact_quote),
    charStart: r.char_start !== null && r.char_start !== undefined ? Number(r.char_start) : null,
    charEnd: r.char_end !== null && r.char_end !== undefined ? Number(r.char_end) : null,
    evidenceDirectness: String(r.evidence_directness) as EvidenceDirectness,
    polarity: String(r.polarity) as ClaimEvidencePolarity,
    isIndependent: Number(r.is_independent) === 1 || r.is_independent === true,
    independenceReason: r.independence_reason ? String(r.independence_reason) : null,
    contentFingerprintSha256: String(r.content_fingerprint_sha256),
    publishedAt: r.published_at ? String(r.published_at) : null,
    observedAt: String(r.observed_at),
    reportedPeriod: r.reported_period ? String(r.reported_period) : null,
    isAudited: asBoolOrNull(r.is_audited),
    isEstimate: asBoolOrNull(r.is_estimate),
    geographicScope: r.geographic_scope ? String(r.geographic_scope) : null,
    definitionNote: r.definition_note ? String(r.definition_note) : null,
    sourceMetadata: safeJson<Record<string, unknown>>(r.source_metadata_json, {}),
    sourceRights: safeJson<ClaimEvidenceRights>(r.source_rights_json, {}),
    qualityScore: Number(r.quality_score),
    createdAt: String(r.created_at),
  };
}

function mapSourceAssessment(r: Record<string, unknown>): SourceAssessmentRecord {
  return {
    assessmentId: String(r.assessment_id),
    tenantScope: String(r.tenant_scope),
    sourceId: String(r.source_id),
    sourceGroupKey: String(r.source_group_key),
    contextDomain: String(r.context_domain),
    claimPredicateKey: r.claim_predicate_key ? String(r.claim_predicate_key) : null,
    identifiableOrganization: Number(r.identifiable_organization) === 1 || r.identifiable_organization === true,
    sourceRole: String(r.source_role) as SourceRole,
    isOriginalPublication: Number(r.is_original_publication) === 1 || r.is_original_publication === true,
    transparencyScore: Number(r.transparency_score),
    specificityScore: Number(r.specificity_score),
    historicalAccuracyScore:
      r.historical_accuracy_score !== null && r.historical_accuracy_score !== undefined
        ? Number(r.historical_accuracy_score)
        : null,
    conflictOfInterestFlag: Number(r.conflict_of_interest_flag) === 1 || r.conflict_of_interest_flag === true,
    conflictOfInterestNote: r.conflict_of_interest_note ? String(r.conflict_of_interest_note) : null,
    licenceId: r.licence_id ? String(r.licence_id) : null,
    commercialReuseAllowed: asBoolOrNull(r.commercial_reuse_allowed),
    aiTrainingEligible: asBoolOrNull(r.ai_training_eligible),
    contextualReliabilityScore: Number(r.contextual_reliability_score),
    probabilityCalibrated: false,
    reasons: safeJson<string[]>(r.reasons_json, []),
    metadata: safeJson<Record<string, unknown>>(r.metadata_json, {}),
    assessedAt: String(r.assessed_at),
  };
}

function mapAssessment(r: Record<string, unknown>): ClaimAssessmentRecord {
  return {
    assessmentId: String(r.assessment_id),
    tenantScope: String(r.tenant_scope),
    claimId: String(r.claim_id),
    previousStatus: r.previous_status ? (String(r.previous_status) as ClaimVerificationStatus) : null,
    assignedStatus: String(r.assigned_status) as ClaimVerificationStatus,
    freshnessStatus: String(r.freshness_status) as FreshnessStatus,
    epistemicKind: String(r.epistemic_kind) as EpistemicKind,
    confidence: safeJson<ClaimConfidenceComponents>(r.confidence_json, {} as ClaimConfidenceComponents),
    probabilityCalibrated: false,
    explanation: safeJson<AssessmentExplanation>(r.explanation_json, {} as AssessmentExplanation),
    stageResults: safeJson<PipelineStageResult[]>(r.stage_results_json, []),
    evidenceConsideredIds: safeJson<string[]>(r.evidence_considered_ids_json, []),
    evidenceExcluded: safeJson<ExcludedEvidenceNote[]>(r.evidence_excluded_json, []),
    supportingSourceIds: safeJson<string[]>(r.supporting_source_ids_json, []),
    contradictingSourceIds: safeJson<string[]>(r.contradicting_source_ids_json, []),
    independentSupportCount: Number(r.independent_support_count),
    independentContradictCount: Number(r.independent_contradict_count),
    contradictionIds: safeJson<string[]>(r.contradiction_ids_json, []),
    ontologyVersionId: String(r.ontology_version_id),
    assessorType: String(r.assessor_type) as ClaimAssessmentRecord['assessorType'],
    assessorId: String(r.assessor_id),
    reason: String(r.reason),
    assessedAt: String(r.assessed_at),
  };
}

function mapContradiction(r: Record<string, unknown>): ContradictionRecord {
  return {
    contradictionId: String(r.contradiction_id),
    tenantScope: String(r.tenant_scope),
    primaryClaimId: String(r.primary_claim_id),
    conflictingClaimId: r.conflicting_claim_id ? String(r.conflicting_claim_id) : null,
    primaryEvidenceId: r.primary_evidence_id ? String(r.primary_evidence_id) : null,
    conflictingEvidenceId: r.conflicting_evidence_id ? String(r.conflicting_evidence_id) : null,
    contradictionType: String(r.contradiction_type) as ContradictionType,
    isTrueContradiction: Number(r.is_true_contradiction) === 1 || r.is_true_contradiction === true,
    severity: String(r.severity) as ContradictionSeverity,
    resolutionHint: r.resolution_hint ? String(r.resolution_hint) : null,
    explanation: String(r.explanation),
    factorsConsidered: safeJson<Record<string, unknown>>(r.factors_considered_json, {}),
    status: String(r.status) as ContradictionRecordStatus,
    detectedAt: String(r.detected_at),
    updatedAt: String(r.updated_at),
  };
}

function mapDerivation(r: Record<string, unknown>): ReasoningDerivationRecord {
  return {
    derivationId: String(r.derivation_id),
    tenantScope: String(r.tenant_scope),
    outputClaimId: r.output_claim_id ? String(r.output_claim_id) : null,
    ruleId: String(r.rule_id),
    ruleVersion: String(r.rule_version),
    epistemicKind: String(r.epistemic_kind) as ReasoningDerivationRecord['epistemicKind'],
    subjectEntityId: r.subject_entity_id ? String(r.subject_entity_id) : null,
    predicateKey: String(r.predicate_key),
    objectEntityId: r.object_entity_id ? String(r.object_entity_id) : null,
    objectLiteral: r.object_literal ? String(r.object_literal) : null,
    conclusionText: String(r.conclusion_text),
    inputClaimIds: safeJson<string[]>(r.input_claim_ids_json, []),
    inputRelationshipIds: safeJson<string[]>(r.input_relationship_ids_json, []),
    ontologyVersionId: String(r.ontology_version_id),
    assumptions: safeJson<string[]>(r.assumptions_json, []),
    confidence: safeJson<ClaimConfidenceComponents>(r.confidence_json, {} as ClaimConfidenceComponents),
    limitations: safeJson<string[]>(r.limitations_json, []),
    probabilityCalibrated: false,
    derivedBy: String(r.derived_by),
    derivedAt: String(r.derived_at),
  };
}

function mapReview(r: Record<string, unknown>): VerificationReviewRecord {
  return {
    reviewId: String(r.review_id),
    tenantScope: String(r.tenant_scope),
    claimId: String(r.claim_id),
    reviewKind: String(r.review_kind) as VerificationReviewKind,
    status: String(r.status) as Exclude<VerificationReviewStatus, 'none'>,
    previousStatus: String(r.previous_status) as ClaimVerificationStatus,
    newStatus: r.new_status ? (String(r.new_status) as ClaimVerificationStatus) : null,
    reason: String(r.reason),
    evidenceConsidered: safeJson<string[]>(r.evidence_considered_json, []),
    requestedByUserId: r.requested_by_user_id ? String(r.requested_by_user_id) : null,
    reviewerId: r.reviewer_id ? String(r.reviewer_id) : null,
    reviewerOrgId: r.reviewer_org_id ? String(r.reviewer_org_id) : null,
    decisionReason: r.decision_reason ? String(r.decision_reason) : null,
    decidedAt: r.decided_at ? String(r.decided_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class VerificationStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      ensureSqliteSchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
    const raw = (pDb as any).rawDb ?? (pDb as any).db;
    if (!raw) {
      throw new GieError('Database handle unavailable for Global Intelligence Engine.', 503, 'DB_UNAVAILABLE');
    }
    ensureSqliteSchema(raw);
    return {driver: 'sqlite', db: raw};
  }

  private async queryAll(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      const res = await backend.db.executeQuery(toPgSql(sql), params);
      return (res.rows ?? []) as Record<string, unknown>[];
    }
    return backend.db.prepare(sql).all(...(params as any[])) as Record<string, unknown>[];
  }

  private async queryOne(sql: string, params: unknown[] = []): Promise<Record<string, unknown> | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private async execute(sql: string, params: unknown[] = []): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      await backend.db.executeQuery(toPgSql(sql), params);
      return;
    }
    backend.db.prepare(sql).run(...(params as any[]));
  }

  async runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      return backend.db.runInTransaction(fn);
    }
    backend.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      backend.db.exec('COMMIT');
      return result;
    } catch (err) {
      backend.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---- Claims ----

  async insertClaim(c: ClaimRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_claims (
        claim_id, tenant_scope, claim_key, claim_type, epistemic_kind,
        subject_entity_id, subject_label, subject_type_uri, predicate_key, predicate_uri,
        object_kind, object_entity_id, object_label, object_type_uri,
        literal_value_text, literal_numeric_value, literal_unit, literal_currency, literal_data_type,
        qualifier_scope_json, normalized_statement, original_wording, domain_key, claim_category, impact_level,
        ontology_id, ontology_version_id, extraction_method, extraction_version,
        verification_status, freshness_status, review_status, confidence_json, probability_calibrated,
        source_relationship_id, first_observed_at, last_observed_at, valid_from, valid_until,
        last_verified_at, latest_assessment_id, created_by_user_id, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        c.claimId, c.tenantScope, c.claimKey, c.claimType, c.epistemicKind,
        c.subjectEntityId, c.subjectLabel, c.subjectTypeUri, c.predicateKey, c.predicateUri,
        c.objectKind, c.objectEntityId, c.objectLabel, c.objectTypeUri,
        c.literalValueText, c.literalNumericValue, c.literalUnit, c.literalCurrency, c.literalDataType,
        JSON.stringify(c.qualifierScope), c.normalizedStatement, c.originalWording, c.domainKey, c.claimCategory, c.impactLevel,
        c.ontologyId, c.ontologyVersionId, c.extractionMethod, c.extractionVersion,
        c.verificationStatus, c.freshnessStatus, c.reviewStatus, JSON.stringify(c.confidence), 0,
        c.sourceRelationshipId, c.firstObservedAt, c.lastObservedAt, c.validFrom, c.validUntil,
        c.lastVerifiedAt, c.latestAssessmentId, c.createdByUserId, c.createdAt, c.updatedAt,
      ]
    );
  }

  async getClaimById(claimId: string): Promise<ClaimRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gie_claims WHERE claim_id = ?`, [claimId]);
    return row ? mapClaim(row) : null;
  }

  async getClaimByKey(tenantScope: string, claimKey: string): Promise<ClaimRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM gie_claims WHERE tenant_scope = ? AND claim_key = ? ORDER BY created_at ASC LIMIT 1`,
      [tenantScope, claimKey]
    );
    return row ? mapClaim(row) : null;
  }

  async listClaims(
    tenantScope: string,
    opts: {status?: ClaimVerificationStatus; predicateKey?: string; subjectEntityId?: string; limit?: number} = {}
  ): Promise<ClaimRecord[]> {
    const where: string[] = ['tenant_scope = ?'];
    const params: unknown[] = [tenantScope];
    if (opts.status) {
      where.push('verification_status = ?');
      params.push(opts.status);
    }
    if (opts.predicateKey) {
      where.push('predicate_key = ?');
      params.push(opts.predicateKey.toUpperCase());
    }
    if (opts.subjectEntityId) {
      where.push('subject_entity_id = ?');
      params.push(opts.subjectEntityId);
    }
    params.push(Math.min(200, Math.max(1, opts.limit ?? 50)));
    const rows = await this.queryAll(
      `SELECT * FROM gie_claims WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`,
      params
    );
    return rows.map(mapClaim);
  }

  async findPeerClaims(tenantScope: string, subjectEntityId: string | null, subjectLabel: string): Promise<ClaimRecord[]> {
    if (subjectEntityId) {
      const rows = await this.queryAll(
        `SELECT * FROM gie_claims WHERE tenant_scope = ? AND (subject_entity_id = ? OR LOWER(subject_label) = LOWER(?)) LIMIT 200`,
        [tenantScope, subjectEntityId, subjectLabel]
      );
      return rows.map(mapClaim);
    }
    const rows = await this.queryAll(
      `SELECT * FROM gie_claims WHERE tenant_scope = ? AND LOWER(subject_label) = LOWER(?) LIMIT 200`,
      [tenantScope, subjectLabel]
    );
    return rows.map(mapClaim);
  }

  async updateClaimState(params: {
    claimId: string;
    verificationStatus: ClaimVerificationStatus;
    freshnessStatus: FreshnessStatus;
    reviewStatus: VerificationReviewStatus;
    confidence: ClaimConfidenceComponents;
    lastObservedAt: string;
    lastVerifiedAt: string | null;
    latestAssessmentId: string;
    updatedAt: string;
  }): Promise<void> {
    await this.execute(
      `UPDATE gie_claims
       SET verification_status = ?, freshness_status = ?, review_status = ?,
           confidence_json = ?, last_observed_at = ?, last_verified_at = ?,
           latest_assessment_id = ?, updated_at = ?
       WHERE claim_id = ?`,
      [
        params.verificationStatus,
        params.freshnessStatus,
        params.reviewStatus,
        JSON.stringify(params.confidence),
        params.lastObservedAt,
        params.lastVerifiedAt,
        params.latestAssessmentId,
        params.updatedAt,
        params.claimId,
      ]
    );
  }

  // ---- Observations ----

  async insertObservation(o: ClaimObservationRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_claim_observations (
        observation_id, tenant_scope, claim_id, source_id, source_group_key, source_document_id,
        origin_fingerprint_sha256, original_wording, extraction_method, extraction_version,
        polarity, is_independent, dedup_reason, observed_at, published_at, reported_period, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        o.observationId, o.tenantScope, o.claimId, o.sourceId, o.sourceGroupKey, o.sourceDocumentId,
        o.originFingerprintSha256, o.originalWording, o.extractionMethod, o.extractionVersion,
        o.polarity, o.isIndependent ? 1 : 0, o.dedupReason, o.observedAt, o.publishedAt, o.reportedPeriod, o.createdAt,
      ]
    );
  }

  async listObservations(tenantScope: string, claimId: string): Promise<ClaimObservationRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gie_claim_observations WHERE tenant_scope = ? AND claim_id = ? ORDER BY observed_at DESC`,
      [tenantScope, claimId]
    );
    return rows.map(mapObservation);
  }

  // ---- Source Assessments ----

  async insertSourceAssessment(a: SourceAssessmentRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_source_assessments (
        assessment_id, tenant_scope, source_id, source_group_key, context_domain, claim_predicate_key,
        identifiable_organization, source_role, is_original_publication, transparency_score, specificity_score,
        historical_accuracy_score, conflict_of_interest_flag, conflict_of_interest_note, licence_id,
        commercial_reuse_allowed, ai_training_eligible, contextual_reliability_score, probability_calibrated,
        reasons_json, metadata_json, assessed_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        a.assessmentId, a.tenantScope, a.sourceId, a.sourceGroupKey, a.contextDomain, a.claimPredicateKey,
        a.identifiableOrganization ? 1 : 0, a.sourceRole, a.isOriginalPublication ? 1 : 0, a.transparencyScore, a.specificityScore,
        a.historicalAccuracyScore, a.conflictOfInterestFlag ? 1 : 0, a.conflictOfInterestNote, a.licenceId,
        a.commercialReuseAllowed === null ? null : a.commercialReuseAllowed ? 1 : 0,
        a.aiTrainingEligible === null ? null : a.aiTrainingEligible ? 1 : 0,
        a.contextualReliabilityScore, 0,
        JSON.stringify(a.reasons), JSON.stringify(a.metadata), a.assessedAt,
      ]
    );
  }

  async listSourceAssessments(tenantScope: string, sourceId?: string, limit = 100): Promise<SourceAssessmentRecord[]> {
    const lim = Math.min(200, Math.max(1, limit));
    if (sourceId) {
      const rows = await this.queryAll(
        `SELECT * FROM gie_source_assessments WHERE tenant_scope = ? AND source_id = ? ORDER BY assessed_at DESC LIMIT ?`,
        [tenantScope, sourceId, lim]
      );
      return rows.map(mapSourceAssessment);
    }
    const rows = await this.queryAll(
      `SELECT * FROM gie_source_assessments WHERE tenant_scope = ? ORDER BY assessed_at DESC LIMIT ?`,
      [tenantScope, lim]
    );
    return rows.map(mapSourceAssessment);
  }

  // ---- Evidence ----

  async insertEvidence(e: ClaimEvidenceRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_claim_evidence (
        evidence_id, tenant_scope, claim_id, observation_id, source_id, source_group_key, source_document_id,
        source_organization, source_role, is_original_publication, origin_source_id, derived_from_source_ids_json,
        raw_artifact_id, raw_artifact_version_id, evidence_record_id, temporal_snapshot_id, relationship_evidence_id,
        exact_quote, char_start, char_end, evidence_directness, polarity, is_independent, independence_reason,
        content_fingerprint_sha256, published_at, observed_at, reported_period, is_audited, is_estimate,
        geographic_scope, definition_note, source_metadata_json, source_rights_json, quality_score, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        e.evidenceId, e.tenantScope, e.claimId, e.observationId, e.sourceId, e.sourceGroupKey, e.sourceDocumentId,
        e.sourceOrganization, e.sourceRole, e.isOriginalPublication ? 1 : 0, e.originSourceId, JSON.stringify(e.derivedFromSourceIds),
        e.rawArtifactId, e.rawArtifactVersionId, e.evidenceRecordId, e.temporalSnapshotId, e.relationshipEvidenceId,
        e.exactQuote, e.charStart, e.charEnd, e.evidenceDirectness, e.polarity, e.isIndependent ? 1 : 0, e.independenceReason,
        e.contentFingerprintSha256, e.publishedAt, e.observedAt, e.reportedPeriod,
        e.isAudited === null ? null : e.isAudited ? 1 : 0,
        e.isEstimate === null ? null : e.isEstimate ? 1 : 0,
        e.geographicScope, e.definitionNote, JSON.stringify(e.sourceMetadata), JSON.stringify(e.sourceRights), e.qualityScore, e.createdAt,
      ]
    );
  }

  async listEvidenceForClaim(tenantScope: string, claimId: string): Promise<ClaimEvidenceRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gie_claim_evidence WHERE tenant_scope = ? AND claim_id = ? ORDER BY created_at ASC`,
      [tenantScope, claimId]
    );
    return rows.map(mapEvidence);
  }

  async updateEvidenceIndependence(evidenceId: string, isIndependent: boolean, reason: string | null): Promise<void> {
    await this.execute(
      `UPDATE gie_claim_evidence SET is_independent = ?, independence_reason = ? WHERE evidence_id = ?`,
      [isIndependent ? 1 : 0, reason, evidenceId]
    );
  }

  // ---- Assessments (Immutable Append-Only History) ----

  async insertAssessment(a: ClaimAssessmentRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_claim_assessments (
        assessment_id, tenant_scope, claim_id, previous_status, assigned_status, freshness_status, epistemic_kind,
        confidence_json, probability_calibrated, explanation_json, stage_results_json,
        evidence_considered_ids_json, evidence_excluded_json, supporting_source_ids_json, contradicting_source_ids_json,
        independent_support_count, independent_contradict_count, contradiction_ids_json,
        ontology_version_id, assessor_type, assessor_id, reason, assessed_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        a.assessmentId, a.tenantScope, a.claimId, a.previousStatus, a.assignedStatus, a.freshnessStatus, a.epistemicKind,
        JSON.stringify(a.confidence), 0, JSON.stringify(a.explanation), JSON.stringify(a.stageResults),
        JSON.stringify(a.evidenceConsideredIds), JSON.stringify(a.evidenceExcluded),
        JSON.stringify(a.supportingSourceIds), JSON.stringify(a.contradictingSourceIds),
        a.independentSupportCount, a.independentContradictCount, JSON.stringify(a.contradictionIds),
        a.ontologyVersionId, a.assessorType, a.assessorId, a.reason, a.assessedAt,
      ]
    );
  }

  async listAssessmentsForClaim(tenantScope: string, claimId: string, limit = 100): Promise<ClaimAssessmentRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gie_claim_assessments WHERE tenant_scope = ? AND claim_id = ? ORDER BY assessed_at DESC, rowid DESC LIMIT ?`,
      [tenantScope, claimId, Math.min(200, Math.max(1, limit))]
    ).catch(async () =>
      // Postgres fallback (no SQLite rowid)
      this.queryAll(
        `SELECT * FROM gie_claim_assessments WHERE tenant_scope = ? AND claim_id = ? ORDER BY assessed_at DESC LIMIT ?`,
        [tenantScope, claimId, Math.min(200, Math.max(1, limit))]
      )
    );
    return rows.map(mapAssessment);
  }

  // ---- Contradictions ----

  async insertContradiction(c: ContradictionRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_contradictions (
        contradiction_id, tenant_scope, primary_claim_id, conflicting_claim_id, primary_evidence_id, conflicting_evidence_id,
        contradiction_type, is_true_contradiction, severity, resolution_hint, explanation,
        factors_considered_json, status, detected_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        c.contradictionId, c.tenantScope, c.primaryClaimId, c.conflictingClaimId, c.primaryEvidenceId, c.conflictingEvidenceId,
        c.contradictionType, c.isTrueContradiction ? 1 : 0, c.severity, c.resolutionHint, c.explanation,
        JSON.stringify(c.factorsConsidered), c.status, c.detectedAt, c.updatedAt,
      ]
    );
  }

  async listContradictionsForClaim(tenantScope: string, claimId: string): Promise<ContradictionRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gie_contradictions
       WHERE tenant_scope = ? AND (primary_claim_id = ? OR conflicting_claim_id = ?)
       ORDER BY detected_at DESC`,
      [tenantScope, claimId, claimId]
    );
    return rows.map(mapContradiction);
  }

  async listContradictions(tenantScope: string, onlyTrue = false, limit = 100): Promise<ContradictionRecord[]> {
    const lim = Math.min(200, Math.max(1, limit));
    const where = onlyTrue ? 'tenant_scope = ? AND is_true_contradiction = 1' : 'tenant_scope = ?';
    const rows = await this.queryAll(
      `SELECT * FROM gie_contradictions WHERE ${where} ORDER BY detected_at DESC LIMIT ?`,
      [tenantScope, lim]
    );
    return rows.map(mapContradiction);
  }

  // ---- Reasoning Derivations ----

  async insertDerivation(d: ReasoningDerivationRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_reasoning_derivations (
        derivation_id, tenant_scope, output_claim_id, rule_id, rule_version, epistemic_kind,
        subject_entity_id, predicate_key, object_entity_id, object_literal, conclusion_text,
        input_claim_ids_json, input_relationship_ids_json, ontology_version_id,
        assumptions_json, confidence_json, limitations_json, probability_calibrated, derived_by, derived_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        d.derivationId, d.tenantScope, d.outputClaimId, d.ruleId, d.ruleVersion, d.epistemicKind,
        d.subjectEntityId, d.predicateKey, d.objectEntityId, d.objectLiteral, d.conclusionText,
        JSON.stringify(d.inputClaimIds), JSON.stringify(d.inputRelationshipIds), d.ontologyVersionId,
        JSON.stringify(d.assumptions), JSON.stringify(d.confidence), JSON.stringify(d.limitations), 0, d.derivedBy, d.derivedAt,
      ]
    );
  }

  async listDerivations(tenantScope: string, limit = 100): Promise<ReasoningDerivationRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gie_reasoning_derivations WHERE tenant_scope = ? ORDER BY derived_at DESC LIMIT ?`,
      [tenantScope, Math.min(200, Math.max(1, limit))]
    );
    return rows.map(mapDerivation);
  }

  // ---- Verification Reviews ----

  async insertReview(r: VerificationReviewRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_verification_reviews (
        review_id, tenant_scope, claim_id, review_kind, status, previous_status, new_status,
        reason, evidence_considered_json, requested_by_user_id, reviewer_id, reviewer_org_id,
        decision_reason, decided_at, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        r.reviewId, r.tenantScope, r.claimId, r.reviewKind, r.status, r.previousStatus, r.newStatus,
        r.reason, JSON.stringify(r.evidenceConsidered), r.requestedByUserId, r.reviewerId, r.reviewerOrgId,
        r.decisionReason, r.decidedAt, r.createdAt, r.updatedAt,
      ]
    );
  }

  async getReviewById(reviewId: string): Promise<VerificationReviewRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gie_verification_reviews WHERE review_id = ?`, [reviewId]);
    return row ? mapReview(row) : null;
  }

  async listReviews(
    tenantScope: string,
    opts: {claimId?: string; status?: string; limit?: number} = {}
  ): Promise<VerificationReviewRecord[]> {
    const where: string[] = ['tenant_scope = ?'];
    const params: unknown[] = [tenantScope];
    if (opts.claimId) {
      where.push('claim_id = ?');
      params.push(opts.claimId);
    }
    if (opts.status) {
      where.push('status = ?');
      params.push(opts.status);
    }
    params.push(Math.min(200, Math.max(1, opts.limit ?? 50)));
    const rows = await this.queryAll(
      `SELECT * FROM gie_verification_reviews WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map(mapReview);
  }

  async updateReviewDecision(params: {
    reviewId: string;
    status: 'approved' | 'rejected' | 'deferred';
    newClaimStatus: ClaimVerificationStatus;
    reviewerId: string;
    reviewerOrgId: string;
    decisionReason: string;
    decidedAt: string;
  }): Promise<void> {
    await this.execute(
      `UPDATE gie_verification_reviews
       SET status = ?, new_status = ?, reviewer_id = ?, reviewer_org_id = ?,
           decision_reason = ?, decided_at = ?, updated_at = ?
       WHERE review_id = ?`,
      [
        params.status,
        params.newClaimStatus,
        params.reviewerId,
        params.reviewerOrgId,
        params.decisionReason,
        params.decidedAt,
        params.decidedAt,
        params.reviewId,
      ]
    );
  }
}
