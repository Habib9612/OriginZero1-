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
  type DatasetStalenessSummary,
  type DatasetStatus,
  type DatasetType,
  type DatasetVersionRecord,
  type GenerationSource,
  type LicenseSource,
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

/**
 * Ensures the Phase 7 Training Studio & Evaluation base tables (migration 010)
 * exist on SQLite before additive column checks run. Matches every other
 * self-initializing SQLite store in OriginZero.
 */
export function ensureTrainingStudioSqliteSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mi_datasets (
      dataset_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      project_id TEXT,
      name TEXT NOT NULL,
      description TEXT,
      dataset_type TEXT NOT NULL DEFAULT 'qa',
      status TEXT NOT NULL DEFAULT 'draft',
      created_by_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mi_datasets_tenant
      ON mi_datasets(tenant_id, status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS mi_dataset_versions (
      version_id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES mi_datasets(dataset_id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      record_count INTEGER NOT NULL DEFAULT 0,
      manifest_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE(dataset_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS mi_dataset_records (
      record_id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES mi_datasets(dataset_id) ON DELETE CASCADE,
      version_id TEXT NOT NULL REFERENCES mi_dataset_versions(version_id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL,
      external_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      completion TEXT NOT NULL,
      context TEXT,
      source_metadata_json TEXT NOT NULL DEFAULT '{}',
      quality_scores_json TEXT NOT NULL DEFAULT '{}',
      validation_status TEXT NOT NULL DEFAULT 'pending_review',
      review_notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mi_ds_records_version
      ON mi_dataset_records(tenant_id, dataset_id, version_id, validation_status);

    CREATE TABLE IF NOT EXISTS mi_evaluation_runs (
      run_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      project_id TEXT,
      name TEXT NOT NULL,
      dataset_id TEXT NOT NULL REFERENCES mi_datasets(dataset_id) ON DELETE CASCADE,
      dataset_version_id TEXT NOT NULL REFERENCES mi_dataset_versions(version_id) ON DELETE CASCADE,
      model_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      model_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      metrics_summary_json TEXT NOT NULL DEFAULT '{}',
      total_cost_usd REAL NOT NULL DEFAULT 0.0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      avg_latency_ms REAL NOT NULL DEFAULT 0.0,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_mi_eval_runs_tenant
      ON mi_evaluation_runs(tenant_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS mi_evaluation_results (
      result_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES mi_evaluation_runs(run_id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL,
      record_id TEXT NOT NULL REFERENCES mi_dataset_records(record_id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      expected_completion TEXT NOT NULL,
      actual_completion TEXT NOT NULL,
      metrics_json TEXT NOT NULL DEFAULT '{}',
      evidence_refs_json TEXT NOT NULL DEFAULT '[]',
      latency_ms REAL NOT NULL DEFAULT 0.0,
      token_count INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
      passed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mi_eval_results_run
      ON mi_evaluation_results(tenant_id, run_id, passed);

    CREATE TABLE IF NOT EXISTS mi_improvement_recommendations (
      recommendation_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      run_id TEXT REFERENCES mi_evaluation_runs(run_id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      actionable_guidance TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_mi_recommendations_tenant
      ON mi_improvement_recommendations(tenant_id, created_at DESC);
  `);
}

export class DatasetStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;
  private readonly migratedSqlite = new WeakSet<DatabaseSync>();

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  private ensureSqliteDatasetColumns(db: DatabaseSync): void {
    if (this.migratedSqlite.has(db)) return;
    ensureTrainingStudioSqliteSchema(db);
    const dsRows = db.prepare('PRAGMA table_info(mi_datasets)').all() as Array<{name?: string}>;
    if (dsRows.length > 0) {
      const dsCols = new Set(dsRows.map((r) => String(r.name)));
      if (!dsCols.has('drift_threshold_pct')) {
        db.exec('ALTER TABLE mi_datasets ADD COLUMN drift_threshold_pct REAL');
      }
      if (!dsCols.has('freshness_score')) {
        db.exec('ALTER TABLE mi_datasets ADD COLUMN freshness_score INTEGER');
      }
      if (!dsCols.has('freshness_computed_at')) {
        db.exec('ALTER TABLE mi_datasets ADD COLUMN freshness_computed_at TEXT');
      }
      if (!dsCols.has('verified_at')) {
        db.exec('ALTER TABLE mi_datasets ADD COLUMN verified_at TEXT');
      }
    }
    const rows = db.prepare('PRAGMA table_info(mi_dataset_records)').all() as Array<{name?: string}>;
    if (rows.length > 0) {
      const cols = new Set(rows.map((r) => String(r.name)));
      if (!cols.has('generation_source')) {
        db.exec("ALTER TABLE mi_dataset_records ADD COLUMN generation_source TEXT NOT NULL DEFAULT 'space'");
      }
      if (!cols.has('source_url')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN source_url TEXT');
      }
      if (!cols.has('source_fact_id')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN source_fact_id TEXT');
      }
      if (!cols.has('stale_at')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN stale_at TEXT');
      }
      if (!cols.has('stale_delta_id')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN stale_delta_id TEXT');
      }
      if (!cols.has('source_license')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN source_license TEXT');
      }
      if (!cols.has('license_source')) {
        db.exec("ALTER TABLE mi_dataset_records ADD COLUMN license_source TEXT NOT NULL DEFAULT 'unknown'");
      }
      if (!cols.has('retrieved_at')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN retrieved_at TEXT');
      }
      if (!cols.has('content_hash')) {
        db.exec('ALTER TABLE mi_dataset_records ADD COLUMN content_hash TEXT');
      }
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_mi_dataset_records_source_url ON mi_dataset_records(tenant_id, source_url)'
      );
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_mi_dataset_records_license ON mi_dataset_records(tenant_id, dataset_id, source_license)'
      );
      this.migratedSqlite.add(db);
    }
  }

  private resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      this.ensureSqliteDatasetColumns(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync};
    const raw = (pDb as unknown as {db?: DatabaseSync; rawDb?: DatabaseSync}).rawDb ??
      (pDb as unknown as {db?: DatabaseSync}).db;
    if (!raw) {
      throw new DatasetError('Database handle unavailable for datasets.', 503, 'DB_UNAVAILABLE');
    }
    this.ensureSqliteDatasetColumns(raw);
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
              (SELECT v.record_count FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id ORDER BY v.version_number DESC LIMIT 1) AS record_count,
              (SELECT COUNT(*) FROM mi_dataset_records r
                 WHERE r.dataset_id = d.dataset_id
                   AND r.tenant_id = d.tenant_id
                   AND r.validation_status = 'approved'
                   AND r.version_id = (SELECT v.version_id FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id ORDER BY v.version_number DESC LIMIT 1)
              ) AS approved_count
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
      driftThresholdPct:
        row.drift_threshold_pct !== null && row.drift_threshold_pct !== undefined
          ? Number(row.drift_threshold_pct)
          : null,
      ...(row.freshness_score !== null && row.freshness_score !== undefined
        ? {freshnessScore: Number(row.freshness_score)}
        : {}),
      ...(row.freshness_computed_at ? {freshnessComputedAt: String(row.freshness_computed_at)} : {}),
      ...(row.verified_at ? {verifiedAt: String(row.verified_at)} : {}),
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      latestVersionNumber: row.latest_version_number !== null && row.latest_version_number !== undefined ? Number(row.latest_version_number) : undefined,
      recordCount: row.record_count !== null && row.record_count !== undefined ? Number(row.record_count) : undefined,
      approvedCount: row.approved_count !== null && row.approved_count !== undefined ? Number(row.approved_count) : 0,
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
              (SELECT v.record_count FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id ORDER BY v.version_number DESC LIMIT 1) AS record_count,
              (SELECT COUNT(*) FROM mi_dataset_records r
                 WHERE r.dataset_id = d.dataset_id
                   AND r.tenant_id = d.tenant_id
                   AND r.validation_status = 'approved'
                   AND r.version_id = (SELECT v.version_id FROM mi_dataset_versions v WHERE v.dataset_id = d.dataset_id ORDER BY v.version_number DESC LIMIT 1)
              ) AS approved_count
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
      driftThresholdPct:
        row.drift_threshold_pct !== null && row.drift_threshold_pct !== undefined
          ? Number(row.drift_threshold_pct)
          : null,
      ...(row.freshness_score !== null && row.freshness_score !== undefined
        ? {freshnessScore: Number(row.freshness_score)}
        : {}),
      ...(row.freshness_computed_at ? {freshnessComputedAt: String(row.freshness_computed_at)} : {}),
      ...(row.verified_at ? {verifiedAt: String(row.verified_at)} : {}),
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      latestVersionNumber: row.latest_version_number !== null && row.latest_version_number !== undefined ? Number(row.latest_version_number) : undefined,
      recordCount: row.record_count !== null && row.record_count !== undefined ? Number(row.record_count) : undefined,
      approvedCount: row.approved_count !== null && row.approved_count !== undefined ? Number(row.approved_count) : 0,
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
      generationSource: (row.generation_source === 'synthetic' ? 'synthetic' : 'space') as GenerationSource,
      sourceUrl: row.source_url ? String(row.source_url) : null,
      sourceFactId: row.source_fact_id ? String(row.source_fact_id) : null,
      staleAt: row.stale_at ? String(row.stale_at) : null,
      staleDeltaId: row.stale_delta_id ? String(row.stale_delta_id) : null,
      sourceLicense: row.source_license ? String(row.source_license) : null,
      licenseSource: (row.license_source ? String(row.license_source) : 'unknown') as LicenseSource,
      retrievedAt: row.retrieved_at ? String(row.retrieved_at) : null,
      contentHash: row.content_hash ? String(row.content_hash) : null,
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
    generationSource?: GenerationSource;
    sourceUrl?: string | null;
    sourceFactId?: string | null;
    staleAt?: string | null;
    staleDeltaId?: string | null;
    sourceLicense?: string | null;
    licenseSource?: LicenseSource;
    retrievedAt?: string | null;
    contentHash?: string | null;
    reviewNotes?: string | null;
  }): Promise<DatasetRecordRecord> {
    const recordId = input.recordId ?? `drec_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_dataset_records (
        record_id, dataset_id, version_id, tenant_id, external_id, prompt, completion,
        context, source_metadata_json, quality_scores_json, validation_status, generation_source,
        source_url, source_fact_id, stale_at, stale_delta_id,
        source_license, license_source, retrieved_at, content_hash,
        review_notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        input.generationSource ?? 'space',
        input.sourceUrl ?? null,
        input.sourceFactId ?? null,
        input.staleAt ?? null,
        input.staleDeltaId ?? null,
        input.sourceLicense ?? null,
        input.licenseSource ?? 'unknown',
        input.retrievedAt ?? null,
        input.contentHash ?? null,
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
    options?: {
      status?: ValidationStatus;
      generationSource?: GenerationSource;
      license?: string;
      limit?: number;
    }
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
    if (options?.generationSource) {
      clauses.push('generation_source = ?');
      params.push(options.generationSource);
    }
    if (options?.license) {
      if (options.license === 'unknown') {
        clauses.push("(source_license IS NULL OR license_source = 'unknown')");
      } else {
        clauses.push('source_license = ?');
        params.push(options.license);
      }
    }
    const limit = Math.max(1, Math.min(5000, options?.limit ?? 200));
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

  // ── Phase 5 Lineage, Staleness & Drift Thresholds ───────────────────────────

  async updateDatasetDriftThreshold(
    tenantId: string,
    datasetId: string,
    driftThresholdPct: number | null
  ): Promise<DatasetRecord | null> {
    await this.execute(
      `UPDATE mi_datasets SET drift_threshold_pct = ?, updated_at = ? WHERE tenant_id = ? AND dataset_id = ?`,
      [driftThresholdPct, new Date().toISOString(), tenantId, datasetId]
    );
    return this.getDatasetById(tenantId, datasetId);
  }

  async markRecordsStaleBySourceUrl(input: {
    tenantId?: string | null;
    sourceUrl: string;
    staleDeltaId: string;
    staleAt?: string;
  }): Promise<{updatedCount: number; affectedDatasets: Array<{tenantId: string; datasetId: string}>}> {
    const staleAt = input.staleAt ?? new Date().toISOString();
    const clauses = ['source_url = ?'];
    const params: unknown[] = [input.sourceUrl];
    if (input.tenantId) {
      clauses.push('tenant_id = ?');
      params.push(input.tenantId);
    }

    const impactedRows = await this.queryAll(
      `SELECT DISTINCT tenant_id, dataset_id FROM mi_dataset_records WHERE ${clauses.join(' AND ')}`,
      params
    );
    if (impactedRows.length === 0) {
      return {updatedCount: 0, affectedDatasets: []};
    }

    const updateRes = await this.execute(
      `UPDATE mi_dataset_records
       SET stale_at = ?, stale_delta_id = ?, updated_at = ?
       WHERE ${clauses.join(' AND ')}`,
      [staleAt, input.staleDeltaId, staleAt, ...params]
    );

    return {
      updatedCount: updateRes.changes,
      affectedDatasets: impactedRows.map((r) => ({
        tenantId: String(r.tenant_id),
        datasetId: String(r.dataset_id),
      })),
    };
  }

  async getDatasetStalenessSummary(
    tenantId: string,
    datasetId: string,
    versionId?: string
  ): Promise<DatasetStalenessSummary | null> {
    const dataset = await this.getDatasetById(tenantId, datasetId);
    if (!dataset) return null;

    const versions = await this.listVersions(tenantId, datasetId);
    const targetVersion = versionId
      ? versions.find((v) => v.versionId === versionId)
      : versions[0];

    if (!targetVersion) {
      return {
        datasetId,
        versionId: null,
        versionNumber: null,
        totalRecords: 0,
        staleRecords: 0,
        stalePct: 0,
        driftThresholdPct: dataset.driftThresholdPct ?? null,
        breached: false,
        staleSources: [],
      };
    }

    const records = await this.listRecords(tenantId, datasetId, targetVersion.versionId, {limit: 5000});
    const staleByUrl = new Map<
      string,
      {sourceUrl: string; staleCount: number; deltaIds: Set<string>; latestStaleAt: string}
    >();
    let staleCount = 0;

    for (const r of records) {
      if (r.staleAt) {
        staleCount += 1;
        const url = r.sourceUrl || r.sourceMetadata?.sourceUrl || r.sourceMetadata?.sourceFilename || 'unknown';
        const existing = staleByUrl.get(url);
        if (!existing) {
          staleByUrl.set(url, {
            sourceUrl: url,
            staleCount: 1,
            deltaIds: new Set(r.staleDeltaId ? [r.staleDeltaId] : []),
            latestStaleAt: r.staleAt,
          });
        } else {
          existing.staleCount += 1;
          if (r.staleDeltaId) existing.deltaIds.add(r.staleDeltaId);
          if (r.staleAt > existing.latestStaleAt) existing.latestStaleAt = r.staleAt;
        }
      }
    }

    const stalePct =
      records.length > 0 ? Math.round((staleCount / records.length) * 1000) / 10 : 0;
    const threshold = dataset.driftThresholdPct ?? null;
    const breached = threshold !== null && stalePct >= threshold && staleCount > 0;

    return {
      datasetId,
      versionId: targetVersion.versionId,
      versionNumber: targetVersion.versionNumber,
      totalRecords: records.length,
      staleRecords: staleCount,
      stalePct,
      driftThresholdPct: threshold,
      breached,
      staleSources: Array.from(staleByUrl.values()).map((s) => ({
        sourceUrl: s.sourceUrl,
        staleCount: s.staleCount,
        staleDeltaIds: Array.from(s.deltaIds),
        latestStaleAt: s.latestStaleAt,
      })),
    };
  }

  // ── Phase 12: Freshness, License Tracking & Verified Datasets ──────────────

  async updateDatasetFreshness(
    tenantId: string,
    datasetId: string,
    freshnessScore: number | null,
    computedAt: string | null
  ): Promise<void> {
    await this.execute(
      `UPDATE mi_datasets
       SET freshness_score = ?, freshness_computed_at = ?
       WHERE tenant_id = ? AND dataset_id = ?`,
      [freshnessScore, computedAt, tenantId, datasetId]
    );
  }

  async invalidateDatasetFreshness(tenantId: string, datasetId: string): Promise<void> {
    await this.execute(
      `UPDATE mi_datasets
       SET freshness_computed_at = NULL
       WHERE tenant_id = ? AND dataset_id = ?`,
      [tenantId, datasetId]
    );
  }

  async updateDatasetVerifiedAt(
    tenantId: string,
    datasetId: string,
    verifiedAt: string | null
  ): Promise<void> {
    await this.execute(
      `UPDATE mi_datasets
       SET verified_at = ?, updated_at = ?
       WHERE tenant_id = ? AND dataset_id = ?`,
      [verifiedAt, new Date().toISOString(), tenantId, datasetId]
    );
  }

  async updateRecordLicense(
    tenantId: string,
    recordId: string,
    sourceLicense: string | null,
    licenseSource: LicenseSource
  ): Promise<DatasetRecordRecord | null> {
    const existing = await this.getRecordById(tenantId, recordId);
    if (!existing) return null;
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE mi_dataset_records
       SET source_license = ?, license_source = ?, updated_at = ?
       WHERE tenant_id = ? AND record_id = ?`,
      [sourceLicense, licenseSource, now, tenantId, recordId]
    );
    await this.invalidateDatasetFreshness(tenantId, existing.datasetId);
    return this.getRecordById(tenantId, recordId);
  }

  async bulkUpdateRecordLicenses(
    tenantId: string,
    datasetId: string,
    sourceLicense: string | null,
    licenseSource: LicenseSource,
    recordIds?: string[]
  ): Promise<number> {
    const now = new Date().toISOString();
    if (Array.isArray(recordIds) && recordIds.length > 0) {
      const cleanIds = recordIds.map(String).filter(Boolean);
      if (cleanIds.length === 0) return 0;
      const placeholders = cleanIds.map(() => '?').join(', ');
      const res = await this.execute(
        `UPDATE mi_dataset_records
         SET source_license = ?, license_source = ?, updated_at = ?
         WHERE tenant_id = ? AND dataset_id = ? AND record_id IN (${placeholders})`,
        [sourceLicense, licenseSource, now, tenantId, datasetId, ...cleanIds]
      );
      await this.invalidateDatasetFreshness(tenantId, datasetId);
      return res.changes;
    }

    const res = await this.execute(
      `UPDATE mi_dataset_records
       SET source_license = ?, license_source = ?, updated_at = ?
       WHERE tenant_id = ? AND dataset_id = ?`,
      [sourceLicense, licenseSource, now, tenantId, datasetId]
    );
    await this.invalidateDatasetFreshness(tenantId, datasetId);
    return res.changes;
  }

  async getLatestFactDeltaByUrls(tenantId: string, urls: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const cleanUrls = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean)));
    if (cleanUrls.length === 0) return result;

    const placeholders = cleanUrls.map(() => '?').join(', ');
    try {
      const rows = await this.queryAll(
        `SELECT t.canonical_url AS url, MAX(d.detected_at) AS latest_detected_at
         FROM fact_deltas d
         JOIN fact_watch_targets t ON t.target_id = d.target_id
         WHERE d.tenant_id = ? AND t.canonical_url IN (${placeholders})
         GROUP BY t.canonical_url`,
        [tenantId, ...cleanUrls]
      );
      for (const r of rows) {
        if (r.url && r.latest_detected_at) {
          result.set(String(r.url), String(r.latest_detected_at));
        }
      }
    } catch {
      // fact_deltas/fact_watch_targets may not exist yet in isolated unit test DBs
      try {
        const rows = await this.queryAll(
          `SELECT url, MAX(detected_at) AS latest_detected_at
           FROM fact_deltas
           WHERE tenant_id = ? AND url IN (${placeholders})
           GROUP BY url`,
          [tenantId, ...cleanUrls]
        );
        for (const r of rows) {
          if (r.url && r.latest_detected_at) {
            result.set(String(r.url), String(r.latest_detected_at));
          }
        }
      } catch {
        // Ignore if table not provisioned
      }
    }
    return result;
  }

  async getWatchCadenceSecondsByUrls(tenantId: string, urls: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    const cleanUrls = Array.from(new Set(urls.map((u) => u.trim()).filter(Boolean)));
    if (cleanUrls.length === 0) return result;

    const placeholders = cleanUrls.map(() => '?').join(', ');
    const queries = [
      `SELECT t.canonical_url AS url, t.adaptive_interval_seconds AS cadence_sec, w.check_interval_hint AS hint_sec, w.tenant_id AS w_tenant
       FROM fact_watch_targets t
       LEFT JOIN fact_watches w ON w.target_id = t.target_id AND w.tenant_id = ?
       WHERE t.canonical_url IN (${placeholders})`,
      `SELECT t.canonical_url AS url, t.cadence_seconds AS cadence_sec, w.check_interval_hint AS hint_sec, w.tenant_id AS w_tenant
       FROM fact_watch_targets t
       LEFT JOIN fact_watches w ON w.target_id = t.target_id AND w.tenant_id = ?
       WHERE t.canonical_url IN (${placeholders})`,
    ];

    for (const sql of queries) {
      try {
        const rows = await this.queryAll(sql, [tenantId, ...cleanUrls]);
        for (const r of rows) {
          const url = String(r.url ?? '');
          if (!url) continue;
          const adaptive = Number(r.cadence_sec ?? 0);
          const hint = Number(r.hint_sec ?? 0);
          const chosen = Number.isFinite(adaptive) && adaptive > 0 ? adaptive : Number.isFinite(hint) && hint > 0 ? hint : 0;
          if (chosen > 0 && (!result.has(url) || r.w_tenant === tenantId)) {
            result.set(url, chosen);
          }
        }
        return result;
      } catch {
        // Try alternate column naming (`adaptive_interval_seconds` vs `cadence_seconds`) or ignore missing table
      }
    }
    return result;
  }

  async getDomainDefaultLicense(tenantId: string, hostname: string): Promise<string | null> {
    if (!hostname) return null;
    try {
      const rows = await this.queryAll(
        `SELECT capability_type, target_url, metadata_json
         FROM sir_capabilities
         WHERE hostname = ? AND tenant_scope IN (?, '__global__') AND status = 'verified'
         ORDER BY CASE WHEN tenant_scope = ? THEN 0 ELSE 1 END
         LIMIT 20`,
        [hostname.toLowerCase(), tenantId, tenantId]
      );
      for (const r of rows) {
        const meta = safeJsonParse<Record<string, unknown>>(r.metadata_json, {});
        const cand =
          (typeof meta.spdxLicense === 'string' && meta.spdxLicense) ||
          (typeof meta.defaultLicense === 'string' && meta.defaultLicense) ||
          (typeof meta.license === 'string' && meta.license) ||
          (String(r.capability_type) === 'license' && typeof r.target_url === 'string' ? r.target_url : null);
        if (cand) return String(cand);
      }
    } catch {
      // sir_capabilities may not exist in isolated DBs
    }
    return null;
  }
}
