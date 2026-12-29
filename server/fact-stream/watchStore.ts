/**
 * OriginZero Phase 5 — Dual-Driver Watch & Fact-Delta Store (SQLite & PostgreSQL).
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../db/index.ts';
import type {PostgresDatabaseAdapter} from '../db/postgresAdapter.ts';
import type {RetrievalLayer} from '../types.ts';
import {
  FactStreamError,
  type CheckMethod,
  type FactChangeType,
  type FactDeltaChange,
  type FactDeltaEvidence,
  type FactDeltaRecord,
  type FactWatchRecord,
  type FactWatchTargetRecord,
  type WatchCadence,
  type WatchCheckLogRecord,
  type WatchDeliveryChannelConfig,
  type WatchStatus,
  type WatchType,
} from './types.ts';

const SQLITE_FACT_STREAM_DDL = `
CREATE TABLE IF NOT EXISTS fact_watch_targets (
  target_id TEXT PRIMARY KEY,
  canonical_url TEXT NOT NULL UNIQUE,
  hostname TEXT NOT NULL,
  path_pattern TEXT NOT NULL DEFAULT '/',
  topic_query TEXT,
  last_etag TEXT,
  last_modified_header TEXT,
  last_content_hash TEXT,
  last_normalized_hash TEXT,
  last_snapshot_id TEXT,
  last_extracted_text TEXT,
  last_checked_at TEXT,
  last_changed_at TEXT,
  next_check_at TEXT NOT NULL,
  recommended_layer TEXT,
  feed_url TEXT,
  js_required INTEGER NOT NULL DEFAULT 0,
  consecutive_304s INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  adaptive_interval_seconds INTEGER NOT NULL DEFAULT 3600,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fact_watches (
  watch_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  target_id TEXT NOT NULL REFERENCES fact_watch_targets(target_id) ON DELETE CASCADE,
  watch_type TEXT NOT NULL DEFAULT 'url',
  label TEXT NOT NULL DEFAULT '',
  selector_spec_json TEXT,
  cadence TEXT NOT NULL DEFAULT 'adaptive',
  check_interval_hint INTEGER NOT NULL DEFAULT 3600,
  delivery_channels_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  last_error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fact_deltas (
  delta_id TEXT PRIMARY KEY,
  target_id TEXT NOT NULL REFERENCES fact_watch_targets(target_id) ON DELETE CASCADE,
  watch_id TEXT NOT NULL REFERENCES fact_watches(watch_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  fact_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  previous_value_json TEXT,
  current_value_json TEXT,
  changes_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.8,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT NOT NULL,
  curr_hash TEXT NOT NULL,
  check_method TEXT NOT NULL,
  cost_units_saved REAL NOT NULL DEFAULT 0,
  certificate_hmac TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  delivered_at TEXT,
  acknowledged_at TEXT
);

CREATE TABLE IF NOT EXISTS fact_watch_check_logs (
  log_id TEXT PRIMARY KEY,
  target_id TEXT NOT NULL REFERENCES fact_watch_targets(target_id) ON DELETE CASCADE,
  tenant_id TEXT,
  check_method TEXT NOT NULL,
  http_status INTEGER,
  changed INTEGER NOT NULL DEFAULT 0,
  cost_units REAL NOT NULL DEFAULT 0,
  cost_units_saved REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  checked_date TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fact_watch_targets_due ON fact_watch_targets(next_check_at);
CREATE INDEX IF NOT EXISTS idx_fact_watches_tenant ON fact_watches(tenant_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_fact_watches_target ON fact_watches(target_id, status);
CREATE INDEX IF NOT EXISTS idx_fact_deltas_watch ON fact_deltas(watch_id, detected_at);
CREATE INDEX IF NOT EXISTS idx_fact_deltas_tenant ON fact_deltas(tenant_id, detected_at);
CREATE INDEX IF NOT EXISTS idx_fact_check_logs_tenant_date ON fact_watch_check_logs(tenant_id, checked_date);
`;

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

export class WatchStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;
  private readonly initializedSqlite = new WeakSet<DatabaseSync>();

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  private ensureSqliteSchema(db: DatabaseSync): void {
    if (this.initializedSqlite.has(db)) return;
    db.exec(SQLITE_FACT_STREAM_DDL);
    this.initializedSqlite.add(db);
  }

  private resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      this.ensureSqliteSchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const db = getDatabase() as unknown as {
      rawDb?: DatabaseSync;
      db?: DatabaseSync;
      getSqliteConnection?: () => DatabaseSync;
    };
    const sqlite =
      db.rawDb ?? db.db ?? (typeof db.getSqliteConnection === 'function' ? db.getSqliteConnection() : undefined);
    if (!sqlite) {
      throw new FactStreamError('Database handle unavailable for Fact-Delta Stream.', 503, 'DB_UNAVAILABLE');
    }
    this.ensureSqliteSchema(sqlite);
    return {driver: 'sqlite', db: sqlite};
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

  private mapTarget(row: any): FactWatchTargetRecord {
    return {
      targetId: String(row.target_id),
      canonicalUrl: String(row.canonical_url),
      hostname: String(row.hostname),
      pathPattern: String(row.path_pattern ?? '/'),
      topicQuery: row.topic_query ? String(row.topic_query) : null,
      lastEtag: row.last_etag ? String(row.last_etag) : null,
      lastModifiedHeader: row.last_modified_header ? String(row.last_modified_header) : null,
      lastContentHash: row.last_content_hash ? String(row.last_content_hash) : null,
      lastNormalizedHash: row.last_normalized_hash ? String(row.last_normalized_hash) : null,
      lastSnapshotId: row.last_snapshot_id ? String(row.last_snapshot_id) : null,
      lastExtractedText: row.last_extracted_text ? String(row.last_extracted_text) : null,
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      lastChangedAt: row.last_changed_at ? String(row.last_changed_at) : null,
      nextCheckAt: String(row.next_check_at),
      recommendedLayer: row.recommended_layer ? (String(row.recommended_layer) as RetrievalLayer) : null,
      feedUrl: row.feed_url ? String(row.feed_url) : null,
      jsRequired: Boolean(Number(row.js_required ?? 0)),
      consecutive304s: Number(row.consecutive_304s ?? 0),
      consecutiveFailures: Number(row.consecutive_failures ?? 0),
      adaptiveIntervalSeconds: Number(row.adaptive_interval_seconds ?? 3600),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapWatch(row: any, target?: FactWatchTargetRecord): FactWatchRecord {
    return {
      watchId: String(row.watch_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      targetId: String(row.target_id),
      watchType: (row.watch_type === 'topic' ? 'topic' : 'url') as WatchType,
      label: String(row.label ?? ''),
      selectorSpec: safeJsonParse<Record<string, unknown> | null>(row.selector_spec_json, null),
      cadence: String(row.cadence ?? 'adaptive') as WatchCadence,
      checkIntervalHint: Number(row.check_interval_hint ?? 3600),
      deliveryChannels: safeJsonParse<WatchDeliveryChannelConfig>(row.delivery_channels_json, {}),
      status: String(row.status ?? 'active') as WatchStatus,
      lastError: row.last_error ? String(row.last_error) : null,
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      ...(target ? {target} : {}),
      ...(row.delta_count !== undefined && row.delta_count !== null
        ? {deltaCount: Number(row.delta_count)}
        : {}),
    };
  }

  private mapDelta(row: any): FactDeltaRecord {
    return {
      deltaId: String(row.delta_id),
      targetId: String(row.target_id),
      watchId: String(row.watch_id),
      tenantId: String(row.tenant_id),
      factType: String(row.fact_type) as FactChangeType,
      summary: String(row.summary),
      previousValue: safeJsonParse<unknown>(row.previous_value_json, null),
      currentValue: safeJsonParse<unknown>(row.current_value_json, null),
      changes: safeJsonParse<FactDeltaChange[]>(row.changes_json, []),
      confidence: Number(row.confidence ?? 0.8),
      evidence: safeJsonParse<FactDeltaEvidence>(row.evidence_json, {
        url: '',
        targetId: String(row.target_id),
        prevSnapshotId: null,
        currSnapshotId: null,
        previousExcerpt: null,
        currentExcerpt: null,
        detectionLayer: 'lite_http',
        checkMethod: String(row.check_method) as CheckMethod,
        latencyMs: 0,
      }),
      prevHash: String(row.prev_hash),
      currHash: String(row.curr_hash),
      checkMethod: String(row.check_method) as CheckMethod,
      costUnitsSaved: Number(row.cost_units_saved ?? 0),
      certificateHmac: String(row.certificate_hmac),
      detectedAt: String(row.detected_at),
      deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
      acknowledgedAt: row.acknowledged_at ? String(row.acknowledged_at) : null,
    };
  }

  async findOrCreateTarget(input: {
    canonicalUrl: string;
    hostname: string;
    pathPattern: string;
    topicQuery?: string | null;
    checkIntervalSeconds?: number;
    jsRequired?: boolean;
    feedUrl?: string | null;
  }): Promise<{target: FactWatchTargetRecord; created: boolean}> {
    const existing = await this.getTargetByCanonicalUrl(input.canonicalUrl);
    if (existing) {
      if (input.jsRequired && !existing.jsRequired) {
        const now = new Date().toISOString();
        await this.execute(
          `UPDATE fact_watch_targets SET js_required = 1, updated_at = ? WHERE target_id = ?`,
          [now, existing.targetId]
        );
        return {target: {...existing, jsRequired: true, updatedAt: now}, created: false};
      }
      return {target: existing, created: false};
    }

    const targetId = `wt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const interval = Math.max(60, Math.min(30 * 86400, input.checkIntervalSeconds ?? 3600));
    const nextCheckAt = new Date(Date.now() + interval * 1000).toISOString();
    await this.execute(
      `INSERT INTO fact_watch_targets (
        target_id, canonical_url, hostname, path_pattern, topic_query,
        next_check_at, feed_url, js_required, adaptive_interval_seconds, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        targetId,
        input.canonicalUrl,
        input.hostname,
        input.pathPattern || '/',
        input.topicQuery ?? null,
        nextCheckAt,
        input.feedUrl ?? null,
        input.jsRequired ? 1 : 0,
        interval,
        now,
        now,
      ]
    );
    return {target: (await this.getTargetById(targetId))!, created: true};
  }

  async getTargetById(targetId: string): Promise<FactWatchTargetRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM fact_watch_targets WHERE target_id = ? LIMIT 1`,
      [targetId]
    );
    return row ? this.mapTarget(row) : null;
  }

  async getTargetByCanonicalUrl(canonicalUrl: string): Promise<FactWatchTargetRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM fact_watch_targets WHERE canonical_url = ? LIMIT 1`,
      [canonicalUrl]
    );
    return row ? this.mapTarget(row) : null;
  }

  async updateTargetState(
    targetId: string,
    patch: {
      lastEtag?: string | null;
      lastModifiedHeader?: string | null;
      lastContentHash?: string | null;
      lastNormalizedHash?: string | null;
      lastSnapshotId?: string | null;
      lastExtractedText?: string | null;
      lastCheckedAt?: string | null;
      lastChangedAt?: string | null;
      nextCheckAt?: string;
      recommendedLayer?: RetrievalLayer | null;
      feedUrl?: string | null;
      jsRequired?: boolean;
      consecutive304s?: number;
      consecutiveFailures?: number;
      adaptiveIntervalSeconds?: number;
    }
  ): Promise<FactWatchTargetRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.lastEtag !== undefined) {
      sets.push('last_etag = ?');
      params.push(patch.lastEtag);
    }
    if (patch.lastModifiedHeader !== undefined) {
      sets.push('last_modified_header = ?');
      params.push(patch.lastModifiedHeader);
    }
    if (patch.lastContentHash !== undefined) {
      sets.push('last_content_hash = ?');
      params.push(patch.lastContentHash);
    }
    if (patch.lastNormalizedHash !== undefined) {
      sets.push('last_normalized_hash = ?');
      params.push(patch.lastNormalizedHash);
    }
    if (patch.lastSnapshotId !== undefined) {
      sets.push('last_snapshot_id = ?');
      params.push(patch.lastSnapshotId);
    }
    if (patch.lastExtractedText !== undefined) {
      sets.push('last_extracted_text = ?');
      params.push(patch.lastExtractedText);
    }
    if (patch.lastCheckedAt !== undefined) {
      sets.push('last_checked_at = ?');
      params.push(patch.lastCheckedAt);
    }
    if (patch.lastChangedAt !== undefined) {
      sets.push('last_changed_at = ?');
      params.push(patch.lastChangedAt);
    }
    if (patch.nextCheckAt !== undefined) {
      sets.push('next_check_at = ?');
      params.push(patch.nextCheckAt);
    }
    if (patch.recommendedLayer !== undefined) {
      sets.push('recommended_layer = ?');
      params.push(patch.recommendedLayer);
    }
    if (patch.feedUrl !== undefined) {
      sets.push('feed_url = ?');
      params.push(patch.feedUrl);
    }
    if (patch.jsRequired !== undefined) {
      sets.push('js_required = ?');
      params.push(patch.jsRequired ? 1 : 0);
    }
    if (patch.consecutive304s !== undefined) {
      sets.push('consecutive_304s = ?');
      params.push(patch.consecutive304s);
    }
    if (patch.consecutiveFailures !== undefined) {
      sets.push('consecutive_failures = ?');
      params.push(patch.consecutiveFailures);
    }
    if (patch.adaptiveIntervalSeconds !== undefined) {
      sets.push('adaptive_interval_seconds = ?');
      params.push(patch.adaptiveIntervalSeconds);
    }
    if (sets.length === 0) return this.getTargetById(targetId);

    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), targetId);

    await this.execute(
      `UPDATE fact_watch_targets SET ${sets.join(', ')} WHERE target_id = ?`,
      params
    );
    return this.getTargetById(targetId);
  }

  async listDueTargets(nowIso: string, limit = 15): Promise<FactWatchTargetRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = await this.queryAll(
      `SELECT t.*
       FROM fact_watch_targets t
       WHERE t.next_check_at <= ?
         AND EXISTS (
           SELECT 1 FROM fact_watches w
           WHERE w.target_id = t.target_id AND w.status = 'active'
         )
       ORDER BY t.next_check_at ASC
       LIMIT ?`,
      [nowIso, safeLimit]
    );
    return rows.map((r) => this.mapTarget(r));
  }

  async createWatch(input: {
    tenantId: string;
    projectId?: string | null;
    targetId: string;
    watchType?: WatchType;
    label?: string;
    selectorSpec?: Record<string, unknown> | null;
    cadence?: WatchCadence;
    checkIntervalHint?: number;
    deliveryChannels?: WatchDeliveryChannelConfig;
    createdByUserId?: string | null;
  }): Promise<FactWatchRecord> {
    const watchId = `fw_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO fact_watches (
        watch_id, tenant_id, project_id, target_id, watch_type, label,
        selector_spec_json, cadence, check_interval_hint, delivery_channels_json,
        status, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      [
        watchId,
        input.tenantId,
        input.projectId ?? null,
        input.targetId,
        input.watchType ?? 'url',
        (input.label || '').trim(),
        input.selectorSpec ? JSON.stringify(input.selectorSpec) : null,
        input.cadence ?? 'adaptive',
        Math.max(60, Math.min(30 * 86400, input.checkIntervalHint ?? 3600)),
        JSON.stringify(input.deliveryChannels ?? {}),
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getWatchById(input.tenantId, watchId))!;
  }

  async getWatchById(tenantId: string, watchId: string): Promise<FactWatchRecord | null> {
    const row = await this.queryOne(
      `SELECT w.*,
              (SELECT COUNT(*) FROM fact_deltas d WHERE d.watch_id = w.watch_id) AS delta_count
       FROM fact_watches w
       WHERE w.tenant_id = ? AND w.watch_id = ?
       LIMIT 1`,
      [tenantId, watchId]
    );
    if (!row) return null;
    const target = await this.getTargetById(String(row.target_id));
    return this.mapWatch(row, target ?? undefined);
  }

  async listWatches(
    tenantId: string,
    projectId?: string | null,
    options?: {status?: WatchStatus; limit?: number}
  ): Promise<FactWatchRecord[]> {
    const clauses = ['w.tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (projectId) {
      clauses.push('(w.project_id = ? OR w.project_id IS NULL)');
      params.push(projectId);
    }
    if (options?.status) {
      clauses.push('w.status = ?');
      params.push(options.status);
    }
    const limit = Math.max(1, Math.min(200, options?.limit ?? 100));
    params.push(limit);

    const rows = await this.queryAll(
      `SELECT w.*,
              (SELECT COUNT(*) FROM fact_deltas d WHERE d.watch_id = w.watch_id) AS delta_count
       FROM fact_watches w
       WHERE ${clauses.join(' AND ')}
       ORDER BY w.updated_at DESC
       LIMIT ?`,
      params
    );

    const targetIds = Array.from(new Set(rows.map((r) => String(r.target_id))));
    const targetsById = new Map<string, FactWatchTargetRecord>();
    for (const tid of targetIds) {
      const t = await this.getTargetById(tid);
      if (t) targetsById.set(tid, t);
    }
    return rows.map((r) => this.mapWatch(r, targetsById.get(String(r.target_id))));
  }

  async listActiveWatchesForTarget(targetId: string): Promise<FactWatchRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM fact_watches WHERE target_id = ? AND status = 'active' ORDER BY created_at ASC`,
      [targetId]
    );
    return rows.map((r) => this.mapWatch(r));
  }

  async countWatches(tenantId: string): Promise<number> {
    const row = await this.queryOne(
      `SELECT COUNT(*) AS cnt FROM fact_watches WHERE tenant_id = ? AND status != 'paused'`,
      [tenantId]
    );
    return Number(row?.cnt ?? 0);
  }

  async updateWatch(
    tenantId: string,
    watchId: string,
    patch: {
      label?: string;
      selectorSpec?: Record<string, unknown> | null;
      cadence?: WatchCadence;
      checkIntervalHint?: number;
      deliveryChannels?: WatchDeliveryChannelConfig;
      status?: WatchStatus;
      lastError?: string | null;
    }
  ): Promise<FactWatchRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.label !== undefined) {
      sets.push('label = ?');
      params.push(patch.label.trim());
    }
    if (patch.selectorSpec !== undefined) {
      sets.push('selector_spec_json = ?');
      params.push(patch.selectorSpec ? JSON.stringify(patch.selectorSpec) : null);
    }
    if (patch.cadence !== undefined) {
      sets.push('cadence = ?');
      params.push(patch.cadence);
    }
    if (patch.checkIntervalHint !== undefined) {
      sets.push('check_interval_hint = ?');
      params.push(Math.max(60, Math.min(30 * 86400, patch.checkIntervalHint)));
    }
    if (patch.deliveryChannels !== undefined) {
      sets.push('delivery_channels_json = ?');
      params.push(JSON.stringify(patch.deliveryChannels));
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.lastError !== undefined) {
      sets.push('last_error = ?');
      params.push(patch.lastError);
    }
    if (sets.length === 0) return this.getWatchById(tenantId, watchId);

    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), tenantId, watchId);

    await this.execute(
      `UPDATE fact_watches SET ${sets.join(', ')} WHERE tenant_id = ? AND watch_id = ?`,
      params
    );
    return this.getWatchById(tenantId, watchId);
  }

  async deleteWatch(tenantId: string, watchId: string): Promise<boolean> {
    const existing = await this.getWatchById(tenantId, watchId);
    if (!existing) return false;
    const res = await this.execute(
      `DELETE FROM fact_watches WHERE tenant_id = ? AND watch_id = ?`,
      [tenantId, watchId]
    );
    if (res.changes > 0) {
      // Garbage-collect orphan shared target if no remaining watches subscribe to it
      const rem = await this.queryOne(
        `SELECT COUNT(*) AS cnt FROM fact_watches WHERE target_id = ?`,
        [existing.targetId]
      );
      if (Number(rem?.cnt ?? 0) === 0) {
        await this.execute(`DELETE FROM fact_watch_targets WHERE target_id = ?`, [existing.targetId]);
      }
      return true;
    }
    return false;
  }

  async recordDelta(input: {
    targetId: string;
    watchId: string;
    tenantId: string;
    factType: FactChangeType;
    summary: string;
    previousValue: unknown;
    currentValue: unknown;
    changes: FactDeltaChange[];
    confidence: number;
    evidence: FactDeltaEvidence;
    prevHash: string;
    currHash: string;
    checkMethod: CheckMethod;
    costUnitsSaved: number;
    certificateHmac: string;
    detectedAt: string;
    deliveredAt?: string | null;
  }): Promise<FactDeltaRecord> {
    const deltaId = `fd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await this.execute(
      `INSERT INTO fact_deltas (
        delta_id, target_id, watch_id, tenant_id, fact_type, summary,
        previous_value_json, current_value_json, changes_json, confidence,
        evidence_json, prev_hash, curr_hash, check_method, cost_units_saved,
        certificate_hmac, detected_at, delivered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        deltaId,
        input.targetId,
        input.watchId,
        input.tenantId,
        input.factType,
        input.summary,
        JSON.stringify(input.previousValue ?? null),
        JSON.stringify(input.currentValue ?? null),
        JSON.stringify(input.changes),
        input.confidence,
        JSON.stringify(input.evidence),
        input.prevHash,
        input.currHash,
        input.checkMethod,
        input.costUnitsSaved,
        input.certificateHmac,
        input.detectedAt,
        input.deliveredAt ?? null,
      ]
    );
    return (await this.getDeltaById(input.tenantId, deltaId))!;
  }

  async getDeltaById(tenantId: string, deltaId: string): Promise<FactDeltaRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM fact_deltas WHERE tenant_id = ? AND delta_id = ? LIMIT 1`,
      [tenantId, deltaId]
    );
    return row ? this.mapDelta(row) : null;
  }

  async listDeltasForWatch(
    tenantId: string,
    watchId: string,
    options?: {since?: string; limit?: number}
  ): Promise<FactDeltaRecord[]> {
    const clauses = ['tenant_id = ?', 'watch_id = ?'];
    const params: unknown[] = [tenantId, watchId];
    if (options?.since) {
      clauses.push('detected_at > ?');
      params.push(options.since);
    }
    const limit = Math.max(1, Math.min(200, options?.limit ?? 50));
    params.push(limit);

    const rows = await this.queryAll(
      `SELECT * FROM fact_deltas WHERE ${clauses.join(' AND ')} ORDER BY detected_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => this.mapDelta(r));
  }

  async listDeltasForTenant(
    tenantId: string,
    options?: {since?: string; limit?: number}
  ): Promise<FactDeltaRecord[]> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (options?.since) {
      clauses.push('detected_at > ?');
      params.push(options.since);
    }
    const limit = Math.max(1, Math.min(200, options?.limit ?? 50));
    params.push(limit);

    const rows = await this.queryAll(
      `SELECT * FROM fact_deltas WHERE ${clauses.join(' AND ')} ORDER BY detected_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => this.mapDelta(r));
  }

  async recordCheckLog(input: {
    targetId: string;
    tenantId?: string | null;
    checkMethod: CheckMethod;
    httpStatus: number | null;
    changed: boolean;
    costUnits: number;
    costUnitsSaved: number;
    latencyMs: number;
    errorMessage?: string | null;
    checkedAt?: string;
  }): Promise<WatchCheckLogRecord> {
    const logId = `wcl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const checkedAt = input.checkedAt ?? new Date().toISOString();
    const checkedDate = checkedAt.slice(0, 10);
    await this.execute(
      `INSERT INTO fact_watch_check_logs (
        log_id, target_id, tenant_id, check_method, http_status,
        changed, cost_units, cost_units_saved, latency_ms, error_message,
        checked_date, checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        logId,
        input.targetId,
        input.tenantId ?? null,
        input.checkMethod,
        input.httpStatus,
        input.changed ? 1 : 0,
        input.costUnits,
        input.costUnitsSaved,
        Math.round(input.latencyMs),
        input.errorMessage ?? null,
        checkedDate,
        checkedAt,
      ]
    );
    return {
      logId,
      targetId: input.targetId,
      tenantId: input.tenantId ?? null,
      checkMethod: input.checkMethod,
      httpStatus: input.httpStatus,
      changed: input.changed,
      costUnits: input.costUnits,
      costUnitsSaved: input.costUnitsSaved,
      latencyMs: Math.round(input.latencyMs),
      errorMessage: input.errorMessage ?? null,
      checkedDate,
      checkedAt,
    };
  }

  async countDailyChecks(
    tenantId: string,
    checkedDate = new Date().toISOString().slice(0, 10)
  ): Promise<{totalChecks: number; liveChecks: number}> {
    const row = await this.queryOne(
      `SELECT COUNT(*) AS total_checks,
              COALESCE(SUM(CASE WHEN check_method = 'live_browser' THEN 1 ELSE 0 END), 0) AS live_checks
       FROM fact_watch_check_logs
       WHERE tenant_id = ? AND checked_date = ?`,
      [tenantId, checkedDate]
    );
    return {
      totalChecks: Number(row?.total_checks ?? 0),
      liveChecks: Number(row?.live_checks ?? 0),
    };
  }

  async getTenantCheckSummary(tenantId: string): Promise<{
    totalChecks: number;
    totalDeltas: number;
    costUnitsSaved: number;
    checksByMethod: Record<string, number>;
  }> {
    const logsRow = await this.queryOne(
      `SELECT COUNT(*) AS total_checks,
              COALESCE(SUM(cost_units_saved), 0) AS cost_units_saved
       FROM fact_watch_check_logs
       WHERE tenant_id = ?`,
      [tenantId]
    );
    const deltasRow = await this.queryOne(
      `SELECT COUNT(*) AS total_deltas FROM fact_deltas WHERE tenant_id = ?`,
      [tenantId]
    );
    const methodRows = await this.queryAll(
      `SELECT check_method, COUNT(*) AS cnt FROM fact_watch_check_logs WHERE tenant_id = ? GROUP BY check_method`,
      [tenantId]
    );
    const checksByMethod: Record<string, number> = {};
    for (const r of methodRows) {
      checksByMethod[String(r.check_method)] = Number(r.cnt ?? 0);
    }
    return {
      totalChecks: Number(logsRow?.total_checks ?? 0),
      totalDeltas: Number(deltasRow?.total_deltas ?? 0),
      costUnitsSaved: Math.round(Number(logsRow?.cost_units_saved ?? 0) * 100) / 100,
      checksByMethod,
    };
  }
}
