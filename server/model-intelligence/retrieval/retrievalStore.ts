/**
 * OriginZero Model Intelligence — Phase 3 Dual-Driver Store (SQLite FTS5 & PostgreSQL).
 *
 * Manages:
 *  - mi_chunks + SQLite FTS5 mi_chunks_fts (BM25 ranking)
 *  - mi_chunk_embeddings (versioned vectors + content-hash deduplication + cost tracking)
 *  - mi_kg_entities + mi_kg_edges (provenance-backed knowledge graph)
 *  - mi_evidence_records (full provenance chain storage)
 *  - mi_indexing_jobs (incremental indexing job state & metrics)
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {DocumentBlock, ExtractionRecord} from '../extraction/types.ts';
import type {VaultArtifact, VaultArtifactVersion} from '../vault/types.ts';
import {applySqliteVaultSchema} from '../vault/vaultStore.ts';
import {applySqliteExtractionSchema} from '../extraction/extractionStore.ts';
import type {
  ChunkEmbeddingRecord,
  ChunkType,
  EmbeddingStatus,
  EvidenceRecord,
  GraphReviewStatus,
  IndexingJobRecord,
  IndexingJobStatus,
  IntelligenceChunk,
  KnowledgeEdge,
  KnowledgeEntity,
  ProvenanceClassification,
  RetrievalSearchFilters,
} from '../types/retrievalTypes.ts';
import type {RetrievalRunRecord} from './types.ts';

export const SQLITE_RETRIEVAL_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_chunks (
  chunk_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  document_version INTEGER NOT NULL DEFAULT 1,
  parent_chunk_id TEXT,
  chunk_type TEXT NOT NULL,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  section_heading TEXT,
  heading_path_json TEXT NOT NULL DEFAULT '[]',
  content_text TEXT NOT NULL DEFAULT '',
  content_json TEXT NOT NULL DEFAULT '{}',
  source_block_ids_json TEXT NOT NULL DEFAULT '[]',
  page_numbers_json TEXT NOT NULL DEFAULT '[]',
  cross_references_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  source_confidence REAL NOT NULL DEFAULT 1.0,
  is_active INTEGER NOT NULL DEFAULT 1,
  artifact_created_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_chunks_tenant_active
  ON mi_chunks(tenant_id, is_active, artifact_id, document_version DESC);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_extraction
  ON mi_chunks(extraction_id, chunk_index ASC);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_hash
  ON mi_chunks(tenant_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_type
  ON mi_chunks(tenant_id, is_active, chunk_type);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_parent
  ON mi_chunks(parent_chunk_id);

CREATE VIRTUAL TABLE IF NOT EXISTS mi_chunks_fts USING fts5(
  chunk_id UNINDEXED,
  tenant_id UNINDEXED,
  section_heading,
  content_text,
  tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS mi_chunk_embeddings (
  embedding_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL REFERENCES mi_chunks(chunk_id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  model_version TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  embedding_json TEXT NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(chunk_id, model_name, model_version)
);

CREATE INDEX IF NOT EXISTS idx_mi_chunk_embeddings_lookup
  ON mi_chunk_embeddings(tenant_id, model_name, model_version, status);
CREATE INDEX IF NOT EXISTS idx_mi_chunk_embeddings_reuse
  ON mi_chunk_embeddings(tenant_id, content_hash, model_name, model_version, status);

CREATE TABLE IF NOT EXISTS mi_kg_entities (
  entity_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  confidence REAL NOT NULL DEFAULT 1.0,
  classification TEXT NOT NULL DEFAULT 'SOURCE_EXPLICIT',
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, entity_type, normalized_name)
);

CREATE INDEX IF NOT EXISTS idx_mi_kg_entities_tenant_name
  ON mi_kg_entities(tenant_id, normalized_name);

CREATE TABLE IF NOT EXISTS mi_kg_edges (
  edge_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_entity_id TEXT NOT NULL REFERENCES mi_kg_entities(entity_id) ON DELETE CASCADE,
  target_entity_id TEXT NOT NULL REFERENCES mi_kg_entities(entity_id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  chunk_id TEXT REFERENCES mi_chunks(chunk_id) ON DELETE CASCADE,
  block_id TEXT,
  source_quote TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1.0,
  classification TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  reviewed_by_user_id TEXT,
  reviewed_at TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_kg_edges_source
  ON mi_kg_edges(tenant_id, source_entity_id, relation_type);
CREATE INDEX IF NOT EXISTS idx_mi_kg_edges_target
  ON mi_kg_edges(tenant_id, target_entity_id);
CREATE INDEX IF NOT EXISTS idx_mi_kg_edges_artifact
  ON mi_kg_edges(tenant_id, artifact_id, extraction_id);

CREATE TABLE IF NOT EXISTS mi_evidence_records (
  evidence_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  query_text TEXT,
  retrieval_method TEXT NOT NULL,
  ranking_score REAL NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  chunk_id TEXT NOT NULL REFERENCES mi_chunks(chunk_id) ON DELETE CASCADE,
  document_version INTEGER NOT NULL DEFAULT 1,
  block_ids_json TEXT NOT NULL DEFAULT '[]',
  page_number INTEGER,
  section_heading TEXT,
  table_row_index INTEGER,
  table_column_name TEXT,
  source_text TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT 'SOURCE_EXPLICIT',
  evidence_metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_evidence_tenant_created
  ON mi_evidence_records(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_evidence_chunk
  ON mi_evidence_records(chunk_id);

CREATE TABLE IF NOT EXISTS mi_indexing_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT,
  extraction_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'queued',
  chunks_total INTEGER NOT NULL DEFAULT 0,
  chunks_reused INTEGER NOT NULL DEFAULT 0,
  chunks_created INTEGER NOT NULL DEFAULT 0,
  embeddings_queued INTEGER NOT NULL DEFAULT 0,
  embeddings_completed INTEGER NOT NULL DEFAULT 0,
  embeddings_reused INTEGER NOT NULL DEFAULT 0,
  embeddings_failed INTEGER NOT NULL DEFAULT 0,
  entities_extracted INTEGER NOT NULL DEFAULT 0,
  edges_extracted INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_indexing_jobs_tenant_artifact
  ON mi_indexing_jobs(tenant_id, artifact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_indexing_jobs_status
  ON mi_indexing_jobs(tenant_id, status, created_at DESC);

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
`;

export const SQLITE_RETRIEVAL_DOWN_SQL = `
DROP TABLE IF EXISTS mi_retrieval_runs;
DROP TABLE IF EXISTS mi_indexing_jobs;
DROP TABLE IF EXISTS mi_evidence_records;
DROP TABLE IF EXISTS mi_kg_edges;
DROP TABLE IF EXISTS mi_kg_entities;
DROP TABLE IF EXISTS mi_chunk_embeddings;
DROP TABLE IF EXISTS mi_chunks_fts;
DROP TABLE IF EXISTS mi_chunks;
`;

export function applySqliteRetrievalSchema(db: DatabaseSync): void {
  applySqliteVaultSchema(db);
  applySqliteExtractionSchema(db);
  db.exec(SQLITE_RETRIEVAL_UP_SQL);
}

export function rollbackSqliteRetrievalSchema(db: DatabaseSync): void {
  db.exec(SQLITE_RETRIEVAL_DOWN_SQL);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function sanitizeFts5Query(raw: string): string {
  const tokens = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 1)
    .slice(0, 16);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
}

function mapChunkRow(row: any): IntelligenceChunk {
  return {
    chunkId: String(row.chunk_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    artifactId: String(row.artifact_id),
    artifactVersionId: String(row.artifact_version_id),
    extractionId: String(row.extraction_id),
    documentVersion: Number(row.document_version ?? 1),
    parentChunkId: row.parent_chunk_id ? String(row.parent_chunk_id) : null,
    chunkType: String(row.chunk_type) as ChunkType,
    chunkIndex: Number(row.chunk_index ?? 0),
    sectionHeading: row.section_heading ? String(row.section_heading) : null,
    headingPath: safeJsonParse<string[]>(row.heading_path_json, []),
    contentText: String(row.content_text ?? ''),
    contentJson: safeJsonParse<Record<string, unknown>>(row.content_json, {}),
    sourceBlockIds: safeJsonParse<string[]>(row.source_block_ids_json, []),
    pageNumbers: safeJsonParse<number[]>(row.page_numbers_json, []),
    crossReferences: safeJsonParse<string[]>(row.cross_references_json, []),
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
    contentHash: String(row.content_hash),
    sourceConfidence: Number(row.source_confidence ?? 1.0),
    isActive: Number(row.is_active ?? 1) === 1,
    artifactCreatedAt: String(row.artifact_created_at),
    createdAt: String(row.created_at),
  };
}

function mapEmbeddingRow(row: any): ChunkEmbeddingRecord {
  return {
    embeddingId: String(row.embedding_id),
    tenantId: String(row.tenant_id),
    chunkId: String(row.chunk_id),
    contentHash: String(row.content_hash),
    provider: String(row.provider),
    modelName: String(row.model_name),
    modelVersion: String(row.model_version),
    dimensions: Number(row.dimensions ?? 0),
    vector: safeJsonParse<number[]>(row.embedding_json, []),
    tokenCount: Number(row.token_count ?? 0),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    status: String(row.status) as EmbeddingStatus,
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
  };
}

function mapEntityRow(row: any): KnowledgeEntity {
  return {
    entityId: String(row.entity_id),
    tenantId: String(row.tenant_id),
    canonicalName: String(row.canonical_name),
    normalizedName: String(row.normalized_name),
    entityType: String(row.entity_type),
    aliases: safeJsonParse<string[]>(row.aliases_json, []),
    attributes: safeJsonParse<Record<string, unknown>>(row.attributes_json, {}),
    confidence: Number(row.confidence ?? 1.0),
    classification: String(row.classification) as ProvenanceClassification,
    reviewStatus: String(row.review_status) as GraphReviewStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapEdgeRow(row: any): KnowledgeEdge {
  return {
    edgeId: String(row.edge_id),
    tenantId: String(row.tenant_id),
    sourceEntityId: String(row.source_entity_id),
    targetEntityId: String(row.target_entity_id),
    relationType: String(row.relation_type),
    artifactId: String(row.artifact_id),
    artifactVersionId: String(row.artifact_version_id),
    extractionId: String(row.extraction_id),
    chunkId: row.chunk_id ? String(row.chunk_id) : null,
    blockId: row.block_id ? String(row.block_id) : null,
    sourceQuote: String(row.source_quote ?? ''),
    confidence: Number(row.confidence ?? 1.0),
    classification: String(row.classification) as ProvenanceClassification,
    reviewStatus: String(row.review_status) as GraphReviewStatus,
    reviewedByUserId: row.reviewed_by_user_id ? String(row.reviewed_by_user_id) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: String(row.created_at),
  };
}

function mapEvidenceRow(row: any): EvidenceRecord {
  return {
    evidenceId: String(row.evidence_id),
    tenantId: String(row.tenant_id),
    queryText: row.query_text ? String(row.query_text) : null,
    retrievalMethod: String(row.retrieval_method),
    rankingScore: Number(row.ranking_score ?? 0),
    artifactId: String(row.artifact_id),
    artifactVersionId: String(row.artifact_version_id),
    extractionId: String(row.extraction_id),
    chunkId: String(row.chunk_id),
    documentVersion: Number(row.document_version ?? 1),
    blockIds: safeJsonParse<string[]>(row.block_ids_json, []),
    pageNumber: row.page_number !== null && row.page_number !== undefined ? Number(row.page_number) : null,
    sectionHeading: row.section_heading ? String(row.section_heading) : null,
    tableRowIndex: row.table_row_index !== null && row.table_row_index !== undefined ? Number(row.table_row_index) : null,
    tableColumnName: row.table_column_name ? String(row.table_column_name) : null,
    sourceText: String(row.source_text ?? ''),
    classification: String(row.classification) as ProvenanceClassification,
    evidenceMetadata: safeJsonParse<Record<string, unknown>>(row.evidence_metadata_json, {}),
    createdAt: String(row.created_at),
  };
}

function mapJobRow(row: any): IndexingJobRecord {
  return {
    jobId: String(row.job_id),
    tenantId: String(row.tenant_id),
    artifactId: String(row.artifact_id),
    artifactVersionId: row.artifact_version_id ? String(row.artifact_version_id) : null,
    extractionId: row.extraction_id ? String(row.extraction_id) : null,
    status: String(row.status) as IndexingJobStatus,
    stage: String(row.stage),
    chunksTotal: Number(row.chunks_total ?? 0),
    chunksReused: Number(row.chunks_reused ?? 0),
    chunksCreated: Number(row.chunks_created ?? 0),
    embeddingsQueued: Number(row.embeddings_queued ?? 0),
    embeddingsCompleted: Number(row.embeddings_completed ?? 0),
    embeddingsReused: Number(row.embeddings_reused ?? 0),
    embeddingsFailed: Number(row.embeddings_failed ?? 0),
    entitiesExtracted: Number(row.entities_extracted ?? 0),
    edgesExtracted: Number(row.edges_extracted ?? 0),
    retryCount: Number(row.retry_count ?? 0),
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    startedAt: row.started_at ? String(row.started_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
  };
}

export interface ChunkWithArtifactInfo {
  chunk: IntelligenceChunk;
  artifactFilename: string;
  artifactCategory: string;
  artifactFileExtension: string;
  artifactMetadata: Record<string, unknown>;
  score: number;
}

export class RetrievalStore {
  private readonly injectedSqlite?: DatabaseSync;
  private readonly injectedPg?: PostgresDatabaseAdapter;
  private initializedSqliteConnections = new WeakSet<DatabaseSync>();

  constructor(opts: {sqlite?: DatabaseSync; pg?: PostgresDatabaseAdapter} = {}) {
    this.injectedSqlite = opts.sqlite;
    this.injectedPg = opts.pg;
  }

  resolveBackend():
    | {driver: 'sqlite'; db: DatabaseSync}
    | {driver: 'postgres'; db: PostgresDatabaseAdapter} {
    if (this.injectedPg) {
      return {driver: 'postgres', db: this.injectedPg};
    }
    if (this.injectedSqlite) {
      if (!this.initializedSqliteConnections.has(this.injectedSqlite)) {
        applySqliteRetrievalSchema(this.injectedSqlite);
        this.initializedSqliteConnections.add(this.injectedSqlite);
      }
      return {driver: 'sqlite', db: this.injectedSqlite};
    }
    const active = getDatabase();
    if (active.driver === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) {
        throw new Error('PostgreSQL driver active but adapter missing.');
      }
      return {driver: 'postgres', db: pg};
    }
    const sqlite = (active as unknown as PersistentDatabase).getSqliteConnection();
    if (!this.initializedSqliteConnections.has(sqlite)) {
      applySqliteRetrievalSchema(sqlite);
      this.initializedSqliteConnections.add(sqlite);
    }
    return {driver: 'sqlite', db: sqlite};
  }

  async getExtractionDetails(
    tenantId: string,
    extractionId: string
  ): Promise<{
    extraction: ExtractionRecord;
    blocks: DocumentBlock[];
    artifact: VaultArtifact;
    version: VaultArtifactVersion;
  } | null> {
    const backend = this.resolveBackend();
    const mapRows = (extRow: any, blockRows: any[], artRow: any, verRow: any) => {
      if (!extRow || !artRow || !verRow) return null;
      return {
        extraction: {
          extractionId: String(extRow.extraction_id),
          tenantId: String(extRow.tenant_id),
          artifactId: String(extRow.artifact_id),
          artifactVersionId: String(extRow.artifact_version_id),
          sourceSha256: String(extRow.source_sha256),
          parserName: String(extRow.parser_name),
          parserVersion: String(extRow.parser_version),
          extractionVersion: Number(extRow.extraction_version ?? 1),
          status: String(extRow.status) as any,
          documentMetadata: safeJsonParse<Record<string, unknown>>(extRow.document_metadata, {}),
          blockCount: Number(extRow.block_count ?? 0),
          errorCode: extRow.error_code ? String(extRow.error_code) : null,
          errorMessage: extRow.error_message ? String(extRow.error_message) : null,
          createdAt: String(extRow.created_at),
          completedAt: extRow.completed_at ? String(extRow.completed_at) : null,
        } satisfies ExtractionRecord,
        blocks: blockRows.map((b: any) => ({
          blockId: String(b.block_id),
          extractionId: String(b.extraction_id),
          parentBlockId: b.parent_block_id ? String(b.parent_block_id) : null,
          blockType: String(b.block_type) as any,
          contentText: String(b.content_text ?? ''),
          contentJson: safeJsonParse<Record<string, unknown>>(b.content_json, {}),
          pageNumber: b.page_number !== null && b.page_number !== undefined ? Number(b.page_number) : null,
          sourcePosition: b.source_position !== null && b.source_position !== undefined ? Number(b.source_position) : null,
          boundingBox: b.bounding_box ? String(b.bounding_box) : null,
          confidence: Number(b.confidence ?? 1.0),
          metadata: safeJsonParse<Record<string, unknown>>(b.metadata, {}),
          createdAt: String(b.created_at),
        })) satisfies DocumentBlock[],
        artifact: {
          artifactId: String(artRow.artifact_id),
          tenantId: String(artRow.tenant_id),
          projectId: artRow.project_id ? String(artRow.project_id) : null,
          sourceType: String(artRow.source_type),
          sourceId: artRow.source_id ? String(artRow.source_id) : null,
          originalFilename: String(artRow.original_filename),
          sanitizedFilename: String(artRow.sanitized_filename),
          fileExtension: String(artRow.file_extension),
          fileCategory: String(artRow.file_category) as any,
          mimeType: String(artRow.mime_type),
          declaredMimeType: artRow.declared_mime_type ? String(artRow.declared_mime_type) : null,
          byteSize: Number(artRow.byte_size ?? 0),
          latestVersionNumber: Number(artRow.latest_version_number ?? 1),
          latestVersionId: String(artRow.latest_version_id),
          latestSha256: String(artRow.latest_sha256),
          processingStatus: 'not_processed',
          status: String(artRow.status) as any,
          metadata: safeJsonParse<Record<string, unknown>>(artRow.metadata_json, {}),
          createdByUserId: artRow.created_by_user_id ? String(artRow.created_by_user_id) : null,
          createdAt: String(artRow.created_at),
          updatedAt: String(artRow.updated_at),
          deletedAt: artRow.deleted_at ? String(artRow.deleted_at) : null,
        } satisfies VaultArtifact,
        version: {
          versionId: String(verRow.version_id),
          artifactId: String(verRow.artifact_id),
          tenantId: String(verRow.tenant_id),
          projectId: verRow.project_id ? String(verRow.project_id) : null,
          versionNumber: Number(verRow.version_number ?? 1),
          sha256: String(verRow.sha256),
          originalFilename: String(verRow.original_filename),
          mimeType: String(verRow.mime_type),
          byteSize: Number(verRow.byte_size ?? 0),
          storageDriver: String(verRow.storage_driver) as any,
          storageKey: String(verRow.storage_key),
          deduplicated: Boolean(verRow.deduplicated),
          sourceType: String(verRow.source_type),
          sourceId: verRow.source_id ? String(verRow.source_id) : null,
          uploadedByUserId: verRow.uploaded_by_user_id ? String(verRow.uploaded_by_user_id) : null,
          createdAt: String(verRow.created_at),
        } satisfies VaultArtifactVersion,
      };
    };

    if (backend.driver === 'sqlite') {
      const extRow = backend.db
        .prepare(`SELECT * FROM mi_extractions WHERE extraction_id = ? AND tenant_id = ? LIMIT 1`)
        .get(extractionId, tenantId) as any;
      if (!extRow) return null;
      const blockRows = backend.db
        .prepare(`SELECT * FROM mi_document_blocks WHERE extraction_id = ? ORDER BY source_position ASC`)
        .all(extractionId);
      const artRow = backend.db
        .prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ? AND tenant_id = ? LIMIT 1`)
        .get(extRow.artifact_id, tenantId);
      const verRow = backend.db
        .prepare(`SELECT * FROM mi_artifact_versions WHERE version_id = ? AND tenant_id = ? LIMIT 1`)
        .get(extRow.artifact_version_id, tenantId);
      return mapRows(extRow, blockRows, artRow, verRow);
    }

    const extRes = await backend.db.executeQuery(
      `SELECT * FROM mi_extractions WHERE extraction_id = $1 AND tenant_id = $2 LIMIT 1`,
      [extractionId, tenantId]
    );
    const extRow = extRes.rows[0];
    if (!extRow) return null;
    const blockRes = await backend.db.executeQuery(
      `SELECT * FROM mi_document_blocks WHERE extraction_id = $1 ORDER BY source_position ASC`,
      [extractionId]
    );
    const artRes = await backend.db.executeQuery(
      `SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1 AND tenant_id = $2 LIMIT 1`,
      [extRow.artifact_id, tenantId]
    );
    const verRes = await backend.db.executeQuery(
      `SELECT * FROM mi_artifact_versions WHERE version_id = $1 AND tenant_id = $2 LIMIT 1`,
      [extRow.artifact_version_id, tenantId]
    );
    return mapRows(extRow, blockRes.rows, artRes.rows[0], verRes.rows[0]);
  }

  async listLatestExtractionForArtifact(tenantId: string, artifactId: string, versionNumber?: number | null): Promise<ExtractionRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = versionNumber
        ? backend.db
            .prepare(
              `SELECT e.* FROM mi_extractions e
               JOIN mi_artifact_versions v ON v.version_id = e.artifact_version_id
               WHERE e.tenant_id = ? AND e.artifact_id = ? AND v.version_number = ? AND e.status = 'extracted'
               ORDER BY e.extraction_version DESC LIMIT 1`
            )
            .get(tenantId, artifactId, versionNumber)
        : backend.db
            .prepare(
              `SELECT e.* FROM mi_extractions e
               WHERE e.tenant_id = ? AND e.artifact_id = ? AND e.status = 'extracted'
               ORDER BY e.extraction_version DESC LIMIT 1`
            )
            .get(tenantId, artifactId);
      if (!row) return null;
      return {
        extractionId: String((row as any).extraction_id),
        tenantId: String((row as any).tenant_id),
        artifactId: String((row as any).artifact_id),
        artifactVersionId: String((row as any).artifact_version_id),
        sourceSha256: String((row as any).source_sha256),
        parserName: String((row as any).parser_name),
        parserVersion: String((row as any).parser_version),
        extractionVersion: Number((row as any).extraction_version ?? 1),
        status: String((row as any).status) as any,
        documentMetadata: safeJsonParse<Record<string, unknown>>((row as any).document_metadata, {}),
        blockCount: Number((row as any).block_count ?? 0),
        errorCode: (row as any).error_code ? String((row as any).error_code) : null,
        errorMessage: (row as any).error_message ? String((row as any).error_message) : null,
        createdAt: String((row as any).created_at),
        completedAt: (row as any).completed_at ? String((row as any).completed_at) : null,
      };
    }

    const res = versionNumber
      ? await backend.db.executeQuery(
          `SELECT e.* FROM mi_extractions e
           JOIN mi_artifact_versions v ON v.version_id = e.artifact_version_id
           WHERE e.tenant_id = $1 AND e.artifact_id = $2 AND v.version_number = $3 AND e.status = 'extracted'
           ORDER BY e.extraction_version DESC LIMIT 1`,
          [tenantId, artifactId, versionNumber]
        )
      : await backend.db.executeQuery(
          `SELECT e.* FROM mi_extractions e
           WHERE e.tenant_id = $1 AND e.artifact_id = $2 AND e.status = 'extracted'
           ORDER BY e.extraction_version DESC LIMIT 1`,
          [tenantId, artifactId]
        );
    const row = res.rows[0];
    if (!row) return null;
    return {
      extractionId: String(row.extraction_id),
      tenantId: String(row.tenant_id),
      artifactId: String(row.artifact_id),
      artifactVersionId: String(row.artifact_version_id),
      sourceSha256: String(row.source_sha256),
      parserName: String(row.parser_name),
      parserVersion: String(row.parser_version),
      extractionVersion: Number(row.extraction_version ?? 1),
      status: String(row.status) as any,
      documentMetadata: safeJsonParse<Record<string, unknown>>(row.document_metadata, {}),
      blockCount: Number(row.block_count ?? 0),
      errorCode: row.error_code ? String(row.error_code) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at),
      completedAt: row.completed_at ? String(row.completed_at) : null,
    };
  }

  async listActiveChunksForArtifact(tenantId: string, artifactId: string): Promise<IntelligenceChunk[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_chunks WHERE tenant_id = ? AND artifact_id = ? AND is_active = 1 ORDER BY chunk_index ASC`
        )
        .all(tenantId, artifactId);
      return rows.map(mapChunkRow);
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_chunks WHERE tenant_id = $1 AND artifact_id = $2 AND is_active = 1 ORDER BY chunk_index ASC`,
      [tenantId, artifactId]
    );
    return res.rows.map(mapChunkRow);
  }

  async listChunksForExtraction(tenantId: string, extractionId: string): Promise<IntelligenceChunk[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_chunks WHERE tenant_id = ? AND extraction_id = ? ORDER BY chunk_index ASC`
        )
        .all(tenantId, extractionId);
      return rows.map(mapChunkRow);
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_chunks WHERE tenant_id = $1 AND extraction_id = $2 ORDER BY chunk_index ASC`,
      [tenantId, extractionId]
    );
    return res.rows.map(mapChunkRow);
  }

  /**
   * Atomically replaces/synchronizes chunks for an artifact:
   * - If the exact same chunkIds already exist for this extractionId, preserves them cleanly (idempotent).
   * - Deactivates previous versions' active chunks (`is_active = 0`) and removes them from SQLite FTS
   *   when indexing the latest version, or leaves prior active chunks untouched if indexing an older historical version.
   */
  async upsertChunksForExtraction(input: {
    tenantId: string;
    artifactId: string;
    extractionId: string;
    activateLatest: boolean;
    chunks: IntelligenceChunk[];
  }): Promise<{reused: number; created: number; savedChunks: IntelligenceChunk[]}> {
    const backend = this.resolveBackend();
    const existingForExtraction = await this.listChunksForExtraction(input.tenantId, input.extractionId);
    const existingIds = new Set(existingForExtraction.map((c) => c.chunkId));
    const activePrev = await this.listActiveChunksForArtifact(input.tenantId, input.artifactId);
    const activeByHash = new Map(activePrev.map((c) => [c.contentHash, c]));

    const allHashesMatchSameExtraction =
      existingForExtraction.length === input.chunks.length &&
      input.chunks.every((c) => existingIds.has(c.chunkId));

    if (allHashesMatchSameExtraction && input.chunks.length > 0) {
      if (input.activateLatest) {
        await this.setOnlyExtractionActive(input.tenantId, input.artifactId, input.extractionId);
      }
      return {
        reused: input.chunks.length,
        created: 0,
        savedChunks: await this.listChunksForExtraction(input.tenantId, input.extractionId),
      };
    }

    let reusedCount = 0;
    let createdCount = 0;
    for (const ch of input.chunks) {
      if (existingIds.has(ch.chunkId) || activeByHash.has(ch.contentHash)) {
        reusedCount++;
      } else {
        createdCount++;
      }
    }

    const isActiveInt = input.activateLatest ? 1 : 0;

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (input.activateLatest) {
          db.prepare(
            `DELETE FROM mi_chunks_fts WHERE chunk_id IN (SELECT chunk_id FROM mi_chunks WHERE tenant_id = ? AND artifact_id = ?)`
          ).run(input.tenantId, input.artifactId);
          db.prepare(
            `UPDATE mi_chunks SET is_active = 0 WHERE tenant_id = ? AND artifact_id = ? AND extraction_id != ?`
          ).run(input.tenantId, input.artifactId, input.extractionId);
        }

        const insertChunk = db.prepare(
          `INSERT INTO mi_chunks (
            chunk_id, tenant_id, project_id, artifact_id, artifact_version_id, extraction_id,
            document_version, parent_chunk_id, chunk_type, chunk_index, section_heading, heading_path_json,
            content_text, content_json, source_block_ids_json, page_numbers_json, cross_references_json,
            metadata_json, content_hash, source_confidence, is_active, artifact_created_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(chunk_id) DO UPDATE SET
            is_active = excluded.is_active`
        );

        const deleteFts = db.prepare(`DELETE FROM mi_chunks_fts WHERE chunk_id = ?`);
        const insertFts = db.prepare(
          `INSERT INTO mi_chunks_fts (chunk_id, tenant_id, section_heading, content_text) VALUES (?, ?, ?, ?)`
        );

        for (const ch of input.chunks) {
          insertChunk.run(
            ch.chunkId,
            ch.tenantId,
            ch.projectId ?? null,
            ch.artifactId,
            ch.artifactVersionId,
            ch.extractionId,
            ch.documentVersion,
            ch.parentChunkId ?? null,
            ch.chunkType,
            ch.chunkIndex,
            ch.sectionHeading ?? null,
            JSON.stringify(ch.headingPath),
            ch.contentText,
            JSON.stringify(ch.contentJson),
            JSON.stringify(ch.sourceBlockIds),
            JSON.stringify(ch.pageNumbers),
            JSON.stringify(ch.crossReferences),
            JSON.stringify(ch.metadata),
            ch.contentHash,
            ch.sourceConfidence,
            isActiveInt,
            ch.artifactCreatedAt,
            ch.createdAt
          );
          if (input.activateLatest) {
            deleteFts.run(ch.chunkId);
            insertFts.run(ch.chunkId, ch.tenantId, ch.sectionHeading ?? '', ch.contentText);
          }
        }

        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      const savedChunks = await this.listChunksForExtraction(input.tenantId, input.extractionId);
      return {reused: reusedCount, created: createdCount, savedChunks};
    }

    // PostgreSQL path
    await backend.db.runInTransaction(async () => {
      if (input.activateLatest) {
        await backend.db.executeQuery(
          `UPDATE mi_chunks SET is_active = 0 WHERE tenant_id = $1 AND artifact_id = $2 AND extraction_id != $3`,
          [input.tenantId, input.artifactId, input.extractionId]
        );
      }

      for (const ch of input.chunks) {
        await backend.db.executeQuery(
          `INSERT INTO mi_chunks (
            chunk_id, tenant_id, project_id, artifact_id, artifact_version_id, extraction_id,
            document_version, parent_chunk_id, chunk_type, chunk_index, section_heading, heading_path_json,
            content_text, content_json, source_block_ids_json, page_numbers_json, cross_references_json,
            metadata_json, content_hash, source_confidence, is_active, artifact_created_at, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
          ON CONFLICT(chunk_id) DO UPDATE SET is_active = EXCLUDED.is_active`,
          [
            ch.chunkId,
            ch.tenantId,
            ch.projectId ?? null,
            ch.artifactId,
            ch.artifactVersionId,
            ch.extractionId,
            ch.documentVersion,
            ch.parentChunkId ?? null,
            ch.chunkType,
            ch.chunkIndex,
            ch.sectionHeading ?? null,
            JSON.stringify(ch.headingPath),
            ch.contentText,
            JSON.stringify(ch.contentJson),
            JSON.stringify(ch.sourceBlockIds),
            JSON.stringify(ch.pageNumbers),
            JSON.stringify(ch.crossReferences),
            JSON.stringify(ch.metadata),
            ch.contentHash,
            ch.sourceConfidence,
            isActiveInt,
            ch.artifactCreatedAt,
            ch.createdAt,
          ]
        );
      }
    });

    const savedChunks = await this.listChunksForExtraction(input.tenantId, input.extractionId);
    return {reused: reusedCount, created: createdCount, savedChunks};
  }

  private async setOnlyExtractionActive(tenantId: string, artifactId: string, extractionId: string): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          `UPDATE mi_chunks SET is_active = CASE WHEN extraction_id = ? THEN 1 ELSE 0 END WHERE tenant_id = ? AND artifact_id = ?`
        ).run(extractionId, tenantId, artifactId);
        db.prepare(
          `DELETE FROM mi_chunks_fts WHERE chunk_id IN (SELECT chunk_id FROM mi_chunks WHERE tenant_id = ? AND artifact_id = ?)`
        ).run(tenantId, artifactId);
        db.prepare(
          `INSERT INTO mi_chunks_fts (chunk_id, tenant_id, section_heading, content_text)
           SELECT chunk_id, tenant_id, COALESCE(section_heading, ''), content_text
           FROM mi_chunks WHERE tenant_id = ? AND artifact_id = ? AND is_active = 1`
        ).run(tenantId, artifactId);
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return;
    }

    await backend.db.executeQuery(
      `UPDATE mi_chunks SET is_active = CASE WHEN extraction_id = $1 THEN 1 ELSE 0 END WHERE tenant_id = $2 AND artifact_id = $3`,
      [extractionId, tenantId, artifactId]
    );
  }

  async findReusableEmbeddingByHash(
    tenantId: string,
    contentHash: string,
    modelName: string,
    modelVersion: string
  ): Promise<ChunkEmbeddingRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT * FROM mi_chunk_embeddings
           WHERE tenant_id = ? AND content_hash = ? AND model_name = ? AND model_version = ? AND status = 'completed'
           LIMIT 1`
        )
        .get(tenantId, contentHash, modelName, modelVersion);
      return row ? mapEmbeddingRow(row) : null;
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_chunk_embeddings
       WHERE tenant_id = $1 AND content_hash = $2 AND model_name = $3 AND model_version = $4 AND status = 'completed'
       LIMIT 1`,
      [tenantId, contentHash, modelName, modelVersion]
    );
    return res.rows[0] ? mapEmbeddingRow(res.rows[0]) : null;
  }

  async getEmbeddingForChunk(
    tenantId: string,
    chunkId: string,
    modelName: string,
    modelVersion: string
  ): Promise<ChunkEmbeddingRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT * FROM mi_chunk_embeddings WHERE tenant_id = ? AND chunk_id = ? AND model_name = ? AND model_version = ? LIMIT 1`
        )
        .get(tenantId, chunkId, modelName, modelVersion);
      return row ? mapEmbeddingRow(row) : null;
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_chunk_embeddings WHERE tenant_id = $1 AND chunk_id = $2 AND model_name = $3 AND model_version = $4 LIMIT 1`,
      [tenantId, chunkId, modelName, modelVersion]
    );
    return res.rows[0] ? mapEmbeddingRow(res.rows[0]) : null;
  }

  async upsertChunkEmbedding(record: ChunkEmbeddingRecord): Promise<void> {
    const backend = this.resolveBackend();
    const vecJson = JSON.stringify(record.vector);
    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_chunk_embeddings (
            embedding_id, tenant_id, chunk_id, content_hash, provider, model_name, model_version,
            dimensions, embedding_json, token_count, estimated_cost_usd, status, error_code, error_message, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(chunk_id, model_name, model_version) DO UPDATE SET
            embedding_id = excluded.embedding_id,
            content_hash = excluded.content_hash,
            provider = excluded.provider,
            dimensions = excluded.dimensions,
            embedding_json = excluded.embedding_json,
            token_count = excluded.token_count,
            estimated_cost_usd = excluded.estimated_cost_usd,
            status = excluded.status,
            error_code = excluded.error_code,
            error_message = excluded.error_message,
            created_at = excluded.created_at`
        )
        .run(
          record.embeddingId,
          record.tenantId,
          record.chunkId,
          record.contentHash,
          record.provider,
          record.modelName,
          record.modelVersion,
          record.dimensions,
          vecJson,
          record.tokenCount,
          record.estimatedCostUsd,
          record.status,
          record.errorCode,
          record.errorMessage,
          record.createdAt
        );
      return;
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_chunk_embeddings (
        embedding_id, tenant_id, chunk_id, content_hash, provider, model_name, model_version,
        dimensions, embedding_json, token_count, estimated_cost_usd, status, error_code, error_message, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      ON CONFLICT(chunk_id, model_name, model_version) DO UPDATE SET
        embedding_id = EXCLUDED.embedding_id,
        content_hash = EXCLUDED.content_hash,
        provider = EXCLUDED.provider,
        dimensions = EXCLUDED.dimensions,
        embedding_json = EXCLUDED.embedding_json,
        token_count = EXCLUDED.token_count,
        estimated_cost_usd = EXCLUDED.estimated_cost_usd,
        status = EXCLUDED.status,
        error_code = EXCLUDED.error_code,
        error_message = EXCLUDED.error_message,
        created_at = EXCLUDED.created_at`,
      [
        record.embeddingId,
        record.tenantId,
        record.chunkId,
        record.contentHash,
        record.provider,
        record.modelName,
        record.modelVersion,
        record.dimensions,
        vecJson,
        record.tokenCount,
        record.estimatedCostUsd,
        record.status,
        record.errorCode,
        record.errorMessage,
        record.createdAt,
      ]
    );
  }

  async getTenantEmbeddingUsage(tenantId: string, sinceIso: string): Promise<{totalTokens: number; totalCostUsd: number}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT COALESCE(SUM(token_count), 0) as tokens, COALESCE(SUM(estimated_cost_usd), 0) as cost
           FROM mi_chunk_embeddings WHERE tenant_id = ? AND created_at >= ? AND status = 'completed'`
        )
        .get(tenantId, sinceIso) as any;
      return {totalTokens: Number(row?.tokens ?? 0), totalCostUsd: Number(row?.cost ?? 0)};
    }
    const res = await backend.db.executeQuery(
      `SELECT COALESCE(SUM(token_count), 0) as tokens, COALESCE(SUM(estimated_cost_usd), 0) as cost
       FROM mi_chunk_embeddings WHERE tenant_id = $1 AND created_at >= $2 AND status = 'completed'`,
      [tenantId, sinceIso]
    );
    return {
      totalTokens: Number(res.rows[0]?.tokens ?? 0),
      totalCostUsd: Number(res.rows[0]?.cost ?? 0),
    };
  }

  /**
   * Keyword search backed by SQLite FTS5 BM25 or PostgreSQL tsvector ts_rank_cd.
   */
  async searchKeyword(input: {
    tenantId: string;
    query: string;
    filters?: RetrievalSearchFilters;
    limit: number;
  }): Promise<ChunkWithArtifactInfo[]> {
    const backend = this.resolveBackend();
    const limit = Math.max(1, Math.min(200, input.limit));
    const filters = input.filters ?? {};
    const includeHistorical = Boolean(filters.includeHistoricalVersions || filters.versionNumber);

    if (backend.driver === 'sqlite') {
      const ftsQuery = sanitizeFts5Query(input.query);
      const params: unknown[] = [input.tenantId];
      const whereParts: string[] = ['c.tenant_id = ?', "a.status != 'deleted'"];

      if (!includeHistorical) {
        whereParts.push('c.is_active = 1');
      }
      if (filters.versionNumber) {
        whereParts.push('c.document_version = ?');
        params.push(filters.versionNumber);
      }
      if (filters.projectId) {
        whereParts.push('c.project_id = ?');
        params.push(filters.projectId);
      }
      if (filters.artifactIds && filters.artifactIds.length > 0) {
        const placeholders = filters.artifactIds.map(() => '?').join(', ');
        whereParts.push(`c.artifact_id IN (${placeholders})`);
        params.push(...filters.artifactIds);
      }
      if (filters.artifactVersionIds && filters.artifactVersionIds.length > 0) {
        const placeholders = filters.artifactVersionIds.map(() => '?').join(', ');
        whereParts.push(`c.artifact_version_id IN (${placeholders})`);
        params.push(...filters.artifactVersionIds);
      }
      if (filters.documentTypes && filters.documentTypes.length > 0) {
        const placeholders = filters.documentTypes.map(() => '?').join(', ');
        whereParts.push(`(a.file_extension IN (${placeholders}) OR a.file_category IN (${placeholders}))`);
        params.push(...filters.documentTypes, ...filters.documentTypes);
      }
      if (filters.chunkTypes && filters.chunkTypes.length > 0) {
        const placeholders = filters.chunkTypes.map(() => '?').join(', ');
        whereParts.push(`c.chunk_type IN (${placeholders})`);
        params.push(...filters.chunkTypes);
      }
      if (filters.dateFrom) {
        whereParts.push('c.artifact_created_at >= ?');
        params.push(filters.dateFrom);
      }
      if (filters.dateTo) {
        whereParts.push('c.artifact_created_at <= ?');
        params.push(filters.dateTo);
      }

      if (ftsQuery && !includeHistorical) {
        // Use native FTS5 BM25 ranking
        const sql = `
          SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata,
                 (-bm25(mi_chunks_fts, 2.0, 1.0)) as fts_score
          FROM mi_chunks_fts
          JOIN mi_chunks c ON c.chunk_id = mi_chunks_fts.chunk_id
          JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
          WHERE ${whereParts.join(' AND ')} AND mi_chunks_fts MATCH ?
          ORDER BY fts_score DESC
          LIMIT ?
        `;
        const rows = backend.db.prepare(sql).all(...(params as any[]), ftsQuery, limit);
        if (rows.length > 0) {
          return rows.map((r: any) => ({
            chunk: mapChunkRow(r),
            artifactFilename: String(r.sanitized_filename),
            artifactCategory: String(r.file_category),
            artifactFileExtension: String(r.file_extension),
            artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
            score: Math.max(0.01, Number(r.fts_score ?? 0.5)),
          }));
        }
      }

      // Token LIKE fallback (also handles historical version queries where FTS only keeps active chunks)
      const tokens = input.query
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/[^a-z0-9_.-]/gi, ''))
        .filter((t) => t.length >= 2)
        .slice(0, 8);

      const likeClauses: string[] = [];
      const likeParams: unknown[] = [];
      for (const tok of tokens) {
        likeClauses.push(`(LOWER(c.content_text) LIKE ? OR LOWER(COALESCE(c.section_heading, '')) LIKE ?)`);
        likeParams.push(`%${tok}%`, `%${tok}%`);
      }

      const sql = `
        SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
        FROM mi_chunks c
        JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
        WHERE ${whereParts.join(' AND ')}
        ${likeClauses.length > 0 ? `AND (${likeClauses.join(' OR ')})` : ''}
        ORDER BY c.document_version DESC, c.chunk_index ASC
        LIMIT ?
      `;
      const rows = backend.db.prepare(sql).all(...(params as any[]), ...(likeParams as any[]), limit * 2);
      return rows
        .map((r: any) => {
          const textLower = `${String(r.section_heading ?? '')} ${String(r.content_text ?? '')}`.toLowerCase();
          const matched = tokens.filter((t) => textLower.includes(t)).length;
          const score = tokens.length > 0 ? matched / tokens.length : 0.25;
          return {
            chunk: mapChunkRow(r),
            artifactFilename: String(r.sanitized_filename),
            artifactCategory: String(r.file_category),
            artifactFileExtension: String(r.file_extension),
            artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
            score,
          };
        })
        .filter((h) => tokens.length === 0 || h.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    }

    // PostgreSQL path using websearch_to_tsquery / plainto_tsquery + ts_rank_cd
    const pgParams: unknown[] = [input.tenantId];
    let idx = 2;
    const whereParts: string[] = ['c.tenant_id = $1', "a.status != 'deleted'"];

    if (!includeHistorical) {
      whereParts.push('c.is_active = 1');
    }
    if (filters.versionNumber) {
      whereParts.push(`c.document_version = $${idx++}`);
      pgParams.push(filters.versionNumber);
    }
    if (filters.projectId) {
      whereParts.push(`c.project_id = $${idx++}`);
      pgParams.push(filters.projectId);
    }
    if (filters.artifactIds && filters.artifactIds.length > 0) {
      whereParts.push(`c.artifact_id = ANY($${idx++})`);
      pgParams.push(filters.artifactIds);
    }
    if (filters.artifactVersionIds && filters.artifactVersionIds.length > 0) {
      whereParts.push(`c.artifact_version_id = ANY($${idx++})`);
      pgParams.push(filters.artifactVersionIds);
    }
    if (filters.documentTypes && filters.documentTypes.length > 0) {
      whereParts.push(`(a.file_extension = ANY($${idx}) OR a.file_category = ANY($${idx}))`);
      idx++;
      pgParams.push(filters.documentTypes);
    }
    if (filters.chunkTypes && filters.chunkTypes.length > 0) {
      whereParts.push(`c.chunk_type = ANY($${idx++})`);
      pgParams.push(filters.chunkTypes);
    }
    if (filters.dateFrom) {
      whereParts.push(`c.artifact_created_at >= $${idx++}`);
      pgParams.push(filters.dateFrom);
    }
    if (filters.dateTo) {
      whereParts.push(`c.artifact_created_at <= $${idx++}`);
      pgParams.push(filters.dateTo);
    }

    const qParam = `$${idx++}`;
    pgParams.push(input.query);
    const limitParam = `$${idx++}`;
    pgParams.push(limit);

    const sql = `
      SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata,
             ts_rank_cd(to_tsvector('english', coalesce(c.section_heading, '') || ' ' || coalesce(c.content_text, '')), plainto_tsquery('english', ${qParam})) as fts_score
      FROM mi_chunks c
      JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
      WHERE ${whereParts.join(' AND ')}
        AND to_tsvector('english', coalesce(c.section_heading, '') || ' ' || coalesce(c.content_text, '')) @@ plainto_tsquery('english', ${qParam})
      ORDER BY fts_score DESC
      LIMIT ${limitParam}
    `;
    const res = await backend.db.executeQuery(sql, pgParams);
    return res.rows.map((r: any) => ({
      chunk: mapChunkRow(r),
      artifactFilename: String(r.sanitized_filename),
      artifactCategory: String(r.file_category),
      artifactFileExtension: String(r.file_extension),
      artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
      score: Math.max(0.01, Number(r.fts_score ?? 0.5)),
    }));
  }

  /**
   * Lists candidate chunks for semantic similarity or structured table/field filtering.
   */
  async listCandidateChunksWithArtifacts(input: {
    tenantId: string;
    filters?: RetrievalSearchFilters;
    limit?: number;
  }): Promise<ChunkWithArtifactInfo[]> {
    const backend = this.resolveBackend();
    const filters = input.filters ?? {};
    const limit = Math.max(1, Math.min(1000, input.limit ?? 500));
    const includeHistorical = Boolean(filters.includeHistoricalVersions || filters.versionNumber);

    if (backend.driver === 'sqlite') {
      const params: unknown[] = [input.tenantId];
      const whereParts: string[] = ['c.tenant_id = ?', "a.status != 'deleted'"];
      if (!includeHistorical) whereParts.push('c.is_active = 1');
      if (filters.versionNumber) {
        whereParts.push('c.document_version = ?');
        params.push(filters.versionNumber);
      }
      if (filters.projectId) {
        whereParts.push('c.project_id = ?');
        params.push(filters.projectId);
      }
      if (filters.artifactIds && filters.artifactIds.length > 0) {
        whereParts.push(`c.artifact_id IN (${filters.artifactIds.map(() => '?').join(', ')})`);
        params.push(...filters.artifactIds);
      }
      if (filters.artifactVersionIds && filters.artifactVersionIds.length > 0) {
        whereParts.push(`c.artifact_version_id IN (${filters.artifactVersionIds.map(() => '?').join(', ')})`);
        params.push(...filters.artifactVersionIds);
      }
      if (filters.documentTypes && filters.documentTypes.length > 0) {
        const ph = filters.documentTypes.map(() => '?').join(', ');
        whereParts.push(`(a.file_extension IN (${ph}) OR a.file_category IN (${ph}))`);
        params.push(...filters.documentTypes, ...filters.documentTypes);
      }
      if (filters.chunkTypes && filters.chunkTypes.length > 0) {
        whereParts.push(`c.chunk_type IN (${filters.chunkTypes.map(() => '?').join(', ')})`);
        params.push(...filters.chunkTypes);
      }
      if (filters.dateFrom) {
        whereParts.push('c.artifact_created_at >= ?');
        params.push(filters.dateFrom);
      }
      if (filters.dateTo) {
        whereParts.push('c.artifact_created_at <= ?');
        params.push(filters.dateTo);
      }

      const rows = backend.db
        .prepare(
          `SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
           FROM mi_chunks c
           JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
           WHERE ${whereParts.join(' AND ')}
           ORDER BY c.document_version DESC, c.chunk_index ASC
           LIMIT ?`
        )
        .all(...(params as any[]), limit);

      return rows.map((r: any) => ({
        chunk: mapChunkRow(r),
        artifactFilename: String(r.sanitized_filename),
        artifactCategory: String(r.file_category),
        artifactFileExtension: String(r.file_extension),
        artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
        score: 0,
      }));
    }

    const pgParams: unknown[] = [input.tenantId];
    let idx = 2;
    const whereParts: string[] = ['c.tenant_id = $1', "a.status != 'deleted'"];
    if (!includeHistorical) whereParts.push('c.is_active = 1');
    if (filters.versionNumber) {
      whereParts.push(`c.document_version = $${idx++}`);
      pgParams.push(filters.versionNumber);
    }
    if (filters.projectId) {
      whereParts.push(`c.project_id = $${idx++}`);
      pgParams.push(filters.projectId);
    }
    if (filters.artifactIds && filters.artifactIds.length > 0) {
      whereParts.push(`c.artifact_id = ANY($${idx++})`);
      pgParams.push(filters.artifactIds);
    }
    if (filters.artifactVersionIds && filters.artifactVersionIds.length > 0) {
      whereParts.push(`c.artifact_version_id = ANY($${idx++})`);
      pgParams.push(filters.artifactVersionIds);
    }
    if (filters.documentTypes && filters.documentTypes.length > 0) {
      whereParts.push(`(a.file_extension = ANY($${idx}) OR a.file_category = ANY($${idx}))`);
      idx++;
      pgParams.push(filters.documentTypes);
    }
    if (filters.chunkTypes && filters.chunkTypes.length > 0) {
      whereParts.push(`c.chunk_type = ANY($${idx++})`);
      pgParams.push(filters.chunkTypes);
    }
    if (filters.dateFrom) {
      whereParts.push(`c.artifact_created_at >= $${idx++}`);
      pgParams.push(filters.dateFrom);
    }
    if (filters.dateTo) {
      whereParts.push(`c.artifact_created_at <= $${idx++}`);
      pgParams.push(filters.dateTo);
    }

    pgParams.push(limit);
    const res = await backend.db.executeQuery(
      `SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
       FROM mi_chunks c
       JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY c.document_version DESC, c.chunk_index ASC
       LIMIT $${idx}`,
      pgParams
    );

    return res.rows.map((r: any) => ({
      chunk: mapChunkRow(r),
      artifactFilename: String(r.sanitized_filename),
      artifactCategory: String(r.file_category),
      artifactFileExtension: String(r.file_extension),
      artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
      score: 0,
    }));
  }

  async listCompletedEmbeddingsForModel(
    tenantId: string,
    modelName: string,
    modelVersion: string,
    includeHistorical = false
  ): Promise<Array<{embedding: ChunkEmbeddingRecord; chunk: IntelligenceChunk; artifactFilename: string; artifactCategory: string; artifactFileExtension: string; artifactMetadata: Record<string, unknown>}>> {
    const backend = this.resolveBackend();
    const activeCond = includeHistorical ? '' : 'AND c.is_active = 1';
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT e.*,
                  c.project_id, c.artifact_id, c.artifact_version_id, c.extraction_id, c.document_version,
                  c.parent_chunk_id, c.chunk_type, c.chunk_index, c.section_heading, c.heading_path_json,
                  c.content_text, c.content_json, c.source_block_ids_json, c.page_numbers_json,
                  c.cross_references_json, c.metadata_json, c.source_confidence, c.is_active,
                  c.artifact_created_at, c.created_at as chunk_created_at,
                  a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
           FROM mi_chunk_embeddings e
           JOIN mi_chunks c ON c.chunk_id = e.chunk_id
           JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
           WHERE e.tenant_id = ? AND e.model_name = ? AND e.model_version = ? AND e.status = 'completed'
             AND a.status != 'deleted' ${activeCond}`
        )
        .all(tenantId, modelName, modelVersion);
      return rows.map((r: any) => ({
        embedding: mapEmbeddingRow(r),
        chunk: mapChunkRow({...r, created_at: r.chunk_created_at}),
        artifactFilename: String(r.sanitized_filename),
        artifactCategory: String(r.file_category),
        artifactFileExtension: String(r.file_extension),
        artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
      }));
    }

    const res = await backend.db.executeQuery(
      `SELECT e.*,
              c.project_id, c.artifact_id, c.artifact_version_id, c.extraction_id, c.document_version,
              c.parent_chunk_id, c.chunk_type, c.chunk_index, c.section_heading, c.heading_path_json,
              c.content_text, c.content_json, c.source_block_ids_json, c.page_numbers_json,
              c.cross_references_json, c.metadata_json, c.source_confidence, c.is_active,
              c.artifact_created_at, c.created_at as chunk_created_at,
              a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
       FROM mi_chunk_embeddings e
       JOIN mi_chunks c ON c.chunk_id = e.chunk_id
       JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
       WHERE e.tenant_id = $1 AND e.model_name = $2 AND e.model_version = $3 AND e.status = 'completed'
         AND a.status != 'deleted' ${activeCond}`,
      [tenantId, modelName, modelVersion]
    );
    return res.rows.map((r: any) => ({
      embedding: mapEmbeddingRow(r),
      chunk: mapChunkRow({...r, created_at: r.chunk_created_at}),
      artifactFilename: String(r.sanitized_filename),
      artifactCategory: String(r.file_category),
      artifactFileExtension: String(r.file_extension),
      artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
    }));
  }

  async getChunksWithArtifactsByIds(
    tenantId: string,
    chunkIds: string[],
    includeHistorical = false
  ): Promise<ChunkWithArtifactInfo[]> {
    const uniqueIds = Array.from(new Set(chunkIds.map((id) => String(id ?? '').trim()).filter(Boolean)));
    if (uniqueIds.length === 0) return [];
    const backend = this.resolveBackend();
    const activeCond = includeHistorical ? '' : 'AND c.is_active = 1';
    if (backend.driver === 'sqlite') {
      const placeholders = uniqueIds.map(() => '?').join(', ');
      const rows = backend.db
        .prepare(
          `SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
           FROM mi_chunks c
           JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
           WHERE c.tenant_id = ? AND c.chunk_id IN (${placeholders}) AND a.status != 'deleted' ${activeCond}`
        )
        .all(tenantId, ...uniqueIds);
      return rows.map((r: any) => ({
        chunk: mapChunkRow(r),
        artifactFilename: String(r.sanitized_filename),
        artifactCategory: String(r.file_category),
        artifactFileExtension: String(r.file_extension),
        artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
        score: 0,
      }));
    }

    const res = await backend.db.executeQuery(
      `SELECT c.*, a.sanitized_filename, a.file_category, a.file_extension, a.metadata_json as art_metadata
       FROM mi_chunks c
       JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
       WHERE c.tenant_id = $1 AND c.chunk_id = ANY($2) AND a.status != 'deleted' ${activeCond}`,
      [tenantId, uniqueIds]
    );
    return res.rows.map((r: any) => ({
      chunk: mapChunkRow(r),
      artifactFilename: String(r.sanitized_filename),
      artifactCategory: String(r.file_category),
      artifactFileExtension: String(r.file_extension),
      artifactMetadata: safeJsonParse<Record<string, unknown>>(r.art_metadata, {}),
      score: 0,
    }));
  }

  async saveEvidenceRecords(records: EvidenceRecord[]): Promise<void> {
    if (records.length === 0) return;
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const stmt = backend.db.prepare(
        `INSERT INTO mi_evidence_records (
          evidence_id, tenant_id, query_text, retrieval_method, ranking_score,
          artifact_id, artifact_version_id, extraction_id, chunk_id, document_version,
          block_ids_json, page_number, section_heading, table_row_index, table_column_name,
          source_text, classification, evidence_metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      backend.db.exec('BEGIN IMMEDIATE');
      try {
        for (const r of records) {
          stmt.run(
            r.evidenceId,
            r.tenantId,
            r.queryText,
            r.retrievalMethod,
            r.rankingScore,
            r.artifactId,
            r.artifactVersionId,
            r.extractionId,
            r.chunkId,
            r.documentVersion,
            JSON.stringify(r.blockIds),
            r.pageNumber,
            r.sectionHeading,
            r.tableRowIndex,
            r.tableColumnName,
            r.sourceText,
            r.classification,
            JSON.stringify(r.evidenceMetadata),
            r.createdAt
          );
        }
        backend.db.exec('COMMIT');
      } catch (err) {
        try {
          backend.db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return;
    }

    await backend.db.runInTransaction(async () => {
      for (const r of records) {
        await backend.db.executeQuery(
          `INSERT INTO mi_evidence_records (
            evidence_id, tenant_id, query_text, retrieval_method, ranking_score,
            artifact_id, artifact_version_id, extraction_id, chunk_id, document_version,
            block_ids_json, page_number, section_heading, table_row_index, table_column_name,
            source_text, classification, evidence_metadata_json, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
          [
            r.evidenceId,
            r.tenantId,
            r.queryText,
            r.retrievalMethod,
            r.rankingScore,
            r.artifactId,
            r.artifactVersionId,
            r.extractionId,
            r.chunkId,
            r.documentVersion,
            JSON.stringify(r.blockIds),
            r.pageNumber,
            r.sectionHeading,
            r.tableRowIndex,
            r.tableColumnName,
            r.sourceText,
            r.classification,
            JSON.stringify(r.evidenceMetadata),
            r.createdAt,
          ]
        );
      }
    });
  }

  async getEvidenceById(tenantId: string, evidenceId: string): Promise<{
    evidence: EvidenceRecord | null;
    forbidden?: boolean;
  }> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT * FROM mi_evidence_records WHERE evidence_id = ? LIMIT 1`)
        .get(evidenceId) as any;
      if (!row) return {evidence: null};
      if (row.tenant_id !== tenantId) return {evidence: null, forbidden: true};
      return {evidence: mapEvidenceRow(row)};
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_evidence_records WHERE evidence_id = $1 LIMIT 1`,
      [evidenceId]
    );
    const row = res.rows[0];
    if (!row) return {evidence: null};
    if (row.tenant_id !== tenantId) return {evidence: null, forbidden: true};
    return {evidence: mapEvidenceRow(row)};
  }

  async getChunkById(tenantId: string, chunkId: string): Promise<{
    chunk: IntelligenceChunk | null;
    parentChunk: IntelligenceChunk | null;
    childChunks: IntelligenceChunk[];
    sourceBlocks: DocumentBlock[];
    forbidden?: boolean;
  }> {
    const backend = this.resolveBackend();
    let chunkRow: any;
    if (backend.driver === 'sqlite') {
      chunkRow = backend.db.prepare(`SELECT * FROM mi_chunks WHERE chunk_id = ? LIMIT 1`).get(chunkId);
      if (!chunkRow) return {chunk: null, parentChunk: null, childChunks: [], sourceBlocks: []};
      if (chunkRow.tenant_id !== tenantId) return {chunk: null, parentChunk: null, childChunks: [], sourceBlocks: [], forbidden: true};

      const chunk = mapChunkRow(chunkRow);
      const parentRow = chunk.parentChunkId
        ? backend.db.prepare(`SELECT * FROM mi_chunks WHERE chunk_id = ? AND tenant_id = ? LIMIT 1`).get(chunk.parentChunkId, tenantId)
        : null;
      const childRows = backend.db
        .prepare(`SELECT * FROM mi_chunks WHERE parent_chunk_id = ? AND tenant_id = ? ORDER BY chunk_index ASC`)
        .all(chunk.chunkId, tenantId);

      let blockRows: any[] = [];
      if (chunk.sourceBlockIds.length > 0) {
        const placeholders = chunk.sourceBlockIds.map(() => '?').join(', ');
        blockRows = backend.db
          .prepare(
            `SELECT * FROM mi_document_blocks WHERE extraction_id = ? AND block_id IN (${placeholders}) ORDER BY source_position ASC`
          )
          .all(chunk.extractionId, ...chunk.sourceBlockIds);
      }

      return {
        chunk,
        parentChunk: parentRow ? mapChunkRow(parentRow) : null,
        childChunks: childRows.map(mapChunkRow),
        sourceBlocks: blockRows.map((b: any) => ({
          blockId: String(b.block_id),
          extractionId: String(b.extraction_id),
          parentBlockId: b.parent_block_id ? String(b.parent_block_id) : null,
          blockType: String(b.block_type) as any,
          contentText: String(b.content_text ?? ''),
          contentJson: safeJsonParse<Record<string, unknown>>(b.content_json, {}),
          pageNumber: b.page_number !== null && b.page_number !== undefined ? Number(b.page_number) : null,
          sourcePosition: b.source_position !== null && b.source_position !== undefined ? Number(b.source_position) : null,
          boundingBox: b.bounding_box ? String(b.bounding_box) : null,
          confidence: Number(b.confidence ?? 1.0),
          metadata: safeJsonParse<Record<string, unknown>>(b.metadata, {}),
          createdAt: String(b.created_at),
        })),
      };
    }

    const chunkRes = await backend.db.executeQuery(`SELECT * FROM mi_chunks WHERE chunk_id = $1 LIMIT 1`, [chunkId]);
    chunkRow = chunkRes.rows[0];
    if (!chunkRow) return {chunk: null, parentChunk: null, childChunks: [], sourceBlocks: []};
    if (chunkRow.tenant_id !== tenantId) return {chunk: null, parentChunk: null, childChunks: [], sourceBlocks: [], forbidden: true};

    const chunk = mapChunkRow(chunkRow);
    const parentRes = chunk.parentChunkId
      ? await backend.db.executeQuery(`SELECT * FROM mi_chunks WHERE chunk_id = $1 AND tenant_id = $2 LIMIT 1`, [chunk.parentChunkId, tenantId])
      : {rows: []};
    const childRes = await backend.db.executeQuery(
      `SELECT * FROM mi_chunks WHERE parent_chunk_id = $1 AND tenant_id = $2 ORDER BY chunk_index ASC`,
      [chunk.chunkId, tenantId]
    );
    const blockRes = chunk.sourceBlockIds.length > 0
      ? await backend.db.executeQuery(
          `SELECT * FROM mi_document_blocks WHERE extraction_id = $1 AND block_id = ANY($2) ORDER BY source_position ASC`,
          [chunk.extractionId, chunk.sourceBlockIds]
        )
      : {rows: []};

    return {
      chunk,
      parentChunk: parentRes.rows[0] ? mapChunkRow(parentRes.rows[0]) : null,
      childChunks: childRes.rows.map(mapChunkRow),
      sourceBlocks: blockRes.rows.map((b: any) => ({
        blockId: String(b.block_id),
        extractionId: String(b.extraction_id),
        parentBlockId: b.parent_block_id ? String(b.parent_block_id) : null,
        blockType: String(b.block_type) as any,
        contentText: String(b.content_text ?? ''),
        contentJson: safeJsonParse<Record<string, unknown>>(b.content_json, {}),
        pageNumber: b.page_number !== null && b.page_number !== undefined ? Number(b.page_number) : null,
        sourcePosition: b.source_position !== null && b.source_position !== undefined ? Number(b.source_position) : null,
        boundingBox: b.bounding_box ? String(b.bounding_box) : null,
        confidence: Number(b.confidence ?? 1.0),
        metadata: safeJsonParse<Record<string, unknown>>(b.metadata, {}),
        createdAt: String(b.created_at),
      })),
    };
  }

  async getArtifactAndExtractionSummary(tenantId: string, artifactId: string, extractionId: string): Promise<{
    artifact: VaultArtifact | null;
    extraction: ExtractionRecord | null;
  }> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const art = backend.db
        .prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ? AND tenant_id = ? LIMIT 1`)
        .get(artifactId, tenantId) as any;
      const ext = backend.db
        .prepare(`SELECT * FROM mi_extractions WHERE extraction_id = ? AND tenant_id = ? LIMIT 1`)
        .get(extractionId, tenantId) as any;
      return {
        artifact: art
          ? {
              artifactId: String(art.artifact_id),
              tenantId: String(art.tenant_id),
              projectId: art.project_id ? String(art.project_id) : null,
              sourceType: String(art.source_type),
              sourceId: art.source_id ? String(art.source_id) : null,
              originalFilename: String(art.original_filename),
              sanitizedFilename: String(art.sanitized_filename),
              fileExtension: String(art.file_extension),
              fileCategory: String(art.file_category) as any,
              mimeType: String(art.mime_type),
              declaredMimeType: art.declared_mime_type ? String(art.declared_mime_type) : null,
              byteSize: Number(art.byte_size ?? 0),
              latestVersionNumber: Number(art.latest_version_number ?? 1),
              latestVersionId: String(art.latest_version_id),
              latestSha256: String(art.latest_sha256),
              processingStatus: 'not_processed',
              status: String(art.status) as any,
              metadata: safeJsonParse<Record<string, unknown>>(art.metadata_json, {}),
              createdByUserId: art.created_by_user_id ? String(art.created_by_user_id) : null,
              createdAt: String(art.created_at),
              updatedAt: String(art.updated_at),
              deletedAt: art.deleted_at ? String(art.deleted_at) : null,
            }
          : null,
        extraction: ext
          ? {
              extractionId: String(ext.extraction_id),
              tenantId: String(ext.tenant_id),
              artifactId: String(ext.artifact_id),
              artifactVersionId: String(ext.artifact_version_id),
              sourceSha256: String(ext.source_sha256),
              parserName: String(ext.parser_name),
              parserVersion: String(ext.parser_version),
              extractionVersion: Number(ext.extraction_version ?? 1),
              status: String(ext.status) as any,
              documentMetadata: safeJsonParse<Record<string, unknown>>(ext.document_metadata, {}),
              blockCount: Number(ext.block_count ?? 0),
              errorCode: ext.error_code ? String(ext.error_code) : null,
              errorMessage: ext.error_message ? String(ext.error_message) : null,
              createdAt: String(ext.created_at),
              completedAt: ext.completed_at ? String(ext.completed_at) : null,
            }
          : null,
      };
    }

    const artRes = await backend.db.executeQuery(
      `SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1 AND tenant_id = $2 LIMIT 1`,
      [artifactId, tenantId]
    );
    const extRes = await backend.db.executeQuery(
      `SELECT * FROM mi_extractions WHERE extraction_id = $1 AND tenant_id = $2 LIMIT 1`,
      [extractionId, tenantId]
    );
    const art = artRes.rows[0];
    const ext = extRes.rows[0];
    return {
      artifact: art
        ? {
            artifactId: String(art.artifact_id),
            tenantId: String(art.tenant_id),
            projectId: art.project_id ? String(art.project_id) : null,
            sourceType: String(art.source_type),
            sourceId: art.source_id ? String(art.source_id) : null,
            originalFilename: String(art.original_filename),
            sanitizedFilename: String(art.sanitized_filename),
            fileExtension: String(art.file_extension),
            fileCategory: String(art.file_category) as any,
            mimeType: String(art.mime_type),
            declaredMimeType: art.declared_mime_type ? String(art.declared_mime_type) : null,
            byteSize: Number(art.byte_size ?? 0),
            latestVersionNumber: Number(art.latest_version_number ?? 1),
            latestVersionId: String(art.latest_version_id),
            latestSha256: String(art.latest_sha256),
            processingStatus: 'not_processed',
            status: String(art.status) as any,
            metadata: safeJsonParse<Record<string, unknown>>(art.metadata_json, {}),
            createdByUserId: art.created_by_user_id ? String(art.created_by_user_id) : null,
            createdAt: String(art.created_at),
            updatedAt: String(art.updated_at),
            deletedAt: art.deleted_at ? String(art.deleted_at) : null,
          }
        : null,
      extraction: ext
        ? {
            extractionId: String(ext.extraction_id),
            tenantId: String(ext.tenant_id),
            artifactId: String(ext.artifact_id),
            artifactVersionId: String(ext.artifact_version_id),
            sourceSha256: String(ext.source_sha256),
            parserName: String(ext.parser_name),
            parserVersion: String(ext.parser_version),
            extractionVersion: Number(ext.extraction_version ?? 1),
            status: String(ext.status) as any,
            documentMetadata: safeJsonParse<Record<string, unknown>>(ext.document_metadata, {}),
            blockCount: Number(ext.block_count ?? 0),
            errorCode: ext.error_code ? String(ext.error_code) : null,
            errorMessage: ext.error_message ? String(ext.error_message) : null,
            createdAt: String(ext.created_at),
            completedAt: ext.completed_at ? String(ext.completed_at) : null,
          }
        : null,
    };
  }

  // ── Knowledge Graph CRUD ────────────────────────────────────────────────────

  async upsertEntity(input: {
    tenantId: string;
    canonicalName: string;
    normalizedName: string;
    entityType: string;
    alias?: string;
    attributes?: Record<string, unknown>;
    confidence: number;
    classification: ProvenanceClassification;
    reviewStatus?: GraphReviewStatus;
  }): Promise<KnowledgeEntity> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();

    if (backend.driver === 'sqlite') {
      const existing = backend.db
        .prepare(
          `SELECT * FROM mi_kg_entities WHERE tenant_id = ? AND entity_type = ? AND normalized_name = ? LIMIT 1`
        )
        .get(input.tenantId, input.entityType, input.normalizedName) as any;

      if (existing) {
        const entity = mapEntityRow(existing);
        const aliases = new Set(entity.aliases);
        if (input.alias && input.alias !== entity.canonicalName) aliases.add(input.alias);
        if (input.canonicalName !== entity.canonicalName) aliases.add(input.canonicalName);
        const mergedAttrs = {...entity.attributes, ...(input.attributes ?? {})};
        const nextConf = Math.max(entity.confidence, input.confidence);
        backend.db
          .prepare(
            `UPDATE mi_kg_entities SET aliases_json = ?, attributes_json = ?, confidence = ?, updated_at = ? WHERE entity_id = ?`
          )
          .run(JSON.stringify(Array.from(aliases)), JSON.stringify(mergedAttrs), nextConf, now, entity.entityId);
        return {
          ...entity,
          aliases: Array.from(aliases),
          attributes: mergedAttrs,
          confidence: nextConf,
          updatedAt: now,
        };
      }

      const entityId = `ent_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      const aliases = input.alias && input.alias !== input.canonicalName ? [input.alias] : [];
      backend.db
        .prepare(
          `INSERT INTO mi_kg_entities (
            entity_id, tenant_id, canonical_name, normalized_name, entity_type,
            aliases_json, attributes_json, confidence, classification, review_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entityId,
          input.tenantId,
          input.canonicalName,
          input.normalizedName,
          input.entityType,
          JSON.stringify(aliases),
          JSON.stringify(input.attributes ?? {}),
          input.confidence,
          input.classification,
          input.reviewStatus ?? 'unreviewed',
          now,
          now
        );
      return mapEntityRow(
        backend.db.prepare(`SELECT * FROM mi_kg_entities WHERE entity_id = ?`).get(entityId)
      );
    }

    const existingRes = await backend.db.executeQuery(
      `SELECT * FROM mi_kg_entities WHERE tenant_id = $1 AND entity_type = $2 AND normalized_name = $3 LIMIT 1`,
      [input.tenantId, input.entityType, input.normalizedName]
    );
    const existing = existingRes.rows[0];
    if (existing) {
      const entity = mapEntityRow(existing);
      const aliases = new Set(entity.aliases);
      if (input.alias && input.alias !== entity.canonicalName) aliases.add(input.alias);
      if (input.canonicalName !== entity.canonicalName) aliases.add(input.canonicalName);
      const mergedAttrs = {...entity.attributes, ...(input.attributes ?? {})};
      const nextConf = Math.max(entity.confidence, input.confidence);
      await backend.db.executeQuery(
        `UPDATE mi_kg_entities SET aliases_json = $1, attributes_json = $2, confidence = $3, updated_at = $4 WHERE entity_id = $5`,
        [JSON.stringify(Array.from(aliases)), JSON.stringify(mergedAttrs), nextConf, now, entity.entityId]
      );
      return {
        ...entity,
        aliases: Array.from(aliases),
        attributes: mergedAttrs,
        confidence: nextConf,
        updatedAt: now,
      };
    }

    const entityId = `ent_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const aliases = input.alias && input.alias !== input.canonicalName ? [input.alias] : [];
    await backend.db.executeQuery(
      `INSERT INTO mi_kg_entities (
        entity_id, tenant_id, canonical_name, normalized_name, entity_type,
        aliases_json, attributes_json, confidence, classification, review_status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        entityId,
        input.tenantId,
        input.canonicalName,
        input.normalizedName,
        input.entityType,
        JSON.stringify(aliases),
        JSON.stringify(input.attributes ?? {}),
        input.confidence,
        input.classification,
        input.reviewStatus ?? 'unreviewed',
        now,
        now,
      ]
    );
    const inserted = await backend.db.executeQuery(`SELECT * FROM mi_kg_entities WHERE entity_id = $1`, [entityId]);
    return mapEntityRow(inserted.rows[0]);
  }

  async replaceEdgesForExtraction(
    tenantId: string,
    extractionId: string,
    edges: Array<Omit<KnowledgeEdge, 'edgeId' | 'createdAt' | 'reviewedByUserId' | 'reviewedAt'>>
  ): Promise<KnowledgeEdge[]> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(`DELETE FROM mi_kg_edges WHERE tenant_id = ? AND extraction_id = ?`).run(tenantId, extractionId);
        const stmt = db.prepare(
          `INSERT INTO mi_kg_edges (
            edge_id, tenant_id, source_entity_id, target_entity_id, relation_type,
            artifact_id, artifact_version_id, extraction_id, chunk_id, block_id,
            source_quote, confidence, classification, review_status, metadata_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const e of edges) {
          const edgeId = `edg_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
          stmt.run(
            edgeId,
            e.tenantId,
            e.sourceEntityId,
            e.targetEntityId,
            e.relationType,
            e.artifactId,
            e.artifactVersionId,
            e.extractionId,
            e.chunkId,
            e.blockId,
            e.sourceQuote,
            e.confidence,
            e.classification,
            e.reviewStatus,
            JSON.stringify(e.metadata),
            now
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return db
        .prepare(`SELECT * FROM mi_kg_edges WHERE tenant_id = ? AND extraction_id = ?`)
        .all(tenantId, extractionId)
        .map(mapEdgeRow);
    }

    await backend.db.runInTransaction(async () => {
      await backend.db.executeQuery(`DELETE FROM mi_kg_edges WHERE tenant_id = $1 AND extraction_id = $2`, [
        tenantId,
        extractionId,
      ]);
      for (const e of edges) {
        const edgeId = `edg_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
        await backend.db.executeQuery(
          `INSERT INTO mi_kg_edges (
            edge_id, tenant_id, source_entity_id, target_entity_id, relation_type,
            artifact_id, artifact_version_id, extraction_id, chunk_id, block_id,
            source_quote, confidence, classification, review_status, metadata_json, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [
            edgeId,
            e.tenantId,
            e.sourceEntityId,
            e.targetEntityId,
            e.relationType,
            e.artifactId,
            e.artifactVersionId,
            e.extractionId,
            e.chunkId,
            e.blockId,
            e.sourceQuote,
            e.confidence,
            e.classification,
            e.reviewStatus,
            JSON.stringify(e.metadata),
            now,
          ]
        );
      }
    });
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_kg_edges WHERE tenant_id = $1 AND extraction_id = $2`,
      [tenantId, extractionId]
    );
    return res.rows.map(mapEdgeRow);
  }

  async searchEntities(tenantId: string, query?: string, limit = 50): Promise<KnowledgeEntity[]> {
    const backend = this.resolveBackend();
    const l = Math.max(1, Math.min(200, limit));
    const q = query?.trim().toLowerCase() ?? '';
    if (backend.driver === 'sqlite') {
      const rows = q
        ? backend.db
            .prepare(
              `SELECT * FROM mi_kg_entities
               WHERE tenant_id = ? AND (LOWER(canonical_name) LIKE ? OR LOWER(normalized_name) LIKE ? OR LOWER(aliases_json) LIKE ?)
               ORDER BY confidence DESC, updated_at DESC LIMIT ?`
            )
            .all(tenantId, `%${q}%`, `%${q}%`, `%${q}%`, l)
        : backend.db
            .prepare(`SELECT * FROM mi_kg_entities WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT ?`)
            .all(tenantId, l);
      return rows.map(mapEntityRow);
    }

    const res = q
      ? await backend.db.executeQuery(
          `SELECT * FROM mi_kg_entities
           WHERE tenant_id = $1 AND (LOWER(canonical_name) LIKE $2 OR LOWER(normalized_name) LIKE $2 OR LOWER(aliases_json) LIKE $2)
           ORDER BY confidence DESC, updated_at DESC LIMIT $3`,
          [tenantId, `%${q}%`, l]
        )
      : await backend.db.executeQuery(
          `SELECT * FROM mi_kg_entities WHERE tenant_id = $1 ORDER BY updated_at DESC LIMIT $2`,
          [tenantId, l]
        );
    return res.rows.map(mapEntityRow);
  }

  async getEntityWithEdges(tenantId: string, entityId: string): Promise<{
    entity: KnowledgeEntity | null;
    edges: KnowledgeEdge[];
    connectedEntities: KnowledgeEntity[];
    forbidden?: boolean;
  }> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const entRow = backend.db.prepare(`SELECT * FROM mi_kg_entities WHERE entity_id = ? LIMIT 1`).get(entityId) as any;
      if (!entRow) return {entity: null, edges: [], connectedEntities: []};
      if (entRow.tenant_id !== tenantId) return {entity: null, edges: [], connectedEntities: [], forbidden: true};
      const edgeRows = backend.db
        .prepare(
          `SELECT * FROM mi_kg_edges WHERE tenant_id = ? AND (source_entity_id = ? OR target_entity_id = ?) ORDER BY created_at DESC`
        )
        .all(tenantId, entityId, entityId);
      const edges = edgeRows.map(mapEdgeRow);
      const neighborIds = Array.from(
        new Set(edges.flatMap((e) => [e.sourceEntityId, e.targetEntityId]).filter((id) => id !== entityId))
      );
      const connectedEntities =
        neighborIds.length > 0
          ? backend.db
              .prepare(`SELECT * FROM mi_kg_entities WHERE tenant_id = ? AND entity_id IN (${neighborIds.map(() => '?').join(', ')})`)
              .all(tenantId, ...neighborIds)
              .map(mapEntityRow)
          : [];
      return {entity: mapEntityRow(entRow), edges, connectedEntities};
    }

    const entRes = await backend.db.executeQuery(`SELECT * FROM mi_kg_entities WHERE entity_id = $1 LIMIT 1`, [entityId]);
    const entRow = entRes.rows[0];
    if (!entRow) return {entity: null, edges: [], connectedEntities: []};
    if (entRow.tenant_id !== tenantId) return {entity: null, edges: [], connectedEntities: [], forbidden: true};
    const edgeRes = await backend.db.executeQuery(
      `SELECT * FROM mi_kg_edges WHERE tenant_id = $1 AND (source_entity_id = $2 OR target_entity_id = $2) ORDER BY created_at DESC`,
      [tenantId, entityId]
    );
    const edges = edgeRes.rows.map(mapEdgeRow);
    const neighborIds = Array.from(
      new Set(edges.flatMap((e) => [e.sourceEntityId, e.targetEntityId]).filter((id) => id !== entityId))
    );
    const connectedRes =
      neighborIds.length > 0
        ? await backend.db.executeQuery(
            `SELECT * FROM mi_kg_entities WHERE tenant_id = $1 AND entity_id = ANY($2)`,
            [tenantId, neighborIds]
          )
        : {rows: []};
    return {
      entity: mapEntityRow(entRow),
      edges,
      connectedEntities: connectedRes.rows.map(mapEntityRow),
    };
  }

  async reviewEdge(input: {
    tenantId: string;
    edgeId: string;
    decision: 'confirmed' | 'rejected';
    reviewerUserId: string | null;
  }): Promise<{edge: KnowledgeEdge | null; forbidden?: boolean}> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();
    const nextClassification: ProvenanceClassification | null =
      input.decision === 'confirmed' ? 'HUMAN_CONFIRMED' : null;

    if (backend.driver === 'sqlite') {
      const existing = backend.db.prepare(`SELECT * FROM mi_kg_edges WHERE edge_id = ? LIMIT 1`).get(input.edgeId) as any;
      if (!existing) return {edge: null};
      if (existing.tenant_id !== input.tenantId) return {edge: null, forbidden: true};
      const meta = safeJsonParse<Record<string, unknown>>(existing.metadata_json, {});
      if (!meta.originalClassification) {
        meta.originalClassification = existing.classification;
      }
      backend.db
        .prepare(
          `UPDATE mi_kg_edges
           SET review_status = ?, classification = COALESCE(?, classification), reviewed_by_user_id = ?, reviewed_at = ?, metadata_json = ?
           WHERE edge_id = ?`
        )
        .run(
          input.decision,
          nextClassification,
          input.reviewerUserId,
          now,
          JSON.stringify(meta),
          input.edgeId
        );
      return {edge: mapEdgeRow(backend.db.prepare(`SELECT * FROM mi_kg_edges WHERE edge_id = ?`).get(input.edgeId))};
    }

    const res = await backend.db.executeQuery(`SELECT * FROM mi_kg_edges WHERE edge_id = $1 LIMIT 1`, [input.edgeId]);
    const existing = res.rows[0];
    if (!existing) return {edge: null};
    if (existing.tenant_id !== input.tenantId) return {edge: null, forbidden: true};
    const meta = safeJsonParse<Record<string, unknown>>(existing.metadata_json, {});
    if (!meta.originalClassification) {
      meta.originalClassification = existing.classification;
    }
    await backend.db.executeQuery(
      `UPDATE mi_kg_edges
       SET review_status = $1, classification = COALESCE($2, classification), reviewed_by_user_id = $3, reviewed_at = $4, metadata_json = $5
       WHERE edge_id = $6`,
      [input.decision, nextClassification, input.reviewerUserId, now, JSON.stringify(meta), input.edgeId]
    );
    const updated = await backend.db.executeQuery(`SELECT * FROM mi_kg_edges WHERE edge_id = $1`, [input.edgeId]);
    return {edge: mapEdgeRow(updated.rows[0])};
  }

  // ── Indexing Jobs CRUD ──────────────────────────────────────────────────────

  async createIndexingJob(input: {
    tenantId: string;
    artifactId: string;
    artifactVersionId?: string | null;
    extractionId?: string | null;
  }): Promise<IndexingJobRecord> {
    const backend = this.resolveBackend();
    const jobId = `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const now = new Date().toISOString();

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_indexing_jobs (
            job_id, tenant_id, artifact_id, artifact_version_id, extraction_id, status, stage, created_at
          ) VALUES (?, ?, ?, ?, ?, 'queued', 'queued', ?)`
        )
        .run(jobId, input.tenantId, input.artifactId, input.artifactVersionId ?? null, input.extractionId ?? null, now);
      return mapJobRow(backend.db.prepare(`SELECT * FROM mi_indexing_jobs WHERE job_id = ?`).get(jobId));
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_indexing_jobs (
        job_id, tenant_id, artifact_id, artifact_version_id, extraction_id, status, stage, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'queued', 'queued', $6)`,
      [jobId, input.tenantId, input.artifactId, input.artifactVersionId ?? null, input.extractionId ?? null, now]
    );
    const res = await backend.db.executeQuery(`SELECT * FROM mi_indexing_jobs WHERE job_id = $1`, [jobId]);
    return mapJobRow(res.rows[0]);
  }

  async updateIndexingJob(
    jobId: string,
    patch: Partial<Omit<IndexingJobRecord, 'jobId' | 'tenantId' | 'artifactId' | 'createdAt'>>
  ): Promise<IndexingJobRecord | null> {
    const backend = this.resolveBackend();
    const existing = await this.getIndexingJobInternal(jobId);
    if (!existing) return null;

    const next: IndexingJobRecord = {
      ...existing,
      ...patch,
    };

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `UPDATE mi_indexing_jobs SET
            artifact_version_id = ?, extraction_id = ?, status = ?, stage = ?,
            chunks_total = ?, chunks_reused = ?, chunks_created = ?,
            embeddings_queued = ?, embeddings_completed = ?, embeddings_reused = ?, embeddings_failed = ?,
            entities_extracted = ?, edges_extracted = ?, retry_count = ?, estimated_cost_usd = ?,
            error_code = ?, error_message = ?, started_at = ?, completed_at = ?
           WHERE job_id = ?`
        )
        .run(
          next.artifactVersionId,
          next.extractionId,
          next.status,
          next.stage,
          next.chunksTotal,
          next.chunksReused,
          next.chunksCreated,
          next.embeddingsQueued,
          next.embeddingsCompleted,
          next.embeddingsReused,
          next.embeddingsFailed,
          next.entitiesExtracted,
          next.edgesExtracted,
          next.retryCount,
          next.estimatedCostUsd,
          next.errorCode,
          next.errorMessage,
          next.startedAt,
          next.completedAt,
          jobId
        );
      return mapJobRow(backend.db.prepare(`SELECT * FROM mi_indexing_jobs WHERE job_id = ?`).get(jobId));
    }

    await backend.db.executeQuery(
      `UPDATE mi_indexing_jobs SET
        artifact_version_id = $1, extraction_id = $2, status = $3, stage = $4,
        chunks_total = $5, chunks_reused = $6, chunks_created = $7,
        embeddings_queued = $8, embeddings_completed = $9, embeddings_reused = $10, embeddings_failed = $11,
        entities_extracted = $12, edges_extracted = $13, retry_count = $14, estimated_cost_usd = $15,
        error_code = $16, error_message = $17, started_at = $18, completed_at = $19
       WHERE job_id = $20`,
      [
        next.artifactVersionId,
        next.extractionId,
        next.status,
        next.stage,
        next.chunksTotal,
        next.chunksReused,
        next.chunksCreated,
        next.embeddingsQueued,
        next.embeddingsCompleted,
        next.embeddingsReused,
        next.embeddingsFailed,
        next.entitiesExtracted,
        next.edgesExtracted,
        next.retryCount,
        next.estimatedCostUsd,
        next.errorCode,
        next.errorMessage,
        next.startedAt,
        next.completedAt,
        jobId,
      ]
    );
    const res = await backend.db.executeQuery(`SELECT * FROM mi_indexing_jobs WHERE job_id = $1`, [jobId]);
    return res.rows[0] ? mapJobRow(res.rows[0]) : null;
  }

  private async getIndexingJobInternal(jobId: string): Promise<IndexingJobRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db.prepare(`SELECT * FROM mi_indexing_jobs WHERE job_id = ? LIMIT 1`).get(jobId);
      return row ? mapJobRow(row) : null;
    }
    const res = await backend.db.executeQuery(`SELECT * FROM mi_indexing_jobs WHERE job_id = $1 LIMIT 1`, [jobId]);
    return res.rows[0] ? mapJobRow(res.rows[0]) : null;
  }

  async getIndexingJob(tenantId: string, jobId: string): Promise<{job: IndexingJobRecord | null; forbidden?: boolean}> {
    const job = await this.getIndexingJobInternal(jobId);
    if (!job) return {job: null};
    if (job.tenantId !== tenantId) return {job: null, forbidden: true};
    return {job};
  }

  async listIndexingJobs(tenantId: string, artifactId?: string, limit = 50): Promise<IndexingJobRecord[]> {
    const backend = this.resolveBackend();
    const l = Math.max(1, Math.min(200, limit));
    if (backend.driver === 'sqlite') {
      const rows = artifactId
        ? backend.db
            .prepare(`SELECT * FROM mi_indexing_jobs WHERE tenant_id = ? AND artifact_id = ? ORDER BY created_at DESC LIMIT ?`)
            .all(tenantId, artifactId, l)
        : backend.db
            .prepare(`SELECT * FROM mi_indexing_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`)
            .all(tenantId, l);
      return rows.map(mapJobRow);
    }

    const res = artifactId
      ? await backend.db.executeQuery(
          `SELECT * FROM mi_indexing_jobs WHERE tenant_id = $1 AND artifact_id = $2 ORDER BY created_at DESC LIMIT $3`,
          [tenantId, artifactId, l]
        )
      : await backend.db.executeQuery(
          `SELECT * FROM mi_indexing_jobs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2`,
          [tenantId, l]
        );
    return res.rows.map(mapJobRow);
  }

  async findRunningJobForArtifactVersion(tenantId: string, artifactId: string, artifactVersionId: string): Promise<IndexingJobRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT * FROM mi_indexing_jobs
           WHERE tenant_id = ? AND artifact_id = ? AND artifact_version_id = ? AND status IN ('queued', 'running')
           LIMIT 1`
        )
        .get(tenantId, artifactId, artifactVersionId);
      return row ? mapJobRow(row) : null;
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_indexing_jobs
       WHERE tenant_id = $1 AND artifact_id = $2 AND artifact_version_id = $3 AND status IN ('queued', 'running')
       LIMIT 1`,
      [tenantId, artifactId, artifactVersionId]
    );
    return res.rows[0] ? mapJobRow(res.rows[0]) : null;
  }

  async getStatusSummary(tenantId: string): Promise<{
    activeChunks: number;
    historicalChunks: number;
    indexedArtifacts: number;
    completedEmbeddings: number;
    failedEmbeddings: number;
    entitiesCount: number;
    edgesCount: number;
    recentJobs: IndexingJobRecord[];
  }> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const chunkStats = backend.db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) as active_cnt,
             COALESCE(SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END), 0) as hist_cnt,
             COUNT(DISTINCT CASE WHEN is_active = 1 THEN artifact_id ELSE NULL END) as art_cnt
           FROM mi_chunks WHERE tenant_id = ?`
        )
        .get(tenantId) as any;
      const embStats = backend.db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) as ok_cnt,
             COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) as fail_cnt
           FROM mi_chunk_embeddings WHERE tenant_id = ?`
        )
        .get(tenantId) as any;
      const entCnt = (
        backend.db.prepare(`SELECT COUNT(*) as cnt FROM mi_kg_entities WHERE tenant_id = ?`).get(tenantId) as any
      )?.cnt ?? 0;
      const edgCnt = (
        backend.db.prepare(`SELECT COUNT(*) as cnt FROM mi_kg_edges WHERE tenant_id = ?`).get(tenantId) as any
      )?.cnt ?? 0;
      const recentJobs = await this.listIndexingJobs(tenantId, undefined, 10);
      return {
        activeChunks: Number(chunkStats?.active_cnt ?? 0),
        historicalChunks: Number(chunkStats?.hist_cnt ?? 0),
        indexedArtifacts: Number(chunkStats?.art_cnt ?? 0),
        completedEmbeddings: Number(embStats?.ok_cnt ?? 0),
        failedEmbeddings: Number(embStats?.fail_cnt ?? 0),
        entitiesCount: Number(entCnt),
        edgesCount: Number(edgCnt),
        recentJobs,
      };
    }

    const chunkStatsRes = await backend.db.executeQuery(
      `SELECT
         COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) as active_cnt,
         COALESCE(SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END), 0) as hist_cnt,
         COUNT(DISTINCT CASE WHEN is_active = 1 THEN artifact_id ELSE NULL END) as art_cnt
       FROM mi_chunks WHERE tenant_id = $1`,
      [tenantId]
    );
    const embStatsRes = await backend.db.executeQuery(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) as ok_cnt,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) as fail_cnt
       FROM mi_chunk_embeddings WHERE tenant_id = $1`,
      [tenantId]
    );
    const entRes = await backend.db.executeQuery(`SELECT COUNT(*) as cnt FROM mi_kg_entities WHERE tenant_id = $1`, [tenantId]);
    const edgRes = await backend.db.executeQuery(`SELECT COUNT(*) as cnt FROM mi_kg_edges WHERE tenant_id = $1`, [tenantId]);
    const recentJobs = await this.listIndexingJobs(tenantId, undefined, 10);

    return {
      activeChunks: Number(chunkStatsRes.rows[0]?.active_cnt ?? 0),
      historicalChunks: Number(chunkStatsRes.rows[0]?.hist_cnt ?? 0),
      indexedArtifacts: Number(chunkStatsRes.rows[0]?.art_cnt ?? 0),
      completedEmbeddings: Number(embStatsRes.rows[0]?.ok_cnt ?? 0),
      failedEmbeddings: Number(embStatsRes.rows[0]?.fail_cnt ?? 0),
      entitiesCount: Number(entRes.rows[0]?.cnt ?? 0),
      edgesCount: Number(edgRes.rows[0]?.cnt ?? 0),
      recentJobs,
    };
  }

  // ── Phase 4 Lineage & Retrieval Run History ─────────────────────────────────

  async getArtifactVersionSha256Map(
    tenantId: string,
    versionIds: string[]
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const uniqueIds = Array.from(new Set(versionIds.filter(Boolean)));
    if (uniqueIds.length === 0) return out;

    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const ph = uniqueIds.map(() => '?').join(', ');
      const rows = backend.db
        .prepare(
          `SELECT version_id, sha256 FROM mi_artifact_versions
           WHERE tenant_id = ? AND version_id IN (${ph})`
        )
        .all(tenantId, ...uniqueIds) as any[];
      for (const r of rows) {
        out.set(String(r.version_id), String(r.sha256));
      }
      return out;
    }

    const res = await backend.db.executeQuery(
      `SELECT version_id, sha256 FROM mi_artifact_versions
       WHERE tenant_id = $1 AND version_id = ANY($2)`,
      [tenantId, uniqueIds]
    );
    for (const r of res.rows) {
      out.set(String(r.version_id), String(r.sha256));
    }
    return out;
  }

  async saveRetrievalRun(run: RetrievalRunRecord): Promise<void> {
    const backend = this.resolveBackend();
    const spaceIdsJson = JSON.stringify(run.spaceIds);
    const evidenceIdsJson = JSON.stringify(run.evidenceIds);
    const resultsSummaryJson = JSON.stringify(run.resultsSummary);

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_retrieval_runs (
            retrieval_id, tenant_id, project_id, actor_type, actor_id, space_ids_json,
            query_text, query_normalized, mode_requested, mode_used, top_k,
            candidate_count, result_count, cache_hit, reranker_used,
            embedding_available, degraded_to_lexical,
            latency_ms, embedding_latency_ms, reranking_latency_ms,
            evidence_ids_json, results_summary_json, error_code, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          run.retrievalId,
          run.tenantId,
          run.projectId ?? null,
          run.actorType,
          run.actorId,
          spaceIdsJson,
          run.queryText,
          run.queryNormalized,
          run.modeRequested,
          run.modeUsed,
          run.topK,
          run.candidateCount,
          run.resultCount,
          run.cacheHit ? 1 : 0,
          run.rerankerUsed ?? null,
          run.embeddingAvailable ? 1 : 0,
          run.degradedToLexical ? 1 : 0,
          run.latencyMs,
          run.embeddingLatencyMs,
          run.rerankingLatencyMs,
          evidenceIdsJson,
          resultsSummaryJson,
          run.errorCode ?? null,
          run.createdAt
        );
      return;
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_retrieval_runs (
        retrieval_id, tenant_id, project_id, actor_type, actor_id, space_ids_json,
        query_text, query_normalized, mode_requested, mode_used, top_k,
        candidate_count, result_count, cache_hit, reranker_used,
        embedding_available, degraded_to_lexical,
        latency_ms, embedding_latency_ms, reranking_latency_ms,
        evidence_ids_json, results_summary_json, error_code, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
      [
        run.retrievalId,
        run.tenantId,
        run.projectId ?? null,
        run.actorType,
        run.actorId,
        spaceIdsJson,
        run.queryText,
        run.queryNormalized,
        run.modeRequested,
        run.modeUsed,
        run.topK,
        run.candidateCount,
        run.resultCount,
        run.cacheHit ? 1 : 0,
        run.rerankerUsed ?? null,
        run.embeddingAvailable ? 1 : 0,
        run.degradedToLexical ? 1 : 0,
        run.latencyMs,
        run.embeddingLatencyMs,
        run.rerankingLatencyMs,
        evidenceIdsJson,
        resultsSummaryJson,
        run.errorCode ?? null,
        run.createdAt,
      ]
    );
  }

  async listRetrievalRuns(
    tenantId: string,
    options: {limit?: number; offset?: number; actorId?: string | null} = {}
  ): Promise<{runs: RetrievalRunRecord[]; total: number}> {
    const backend = this.resolveBackend();
    const limit = Math.max(1, Math.min(100, options.limit ?? 25));
    const offset = Math.max(0, options.offset ?? 0);

    if (backend.driver === 'sqlite') {
      const countRow = options.actorId
        ? (backend.db
            .prepare(`SELECT COUNT(*) as cnt FROM mi_retrieval_runs WHERE tenant_id = ? AND actor_id = ?`)
            .get(tenantId, options.actorId) as any)
        : (backend.db
            .prepare(`SELECT COUNT(*) as cnt FROM mi_retrieval_runs WHERE tenant_id = ?`)
            .get(tenantId) as any);
      const rows = options.actorId
        ? backend.db
            .prepare(
              `SELECT * FROM mi_retrieval_runs WHERE tenant_id = ? AND actor_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`
            )
            .all(tenantId, options.actorId, limit, offset)
        : backend.db
            .prepare(
              `SELECT * FROM mi_retrieval_runs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`
            )
            .all(tenantId, limit, offset);
      return {
        runs: rows.map(mapRetrievalRunRow),
        total: Number(countRow?.cnt ?? 0),
      };
    }

    const countRes = options.actorId
      ? await backend.db.executeQuery(
          `SELECT COUNT(*) as cnt FROM mi_retrieval_runs WHERE tenant_id = $1 AND actor_id = $2`,
          [tenantId, options.actorId]
        )
      : await backend.db.executeQuery(
          `SELECT COUNT(*) as cnt FROM mi_retrieval_runs WHERE tenant_id = $1`,
          [tenantId]
        );
    const rowsRes = options.actorId
      ? await backend.db.executeQuery(
          `SELECT * FROM mi_retrieval_runs WHERE tenant_id = $1 AND actor_id = $2 ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
          [tenantId, options.actorId, limit, offset]
        )
      : await backend.db.executeQuery(
          `SELECT * FROM mi_retrieval_runs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
          [tenantId, limit, offset]
        );
    return {
      runs: rowsRes.rows.map(mapRetrievalRunRow),
      total: Number(countRes.rows[0]?.cnt ?? 0),
    };
  }

  async getRetrievalRunById(
    tenantId: string,
    retrievalId: string
  ): Promise<{run: RetrievalRunRecord | null; forbidden?: boolean}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT * FROM mi_retrieval_runs WHERE retrieval_id = ? LIMIT 1`)
        .get(retrievalId) as any;
      if (!row) return {run: null};
      if (String(row.tenant_id) !== tenantId) return {run: null, forbidden: true};
      return {run: mapRetrievalRunRow(row)};
    }

    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_retrieval_runs WHERE retrieval_id = $1 LIMIT 1`,
      [retrievalId]
    );
    const row = res.rows[0];
    if (!row) return {run: null};
    if (String(row.tenant_id) !== tenantId) return {run: null, forbidden: true};
    return {run: mapRetrievalRunRow(row)};
  }
}

function mapRetrievalRunRow(r: any): RetrievalRunRecord {
  return {
    retrievalId: String(r.retrieval_id),
    tenantId: String(r.tenant_id),
    projectId: r.project_id ? String(r.project_id) : null,
    actorType: String(r.actor_type) as RetrievalRunRecord['actorType'],
    actorId: String(r.actor_id),
    spaceIds: safeJsonParse<string[]>(r.space_ids_json, []),
    queryText: String(r.query_text ?? ''),
    queryNormalized: String(r.query_normalized ?? ''),
    modeRequested: String(r.mode_requested) as RetrievalRunRecord['modeRequested'],
    modeUsed: String(r.mode_used ?? ''),
    topK: Number(r.top_k ?? 10),
    candidateCount: Number(r.candidate_count ?? 0),
    resultCount: Number(r.result_count ?? 0),
    cacheHit: Number(r.cache_hit ?? 0) === 1,
    rerankerUsed: r.reranker_used ? String(r.reranker_used) : null,
    embeddingAvailable: Number(r.embedding_available ?? 0) === 1,
    degradedToLexical: Number(r.degraded_to_lexical ?? 0) === 1,
    latencyMs: Number(r.latency_ms ?? 0),
    embeddingLatencyMs: Number(r.embedding_latency_ms ?? 0),
    rerankingLatencyMs: Number(r.reranking_latency_ms ?? 0),
    evidenceIds: safeJsonParse<string[]>(r.evidence_ids_json, []),
    resultsSummary: safeJsonParse<RetrievalRunRecord['resultsSummary']>(r.results_summary_json, []),
    errorCode: r.error_code ? String(r.error_code) : null,
    createdAt: String(r.created_at),
  };
}
