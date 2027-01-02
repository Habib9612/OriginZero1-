/**
 * OriginZero GIE-06 — Dual-Driver Store for Alignment Proposals & Promotion Requests.
 *
 * Strictly tenant-scoped and parameterized for both SQLite and PostgreSQL.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {
  AlignmentConfidenceBand,
  AlignmentProposalRecord,
  AlignmentProposalStatus,
  AlignmentRationale,
  AlignmentRelation,
  PromotionRequestRecord,
  PromotionRequestStatus,
  PromotionTargetLevel,
} from './types.ts';

export const SQLITE_GIE_ALIGNMENT_UP_SQL = `
CREATE TABLE IF NOT EXISTS gie_alignment_proposals (
  proposal_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  source_ontology_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL,
  target_ontology_id TEXT NOT NULL,
  local_uri TEXT NOT NULL,
  target_uri TEXT NOT NULL,
  relation TEXT NOT NULL CHECK (relation IN ('exactMatch', 'closeMatch', 'narrowMatch', 'broadMatch')),
  confidence REAL NOT NULL,
  rationale_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_alignment_scope_ont
  ON gie_alignment_proposals(tenant_scope, source_ontology_id, status, confidence DESC);

CREATE INDEX IF NOT EXISTS idx_gie_alignment_scope_status
  ON gie_alignment_proposals(tenant_scope, status, created_at DESC);

CREATE TABLE IF NOT EXISTS gie_promotion_requests (
  request_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  source_ontology_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL,
  type_uris_json TEXT NOT NULL DEFAULT '[]',
  target_level TEXT NOT NULL CHECK (target_level IN ('domain', 'core')),
  target_domain_key TEXT,
  justification TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'merged')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  merged_version_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gie_promotion_scope_status
  ON gie_promotion_requests(tenant_scope, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gie_promotion_status_created
  ON gie_promotion_requests(status, created_at DESC);
`;

const initializedSqlite = new WeakSet<DatabaseSync>();

export function applySqliteGieAlignmentSchema(db: DatabaseSync): void {
  if (initializedSqlite.has(db)) return;
  db.exec(SQLITE_GIE_ALIGNMENT_UP_SQL);
  initializedSqlite.add(db);
}

function bandFor(confidence: number): AlignmentConfidenceBand {
  return confidence > 0.85 ? 'recommended' : 'suggested';
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapProposalRow(row: Record<string, unknown>): AlignmentProposalRecord {
  const confidence = Number(row.confidence ?? 0);
  return {
    proposalId: String(row.proposal_id),
    tenantScope: String(row.tenant_scope),
    sourceOntologyId: String(row.source_ontology_id),
    sourceVersionId: String(row.source_version_id),
    targetOntologyId: String(row.target_ontology_id),
    localUri: String(row.local_uri),
    targetUri: String(row.target_uri),
    relation: String(row.relation) as AlignmentRelation,
    confidence,
    band: bandFor(confidence),
    rationale: safeParseJson<AlignmentRationale>(row.rationale_json, {
      itemKind: 'type',
      lexicalScore: 0,
      structuralScore: 0,
      summary: 'No rationale recorded.',
    }),
    status: String(row.status) as AlignmentProposalStatus,
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    createdAt: String(row.created_at),
  };
}

function mapPromotionRow(row: Record<string, unknown>): PromotionRequestRecord {
  return {
    requestId: String(row.request_id),
    tenantScope: String(row.tenant_scope),
    sourceOntologyId: String(row.source_ontology_id),
    sourceVersionId: String(row.source_version_id),
    typeUris: safeParseJson<string[]>(row.type_uris_json, []),
    targetLevel: String(row.target_level) as PromotionTargetLevel,
    targetDomainKey: row.target_domain_key ? String(row.target_domain_key) : null,
    justification: String(row.justification ?? ''),
    status: String(row.status) as PromotionRequestStatus,
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    mergedVersionId: row.merged_version_id ? String(row.merged_version_id) : null,
    createdAt: String(row.created_at),
  };
}

export class AlignmentStore {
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
      applySqliteGieAlignmentSchema(this.explicitSqlite);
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
    applySqliteGieAlignmentSchema(sqliteDb);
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

  // ---- Alignment Proposals ----

  async insertProposal(record: AlignmentProposalRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_alignment_proposals (
         proposal_id, tenant_scope, source_ontology_id, source_version_id,
         target_ontology_id, local_uri, target_uri, relation, confidence,
         rationale_json, status, reviewed_by, reviewed_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.proposalId,
        record.tenantScope,
        record.sourceOntologyId,
        record.sourceVersionId,
        record.targetOntologyId,
        record.localUri,
        record.targetUri,
        record.relation,
        record.confidence,
        JSON.stringify(record.rationale),
        record.status,
        record.reviewedBy,
        record.reviewedAt,
        record.createdAt,
      ]
    );
  }

  async deletePendingProposalsForSourceVersion(
    tenantScope: string,
    sourceOntologyId: string,
    sourceVersionId: string
  ): Promise<void> {
    await this.execute(
      `DELETE FROM gie_alignment_proposals
       WHERE tenant_scope = ? AND source_ontology_id = ? AND source_version_id = ? AND status = 'pending'`,
      [tenantScope, sourceOntologyId, sourceVersionId]
    );
  }

  async getProposalById(proposalId: string): Promise<AlignmentProposalRecord | null> {
    const row = await this.queryOne(
      'SELECT * FROM gie_alignment_proposals WHERE proposal_id = ? LIMIT 1',
      [proposalId]
    );
    return row ? mapProposalRow(row) : null;
  }

  async listProposals(params: {
    tenantScope: string;
    ontologyId?: string;
    status?: AlignmentProposalStatus;
    limit?: number;
  }): Promise<AlignmentProposalRecord[]> {
    const clauses = ['tenant_scope = ?'];
    const args: unknown[] = [params.tenantScope];
    if (params.ontologyId) {
      clauses.push('source_ontology_id = ?');
      args.push(params.ontologyId);
    }
    if (params.status) {
      clauses.push('status = ?');
      args.push(params.status);
    }
    const limit = Math.min(200, Math.max(1, params.limit ?? 100));
    args.push(limit);
    const rows = await this.queryAll(
      `SELECT * FROM gie_alignment_proposals WHERE ${clauses.join(' AND ')} ORDER BY confidence DESC, created_at DESC LIMIT ?`,
      args
    );
    return rows.map(mapProposalRow);
  }

  async updateProposalDecision(params: {
    proposalId: string;
    tenantScope: string;
    status: 'accepted' | 'rejected';
    reviewedBy: string | null;
    reviewedAt: string;
  }): Promise<void> {
    await this.execute(
      `UPDATE gie_alignment_proposals
       SET status = ?, reviewed_by = ?, reviewed_at = ?
       WHERE proposal_id = ? AND tenant_scope = ?`,
      [params.status, params.reviewedBy, params.reviewedAt, params.proposalId, params.tenantScope]
    );
  }

  // ---- Promotion Requests ----

  async insertPromotionRequest(record: PromotionRequestRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gie_promotion_requests (
         request_id, tenant_scope, source_ontology_id, source_version_id,
         type_uris_json, target_level, target_domain_key, justification,
         status, reviewed_by, reviewed_at, merged_version_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.requestId,
        record.tenantScope,
        record.sourceOntologyId,
        record.sourceVersionId,
        JSON.stringify(record.typeUris),
        record.targetLevel,
        record.targetDomainKey,
        record.justification,
        record.status,
        record.reviewedBy,
        record.reviewedAt,
        record.mergedVersionId,
        record.createdAt,
      ]
    );
  }

  async getPromotionRequestById(requestId: string): Promise<PromotionRequestRecord | null> {
    const row = await this.queryOne(
      'SELECT * FROM gie_promotion_requests WHERE request_id = ? LIMIT 1',
      [requestId]
    );
    return row ? mapPromotionRow(row) : null;
  }

  async listPromotionRequests(params: {
    tenantScope?: string | null;
    status?: PromotionRequestStatus;
    limit?: number;
  }): Promise<PromotionRequestRecord[]> {
    const clauses: string[] = [];
    const args: unknown[] = [];
    if (params.tenantScope) {
      clauses.push('tenant_scope = ?');
      args.push(params.tenantScope);
    }
    if (params.status) {
      clauses.push('status = ?');
      args.push(params.status);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, params.limit ?? 100));
    args.push(limit);
    const rows = await this.queryAll(
      `SELECT * FROM gie_promotion_requests ${whereSql} ORDER BY created_at DESC LIMIT ?`,
      args
    );
    return rows.map(mapPromotionRow);
  }

  async updatePromotionRequest(params: {
    requestId: string;
    status: PromotionRequestStatus;
    reviewedBy: string | null;
    reviewedAt: string;
    mergedVersionId?: string | null;
  }): Promise<void> {
    await this.execute(
      `UPDATE gie_promotion_requests
       SET status = ?, reviewed_by = ?, reviewed_at = ?, merged_version_id = ?
       WHERE request_id = ?`,
      [
        params.status,
        params.reviewedBy,
        params.reviewedAt,
        params.mergedVersionId ?? null,
        params.requestId,
      ]
    );
  }
}
