/**
 * OriginZero Model Intelligence — Async Ingestion Jobs Dual-Driver Store (SQLite & PostgreSQL).
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';

export type IngestionJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface IngestionJobRecord {
  id: string;
  tenantId: string;
  fileId: string;
  status: IngestionJobStatus;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export const SQLITE_INGESTION_JOBS_UP_SQL = `
CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_tenant_created
  ON ingestion_jobs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_tenant_file
  ON ingestion_jobs(tenant_id, file_id);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_status
  ON ingestion_jobs(status, updated_at DESC);
`;

export const SQLITE_INGESTION_JOBS_DOWN_SQL = `
DROP TABLE IF EXISTS ingestion_jobs;
`;

function mapRow(row: Record<string, unknown>): IngestionJobRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    fileId: String(row.file_id),
    status: String(row.status) as IngestionJobStatus,
    error: row.error === null || row.error === undefined ? null : String(row.error),
    attempts: Number(row.attempts ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class IngestionJobStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;
  private initializedSqliteConnections = new WeakSet<DatabaseSync>();

  constructor(options?: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter}) {
    this.explicitSqlite = options?.sqliteDb;
    this.explicitPg = options?.pgAdapter;
  }

  private resolveBackend():
    | {driver: 'sqlite'; sqliteDb: DatabaseSync}
    | {driver: 'postgres'; pgAdapter: PostgresDatabaseAdapter} {
    if (this.explicitPg) {
      return {driver: 'postgres', pgAdapter: this.explicitPg};
    }
    if (this.explicitSqlite) {
      if (!this.initializedSqliteConnections.has(this.explicitSqlite)) {
        this.explicitSqlite.exec(SQLITE_INGESTION_JOBS_UP_SQL);
        this.initializedSqliteConnections.add(this.explicitSqlite);
      }
      return {driver: 'sqlite', sqliteDb: this.explicitSqlite};
    }

    const active = getDatabase();
    if (active.driver === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) {
        throw new Error('PostgreSQL driver is active but adapter is not initialized.');
      }
      return {driver: 'postgres', pgAdapter: pg};
    }

    const sqliteDb = (active as unknown as PersistentDatabase).getSqliteConnection();
    if (!this.initializedSqliteConnections.has(sqliteDb)) {
      sqliteDb.exec(SQLITE_INGESTION_JOBS_UP_SQL);
      this.initializedSqliteConnections.add(sqliteDb);
    }
    return {driver: 'sqlite', sqliteDb};
  }

  async createJob(input: {
    id: string;
    tenantId: string;
    fileId: string;
    status?: IngestionJobStatus;
    attempts?: number;
  }): Promise<IngestionJobRecord> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();
    const status: IngestionJobStatus = input.status ?? 'queued';
    const attempts = Math.max(0, Math.trunc(input.attempts ?? 0));

    if (backend.driver === 'postgres') {
      await backend.pgAdapter.executeQuery(
        `INSERT INTO ingestion_jobs (id, tenant_id, file_id, status, error, attempts, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NULL, $5, $6, $7)`,
        [input.id, input.tenantId, input.fileId, status, attempts, now, now]
      );
    } else {
      backend.sqliteDb
        .prepare(
          `INSERT INTO ingestion_jobs (id, tenant_id, file_id, status, error, attempts, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`
        )
        .run(input.id, input.tenantId, input.fileId, status, attempts, now, now);
    }

    return {
      id: input.id,
      tenantId: input.tenantId,
      fileId: input.fileId,
      status,
      error: null,
      attempts,
      createdAt: now,
      updatedAt: now,
    };
  }

  async getJobById(jobId: string): Promise<IngestionJobRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      const res = await backend.pgAdapter.executeQuery<Record<string, unknown>>(
        `SELECT id, tenant_id, file_id, status, error, attempts, created_at, updated_at
         FROM ingestion_jobs WHERE id = $1`,
        [jobId]
      );
      const row = res.rows[0];
      return row ? mapRow(row) : null;
    }

    const row = backend.sqliteDb
      .prepare(
        `SELECT id, tenant_id, file_id, status, error, attempts, created_at, updated_at
         FROM ingestion_jobs WHERE id = ?`
      )
      .get(jobId) as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }

  async getJobForTenant(
    jobId: string,
    tenantId: string
  ): Promise<{job: IngestionJobRecord | null; forbidden: boolean}> {
    const found = await this.getJobById(jobId);
    if (!found) {
      return {job: null, forbidden: false};
    }
    if (found.tenantId !== tenantId) {
      return {job: null, forbidden: true};
    }
    return {job: found, forbidden: false};
  }

  async listJobsForTenant(tenantId: string, limit = 50): Promise<IngestionJobRecord[]> {
    const backend = this.resolveBackend();
    const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit)));

    if (backend.driver === 'postgres') {
      const res = await backend.pgAdapter.executeQuery<Record<string, unknown>>(
        `SELECT id, tenant_id, file_id, status, error, attempts, created_at, updated_at
         FROM ingestion_jobs
         WHERE tenant_id = $1
         ORDER BY updated_at DESC
         LIMIT $2`,
        [tenantId, safeLimit]
      );
      return res.rows.map(mapRow);
    }

    const rows = backend.sqliteDb
      .prepare(
        `SELECT id, tenant_id, file_id, status, error, attempts, created_at, updated_at
         FROM ingestion_jobs
         WHERE tenant_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .all(tenantId, safeLimit) as Record<string, unknown>[];
    return rows.map(mapRow);
  }

  async updateJob(
    jobId: string,
    patch: {
      status: IngestionJobStatus;
      error?: string | null;
      attempts?: number;
    }
  ): Promise<IngestionJobRecord | null> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();
    const errorValue = patch.error === undefined ? null : patch.error;

    if (backend.driver === 'postgres') {
      if (patch.attempts !== undefined) {
        await backend.pgAdapter.executeQuery(
          `UPDATE ingestion_jobs
           SET status = $1, error = $2, attempts = $3, updated_at = $4
           WHERE id = $5`,
          [patch.status, errorValue, Math.max(0, Math.trunc(patch.attempts)), now, jobId]
        );
      } else {
        await backend.pgAdapter.executeQuery(
          `UPDATE ingestion_jobs
           SET status = $1, error = $2, updated_at = $3
           WHERE id = $4`,
          [patch.status, errorValue, now, jobId]
        );
      }
    } else {
      if (patch.attempts !== undefined) {
        backend.sqliteDb
          .prepare(
            `UPDATE ingestion_jobs
             SET status = ?, error = ?, attempts = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(patch.status, errorValue, Math.max(0, Math.trunc(patch.attempts)), now, jobId);
      } else {
        backend.sqliteDb
          .prepare(
            `UPDATE ingestion_jobs
             SET status = ?, error = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(patch.status, errorValue, now, jobId);
      }
    }

    return this.getJobById(jobId);
  }
}
