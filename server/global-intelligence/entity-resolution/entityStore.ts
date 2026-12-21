/**
 * OriginZero GIE-03 — Dual-Driver Entity Store (SQLite & PostgreSQL).
 *
 * Strictly additive: creates and accesses ONLY `gid_entit*` tables.
 * Never modifies or queries `mi_kg_entities`, `mi_kg_edges`, or `mi_chunk_embeddings`.
 * All queries are parameterized and scoped by `tenant_scope`.
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {GieError} from '../types.ts';
import type {
  AliasKind,
  BlockKind,
  EntityAliasRecord,
  EntityContextProfile,
  EntityIdentifierRecord,
  EntityMentionRecord,
  EntityProfile,
  EntityRecord,
  EntityRelationHint,
  EntityReviewRecord,
  EntityStatus,
  ExtractedIdentifier,
  IdentityHistoryRecord,
  MatchSignalBreakdown,
  MentionStatus,
  MergeEventRecord,
  MergeSnapshot,
  ResolutionCandidateScore,
  ResolutionDecision,
  ResolutionResult,
  ReviewKind,
  ReviewStatus,
} from './types.ts';

export const SQLITE_GIE_ENTITIES_UP_SQL = `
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
CREATE INDEX IF NOT EXISTS idx_gid_entities_scope_type ON gid_entities(tenant_scope, entity_type_uri, status);
CREATE INDEX IF NOT EXISTS idx_gid_entities_scope_norm ON gid_entities(tenant_scope, normalized_name, status);
CREATE INDEX IF NOT EXISTS idx_gid_entities_merged_into ON gid_entities(merged_into_entity_id);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_entity_aliases_unique ON gid_entity_aliases(entity_id, normalized_alias, alias_kind, language);
CREATE INDEX IF NOT EXISTS idx_gid_entity_aliases_lookup ON gid_entity_aliases(tenant_scope, normalized_alias);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_entity_identifiers_scope_ns_val ON gid_entity_identifiers(tenant_scope, namespace, normalized_value, entity_id);
CREATE INDEX IF NOT EXISTS idx_gid_entity_identifiers_lookup ON gid_entity_identifiers(tenant_scope, namespace, normalized_value);
CREATE INDEX IF NOT EXISTS idx_gid_entity_identifiers_entity ON gid_entity_identifiers(entity_id);

CREATE TABLE IF NOT EXISTS gid_entity_blocks (
  block_row_id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES gid_entities(entity_id) ON DELETE CASCADE,
  tenant_scope TEXT NOT NULL,
  block_kind TEXT NOT NULL CHECK (block_kind IN ('prefix', 'token', 'acronym', 'trigram', 'translit')),
  block_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_entity_blocks_unique ON gid_entity_blocks(entity_id, block_kind, block_key);
CREATE INDEX IF NOT EXISTS idx_gid_entity_blocks_lookup ON gid_entity_blocks(tenant_scope, block_kind, block_key);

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
CREATE INDEX IF NOT EXISTS idx_gid_entity_mentions_doc ON gid_entity_mentions(tenant_scope, source_document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gid_entity_mentions_norm ON gid_entity_mentions(tenant_scope, normalized_mention);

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
  latency_ms REAL NOT NULL DEFAULT 0,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gid_entity_resolutions_scope ON gid_entity_resolutions(tenant_scope, decision, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gid_entity_resolutions_entity ON gid_entity_resolutions(tenant_scope, selected_entity_id);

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
CREATE INDEX IF NOT EXISTS idx_gid_entity_merges_scope ON gid_entity_merge_events(tenant_scope, surviving_entity_id, status);
CREATE INDEX IF NOT EXISTS idx_gid_entity_merges_absorbed ON gid_entity_merge_events(tenant_scope, absorbed_entity_id);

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
CREATE INDEX IF NOT EXISTS idx_gid_entity_history_entity ON gid_entity_identity_history(tenant_scope, entity_id, created_at DESC);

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
CREATE INDEX IF NOT EXISTS idx_gid_entity_reviews_status ON gid_entity_review_queue(tenant_scope, status, created_at DESC);
`;

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

const initializedSqliteDbs = new WeakSet<DatabaseSync>();

function ensureSqliteEntitySchema(db: DatabaseSync): void {
  if (initializedSqliteDbs.has(db)) return;
  db.exec(SQLITE_GIE_ENTITIES_UP_SQL);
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

function mapEntityRow(r: Record<string, unknown>): EntityRecord {
  return {
    entityId: String(r.entity_id),
    tenantScope: String(r.tenant_scope),
    entityTypeUri: String(r.entity_type_uri),
    canonicalName: String(r.canonical_name),
    normalizedName: String(r.normalized_name),
    language: String(r.language ?? 'und'),
    script: String(r.script ?? 'Latn'),
    description: String(r.description ?? ''),
    ontologyId: String(r.ontology_id),
    ontologyVersionId: String(r.ontology_version_id),
    status: String(r.status) as EntityStatus,
    mergedIntoEntityId: r.merged_into_entity_id ? String(r.merged_into_entity_id) : null,
    contextProfile: safeJson<EntityContextProfile>(r.context_profile_json, {}),
    attributes: safeJson<Record<string, unknown>>(r.attributes_json, {}),
    knownRelations: safeJson<EntityRelationHint[]>(r.known_relations_json, []),
    embeddingVector: r.embedding_json ? safeJson<number[] | null>(r.embedding_json, null) : null,
    embeddingModel: r.embedding_model ? String(r.embedding_model) : null,
    embeddingVersion: r.embedding_version ? String(r.embedding_version) : null,
    embeddingDim: r.embedding_dim !== null && r.embedding_dim !== undefined ? Number(r.embedding_dim) : null,
    firstObservedAt: String(r.first_observed_at),
    lastObservedAt: String(r.last_observed_at),
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapAliasRow(r: Record<string, unknown>): EntityAliasRecord {
  return {
    aliasId: String(r.alias_id),
    entityId: String(r.entity_id),
    tenantScope: String(r.tenant_scope),
    aliasText: String(r.alias_text),
    normalizedAlias: String(r.normalized_alias),
    aliasKind: String(r.alias_kind) as AliasKind,
    language: String(r.language ?? 'und'),
    script: String(r.script ?? 'Latn'),
    isPrimary: Number(r.is_primary) === 1 || r.is_primary === true,
    sourceRef: r.source_ref ? String(r.source_ref) : null,
    confidence: Number(r.confidence ?? 1),
    createdAt: String(r.created_at),
  };
}

function mapIdentifierRow(r: Record<string, unknown>): EntityIdentifierRecord {
  return {
    identifierId: String(r.identifier_id),
    entityId: String(r.entity_id),
    tenantScope: String(r.tenant_scope),
    namespace: String(r.namespace),
    rawValue: String(r.raw_value),
    normalizedValue: String(r.normalized_value),
    isVerified: Number(r.is_verified) === 1 || r.is_verified === true,
    sourceRef: r.source_ref ? String(r.source_ref) : null,
    confidence: Number(r.confidence ?? 1),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapMentionRow(r: Record<string, unknown>): EntityMentionRecord {
  return {
    mentionId: String(r.mention_id),
    tenantScope: String(r.tenant_scope),
    mentionText: String(r.mention_text),
    normalizedMention: String(r.normalized_mention),
    proposedTypeUri: String(r.proposed_type_uri),
    sourceDocumentId: String(r.source_document_id),
    blockId: r.block_id ? String(r.block_id) : null,
    charStart: r.char_start !== null && r.char_start !== undefined ? Number(r.char_start) : null,
    charEnd: r.char_end !== null && r.char_end !== undefined ? Number(r.char_end) : null,
    contextWindow: String(r.context_window ?? ''),
    language: String(r.language ?? 'und'),
    script: String(r.script ?? 'Latn'),
    extractionMethod: String(r.extraction_method),
    algorithmVersion: String(r.algorithm_version),
    confidence: Number(r.confidence),
    ontologyId: String(r.ontology_id),
    ontologyVersionId: String(r.ontology_version_id),
    extractedIdentifiers: safeJson<ExtractedIdentifier[]>(r.extracted_identifiers_json, []),
    resolutionId: r.resolution_id ? String(r.resolution_id) : null,
    resolvedEntityId: r.resolved_entity_id ? String(r.resolved_entity_id) : null,
    status: String(r.status) as MentionStatus,
    recognizedAt: String(r.recognized_at),
    createdAt: String(r.created_at),
  };
}

function mapResolutionRow(r: Record<string, unknown>): ResolutionResult {
  const candidates = safeJson<ResolutionCandidateScore[]>(r.candidates_json, []);
  const selectedId = r.selected_entity_id ? String(r.selected_entity_id) : null;
  const selectedCand = selectedId ? candidates.find((c) => c.entityId === selectedId) : null;
  return {
    resolutionId: String(r.resolution_id),
    tenantScope: String(r.tenant_scope),
    mentionId: r.mention_id ? String(r.mention_id) : null,
    inputName: String(r.input_name),
    normalizedInput: String(r.normalized_input),
    proposedTypeUri: r.proposed_type_uri ? String(r.proposed_type_uri) : null,
    decision: String(r.decision) as ResolutionDecision,
    selectedEntityId: selectedId,
    selectedEntityName: selectedCand?.canonicalName ?? null,
    score: Number(r.score),
    logOdds: Number(r.log_odds),
    thresholdProfile: String(r.threshold_profile),
    ontologyId: String(r.ontology_id),
    ontologyVersionId: String(r.ontology_version_id),
    signals: r.signals_json ? safeJson<MatchSignalBreakdown | null>(r.signals_json, null) : null,
    candidates,
    explanation: safeJson<string[]>(r.explanation_json, []),
    latencyMs: Number(r.latency_ms ?? 0),
    candidateRetrievalMs: 0,
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
  };
}

function mapMergeRow(r: Record<string, unknown>): MergeEventRecord {
  return {
    mergeId: String(r.merge_id),
    tenantScope: String(r.tenant_scope),
    operationKind: String(r.operation_kind) as 'merge' | 'split',
    survivingEntityId: String(r.surviving_entity_id),
    absorbedEntityId: String(r.absorbed_entity_id),
    status: String(r.status) as 'active' | 'reversed',
    reason: String(r.reason),
    actorType: String(r.actor_type),
    actorId: String(r.actor_id),
    snapshot: safeJson<MergeSnapshot>(r.snapshot_json, {} as MergeSnapshot),
    reversedAt: r.reversed_at ? String(r.reversed_at) : null,
    reversedByActorId: r.reversed_by_actor_id ? String(r.reversed_by_actor_id) : null,
    reversalReason: r.reversal_reason ? String(r.reversal_reason) : null,
    createdAt: String(r.created_at),
  };
}

function mapHistoryRow(r: Record<string, unknown>): IdentityHistoryRecord {
  return {
    historyId: String(r.history_id),
    tenantScope: String(r.tenant_scope),
    entityId: String(r.entity_id),
    eventType: String(r.event_type),
    actorType: String(r.actor_type),
    actorId: String(r.actor_id),
    reason: String(r.reason ?? ''),
    previousState: r.previous_state_json ? safeJson<Record<string, unknown> | null>(r.previous_state_json, null) : null,
    newState: r.new_state_json ? safeJson<Record<string, unknown> | null>(r.new_state_json, null) : null,
    relatedEntityId: r.related_entity_id ? String(r.related_entity_id) : null,
    mergeId: r.merge_id ? String(r.merge_id) : null,
    createdAt: String(r.created_at),
  };
}

function mapReviewRow(r: Record<string, unknown>): EntityReviewRecord {
  return {
    reviewId: String(r.review_id),
    tenantScope: String(r.tenant_scope),
    reviewKind: String(r.review_kind) as ReviewKind,
    status: String(r.status) as ReviewStatus,
    resolutionId: r.resolution_id ? String(r.resolution_id) : null,
    mentionId: r.mention_id ? String(r.mention_id) : null,
    primaryEntityId: r.primary_entity_id ? String(r.primary_entity_id) : null,
    candidateEntityId: r.candidate_entity_id ? String(r.candidate_entity_id) : null,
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

export class EntityStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      ensureSqliteEntitySchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
    const raw = (pDb as any).rawDb ?? (pDb as any).db;
    if (!raw) {
      throw new GieError('Database handle unavailable for Global Intelligence Engine.', 503, 'DB_UNAVAILABLE');
    }
    ensureSqliteEntitySchema(raw);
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

  // ---- Entities ----

  async insertEntity(e: EntityRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entities (
        entity_id, tenant_scope, entity_type_uri, canonical_name, normalized_name,
        language, script, description, ontology_id, ontology_version_id, status,
        merged_into_entity_id, context_profile_json, attributes_json, known_relations_json,
        embedding_json, embedding_model, embedding_version, embedding_dim,
        first_observed_at, last_observed_at, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        e.entityId,
        e.tenantScope,
        e.entityTypeUri,
        e.canonicalName,
        e.normalizedName,
        e.language,
        e.script,
        e.description,
        e.ontologyId,
        e.ontologyVersionId,
        e.status,
        e.mergedIntoEntityId,
        JSON.stringify(e.contextProfile ?? {}),
        JSON.stringify(e.attributes ?? {}),
        JSON.stringify(e.knownRelations ?? []),
        e.embeddingVector ? JSON.stringify(e.embeddingVector) : null,
        e.embeddingModel,
        e.embeddingVersion,
        e.embeddingDim,
        e.firstObservedAt,
        e.lastObservedAt,
        e.createdByUserId,
        e.createdAt,
        e.updatedAt,
      ]
    );
  }

  async getEntityById(entityId: string): Promise<EntityRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_entities WHERE entity_id = ?`, [entityId]);
    return row ? mapEntityRow(row) : null;
  }

  async getEntitiesByIds(entityIds: string[], tenantScope: string, includeGlobal = false): Promise<EntityRecord[]> {
    if (entityIds.length === 0) return [];
    const unique = Array.from(new Set(entityIds));
    const placeholders = unique.map(() => '?').join(', ');
    const sql = includeGlobal
      ? `SELECT * FROM gid_entities WHERE entity_id IN (${placeholders}) AND (tenant_scope = ? OR tenant_scope = 'global')`
      : `SELECT * FROM gid_entities WHERE entity_id IN (${placeholders}) AND tenant_scope = ?`;
    const rows = await this.queryAll(sql, [...unique, tenantScope]);
    return rows.map(mapEntityRow);
  }

  async getEntityProfilesByIds(
    entityIds: string[],
    tenantScope: string,
    includeGlobal = false
  ): Promise<EntityProfile[]> {
    const entities = await this.getEntitiesByIds(entityIds, tenantScope, includeGlobal);
    if (entities.length === 0) return [];
    const foundIds = entities.map((e) => e.entityId);
    const placeholders = foundIds.map(() => '?').join(', ');
    const [aliasRows, idRows] = await Promise.all([
      this.queryAll(`SELECT * FROM gid_entity_aliases WHERE entity_id IN (${placeholders})`, foundIds),
      this.queryAll(`SELECT * FROM gid_entity_identifiers WHERE entity_id IN (${placeholders})`, foundIds),
    ]);

    const aliasesByEntity = new Map<string, EntityAliasRecord[]>();
    for (const r of aliasRows) {
      const a = mapAliasRow(r);
      const list = aliasesByEntity.get(a.entityId) ?? [];
      list.push(a);
      aliasesByEntity.set(a.entityId, list);
    }

    const idsByEntity = new Map<string, EntityIdentifierRecord[]>();
    for (const r of idRows) {
      const id = mapIdentifierRow(r);
      const list = idsByEntity.get(id.entityId) ?? [];
      list.push(id);
      idsByEntity.set(id.entityId, list);
    }

    return entities.map((e) => ({
      ...e,
      aliases: aliasesByEntity.get(e.entityId) ?? [],
      identifiers: idsByEntity.get(e.entityId) ?? [],
    }));
  }

  async listEntities(
    tenantScope: string,
    opts: {includeGlobal?: boolean; entityTypeUri?: string; status?: EntityStatus; limit?: number} = {}
  ): Promise<EntityRecord[]> {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const where: string[] = [];
    const params: unknown[] = [];

    if (opts.includeGlobal) {
      where.push(`(tenant_scope = ? OR tenant_scope = 'global')`);
      params.push(tenantScope);
    } else {
      where.push(`tenant_scope = ?`);
      params.push(tenantScope);
    }
    if (opts.entityTypeUri) {
      where.push(`entity_type_uri = ?`);
      params.push(opts.entityTypeUri);
    }
    if (opts.status) {
      where.push(`status = ?`);
      params.push(opts.status);
    }
    params.push(limit);

    const rows = await this.queryAll(
      `SELECT * FROM gid_entities WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`,
      params
    );
    return rows.map(mapEntityRow);
  }

  async updateEntityStatus(
    entityId: string,
    status: EntityStatus,
    mergedIntoEntityId: string | null,
    updatedAt: string
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_entities SET status = ?, merged_into_entity_id = ?, updated_at = ? WHERE entity_id = ?`,
      [status, mergedIntoEntityId, updatedAt, entityId]
    );
  }

  async updateEntityMergeFields(
    entityId: string,
    contextProfile: EntityContextProfile,
    knownRelations: EntityRelationHint[],
    updatedAt: string
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_entities SET context_profile_json = ?, known_relations_json = ?, last_observed_at = ?, updated_at = ? WHERE entity_id = ?`,
      [JSON.stringify(contextProfile), JSON.stringify(knownRelations), updatedAt, updatedAt, entityId]
    );
  }

  // ---- Aliases ----

  async insertAlias(a: EntityAliasRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_aliases (
        alias_id, entity_id, tenant_scope, alias_text, normalized_alias, alias_kind,
        language, script, is_primary, source_ref, confidence, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.aliasId,
        a.entityId,
        a.tenantScope,
        a.aliasText,
        a.normalizedAlias,
        a.aliasKind,
        a.language,
        a.script,
        a.isPrimary ? 1 : 0,
        a.sourceRef,
        a.confidence,
        a.createdAt,
      ]
    );
  }

  async listAliases(entityId: string): Promise<EntityAliasRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_entity_aliases WHERE entity_id = ? ORDER BY is_primary DESC, created_at ASC`,
      [entityId]
    );
    return rows.map(mapAliasRow);
  }

  async deleteAliasesByIds(aliasIds: string[]): Promise<void> {
    if (aliasIds.length === 0) return;
    const placeholders = aliasIds.map(() => '?').join(', ');
    await this.execute(`DELETE FROM gid_entity_aliases WHERE alias_id IN (${placeholders})`, aliasIds);
  }

  // ---- External Identifiers ----

  async insertIdentifier(id: EntityIdentifierRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_identifiers (
        identifier_id, entity_id, tenant_scope, namespace, raw_value, normalized_value,
        is_verified, source_ref, confidence, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id.identifierId,
        id.entityId,
        id.tenantScope,
        id.namespace,
        id.rawValue,
        id.normalizedValue,
        id.isVerified ? 1 : 0,
        id.sourceRef,
        id.confidence,
        id.createdAt,
        id.updatedAt,
      ]
    );
  }

  async listIdentifiers(entityId: string): Promise<EntityIdentifierRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_entity_identifiers WHERE entity_id = ? ORDER BY is_verified DESC, namespace ASC`,
      [entityId]
    );
    return rows.map(mapIdentifierRow);
  }

  async deleteIdentifiersByIds(identifierIds: string[]): Promise<void> {
    if (identifierIds.length === 0) return;
    const placeholders = identifierIds.map(() => '?').join(', ');
    await this.execute(`DELETE FROM gid_entity_identifiers WHERE identifier_id IN (${placeholders})`, identifierIds);
  }

  // ---- Blocking Keys ----

  async upsertBlockingKeys(
    entityId: string,
    tenantScope: string,
    entries: Array<{blockKind: BlockKind; blockKey: string}>,
    createdAt: string
  ): Promise<void> {
    for (const entry of entries) {
      const digest = crypto
        .createHash('sha256')
        .update(`${entityId}:${entry.blockKind}:${entry.blockKey}`)
        .digest('hex')
        .slice(0, 24);
      const id = `gblk_${digest}`;
      const existing = await this.queryOne(
        `SELECT block_row_id FROM gid_entity_blocks WHERE entity_id = ? AND block_kind = ? AND block_key = ?`,
        [entityId, entry.blockKind, entry.blockKey]
      );
      if (existing) continue;
      await this.execute(
        `INSERT INTO gid_entity_blocks (block_row_id, entity_id, tenant_scope, block_kind, block_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, entityId, tenantScope, entry.blockKind, entry.blockKey, createdAt]
      );
    }
  }

  /**
   * Bounded candidate retrieval across:
   * 1. Exact namespace-qualified identifiers
   * 2. Exact normalized canonical name
   * 3. Exact normalized alias
   * 4. Indexed blocking keys (prefix / token / acronym / translit / trigram)
   *
   * Strictly scoped to `tenantScope` (plus `global` only when explicitly requested).
   * Never performs an unbounded full-table scan.
   */
  async findCandidateEntityIds(params: {
    tenantScope: string;
    includeGlobal: boolean;
    normalizedName: string;
    identifiers: Array<{namespace: string; normalizedValue: string}>;
    blockingKeys: Array<{blockKind: BlockKind; blockKey: string}>;
    maxCandidates: number;
  }): Promise<Map<string, string[]>> {
    const scopeClause = params.includeGlobal
      ? `(tenant_scope = ? OR tenant_scope = 'global')`
      : `tenant_scope = ?`;
    const scopeArgs: unknown[] = [params.tenantScope];
    const sourcesByEntity = new Map<string, Set<string>>();

    const addHit = (entityId: string, source: string) => {
      let set = sourcesByEntity.get(entityId);
      if (!set) {
        if (sourcesByEntity.size >= params.maxCandidates) return;
        set = new Set();
        sourcesByEntity.set(entityId, set);
      }
      set.add(source);
    };

    // 1. Exact namespace-qualified identifiers
    for (const id of params.identifiers.slice(0, 10)) {
      const rows = await this.queryAll(
        `SELECT DISTINCT entity_id FROM gid_entity_identifiers
         WHERE ${scopeClause} AND namespace = ? AND normalized_value = ? LIMIT ?`,
        [...scopeArgs, id.namespace, id.normalizedValue, params.maxCandidates]
      );
      for (const r of rows) addHit(String(r.entity_id), `id:${id.namespace}`);
    }

    // 2. Exact canonical normalized name
    if (params.normalizedName) {
      const rows = await this.queryAll(
        `SELECT entity_id FROM gid_entities
         WHERE ${scopeClause} AND normalized_name = ? AND status = 'active' LIMIT ?`,
        [...scopeArgs, params.normalizedName, params.maxCandidates]
      );
      for (const r of rows) addHit(String(r.entity_id), 'exact_name');
    }

    // 3. Exact alias match
    if (params.normalizedName) {
      const rows = await this.queryAll(
        `SELECT DISTINCT entity_id FROM gid_entity_aliases
         WHERE ${scopeClause} AND normalized_alias = ? LIMIT ?`,
        [...scopeArgs, params.normalizedName, params.maxCandidates]
      );
      for (const r of rows) addHit(String(r.entity_id), 'exact_alias');
    }

    // 4. Blocking keys ordered by hit count (BLINK Stage-1 candidate generation)
    if (params.blockingKeys.length > 0 && sourcesByEntity.size < params.maxCandidates) {
      const orClauses = params.blockingKeys.map(() => `(block_kind = ? AND block_key = ?)`).join(' OR ');
      const blockArgs: unknown[] = [];
      for (const bk of params.blockingKeys) {
        blockArgs.push(bk.blockKind, bk.blockKey);
      }
      const rows = await this.queryAll(
        `SELECT entity_id, COUNT(*) AS hit_count
         FROM gid_entity_blocks
         WHERE ${scopeClause} AND (${orClauses})
         GROUP BY entity_id
         ORDER BY hit_count DESC
         LIMIT ?`,
        [...scopeArgs, ...blockArgs, params.maxCandidates]
      );
      for (const r of rows) addHit(String(r.entity_id), `block:${Number(r.hit_count)}`);
    }

    const result = new Map<string, string[]>();
    for (const [eid, set] of sourcesByEntity) {
      result.set(eid, Array.from(set));
    }
    return result;
  }

  // ---- Mentions ----

  async insertMention(m: EntityMentionRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_mentions (
        mention_id, tenant_scope, mention_text, normalized_mention, proposed_type_uri,
        source_document_id, block_id, char_start, char_end, context_window,
        language, script, extraction_method, algorithm_version, confidence,
        ontology_id, ontology_version_id, extracted_identifiers_json,
        resolution_id, resolved_entity_id, status, recognized_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.mentionId,
        m.tenantScope,
        m.mentionText,
        m.normalizedMention,
        m.proposedTypeUri,
        m.sourceDocumentId,
        m.blockId,
        m.charStart,
        m.charEnd,
        m.contextWindow,
        m.language,
        m.script,
        m.extractionMethod,
        m.algorithmVersion,
        m.confidence,
        m.ontologyId,
        m.ontologyVersionId,
        JSON.stringify(m.extractedIdentifiers ?? []),
        m.resolutionId,
        m.resolvedEntityId,
        m.status,
        m.recognizedAt,
        m.createdAt,
      ]
    );
  }

  async getMentionById(mentionId: string): Promise<EntityMentionRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_entity_mentions WHERE mention_id = ?`, [mentionId]);
    return row ? mapMentionRow(row) : null;
  }

  async listMentionsByDocument(tenantScope: string, sourceDocumentId: string, limit = 200): Promise<EntityMentionRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_entity_mentions WHERE tenant_scope = ? AND source_document_id = ? ORDER BY char_start ASC LIMIT ?`,
      [tenantScope, sourceDocumentId, Math.min(500, Math.max(1, limit))]
    );
    return rows.map(mapMentionRow);
  }

  async linkMentionResolution(
    mentionId: string,
    resolutionId: string,
    resolvedEntityId: string | null,
    status: MentionStatus
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_entity_mentions SET resolution_id = ?, resolved_entity_id = ?, status = ? WHERE mention_id = ?`,
      [resolutionId, resolvedEntityId, status, mentionId]
    );
  }

  // ---- Resolutions ----

  async insertResolution(res: ResolutionResult): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_resolutions (
        resolution_id, tenant_scope, mention_id, input_name, normalized_input,
        proposed_type_uri, decision, selected_entity_id, score, log_odds,
        threshold_profile, ontology_id, ontology_version_id, signals_json,
        candidates_json, explanation_json, latency_ms, created_by_user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        res.resolutionId,
        res.tenantScope,
        res.mentionId,
        res.inputName,
        res.normalizedInput,
        res.proposedTypeUri,
        res.decision,
        res.selectedEntityId,
        res.score,
        res.logOdds,
        res.thresholdProfile,
        res.ontologyId,
        res.ontologyVersionId,
        JSON.stringify(res.signals ?? null),
        JSON.stringify(res.candidates ?? []),
        JSON.stringify(res.explanation ?? []),
        res.latencyMs,
        res.createdByUserId,
        res.createdAt,
      ]
    );
  }

  async getResolutionById(resolutionId: string): Promise<ResolutionResult | null> {
    const row = await this.queryOne(`SELECT * FROM gid_entity_resolutions WHERE resolution_id = ?`, [resolutionId]);
    return row ? mapResolutionRow(row) : null;
  }

  // ---- Merge / Split Events ----

  async insertMergeEvent(m: MergeEventRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_merge_events (
        merge_id, tenant_scope, operation_kind, surviving_entity_id, absorbed_entity_id,
        status, reason, actor_type, actor_id, snapshot_json, reversed_at,
        reversed_by_actor_id, reversal_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.mergeId,
        m.tenantScope,
        m.operationKind,
        m.survivingEntityId,
        m.absorbedEntityId,
        m.status,
        m.reason,
        m.actorType,
        m.actorId,
        JSON.stringify(m.snapshot),
        m.reversedAt,
        m.reversedByActorId,
        m.reversalReason,
        m.createdAt,
      ]
    );
  }

  async getMergeEventById(mergeId: string): Promise<MergeEventRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_entity_merge_events WHERE merge_id = ?`, [mergeId]);
    return row ? mapMergeRow(row) : null;
  }

  async listActiveMergesForEntity(tenantScope: string, entityId: string): Promise<MergeEventRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_entity_merge_events
       WHERE tenant_scope = ? AND (surviving_entity_id = ? OR absorbed_entity_id = ?) AND status = 'active'
       ORDER BY created_at DESC`,
      [tenantScope, entityId, entityId]
    );
    return rows.map(mapMergeRow);
  }

  async markMergeReversed(
    mergeId: string,
    reversedAt: string,
    reversedByActorId: string,
    reversalReason: string
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_entity_merge_events
       SET status = 'reversed', reversed_at = ?, reversed_by_actor_id = ?, reversal_reason = ?
       WHERE merge_id = ?`,
      [reversedAt, reversedByActorId, reversalReason, mergeId]
    );
  }

  // ---- Identity History ----

  async recordIdentityHistory(h: IdentityHistoryRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_identity_history (
        history_id, tenant_scope, entity_id, event_type, actor_type, actor_id,
        reason, previous_state_json, new_state_json, related_entity_id, merge_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        h.historyId,
        h.tenantScope,
        h.entityId,
        h.eventType,
        h.actorType,
        h.actorId,
        h.reason,
        h.previousState ? JSON.stringify(h.previousState) : null,
        h.newState ? JSON.stringify(h.newState) : null,
        h.relatedEntityId,
        h.mergeId,
        h.createdAt,
      ]
    );
  }

  async listIdentityHistory(tenantScope: string, entityId: string, limit = 100): Promise<IdentityHistoryRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_entity_identity_history
       WHERE tenant_scope = ? AND entity_id = ?
       ORDER BY created_at DESC LIMIT ?`,
      [tenantScope, entityId, Math.min(200, Math.max(1, limit))]
    );
    return rows.map(mapHistoryRow);
  }

  // ---- Review Queue ----

  async insertReview(r: EntityReviewRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_entity_review_queue (
        review_id, tenant_scope, review_kind, status, resolution_id, mention_id,
        primary_entity_id, candidate_entity_id, reason, evidence_json,
        requested_by_user_id, decided_by_user_id, decision_notes, decided_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.reviewId,
        r.tenantScope,
        r.reviewKind,
        r.status,
        r.resolutionId,
        r.mentionId,
        r.primaryEntityId,
        r.candidateEntityId,
        r.reason,
        JSON.stringify(r.evidence ?? {}),
        r.requestedByUserId,
        r.decidedByUserId,
        r.decisionNotes,
        r.decidedAt,
        r.createdAt,
        r.updatedAt,
      ]
    );
  }

  async getReviewById(reviewId: string): Promise<EntityReviewRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_entity_review_queue WHERE review_id = ?`, [reviewId]);
    return row ? mapReviewRow(row) : null;
  }

  async listReviews(tenantScope: string, status?: ReviewStatus, limit = 50): Promise<EntityReviewRecord[]> {
    const cap = Math.min(200, Math.max(1, limit));
    if (status) {
      const rows = await this.queryAll(
        `SELECT * FROM gid_entity_review_queue WHERE tenant_scope = ? AND status = ? ORDER BY created_at DESC LIMIT ?`,
        [tenantScope, status, cap]
      );
      return rows.map(mapReviewRow);
    }
    const rows = await this.queryAll(
      `SELECT * FROM gid_entity_review_queue WHERE tenant_scope = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantScope, cap]
    );
    return rows.map(mapReviewRow);
  }

  async decideReview(
    reviewId: string,
    status: Exclude<ReviewStatus, 'pending'>,
    decidedByUserId: string,
    decisionNotes: string,
    now: string
  ): Promise<void> {
    await this.execute(
      `UPDATE gid_entity_review_queue
       SET status = ?, decided_by_user_id = ?, decision_notes = ?, decided_at = ?, updated_at = ?
       WHERE review_id = ?`,
      [status, decidedByUserId, decisionNotes, now, now, reviewId]
    );
  }
}
