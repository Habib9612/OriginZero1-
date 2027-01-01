/**
 * OriginZero Model Intelligence — Phase 7 Evaluation Dual-Driver Store (SQLite & PostgreSQL).
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {ensureTrainingStudioSqliteSchema} from '../datasets/datasetStore.ts';
import {
  EvaluationError,
  type ComparisonReport,
  type EvaluationResultRecord,
  type EvaluationRunRecord,
  type EvaluationRunStatus,
  type EvaluationRunType,
  type EvaluationRunMetricsSummary,
  type ImprovementRecommendationRecord,
  type ImprovementCategory,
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

export class EvaluationStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;
  private readonly migratedSqlite = new WeakSet<DatabaseSync>();

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  private ensureSqliteEvaluationColumns(db: DatabaseSync): void {
    if (this.migratedSqlite.has(db)) return;
    ensureTrainingStudioSqliteSchema(db);
    const rows = db.prepare('PRAGMA table_info(mi_evaluation_runs)').all() as Array<{name?: string}>;
    if (rows.length > 0) {
      const cols = new Set(rows.map((r) => String(r.name)));
      if (!cols.has('run_type')) {
        db.exec("ALTER TABLE mi_evaluation_runs ADD COLUMN run_type TEXT NOT NULL DEFAULT 'single'");
      }
      if (!cols.has('base_model_id')) {
        db.exec('ALTER TABLE mi_evaluation_runs ADD COLUMN base_model_id TEXT');
      }
      if (!cols.has('tuned_model_id')) {
        db.exec('ALTER TABLE mi_evaluation_runs ADD COLUMN tuned_model_id TEXT');
      }
      if (!cols.has('dataset_split')) {
        db.exec('ALTER TABLE mi_evaluation_runs ADD COLUMN dataset_split TEXT');
      }
      if (!cols.has('comparison_report_json')) {
        db.exec('ALTER TABLE mi_evaluation_runs ADD COLUMN comparison_report_json TEXT');
      }
      if (!cols.has('regression_detected')) {
        db.exec('ALTER TABLE mi_evaluation_runs ADD COLUMN regression_detected INTEGER NOT NULL DEFAULT 0');
      }
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_mi_eval_runs_type ON mi_evaluation_runs(tenant_id, run_type, created_at DESC)'
      );
      this.migratedSqlite.add(db);
    }
  }

  private resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      this.ensureSqliteEvaluationColumns(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync};
    const raw = (pDb as unknown as {db?: DatabaseSync; rawDb?: DatabaseSync}).rawDb ??
      (pDb as unknown as {db?: DatabaseSync}).db;
    if (!raw) {
      throw new EvaluationError('Database handle unavailable for evaluation.', 503, 'DB_UNAVAILABLE');
    }
    this.ensureSqliteEvaluationColumns(raw);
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

  // ── Evaluation Runs ────────────────────────────────────────────────────────

  private mapRunRow(row: any): EvaluationRunRecord {
    const splitRaw = row.dataset_split ? String(row.dataset_split) : null;
    const datasetSplit =
      splitRaw === 'train' || splitRaw === 'val' || splitRaw === 'all' ? splitRaw : null;
    return {
      runId: String(row.run_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      name: String(row.name),
      datasetId: String(row.dataset_id),
      datasetVersionId: String(row.dataset_version_id),
      modelId: String(row.model_id),
      provider: String(row.provider),
      modelName: String(row.model_name),
      status: String(row.status ?? 'running') as EvaluationRunStatus,
      runType: (row.run_type === 'compare' ? 'compare' : 'single') as EvaluationRunType,
      baseModelId: row.base_model_id ? String(row.base_model_id) : null,
      tunedModelId: row.tuned_model_id ? String(row.tuned_model_id) : null,
      datasetSplit,
      comparisonReport: row.comparison_report_json
        ? safeJsonParse<ComparisonReport | null>(row.comparison_report_json, null)
        : null,
      regressionDetected: Number(row.regression_detected ?? 0) === 1,
      metricsSummary: safeJsonParse(row.metrics_summary_json, {
        totalEvaluated: 0,
        passedCount: 0,
        failedCount: 0,
        passRatePct: 0,
        avgAnswerCorrectness: 0,
        avgFaithfulness: 0,
        avgContextRelevance: 0,
        avgCitationAccuracy: 0,
      }),
      totalCostUsd: Number(row.total_cost_usd ?? 0),
      totalTokens: Number(row.total_tokens ?? 0),
      avgLatencyMs: Number(row.avg_latency_ms ?? 0),
      createdAt: String(row.created_at),
      completedAt: row.completed_at ? String(row.completed_at) : null,
    };
  }

  async createRun(input: {
    runId?: string;
    tenantId: string;
    projectId?: string | null;
    name: string;
    datasetId: string;
    datasetVersionId: string;
    modelId: string;
    provider: string;
    modelName: string;
    runType?: EvaluationRunType;
    baseModelId?: string | null;
    tunedModelId?: string | null;
    datasetSplit?: 'train' | 'val' | 'all' | null;
  }): Promise<EvaluationRunRecord> {
    const runId = input.runId ?? `eval_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_evaluation_runs (
        run_id, tenant_id, project_id, name, dataset_id, dataset_version_id,
        model_id, provider, model_name, status, run_type, base_model_id,
        tuned_model_id, dataset_split, comparison_report_json, regression_detected,
        metrics_summary_json, total_cost_usd, total_tokens, avg_latency_ms, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, NULL, 0, '{}', 0.0, 0, 0.0, ?, NULL)`,
      [
        runId,
        input.tenantId,
        input.projectId ?? null,
        input.name.trim(),
        input.datasetId,
        input.datasetVersionId,
        input.modelId,
        input.provider,
        input.modelName,
        input.runType ?? 'single',
        input.baseModelId ?? null,
        input.tunedModelId ?? null,
        input.datasetSplit ?? null,
        now,
      ]
    );
    return (await this.getRunById(input.tenantId, runId))!;
  }

  async getRunById(tenantId: string, runId: string): Promise<EvaluationRunRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_evaluation_runs WHERE tenant_id = ? AND run_id = ? LIMIT 1`,
      [tenantId, runId]
    );
    return row ? this.mapRunRow(row) : null;
  }

  async listRuns(tenantId: string, datasetId?: string): Promise<EvaluationRunRecord[]> {
    const clauses: string[] = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (datasetId) {
      clauses.push('dataset_id = ?');
      params.push(datasetId);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_evaluation_runs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`,
      params
    );
    return rows.map((r) => this.mapRunRow(r));
  }

  async updateRunCompleted(
    tenantId: string,
    runId: string,
    summary: EvaluationRunMetricsSummary,
    totalCost: number,
    totalTokens: number,
    avgLatency: number,
    options?: {
      comparisonReport?: ComparisonReport | null;
      regressionDetected?: boolean;
    }
  ): Promise<void> {
    await this.execute(
      `UPDATE mi_evaluation_runs
       SET status = 'completed', metrics_summary_json = ?, total_cost_usd = ?,
           total_tokens = ?, avg_latency_ms = ?, comparison_report_json = ?,
           regression_detected = ?, completed_at = ?
       WHERE tenant_id = ? AND run_id = ?`,
      [
        JSON.stringify(summary),
        totalCost,
        totalTokens,
        avgLatency,
        options?.comparisonReport ? JSON.stringify(options.comparisonReport) : null,
        options?.regressionDetected ? 1 : 0,
        new Date().toISOString(),
        tenantId,
        runId,
      ]
    );
  }

  // ── Results ────────────────────────────────────────────────────────────────

  private mapResultRow(row: any): EvaluationResultRecord {
    return {
      resultId: String(row.result_id),
      runId: String(row.run_id),
      tenantId: String(row.tenant_id),
      recordId: String(row.record_id),
      prompt: String(row.prompt),
      expectedCompletion: String(row.expected_completion),
      actualCompletion: String(row.actual_completion),
      metrics: safeJsonParse(row.metrics_json, {
        answerCorrectness: 100,
        faithfulness: 100,
        contextRelevance: 100,
        citationAccuracy: 100,
        hallucinationIndicator: false,
        abstentionBehavior: false,
      }),
      evidenceRefs: safeJsonParse<string[]>(row.evidence_refs_json, []),
      latencyMs: Number(row.latency_ms ?? 0),
      tokenCount: Number(row.token_count ?? 0),
      estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
      passed: Number(row.passed ?? 0) === 1,
      createdAt: String(row.created_at),
    };
  }

  async saveResult(input: {
    runId: string;
    tenantId: string;
    recordId: string;
    prompt: string;
    expectedCompletion: string;
    actualCompletion: string;
    metrics: EvaluationResultRecord['metrics'];
    evidenceRefs: string[];
    latencyMs: number;
    tokenCount: number;
    estimatedCostUsd: number;
    passed: boolean;
  }): Promise<void> {
    const resultId = `evres_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await this.execute(
      `INSERT INTO mi_evaluation_results (
        result_id, run_id, tenant_id, record_id, prompt, expected_completion,
        actual_completion, metrics_json, evidence_refs_json, latency_ms,
        token_count, estimated_cost_usd, passed, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        resultId,
        input.runId,
        input.tenantId,
        input.recordId,
        input.prompt,
        input.expectedCompletion,
        input.actualCompletion,
        JSON.stringify(input.metrics),
        JSON.stringify(input.evidenceRefs),
        input.latencyMs,
        input.tokenCount,
        input.estimatedCostUsd,
        input.passed ? 1 : 0,
        new Date().toISOString(),
      ]
    );
  }

  async listResultsForRun(tenantId: string, runId: string): Promise<EvaluationResultRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_evaluation_results WHERE tenant_id = ? AND run_id = ? ORDER BY created_at ASC`,
      [tenantId, runId]
    );
    return rows.map((r) => this.mapResultRow(r));
  }

  // ── Recommendations ────────────────────────────────────────────────────────

  async saveRecommendation(input: {
    tenantId: string;
    runId?: string | null;
    category: ImprovementCategory;
    title: string;
    description: string;
    actionableGuidance: string;
  }): Promise<void> {
    const recommendationId = `rec_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await this.execute(
      `INSERT INTO mi_improvement_recommendations (
        recommendation_id, tenant_id, run_id, category, title, description, actionable_guidance, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        recommendationId,
        input.tenantId,
        input.runId ?? null,
        input.category,
        input.title.trim(),
        input.description.trim(),
        input.actionableGuidance.trim(),
        new Date().toISOString(),
      ]
    );
  }

  async listRecommendations(tenantId: string, runId?: string): Promise<ImprovementRecommendationRecord[]> {
    const clauses: string[] = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (runId) {
      clauses.push('run_id = ?');
      params.push(runId);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_improvement_recommendations WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`,
      params
    );
    return rows.map((r) => ({
      recommendationId: String(r.recommendation_id),
      tenantId: String(r.tenant_id),
      runId: r.run_id ? String(r.run_id) : null,
      category: String(r.category) as ImprovementCategory,
      title: String(r.title),
      description: String(r.description),
      actionableGuidance: String(r.actionable_guidance),
      createdAt: String(r.created_at),
    }));
  }
}
