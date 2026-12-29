/**
 * OriginZero Model Intelligence — Phase 10 Distillation Jobs Dual-Driver Store (SQLite & PostgreSQL).
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {
  ACTIVE_DISTILLATION_STATUSES,
  DistillationError,
  type DistillationJob,
  type DistillationStatus,
  type DistillationTaskType,
  type TeacherType,
} from './types.ts';

export const SQLITE_DISTILLATION_JOBS_UP_SQL = `
CREATE TABLE IF NOT EXISTS distillation_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  teacher_model_id TEXT NOT NULL,
  teacher_type TEXT NOT NULL DEFAULT 'provider_api' CHECK (
    teacher_type IN ('open_weight', 'provider_api', 'local', 'custom')
  ),
  student_name TEXT NOT NULL,
  source_space_id TEXT,
  source_dataset_id TEXT,
  task_type TEXT NOT NULL CHECK (task_type IN ('instruction', 'chat', 'qa')),
  target_record_count INTEGER NOT NULL,
  quality_threshold INTEGER NOT NULL DEFAULT 60,
  custom_template TEXT,
  template_version TEXT NOT NULL DEFAULT '1.0.0',
  auto_train INTEGER NOT NULL DEFAULT 0,
  auto_eval INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'generating',
      'validating',
      'dataset_ready',
      'training',
      'evaluating',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  generated_count INTEGER NOT NULL DEFAULT 0,
  accepted_count INTEGER NOT NULL DEFAULT 0,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  teacher_cost_cents REAL NOT NULL DEFAULT 0,
  dataset_id TEXT,
  dataset_version_id TEXT,
  finetune_job_id TEXT,
  student_model_id TEXT,
  eval_run_id TEXT,
  teacher_eval_run_id TEXT,
  error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_distillation_jobs_tenant_created
  ON distillation_jobs(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_distillation_jobs_tenant_status
  ON distillation_jobs(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_distillation_jobs_tenant_dataset
  ON distillation_jobs(tenant_id, dataset_id);
`;

const initializedSqliteConnections = new WeakSet<DatabaseSync>();

export function applySqliteDistillationSchema(db: DatabaseSync): void {
  if (initializedSqliteConnections.has(db)) return;
  db.exec(SQLITE_DISTILLATION_JOBS_UP_SQL);
  initializedSqliteConnections.add(db);
}

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function mapRow(row: Record<string, unknown>): DistillationJob {
  return {
    jobId: String(row.job_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    teacherModelId: String(row.teacher_model_id),
    teacherType: String(row.teacher_type ?? 'provider_api') as TeacherType,
    studentName: String(row.student_name),
    sourceSpaceId: row.source_space_id ? String(row.source_space_id) : null,
    sourceDatasetId: row.source_dataset_id ? String(row.source_dataset_id) : null,
    taskType: String(row.task_type) as DistillationTaskType,
    targetRecordCount: Number(row.target_record_count ?? 0),
    qualityThreshold: Number(row.quality_threshold ?? 60),
    customTemplate: row.custom_template ? String(row.custom_template) : null,
    templateVersion: String(row.template_version ?? '1.0.0'),
    autoTrain: Number(row.auto_train ?? 0) === 1 || row.auto_train === true,
    autoEval: Number(row.auto_eval ?? 0) === 1 || row.auto_eval === true,
    status: String(row.status) as DistillationStatus,
    generatedCount: Number(row.generated_count ?? 0),
    acceptedCount: Number(row.accepted_count ?? 0),
    rejectedCount: Number(row.rejected_count ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    teacherCostCents: Number(Number(row.teacher_cost_cents ?? 0).toFixed(4)),
    datasetId: row.dataset_id ? String(row.dataset_id) : null,
    datasetVersionId: row.dataset_version_id ? String(row.dataset_version_id) : null,
    finetuneJobId: row.finetune_job_id ? String(row.finetune_job_id) : null,
    studentModelId: row.student_model_id ? String(row.student_model_id) : null,
    evalRunId: row.eval_run_id ? String(row.eval_run_id) : null,
    teacherEvalRunId: row.teacher_eval_run_id ? String(row.teacher_eval_run_id) : null,
    error: row.error ? String(row.error) : null,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

export class DistillationStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  private resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      applySqliteDistillationSchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync};
    const raw =
      (pDb as unknown as {db?: DatabaseSync; rawDb?: DatabaseSync}).rawDb ??
      (pDb as unknown as {db?: DatabaseSync}).db;
    if (!raw) {
      throw new DistillationError('Database handle unavailable for distillation jobs.', 503, 'DB_UNAVAILABLE');
    }
    applySqliteDistillationSchema(raw);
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

  async createJob(input: {
    jobId: string;
    tenantId: string;
    projectId?: string | null;
    teacherModelId: string;
    teacherType: TeacherType;
    studentName: string;
    sourceSpaceId?: string | null;
    sourceDatasetId?: string | null;
    taskType: DistillationTaskType;
    targetRecordCount: number;
    qualityThreshold: number;
    customTemplate?: string | null;
    templateVersion: string;
    autoTrain: boolean;
    autoEval: boolean;
    status?: DistillationStatus;
    createdByUserId?: string | null;
  }): Promise<DistillationJob> {
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO distillation_jobs (
        job_id, tenant_id, project_id, teacher_model_id, teacher_type, student_name,
        source_space_id, source_dataset_id, task_type, target_record_count,
        quality_threshold, custom_template, template_version, auto_train, auto_eval,
        status, generated_count, accepted_count, rejected_count, duplicate_count,
        teacher_cost_cents, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, ?, ?, ?)`,
      [
        input.jobId,
        input.tenantId,
        input.projectId ?? null,
        input.teacherModelId,
        input.teacherType,
        input.studentName,
        input.sourceSpaceId ?? null,
        input.sourceDatasetId ?? null,
        input.taskType,
        input.targetRecordCount,
        input.qualityThreshold,
        input.customTemplate ?? null,
        input.templateVersion,
        input.autoTrain ? 1 : 0,
        input.autoEval ? 1 : 0,
        input.status ?? 'queued',
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    const created = await this.getJobById(input.tenantId, input.jobId);
    if (!created) {
      throw new DistillationError('Failed to persist distillation job.', 500, 'PERSISTENCE_ERROR');
    }
    return created;
  }

  async getJobById(tenantId: string, jobId: string): Promise<DistillationJob | null> {
    const row = await this.queryOne(
      `SELECT * FROM distillation_jobs WHERE tenant_id = ? AND job_id = ?`,
      [tenantId, jobId]
    );
    return row ? mapRow(row) : null;
  }

  async listJobs(tenantId: string, limit = 100): Promise<DistillationJob[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = await this.queryAll(
      `SELECT * FROM distillation_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantId, safeLimit]
    );
    return rows.map(mapRow);
  }

  async countActiveJobsByTenant(tenantId: string): Promise<number> {
    const placeholders = ACTIVE_DISTILLATION_STATUSES.map(() => '?').join(', ');
    const row = await this.queryOne(
      `SELECT COUNT(*) AS cnt FROM distillation_jobs WHERE tenant_id = ? AND status IN (${placeholders})`,
      [tenantId, ...ACTIVE_DISTILLATION_STATUSES]
    );
    return Number(row?.cnt ?? 0);
  }

  async updateJob(
    tenantId: string,
    jobId: string,
    patch: Partial<{
      status: DistillationStatus;
      generatedCount: number;
      acceptedCount: number;
      rejectedCount: number;
      duplicateCount: number;
      teacherCostCents: number;
      datasetId: string | null;
      datasetVersionId: string | null;
      finetuneJobId: string | null;
      studentModelId: string | null;
      evalRunId: string | null;
      teacherEvalRunId: string | null;
      error: string | null;
      completedAt: string | null;
    }>
  ): Promise<DistillationJob | null> {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.generatedCount !== undefined) {
      sets.push('generated_count = ?');
      params.push(patch.generatedCount);
    }
    if (patch.acceptedCount !== undefined) {
      sets.push('accepted_count = ?');
      params.push(patch.acceptedCount);
    }
    if (patch.rejectedCount !== undefined) {
      sets.push('rejected_count = ?');
      params.push(patch.rejectedCount);
    }
    if (patch.duplicateCount !== undefined) {
      sets.push('duplicate_count = ?');
      params.push(patch.duplicateCount);
    }
    if (patch.teacherCostCents !== undefined) {
      sets.push('teacher_cost_cents = ?');
      params.push(Number(patch.teacherCostCents.toFixed(4)));
    }
    if (patch.datasetId !== undefined) {
      sets.push('dataset_id = ?');
      params.push(patch.datasetId);
    }
    if (patch.datasetVersionId !== undefined) {
      sets.push('dataset_version_id = ?');
      params.push(patch.datasetVersionId);
    }
    if (patch.finetuneJobId !== undefined) {
      sets.push('finetune_job_id = ?');
      params.push(patch.finetuneJobId);
    }
    if (patch.studentModelId !== undefined) {
      sets.push('student_model_id = ?');
      params.push(patch.studentModelId);
    }
    if (patch.evalRunId !== undefined) {
      sets.push('eval_run_id = ?');
      params.push(patch.evalRunId);
    }
    if (patch.teacherEvalRunId !== undefined) {
      sets.push('teacher_eval_run_id = ?');
      params.push(patch.teacherEvalRunId);
    }
    if (patch.error !== undefined) {
      sets.push('error = ?');
      params.push(patch.error);
    }
    if (patch.completedAt !== undefined) {
      sets.push('completed_at = ?');
      params.push(patch.completedAt);
    }

    if (sets.length === 0) {
      return this.getJobById(tenantId, jobId);
    }

    sets.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(tenantId, jobId);

    await this.execute(
      `UPDATE distillation_jobs SET ${sets.join(', ')} WHERE tenant_id = ? AND job_id = ?`,
      params
    );
    return this.getJobById(tenantId, jobId);
  }
}
