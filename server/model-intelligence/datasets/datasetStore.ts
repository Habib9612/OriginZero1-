/**
 * OriginZero Model Intelligence — Phase 7 Dataset Dual-Driver Store (SQLite & PostgreSQL).
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {
  DatasetError,
  type DatasetRecord,
  type DatasetRecordRecord,
  type DatasetSourceLineage,
  type DatasetStatus,
  type DatasetType,
  type DatasetVersionRecord,
  type QualityScores,
  type ValidationStatus,
} from './types.ts';

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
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

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

export class DatasetStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  private resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) return {driver: 'sqlite', db: this.explicitSqlite};
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync};
    const raw = (pDb as unknown as {db?: DatabaseSync; rawDb?: DatabaseSync}).rawDb ??
      (pDb as unknown as {db?: DatabaseSync}).db;
    if (!raw) {
      throw new DatasetError('Database handle unavailable for datasets.', 503, 'DB_UNAVAILABLE');
    }
    return {driver: 'sqlite', db: raw};
  }

  private async queryAll(sql: string, params: unknown[] = []): Promise<any[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      return backend.db.prepare(sql).all(...(params as any[])) as any[];
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return res.rows as any[];
  }

  private async queryOne(sql: string, params: unknown[] = []): Promise<any | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private async execute(sql: string, params: unknown[] = []): Promise<{changes: number}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const info = backend.db.prepare(sql).run(...(params as any[])) as {changes?: number | bigint};
      return {changes: Number(info.changes ?? 0)};
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return {changes: Number(res.rowCount ?? 0)};
  }

  // ── Datasets ───────────────────────────────────────────────────────────────

  async createDataset(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    description?: string;
    datasetType?: DatasetType;
    createdByUserId?: string | null;
  }): Promise<DatasetRecord> {
    const datasetId = `ds_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_datasets (
        dataset_id, tenant_id, project_id, name, description, dataset_type, status, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
      [
        datasetId,
        input.tenantId,
        input.projectId ?? null,
        input.name.trim(),
        input.description?.trim() ?? '',
        input.datasetType ?? 'qa',
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getDatasetById(input.tenantId, datasetId))!;
  }

  async getDatasetById(tenantId: string, datasetId: string): Promise<DatasetRecord | null> {
    const row = await this.queryOne(
      `SELECT d.*,
              (SELECT MAX(v.version_number) FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id) AS latest_version_number,
              (SELECT v.record_count FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id ORDER BY v.version_number DESC LIMIT 1) AS record_count
       FROM mi_datasets d
       WHERE d.tenant_id = ? AND d.dataset_id = ? LIMIT 1`,
      [tenantId, datasetId]
    );
    if (!row) return null;
    return {
      datasetId: String(row.dataset_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      name: String(row.name),
      description: String(row.description ?? ''),
      datasetType: String(row.dataset_type) as DatasetType,
      status: String(row.status) as DatasetStatus,
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      latestVersionNumber: row.latest_version_number !== null ? Number(row.latest_version_number) : undefined,
      recordCount: row.record_count !== null ? Number(row.record_count) : undefined,
    };
  }

  async listDatasets(tenantId: string, projectId?: string | null): Promise<DatasetRecord[]> {
    const clauses: string[] = ['d.tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (projectId) {
      clauses.push('(d.project_id = ? OR d.project_id IS NULL)');
      params.push(projectId);
    }
    const rows = await this.queryAll(
      `SELECT d.*,
              (SELECT MAX(v.version_number) FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id) AS latest_version_number,
              (SELECT v.record_count FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id ORDER BY v.version_number DESC LIMIT 1) AS record_count
       FROM mi_datasets d
       WHERE ${clauses.join(' AND ')}
       ORDER BY d.updated_at DESC`,
      params
    );
    return rows.map((row) => ({
      datasetId: String(row.dataset_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      name: String(row.name),
      description: String(row.description ?? ''),
      datasetType: String(row.dataset_type) as DatasetType,
      status: String(row.status) as DatasetStatus,
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      latestVersionNumber: row.latest_version_number !== null ? Number(row.latest_version_number) : undefined,
      recordCount: row.record_count !== null ? Number(row.record_count) : undefined,
    }));
  }

  async updateDatasetStatus(tenantId: string, datasetId: string, status: DatasetStatus): Promise<void> {
    await this.execute(
      `UPDATE mi_datasets SET status = ?, updated_at = ? WHERE tenant_id = ? AND dataset_id = ?`,
      [status, new Date().toISOString(), tenantId, datasetId]
    );
  }

  async deleteDataset(tenantId: string, datasetId: string): Promise<boolean> {
    const res = await this.execute(
      `DELETE FROM mi_datasets WHERE tenant_id = ? AND dataset_id = ?`,
      [tenantId, datasetId]
    );
    return res.changes > 0;
  }

  // ── Versions ───────────────────────────────────────────────────────────────

  async createVersion(input: {
    datasetId: string;
    tenantId: string;
    versionNumber: number;
    recordCount: number;
    manifest?: Record<string, unknown>;
  }): Promise<DatasetVersionRecord> {
    const versionId = `dsv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_dataset_versions (
        version_id, dataset_id, tenant_id, version_number, record_count, manifest_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        versionId,
        input.datasetId,
        input.tenantId,
        input.versionNumber,
        input.recordCount,
        JSON.stringify(input.manifest ?? {}),
        now,
      ]
    );
    return {
      versionId,
      datasetId: input.datasetId,
      tenantId: input.tenantId,
      versionNumber: input.versionNumber,
      recordCount: input.recordCount,
      manifest: input.manifest ?? {},
      createdAt: now,
    };
  }

  async listVersions(tenantId: string, datasetId: string): Promise<DatasetVersionRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_dataset_versions WHERE tenant_id = ? AND dataset_id = ? ORDER BY version_number DESC`,
      [tenantId, datasetId]
    );
    return rows.map((r) => ({
      versionId: String(r.version_id),
      datasetId: String(r.dataset_id),
      tenantId: String(r.tenant_id),
      versionNumber: Number(r.version_number),
      recordCount: Number(r.record_count),
      manifest: safeJsonParse<Record<string, unknown>>(r.manifest_json, {}),
      createdAt: String(r.created_at),
    }));
  }

  // ── Records ────────────────────────────────────────────────────────────────

  private mapRecordRow(row: any): DatasetRecordRecord {
    return {
      recordId: String(row.record_id),
      datasetId: String(row.dataset_id),
      versionId: String(row.version_id),
      tenantId: String(row.tenant_id),
      externalId: String(row.external_id),
      prompt: String(row.prompt),
      completion: String(row.completion),
      context: row.context ? String(row.context) : null,
      sourceMetadata: safeJsonParse(row.source_metadata_json, {}) as DatasetSourceLineage,
      qualityScores: safeJsonParse(row.quality_scores_json, {
        completeness: 100,
        accuracy: 100,
        evidenceCoverage: 100,
        diversity: 80,
        duplicationPenalty: 0,
        governanceCompliance: 100,
        freshness: 100,
        overallScore: 95,
        explanation: [],
      }),
      validationStatus: String(row.validation_status ?? 'pending_review') as ValidationStatus,
      reviewNotes: row.review_notes ? String(row.review_notes) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async saveRecord(input: {
    recordId?: string;
    datasetId: string;
    versionId: string;
    tenantId: string;
    externalId: string;
    prompt: string;
    completion: string;
    context?: string | null;
    sourceMetadata: Record<string, unknown>;
    qualityScores: QualityScores;
    validationStatus?: ValidationStatus;
    reviewNotes?: string | null;
  }): Promise<DatasetRecordRecord> {
    const recordId = input.recordId ?? `drec_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_dataset_records (
        record_id, dataset_id, version_id, tenant_id, external_id, prompt, completion,
        context, source_metadata_json, quality_scores_json, validation_status, review_notes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        recordId,
        input.datasetId,
        input.versionId,
        input.tenantId,
        input.externalId,
        input.prompt,
        input.completion,
        input.context ?? null,
        JSON.stringify(input.sourceMetadata),
        JSON.stringify(input.qualityScores),
        input.validationStatus ?? 'pending_review',
        input.reviewNotes ?? null,
        now,
        now,
      ]
    );
    return (await this.getRecordById(input.tenantId, recordId))!;
  }

  async getRecordById(tenantId: string, recordId: string): Promise<DatasetRecordRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_dataset_records WHERE tenant_id = ? AND record_id = ? LIMIT 1`,
      [tenantId, recordId]
    );
    return row ? this.mapRecordRow(row) : null;
  }

  async listRecords(
    tenantId: string,
    datasetId: string,
    versionId?: string,
    options?: {status?: ValidationStatus; limit?: number}
  ): Promise<DatasetRecordRecord[]> {
    const clauses: string[] = ['tenant_id = ?', 'dataset_id = ?'];
    const params: unknown[] = [tenantId, datasetId];
    if (versionId) {
      clauses.push('version_id = ?');
      params.push(versionId);
    }
    if (options?.status) {
      clauses.push('validation_status = ?');
      params.push(options.status);
    }
    const limit = Math.max(1, Math.min(1000, options?.limit ?? 200));
    params.push(limit);
    const rows = await this.queryAll(
      `SELECT * FROM mi_dataset_records WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => this.mapRecordRow(r));
  }

  async updateRecordStatus(
    tenantId: string,
    recordId: string,
    status: ValidationStatus,
    notes?: string | null
  ): Promise<DatasetRecordRecord | null> {
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE mi_dataset_records
       SET validation_status = ?, review_notes = COALESCE(?, review_notes), updated_at = ?
       WHERE tenant_id = ? AND record_id = ?`,
      [status, notes ?? null, now, tenantId, recordId]
    );
    return this.getRecordById(tenantId, recordId);
  }

  async updateRecordContent(
    tenantId: string,
    recordId: string,
    patch: {prompt?: string; completion?: string; context?: string | null}
  ): Promise<DatasetRecordRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.prompt !== undefined) {
      sets.push('prompt = ?');
      params.push(patch.prompt);
    }
    if (patch.completion !== undefined) {
      sets.push('completion = ?');
      params.push(patch.completion);
    }
    if (patch.context !== undefined) {
      sets.push('context = ?');
      params.push(patch.context);
    }
    if (sets.length === 0) return this.getRecordById(tenantId, recordId);
    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), tenantId, recordId);

    await this.execute(
      `UPDATE mi_dataset_records SET ${sets.join(', ')} WHERE tenant_id = ? AND record_id = ?`,
      params
    );
    return this.getRecordById(tenantId, recordId);
  }

  async deleteRecord(tenantId: string, recordId: string): Promise<boolean> {
    const res = await this.execute(
      `DELETE FROM mi_dataset_records WHERE tenant_id = ? AND record_id = ?`,
      [tenantId, recordId]
    );
    return res.changes > 0;
  }
}
