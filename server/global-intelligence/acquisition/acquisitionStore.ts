/**
 * OriginZero GIE-07 — Dual-Driver Store for Acquisition Runs & Signals.
 *
 * Strictly tenant-scoped and parameterized for both SQLite and PostgreSQL.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {
  AcquisitionRunRecord,
  AcquisitionRunStatus,
  AcquisitionSourceType,
  AcquisitionStats,
  SignalPayload,
  SignalRecord,
  SignalStatus,
  SignalType,
} from './types.ts';

export const SQLITE_GIE_ACQUISITION_UP_SQL = `
CREATE TABLE IF NOT EXISTS gie_acquisition_runs (
  run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('url', 'document', 'snapshot')),
  source_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  signals_extracted INTEGER NOT NULL DEFAULT 0,
  proposals_created INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_gie_acq_runs_tenant_created
  ON gie_acquisition_runs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gie_signals (
  signal_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES gie_acquisition_runs(run_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  signal_type TEXT NOT NULL CHECK (signal_type IN ('entity', 'relationship', 'claim')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'proposed', 'rejected', 'accepted')),
  review_ref_id TEXT,
  review_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE (tenant_id, content_hash)
);

CREATE INDEX IF NOT EXISTS idx_gie_signals_tenant_status
  ON gie_signals(tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gie_signals_content_hash
  ON gie_signals(content_hash);

CREATE INDEX IF NOT EXISTS idx_gie_signals_run_id
  ON gie_signals(run_id);
`;

const initializedSqlite = new WeakSet<DatabaseSync>();

export function applySqliteGieAcquisitionSchema(db: DatabaseSync): void {
  if (initializedSqlite.has(db)) return;
  db.exec(SQLITE_GIE_ACQUISITION_UP_SQL);
  initializedSqlite.add(db);
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapRunRow(row: Record<string, unknown>): AcquisitionRunRecord {
  return {
    runId: String(row.run_id),
    tenantId: String(row.tenant_id),
    sourceType: String(row.source_type) as AcquisitionSourceType,
    sourceRef: String(row.source_ref),
    status: String(row.status) as AcquisitionRunStatus,
    signalsExtracted: Number(row.signals_extracted ?? 0),
    proposalsCreated: Number(row.proposals_created ?? 0),
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

function mapSignalRow(row: Record<string, unknown>): SignalRecord {
  return {
    signalId: String(row.signal_id),
    runId: String(row.run_id),
    tenantId: String(row.tenant_id),
    signalType: String(row.signal_type) as SignalType,
    payload: safeParseJson<SignalPayload>(row.payload_json, {
      kind: 'claim',
      subjectName: '',
      subjectCanonical: '',
      predicateKey: 'HAS_STATEMENT',
      literalValueText: '',
      statement: '',
      provenance: {
        sourceType: 'url',
        sourceRef: '',
        extractionMethod: 'pattern:heuristic',
        extractedAt: String(row.created_at),
        evidenceSpan: '',
      },
    }),
    contentHash: String(row.content_hash),
    confidence: Number(row.confidence ?? 0),
    status: String(row.status) as SignalStatus,
    reviewRefId: row.review_ref_id ? String(row.review_ref_id) : null,
    reviewReason: row.review_reason ? String(row.review_reason) : null,
    createdAt: String(row.created_at),
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

export class AcquisitionStore {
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
      applySqliteGieAcquisitionSchema(this.explicitSqlite);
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
    applySqliteGieAcquisitionSchema(sqliteDb);
    return {driver: 'sqlite', sqliteDb};
  }

  private async queryAll(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      let i = 0;
      const pgSql = sql.replace(/\?/g, () => `$${++i}`);
      const res = await backend.pgAdapter.executeQuery(pgSql, params);
      return res.rows as Array<Record<string, unknown>>;
    }
    return backend.sqliteDb.prepare(sql).all(...(params as any[])) as Array<Record<string, unknown>>;
  }

  private async queryOne(sql: string, params: unknown[] = []): Promise<Record<string, unknown> | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private async execute(sql: string, params: unknown[] = []): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      let i = 0;
      const pgSql = sql.replace(/\?/g, () => `$${++i}`);
      await backend.pgAdapter.executeQuery(pgSql, params);
      return;
    }
    backend.sqliteDb.prepare(sql).run(...(params as any[]));
  }

  // ---- Runs ----

  async insertRun(record: AcquisitionRunRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_acquisition_runs (
         run_id, tenant_id, source_type, source_ref, status,
         signals_extracted, proposals_created, error, created_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.runId,
        record.tenantId,
        record.sourceType,
        record.sourceRef,
        record.status,
        record.signalsExtracted,
        record.proposalsCreated,
        record.error,
        record.createdAt,
        record.completedAt,
      ]
    );
  }

  async updateRun(params: {
    runId: string;
    tenantId: string;
    status: AcquisitionRunStatus;
    signalsExtracted: number;
    proposalsCreated: number;
    error: string | null;
    completedAt: string | null;
  }): Promise<void> {
    await this.execute(
      `UPDATE gie_acquisition_runs
       SET status = ?, signals_extracted = ?, proposals_created = ?, error = ?, completed_at = ?
       WHERE run_id = ? AND tenant_id = ?`,
      [
        params.status,
        params.signalsExtracted,
        params.proposalsCreated,
        params.error,
        params.completedAt,
        params.runId,
        params.tenantId,
      ]
    );
  }

  async getRunById(runId: string, tenantId: string): Promise<AcquisitionRunRecord | null> {
    const row = await this.queryOne(
      'SELECT * FROM gie_acquisition_runs WHERE run_id = ? AND tenant_id = ? LIMIT 1',
      [runId, tenantId]
    );
    return row ? mapRunRow(row) : null;
  }

  async listRuns(tenantId: string, limit = 50): Promise<AcquisitionRunRecord[]> {
    const safeLimit = Math.min(200, Math.max(1, limit));
    const rows = await this.queryAll(
      'SELECT * FROM gie_acquisition_runs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
      [tenantId, safeLimit]
    );
    return rows.map(mapRunRow);
  }

  // ---- Signals ----

  /**
   * Inserts a signal if (tenant_id, content_hash) does not already exist.
   * Returns true if inserted, false if deduplicated.
   */
  async insertSignalIfNew(record: SignalRecord): Promise<boolean> {
    const backend = this.resolveBackend();
    const sql =
      backend.driver === 'postgres'
        ? `INSERT INTO gie_signals (
             signal_id, run_id, tenant_id, signal_type, payload_json,
             content_hash, confidence, status, review_ref_id, review_reason,
             created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (tenant_id, content_hash) DO NOTHING
           RETURNING signal_id`
        : `INSERT OR IGNORE INTO gie_signals (
             signal_id, run_id, tenant_id, signal_type, payload_json,
             content_hash, confidence, status, review_ref_id, review_reason,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    const params = [
      record.signalId,
      record.runId,
      record.tenantId,
      record.signalType,
      JSON.stringify(record.payload),
      record.contentHash,
      record.confidence,
      record.status,
      record.reviewRefId,
      record.reviewReason,
      record.createdAt,
      record.updatedAt,
    ];

    if (backend.driver === 'postgres') {
      const res = await backend.pgAdapter.executeQuery(sql, params);
      return (res.rows?.length ?? 0) > 0;
    }
    const info = backend.sqliteDb.prepare(sql).run(...(params as any[])) as {changes?: number};
    return Number(info?.changes ?? 0) > 0;
  }

  async hasSignalHash(tenantId: string, contentHash: string): Promise<boolean> {
    const row = await this.queryOne(
      'SELECT signal_id FROM gie_signals WHERE tenant_id = ? AND content_hash = ? LIMIT 1',
      [tenantId, contentHash]
    );
    return Boolean(row);
  }

  async getSignalById(signalId: string, tenantId: string): Promise<SignalRecord | null> {
    const row = await this.queryOne(
      'SELECT * FROM gie_signals WHERE signal_id = ? AND tenant_id = ? LIMIT 1',
      [signalId, tenantId]
    );
    return row ? mapSignalRow(row) : null;
  }

  async listSignals(params: {
    tenantId: string;
    runId?: string;
    status?: SignalStatus;
    signalType?: SignalType;
    limit?: number;
  }): Promise<SignalRecord[]> {
    const clauses = ['tenant_id = ?'];
    const args: unknown[] = [params.tenantId];
    if (params.runId) {
      clauses.push('run_id = ?');
      args.push(params.runId);
    }
    if (params.status) {
      clauses.push('status = ?');
      args.push(params.status);
    }
    if (params.signalType) {
      clauses.push('signal_type = ?');
      args.push(params.signalType);
    }
    const safeLimit = Math.min(200, Math.max(1, params.limit ?? 100));
    args.push(safeLimit);
    const rows = await this.queryAll(
      `SELECT * FROM gie_signals WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      args
    );
    return rows.map(mapSignalRow);
  }

  async updateSignalStatus(params: {
    signalId: string;
    tenantId: string;
    status: SignalStatus;
    reviewRefId?: string | null;
    reviewReason?: string | null;
    updatedAt: string;
  }): Promise<void> {
    await this.execute(
      `UPDATE gie_signals
       SET status = ?, review_ref_id = ?, review_reason = ?, updated_at = ?
       WHERE signal_id = ? AND tenant_id = ?`,
      [
        params.status,
        params.reviewRefId ?? null,
        params.reviewReason ?? null,
        params.updatedAt,
        params.signalId,
        params.tenantId,
      ]
    );
  }

  async getStats(tenantId: string): Promise<AcquisitionStats> {
    const runRow = await this.queryOne(
      'SELECT COUNT(*) AS cnt FROM gie_acquisition_runs WHERE tenant_id = ?',
      [tenantId]
    );
    const typeRows = await this.queryAll(
      'SELECT signal_type, COUNT(*) AS cnt FROM gie_signals WHERE tenant_id = ? GROUP BY signal_type',
      [tenantId]
    );
    const statusRows = await this.queryAll(
      'SELECT status, COUNT(*) AS cnt FROM gie_signals WHERE tenant_id = ? GROUP BY status',
      [tenantId]
    );

    const byType: Record<SignalType, number> = {entity: 0, relationship: 0, claim: 0};
    for (const r of typeRows) {
      const k = String(r.signal_type) as SignalType;
      if (k in byType) byType[k] = Number(r.cnt ?? 0);
    }

    const byStatus: Record<SignalStatus, number> = {pending: 0, proposed: 0, rejected: 0, accepted: 0};
    for (const r of statusRows) {
      const k = String(r.status) as SignalStatus;
      if (k in byStatus) byStatus[k] = Number(r.cnt ?? 0);
    }

    const totalSignals = byStatus.pending + byStatus.proposed + byStatus.rejected + byStatus.accepted;
    const decided = byStatus.accepted + byStatus.rejected;
    const acceptanceRate = decided > 0 ? Number((byStatus.accepted / decided).toFixed(4)) : 0;

    return {
      totalRuns: Number(runRow?.cnt ?? 0),
      totalSignals,
      pendingSignals: byStatus.pending,
      proposedSignals: byStatus.proposed,
      acceptedSignals: byStatus.accepted,
      rejectedSignals: byStatus.rejected,
      acceptanceRate,
      byType,
      byStatus,
    };
  }
}
