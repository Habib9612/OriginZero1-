/**
 * OriginZero Production PostgreSQL Database Adapter (Google Cloud SQL)
 * Uses official node-postgres (pg) with connection pooling, parameterized queries,
 * AsyncLocalStorage-backed transactions, and fail-closed error handling.
 */
import {AsyncLocalStorage} from 'node:async_hooks';
import crypto from 'node:crypto';
import pg from 'pg';
import type {GhostFieldRecord} from '../memory/ghostFieldCore.ts';
import {
  GLOBAL_TENANT_SCOPE,
  type CapabilityRecord,
  type CapabilityStatus,
  type CapabilityType,
  type DiscoveryEvidenceRecord,
  type DiscoveryMethod,
  type DiscoveryScheduleRecord,
  type DomainProfileRecord,
  type FreshnessObservationRecord,
  type MethodStat,
  type PathProfileRecord,
  type SchedulerState,
} from '../registry/types.ts';
import type {RetrievalLayer} from '../types.ts';
import type {
  ApiKeyRecord,
  ApiKeySummaryRecord,
  AuditLogRecord,
  CustomerSessionRecord,
  CustomerSessionSummary,
  GhostFieldHistoryItem,
  GhostFieldUpsertInput,
  IDatabase,
  InvoiceSummaryRecord,
  OrganizationMemberWithOrg,
  OrganizationRecord,
  OverviewAnalyticsResult,
  ProjectRecord,
  ProjectSummaryRecord,
  RetrievalDetailRecord,
  RetrievalHistoryQueryInput,
  RetrievalHistoryQueryItem,
  RetrievalHistorySummaryItem,
  SubscriptionRecord,
  TenantDeletionResult,
  UsageStatisticsRecord,
  UserRecord,
} from './databaseTypes.ts';
import {
  TENANT_SCOPED_PURGE_RULES,
  expandTenantScopes,
  normalizeScopes,
} from './tenantPurgePlan.ts';

const {Pool} = pg;

export interface PostgresQueryResult<T = Record<string, any>> {
  rows: T[];
  rowCount: number | null;
}

export interface PostgresClientLike {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<PostgresQueryResult<T>>;
  release(err?: Error | boolean): void;
}

export interface PostgresPoolLike {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<PostgresQueryResult<T>>;
  connect(): Promise<PostgresClientLike>;
  end(): Promise<void>;
  on?(event: string, listener: (...args: any[]) => void): unknown;
}

export interface PostgresPoolConfig {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean | {rejectUnauthorized: boolean};
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMs?: number;
}

export function sanitizeDbError(err: unknown): Error {
  if (!(err instanceof Error)) return new Error('Unknown PostgreSQL database error');
  const sanitized = err.message
    .replace(/(postgres(?:ql)?:\/\/[^:\s]+:)[^@\s]+(@)/gi, '$1***$2')
    .replace(/(password\s*=\s*)[^\s;]+/gi, '$1***')
    .replace(/(pwd\s*=\s*)[^\s;]+/gi, '$1***')
    .replace(/(secret\s*=\s*)[^\s;]+/gi, '$1***');
  const safeErr = new Error(sanitized);
  safeErr.name = err.name;
  return safeErr;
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

export function buildPostgresPoolConfig(
  config: PostgresPoolConfig = {},
  env: NodeJS.ProcessEnv = process.env
): pg.PoolConfig {
  const poolConfig: pg.PoolConfig = {};

  const connectionString = config.connectionString?.trim() || env.DATABASE_URL?.trim();
  const explicitHost = config.host?.trim() || env.SQL_HOST?.trim() || env.PGHOST?.trim();

  if (connectionString) {
    poolConfig.connectionString = connectionString;
  } else {
    poolConfig.host = explicitHost || '127.0.0.1';
    poolConfig.port = config.port ?? Number(env.SQL_PORT || env.PGPORT || 5432);
    poolConfig.database = config.database?.trim() || env.SQL_DB_NAME?.trim() || env.PGDATABASE?.trim() || 'originzero';
    poolConfig.user = config.user?.trim() || env.SQL_USER?.trim() || env.PGUSER?.trim() || 'postgres';
    poolConfig.password = config.password ?? env.SQL_PASSWORD ?? env.PGPASSWORD;
  }

  // Cloud Run Unix Domain Socket support: /cloudsql/PROJECT:REGION:INSTANCE
  if (poolConfig.host?.startsWith('/cloudsql/')) {
    delete poolConfig.port;
  }

  if (config.ssl !== undefined) {
    if (typeof config.ssl === 'object') {
      poolConfig.ssl = config.ssl;
    } else if (config.ssl) {
      poolConfig.ssl = {rejectUnauthorized: false};
    }
  } else if (env.PGSSLMODE === 'require' || env.PGSSLMODE === 'verify-full') {
    poolConfig.ssl = {
      rejectUnauthorized: env.PGSSLMODE === 'verify-full',
    };
  }

  const maxConnections =
    config.max ?? Number(env.PG_MAX_POOL_SIZE || env.SQL_MAX_CONNECTIONS || 10);
  const idleTimeoutMillis =
    config.idleTimeoutMillis ?? Number(env.PG_IDLE_TIMEOUT_MS || 30_000);
  const connectionTimeoutMillis =
    config.connectionTimeoutMillis ?? Number(env.PG_CONNECTION_TIMEOUT_MS || 5_000);
  const statementTimeoutMs =
    config.statementTimeoutMs ?? Number(env.PG_STATEMENT_TIMEOUT_MS || 15_000);

  poolConfig.max = Number.isFinite(maxConnections) && maxConnections > 0 ? Math.trunc(maxConnections) : 10;
  poolConfig.idleTimeoutMillis =
    Number.isFinite(idleTimeoutMillis) && idleTimeoutMillis >= 1000 ? Math.trunc(idleTimeoutMillis) : 30_000;
  poolConfig.connectionTimeoutMillis =
    Number.isFinite(connectionTimeoutMillis) && connectionTimeoutMillis >= 500
      ? Math.trunc(connectionTimeoutMillis)
      : 5_000;
  poolConfig.statement_timeout =
    Number.isFinite(statementTimeoutMs) && statementTimeoutMs >= 1000 ? Math.trunc(statementTimeoutMs) : 15_000;

  return poolConfig;
}

export class PostgresDatabaseAdapter implements IDatabase {
  readonly driver = 'postgres' as const;
  private readonly pool: PostgresPoolLike;
  private readonly poolConfig: pg.PoolConfig;
  private readonly txStorage = new AsyncLocalStorage<{
    client: PostgresClientLike;
    savepointDepth: number;
  }>();

  constructor(config: PostgresPoolConfig = {}, customPool?: PostgresPoolLike) {
    this.poolConfig = buildPostgresPoolConfig(config);
    this.pool = customPool ?? (new Pool(this.poolConfig) as unknown as PostgresPoolLike);
    this.pool.on?.('error', () => {
      // Prevent unhandled idle pool errors from crashing Node; queries surface sanitized errors directly.
    });
  }

  getPool(): PostgresPoolLike {
    return this.pool;
  }

  getResolvedPoolConfig(): Readonly<pg.PoolConfig> {
    return this.poolConfig;
  }

  async executeQuery<T = Record<string, any>>(
    sql: string,
    params?: unknown[]
  ): Promise<PostgresQueryResult<T>> {
    const activeTx = this.txStorage.getStore();
    try {
      const target = activeTx ? activeTx.client : this.pool;
      if (params === undefined) {
        return await target.query<T>(sql);
      }
      return await target.query<T>(sql, params);
    } catch (err) {
      throw sanitizeDbError(err);
    }
  }

  async executeBatchSql(sql: string): Promise<void> {
    // Simple-query protocol (no params argument) so PostgreSQL accepts multi-statement DDL inside a transaction.
    await this.executeQuery(sql);
  }

  private async query<T = Record<string, any>>(
    sql: string,
    params: unknown[] = []
  ): Promise<PostgresQueryResult<T>> {
    return this.executeQuery<T>(sql, params);
  }

  async checkHealth(): Promise<{healthy: boolean; driver: string; details?: Record<string, unknown>}> {
    try {
      const start = Date.now();
      let res: PostgresQueryResult<{alive: number}>;
      try {
        res = await this.pool.query('SELECT 1 AS alive');
      } catch {
        // A pooled connection may have been terminated server-side; pg evicts it on error, so retry once on a fresh one.
        res = await this.pool.query('SELECT 1 AS alive');
      }
      const latencyMs = Date.now() - start;
      const isAlive = res.rows.length > 0 && Number(res.rows[0].alive) === 1;
      return {
        healthy: isAlive,
        driver: 'postgres',
        details: {
          latencyMs,
          totalCount: this.pool.totalCount,
          idleCount: this.pool.idleCount,
          waitingCount: this.pool.waitingCount,
        },
      };
    } catch (err) {
      return {
        healthy: false,
        driver: 'postgres',
        details: {error: sanitizeDbError(err).message},
      };
    }
  }

  async close(): Promise<void> {
    try {
      await this.pool.end();
    } catch (err) {
      throw sanitizeDbError(err);
    }
  }

  async runInTransaction<T>(fn: () => T | Promise<T>): Promise<T> {
    const existing = this.txStorage.getStore();
    if (existing) {
      const nextDepth = existing.savepointDepth + 1;
      const spName = `oz_sp_${nextDepth}`;
      await existing.client.query(`SAVEPOINT ${spName}`);
      try {
        const result = await this.txStorage.run(
          {client: existing.client, savepointDepth: nextDepth},
          () => fn()
        );
        await existing.client.query(`RELEASE SAVEPOINT ${spName}`);
        return result;
      } catch (err) {
        try {
          await existing.client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
        } catch {}
        throw sanitizeDbError(err);
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.txStorage.run({client, savepointDepth: 0}, () => fn());
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      throw sanitizeDbError(err);
    } finally {
      client.release();
    }
  }

  // ===========================================================================
  // API Keys
  // ===========================================================================

  async saveApiKey(record: {
    keyHash: string;
    keyId?: string;
    keyPrefix?: string | null;
    tenantId: string;
    orgId?: string | null;
    projectId?: string | null;
    userId?: string | null;
    environment?: 'development' | 'production';
    label: string;
    isAdmin: boolean;
    isRevoked?: boolean;
    concurrencyLimit: number;
    scopes?: string[];
    createdAt: string;
    lastUsedAt?: string | null;
    rotatedFromKeyId?: string | null;
  }): Promise<void> {
    const keyId = record.keyId ?? `key_${record.keyHash.slice(0, 16)}`;
    const scopesJson = JSON.stringify(normalizeScopes(record.scopes));
    await this.query(
      `INSERT INTO api_keys (
         key_hash, key_id, key_prefix, tenant_id, org_id, project_id, user_id,
         environment, label, is_admin, is_revoked, concurrency_limit, scopes_json, created_at, last_used_at, rotated_from_key_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       ON CONFLICT (key_hash) DO UPDATE SET
         key_id = EXCLUDED.key_id,
         key_prefix = EXCLUDED.key_prefix,
         tenant_id = EXCLUDED.tenant_id,
         org_id = EXCLUDED.org_id,
         project_id = EXCLUDED.project_id,
         user_id = EXCLUDED.user_id,
         environment = EXCLUDED.environment,
         label = EXCLUDED.label,
         is_admin = EXCLUDED.is_admin,
         is_revoked = EXCLUDED.is_revoked,
         concurrency_limit = EXCLUDED.concurrency_limit,
         scopes_json = EXCLUDED.scopes_json,
         last_used_at = COALESCE(EXCLUDED.last_used_at, api_keys.last_used_at),
         rotated_from_key_id = EXCLUDED.rotated_from_key_id`,
      [
        record.keyHash,
        keyId,
        record.keyPrefix ?? null,
        record.tenantId,
        record.orgId ?? null,
        record.projectId ?? null,
        record.userId ?? null,
        record.environment ?? 'development',
        record.label,
        record.isAdmin ? 1 : 0,
        record.isRevoked ? 1 : 0,
        record.concurrencyLimit,
        scopesJson,
        record.createdAt,
        record.lastUsedAt ?? null,
        record.rotatedFromKeyId ?? null,
      ]
    );
  }

  async getApiKey(keyHash: string): Promise<ApiKeyRecord | null> {
    const res = await this.query(
      `SELECT key_hash, key_id, key_prefix, tenant_id, org_id, project_id, user_id,
              environment, label, is_admin, is_revoked, revoked_at, concurrency_limit, scopes_json, created_at, last_used_at
       FROM api_keys WHERE key_hash = $1 LIMIT 1`,
      [keyHash]
    );
    return res.rows[0] ? mapApiKeyRow(res.rows[0]) : null;
  }

  async getApiKeyById(keyId: string): Promise<ApiKeyRecord | null> {
    const res = await this.query(
      `SELECT key_hash, key_id, key_prefix, tenant_id, org_id, project_id, user_id,
              environment, label, is_admin, is_revoked, revoked_at, concurrency_limit, scopes_json, created_at, last_used_at
       FROM api_keys WHERE key_id = $1 LIMIT 1`,
      [keyId]
    );
    return res.rows[0] ? mapApiKeyRow(res.rows[0]) : null;
  }

  async touchApiKeyLastUsed(keyHash: string, usedAt = new Date().toISOString()): Promise<void> {
    await this.query(`UPDATE api_keys SET last_used_at = $1 WHERE key_hash = $2`, [usedAt, keyHash]);
  }

  async listApiKeys(
    tenantId?: string,
    filter?: {projectId?: string; includeRevoked?: boolean}
  ): Promise<ApiKeySummaryRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    let idx = 1;
    if (tenantId) {
      clauses.push(`(tenant_id = $${idx} OR org_id = $${idx})`);
      params.push(tenantId);
      idx += 1;
    }
    if (filter?.projectId) {
      clauses.push(`project_id = $${idx++}`);
      params.push(filter.projectId);
    }
    if (filter?.includeRevoked === false) {
      clauses.push('is_revoked = 0');
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await this.query(
      `SELECT key_id, tenant_id, org_id, project_id, environment, key_prefix, label,
              is_admin, is_revoked, revoked_at, concurrency_limit, scopes_json, created_at, last_used_at
       FROM api_keys ${whereSql} ORDER BY created_at DESC`,
      params
    );
    return res.rows.map((r) => ({
      keyId: r.key_id || 'key_legacy',
      tenantId: r.tenant_id,
      orgId: r.org_id ?? null,
      projectId: r.project_id ?? null,
      environment: r.environment === 'production' ? 'production' : 'development',
      keyPrefix: r.key_prefix ?? null,
      label: r.label,
      isAdmin: Boolean(r.is_admin),
      isRevoked: Boolean(r.is_revoked),
      revokedAt: r.revoked_at ?? null,
      concurrencyLimit: Number(r.concurrency_limit),
      scopes: normalizeScopes(r.scopes_json),
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at ?? null,
    }));
  }

  async renameApiKey(keyId: string, label: string): Promise<boolean> {
    const res = await this.query(
      `UPDATE api_keys SET label = $1 WHERE key_id = $2 AND is_admin = 0`,
      [label, keyId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeApiKey(keyHash: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `UPDATE api_keys SET is_revoked = 1, revoked_at = $1 WHERE key_hash = $2 AND is_revoked = 0`,
      [now, keyHash]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeApiKeyById(keyId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `UPDATE api_keys SET is_revoked = 1, revoked_at = $1 WHERE key_id = $2 AND is_admin = 0 AND is_revoked = 0`,
      [now, keyId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeApiKeysByTenantId(tenantId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `UPDATE api_keys SET is_revoked = 1, revoked_at = $1
       WHERE (tenant_id = $2 OR org_id = $2) AND is_admin = 0 AND is_revoked = 0`,
      [now, tenantId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async countActiveApiKeysForOrg(orgId: string): Promise<number> {
    const res = await this.query(
      `SELECT COUNT(*) AS cnt FROM api_keys
       WHERE (org_id = $1 OR tenant_id = $1) AND is_revoked = 0 AND is_admin = 0`,
      [orgId]
    );
    return Number(res.rows[0]?.cnt ?? 0);
  }

  async revokeStaleAdminKeys(activeKeyHash: string): Promise<void> {
    const now = new Date().toISOString();
    await this.query(
      `UPDATE api_keys SET is_revoked = 1, revoked_at = $1
       WHERE tenant_id = 'admin:root' AND label = 'Configured Admin Key'
         AND key_hash != $2 AND is_revoked = 0`,
      [now, activeKeyHash]
    );
  }

  // ===========================================================================
  // Waitlist
  // ===========================================================================

  async saveWaitlist(record: {
    email: string;
    workload: string;
    volume: string;
    submittedAt: string;
  }): Promise<void> {
    await this.query(
      `INSERT INTO waitlist_submissions (email, workload, volume, submitted_at) VALUES ($1, $2, $3, $4)`,
      [record.email, record.workload, record.volume, record.submittedAt]
    );
  }

  async listWaitlist(): Promise<Array<{email: string; workload: string; volume: string; submittedAt: string}>> {
    const res = await this.query(
      `SELECT email, workload, volume, submitted_at FROM waitlist_submissions ORDER BY id DESC`
    );
    return res.rows.map((r) => ({
      email: r.email,
      workload: r.workload,
      volume: r.volume,
      submittedAt: r.submitted_at,
    }));
  }

  // ===========================================================================
  // Retrieval History & Usage Tracking
  // ===========================================================================

  async saveRetrievalHistory(record: {
    requestId: string;
    traceId: string;
    tenantId: string;
    projectId?: string | null;
    apiKeyId?: string | null;
    hostname: string;
    url?: string | null;
    policy?: string | null;
    httpStatus?: number | null;
    resultStatus?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    layer: string;
    cacheStatus: string;
    latencyMs: number;
    qualityScore: number;
    retryCount: number;
    browserExecuted: boolean;
    failed: boolean;
    timestamp: string;
    costUnits?: number;
    estimatedCostPer1k?: string;
    stepsJson?: string | null;
    decisionJson?: string | null;
    markdownPreview?: string | null;
    contentType?: string | null;
  }): Promise<void> {
    const costUnits = typeof record.costUnits === 'number' ? record.costUnits : 0;
    const estimatedCostPer1k = record.estimatedCostPer1k ?? '$0.00';

    await this.runInTransaction(async () => {
      const existing = await this.query<{request_id: string}>(
        `SELECT request_id FROM retrieval_history WHERE request_id = $1 LIMIT 1`,
        [record.requestId]
      );
      const isNew = existing.rows.length === 0;

      await this.query(
        `INSERT INTO retrieval_history (
           request_id, trace_id, tenant_id, project_id, api_key_id, hostname, url, policy, http_status,
           result_status, error_code, error_message, layer, cache_status, latency_ms, quality_score,
           retry_count, browser_executed, failed, timestamp, cost_units, estimated_cost_per_1k,
           steps_json, decision_json, markdown_preview, content_type
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26
         )
         ON CONFLICT (request_id) DO UPDATE SET
           trace_id = EXCLUDED.trace_id,
           tenant_id = EXCLUDED.tenant_id,
           project_id = EXCLUDED.project_id,
           api_key_id = EXCLUDED.api_key_id,
           hostname = EXCLUDED.hostname,
           url = EXCLUDED.url,
           policy = EXCLUDED.policy,
           http_status = EXCLUDED.http_status,
           result_status = EXCLUDED.result_status,
           error_code = EXCLUDED.error_code,
           error_message = EXCLUDED.error_message,
           layer = EXCLUDED.layer,
           cache_status = EXCLUDED.cache_status,
           latency_ms = EXCLUDED.latency_ms,
           quality_score = EXCLUDED.quality_score,
           retry_count = EXCLUDED.retry_count,
           browser_executed = EXCLUDED.browser_executed,
           failed = EXCLUDED.failed,
           timestamp = EXCLUDED.timestamp,
           cost_units = EXCLUDED.cost_units,
           estimated_cost_per_1k = EXCLUDED.estimated_cost_per_1k,
           steps_json = EXCLUDED.steps_json,
           decision_json = EXCLUDED.decision_json,
           markdown_preview = EXCLUDED.markdown_preview,
           content_type = EXCLUDED.content_type`,
        [
          record.requestId,
          record.traceId,
          record.tenantId,
          record.projectId ?? null,
          record.apiKeyId ?? null,
          record.hostname,
          record.url ?? null,
          record.policy ?? null,
          typeof record.httpStatus === 'number' ? record.httpStatus : null,
          record.resultStatus ?? (record.failed ? 'failed' : 'success'),
          record.errorCode ?? null,
          record.errorMessage ?? null,
          record.layer,
          record.cacheStatus,
          record.latencyMs,
          record.qualityScore,
          record.retryCount,
          record.browserExecuted ? 1 : 0,
          record.failed ? 1 : 0,
          record.timestamp,
          costUnits,
          estimatedCostPer1k,
          record.stepsJson ?? null,
          record.decisionJson ?? null,
          record.markdownPreview ?? null,
          record.contentType ?? null,
        ]
      );

      if (isNew) {
        await this.incrementUsageStatistics({
          tenantId: record.tenantId,
          timestamp: record.timestamp,
          cacheHit: record.cacheStatus === 'HIT' || record.cacheStatus === 'REVALIDATED_304',
          costUnits,
          failed: record.failed,
        });
      }
    });
  }

  async incrementUsageStatistics(input: {
    tenantId: string;
    timestamp: string;
    cacheHit: boolean;
    costUnits: number;
    failed: boolean;
  }): Promise<void> {
    const day = (input.timestamp || new Date().toISOString()).slice(0, 10);
    await this.query(
      `INSERT INTO usage_statistics (
         tenant_id, date, requests_count, cache_hits_count, bytes_served, cost_units_sum, failed_count
       ) VALUES ($1, $2, 1, $3, 0, $4, $5)
       ON CONFLICT (tenant_id, date) DO UPDATE SET
         requests_count = usage_statistics.requests_count + 1,
         cache_hits_count = usage_statistics.cache_hits_count + EXCLUDED.cache_hits_count,
         cost_units_sum = usage_statistics.cost_units_sum + EXCLUDED.cost_units_sum,
         failed_count = usage_statistics.failed_count + EXCLUDED.failed_count`,
      [input.tenantId, day, input.cacheHit ? 1 : 0, input.costUnits, input.failed ? 1 : 0]
    );
  }

  async getUsageStatistics(tenantId: string, date?: string): Promise<UsageStatisticsRecord[]> {
    if (date) {
      const res = await this.query(
        `SELECT * FROM usage_statistics WHERE tenant_id = $1 AND date = $2 LIMIT 1`,
        [tenantId, date]
      );
      return res.rows.map(mapUsageRow);
    }
    const res = await this.query(
      `SELECT * FROM usage_statistics WHERE tenant_id = $1 ORDER BY date DESC LIMIT 90`,
      [tenantId]
    );
    return res.rows.map(mapUsageRow);
  }

  async listRetrievalHistoryForTenant(
    tenantId: string,
    limit = 25,
    projectId?: string
  ): Promise<RetrievalHistorySummaryItem[]> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const res = projectId
      ? await this.query(
          `SELECT request_id, hostname, url, layer, cache_status, latency_ms, quality_score, timestamp
           FROM retrieval_history WHERE tenant_id = $1 AND project_id = $2 ORDER BY timestamp DESC LIMIT $3`,
          [tenantId, projectId, safeLimit]
        )
      : await this.query(
          `SELECT request_id, hostname, url, layer, cache_status, latency_ms, quality_score, timestamp
           FROM retrieval_history WHERE tenant_id = $1 ORDER BY timestamp DESC LIMIT $2`,
          [tenantId, safeLimit]
        );
    return res.rows.map((r) => ({
      requestId: r.request_id,
      url: r.url || `https://${r.hostname}/`,
      layer: r.layer,
      cacheStatus: r.cache_status,
      latencyMs: Number(r.latency_ms ?? 0),
      qualityScore: Number(r.quality_score ?? 0),
      timestamp: r.timestamp,
    }));
  }

  async queryRetrievalHistory(
    input: RetrievalHistoryQueryInput
  ): Promise<{items: RetrievalHistoryQueryItem[]; total: number}> {
    const clauses: string[] = ['tenant_id = $1'];
    const params: unknown[] = [input.tenantId];
    let idx = 2;

    if (input.projectId) {
      clauses.push(`project_id = $${idx++}`);
      params.push(input.projectId);
    }
    if (input.status === 'success') {
      clauses.push('failed = 0');
    } else if (input.status === 'failed') {
      clauses.push('failed = 1');
    } else if (input.status && input.status !== 'all') {
      clauses.push(`result_status = $${idx++}`);
      params.push(input.status);
    }
    if (input.layer && input.layer !== 'all') {
      clauses.push(`layer = $${idx++}`);
      params.push(input.layer);
    }
    if (input.cacheStatus && input.cacheStatus !== 'all') {
      clauses.push(`cache_status = $${idx++}`);
      params.push(input.cacheStatus);
    }
    if (input.domain) {
      clauses.push(`LOWER(hostname) LIKE $${idx++}`);
      params.push(`%${input.domain.trim().toLowerCase()}%`);
    }
    if (input.errorType && input.errorType !== 'all') {
      clauses.push(`error_code = $${idx++}`);
      params.push(input.errorType);
    }
    if (input.search) {
      const q = `%${input.search.trim().toLowerCase()}%`;
      clauses.push(
        `(LOWER(request_id) LIKE $${idx} OR LOWER(hostname) LIKE $${idx} OR LOWER(COALESCE(url, '')) LIKE $${idx})`
      );
      params.push(q);
      idx += 1;
    }
    if (input.fromIso) {
      clauses.push(`timestamp >= $${idx++}`);
      params.push(input.fromIso);
    }
    if (input.toIso) {
      clauses.push(`timestamp <= $${idx++}`);
      params.push(input.toIso);
    }

    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const countRes = await this.query<{cnt: string | number}>(
      `SELECT COUNT(*) AS cnt FROM retrieval_history ${whereSql}`,
      params
    );
    const total = Number(countRes.rows[0]?.cnt ?? 0);

    const limit = Math.max(1, Math.min(100, input.limit ?? 25));
    const offset = Math.max(0, input.offset ?? 0);

    const rowsRes = await this.query(
      `SELECT request_id, trace_id, project_id, api_key_id, hostname, url, policy, http_status,
              result_status, error_code, error_message, layer, cache_status, latency_ms, quality_score,
              retry_count, browser_executed, failed, cost_units, estimated_cost_per_1k, timestamp
       FROM retrieval_history ${whereSql}
       ORDER BY timestamp DESC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, limit, offset]
    );

    return {
      total,
      items: rowsRes.rows.map((r) => ({
        requestId: r.request_id,
        traceId: r.trace_id,
        projectId: r.project_id ?? null,
        apiKeyId: r.api_key_id ?? null,
        hostname: r.hostname,
        url: r.url || `https://${r.hostname}/`,
        policy: r.policy ?? null,
        httpStatus: r.http_status !== null && r.http_status !== undefined ? Number(r.http_status) : null,
        resultStatus: r.result_status || (r.failed ? 'failed' : 'success'),
        errorCode: r.error_code ?? null,
        errorMessage: r.error_message ?? null,
        layer: r.layer,
        cacheStatus: r.cache_status,
        latencyMs: Number(r.latency_ms ?? 0),
        qualityScore: Number(r.quality_score ?? 0),
        retryCount: Number(r.retry_count ?? 0),
        browserExecuted: Boolean(r.browser_executed),
        failed: Boolean(r.failed),
        costUnits: Number(r.cost_units ?? 0),
        estimatedCostPer1k: String(r.estimated_cost_per_1k ?? '$0.00'),
        timestamp: r.timestamp,
      })),
    };
  }

  async getRetrievalDetail(tenantId: string, requestId: string): Promise<RetrievalDetailRecord | null> {
    const res = await this.query(
      `SELECT * FROM retrieval_history WHERE request_id = $1 AND tenant_id = $2 LIMIT 1`,
      [requestId, tenantId]
    );
    return res.rows[0] ? mapRetrievalDetailRow(res.rows[0]) : null;
  }

  async getRetrievalTrace(
    requestId: string,
    opts: {tenantId: string; orgId?: string | null; projectId?: string | null}
  ): Promise<RetrievalDetailRecord | null> {
    const org = opts.orgId ?? opts.tenantId;
    const res = await this.query(
      `SELECT * FROM retrieval_history WHERE request_id = $1 AND (tenant_id = $2 OR tenant_id = $3) LIMIT 1`,
      [requestId, opts.tenantId, org]
    );
    const r = res.rows[0];
    if (!r) return null;
    if (opts.projectId && r.project_id !== opts.projectId) {
      return null;
    }
    return mapRetrievalDetailRow(r);
  }

  async getOverviewAndAnalytics(
    tenantId: string,
    opts: {projectId?: string; days?: number} = {}
  ): Promise<OverviewAnalyticsResult> {
    const days = Math.max(1, Math.min(90, opts.days ?? 30));
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const clauses = ['tenant_id = $1', 'timestamp >= $2'];
    const params: unknown[] = [tenantId, cutoff];
    if (opts.projectId) {
      clauses.push('project_id = $3');
      params.push(opts.projectId);
    }

    const res = await this.query(
      `SELECT hostname, layer, cache_status, latency_ms, quality_score, browser_executed, failed, cost_units, timestamp
       FROM retrieval_history WHERE ${clauses.join(' AND ')} ORDER BY timestamp ASC`,
      params
    );

    const rows = res.rows;
    const totalRequests = rows.length;
    let successfulRequests = 0;
    let failedRequests = 0;
    let cacheHits = 0;
    let browserExecutions = 0;
    let latencySum = 0;
    let qualitySum = 0;
    let costUnitsTotal = 0;
    const latencies: number[] = [];

    const layerMap = new Map<string, {count: number; latencySum: number}>();
    const domainMap = new Map<string, {requests: number; failures: number; latencySum: number; cacheHits: number}>();
    const dailyMap = new Map<
      string,
      {requests: number; failed: number; cacheHits: number; browserExecutions: number; latencySum: number; costUnits: number}
    >();

    for (const r of rows) {
      const failed = Boolean(r.failed);
      const isHit = r.cache_status === 'HIT' || r.cache_status === 'REVALIDATED_304';
      const browser = Boolean(r.browser_executed);
      const lat = Number(r.latency_ms ?? 0);
      const qual = Number(r.quality_score ?? 0);
      const cost = Number(r.cost_units ?? 0);

      if (failed) failedRequests += 1;
      else successfulRequests += 1;
      if (isHit) cacheHits += 1;
      if (browser) browserExecutions += 1;
      latencySum += lat;
      qualitySum += qual;
      costUnitsTotal += cost;
      latencies.push(lat);

      const lEntry = layerMap.get(r.layer) ?? {count: 0, latencySum: 0};
      lEntry.count += 1;
      lEntry.latencySum += lat;
      layerMap.set(r.layer, lEntry);

      const dEntry = domainMap.get(r.hostname) ?? {requests: 0, failures: 0, latencySum: 0, cacheHits: 0};
      dEntry.requests += 1;
      if (failed) dEntry.failures += 1;
      if (isHit) dEntry.cacheHits += 1;
      dEntry.latencySum += lat;
      domainMap.set(r.hostname, dEntry);

      const day = String(r.timestamp).slice(0, 10);
      const dayEntry = dailyMap.get(day) ?? {
        requests: 0,
        failed: 0,
        cacheHits: 0,
        browserExecutions: 0,
        latencySum: 0,
        costUnits: 0,
      };
      dayEntry.requests += 1;
      if (failed) dayEntry.failed += 1;
      if (isHit) dayEntry.cacheHits += 1;
      if (browser) dayEntry.browserExecutions += 1;
      dayEntry.latencySum += lat;
      dayEntry.costUnits += cost;
      dailyMap.set(day, dayEntry);
    }

    latencies.sort((a, b) => a - b);
    const p50LatencyMs = latencies.length ? latencies[Math.floor(latencies.length * 0.5)] : 0;
    const p95LatencyMs = latencies.length
      ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))]
      : 0;

    return {
      days,
      totalRequests,
      successfulRequests,
      failedRequests,
      successRatePct: totalRequests ? Number(((successfulRequests / totalRequests) * 100).toFixed(1)) : 0,
      cacheHits,
      cacheHitRatePct: totalRequests ? Number(((cacheHits / totalRequests) * 100).toFixed(1)) : 0,
      browserExecutions,
      browserEscalationRatePct: totalRequests ? Number(((browserExecutions / totalRequests) * 100).toFixed(1)) : 0,
      avgLatencyMs: totalRequests ? Math.round(latencySum / totalRequests) : 0,
      p50LatencyMs,
      p95LatencyMs,
      avgQualityScore: totalRequests ? Math.round(qualitySum / totalRequests) : 0,
      costUnitsTotal: Number(costUnitsTotal.toFixed(2)),
      layerDistribution: Array.from(layerMap.entries())
        .map(([layer, stat]) => ({
          layer,
          count: stat.count,
          avgLatencyMs: Math.round(stat.latencySum / stat.count),
          pct: totalRequests ? Number(((stat.count / totalRequests) * 100).toFixed(1)) : 0,
        }))
        .sort((a, b) => b.count - a.count),
      domainBreakdown: Array.from(domainMap.entries())
        .map(([hostname, stat]) => ({
          hostname,
          requests: stat.requests,
          failures: stat.failures,
          avgLatencyMs: Math.round(stat.latencySum / stat.requests),
          cacheHits: stat.cacheHits,
        }))
        .sort((a, b) => b.requests - a.requests)
        .slice(0, 15),
      dailySeries: Array.from(dailyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, stat]) => ({
          date,
          requests: stat.requests,
          failed: stat.failed,
          cacheHits: stat.cacheHits,
          browserExecutions: stat.browserExecutions,
          avgLatencyMs: Math.round(stat.latencySum / stat.requests),
          costUnits: Number(stat.costUnits.toFixed(2)),
        })),
    };
  }

  // ===========================================================================
  // Website Intelligence Profiles
  // ===========================================================================

  async saveIntelligenceProfile(profile: {
    hostname: string;
    recommendedTier: string;
    requiresBrowser: boolean;
    knownFeedUrl: string | null;
    avgQualityScore: number;
    avgLatencyMs: number;
    successCount: number;
    failureCount: number;
    lastStatus: number;
    lastUpdatedAt: number;
  }): Promise<void> {
    await this.query(
      `INSERT INTO website_intelligence_profiles (
         hostname, recommended_tier, requires_browser, known_feed_url, avg_quality_score,
         avg_latency_ms, success_count, failure_count, last_status, last_updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (hostname) DO UPDATE SET
         recommended_tier = EXCLUDED.recommended_tier,
         requires_browser = EXCLUDED.requires_browser,
         known_feed_url = EXCLUDED.known_feed_url,
         avg_quality_score = EXCLUDED.avg_quality_score,
         avg_latency_ms = EXCLUDED.avg_latency_ms,
         success_count = EXCLUDED.success_count,
         failure_count = EXCLUDED.failure_count,
         last_status = EXCLUDED.last_status,
         last_updated_at = EXCLUDED.last_updated_at`,
      [
        profile.hostname,
        profile.recommendedTier,
        profile.requiresBrowser ? 1 : 0,
        profile.knownFeedUrl,
        profile.avgQualityScore,
        profile.avgLatencyMs,
        profile.successCount,
        profile.failureCount,
        profile.lastStatus,
        profile.lastUpdatedAt,
      ]
    );
  }

  async getIntelligenceProfile(hostname: string): Promise<any | null> {
    const res = await this.query(
      `SELECT * FROM website_intelligence_profiles WHERE hostname = $1 LIMIT 1`,
      [hostname]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      ...row,
      last_updated_at: Number(row.last_updated_at ?? 0),
    };
  }

  async listIntelligenceProfiles(): Promise<any[]> {
    const res = await this.query(`SELECT * FROM website_intelligence_profiles`);
    return res.rows.map((row) => ({
      ...row,
      last_updated_at: Number(row.last_updated_at ?? 0),
    }));
  }

  // ===========================================================================
  // Source Intelligence Registry (SIR)
  // ===========================================================================

  async upsertSirDomainProfile(record: DomainProfileRecord): Promise<void> {
    await this.query(
      `INSERT INTO sir_domain_profiles (
         domain_key, tenant_scope, hostname, total_requests, success_count, failure_count,
         timeout_count, consecutive_failures, avg_latency_ms, p95_latency_ms, avg_quality_score,
         confidence, recommended_layer, last_status, first_seen_at, last_seen_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       ON CONFLICT (domain_key) DO UPDATE SET
         total_requests = EXCLUDED.total_requests,
         success_count = EXCLUDED.success_count,
         failure_count = EXCLUDED.failure_count,
         timeout_count = EXCLUDED.timeout_count,
         consecutive_failures = EXCLUDED.consecutive_failures,
         avg_latency_ms = EXCLUDED.avg_latency_ms,
         p95_latency_ms = EXCLUDED.p95_latency_ms,
         avg_quality_score = EXCLUDED.avg_quality_score,
         confidence = EXCLUDED.confidence,
         recommended_layer = EXCLUDED.recommended_layer,
         last_status = EXCLUDED.last_status,
         last_seen_at = EXCLUDED.last_seen_at`,
      [
        record.domainKey,
        record.tenantScope,
        record.hostname,
        record.totalRequests,
        record.successCount,
        record.failureCount,
        record.timeoutCount,
        record.consecutiveFailures,
        record.avgLatencyMs,
        record.p95LatencyMs,
        record.avgQualityScore,
        record.confidence,
        record.recommendedLayer ?? null,
        record.lastStatus ?? null,
        record.firstSeenAt,
        record.lastSeenAt,
      ]
    );
  }

  async getSirDomainProfile(tenantScope: string, hostname: string): Promise<DomainProfileRecord | null> {
    const res = await this.query(
      `SELECT * FROM sir_domain_profiles WHERE domain_key = $1 LIMIT 1`,
      [`${tenantScope}::${hostname}`]
    );
    return res.rows[0] ? mapDomainRow(res.rows[0]) : null;
  }

  async listSirDomainProfiles(tenantScope: string, limit = 50, search = ''): Promise<DomainProfileRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, limit));
    if (search.trim()) {
      const res = await this.query(
        `SELECT * FROM sir_domain_profiles
         WHERE tenant_scope = $1 AND hostname LIKE $2
         ORDER BY last_seen_at DESC LIMIT $3`,
        [tenantScope, `%${search.trim().toLowerCase()}%`, safeLimit]
      );
      return res.rows.map(mapDomainRow);
    }
    const res = await this.query(
      `SELECT * FROM sir_domain_profiles WHERE tenant_scope = $1 ORDER BY last_seen_at DESC LIMIT $2`,
      [tenantScope, safeLimit]
    );
    return res.rows.map(mapDomainRow);
  }

  async upsertSirCapability(record: CapabilityRecord, tenantScope = GLOBAL_TENANT_SCOPE): Promise<string> {
    const res = await this.query<{capability_id: string}>(
      `INSERT INTO sir_capabilities (
         capability_id, tenant_scope, hostname, path_pattern, capability_type, target_url,
         status, http_status, content_type, metadata_json, failure_reason, first_discovered_at,
         last_verified_at, last_checked_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (tenant_scope, hostname, path_pattern, capability_type, target_url) DO UPDATE SET
         status = EXCLUDED.status,
         http_status = EXCLUDED.http_status,
         content_type = EXCLUDED.content_type,
         metadata_json = EXCLUDED.metadata_json,
         failure_reason = EXCLUDED.failure_reason,
         last_verified_at = COALESCE(EXCLUDED.last_verified_at, sir_capabilities.last_verified_at),
         last_checked_at = EXCLUDED.last_checked_at
       RETURNING capability_id`,
      [
        record.capabilityId,
        tenantScope,
        record.hostname,
        record.pathPattern,
        record.capabilityType,
        record.targetUrl,
        record.status,
        record.httpStatus,
        record.contentType,
        JSON.stringify(record.metadata ?? {}),
        record.failureReason,
        record.firstDiscoveredAt,
        record.lastVerifiedAt,
        record.lastCheckedAt,
      ]
    );
    return res.rows[0]?.capability_id ?? record.capabilityId;
  }

  async listSirCapabilities(hostname: string, tenantScope = GLOBAL_TENANT_SCOPE): Promise<CapabilityRecord[]> {
    const res = await this.query(
      `SELECT * FROM sir_capabilities
       WHERE hostname = $1 AND tenant_scope IN ($2, $3)
       ORDER BY CASE status WHEN 'verified' THEN 0 WHEN 'discovered' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END, last_checked_at DESC`,
      [hostname, GLOBAL_TENANT_SCOPE, tenantScope]
    );
    return res.rows.map(mapCapabilityRow);
  }

  async insertSirDiscoveryEvidence(
    ev: DiscoveryEvidenceRecord,
    tenantScope = GLOBAL_TENANT_SCOPE
  ): Promise<void> {
    await this.query(
      `INSERT INTO sir_discovery_evidence (
         evidence_id, tenant_scope, capability_id, hostname, discovery_method,
         source_url, matched_signal, http_status, observed_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (evidence_id) DO NOTHING`,
      [
        ev.evidenceId,
        tenantScope,
        ev.capabilityId,
        ev.hostname,
        ev.discoveryMethod,
        ev.sourceUrl,
        ev.matchedSignal,
        ev.httpStatus,
        ev.observedAt,
      ]
    );
  }

  async listSirEvidenceForDomain(
    hostname: string,
    limit = 100,
    tenantScope = GLOBAL_TENANT_SCOPE
  ): Promise<DiscoveryEvidenceRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const res = await this.query(
      `SELECT * FROM sir_discovery_evidence
       WHERE hostname = $1 AND tenant_scope IN ($2, $3)
       ORDER BY observed_at DESC LIMIT $4`,
      [hostname, GLOBAL_TENANT_SCOPE, tenantScope, safeLimit]
    );
    return res.rows.map((r) => ({
      evidenceId: r.evidence_id,
      capabilityId: r.capability_id,
      hostname: r.hostname,
      discoveryMethod: r.discovery_method as DiscoveryMethod,
      sourceUrl: r.source_url,
      matchedSignal: r.matched_signal,
      httpStatus: r.http_status ?? null,
      observedAt: r.observed_at,
    }));
  }

  async upsertSirPathProfile(record: PathProfileRecord): Promise<void> {
    await this.query(
      `INSERT INTO sir_path_profiles (
         profile_key, tenant_scope, hostname, path_pattern, sample_count, success_count, failure_count,
         timeout_count, consecutive_failures, avg_latency_ms, p95_latency_ms, avg_quality_score,
         browser_escalation_count, method_stats_json, latency_samples_json, confidence, last_status, last_seen_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       ON CONFLICT (profile_key) DO UPDATE SET
         sample_count = EXCLUDED.sample_count,
         success_count = EXCLUDED.success_count,
         failure_count = EXCLUDED.failure_count,
         timeout_count = EXCLUDED.timeout_count,
         consecutive_failures = EXCLUDED.consecutive_failures,
         avg_latency_ms = EXCLUDED.avg_latency_ms,
         p95_latency_ms = EXCLUDED.p95_latency_ms,
         avg_quality_score = EXCLUDED.avg_quality_score,
         browser_escalation_count = EXCLUDED.browser_escalation_count,
         method_stats_json = EXCLUDED.method_stats_json,
         latency_samples_json = EXCLUDED.latency_samples_json,
         confidence = EXCLUDED.confidence,
         last_status = EXCLUDED.last_status,
         last_seen_at = EXCLUDED.last_seen_at`,
      [
        record.profileKey,
        record.tenantScope,
        record.hostname,
        record.pathPattern,
        record.sampleCount,
        record.successCount,
        record.failureCount,
        record.timeoutCount,
        record.consecutiveFailures,
        record.avgLatencyMs,
        record.p95LatencyMs,
        record.avgQualityScore,
        record.browserEscalationCount,
        JSON.stringify(record.methods ?? {}),
        JSON.stringify(record.latencySamples ?? []),
        record.confidence,
        record.lastStatus,
        record.lastSeenAt,
      ]
    );
  }

  async getSirPathProfile(
    tenantScope: string,
    hostname: string,
    pathPattern: string
  ): Promise<PathProfileRecord | null> {
    const res = await this.query(
      `SELECT * FROM sir_path_profiles WHERE profile_key = $1 LIMIT 1`,
      [`${tenantScope}::${hostname}::${pathPattern}`]
    );
    return res.rows[0] ? mapPathProfileRow(res.rows[0]) : null;
  }

  async listSirPathProfiles(tenantScope: string, hostname: string): Promise<PathProfileRecord[]> {
    const res = await this.query(
      `SELECT * FROM sir_path_profiles WHERE tenant_scope = $1 AND hostname = $2
       ORDER BY sample_count DESC, last_seen_at DESC LIMIT 100`,
      [tenantScope, hostname]
    );
    return res.rows.map(mapPathProfileRow);
  }

  async upsertSirFreshness(record: FreshnessObservationRecord): Promise<void> {
    await this.query(
      `INSERT INTO sir_freshness_observations (
         freshness_key, tenant_scope, hostname, path_pattern, etag_seen_count, last_modified_seen_count,
         revalidation_304_count, no_store_count, last_etag, last_modified_header, last_cache_control,
         observed_max_age_sec, last_content_hash, content_change_count, unchanged_check_count,
         last_changed_at, last_checked_at, change_intervals_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       ON CONFLICT (freshness_key) DO UPDATE SET
         etag_seen_count = EXCLUDED.etag_seen_count,
         last_modified_seen_count = EXCLUDED.last_modified_seen_count,
         revalidation_304_count = EXCLUDED.revalidation_304_count,
         no_store_count = EXCLUDED.no_store_count,
         last_etag = EXCLUDED.last_etag,
         last_modified_header = EXCLUDED.last_modified_header,
         last_cache_control = EXCLUDED.last_cache_control,
         observed_max_age_sec = EXCLUDED.observed_max_age_sec,
         last_content_hash = EXCLUDED.last_content_hash,
         content_change_count = EXCLUDED.content_change_count,
         unchanged_check_count = EXCLUDED.unchanged_check_count,
         last_changed_at = EXCLUDED.last_changed_at,
         last_checked_at = EXCLUDED.last_checked_at,
         change_intervals_json = EXCLUDED.change_intervals_json`,
      [
        record.freshnessKey,
        record.tenantScope,
        record.hostname,
        record.pathPattern,
        record.etagSeenCount,
        record.lastModifiedSeenCount,
        record.revalidation304Count,
        record.noStoreCount,
        record.lastEtag,
        record.lastModifiedHeader,
        record.lastCacheControl,
        record.observedMaxAgeSec,
        record.lastContentHash,
        record.contentChangeCount,
        record.unchangedCheckCount,
        record.lastChangedAt,
        record.lastCheckedAt,
        JSON.stringify(record.changeIntervalsSec ?? []),
      ]
    );
  }

  async getSirFreshness(
    tenantScope: string,
    hostname: string,
    pathPattern: string
  ): Promise<FreshnessObservationRecord | null> {
    const res = await this.query(
      `SELECT * FROM sir_freshness_observations WHERE freshness_key = $1 LIMIT 1`,
      [`${tenantScope}::${hostname}::${pathPattern}`]
    );
    return res.rows[0] ? mapFreshnessRow(res.rows[0]) : null;
  }

  async listSirFreshnessForDomain(
    tenantScope: string,
    hostname: string
  ): Promise<FreshnessObservationRecord[]> {
    const res = await this.query(
      `SELECT * FROM sir_freshness_observations WHERE tenant_scope = $1 AND hostname = $2
       ORDER BY last_checked_at DESC LIMIT 100`,
      [tenantScope, hostname]
    );
    return res.rows.map(mapFreshnessRow);
  }

  async upsertSirSchedule(record: DiscoveryScheduleRecord): Promise<void> {
    await this.query(
      `INSERT INTO sir_discovery_schedule (
         hostname, state, probe_interval_sec, crawl_delay_sec, consecutive_failures,
         last_probe_at, next_probe_at, backoff_until, last_error
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (hostname) DO UPDATE SET
         state = EXCLUDED.state,
         probe_interval_sec = EXCLUDED.probe_interval_sec,
         crawl_delay_sec = EXCLUDED.crawl_delay_sec,
         consecutive_failures = EXCLUDED.consecutive_failures,
         last_probe_at = EXCLUDED.last_probe_at,
         next_probe_at = EXCLUDED.next_probe_at,
         backoff_until = EXCLUDED.backoff_until,
         last_error = EXCLUDED.last_error`,
      [
        record.hostname,
        record.state,
        record.probeIntervalSec,
        record.crawlDelaySec,
        record.consecutiveFailures,
        record.lastProbeAt,
        record.nextProbeAt,
        record.backoffUntil,
        record.lastError,
      ]
    );
  }

  async getSirSchedule(hostname: string): Promise<DiscoveryScheduleRecord | null> {
    const res = await this.query(
      `SELECT * FROM sir_discovery_schedule WHERE hostname = $1 LIMIT 1`,
      [hostname]
    );
    return res.rows[0] ? mapScheduleRow(res.rows[0]) : null;
  }

  async listDueSirSchedules(nowIso: string, limit = 10): Promise<DiscoveryScheduleRecord[]> {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const res = await this.query(
      `SELECT * FROM sir_discovery_schedule
       WHERE state IN ('idle', 'queued', 'backoff')
         AND next_probe_at <= $1
         AND (backoff_until IS NULL OR backoff_until <= $1)
       ORDER BY next_probe_at ASC LIMIT $2`,
      [nowIso, safeLimit]
    );
    return res.rows.map(mapScheduleRow);
  }

  async listAllKnownSirHostnames(limit = 100, tenantScope?: string): Promise<string[]> {
    const safeLimit = Math.max(1, Math.min(500, limit));
    if (tenantScope) {
      const res = await this.query<{hostname: string}>(
        `SELECT DISTINCT hostname FROM sir_capabilities WHERE tenant_scope IN ($1, $2)
         UNION
         SELECT DISTINCT hostname FROM sir_domain_profiles WHERE tenant_scope = $2
         LIMIT $3`,
        [GLOBAL_TENANT_SCOPE, tenantScope, safeLimit]
      );
      return res.rows.map((r) => String(r.hostname));
    }
    const res = await this.query<{hostname: string}>(
      `SELECT DISTINCT hostname FROM sir_capabilities WHERE tenant_scope = $1 LIMIT $2`,
      [GLOBAL_TENANT_SCOPE, safeLimit]
    );
    return res.rows.map((r) => String(r.hostname));
  }

  // ===========================================================================
  // Benchmarks
  // ===========================================================================

  async saveBenchmarkRun(run: any, results: any[]): Promise<void> {
    const successfulCount =
      typeof run.successfulRetrievals === 'number'
        ? run.successfulRetrievals
        : results.filter((r) => Boolean(r.success)).length;
    const failedCount =
      typeof run.failedRetrievals === 'number'
        ? run.failedRetrievals
        : Math.max(0, results.length - successfulCount);
    const timeoutCount =
      typeof run.timeoutCount === 'number'
        ? run.timeoutCount
        : results.filter((r) => r.outcomeClassification === 'timeout' || r.errorCategory === 'timeout').length;
    const successRate =
      typeof run.successRate === 'number'
        ? run.successRate
        : typeof run.accessibleSuccessRate === 'number'
          ? run.accessibleSuccessRate
          : results.length > 0
            ? Number((successfulCount / results.length).toFixed(4))
            : 0;

    await this.runInTransaction(async () => {
      await this.query(
        `INSERT INTO benchmark_runs (
           run_id, tenant_id, project_id, started_at, completed_at, dataset_version, total_urls,
           successful_retrievals, failed_retrievals, timeout_count, success_rate,
           avg_latency_ms, p50_latency_ms, p90_latency_ms, p95_latency_ms, p99_latency_ms, metrics_json
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         ON CONFLICT (run_id) DO UPDATE SET
           tenant_id = EXCLUDED.tenant_id,
           project_id = EXCLUDED.project_id,
           completed_at = EXCLUDED.completed_at,
           total_urls = EXCLUDED.total_urls,
           successful_retrievals = EXCLUDED.successful_retrievals,
           failed_retrievals = EXCLUDED.failed_retrievals,
           timeout_count = EXCLUDED.timeout_count,
           success_rate = EXCLUDED.success_rate,
           avg_latency_ms = EXCLUDED.avg_latency_ms,
           p50_latency_ms = EXCLUDED.p50_latency_ms,
           p90_latency_ms = EXCLUDED.p90_latency_ms,
           p95_latency_ms = EXCLUDED.p95_latency_ms,
           p99_latency_ms = EXCLUDED.p99_latency_ms,
           metrics_json = EXCLUDED.metrics_json`,
        [
          String(run.runId),
          typeof run.tenantId === 'string' && run.tenantId.trim() ? run.tenantId.trim() : null,
          typeof run.projectId === 'string' && run.projectId.trim() ? run.projectId.trim() : null,
          String(run.startedAt),
          String(run.completedAt),
          String(run.datasetVersion),
          Number(run.totalUrls) || results.length,
          Number(successfulCount) || 0,
          Number(failedCount) || 0,
          Number(timeoutCount) || 0,
          Number(successRate) || 0,
          Number(run.avgLatencyMs) || 0,
          Number(run.p50LatencyMs) || 0,
          Number(run.p90LatencyMs) || 0,
          Number(run.p95LatencyMs) || 0,
          Number(run.p99LatencyMs) || 0,
          JSON.stringify(run),
        ]
      );

      await this.query(`DELETE FROM benchmark_results WHERE run_id = $1`, [String(run.runId)]);

      for (const r of results) {
        const titleMatched = Boolean(r.titleExactMatch ?? r.titleMatch);
        await this.query(
          `INSERT INTO benchmark_results (
             run_id, item_id, url, category, success, layer, latency_ms, quality_score, cache_status, title_match, error_msg,
             test_type, should_succeed, expected_outcome_matched, outcome_classification, http_status, error_category, retry_count
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
          [
            r.runId ?? run.runId,
            r.itemId,
            r.url,
            r.category,
            r.success ? 1 : 0,
            r.layer,
            Number(r.latencyMs) || 0,
            Number(r.qualityScore) || 0,
            String(r.cacheStatus || 'MISS'),
            titleMatched ? 1 : 0,
            r.error ?? r.errorMsg ?? null,
            r.testType ?? null,
            typeof r.shouldSucceed === 'boolean' ? (r.shouldSucceed ? 1 : 0) : null,
            typeof r.expectedOutcomeMatched === 'boolean' ? (r.expectedOutcomeMatched ? 1 : 0) : null,
            r.outcomeClassification ?? null,
            typeof r.httpStatus === 'number' ? r.httpStatus : null,
            r.errorCategory ?? null,
            typeof r.retryCount === 'number' ? r.retryCount : 0,
          ]
        );
      }
    });
  }

  async listBenchmarkRuns(
    limit = 20,
    opts?: {tenantId?: string; projectId?: string; isAdmin?: boolean}
  ): Promise<any[]> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    if (!opts?.isAdmin && !opts?.tenantId) {
      return [];
    }
    const clauses: string[] = [];
    const params: unknown[] = [];
    let idx = 1;
    if (!opts?.isAdmin && opts?.tenantId) {
      clauses.push(`tenant_id = $${idx++}`);
      params.push(opts.tenantId);
    }
    if (opts?.projectId) {
      clauses.push(`project_id = $${idx++}`);
      params.push(opts.projectId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await this.query(
      `SELECT * FROM benchmark_runs ${whereSql} ORDER BY started_at DESC LIMIT $${idx}`,
      [...params, safeLimit]
    );
    return res.rows.map((r) => ({
      ...safeJsonParse(r.metrics_json, {}),
      runId: r.run_id,
      tenantId: r.tenant_id ?? null,
      projectId: r.project_id ?? null,
      startedAt: r.started_at,
      completedAt: r.completed_at,
    }));
  }

  async getBenchmarkRun(runId: string): Promise<{run: any; results: any[]} | null> {
    const runRes = await this.query(`SELECT * FROM benchmark_runs WHERE run_id = $1 LIMIT 1`, [runId]);
    const runRow = runRes.rows[0];
    if (!runRow) return null;
    const resultsRes = await this.query(`SELECT * FROM benchmark_results WHERE run_id = $1`, [runId]);
    return {
      run: {
        ...safeJsonParse(runRow.metrics_json, {}),
        runId: runRow.run_id,
        tenantId: runRow.tenant_id ?? null,
        projectId: runRow.project_id ?? null,
        startedAt: runRow.started_at,
        completedAt: runRow.completed_at,
        structuredColumns: {
          totalUrls: Number(runRow.total_urls),
          successfulRetrievals: Number(runRow.successful_retrievals),
          failedRetrievals: Number(runRow.failed_retrievals),
          timeoutCount: Number(runRow.timeout_count),
          successRate: Number(runRow.success_rate),
        },
      },
      results: resultsRes.rows.map((r) => ({
        runId: r.run_id,
        itemId: r.item_id,
        url: r.url,
        category: r.category,
        testType: r.test_type ?? undefined,
        shouldSucceed:
          r.should_succeed === null || r.should_succeed === undefined ? undefined : Boolean(r.should_succeed),
        expectedOutcomeMatched:
          r.expected_outcome_matched === null || r.expected_outcome_matched === undefined
            ? undefined
            : Boolean(r.expected_outcome_matched),
        outcomeClassification: r.outcome_classification ?? undefined,
        httpStatus: r.http_status === null || r.http_status === undefined ? undefined : Number(r.http_status),
        errorCategory: r.error_category ?? undefined,
        retryCount: r.retry_count === null || r.retry_count === undefined ? 0 : Number(r.retry_count),
        success: Boolean(r.success),
        layer: r.layer,
        latencyMs: Number(r.latency_ms),
        qualityScore: Number(r.quality_score),
        cacheStatus: r.cache_status,
        titleMatch: Boolean(r.title_match),
        titleExactMatch: Boolean(r.title_match),
        error: r.error_msg ?? undefined,
      })),
    };
  }

  // ===========================================================================
  // Users & Customer Auth
  // ===========================================================================

  async createUser(record: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role?: string;
    emailVerified?: boolean;
    defaultOrgId?: string | null;
    termsAcceptedAt?: string | null;
    createdAt?: string;
  }): Promise<void> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.query(
      `INSERT INTO users (id, email, name, password_hash, role, email_verified, email_verified_at, default_org_id, terms_accepted_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        record.id,
        record.email.trim().toLowerCase(),
        record.name.trim(),
        record.passwordHash,
        record.role ?? 'customer',
        record.emailVerified ? 1 : 0,
        record.emailVerified ? now : null,
        record.defaultOrgId ?? null,
        record.termsAcceptedAt ?? null,
        now,
        now,
      ]
    );
  }

  private async pgTableExists(tableName: string): Promise<boolean> {
    const res = await this.query<{reg: string | null}>(`SELECT to_regclass($1) AS reg`, [tableName]);
    return Boolean(res.rows[0]?.reg);
  }

  async deleteTenantAccount(input: {orgId: string; userId: string}): Promise<TenantDeletionResult> {
    return await this.runInTransaction(async () => {
      const ownedRes = await this.query<{org_id: string}>(
        `SELECT org_id FROM organizations WHERE owner_user_id = $1`,
        [input.userId]
      );
      const orgSet = new Set<string>(ownedRes.rows.map((r) => String(r.org_id)));
      const reqOrgRes = await this.query<{org_id: string; owner_user_id: string}>(
        `SELECT org_id, owner_user_id FROM organizations WHERE org_id = $1 LIMIT 1`,
        [input.orgId]
      );
      if (reqOrgRes.rows[0] && String(reqOrgRes.rows[0].owner_user_id) === input.userId) {
        orgSet.add(String(reqOrgRes.rows[0].org_id));
      }
      const deletedOrgIds = Array.from(orgSet);
      const tenantScopes = expandTenantScopes(deletedOrgIds);
      const purgedTables: string[] = [];
      const storageTargets: Array<{storageDriver: string; storageKey: string}> = [];

      if (tenantScopes.length > 0) {
        if ((await this.pgTableExists('mi_artifact_versions')) && (await this.pgTableExists('mi_raw_artifacts'))) {
          const blobsRes = await this.query<{sha256: string; storage_driver: string; storage_key: string}>(
            `SELECT DISTINCT sha256, storage_driver, storage_key
             FROM mi_artifact_versions WHERE tenant_id = ANY($1::text[])`,
            [tenantScopes]
          );
          await this.query(`DELETE FROM mi_artifact_versions WHERE tenant_id = ANY($1::text[])`, [tenantScopes]);
          purgedTables.push('mi_artifact_versions');
          await this.query(`DELETE FROM mi_raw_artifacts WHERE tenant_id = ANY($1::text[])`, [tenantScopes]);
          purgedTables.push('mi_raw_artifacts');

          if (await this.pgTableExists('mi_storage_blobs')) {
            for (const b of blobsRes.rows) {
              const refRes = await this.query<{cnt: string}>(
                `SELECT COUNT(*) AS cnt FROM mi_artifact_versions WHERE sha256 = $1`,
                [b.sha256]
              );
              if (Number(refRes.rows[0]?.cnt ?? 0) === 0) {
                await this.query(`DELETE FROM mi_storage_blobs WHERE blob_hash = $1`, [b.sha256]);
                storageTargets.push({
                  storageDriver: String(b.storage_driver),
                  storageKey: String(b.storage_key),
                });
              }
            }
          }
        }

        let candidateTemporalHashes: string[] = [];
        if (await this.pgTableExists('temporal_snapshots')) {
          const snapRes = await this.query<{
            content_hash: string;
            normalized_hash: string;
            raw_html_hash: string | null;
          }>(
            `SELECT content_hash, normalized_hash, raw_html_hash
             FROM temporal_snapshots WHERE tenant_id = ANY($1::text[])`,
            [tenantScopes]
          );
          const hashSet = new Set<string>();
          for (const h of snapRes.rows) {
            if (h.content_hash) hashSet.add(String(h.content_hash));
            if (h.normalized_hash) hashSet.add(String(h.normalized_hash));
            if (h.raw_html_hash) hashSet.add(String(h.raw_html_hash));
          }
          candidateTemporalHashes = Array.from(hashSet);
        }

        if ((await this.pgTableExists('mi_document_blocks')) && (await this.pgTableExists('mi_extractions'))) {
          await this.query(
            `DELETE FROM mi_document_blocks
             WHERE extraction_id IN (SELECT extraction_id FROM mi_extractions WHERE tenant_id = ANY($1::text[]))`,
            [tenantScopes]
          );
          purgedTables.push('mi_document_blocks');
        }

        for (const rule of TENANT_SCOPED_PURGE_RULES) {
          if (!(await this.pgTableExists(rule.table))) continue;
          await this.query(`DELETE FROM ${rule.table} WHERE ${rule.column} = ANY($1::text[])`, [tenantScopes]);
          purgedTables.push(rule.table);
        }

        if (
          candidateTemporalHashes.length > 0 &&
          (await this.pgTableExists('temporal_content_blobs')) &&
          (await this.pgTableExists('temporal_snapshots'))
        ) {
          for (const h of candidateTemporalHashes) {
            const ref = await this.query<{cnt: string}>(
              `SELECT COUNT(*) AS cnt FROM temporal_snapshots
               WHERE content_hash = $1 OR normalized_hash = $1 OR raw_html_hash = $1`,
              [h]
            );
            if (Number(ref.rows[0]?.cnt ?? 0) === 0) {
              await this.query(`DELETE FROM temporal_content_blobs WHERE content_hash = $1`, [h]);
            }
          }
        }

        if (await this.pgTableExists('gid_ontologies')) {
          for (const childTable of ['gid_ontology_predicates', 'gid_ontology_types', 'gid_ontology_versions']) {
            if (await this.pgTableExists(childTable)) {
              await this.query(
                `DELETE FROM ${childTable}
                 WHERE ontology_id IN (SELECT ontology_id FROM gid_ontologies WHERE tenant_scope = ANY($1::text[]))`,
                [tenantScopes]
              );
              purgedTables.push(childTable);
            }
          }
          await this.query(`DELETE FROM gid_ontologies WHERE tenant_scope = ANY($1::text[])`, [tenantScopes]);
          purgedTables.push('gid_ontologies');
        }

        if (await this.pgTableExists('benchmark_results')) {
          await this.query(
            `DELETE FROM benchmark_results
             WHERE run_id IN (SELECT run_id FROM benchmark_runs WHERE tenant_id = ANY($1::text[]))`,
            [tenantScopes]
          );
          purgedTables.push('benchmark_results');
        }
        if (await this.pgTableExists('benchmark_runs')) {
          await this.query(`DELETE FROM benchmark_runs WHERE tenant_id = ANY($1::text[])`, [tenantScopes]);
          purgedTables.push('benchmark_runs');
        }
      }

      if (deletedOrgIds.length > 0) {
        await this.query(`DELETE FROM beta_feedback WHERE org_id = ANY($1::text[]) OR user_id = $2`, [deletedOrgIds, input.userId]);
        purgedTables.push('beta_feedback');
        await this.query(`DELETE FROM audit_logs WHERE org_id = ANY($1::text[]) OR user_id = $2`, [deletedOrgIds, input.userId]);
        purgedTables.push('audit_logs');
        await this.query(`DELETE FROM invoices WHERE org_id = ANY($1::text[])`, [deletedOrgIds]);
        purgedTables.push('invoices');
        await this.query(`DELETE FROM subscriptions WHERE org_id = ANY($1::text[])`, [deletedOrgIds]);
        purgedTables.push('subscriptions');
        await this.query(
          `DELETE FROM api_keys WHERE is_admin = 0 AND (org_id = ANY($1::text[]) OR tenant_id = ANY($2::text[]) OR user_id = $3)`,
          [deletedOrgIds, tenantScopes, input.userId]
        );
        purgedTables.push('api_keys');
        await this.query(`DELETE FROM projects WHERE org_id = ANY($1::text[])`, [deletedOrgIds]);
        purgedTables.push('projects');
        await this.query(`DELETE FROM customer_sessions WHERE user_id = $1 OR active_org_id = ANY($2::text[])`, [input.userId, deletedOrgIds]);
        purgedTables.push('customer_sessions');
        await this.query(`DELETE FROM auth_tokens WHERE user_id = $1`, [input.userId]);
        purgedTables.push('auth_tokens');
        await this.query(`DELETE FROM organization_members WHERE org_id = ANY($1::text[]) OR user_id = $2`, [deletedOrgIds, input.userId]);
        purgedTables.push('organization_members');
        await this.query(`DELETE FROM organizations WHERE org_id = ANY($1::text[]) AND owner_user_id = $2`, [deletedOrgIds, input.userId]);
        purgedTables.push('organizations');
      } else {
        await this.query(`DELETE FROM beta_feedback WHERE user_id = $1`, [input.userId]);
        await this.query(`DELETE FROM audit_logs WHERE user_id = $1`, [input.userId]);
        await this.query(`DELETE FROM api_keys WHERE is_admin = 0 AND user_id = $1`, [input.userId]);
        await this.query(`DELETE FROM customer_sessions WHERE user_id = $1`, [input.userId]);
        await this.query(`DELETE FROM auth_tokens WHERE user_id = $1`, [input.userId]);
        await this.query(`DELETE FROM organization_members WHERE user_id = $1`, [input.userId]);
      }

      const userRes = await this.query(`DELETE FROM users WHERE id = $1`, [input.userId]);
      purgedTables.push('users');

      return {
        deleted: (userRes.rowCount ?? 0) > 0 || deletedOrgIds.length > 0,
        deletedUser: (userRes.rowCount ?? 0) > 0,
        deletedOrgIds,
        purgedTables,
        storageTargets,
      };
    });
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.query(
      `SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email.trim()]
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const res = await this.query(`SELECT * FROM users WHERE id = $1 LIMIT 1`, [userId]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async updateUserProfile(userId: string, updates: {name?: string; defaultOrgId?: string}): Promise<boolean> {
    const parts: string[] = ['updated_at = $1'];
    const params: unknown[] = [new Date().toISOString()];
    let idx = 2;
    if (updates.name !== undefined) {
      parts.push(`name = $${idx++}`);
      params.push(updates.name.trim());
    }
    if (updates.defaultOrgId !== undefined) {
      parts.push(`default_org_id = $${idx++}`);
      params.push(updates.defaultOrgId);
    }
    params.push(userId);
    const res = await this.query(
      `UPDATE users SET ${parts.join(', ')} WHERE id = $${idx}`,
      params
    );
    return (res.rowCount ?? 0) > 0;
  }

  async markUserEmailVerified(userId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `UPDATE users SET email_verified = 1, email_verified_at = $1, updated_at = $2 WHERE id = $3`,
      [now, now, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async updateUserPasswordHash(userId: string, passwordHash: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `UPDATE users SET password_hash = $1, updated_at = $2 WHERE id = $3`,
      [passwordHash, now, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async saveAuthToken(record: {
    tokenHash: string;
    userId: string;
    purpose: 'email_verification' | 'password_reset';
    expiresAt: string;
    createdAt?: string;
  }): Promise<void> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.runInTransaction(async () => {
      await this.query(
        `UPDATE auth_tokens SET used_at = $1 WHERE user_id = $2 AND purpose = $3 AND used_at IS NULL`,
        [now, record.userId, record.purpose]
      );
      await this.query(
        `INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at, used_at, created_at)
         VALUES ($1, $2, $3, $4, NULL, $5)
         ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at, used_at = NULL`,
        [record.tokenHash, record.userId, record.purpose, record.expiresAt, now]
      );
    });
  }

  async consumeAuthToken(
    tokenHash: string,
    purpose: 'email_verification' | 'password_reset'
  ): Promise<{userId: string} | null> {
    const now = new Date().toISOString();
    return this.runInTransaction(async () => {
      const res = await this.query<{user_id: string; expires_at: string}>(
        `SELECT user_id, expires_at FROM auth_tokens
         WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL FOR UPDATE`,
        [tokenHash, purpose]
      );
      const row = res.rows[0];
      if (!row || String(row.expires_at) <= now) {
        return null;
      }
      const upd = await this.query(
        `UPDATE auth_tokens SET used_at = $1 WHERE token_hash = $2 AND used_at IS NULL`,
        [now, tokenHash]
      );
      if ((upd.rowCount ?? 0) === 0) return null;
      return {userId: String(row.user_id)};
    });
  }

  async saveCustomerSession(record: {
    sessionId: string;
    userId: string;
    tokenHash: string;
    activeOrgId: string;
    csrfToken: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: string;
    createdAt?: string;
  }): Promise<void> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.query(
      `INSERT INTO customer_sessions
       (session_id, user_id, token_hash, active_org_id, csrf_token, user_agent, ip_address, expires_at, revoked_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9)`,
      [
        record.sessionId,
        record.userId,
        record.tokenHash,
        record.activeOrgId,
        record.csrfToken,
        record.userAgent,
        record.ipAddress,
        record.expiresAt,
        now,
      ]
    );
  }

  async getCustomerSessionByTokenHash(tokenHash: string): Promise<CustomerSessionRecord | null> {
    const res = await this.query(
      `SELECT * FROM customer_sessions WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      sessionId: r.session_id,
      userId: r.user_id,
      activeOrgId: r.active_org_id ?? null,
      csrfToken: r.csrf_token,
      userAgent: r.user_agent ?? null,
      ipAddress: r.ip_address ?? null,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at ?? null,
      createdAt: r.created_at,
    };
  }

  async listCustomerSessionsForUser(userId: string): Promise<CustomerSessionSummary[]> {
    const res = await this.query(
      `SELECT session_id, active_org_id, user_agent, ip_address, expires_at, revoked_at, created_at
       FROM customer_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [userId]
    );
    return res.rows.map((r) => ({
      sessionId: r.session_id,
      activeOrgId: r.active_org_id ?? null,
      userAgent: r.user_agent ?? null,
      ipAddress: r.ip_address ?? null,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at ?? null,
      createdAt: r.created_at,
    }));
  }

  async revokeCustomerSessionById(sessionId: string, userId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `UPDATE customer_sessions SET revoked_at = $1 WHERE session_id = $2 AND user_id = $3 AND revoked_at IS NULL`,
      [now, sessionId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async revokeAllCustomerSessionsForUser(userId: string, exceptSessionId?: string): Promise<number> {
    const now = new Date().toISOString();
    const res = exceptSessionId
      ? await this.query(
          `UPDATE customer_sessions SET revoked_at = $1 WHERE user_id = $2 AND session_id != $3 AND revoked_at IS NULL`,
          [now, userId, exceptSessionId]
        )
      : await this.query(
          `UPDATE customer_sessions SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL`,
          [now, userId]
        );
    return res.rowCount ?? 0;
  }

  async cleanupExpiredAuthState(options?: {
    revokedSessionRetentionDays?: number;
    usedTokenRetentionDays?: number;
    nowIso?: string;
  }): Promise<{deletedTokens: number; deletedSessions: number}> {
    const nowMs = options?.nowIso ? Date.parse(options.nowIso) : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const revokedDays = Math.max(1, options?.revokedSessionRetentionDays ?? 7);
    const usedTokenDays = Math.max(1, options?.usedTokenRetentionDays ?? 1);
    const revokedCutoffIso = new Date(nowMs - revokedDays * 86_400_000).toISOString();
    const usedTokenCutoffIso = new Date(nowMs - usedTokenDays * 86_400_000).toISOString();

    return this.runInTransaction(async () => {
      const tokRes = await this.query(
        `DELETE FROM auth_tokens WHERE expires_at <= $1 OR (used_at IS NOT NULL AND used_at <= $2)`,
        [nowIso, usedTokenCutoffIso]
      );
      const sessRes = await this.query(
        `DELETE FROM customer_sessions WHERE expires_at <= $1 OR (revoked_at IS NOT NULL AND revoked_at <= $2)`,
        [nowIso, revokedCutoffIso]
      );
      return {
        deletedTokens: tokRes.rowCount ?? 0,
        deletedSessions: sessRes.rowCount ?? 0,
      };
    });
  }

  // ===========================================================================
  // Organizations & Projects
  // ===========================================================================

  async createOrganizationWithOwner(record: {
    orgId: string;
    name: string;
    slug: string;
    ownerUserId: string;
    productIntent?: 'agents' | 'models' | null;
    createdAt?: string;
  }): Promise<void> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.runInTransaction(async () => {
      await this.query(
        `INSERT INTO organizations (org_id, name, slug, owner_user_id, product_intent, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          record.orgId,
          record.name.trim(),
          record.slug,
          record.ownerUserId,
          record.productIntent ?? null,
          now,
        ]
      );
      await this.query(
        `INSERT INTO organization_members (org_id, user_id, role, created_at) VALUES ($1, $2, 'owner', $3)`,
        [record.orgId, record.ownerUserId, now]
      );
    });
  }

  async getOrganization(orgId: string): Promise<OrganizationRecord | null> {
    const res = await this.query(`SELECT * FROM organizations WHERE org_id = $1 LIMIT 1`, [orgId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      orgId: r.org_id,
      name: r.name,
      slug: r.slug,
      ownerUserId: r.owner_user_id,
      productIntent: r.product_intent === 'agents' || r.product_intent === 'models' ? r.product_intent : null,
      firstRetrievalAt: r.first_retrieval_at ?? null,
      createdAt: r.created_at,
    };
  }

  async recordOrganizationFirstRetrieval(orgId: string, timestampIso: string): Promise<boolean> {
    const res = await this.query(
      `UPDATE organizations
       SET first_retrieval_at = $1
       WHERE org_id = $2 AND first_retrieval_at IS NULL`,
      [timestampIso, orgId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async getActivationSummary() {
    const res = await this.query(
      `SELECT org_id, name, slug, product_intent, created_at, first_retrieval_at
       FROM organizations
       ORDER BY created_at DESC`
    );
    const rows = res.rows as Array<{
      org_id: string;
      name: string;
      slug: string;
      product_intent: string | null;
      created_at: string;
      first_retrieval_at: string | null;
    }>;

    const totalOrganizations = rows.length;
    const durations: number[] = [];
    const mapped = rows.map((r) => {
      let timeToFirstRetrievalSeconds: number | null = null;
      if (r.first_retrieval_at && r.created_at) {
        const diffMs = Date.parse(r.first_retrieval_at) - Date.parse(r.created_at);
        if (Number.isFinite(diffMs) && diffMs >= 0) {
          timeToFirstRetrievalSeconds = Math.round(diffMs / 1000);
          durations.push(timeToFirstRetrievalSeconds);
        }
      }
      return {
        orgId: r.org_id,
        name: r.name,
        slug: r.slug,
        productIntent:
          r.product_intent === 'agents' || r.product_intent === 'models'
            ? (r.product_intent as 'agents' | 'models')
            : null,
        createdAt: r.created_at,
        firstRetrievalAt: r.first_retrieval_at ?? null,
        timeToFirstRetrievalSeconds,
      };
    });

    const activatedOrganizations = rows.filter((r) => Boolean(r.first_retrieval_at)).length;
    const activationRatePct =
      totalOrganizations > 0
        ? Math.round((activatedOrganizations / totalOrganizations) * 1000) / 10
        : 0;

    let medianTimeToFirstRetrievalSeconds: number | null = null;
    if (durations.length > 0) {
      durations.sort((a, b) => a - b);
      const mid = Math.floor(durations.length / 2);
      medianTimeToFirstRetrievalSeconds =
        durations.length % 2 === 1
          ? durations[mid]
          : Math.round((durations[mid - 1] + durations[mid]) / 2);
    }

    return {
      totalOrganizations,
      activatedOrganizations,
      activationRatePct,
      medianTimeToFirstRetrievalSeconds,
      recentOrganizations: mapped.slice(0, 50),
    };
  }

  async listOrganizationsForUser(userId: string): Promise<OrganizationMemberWithOrg[]> {
    const res = await this.query(
      `SELECT o.org_id, o.name, o.slug, m.role, o.product_intent, o.created_at
       FROM organizations o
       JOIN organization_members m ON m.org_id = o.org_id
       WHERE m.user_id = $1
       ORDER BY o.created_at ASC`,
      [userId]
    );
    return res.rows.map((r) => ({
      orgId: r.org_id,
      name: r.name,
      slug: r.slug,
      role: r.role,
      productIntent: r.product_intent === 'agents' || r.product_intent === 'models' ? r.product_intent : null,
      createdAt: r.created_at,
    }));
  }

  async getOrganizationMember(
    orgId: string,
    userId: string
  ): Promise<{orgId: string; userId: string; role: string} | null> {
    const res = await this.query(
      `SELECT org_id, user_id, role FROM organization_members WHERE org_id = $1 AND user_id = $2 LIMIT 1`,
      [orgId, userId]
    );
    const r = res.rows[0];
    return r ? {orgId: r.org_id, userId: r.user_id, role: r.role} : null;
  }

  async upsertOrganizationMember(orgId: string, userId: string, role: string): Promise<void> {
    const now = new Date().toISOString();
    await this.query(
      `INSERT INTO organization_members (org_id, user_id, role, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [orgId, userId, role, now]
    );
  }

  async removeOrganizationMember(orgId: string, userId: string): Promise<boolean> {
    const res = await this.query(
      `DELETE FROM organization_members WHERE org_id = $1 AND user_id = $2`,
      [orgId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async updateOrganizationName(orgId: string, name: string): Promise<boolean> {
    const res = await this.query(
      `UPDATE organizations SET name = $1 WHERE org_id = $2`,
      [name.trim(), orgId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async createProject(record: {
    projectId: string;
    orgId: string;
    name: string;
    environment: 'development' | 'production';
    createdByUserId?: string | null;
    createdAt?: string;
  }): Promise<ProjectRecord> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.query(
      `INSERT INTO projects (project_id, org_id, name, environment, created_by_user_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [record.projectId, record.orgId, record.name.trim(), record.environment, record.createdByUserId ?? null, now, now]
    );
    return {
      projectId: record.projectId,
      orgId: record.orgId,
      name: record.name.trim(),
      environment: record.environment,
      createdAt: now,
      updatedAt: now,
    };
  }

  async getProject(projectId: string): Promise<ProjectRecord | null> {
    const res = await this.query(`SELECT * FROM projects WHERE project_id = $1 LIMIT 1`, [projectId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      projectId: r.project_id,
      orgId: r.org_id,
      name: r.name,
      environment: r.environment === 'production' ? 'production' : 'development',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async listProjectsForOrg(orgId: string): Promise<ProjectSummaryRecord[]> {
    const res = await this.query(
      `SELECT p.*,
         (SELECT COUNT(*) FROM api_keys k WHERE k.project_id = p.project_id AND k.is_revoked = 0) AS key_count,
         (SELECT COUNT(*) FROM retrieval_history h WHERE h.project_id = p.project_id) AS req_count,
         (SELECT COALESCE(SUM(h.cost_units), 0) FROM retrieval_history h WHERE h.project_id = p.project_id) AS cost_sum
       FROM projects p
       WHERE p.org_id = $1
       ORDER BY p.created_at DESC`,
      [orgId]
    );
    return res.rows.map((r) => ({
      projectId: r.project_id,
      orgId: r.org_id,
      name: r.name,
      environment: r.environment === 'production' ? 'production' : 'development',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      keyCount: Number(r.key_count ?? 0),
      requestCount: Number(r.req_count ?? 0),
      costUnitsSum: Number(r.cost_sum ?? 0),
    }));
  }

  async updateProject(
    projectId: string,
    orgId: string,
    updates: {name?: string; environment?: 'development' | 'production'}
  ): Promise<boolean> {
    const parts: string[] = ['updated_at = $1'];
    const params: unknown[] = [new Date().toISOString()];
    let idx = 2;
    if (updates.name !== undefined) {
      parts.push(`name = $${idx++}`);
      params.push(updates.name.trim());
    }
    if (updates.environment !== undefined) {
      parts.push(`environment = $${idx++}`);
      params.push(updates.environment);
    }
    params.push(projectId, orgId);
    const res = await this.query(
      `UPDATE projects SET ${parts.join(', ')} WHERE project_id = $${idx++} AND org_id = $${idx}`,
      params
    );
    return (res.rowCount ?? 0) > 0;
  }

  async countProjectsForOrg(orgId: string): Promise<number> {
    const res = await this.query<{cnt: string | number}>(
      `SELECT COUNT(*) AS cnt FROM projects WHERE org_id = $1`,
      [orgId]
    );
    return Number(res.rows[0]?.cnt ?? 0);
  }

  // ===========================================================================
  // Billing, Audit & Feedback
  // ===========================================================================

  async getSubscription(orgId: string): Promise<SubscriptionRecord | null> {
    const res = await this.query(`SELECT * FROM subscriptions WHERE org_id = $1 LIMIT 1`, [orgId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      orgId: r.org_id,
      planCode: r.plan_code,
      status: r.status,
      provider: r.provider ?? null,
      providerCustomerId: r.provider_customer_id ?? null,
      providerSubscriptionId: r.provider_subscription_id ?? null,
      monthlyRequestLimit: Number(r.monthly_request_limit),
      monthlyCreditLimit: Number(r.monthly_credit_limit),
      maxProjects: Number(r.max_projects),
      maxApiKeys: Number(r.max_api_keys),
      retentionDays: Number(r.retention_days),
      currentPeriodStart: r.current_period_start,
      currentPeriodEnd: r.current_period_end,
      cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
      updatedAt: r.updated_at,
    };
  }

  async upsertSubscription(record: {
    orgId: string;
    planCode: string;
    status: string;
    provider?: string | null;
    providerCustomerId?: string | null;
    providerSubscriptionId?: string | null;
    monthlyRequestLimit: number;
    monthlyCreditLimit: number;
    maxProjects: number;
    maxApiKeys: number;
    retentionDays: number;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd?: boolean;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.query(
      `INSERT INTO subscriptions (
         org_id, plan_code, status, provider, provider_customer_id, provider_subscription_id,
         monthly_request_limit, monthly_credit_limit, max_projects, max_api_keys, retention_days,
         current_period_start, current_period_end, cancel_at_period_end, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (org_id) DO UPDATE SET
         plan_code = EXCLUDED.plan_code,
         status = EXCLUDED.status,
         provider = EXCLUDED.provider,
         provider_customer_id = EXCLUDED.provider_customer_id,
         provider_subscription_id = EXCLUDED.provider_subscription_id,
         monthly_request_limit = EXCLUDED.monthly_request_limit,
         monthly_credit_limit = EXCLUDED.monthly_credit_limit,
         max_projects = EXCLUDED.max_projects,
         max_api_keys = EXCLUDED.max_api_keys,
         retention_days = EXCLUDED.retention_days,
         current_period_start = EXCLUDED.current_period_start,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         updated_at = EXCLUDED.updated_at`,
      [
        record.orgId,
        record.planCode,
        record.status,
        record.provider ?? null,
        record.providerCustomerId ?? null,
        record.providerSubscriptionId ?? null,
        record.monthlyRequestLimit,
        record.monthlyCreditLimit,
        record.maxProjects,
        record.maxApiKeys,
        record.retentionDays,
        record.currentPeriodStart,
        record.currentPeriodEnd,
        record.cancelAtPeriodEnd ? 1 : 0,
        now,
      ]
    );
  }

  async updateSubscriptionMonthlyLimit(orgId: string, monthlyRequestLimit: number): Promise<boolean> {
    const res = await this.query(
      `UPDATE subscriptions SET monthly_request_limit = $1 WHERE org_id = $2`,
      [monthlyRequestLimit, orgId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async getMonthlyUsageSummary(
    tenantId: string,
    periodStartIso: string
  ): Promise<{requestsCount: number; cacheHitsCount: number; costUnitsSum: number; failedCount: number}> {
    const startDay = periodStartIso.slice(0, 10);
    const res = await this.query(
      `SELECT
         COALESCE(SUM(requests_count), 0) AS reqs,
         COALESCE(SUM(cache_hits_count), 0) AS hits,
         COALESCE(SUM(cost_units_sum), 0) AS units,
         COALESCE(SUM(failed_count), 0) AS failed
       FROM usage_statistics WHERE tenant_id = $1 AND date >= $2`,
      [tenantId, startDay]
    );
    const r = res.rows[0];
    return {
      requestsCount: Number(r?.reqs ?? 0),
      cacheHitsCount: Number(r?.hits ?? 0),
      costUnitsSum: Number(r?.units ?? 0),
      failedCount: Number(r?.failed ?? 0),
    };
  }

  async saveInvoice(record: {
    invoiceId: string;
    orgId: string;
    planCode: string;
    amountCents: number;
    currency?: string;
    status: string;
    periodStart: string;
    periodEnd: string;
    externalInvoiceId?: string | null;
    externalUrl?: string | null;
    createdAt?: string;
  }): Promise<void> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.query(
      `INSERT INTO invoices (
         invoice_id, org_id, plan_code, amount_cents, currency, status,
         period_start, period_end, external_invoice_id, external_url, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (invoice_id) DO UPDATE SET
         status = EXCLUDED.status,
         external_url = COALESCE(EXCLUDED.external_url, invoices.external_url)`,
      [
        record.invoiceId,
        record.orgId,
        record.planCode,
        record.amountCents,
        record.currency ?? 'usd',
        record.status,
        record.periodStart,
        record.periodEnd,
        record.externalInvoiceId ?? null,
        record.externalUrl ?? null,
        now,
      ]
    );
  }

  async listInvoicesForOrg(orgId: string): Promise<InvoiceSummaryRecord[]> {
    const res = await this.query(
      `SELECT * FROM invoices WHERE org_id = $1 ORDER BY created_at DESC LIMIT 24`,
      [orgId]
    );
    return res.rows.map((r) => ({
      invoiceId: r.invoice_id,
      planCode: r.plan_code,
      amountCents: Number(r.amount_cents ?? 0),
      currency: r.currency || 'usd',
      status: r.status,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      externalUrl: r.external_url ?? null,
      createdAt: r.created_at,
    }));
  }

  async recordWebhookEventOnce(
    eventId: string,
    provider: string,
    eventType: string,
    payloadHash: string
  ): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.query(
      `INSERT INTO webhook_events (event_id, provider, event_type, payload_hash, processed_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId, provider, eventType, payloadHash, now]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async recordAuditLog(record: {
    auditId: string;
    orgId?: string | null;
    userId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
    createdAt?: string;
  }): Promise<void> {
    const now = record.createdAt ?? new Date().toISOString();
    await this.query(
      `INSERT INTO audit_logs (audit_id, org_id, user_id, action, resource_type, resource_id, metadata_json, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        record.auditId,
        record.orgId ?? null,
        record.userId ?? null,
        record.action,
        record.resourceType,
        record.resourceId ?? null,
        JSON.stringify(record.metadata ?? {}),
        record.ipAddress ?? null,
        now,
      ]
    );
  }

  async listAuditLogsForOrg(orgId: string, limit = 50): Promise<AuditLogRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, limit));
    const res = await this.query(
      `SELECT * FROM audit_logs WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [orgId, safeLimit]
    );
    return res.rows.map((r) => ({
      auditId: r.audit_id,
      userId: r.user_id ?? null,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id ?? null,
      metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json, {}),
      ipAddress: r.ip_address ?? null,
      createdAt: r.created_at,
    }));
  }

  async saveBetaFeedback(record: {
    feedbackId: string;
    orgId?: string | null;
    userId?: string | null;
    category: string;
    message: string;
    url?: string | null;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.query(
      `INSERT INTO beta_feedback (feedback_id, org_id, user_id, category, message, url, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        record.feedbackId,
        record.orgId ?? null,
        record.userId ?? null,
        record.category,
        record.message,
        record.url ?? null,
        now,
      ]
    );
  }

  // ===========================================================================
  // GHOST Field Memory
  // ===========================================================================

  async upsertGhostField(
    input: GhostFieldUpsertInput
  ): Promise<{written: boolean; changed: boolean; fieldId: string}> {
    const projectScope = input.projectId ?? '';
    return this.runInTransaction(async () => {
      const applyUpdateForExisting = async (existingRow: Record<string, any>) => {
        if (
          Boolean(existingRow.verified) &&
          Number(existingRow.confidence) > input.confidence &&
          existingRow.content_hash !== input.contentHash
        ) {
          await this.query(
            `UPDATE ghost_fields SET fetch_count = fetch_count + 1, last_verified_at = $1 WHERE field_id = $2`,
            [input.observedAt, existingRow.field_id]
          );
          return {written: false, changed: false, fieldId: existingRow.field_id};
        }

        const changed = existingRow.content_hash !== input.contentHash;
        if (changed) {
          await this.query(
            `UPDATE ghost_fields SET
               project_id = $1, project_scope = $2, hostname = $3, entity_key = $4, value_text = $5, value_type = $6,
               content_hash = $7, confidence = $8, source_layer = $9, extraction_method = $10,
               verified = $11, last_verified_at = $12, last_changed_at = $13, fetch_count = fetch_count + 1,
               ttl_seconds = $14
             WHERE field_id = $15`,
            [
              input.projectId,
              projectScope,
              input.hostname,
              input.entityKey,
              input.valueText,
              input.valueType,
              input.contentHash,
              input.confidence,
              input.sourceLayer,
              input.extractionMethod,
              input.verified ? 1 : 0,
              input.observedAt,
              input.observedAt,
              input.ttlSeconds,
              existingRow.field_id,
            ]
          );
          await this.query(
            `INSERT INTO ghost_field_history
             (history_id, field_id, tenant_id, project_id, field_name, old_value_text, new_value_text,
              old_hash, new_hash, confidence, source_layer, request_id, observed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
              `gfh_${crypto.randomBytes(8).toString('hex')}`,
              existingRow.field_id,
              input.tenantId,
              input.projectId,
              input.fieldName,
              existingRow.value_text,
              input.valueText,
              existingRow.content_hash,
              input.contentHash,
              input.confidence,
              input.sourceLayer,
              input.requestId ?? null,
              input.observedAt,
            ]
          );
        } else {
          await this.query(
            `UPDATE ghost_fields SET
               fetch_count = fetch_count + 1, last_verified_at = $1, confidence = $2,
               source_layer = $3, extraction_method = $4, verified = $5, ttl_seconds = $6
             WHERE field_id = $7`,
            [
              input.observedAt,
              input.confidence,
              input.sourceLayer,
              input.extractionMethod,
              input.verified ? 1 : 0,
              input.ttlSeconds,
              existingRow.field_id,
            ]
          );
        }
        return {written: true, changed, fieldId: existingRow.field_id};
      };

      const existingRes = await this.query(
        `SELECT field_id, content_hash, confidence, verified, value_text
         FROM ghost_fields
         WHERE tenant_id = $1 AND project_scope = $2 AND url = $3 AND field_name = $4
         FOR UPDATE`,
        [input.tenantId, projectScope, input.url, input.fieldName]
      );
      const existing = existingRes.rows[0];
      if (existing) {
        return applyUpdateForExisting(existing);
      }

      const fieldId = `gf_${crypto.randomBytes(8).toString('hex')}`;
      const insertRes = await this.query(
        `INSERT INTO ghost_fields
         (field_id, tenant_id, project_id, project_scope, hostname, url, entity_key, field_name,
          value_text, value_type, content_hash, confidence, source_layer, extraction_method,
          verified, first_seen_at, last_verified_at, last_changed_at, fetch_count, ttl_seconds)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, 1, $19)
         ON CONFLICT (tenant_id, project_scope, url, field_name) DO NOTHING
         RETURNING field_id`,
        [
          fieldId,
          input.tenantId,
          input.projectId,
          projectScope,
          input.hostname,
          input.url,
          input.entityKey,
          input.fieldName,
          input.valueText,
          input.valueType,
          input.contentHash,
          input.confidence,
          input.sourceLayer,
          input.extractionMethod,
          input.verified ? 1 : 0,
          input.observedAt,
          input.observedAt,
          input.observedAt,
          input.ttlSeconds,
        ]
      );
      if (insertRes.rows.length === 0) {
        const racedRes = await this.query(
          `SELECT field_id, content_hash, confidence, verified, value_text
           FROM ghost_fields
           WHERE tenant_id = $1 AND project_scope = $2 AND url = $3 AND field_name = $4
           FOR UPDATE`,
          [input.tenantId, projectScope, input.url, input.fieldName]
        );
        if (racedRes.rows[0]) {
          return applyUpdateForExisting(racedRes.rows[0]);
        }
      }
      await this.query(
        `INSERT INTO ghost_field_history
         (history_id, field_id, tenant_id, project_id, field_name, old_value_text, new_value_text,
          old_hash, new_hash, confidence, source_layer, request_id, observed_at)
         VALUES ($1, $2, $3, $4, $5, NULL, $6, NULL, $7, $8, $9, $10, $11)`,
        [
          `gfh_${crypto.randomBytes(8).toString('hex')}`,
          fieldId,
          input.tenantId,
          input.projectId,
          input.fieldName,
          input.valueText,
          input.contentHash,
          input.confidence,
          input.sourceLayer,
          input.requestId ?? null,
          input.observedAt,
        ]
      );
      return {written: true, changed: true, fieldId};
    });
  }

  async readGhostFieldsForUrl(
    tenantId: string,
    url: string,
    opts?: {projectId?: string | null; onlyFresh?: boolean}
  ): Promise<GhostFieldRecord[]> {
    const hasProjectScope = opts !== undefined && 'projectId' in opts && opts.projectId !== undefined;
    const sql = hasProjectScope
      ? `SELECT * FROM ghost_fields WHERE tenant_id = $1 AND project_scope = $2 AND url = $3 ORDER BY field_name ASC`
      : `SELECT * FROM ghost_fields WHERE tenant_id = $1 AND url = $2 ORDER BY field_name ASC`;
    const params = hasProjectScope ? [tenantId, opts.projectId ?? '', url] : [tenantId, url];
    const res = await this.query(sql, params);
    const now = Date.now();
    return res.rows
      .filter((r) => {
        if (opts?.onlyFresh) {
          const verifiedAt = Date.parse(r.last_verified_at);
          if (!Number.isFinite(verifiedAt)) return false;
          if (now - verifiedAt > Number(r.ttl_seconds) * 1000) return false;
        }
        return true;
      })
      .map((r) => ({
        fieldId: r.field_id,
        tenantId: r.tenant_id,
        projectId: r.project_id ?? null,
        hostname: r.hostname,
        url: r.url,
        entityKey: r.entity_key,
        fieldName: r.field_name,
        valueText: r.value_text,
        valueType: r.value_type,
        contentHash: r.content_hash,
        confidence: Number(r.confidence),
        sourceLayer: r.source_layer,
        extractionMethod: r.extraction_method,
        verified: Boolean(r.verified),
        firstSeenAt: r.first_seen_at,
        lastVerifiedAt: r.last_verified_at,
        lastChangedAt: r.last_changed_at,
        fetchCount: Number(r.fetch_count),
        ttlSeconds: Number(r.ttl_seconds),
      }));
  }

  async getGhostFieldHistory(
    tenantId: string,
    fieldId: string,
    limit = 20,
    opts?: {projectId?: string | null}
  ): Promise<GhostFieldHistoryItem[]> {
    const hasProjectScope = opts !== undefined && 'projectId' in opts && opts.projectId !== undefined;
    const sql = hasProjectScope
      ? `SELECT h.* FROM ghost_field_history h
         LEFT JOIN ghost_fields f ON f.field_id = h.field_id
         WHERE h.tenant_id = $1 AND h.field_id = $2
           AND COALESCE(h.project_id, f.project_id, '') = $3
         ORDER BY h.observed_at DESC LIMIT $4`
      : `SELECT * FROM ghost_field_history WHERE tenant_id = $1 AND field_id = $2
         ORDER BY observed_at DESC LIMIT $3`;
    const params = hasProjectScope ? [tenantId, fieldId, opts.projectId ?? '', limit] : [tenantId, fieldId, limit];
    const res = await this.query(sql, params);
    return res.rows.map((r) => ({
      historyId: r.history_id,
      fieldId: r.field_id,
      fieldName: r.field_name,
      oldValueText: r.old_value_text ?? null,
      newValueText: r.new_value_text,
      observedAt: r.observed_at,
      confidence: Number(r.confidence),
      sourceLayer: r.source_layer,
    }));
  }
}

function mapUsageRow(row: Record<string, any>): UsageStatisticsRecord {
  return {
    tenantId: String(row.tenant_id),
    date: String(row.date),
    requestsCount: Number(row.requests_count ?? 0),
    cacheHitsCount: Number(row.cache_hits_count ?? 0),
    bytesServed: Number(row.bytes_served ?? 0),
    costUnitsSum: Number(row.cost_units_sum ?? 0),
    failedCount: Number(row.failed_count ?? 0),
  };
}

function mapRetrievalDetailRow(r: Record<string, any>): RetrievalDetailRecord {
  return {
    requestId: r.request_id,
    traceId: r.trace_id,
    tenantId: r.tenant_id,
    projectId: r.project_id ?? null,
    apiKeyId: r.api_key_id ?? null,
    hostname: r.hostname,
    url: r.url || `https://${r.hostname}/`,
    policy: r.policy ?? null,
    httpStatus: r.http_status !== null && r.http_status !== undefined ? Number(r.http_status) : null,
    resultStatus: r.result_status || (r.failed ? 'failed' : 'success'),
    errorCode: r.error_code ?? null,
    errorMessage: r.error_message ?? null,
    layer: r.layer,
    cacheStatus: r.cache_status,
    latencyMs: Number(r.latency_ms ?? 0),
    qualityScore: Number(r.quality_score ?? 0),
    retryCount: Number(r.retry_count ?? 0),
    browserExecuted: Boolean(r.browser_executed),
    failed: Boolean(r.failed),
    costUnits: Number(r.cost_units ?? 0),
    estimatedCostPer1k: String(r.estimated_cost_per_1k ?? '$0.00'),
    contentType: r.content_type ?? null,
    steps: safeJsonParse<unknown[]>(r.steps_json, []),
    decision: safeJsonParse<Record<string, unknown> | null>(r.decision_json, null),
    markdownPreview: r.markdown_preview ?? null,
    timestamp: r.timestamp,
  };
}

function mapDomainRow(r: Record<string, any>): DomainProfileRecord {
  return {
    domainKey: r.domain_key,
    tenantScope: r.tenant_scope,
    hostname: r.hostname,
    totalRequests: Number(r.total_requests),
    successCount: Number(r.success_count),
    failureCount: Number(r.failure_count),
    timeoutCount: Number(r.timeout_count),
    consecutiveFailures: Number(r.consecutive_failures),
    avgLatencyMs: Number(r.avg_latency_ms),
    p95LatencyMs: Number(r.p95_latency_ms),
    avgQualityScore: Number(r.avg_quality_score),
    confidence: Number(r.confidence),
    recommendedLayer: (r.recommended_layer as RetrievalLayer | null) ?? null,
    lastStatus: r.last_status !== null && r.last_status !== undefined ? Number(r.last_status) : null,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
  };
}

function mapCapabilityRow(r: Record<string, any>): CapabilityRecord {
  return {
    capabilityId: r.capability_id,
    hostname: r.hostname,
    pathPattern: r.path_pattern,
    capabilityType: r.capability_type as CapabilityType,
    targetUrl: r.target_url,
    status: r.status as CapabilityStatus,
    httpStatus: r.http_status !== null && r.http_status !== undefined ? Number(r.http_status) : null,
    contentType: r.content_type ?? null,
    metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json, {}),
    failureReason: r.failure_reason ?? null,
    firstDiscoveredAt: r.first_discovered_at,
    lastVerifiedAt: r.last_verified_at ?? null,
    lastCheckedAt: r.last_checked_at,
  };
}

function mapPathProfileRow(r: Record<string, any>): PathProfileRecord {
  return {
    profileKey: r.profile_key,
    tenantScope: r.tenant_scope,
    hostname: r.hostname,
    pathPattern: r.path_pattern,
    sampleCount: Number(r.sample_count),
    successCount: Number(r.success_count),
    failureCount: Number(r.failure_count),
    timeoutCount: Number(r.timeout_count),
    consecutiveFailures: Number(r.consecutive_failures),
    avgLatencyMs: Number(r.avg_latency_ms),
    p95LatencyMs: Number(r.p95_latency_ms),
    avgQualityScore: Number(r.avg_quality_score),
    browserEscalationCount: Number(r.browser_escalation_count),
    methods: safeJsonParse<Partial<Record<RetrievalLayer, MethodStat>>>(r.method_stats_json, {}),
    latencySamples: safeJsonParse<number[]>(r.latency_samples_json, []),
    confidence: Number(r.confidence),
    lastStatus: r.last_status !== null && r.last_status !== undefined ? Number(r.last_status) : null,
    lastSeenAt: r.last_seen_at,
  };
}

function mapFreshnessRow(r: Record<string, any>): FreshnessObservationRecord {
  return {
    freshnessKey: r.freshness_key,
    tenantScope: r.tenant_scope,
    hostname: r.hostname,
    pathPattern: r.path_pattern,
    etagSeenCount: Number(r.etag_seen_count),
    lastModifiedSeenCount: Number(r.last_modified_seen_count),
    revalidation304Count: Number(r.revalidation_304_count),
    noStoreCount: Number(r.no_store_count),
    lastEtag: r.last_etag ?? null,
    lastModifiedHeader: r.last_modified_header ?? null,
    lastCacheControl: r.last_cache_control ?? null,
    observedMaxAgeSec:
      r.observed_max_age_sec !== null && r.observed_max_age_sec !== undefined
        ? Number(r.observed_max_age_sec)
        : null,
    lastContentHash: r.last_content_hash ?? null,
    contentChangeCount: Number(r.content_change_count),
    unchangedCheckCount: Number(r.unchanged_check_count),
    lastChangedAt: r.last_changed_at ?? null,
    lastCheckedAt: r.last_checked_at,
    changeIntervalsSec: safeJsonParse<number[]>(r.change_intervals_json, []),
  };
}

function mapScheduleRow(r: Record<string, any>): DiscoveryScheduleRecord {
  return {
    hostname: r.hostname,
    state: r.state as SchedulerState,
    probeIntervalSec: Number(r.probe_interval_sec),
    crawlDelaySec: r.crawl_delay_sec !== null && r.crawl_delay_sec !== undefined ? Number(r.crawl_delay_sec) : null,
    consecutiveFailures: Number(r.consecutive_failures),
    lastProbeAt: r.last_probe_at ?? null,
    nextProbeAt: r.next_probe_at,
    backoffUntil: r.backoff_until ?? null,
    lastError: r.last_error ?? null,
  };
}

function mapApiKeyRow(r: Record<string, any>): ApiKeyRecord {
  return {
    keyHash: r.key_hash,
    keyId: r.key_id || `key_${String(r.key_hash).slice(0, 16)}`,
    keyPrefix: r.key_prefix ?? null,
    tenantId: r.tenant_id,
    orgId: r.org_id ?? null,
    projectId: r.project_id ?? null,
    userId: r.user_id ?? null,
    environment: r.environment === 'production' ? 'production' : 'development',
    label: r.label,
    isAdmin: Boolean(r.is_admin),
    isRevoked: Boolean(r.is_revoked),
    revokedAt: r.revoked_at ?? null,
    concurrencyLimit: Number(r.concurrency_limit),
    scopes: normalizeScopes(r.scopes_json),
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at ?? null,
  };
}

function mapUserRow(r: Record<string, any>): UserRecord {
  return {
    id: r.id,
    email: r.email,
    name: r.name ?? null,
    passwordHash: r.password_hash ?? null,
    role: r.role || 'customer',
    emailVerified: Boolean(r.email_verified),
    emailVerifiedAt: r.email_verified_at ?? null,
    defaultOrgId: r.default_org_id ?? null,
    termsAcceptedAt: r.terms_accepted_at ?? null,
    createdAt: r.created_at,
  };
}
