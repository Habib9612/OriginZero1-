/**
 * OriginZero Model Intelligence — Extraction Dual-Driver Store (SQLite & PostgreSQL).
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {DocumentBlock, ExtractionRecord, ExtractionStatus} from './types.ts';

export const SQLITE_EXTRACTION_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_extractions (
  extraction_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  source_sha256 TEXT NOT NULL,
  parser_name TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  extraction_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued',
  document_metadata TEXT NOT NULL DEFAULT '{}',
  block_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_extractions_tenant_artifact
  ON mi_extractions(tenant_id, artifact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_extractions_version_parser
  ON mi_extractions(artifact_version_id, parser_name, parser_version);
CREATE INDEX IF NOT EXISTS idx_mi_extractions_sha256
  ON mi_extractions(source_sha256);

CREATE TABLE IF NOT EXISTS mi_document_blocks (
  block_id TEXT PRIMARY KEY,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  parent_block_id TEXT,
  block_type TEXT NOT NULL,
  content_text TEXT NOT NULL DEFAULT '',
  content_json TEXT NOT NULL DEFAULT '{}',
  page_number INTEGER,
  source_position INTEGER,
  bounding_box TEXT,
  confidence REAL NOT NULL DEFAULT 1.0,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_document_blocks_extraction
  ON mi_document_blocks(extraction_id, page_number, source_position);
CREATE INDEX IF NOT EXISTS idx_mi_document_blocks_parent
  ON mi_document_blocks(parent_block_id);
CREATE INDEX IF NOT EXISTS idx_mi_document_blocks_type
  ON mi_document_blocks(extraction_id, block_type);
`;

export const SQLITE_EXTRACTION_DOWN_SQL = `
DROP TABLE IF EXISTS mi_document_blocks;
DROP TABLE IF EXISTS mi_extractions;
`;

export function applySqliteExtractionSchema(db: DatabaseSync): void {
  db.exec(SQLITE_EXTRACTION_UP_SQL);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapExtractionRow(row: any): ExtractionRecord {
  return {
    extractionId: String(row.extraction_id),
    tenantId: String(row.tenant_id),
    artifactId: String(row.artifact_id),
    artifactVersionId: String(row.artifact_version_id),
    sourceSha256: String(row.source_sha256),
    parserName: String(row.parser_name),
    parserVersion: String(row.parser_version),
    extractionVersion: Number(row.extraction_version ?? 1),
    status: String(row.status) as ExtractionStatus,
    documentMetadata: safeJsonParse<Record<string, unknown>>(row.document_metadata, {}),
    blockCount: Number(row.block_count ?? 0),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

function mapBlockRow(row: any): DocumentBlock {
  return {
    blockId: String(row.block_id),
    extractionId: String(row.extraction_id),
    parentBlockId: row.parent_block_id ? String(row.parent_block_id) : null,
    blockType: String(row.block_type) as any,
    contentText: String(row.content_text ?? ''),
    contentJson: safeJsonParse<Record<string, unknown>>(row.content_json, {}),
    pageNumber: row.page_number !== null && row.page_number !== undefined ? Number(row.page_number) : null,
    sourcePosition: row.source_position !== null && row.source_position !== undefined ? Number(row.source_position) : null,
    boundingBox: row.bounding_box ? String(row.bounding_box) : null,
    confidence: Number(row.confidence ?? 1.0),
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata, {}),
    createdAt: String(row.created_at),
  };
}

export class ExtractionStore {
  private readonly injectedSqlite?: DatabaseSync;
  private readonly injectedPg?: PostgresDatabaseAdapter;
  private initializedSqliteConnections = new WeakSet<DatabaseSync>();

  constructor(opts: {sqlite?: DatabaseSync; pg?: PostgresDatabaseAdapter} = {}) {
    this.injectedSqlite = opts.sqlite;
    this.injectedPg = opts.pg;
  }

  private resolveBackend():
    | {driver: 'sqlite'; db: DatabaseSync}
    | {driver: 'postgres'; db: PostgresDatabaseAdapter} {
    if (this.injectedPg) {
      return {driver: 'postgres', db: this.injectedPg};
    }
    if (this.injectedSqlite) {
      if (!this.initializedSqliteConnections.has(this.injectedSqlite)) {
        applySqliteExtractionSchema(this.injectedSqlite);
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
      applySqliteExtractionSchema(sqlite);
      this.initializedSqliteConnections.add(sqlite);
    }
    return {driver: 'sqlite', db: sqlite};
  }

  async saveExtractionResult(input: {
    tenantId: string;
    artifactId: string;
    artifactVersionId: string;
    sourceSha256: string;
    parserName: string;
    parserVersion: string;
    status: ExtractionStatus;
    documentMetadata?: Record<string, unknown>;
    blocks: Array<Omit<DocumentBlock, 'extractionId' | 'createdAt'>>;
    errorCode?: string | null;
    errorMessage?: string | null;
  }): Promise<{extraction: ExtractionRecord; blocks: DocumentBlock[]}> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();
    const extractionId = `ext_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const docMetaJson = JSON.stringify(input.documentMetadata ?? {});
    const blockCount = input.blocks.length;

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        // Determine previous extraction version number
        const prevLatest = db
          .prepare(
            `SELECT MAX(extraction_version) as max_ver FROM mi_extractions WHERE artifact_id = ? AND tenant_id = ?`
          )
          .get(input.artifactId, input.tenantId) as {max_ver?: number};
        const extractionVersion = Number(prevLatest?.max_ver ?? 0) + 1;

        db.prepare(
          `INSERT INTO mi_extractions (
            extraction_id, tenant_id, artifact_id, artifact_version_id, source_sha256,
            parser_name, parser_version, extraction_version, status, document_metadata,
            block_count, error_code, error_message, created_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          extractionId,
          input.tenantId,
          input.artifactId,
          input.artifactVersionId,
          input.sourceSha256,
          input.parserName,
          input.parserVersion,
          extractionVersion,
          input.status,
          docMetaJson,
          blockCount,
          input.errorCode ?? null,
          input.errorMessage ?? null,
          now,
          input.status === 'extracted' ? now : null
        );

        const insertBlockStmt = db.prepare(
          `INSERT INTO mi_document_blocks (
            block_id, extraction_id, parent_block_id, block_type, content_text,
            content_json, page_number, source_position, bounding_box, confidence, metadata, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const b of input.blocks) {
          insertBlockStmt.run(
            b.blockId,
            extractionId,
            b.parentBlockId ?? null,
            b.blockType,
            b.contentText ?? '',
            JSON.stringify(b.contentJson ?? {}),
            b.pageNumber ?? null,
            b.sourcePosition ?? null,
            b.boundingBox ?? null,
            b.confidence ?? 1.0,
            JSON.stringify(b.metadata ?? {}),
            now
          );
        }

        const extraction = mapExtractionRow(
          db.prepare(`SELECT * FROM mi_extractions WHERE extraction_id = ?`).get(extractionId)
        );
        const rows = db
          .prepare(`SELECT * FROM mi_document_blocks WHERE extraction_id = ? ORDER BY source_position ASC`)
          .all(extractionId);
        const savedBlocks = rows.map(mapBlockRow);

        db.exec('COMMIT');
        return {extraction, blocks: savedBlocks};
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    }

    // PostgreSQL path
    const {db} = backend;
    return await db.runInTransaction(async () => {
      const prevRes = await db.executeQuery(
        `SELECT MAX(extraction_version) as max_ver FROM mi_extractions WHERE artifact_id = $1 AND tenant_id = $2`,
        [input.artifactId, input.tenantId]
      );
      const extractionVersion = Number(prevRes.rows[0]?.max_ver ?? 0) + 1;

      await db.executeQuery(
        `INSERT INTO mi_extractions (
          extraction_id, tenant_id, artifact_id, artifact_version_id, source_sha256,
          parser_name, parser_version, extraction_version, status, document_metadata,
          block_count, error_code, error_message, created_at, completed_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          extractionId,
          input.tenantId,
          input.artifactId,
          input.artifactVersionId,
          input.sourceSha256,
          input.parserName,
          input.parserVersion,
          extractionVersion,
          input.status,
          docMetaJson,
          blockCount,
          input.errorCode ?? null,
          input.errorMessage ?? null,
          now,
          input.status === 'extracted' ? now : null,
        ]
      );

      for (const b of input.blocks) {
        await db.executeQuery(
          `INSERT INTO mi_document_blocks (
            block_id, extraction_id, parent_block_id, block_type, content_text,
            content_json, page_number, source_position, bounding_box, confidence, metadata, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            b.blockId,
            extractionId,
            b.parentBlockId ?? null,
            b.blockType,
            b.contentText ?? '',
            JSON.stringify(b.contentJson ?? {}),
            b.pageNumber ?? null,
            b.sourcePosition ?? null,
            b.boundingBox ?? null,
            b.confidence ?? 1.0,
            JSON.stringify(b.metadata ?? {}),
            now,
          ]
        );
      }

      const extRes = await db.executeQuery(`SELECT * FROM mi_extractions WHERE extraction_id = $1`, [extractionId]);
      const extraction = mapExtractionRow(extRes.rows[0]);
      const blockRes = await db.executeQuery(
        `SELECT * FROM mi_document_blocks WHERE extraction_id = $1 ORDER BY source_position ASC`,
        [extractionId]
      );
      const blocks = blockRes.rows.map(mapBlockRow);

      return {extraction, blocks};
    });
  }

  async listExtractions(tenantId: string, artifactId: string): Promise<ExtractionRecord[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_extractions WHERE tenant_id = ? AND artifact_id = ? ORDER BY extraction_version DESC`
        )
        .all(tenantId, artifactId);
      return rows.map(mapExtractionRow);
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_extractions WHERE tenant_id = $1 AND artifact_id = $2 ORDER BY extraction_version DESC`,
      [tenantId, artifactId]
    );
    return res.rows.map(mapExtractionRow);
  }

  async getExtraction(tenantId: string, extractionId: string): Promise<{extraction: ExtractionRecord; forbidden?: boolean}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT * FROM mi_extractions WHERE extraction_id = ? LIMIT 1`)
        .get(extractionId) as any;
      if (!row) return {extraction: null as any};
      if (row.tenant_id !== tenantId) return {extraction: null as any, forbidden: true};
      return {extraction: mapExtractionRow(row)};
    }
    const res = await backend.db.executeQuery(`SELECT * FROM mi_extractions WHERE extraction_id = $1 LIMIT 1`, [extractionId]);
    const row = res.rows[0];
    if (!row) return {extraction: null as any};
    if (row.tenant_id !== tenantId) return {extraction: null as any, forbidden: true};
    return {extraction: mapExtractionRow(row)};
  }

  async listBlocks(
    tenantId: string,
    extractionId: string,
    limit = 100,
    offset = 0
  ): Promise<{blocks: DocumentBlock[]; total: number; forbidden?: boolean}> {
    const check = await this.getExtraction(tenantId, extractionId);
    if (check.forbidden) return {blocks: [], total: 0, forbidden: true};
    if (!check.extraction) return {blocks: [], total: 0};

    const backend = this.resolveBackend();
    const l = Math.max(1, Math.min(500, limit));
    const o = Math.max(0, offset);

    if (backend.driver === 'sqlite') {
      const countRow = backend.db
        .prepare(`SELECT COUNT(*) as cnt FROM mi_document_blocks WHERE extraction_id = ?`)
        .get(extractionId) as {cnt: number};
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_document_blocks WHERE extraction_id = ? ORDER BY source_position ASC LIMIT ? OFFSET ?`
        )
        .all(extractionId, l, o);
      return {blocks: rows.map(mapBlockRow), total: Number(countRow?.cnt ?? 0)};
    }

    const countRes = await backend.db.executeQuery(
      `SELECT COUNT(*) as cnt FROM mi_document_blocks WHERE extraction_id = $1`,
      [extractionId]
    );
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_document_blocks WHERE extraction_id = $1 ORDER BY source_position ASC LIMIT $2 OFFSET $3`,
      [extractionId, l, o]
    );
    return {blocks: res.rows.map(mapBlockRow), total: Number(countRes.rows[0]?.cnt ?? 0)};
  }

  async getBlock(
    tenantId: string,
    extractionId: string,
    blockId: string
  ): Promise<{block: DocumentBlock | null; forbidden?: boolean}> {
    const check = await this.getExtraction(tenantId, extractionId);
    if (check.forbidden) return {block: null, forbidden: true};
    if (!check.extraction) return {block: null};

    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT * FROM mi_document_blocks WHERE extraction_id = ? AND block_id = ? LIMIT 1`)
        .get(extractionId, blockId);
      return {block: row ? mapBlockRow(row) : null};
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_document_blocks WHERE extraction_id = $1 AND block_id = $2 LIMIT 1`,
      [extractionId, blockId]
    );
    return {block: res.rows[0] ? mapBlockRow(res.rows[0]) : null};
  }
}
