/**
 * OriginZero Model Intelligence — Fine-Tuning Jobs Dual-Driver Store (SQLite & PostgreSQL).
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {
  FinetuneHyperparameters,
  FinetuneJobRecord,
  FinetuneJobStatus,
  FinetuneMetrics,
  FinetuneProviderId,
} from './types.ts';

export const SQLITE_FINETUNE_JOBS_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_finetune_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  dataset_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  base_model TEXT NOT NULL,
  credential_id TEXT,
  endpoint_url TEXT,
  training_file_id TEXT,
  provider_job_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  fine_tuned_model TEXT,
  registered_model_id TEXT,
  adapter_name TEXT,
  val_split_ratio REAL,
  comparison_eval_run_id TEXT,
  error_hint TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  hyperparameters_json TEXT NOT NULL DEFAULT '{}',
  cost REAL,
  error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_tenant_created
  ON mi_finetune_jobs(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_tenant_status
  ON mi_finetune_jobs(tenant_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_tenant_dataset
  ON mi_finetune_jobs(tenant_id, dataset_id, version_id);

CREATE INDEX IF NOT EXISTS idx_mi_finetune_jobs_provider_job
  ON mi_finetune_jobs(tenant_id, provider_job_id);
`;

const initializedSqliteConnections = new WeakSet<DatabaseSync>();

export function applySqliteFinetuneJobsSchema(db: DatabaseSync): void {
  if (initializedSqliteConnections.has(db)) return;
  db.exec(SQLITE_FINETUNE_JOBS_UP_SQL);
  const cols = new Set(
    (db.prepare('PRAGMA table_info(mi_finetune_jobs)').all() as Array<{name?: string}>).map((r) =>
      String(r.name)
    )
  );
  if (!cols.has('adapter_name')) {
    db.exec('ALTER TABLE mi_finetune_jobs ADD COLUMN adapter_name TEXT');
  }
  if (!cols.has('val_split_ratio')) {
    db.exec('ALTER TABLE mi_finetune_jobs ADD COLUMN val_split_ratio REAL');
  }
  if (!cols.has('comparison_eval_run_id')) {
    db.exec('ALTER TABLE mi_finetune_jobs ADD COLUMN comparison_eval_run_id TEXT');
  }
  if (!cols.has('error_hint')) {
    db.exec('ALTER TABLE mi_finetune_jobs ADD COLUMN error_hint TEXT');
  }
  initializedSqliteConnections.add(db);
}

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

function mapRow(row: Record<string, unknown>): FinetuneJobRecord {
  const costRaw = row.cost;
  const costNum =
    costRaw === null || costRaw === undefined || costRaw === ''
      ? null
      : Number(costRaw);
  return {
    jobId: String(row.job_id),
    tenantId: String(row.tenant_id),
    datasetId: String(row.dataset_id),
    versionId: String(row.version_id),
    provider: String(row.provider) as FinetuneProviderId,
    baseModel: String(row.base_model),
    credentialId: row.credential_id ? String(row.credential_id) : null,
    endpointUrl: row.endpoint_url ? String(row.endpoint_url) : null,
    trainingFileId: row.training_file_id ? String(row.training_file_id) : null,
    providerJobId: row.provider_job_id ? String(row.provider_job_id) : null,
    status: String(row.status) as FinetuneJobStatus,
    fineTunedModel: row.fine_tuned_model ? String(row.fine_tuned_model) : null,
    registeredModelId: row.registered_model_id ? String(row.registered_model_id) : null,
    adapterName: row.adapter_name ? String(row.adapter_name) : null,
    valSplitRatio:
      row.val_split_ratio !== null && row.val_split_ratio !== undefined && row.val_split_ratio !== ''
        ? Number(row.val_split_ratio)
        : null,
    comparisonEvalRunId: row.comparison_eval_run_id ? String(row.comparison_eval_run_id) : null,
    errorHint: row.error_hint ? String(row.error_hint) : null,
    metrics: safeJsonParse<FinetuneMetrics>(row.metrics_json, {}),
    hyperparameters: safeJsonParse<FinetuneHyperparameters>(row.hyperparameters_json, {}),
    cost: costNum !== null && Number.isFinite(costNum) ? costNum : null,
    error: row.error === null || row.error === undefined ? null : String(row.error),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class FinetuningStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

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
      applySqliteFinetuneJobsSchema(this.explicitSqlite);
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
    applySqliteFinetuneJobsSchema(sqliteDb);
    return {driver: 'sqlite', sqliteDb};
  }

  private async queryAll(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      const res = await backend.pgAdapter.executeQuery(toPgPlaceholders(sql), params);
      return res.rows as Array<Record<string, unknown>>;
    }
    const stmt = backend.sqliteDb.prepare(sql);
    return stmt.all(...(params as any[])) as Array<Record<string, unknown>>;
  }

  private async queryOne(sql: string, params: unknown[] = []): Promise<Record<string, unknown> | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private async runExec(sql: string, params: unknown[] = []): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      await backend.pgAdapter.executeQuery(toPgPlaceholders(sql), params);
      return;
    }
    const stmt = backend.sqliteDb.prepare(sql);
    stmt.run(...(params as any[]));
  }

  async createJob(input: {
    jobId: string;
    tenantId: string;
    datasetId: string;
    versionId: string;
    provider: FinetuneProviderId;
    baseModel: string;
    credentialId?: string | null;
    endpointUrl?: string | null;
    trainingFileId?: string | null;
    providerJobId?: string | null;
    status?: FinetuneJobStatus;
    fineTunedModel?: string | null;
    registeredModelId?: string | null;
    adapterName?: string | null;
    valSplitRatio?: number | null;
    comparisonEvalRunId?: string | null;
    errorHint?: string | null;
    metrics?: FinetuneMetrics;
    hyperparameters?: FinetuneHyperparameters;
    cost?: number | null;
    error?: string | null;
    createdByUserId?: string | null;
  }): Promise<FinetuneJobRecord> {
    const now = new Date().toISOString();
    await this.runExec(
      `INSERT INTO mi_finetune_jobs (
        job_id, tenant_id, dataset_id, version_id, provider, base_model,
        credential_id, endpoint_url, training_file_id, provider_job_id,
        status, fine_tuned_model, registered_model_id, adapter_name,
        val_split_ratio, comparison_eval_run_id, error_hint,
        metrics_json, hyperparameters_json, cost, error, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.jobId,
        input.tenantId,
        input.datasetId,
        input.versionId,
        input.provider,
        input.baseModel,
        input.credentialId ?? null,
        input.endpointUrl ?? null,
        input.trainingFileId ?? null,
        input.providerJobId ?? null,
        input.status ?? 'queued',
        input.fineTunedModel ?? null,
        input.registeredModelId ?? null,
        input.adapterName ?? null,
        input.valSplitRatio ?? null,
        input.comparisonEvalRunId ?? null,
        input.errorHint ?? null,
        JSON.stringify(input.metrics ?? {}),
        JSON.stringify(input.hyperparameters ?? {}),
        input.cost ?? null,
        input.error ?? null,
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    const created = await this.getJobById(input.tenantId, input.jobId);
    if (!created) {
      throw new Error('Failed to load newly created fine-tuning job.');
    }
    return created;
  }

  async getJobById(tenantId: string, jobId: string): Promise<FinetuneJobRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_finetune_jobs WHERE tenant_id = ? AND job_id = ?`,
      [tenantId, jobId]
    );
    return row ? mapRow(row) : null;
  }

  async listJobs(
    tenantId: string,
    options: {datasetId?: string; limit?: number} = {}
  ): Promise<FinetuneJobRecord[]> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (options.datasetId) {
      clauses.push('dataset_id = ?');
      params.push(options.datasetId);
    }
    const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
    params.push(limit);
    const rows = await this.queryAll(
      `SELECT * FROM mi_finetune_jobs
        WHERE ${clauses.join(' AND ')}
        ORDER BY created_at DESC
        LIMIT ?`,
      params
    );
    return rows.map(mapRow);
  }

  async updateJob(
    tenantId: string,
    jobId: string,
    patch: {
      status?: FinetuneJobStatus;
      providerJobId?: string | null;
      trainingFileId?: string | null;
      fineTunedModel?: string | null;
      registeredModelId?: string | null;
      adapterName?: string | null;
      valSplitRatio?: number | null;
      comparisonEvalRunId?: string | null;
      errorHint?: string | null;
      metrics?: FinetuneMetrics;
      cost?: number | null;
      error?: string | null;
    }
  ): Promise<FinetuneJobRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.providerJobId !== undefined) {
      sets.push('provider_job_id = ?');
      params.push(patch.providerJobId);
    }
    if (patch.trainingFileId !== undefined) {
      sets.push('training_file_id = ?');
      params.push(patch.trainingFileId);
    }
    if (patch.fineTunedModel !== undefined) {
      sets.push('fine_tuned_model = ?');
      params.push(patch.fineTunedModel);
    }
    if (patch.registeredModelId !== undefined) {
      sets.push('registered_model_id = ?');
      params.push(patch.registeredModelId);
    }
    if (patch.adapterName !== undefined) {
      sets.push('adapter_name = ?');
      params.push(patch.adapterName);
    }
    if (patch.valSplitRatio !== undefined) {
      sets.push('val_split_ratio = ?');
      params.push(patch.valSplitRatio);
    }
    if (patch.comparisonEvalRunId !== undefined) {
      sets.push('comparison_eval_run_id = ?');
      params.push(patch.comparisonEvalRunId);
    }
    if (patch.errorHint !== undefined) {
      sets.push('error_hint = ?');
      params.push(patch.errorHint);
    }
    if (patch.metrics !== undefined) {
      sets.push('metrics_json = ?');
      params.push(JSON.stringify(patch.metrics));
    }
    if (patch.cost !== undefined) {
      sets.push('cost = ?');
      params.push(patch.cost);
    }
    if (patch.error !== undefined) {
      sets.push('error = ?');
      params.push(patch.error);
    }

    if (sets.length === 0) {
      return this.getJobById(tenantId, jobId);
    }

    sets.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(tenantId, jobId);

    await this.runExec(
      `UPDATE mi_finetune_jobs
          SET ${sets.join(', ')}
        WHERE tenant_id = ? AND job_id = ?`,
      params
    );
    return this.getJobById(tenantId, jobId);
  }
}
