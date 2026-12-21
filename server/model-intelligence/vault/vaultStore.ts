/**
 * OriginZero Model Intelligence — Raw Vault Dual-Driver Store.
 *
 * Supports SQLite (local/test) and PostgreSQL (production) with:
 *  - Reversible schema setup & teardown helpers
 *  - Strictly immutable artifact version lineage (enforced by DB trigger)
 *  - Tenant + project isolation on every query
 *  - Ref-counted blob deduplication & safe garbage collection
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {
  VaultArtifact,
  VaultArtifactStatus,
  VaultArtifactVersion,
  VaultFileCategory,
  VaultIngestResult,
  VaultStorageBlobRecord,
  VaultStorageDriver,
} from './types.ts';

export const SQLITE_MODEL_INTELLIGENCE_VAULT_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_storage_blobs (
  blob_hash TEXT PRIMARY KEY,
  storage_driver TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  detected_mime_type TEXT NOT NULL,
  ref_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_storage_blobs_driver_key
  ON mi_storage_blobs(storage_driver, storage_key);

CREATE TABLE IF NOT EXISTS mi_raw_artifacts (
  artifact_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  project_scope TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'upload',
  source_id TEXT,
  original_filename TEXT NOT NULL,
  sanitized_filename TEXT NOT NULL,
  file_extension TEXT NOT NULL,
  file_category TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  declared_mime_type TEXT,
  byte_size INTEGER NOT NULL,
  latest_version_number INTEGER NOT NULL DEFAULT 1,
  latest_version_id TEXT NOT NULL,
  latest_sha256 TEXT NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'not_processed',
  status TEXT NOT NULL DEFAULT 'active',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_updated
  ON mi_raw_artifacts(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_project
  ON mi_raw_artifacts(tenant_id, project_scope, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_sha256
  ON mi_raw_artifacts(tenant_id, latest_sha256);
CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_ext
  ON mi_raw_artifacts(tenant_id, file_extension, file_category);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_raw_artifacts_source_unique
  ON mi_raw_artifacts(tenant_id, project_scope, source_type, source_id)
  WHERE source_id IS NOT NULL AND status != 'deleted';

CREATE TABLE IF NOT EXISTS mi_artifact_versions (
  version_id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  version_number INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  storage_driver TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  deduplicated INTEGER NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL DEFAULT 'upload',
  source_id TEXT,
  uploaded_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(artifact_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_mi_artifact_versions_artifact_ver
  ON mi_artifact_versions(artifact_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_mi_artifact_versions_tenant_sha
  ON mi_artifact_versions(tenant_id, sha256);
CREATE INDEX IF NOT EXISTS idx_mi_artifact_versions_sha
  ON mi_artifact_versions(sha256);

CREATE TRIGGER IF NOT EXISTS trg_mi_artifact_versions_immutable
BEFORE UPDATE ON mi_artifact_versions
BEGIN
  SELECT RAISE(ABORT, 'Model Intelligence artifact versions are immutable and cannot be modified.');
END;
`;

export const SQLITE_MODEL_INTELLIGENCE_VAULT_DOWN_SQL = `
DROP TRIGGER IF EXISTS trg_mi_artifact_versions_immutable;
DROP TABLE IF EXISTS mi_artifact_versions;
DROP TABLE IF EXISTS mi_raw_artifacts;
DROP TABLE IF EXISTS mi_storage_blobs;
`;

export function applySqliteVaultSchema(db: DatabaseSync): void {
  db.exec(SQLITE_MODEL_INTELLIGENCE_VAULT_UP_SQL);
}

export function rollbackSqliteVaultSchema(db: DatabaseSync): void {
  db.exec(SQLITE_MODEL_INTELLIGENCE_VAULT_DOWN_SQL);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapArtifactRow(row: any): VaultArtifact {
  return {
    artifactId: String(row.artifact_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    sourceType: String(row.source_type),
    sourceId: row.source_id ? String(row.source_id) : null,
    originalFilename: String(row.original_filename),
    sanitizedFilename: String(row.sanitized_filename),
    fileExtension: String(row.file_extension),
    fileCategory: String(row.file_category) as VaultFileCategory,
    mimeType: String(row.mime_type),
    declaredMimeType: row.declared_mime_type ? String(row.declared_mime_type) : null,
    byteSize: Number(row.byte_size ?? 0),
    latestVersionNumber: Number(row.latest_version_number ?? 1),
    latestVersionId: String(row.latest_version_id),
    latestSha256: String(row.latest_sha256),
    processingStatus: 'not_processed',
    status: String(row.status) as VaultArtifactStatus,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
  };
}

function mapVersionRow(row: any): VaultArtifactVersion {
  return {
    versionId: String(row.version_id),
    artifactId: String(row.artifact_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    versionNumber: Number(row.version_number ?? 1),
    sha256: String(row.sha256),
    originalFilename: String(row.original_filename),
    mimeType: String(row.mime_type),
    byteSize: Number(row.byte_size ?? 0),
    storageDriver: String(row.storage_driver) as VaultStorageDriver,
    storageKey: String(row.storage_key),
    deduplicated: Boolean(row.deduplicated),
    sourceType: String(row.source_type),
    sourceId: row.source_id ? String(row.source_id) : null,
    uploadedByUserId: row.uploaded_by_user_id ? String(row.uploaded_by_user_id) : null,
    createdAt: String(row.created_at),
  };
}

export interface RecordIngestInput {
  tenantId: string;
  projectId: string | null;
  sourceType: string;
  sourceId: string | null;
  artifactIdHint?: string | null;
  originalFilename: string;
  sanitizedFilename: string;
  fileExtension: string;
  fileCategory: VaultFileCategory;
  mimeType: string;
  declaredMimeType: string | null;
  byteSize: number;
  sha256: string;
  storageDriver: VaultStorageDriver;
  storageKey: string;
  physicalBlobCreated: boolean;
  metadata?: Record<string, unknown>;
  userId?: string | null;
}

export interface ListArtifactsFilter {
  tenantId: string;
  projectId?: string | null;
  search?: string;
  fileCategory?: string;
  fileExtension?: string;
  status?: 'active' | 'archived' | 'all';
  limit?: number;
  offset?: number;
}

export interface DeleteArtifactResult {
  found: boolean;
  forbidden?: boolean;
  mode: 'deleted' | 'archived';
  artifact: VaultArtifact | null;
  gcBlobs: Array<{sha256: string; storageDriver: VaultStorageDriver; storageKey: string}>;
}

export class VaultStore {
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
        applySqliteVaultSchema(this.injectedSqlite);
        this.initializedSqliteConnections.add(this.injectedSqlite);
      }
      return {driver: 'sqlite', db: this.injectedSqlite};
    }
    const active = getDatabase();
    if (active.driver === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) {
        throw new Error('PostgreSQL driver is active but adapter is not initialized.');
      }
      return {driver: 'postgres', db: pg};
    }
    const sqlite = (active as unknown as PersistentDatabase).getSqliteConnection();
    if (!this.initializedSqliteConnections.has(sqlite)) {
      applySqliteVaultSchema(sqlite);
      this.initializedSqliteConnections.add(sqlite);
    }
    return {driver: 'sqlite', db: sqlite};
  }

  async recordIngestedArtifact(input: RecordIngestInput): Promise<VaultIngestResult> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();
    const projectScope = input.projectId ?? '';
    const versionId = `ver_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const metadataJson = JSON.stringify(input.metadata ?? {});

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        // Determine whether this upload updates an existing logical artifact (by artifactIdHint or sourceType+sourceId)
        let existingArtifact: any = null;
        if (input.artifactIdHint) {
          existingArtifact = db
            .prepare(
              `SELECT * FROM mi_raw_artifacts WHERE artifact_id = ? AND tenant_id = ? AND status != 'deleted' LIMIT 1`
            )
            .get(input.artifactIdHint, input.tenantId);
          if (
            existingArtifact &&
            input.projectId &&
            existingArtifact.project_id &&
            existingArtifact.project_id !== input.projectId
          ) {
            throw Object.assign(new Error('Project scope mismatch for target artifact.'), {
              statusCode: 403,
              code: 'PROJECT_SCOPE_MISMATCH',
            });
          }
        } else if (input.sourceId) {
          existingArtifact = db
            .prepare(
              `SELECT * FROM mi_raw_artifacts
               WHERE tenant_id = ? AND project_scope = ? AND source_type = ? AND source_id = ? AND status != 'deleted'
               LIMIT 1`
            )
            .get(input.tenantId, projectScope, input.sourceType, input.sourceId);
        }

        const existingBlob = db
          .prepare(`SELECT * FROM mi_storage_blobs WHERE blob_hash = ? LIMIT 1`)
          .get(input.sha256) as any;

        const deduplicated = Boolean(existingBlob);
        if (existingBlob) {
          db.prepare(`UPDATE mi_storage_blobs SET ref_count = ref_count + 1 WHERE blob_hash = ?`).run(
            input.sha256
          );
        } else {
          db.prepare(
            `INSERT INTO mi_storage_blobs (
              blob_hash, storage_driver, storage_key, byte_size, detected_mime_type, ref_count, created_at
            ) VALUES (?, ?, ?, ?, ?, 1, ?)`
          ).run(
            input.sha256,
            input.storageDriver,
            input.storageKey,
            input.byteSize,
            input.mimeType,
            now
          );
        }

        let artifactId: string;
        let versionNumber: number;
        let newVersionCreated = false;

        if (existingArtifact) {
          artifactId = String(existingArtifact.artifact_id);
          versionNumber = Number(existingArtifact.latest_version_number ?? 0) + 1;
          newVersionCreated = true;

          db.prepare(
            `UPDATE mi_raw_artifacts
             SET original_filename = ?,
                 sanitized_filename = ?,
                 file_extension = ?,
                 file_category = ?,
                 mime_type = ?,
                 declared_mime_type = ?,
                 byte_size = ?,
                 latest_version_number = ?,
                 latest_version_id = ?,
                 latest_sha256 = ?,
                 status = 'active',
                 metadata_json = ?,
                 updated_at = ?
             WHERE artifact_id = ? AND tenant_id = ?`
          ).run(
            input.originalFilename,
            input.sanitizedFilename,
            input.fileExtension,
            input.fileCategory,
            input.mimeType,
            input.declaredMimeType,
            input.byteSize,
            versionNumber,
            versionId,
            input.sha256,
            metadataJson,
            now,
            artifactId,
            input.tenantId
          );
        } else {
          artifactId = `art_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
          versionNumber = 1;
          db.prepare(
            `INSERT INTO mi_raw_artifacts (
              artifact_id, tenant_id, project_id, project_scope, source_type, source_id,
              original_filename, sanitized_filename, file_extension, file_category,
              mime_type, declared_mime_type, byte_size,
              latest_version_number, latest_version_id, latest_sha256,
              processing_status, status, metadata_json, created_by_user_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'not_processed', 'active', ?, ?, ?, ?)`
          ).run(
            artifactId,
            input.tenantId,
            input.projectId,
            projectScope,
            input.sourceType,
            input.sourceId,
            input.originalFilename,
            input.sanitizedFilename,
            input.fileExtension,
            input.fileCategory,
            input.mimeType,
            input.declaredMimeType,
            input.byteSize,
            versionId,
            input.sha256,
            metadataJson,
            input.userId ?? null,
            now,
            now
          );
        }

        const effectiveDriver = existingBlob
          ? (String(existingBlob.storage_driver) as VaultStorageDriver)
          : input.storageDriver;
        const effectiveKey = existingBlob ? String(existingBlob.storage_key) : input.storageKey;

        db.prepare(
          `INSERT INTO mi_artifact_versions (
            version_id, artifact_id, tenant_id, project_id, version_number, sha256,
            original_filename, mime_type, byte_size, storage_driver, storage_key,
            deduplicated, source_type, source_id, uploaded_by_user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          versionId,
          artifactId,
          input.tenantId,
          input.projectId,
          versionNumber,
          input.sha256,
          input.originalFilename,
          input.mimeType,
          input.byteSize,
          effectiveDriver,
          effectiveKey,
          deduplicated ? 1 : 0,
          input.sourceType,
          input.sourceId,
          input.userId ?? null,
          now
        );

        const savedArtifact = mapArtifactRow(
          db.prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ?`).get(artifactId)
        );
        const savedVersion = mapVersionRow(
          db.prepare(`SELECT * FROM mi_artifact_versions WHERE version_id = ?`).get(versionId)
        );

        db.exec('COMMIT');
        return {
          artifact: savedArtifact,
          version: savedVersion,
          deduplicated,
          physicalBlobCreated: !deduplicated && input.physicalBlobCreated,
          newVersionCreated,
        };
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
      let existingArtifact: any = null;
      if (input.artifactIdHint) {
        const res = await db.executeQuery(
          `SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1 AND tenant_id = $2 AND status != 'deleted' LIMIT 1`,
          [input.artifactIdHint, input.tenantId]
        );
        existingArtifact = res.rows[0] ?? null;
        if (
          existingArtifact &&
          input.projectId &&
          existingArtifact.project_id &&
          existingArtifact.project_id !== input.projectId
        ) {
          throw Object.assign(new Error('Project scope mismatch for target artifact.'), {
            statusCode: 403,
            code: 'PROJECT_SCOPE_MISMATCH',
          });
        }
      } else if (input.sourceId) {
        const res = await db.executeQuery(
          `SELECT * FROM mi_raw_artifacts
           WHERE tenant_id = $1 AND project_scope = $2 AND source_type = $3 AND source_id = $4 AND status != 'deleted'
           LIMIT 1`,
          [input.tenantId, projectScope, input.sourceType, input.sourceId]
        );
        existingArtifact = res.rows[0] ?? null;
      }

      const blobRes = await db.executeQuery(
        `SELECT * FROM mi_storage_blobs WHERE blob_hash = $1 LIMIT 1`,
        [input.sha256]
      );
      const existingBlob = blobRes.rows[0] as any;
      const deduplicated = Boolean(existingBlob);

      if (existingBlob) {
        await db.executeQuery(
          `UPDATE mi_storage_blobs SET ref_count = ref_count + 1 WHERE blob_hash = $1`,
          [input.sha256]
        );
      } else {
        await db.executeQuery(
          `INSERT INTO mi_storage_blobs (
            blob_hash, storage_driver, storage_key, byte_size, detected_mime_type, ref_count, created_at
          ) VALUES ($1, $2, $3, $4, $5, 1, $6)
          ON CONFLICT (blob_hash) DO UPDATE SET ref_count = mi_storage_blobs.ref_count + 1`,
          [
            input.sha256,
            input.storageDriver,
            input.storageKey,
            input.byteSize,
            input.mimeType,
            now,
          ]
        );
      }

      let artifactId: string;
      let versionNumber: number;
      let newVersionCreated = false;

      if (existingArtifact) {
        artifactId = String(existingArtifact.artifact_id);
        versionNumber = Number(existingArtifact.latest_version_number ?? 0) + 1;
        newVersionCreated = true;

        await db.executeQuery(
          `UPDATE mi_raw_artifacts
           SET original_filename = $1,
               sanitized_filename = $2,
               file_extension = $3,
               file_category = $4,
               mime_type = $5,
               declared_mime_type = $6,
               byte_size = $7,
               latest_version_number = $8,
               latest_version_id = $9,
               latest_sha256 = $10,
               status = 'active',
               metadata_json = $11,
               updated_at = $12
           WHERE artifact_id = $13 AND tenant_id = $14`,
          [
            input.originalFilename,
            input.sanitizedFilename,
            input.fileExtension,
            input.fileCategory,
            input.mimeType,
            input.declaredMimeType,
            input.byteSize,
            versionNumber,
            versionId,
            input.sha256,
            metadataJson,
            now,
            artifactId,
            input.tenantId,
          ]
        );
      } else {
        artifactId = `art_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
        versionNumber = 1;
        await db.executeQuery(
          `INSERT INTO mi_raw_artifacts (
            artifact_id, tenant_id, project_id, project_scope, source_type, source_id,
            original_filename, sanitized_filename, file_extension, file_category,
            mime_type, declared_mime_type, byte_size,
            latest_version_number, latest_version_id, latest_sha256,
            processing_status, status, metadata_json, created_by_user_id, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,$15,'not_processed','active',$16,$17,$18,$19)`,
          [
            artifactId,
            input.tenantId,
            input.projectId,
            projectScope,
            input.sourceType,
            input.sourceId,
            input.originalFilename,
            input.sanitizedFilename,
            input.fileExtension,
            input.fileCategory,
            input.mimeType,
            input.declaredMimeType,
            input.byteSize,
            versionId,
            input.sha256,
            metadataJson,
            input.userId ?? null,
            now,
            now,
          ]
        );
      }

      const effectiveDriver = existingBlob
        ? (String(existingBlob.storage_driver) as VaultStorageDriver)
        : input.storageDriver;
      const effectiveKey = existingBlob ? String(existingBlob.storage_key) : input.storageKey;

      await db.executeQuery(
        `INSERT INTO mi_artifact_versions (
          version_id, artifact_id, tenant_id, project_id, version_number, sha256,
          original_filename, mime_type, byte_size, storage_driver, storage_key,
          deduplicated, source_type, source_id, uploaded_by_user_id, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          versionId,
          artifactId,
          input.tenantId,
          input.projectId,
          versionNumber,
          input.sha256,
          input.originalFilename,
          input.mimeType,
          input.byteSize,
          effectiveDriver,
          effectiveKey,
          deduplicated ? 1 : 0,
          input.sourceType,
          input.sourceId,
          input.userId ?? null,
          now,
        ]
      );

      const artRes = await db.executeQuery(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1`, [
        artifactId,
      ]);
      const verRes = await db.executeQuery(`SELECT * FROM mi_artifact_versions WHERE version_id = $1`, [
        versionId,
      ]);

      return {
        artifact: mapArtifactRow(artRes.rows[0]),
        version: mapVersionRow(verRes.rows[0]),
        deduplicated,
        physicalBlobCreated: !deduplicated && input.physicalBlobCreated,
        newVersionCreated,
      };
    });
  }

  async listArtifacts(filter: ListArtifactsFilter): Promise<{items: VaultArtifact[]; total: number}> {
    const limit = Math.max(1, Math.min(200, filter.limit ?? 50));
    const offset = Math.max(0, filter.offset ?? 0);
    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      const conds = ['tenant_id = ?'];
      const params: any[] = [filter.tenantId];

      if (filter.status === 'archived') {
        conds.push(`status = 'archived'`);
      } else if (filter.status === 'all') {
        conds.push(`status != 'deleted'`);
      } else {
        conds.push(`status = 'active'`);
      }

      if (filter.projectId) {
        conds.push('project_id = ?');
        params.push(filter.projectId);
      }
      if (filter.fileCategory) {
        conds.push('file_category = ?');
        params.push(filter.fileCategory);
      }
      if (filter.fileExtension) {
        conds.push('file_extension = ?');
        params.push(filter.fileExtension.toLowerCase());
      }
      if (filter.search) {
        conds.push('(LOWER(original_filename) LIKE ? OR LOWER(sanitized_filename) LIKE ?)');
        const q = `%${filter.search.toLowerCase()}%`;
        params.push(q, q);
      }

      const where = conds.join(' AND ');
      const totalRow = backend.db
        .prepare(`SELECT COUNT(*) AS cnt FROM mi_raw_artifacts WHERE ${where}`)
        .get(...params) as any;
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_raw_artifacts WHERE ${where}
           ORDER BY updated_at DESC, rowid DESC LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];
      return {
        items: rows.map(mapArtifactRow),
        total: Number(totalRow?.cnt ?? 0),
      };
    }

    const conds = ['tenant_id = $1'];
    const params: any[] = [filter.tenantId];
    const addParam = (val: unknown) => {
      params.push(val);
      return `$${params.length}`;
    };

    if (filter.status === 'archived') {
      conds.push(`status = 'archived'`);
    } else if (filter.status === 'all') {
      conds.push(`status != 'deleted'`);
    } else {
      conds.push(`status = 'active'`);
    }

    if (filter.projectId) {
      conds.push(`project_id = ${addParam(filter.projectId)}`);
    }
    if (filter.fileCategory) {
      conds.push(`file_category = ${addParam(filter.fileCategory)}`);
    }
    if (filter.fileExtension) {
      conds.push(`file_extension = ${addParam(filter.fileExtension.toLowerCase())}`);
    }
    if (filter.search) {
      const p = addParam(`%${filter.search.toLowerCase()}%`);
      conds.push(`(LOWER(original_filename) LIKE ${p} OR LOWER(sanitized_filename) LIKE ${p})`);
    }

    const where = conds.join(' AND ');
    const countRes = await backend.db.executeQuery(
      `SELECT COUNT(*)::int AS cnt FROM mi_raw_artifacts WHERE ${where}`,
      params
    );
    const limitPh = addParam(limit);
    const offsetPh = addParam(offset);
    const rowsRes = await backend.db.executeQuery(
      `SELECT * FROM mi_raw_artifacts WHERE ${where}
       ORDER BY updated_at DESC LIMIT ${limitPh} OFFSET ${offsetPh}`,
      params
    );
    return {
      items: rowsRes.rows.map(mapArtifactRow),
      total: Number((countRes.rows[0] as any)?.cnt ?? 0),
    };
  }

  async getArtifact(
    tenantId: string,
    artifactId: string,
    scopedProjectId?: string | null
  ): Promise<{artifact: VaultArtifact | null; forbidden?: boolean}> {
    const backend = this.resolveBackend();
    let row: any = null;
    if (backend.driver === 'sqlite') {
      row = backend.db
        .prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ? AND status != 'deleted' LIMIT 1`)
        .get(artifactId);
    } else {
      const res = await backend.db.executeQuery(
        `SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1 AND status != 'deleted' LIMIT 1`,
        [artifactId]
      );
      row = res.rows[0] ?? null;
    }

    if (!row) return {artifact: null};
    if (String(row.tenant_id) !== tenantId) {
      return {artifact: null, forbidden: true};
    }
    if (scopedProjectId && row.project_id && String(row.project_id) !== scopedProjectId) {
      return {artifact: null, forbidden: true};
    }
    return {artifact: mapArtifactRow(row)};
  }

  async listArtifactVersions(
    tenantId: string,
    artifactId: string,
    scopedProjectId?: string | null
  ): Promise<{artifact: VaultArtifact | null; versions: VaultArtifactVersion[]; forbidden?: boolean}> {
    const lookup = await this.getArtifact(tenantId, artifactId, scopedProjectId);
    if (!lookup.artifact) {
      return {artifact: null, versions: [], forbidden: lookup.forbidden};
    }

    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_artifact_versions
           WHERE artifact_id = ? AND tenant_id = ?
           ORDER BY version_number DESC`
        )
        .all(artifactId, tenantId) as any[];
      return {
        artifact: lookup.artifact,
        versions: rows.map(mapVersionRow),
      };
    }

    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_artifact_versions
       WHERE artifact_id = $1 AND tenant_id = $2
       ORDER BY version_number DESC`,
      [artifactId, tenantId]
    );
    return {
      artifact: lookup.artifact,
      versions: res.rows.map(mapVersionRow),
    };
  }

  async getDownloadTarget(
    tenantId: string,
    artifactId: string,
    versionNumber?: number | null,
    scopedProjectId?: string | null
  ): Promise<{
    artifact: VaultArtifact | null;
    version: VaultArtifactVersion | null;
    forbidden?: boolean;
  }> {
    const lookup = await this.getArtifact(tenantId, artifactId, scopedProjectId);
    if (!lookup.artifact) {
      return {artifact: null, version: null, forbidden: lookup.forbidden};
    }

    const backend = this.resolveBackend();
    let verRow: any = null;
    if (backend.driver === 'sqlite') {
      verRow =
        versionNumber != null
          ? backend.db
              .prepare(
                `SELECT * FROM mi_artifact_versions
                 WHERE artifact_id = ? AND tenant_id = ? AND version_number = ? LIMIT 1`
              )
              .get(artifactId, tenantId, versionNumber)
          : backend.db
              .prepare(
                `SELECT * FROM mi_artifact_versions
                 WHERE version_id = ? AND tenant_id = ? LIMIT 1`
              )
              .get(lookup.artifact.latestVersionId, tenantId);
    } else {
      const res =
        versionNumber != null
          ? await backend.db.executeQuery(
              `SELECT * FROM mi_artifact_versions
               WHERE artifact_id = $1 AND tenant_id = $2 AND version_number = $3 LIMIT 1`,
              [artifactId, tenantId, versionNumber]
            )
          : await backend.db.executeQuery(
              `SELECT * FROM mi_artifact_versions
               WHERE version_id = $1 AND tenant_id = $2 LIMIT 1`,
              [lookup.artifact.latestVersionId, tenantId]
            );
      verRow = res.rows[0] ?? null;
    }

    if (!verRow) return {artifact: lookup.artifact, version: null};
    return {
      artifact: lookup.artifact,
      version: mapVersionRow(verRow),
    };
  }

  async getBlobRecord(blobHash: string): Promise<VaultStorageBlobRecord | null> {
    const backend = this.resolveBackend();
    let row: any = null;
    if (backend.driver === 'sqlite') {
      row = backend.db.prepare(`SELECT * FROM mi_storage_blobs WHERE blob_hash = ? LIMIT 1`).get(blobHash);
    } else {
      const res = await backend.db.executeQuery(
        `SELECT * FROM mi_storage_blobs WHERE blob_hash = $1 LIMIT 1`,
        [blobHash]
      );
      row = res.rows[0] ?? null;
    }
    if (!row) return null;
    return {
      blobHash: String(row.blob_hash),
      storageDriver: String(row.storage_driver) as VaultStorageDriver,
      storageKey: String(row.storage_key),
      byteSize: Number(row.byte_size ?? 0),
      detectedMimeType: String(row.detected_mime_type),
      refCount: Number(row.ref_count ?? 0),
      createdAt: String(row.created_at),
    };
  }

  /**
   * Soft-deletes (or archives) an artifact while keeping immutable version lineage intact.
   * For soft-delete, checks whether each referenced blob still has ANY non-deleted artifact
   * referencing it across ALL tenants before marking the physical blob for safe GC.
   */
  async deleteOrArchiveArtifact(
    tenantId: string,
    artifactId: string,
    opts: {mode?: 'deleted' | 'archived'; scopedProjectId?: string | null} = {}
  ): Promise<DeleteArtifactResult> {
    const mode = opts.mode === 'archived' ? 'archived' : 'deleted';
    const backend = this.resolveBackend();
    const now = new Date().toISOString();

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db
          .prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ? AND status != 'deleted' LIMIT 1`)
          .get(artifactId) as any;
        if (!row) {
          db.exec('ROLLBACK');
          return {found: false, mode, artifact: null, gcBlobs: []};
        }
        if (String(row.tenant_id) !== tenantId) {
          db.exec('ROLLBACK');
          return {found: true, forbidden: true, mode, artifact: null, gcBlobs: []};
        }
        if (opts.scopedProjectId && row.project_id && String(row.project_id) !== opts.scopedProjectId) {
          db.exec('ROLLBACK');
          return {found: true, forbidden: true, mode, artifact: null, gcBlobs: []};
        }

        if (mode === 'archived') {
          db.prepare(
            `UPDATE mi_raw_artifacts SET status = 'archived', updated_at = ? WHERE artifact_id = ? AND tenant_id = ?`
          ).run(now, artifactId, tenantId);
          const updated = mapArtifactRow(
            db.prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ?`).get(artifactId)
          );
          db.exec('COMMIT');
          return {found: true, mode: 'archived', artifact: updated, gcBlobs: []};
        }

        const versionHashes = db
          .prepare(`SELECT DISTINCT sha256 FROM mi_artifact_versions WHERE artifact_id = ?`)
          .all(artifactId) as Array<{sha256: string}>;

        db.prepare(
          `UPDATE mi_raw_artifacts
           SET status = 'deleted', deleted_at = ?, updated_at = ?
           WHERE artifact_id = ? AND tenant_id = ?`
        ).run(now, now, artifactId, tenantId);

        const gcBlobs: Array<{sha256: string; storageDriver: VaultStorageDriver; storageKey: string}> = [];
        for (const {sha256} of versionHashes) {
          const activeRefsRow = db
            .prepare(
              `SELECT COUNT(*) AS cnt
               FROM mi_artifact_versions v
               JOIN mi_raw_artifacts a ON a.artifact_id = v.artifact_id
               WHERE v.sha256 = ? AND a.status != 'deleted'`
            )
            .get(sha256) as any;
          const activeRefs = Number(activeRefsRow?.cnt ?? 0);

          if (activeRefs <= 0) {
            const blob = db
              .prepare(`SELECT storage_driver, storage_key FROM mi_storage_blobs WHERE blob_hash = ? LIMIT 1`)
              .get(sha256) as any;
            if (blob) {
              db.prepare(`DELETE FROM mi_storage_blobs WHERE blob_hash = ?`).run(sha256);
              gcBlobs.push({
                sha256,
                storageDriver: String(blob.storage_driver) as VaultStorageDriver,
                storageKey: String(blob.storage_key),
              });
            }
          } else {
            db.prepare(`UPDATE mi_storage_blobs SET ref_count = ? WHERE blob_hash = ?`).run(
              activeRefs,
              sha256
            );
          }
        }

        const updated = mapArtifactRow(
          db.prepare(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = ?`).get(artifactId)
        );
        db.exec('COMMIT');
        return {found: true, mode: 'deleted', artifact: updated, gcBlobs};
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
      const res = await db.executeQuery(
        `SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1 AND status != 'deleted' LIMIT 1`,
        [artifactId]
      );
      const row = res.rows[0] as any;
      if (!row) {
        return {found: false, mode, artifact: null, gcBlobs: []};
      }
      if (String(row.tenant_id) !== tenantId) {
        return {found: true, forbidden: true, mode, artifact: null, gcBlobs: []};
      }
      if (opts.scopedProjectId && row.project_id && String(row.project_id) !== opts.scopedProjectId) {
        return {found: true, forbidden: true, mode, artifact: null, gcBlobs: []};
      }

      if (mode === 'archived') {
        await db.executeQuery(
          `UPDATE mi_raw_artifacts SET status = 'archived', updated_at = $1 WHERE artifact_id = $2 AND tenant_id = $3`,
          [now, artifactId, tenantId]
        );
        const updatedRes = await db.executeQuery(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1`, [
          artifactId,
        ]);
        return {
          found: true,
          mode: 'archived',
          artifact: mapArtifactRow(updatedRes.rows[0]),
          gcBlobs: [],
        };
      }

      const verRes = await db.executeQuery(
        `SELECT DISTINCT sha256 FROM mi_artifact_versions WHERE artifact_id = $1`,
        [artifactId]
      );
      await db.executeQuery(
        `UPDATE mi_raw_artifacts
         SET status = 'deleted', deleted_at = $1, updated_at = $2
         WHERE artifact_id = $3 AND tenant_id = $4`,
        [now, now, artifactId, tenantId]
      );

      const gcBlobs: Array<{sha256: string; storageDriver: VaultStorageDriver; storageKey: string}> = [];
      for (const r of verRes.rows) {
        const sha256 = String((r as any).sha256);
        const activeRes = await db.executeQuery(
          `SELECT COUNT(*)::int AS cnt
           FROM mi_artifact_versions v
           JOIN mi_raw_artifacts a ON a.artifact_id = v.artifact_id
           WHERE v.sha256 = $1 AND a.status != 'deleted'`,
          [sha256]
        );
        const activeRefs = Number((activeRes.rows[0] as any)?.cnt ?? 0);
        if (activeRefs <= 0) {
          const blobRes = await db.executeQuery(
            `SELECT storage_driver, storage_key FROM mi_storage_blobs WHERE blob_hash = $1 LIMIT 1`,
            [sha256]
          );
          const blob = blobRes.rows[0] as any;
          if (blob) {
            await db.executeQuery(`DELETE FROM mi_storage_blobs WHERE blob_hash = $1`, [sha256]);
            gcBlobs.push({
              sha256,
              storageDriver: String(blob.storage_driver) as VaultStorageDriver,
              storageKey: String(blob.storage_key),
            });
          }
        } else {
          await db.executeQuery(`UPDATE mi_storage_blobs SET ref_count = $1 WHERE blob_hash = $2`, [
            activeRefs,
            sha256,
          ]);
        }
      }

      const updatedRes = await db.executeQuery(`SELECT * FROM mi_raw_artifacts WHERE artifact_id = $1`, [
        artifactId,
      ]);
      return {
        found: true,
        mode: 'deleted',
        artifact: mapArtifactRow(updatedRes.rows[0]),
        gcBlobs,
      };
    });
  }
}
