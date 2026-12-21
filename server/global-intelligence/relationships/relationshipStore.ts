/**
 * OriginZero GIE-04 — Dual-Driver Relationship Store (SQLite & PostgreSQL).
 *
 * Strictly additive: accesses ONLY `gid_relationship_*` tables.
 * Never modifies or queries `mi_kg_entities`, `mi_kg_edges`, or `mi_chunk_embeddings`.
 * All queries are parameterized and scoped by `tenant_scope`.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {GieError, type ValidationIssue} from '../types.ts';
import type {
  AssertionKind,
  EvidenceKind,
  EvidencePolarity,
  OverallAssessment,
  RelationshipAssertionRecord,
  RelationshipCandidateKind,
  RelationshipCandidateRecord,
  RelationshipCandidateStatus,
  RelationshipEvidenceRecord,
  RelationshipHistoryRecord,
  RelationshipMentionRecord,
  RelationshipObservationRecord,
  RelationshipPropertyRecord,
  RelationshipReviewKind,
  RelationshipReviewRecord,
  RelationshipReviewStatus,
  RelationshipSignalBreakdown,
  SourceReliabilityTier,
  SourceRightsMetadata,
  VerificationStatus,
} from './types.ts';

export const SQLITE_GIE_RELATIONSHIPS_UP_SQL = `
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
  subject_linking_confidence REAL,
  object_linking_confidence REAL,
  language TEXT NOT NULL DEFAULT 'und',
  script TEXT NOT NULL DEFAULT 'Latn',
  extraction_method TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  extraction_confidence REAL NOT NULL,
  content_fingerprint_sha256 TEXT NOT NULL,
  source_rights_json TEXT NOT NULL DEFAULT '{}',
  is_inference INTEGER NOT NULL DEFAULT 0,
  observed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gid_rel_mentions_doc ON gid_relationship_mentions(tenant_scope, source_document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gid_rel_mentions_fp ON gid_relationship_mentions(tenant_scope, content_fingerprint_sha256);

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
  extraction_confidence REAL NOT NULL,
  entity_linking_confidence REAL NOT NULL,
  evidence_quality REAL NOT NULL,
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
CREATE INDEX IF NOT EXISTS idx_gid_rel_candidates_status ON gid_relationship_candidates(tenant_scope, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gid_rel_candidates_subject ON gid_relationship_candidates(tenant_scope, subject_entity_id);
CREATE INDEX IF NOT EXISTS idx_gid_rel_candidates_object ON gid_relationship_candidates(tenant_scope, object_entity_id);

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
  extraction_confidence REAL NOT NULL,
  entity_linking_confidence REAL NOT NULL,
  evidence_quality REAL NOT NULL,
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_rel_assertions_key ON gid_relationship_assertions(tenant_scope, assertion_key);
CREATE INDEX IF NOT EXISTS idx_gid_rel_assertions_out ON gid_relationship_assertions(tenant_scope, subject_entity_id, predicate_uri, verification_status);
CREATE INDEX IF NOT EXISTS idx_gid_rel_assertions_in ON gid_relationship_assertions(tenant_scope, object_entity_id, predicate_uri, verification_status);
CREATE INDEX IF NOT EXISTS idx_gid_rel_assertions_temporal ON gid_relationship_assertions(tenant_scope, valid_from, valid_until);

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
CREATE INDEX IF NOT EXISTS idx_gid_rel_evidence_assertion ON gid_relationship_evidence(tenant_scope, assertion_id, polarity);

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
CREATE INDEX IF NOT EXISTS idx_gid_rel_observations_assertion ON gid_relationship_observations(tenant_scope, assertion_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_gid_rel_observations_dedup ON gid_relationship_observations(tenant_scope, assertion_id, content_fingerprint_sha256);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_rel_properties_unique ON gid_relationship_properties(assertion_id, property_key);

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
CREATE INDEX IF NOT EXISTS idx_gid_rel_history_assertion ON gid_relationship_history(tenant_scope, assertion_id, created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_gid_rel_reviews_status ON gid_relationship_review_queue(tenant_scope, status, created_at DESC);
`;

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

const initializedSqliteDbs = new WeakSet<DatabaseSync>();

function ensureSqliteRelSchema(db: DatabaseSync): void {
  if (initializedSqliteDbs.has(db)) return;
  db.exec(SQLITE_GIE_RELATIONSHIPS_UP_SQL);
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

function mapMention(r: Record<string, unknown>): RelationshipMentionRecord {
  return {
    mentionId: String(r.mention_id),
    tenantScope: String(r.tenant_scope),
    sourceId: String(r.source_id),
    sourceGroupKey: String(r.source_group_key),
    sourceDocumentId: String(r.source_document_id),
    rawArtifactId: r.raw_artifact_id ? String(r.raw_artifact_id) : null,
    rawArtifactVersionId: r.raw_artifact_version_id ? String(r.raw_artifact_version_id) : null,
    temporalSnapshotId: r.temporal_snapshot_id ? String(r.temporal_snapshot_id) : null,
    blockId: r.block_id ? String(r.block_id) : null,
    charStart: r.char_start !== null && r.char_start !== undefined ? Number(r.char_start) : null,
    charEnd: r.char_end !== null && r.char_end !== undefined ? Number(r.char_end) : null,
    exactQuote: String(r.exact_quote),
    subjectText: String(r.subject_text),
    predicateText: String(r.predicate_text),
    objectText: String(r.object_text),
    subjectEntityId: r.subject_entity_id ? String(r.subject_entity_id) : null,
    objectEntityId: r.object_entity_id ? String(r.object_entity_id) : null,
    subjectLinkingConfidence: r.subject_linking_confidence !== null && r.subject_linking_confidence !== undefined ? Number(r.subject_linking_confidence) : null,
    objectLinkingConfidence: r.object_linking_confidence !== null && r.object_linking_confidence !== undefined ? Number(r.object_linking_confidence) : null,
    language: String(r.language ?? 'und'),
    script: String(r.script ?? 'Latn'),
    extractionMethod: String(r.extraction_method),
    algorithmVersion: String(r.algorithm_version),
    extractionConfidence: Number(r.extraction_confidence),
    contentFingerprintSha256: String(r.content_fingerprint_sha256),
    sourceRights: safeJson<SourceRightsMetadata>(r.source_rights_json, {}),
    isInference: Number(r.is_inference) === 1 || r.is_inference === true,
    observedAt: String(r.observed_at),
    createdAt: String(r.created_at),
  };
}

function mapCandidate(r: Record<string, unknown>): RelationshipCandidateRecord {
  return {
    candidateId: String(r.candidate_id),
    tenantScope: String(r.tenant_scope),
    mentionId: String(r.mention_id),
    subjectEntityId: r.subject_entity_id ? String(r.subject_entity_id) : null,
    objectEntityId: r.object_entity_id ? String(r.object_entity_id) : null,
    subjectTypeUri: r.subject_type_uri ? String(r.subject_type_uri) : null,
    objectTypeUri: r.object_type_uri ? String(r.object_type_uri) : null,
    predicateUri: r.predicate_uri ? String(r.predicate_uri) : null,
    proposedPredicateKey: String(r.proposed_predicate_key),
    ontologyId: String(r.ontology_id),
    ontologyVersionId: String(r.ontology_version_id),
    candidateKind: String(r.candidate_kind) as RelationshipCandidateKind,
    extractionConfidence: Number(r.extraction_confidence),
    entityLinkingConfidence: Number(r.entity_linking_confidence),
    evidenceQuality: Number(r.evidence_quality),
    overallAssessment: String(r.overall_assessment) as OverallAssessment,
    probabilityCalibrated: Number(r.probability_calibrated) === 1 || r.probability_calibrated === true,
    validationValid: Number(r.validation_valid) === 1 || r.validation_valid === true,
    validationIssues: safeJson<ValidationIssue[]>(r.validation_issues_json, []),
    properties: safeJson<Record<string, unknown>>(r.properties_json, {}),
    validFrom: r.valid_from ? String(r.valid_from) : null,
    validUntil: r.valid_until ? String(r.valid_until) : null,
    observedAt: String(r.observed_at),
    status: String(r.status) as RelationshipCandidateStatus,
    assertionId: r.assertion_id ? String(r.assertion_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapAssertion(r: Record<string, unknown>): RelationshipAssertionRecord {
  return {
    assertionId: String(r.assertion_id),
    tenantScope: String(r.tenant_scope),
    assertionKey: String(r.assertion_key),
    subjectEntityId: String(r.subject_entity_id),
    predicateUri: String(r.predicate_uri),
    predicateKey: String(r.predicate_key),
    objectEntityId: String(r.object_entity_id),
    isSymmetric: Number(r.is_symmetric) === 1 || r.is_symmetric === true,
    isTransitive: Number(r.is_transitive) === 1 || r.is_transitive === true,
    inversePredicateUri: r.inverse_predicate_uri ? String(r.inverse_predicate_uri) : null,
    ontologyId: String(r.ontology_id),
    ontologyVersionId: String(r.ontology_version_id),
    assertionKind: String(r.assertion_kind) as AssertionKind,
    verificationStatus: String(r.verification_status) as VerificationStatus,
    extractionConfidence: Number(r.extraction_confidence),
    entityLinkingConfidence: Number(r.entity_linking_confidence),
    evidenceQuality: Number(r.evidence_quality),
    overallAssessment: String(r.overall_assessment) as OverallAssessment,
    probabilityCalibrated: Number(r.probability_calibrated) === 1 || r.probability_calibrated === true,
    observedAt: String(r.observed_at),
    validFrom: r.valid_from ? String(r.valid_from) : null,
    validUntil: r.valid_until ? String(r.valid_until) : null,
    firstObservedAt: String(r.first_observed_at),
    lastObservedAt: String(r.last_observed_at),
    lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : null,
    independentCorroborationCount: Number(r.independent_corroboration_count ?? 0),
    totalObservationCount: Number(r.total_observation_count ?? 0),
    contradictionCount: Number(r.contradiction_count ?? 0),
    properties: safeJson<Record<string, unknown>>(r.properties_json, {}),
    signals: safeJson<RelationshipSignalBreakdown>(r.signals_json, {} as RelationshipSignalBreakdown),
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapEvidence(r: Record<string, unknown>): RelationshipEvidenceRecord {
  return {
    evidenceId: String(r.evidence_id),
    tenantScope: String(r.tenant_scope),
    assertionId: String(r.assertion_id),
    mentionId: r.mention_id ? String(r.mention_id) : null,
    sourceId: String(r.source_id),
    sourceGroupKey: String(r.source_group_key),
    sourceDocumentId: String(r.source_document_id),
    rawArtifactId: r.raw_artifact_id ? String(r.raw_artifact_id) : null,
    rawArtifactVersionId: r.raw_artifact_version_id ? String(r.raw_artifact_version_id) : null,
    evidenceRecordId: r.evidence_record_id ? String(r.evidence_record_id) : null,
    temporalSnapshotId: r.temporal_snapshot_id ? String(r.temporal_snapshot_id) : null,
    exactQuote: String(r.exact_quote),
    charStart: r.char_start !== null && r.char_start !== undefined ? Number(r.char_start) : null,
    charEnd: r.char_end !== null && r.char_end !== undefined ? Number(r.char_end) : null,
    evidenceKind: String(r.evidence_kind) as EvidenceKind,
    polarity: String(r.polarity) as EvidencePolarity,
    sourceReliabilityTier: String(r.source_reliability_tier) as SourceReliabilityTier,
    extractionMethod: String(r.extraction_method),
    algorithmVersion: String(r.algorithm_version),
    sourceRights: safeJson<SourceRightsMetadata>(r.source_rights_json, {}),
    contentFingerprintSha256: String(r.content_fingerprint_sha256),
    observedAt: String(r.observed_at),
    createdAt: String(r.created_at),
  };
}

function mapObservation(r: Record<string, unknown>): RelationshipObservationRecord {
  return {
    observationId: String(r.observation_id),
    tenantScope: String(r.tenant_scope),
    assertionId: String(r.assertion_id),
    evidenceId: String(r.evidence_id),
    sourceId: String(r.source_id),
    sourceGroupKey: String(r.source_group_key),
    contentFingerprintSha256: String(r.content_fingerprint_sha256),
    polarity: String(r.polarity) as EvidencePolarity,
    isIndependent: Number(r.is_independent) === 1 || r.is_independent === true,
    dedupReason: r.dedup_reason ? String(r.dedup_reason) : null,
    validFrom: r.valid_from ? String(r.valid_from) : null,
    validUntil: r.valid_until ? String(r.valid_until) : null,
    observedAt: String(r.observed_at),
    createdAt: String(r.created_at),
  };
}

function mapProperty(r: Record<string, unknown>): RelationshipPropertyRecord {
  return {
    propertyRowId: String(r.property_row_id),
    tenantScope: String(r.tenant_scope),
    assertionId: String(r.assertion_id),
    propertyKey: String(r.property_key),
    dataType: String(r.data_type),
    value: safeJson<unknown>(r.value_json, null),
    sourceEvidenceId: r.source_evidence_id ? String(r.source_evidence_id) : null,
    updatedAt: String(r.updated_at),
  };
}

function mapHistory(r: Record<string, unknown>): RelationshipHistoryRecord {
  return {
    historyId: String(r.history_id),
    tenantScope: String(r.tenant_scope),
    assertionId: r.assertion_id ? String(r.assertion_id) : null,
    candidateId: r.candidate_id ? String(r.candidate_id) : null,
    eventType: String(r.event_type),
    actorType: String(r.actor_type),
    actorId: String(r.actor_id),
    reason: String(r.reason ?? ''),
    previousStatus: r.previous_status ? String(r.previous_status) : null,
    newStatus: r.new_status ? String(r.new_status) : null,
    metadata: safeJson<Record<string, unknown>>(r.metadata_json, {}),
    createdAt: String(r.created_at),
  };
}

function mapReview(r: Record<string, unknown>): RelationshipReviewRecord {
  return {
    reviewId: String(r.review_id),
    tenantScope: String(r.tenant_scope),
    reviewKind: String(r.review_kind) as RelationshipReviewKind,
    status: String(r.status) as RelationshipReviewStatus,
    candidateId: r.candidate_id ? String(r.candidate_id) : null,
    assertionId: r.assertion_id ? String(r.assertion_id) : null,
    reason: String(r.reason),
    evidence: safeJson<Record<string, unknown>>(r.evidence_json, {}),
    requestedByUserId: r.requested_by_user_id ? String(r.requested_by_user_id) : null,
    decidedByUserId: r.decided_by_user_id ? String(r.decided_by_user_id) : null,
    decisionNotes: r.decision_notes ? String(r.decision_notes) : null,
    decidedAt: r.decided_at ? String(r.decided_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class RelationshipStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      ensureSqliteRelSchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
    const raw = (pDb as any).rawDb ?? (pDb as any).db;
    if (!raw) {
      throw new GieError('Database handle unavailable for Global Intelligence Engine.', 503, 'DB_UNAVAILABLE');
    }
    ensureSqliteRelSchema(raw);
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
      try {
        backend.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  // ---- Mentions ----

  async insertMention(m: RelationshipMentionRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_mentions (
        mention_id, tenant_scope, source_id, source_group_key, source_document_id,
        raw_artifact_id, raw_artifact_version_id, temporal_snapshot_id, block_id,
        char_start, char_end, exact_quote, subject_text, predicate_text, object_text,
        subject_entity_id, object_entity_id, subject_linking_confidence, object_linking_confidence,
        language, script, extraction_method, algorithm_version, extraction_confidence,
        content_fingerprint_sha256, source_rights_json, is_inference, observed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.mentionId, m.tenantScope, m.sourceId, m.sourceGroupKey, m.sourceDocumentId,
        m.rawArtifactId, m.rawArtifactVersionId, m.temporalSnapshotId, m.blockId,
        m.charStart, m.charEnd, m.exactQuote, m.subjectText, m.predicateText, m.objectText,
        m.subjectEntityId, m.objectEntityId, m.subjectLinkingConfidence, m.objectLinkingConfidence,
        m.language, m.script, m.extractionMethod, m.algorithmVersion, m.extractionConfidence,
        m.contentFingerprintSha256, JSON.stringify(m.sourceRights ?? {}), m.isInference ? 1 : 0,
        m.observedAt, m.createdAt,
      ]
    );
  }

  async getMentionById(mentionId: string): Promise<RelationshipMentionRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_relationship_mentions WHERE mention_id = ?`, [mentionId]);
    return row ? mapMention(row) : null;
  }

  // ---- Candidates ----

  async insertCandidate(c: RelationshipCandidateRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_candidates (
        candidate_id, tenant_scope, mention_id, subject_entity_id, object_entity_id,
        subject_type_uri, object_type_uri, predicate_uri, proposed_predicate_key,
        ontology_id, ontology_version_id, candidate_kind, extraction_confidence,
        entity_linking_confidence, evidence_quality, overall_assessment, probability_calibrated,
        validation_valid, validation_issues_json, properties_json, valid_from, valid_until,
        observed_at, status, assertion_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        c.candidateId, c.tenantScope, c.mentionId, c.subjectEntityId, c.objectEntityId,
        c.subjectTypeUri, c.objectTypeUri, c.predicateUri, c.proposedPredicateKey,
        c.ontologyId, c.ontologyVersionId, c.candidateKind, c.extractionConfidence,
        c.entityLinkingConfidence, c.evidenceQuality, c.overallAssessment, c.probabilityCalibrated ? 1 : 0,
        c.validationValid ? 1 : 0, JSON.stringify(c.validationIssues ?? []), JSON.stringify(c.properties ?? {}),
        c.validFrom, c.validUntil, c.observedAt, c.status, c.assertionId, c.createdAt, c.updatedAt,
      ]
    );
  }

  async getCandidateById(candidateId: string): Promise<RelationshipCandidateRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_relationship_candidates WHERE candidate_id = ?`, [candidateId]);
    return row ? mapCandidate(row) : null;
  }

  async listCandidates(
    tenantScope: string,
    opts: {status?: RelationshipCandidateStatus; limit?: number} = {}
  ): Promise<RelationshipCandidateRecord[]> {
    const cap = Math.min(200, Math.max(1, opts.limit ?? 50));
    if (opts.status) {
      const rows = await this.queryAll(
        `SELECT * FROM gid_relationship_candidates WHERE tenant_scope = ? AND status = ? ORDER BY created_at DESC LIMIT ?`,
        [tenantScope, opts.status, cap]
      );
      return rows.map(mapCandidate);
    }
    const rows = await this.queryAll(
      `SELECT * FROM gid_relationship_candidates WHERE tenant_scope = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantScope, cap]
    );
    return rows.map(mapCandidate);
  }

  async updateCandidateStatus(
    candidateId: string,
    status: RelationshipCandidateStatus,
    assertionId: string | null,
    updatedAt: string
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_relationship_candidates SET status = ?, assertion_id = ?, updated_at = ? WHERE candidate_id = ?`,
      [status, assertionId, updatedAt, candidateId]
    );
  }

  // ---- Assertions ----

  async getAssertionByKey(tenantScope: string, assertionKey: string): Promise<RelationshipAssertionRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM gid_relationship_assertions WHERE tenant_scope = ? AND assertion_key = ?`,
      [tenantScope, assertionKey]
    );
    return row ? mapAssertion(row) : null;
  }

  async getAssertionById(assertionId: string): Promise<RelationshipAssertionRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_relationship_assertions WHERE assertion_id = ?`, [assertionId]);
    return row ? mapAssertion(row) : null;
  }

  async insertAssertion(a: RelationshipAssertionRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_assertions (
        assertion_id, tenant_scope, assertion_key, subject_entity_id, predicate_uri,
        predicate_key, object_entity_id, is_symmetric, is_transitive, inverse_predicate_uri,
        ontology_id, ontology_version_id, assertion_kind, verification_status,
        extraction_confidence, entity_linking_confidence, evidence_quality, overall_assessment,
        probability_calibrated, observed_at, valid_from, valid_until,
        first_observed_at, last_observed_at, last_verified_at,
        independent_corroboration_count, total_observation_count, contradiction_count,
        properties_json, signals_json, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.assertionId, a.tenantScope, a.assertionKey, a.subjectEntityId, a.predicateUri,
        a.predicateKey, a.objectEntityId, a.isSymmetric ? 1 : 0, a.isTransitive ? 1 : 0, a.inversePredicateUri,
        a.ontologyId, a.ontologyVersionId, a.assertionKind, a.verificationStatus,
        a.extractionConfidence, a.entityLinkingConfidence, a.evidenceQuality, a.overallAssessment,
        a.probabilityCalibrated ? 1 : 0, a.observedAt, a.validFrom, a.validUntil,
        a.firstObservedAt, a.lastObservedAt, a.lastVerifiedAt,
        a.independentCorroborationCount, a.totalObservationCount, a.contradictionCount,
        JSON.stringify(a.properties ?? {}), JSON.stringify(a.signals ?? {}),
        a.createdByUserId, a.createdAt, a.updatedAt,
      ]
    );
  }

  async updateAssertionAggregates(params: {
    assertionId: string;
    verificationStatus: VerificationStatus;
    evidenceQuality: number;
    overallAssessment: OverallAssessment;
    validFrom: string | null;
    validUntil: string | null;
    lastObservedAt: string;
    lastVerifiedAt: string | null;
    independentCorroborationCount: number;
    totalObservationCount: number;
    contradictionCount: number;
    properties: Record<string, unknown>;
    signals: RelationshipSignalBreakdown;
    updatedAt: string;
  }): Promise<void> {
    await this.execute(
      `UPDATE gid_relationship_assertions SET
        verification_status = ?, evidence_quality = ?, overall_assessment = ?,
        valid_from = ?, valid_until = ?, last_observed_at = ?, last_verified_at = ?,
        independent_corroboration_count = ?, total_observation_count = ?, contradiction_count = ?,
        properties_json = ?, signals_json = ?, updated_at = ?
       WHERE assertion_id = ?`,
      [
        params.verificationStatus, params.evidenceQuality, params.overallAssessment,
        params.validFrom, params.validUntil, params.lastObservedAt, params.lastVerifiedAt,
        params.independentCorroborationCount, params.totalObservationCount, params.contradictionCount,
        JSON.stringify(params.properties), JSON.stringify(params.signals),
        params.updatedAt, params.assertionId,
      ]
    );
  }

  /**
   * Indexed adjacency lookup for bounded graph traversal & incoming/outgoing APIs.
   * Respects symmetric edges (stored with sorted endpoints) so symmetric assertions
   * are returned regardless of which endpoint the caller queries from.
   */
  async getAdjacentAssertions(params: {
    tenantScope: string;
    includeGlobal: boolean;
    entityIds: string[];
    direction: 'outgoing' | 'incoming' | 'both';
    predicateUris?: string[];
    predicateKeys?: string[];
    verificationStatuses?: VerificationStatus[];
    includeDeprecated?: boolean;
    limit: number;
    offset?: number;
  }): Promise<RelationshipAssertionRecord[]> {
    if (params.entityIds.length === 0) return [];
    const cap = Math.min(500, Math.max(1, params.limit));
    const offset = Math.max(0, params.offset ?? 0);
    const idPlaceholders = params.entityIds.map(() => '?').join(', ');

    const conditions: string[] = [];
    const args: unknown[] = [];

    if (params.includeGlobal) {
      conditions.push(`(tenant_scope = ? OR tenant_scope = 'global')`);
      args.push(params.tenantScope);
    } else {
      conditions.push(`tenant_scope = ?`);
      args.push(params.tenantScope);
    }

    if (params.direction === 'outgoing') {
      conditions.push(`(subject_entity_id IN (${idPlaceholders}) OR (is_symmetric = 1 AND object_entity_id IN (${idPlaceholders})))`);
      args.push(...params.entityIds, ...params.entityIds);
    } else if (params.direction === 'incoming') {
      conditions.push(`(object_entity_id IN (${idPlaceholders}) OR (is_symmetric = 1 AND subject_entity_id IN (${idPlaceholders})))`);
      args.push(...params.entityIds, ...params.entityIds);
    } else {
      conditions.push(`(subject_entity_id IN (${idPlaceholders}) OR object_entity_id IN (${idPlaceholders}))`);
      args.push(...params.entityIds, ...params.entityIds);
    }

    if (params.predicateUris && params.predicateUris.length > 0) {
      const ph = params.predicateUris.map(() => '?').join(', ');
      conditions.push(`predicate_uri IN (${ph})`);
      args.push(...params.predicateUris);
    }
    if (params.predicateKeys && params.predicateKeys.length > 0) {
      const upper = params.predicateKeys.map((k) => k.toUpperCase());
      const ph = upper.map(() => '?').join(', ');
      conditions.push(`UPPER(predicate_key) IN (${ph})`);
      args.push(...upper);
    }
    if (params.verificationStatuses && params.verificationStatuses.length > 0) {
      const ph = params.verificationStatuses.map(() => '?').join(', ');
      conditions.push(`verification_status IN (${ph})`);
      args.push(...params.verificationStatuses);
    } else if (!params.includeDeprecated) {
      conditions.push(`verification_status != 'deprecated'`);
    }

    args.push(cap, offset);
    const rows = await this.queryAll(
      `SELECT * FROM gid_relationship_assertions
       WHERE ${conditions.join(' AND ')}
       ORDER BY last_observed_at DESC
       LIMIT ? OFFSET ?`,
      args
    );
    return rows.map(mapAssertion);
  }

  // ---- Evidence & Observations ----

  async insertEvidence(e: RelationshipEvidenceRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_evidence (
        evidence_id, tenant_scope, assertion_id, mention_id, source_id, source_group_key,
        source_document_id, raw_artifact_id, raw_artifact_version_id, evidence_record_id,
        temporal_snapshot_id, exact_quote, char_start, char_end, evidence_kind, polarity,
        source_reliability_tier, extraction_method, algorithm_version, source_rights_json,
        content_fingerprint_sha256, observed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        e.evidenceId, e.tenantScope, e.assertionId, e.mentionId, e.sourceId, e.sourceGroupKey,
        e.sourceDocumentId, e.rawArtifactId, e.rawArtifactVersionId, e.evidenceRecordId,
        e.temporalSnapshotId, e.exactQuote, e.charStart, e.charEnd, e.evidenceKind, e.polarity,
        e.sourceReliabilityTier, e.extractionMethod, e.algorithmVersion,
        JSON.stringify(e.sourceRights ?? {}), e.contentFingerprintSha256, e.observedAt, e.createdAt,
      ]
    );
  }

  async listEvidenceForAssertions(
    tenantScope: string,
    assertionIds: string[],
    includeGlobal = false
  ): Promise<Map<string, RelationshipEvidenceRecord[]>> {
    const out = new Map<string, RelationshipEvidenceRecord[]>();
    if (assertionIds.length === 0) return out;
    const unique = Array.from(new Set(assertionIds));
    const ph = unique.map(() => '?').join(', ');
    const sql = includeGlobal
      ? `SELECT * FROM gid_relationship_evidence WHERE assertion_id IN (${ph}) AND (tenant_scope = ? OR tenant_scope = 'global') ORDER BY observed_at DESC`
      : `SELECT * FROM gid_relationship_evidence WHERE assertion_id IN (${ph}) AND tenant_scope = ? ORDER BY observed_at DESC`;
    const rows = await this.queryAll(sql, [...unique, tenantScope]);
    for (const r of rows) {
      const ev = mapEvidence(r);
      const list = out.get(ev.assertionId) ?? [];
      list.push(ev);
      out.set(ev.assertionId, list);
    }
    return out;
  }

  async insertObservation(o: RelationshipObservationRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_observations (
        observation_id, tenant_scope, assertion_id, evidence_id, source_id, source_group_key,
        content_fingerprint_sha256, polarity, is_independent, dedup_reason,
        valid_from, valid_until, observed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        o.observationId, o.tenantScope, o.assertionId, o.evidenceId, o.sourceId, o.sourceGroupKey,
        o.contentFingerprintSha256, o.polarity, o.isIndependent ? 1 : 0, o.dedupReason,
        o.validFrom, o.validUntil, o.observedAt, o.createdAt,
      ]
    );
  }

  async listObservations(tenantScope: string, assertionId: string): Promise<RelationshipObservationRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_relationship_observations WHERE tenant_scope = ? AND assertion_id = ? ORDER BY observed_at DESC`,
      [tenantScope, assertionId]
    );
    return rows.map(mapObservation);
  }

  // ---- Properties ----

  async upsertProperty(p: RelationshipPropertyRecord): Promise<void> {
    const existing = await this.queryOne(
      `SELECT property_row_id FROM gid_relationship_properties WHERE assertion_id = ? AND property_key = ?`,
      [p.assertionId, p.propertyKey]
    );
    if (existing) {
      await this.execute(
        `UPDATE gid_relationship_properties SET data_type = ?, value_json = ?, source_evidence_id = ?, updated_at = ?
         WHERE assertion_id = ? AND property_key = ?`,
        [p.dataType, JSON.stringify(p.value), p.sourceEvidenceId, p.updatedAt, p.assertionId, p.propertyKey]
      );
      return;
    }
    await this.execute(
      `INSERT INTO gid_relationship_properties (property_row_id, tenant_scope, assertion_id, property_key, data_type, value_json, source_evidence_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.propertyRowId, p.tenantScope, p.assertionId, p.propertyKey, p.dataType, JSON.stringify(p.value), p.sourceEvidenceId, p.updatedAt]
    );
  }

  async listProperties(assertionId: string): Promise<RelationshipPropertyRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_relationship_properties WHERE assertion_id = ? ORDER BY property_key ASC`,
      [assertionId]
    );
    return rows.map(mapProperty);
  }

  // ---- History ----

  async recordHistory(h: RelationshipHistoryRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_history (
        history_id, tenant_scope, assertion_id, candidate_id, event_type, actor_type,
        actor_id, reason, previous_status, new_status, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        h.historyId, h.tenantScope, h.assertionId, h.candidateId, h.eventType, h.actorType,
        h.actorId, h.reason, h.previousStatus, h.newStatus, JSON.stringify(h.metadata ?? {}), h.createdAt,
      ]
    );
  }

  async listHistory(tenantScope: string, assertionId: string, limit = 100): Promise<RelationshipHistoryRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_relationship_history WHERE tenant_scope = ? AND assertion_id = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantScope, assertionId, Math.min(200, Math.max(1, limit))]
    );
    return rows.map(mapHistory);
  }

  // ---- Review Queue ----

  async insertReview(r: RelationshipReviewRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_relationship_review_queue (
        review_id, tenant_scope, review_kind, status, candidate_id, assertion_id,
        reason, evidence_json, requested_by_user_id, decided_by_user_id,
        decision_notes, decided_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.reviewId, r.tenantScope, r.reviewKind, r.status, r.candidateId, r.assertionId,
        r.reason, JSON.stringify(r.evidence ?? {}), r.requestedByUserId, r.decidedByUserId,
        r.decisionNotes, r.decidedAt, r.createdAt, r.updatedAt,
      ]
    );
  }

  async getReviewById(reviewId: string): Promise<RelationshipReviewRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_relationship_review_queue WHERE review_id = ?`, [reviewId]);
    return row ? mapReview(row) : null;
  }

  async listReviews(tenantScope: string, status?: RelationshipReviewStatus, limit = 50): Promise<RelationshipReviewRecord[]> {
    const cap = Math.min(200, Math.max(1, limit));
    if (status) {
      const rows = await this.queryAll(
        `SELECT * FROM gid_relationship_review_queue WHERE tenant_scope = ? AND status = ? ORDER BY created_at DESC LIMIT ?`,
        [tenantScope, status, cap]
      );
      return rows.map(mapReview);
    }
    const rows = await this.queryAll(
      `SELECT * FROM gid_relationship_review_queue WHERE tenant_scope = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantScope, cap]
    );
    return rows.map(mapReview);
  }

  async decideReview(
    reviewId: string,
    status: Exclude<RelationshipReviewStatus, 'pending'>,
    decidedByUserId: string,
    decisionNotes: string,
    now: string
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_relationship_review_queue
       SET status = ?, decided_by_user_id = ?, decision_notes = ?, decided_at = ?, updated_at = ?
       WHERE review_id = ?`,
      [status, decidedByUserId, decisionNotes, now, now, reviewId]
    );
  }
}
