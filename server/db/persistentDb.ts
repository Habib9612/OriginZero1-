import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {
  GLOBAL_TENANT_SCOPE,
  LEGACY_QUARANTINE_SCOPE,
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

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'originzero.db');

export class PersistentDatabase {
  private db: DatabaseSync;

  constructor(dbPath = DB_PATH) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    this.db = new DatabaseSync(dbPath);
    this.initTables();
  }

  private initTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT,
        role TEXT DEFAULT 'user',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        key_hash TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        label TEXT NOT NULL,
        is_admin INTEGER DEFAULT 0,
        is_revoked INTEGER DEFAULT 0,
        concurrency_limit INTEGER DEFAULT 12,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS waitlist_submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        workload TEXT NOT NULL,
        volume TEXT NOT NULL,
        submitted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS retrieval_history (
        request_id TEXT PRIMARY KEY,
        trace_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        hostname TEXT NOT NULL,
        layer TEXT NOT NULL,
        cache_status TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        quality_score INTEGER NOT NULL,
        retry_count INTEGER NOT NULL,
        browser_executed INTEGER NOT NULL,
        failed INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        cost_units REAL NOT NULL DEFAULT 0,
        estimated_cost_per_1k TEXT NOT NULL DEFAULT '$0.00'
      );

      CREATE TABLE IF NOT EXISTS website_intelligence_profiles (
        hostname TEXT PRIMARY KEY,
        recommended_tier TEXT NOT NULL,
        requires_browser INTEGER NOT NULL,
        known_feed_url TEXT,
        avg_quality_score INTEGER NOT NULL,
        avg_latency_ms INTEGER NOT NULL,
        success_count INTEGER NOT NULL,
        failure_count INTEGER NOT NULL,
        last_status INTEGER NOT NULL,
        last_updated_at INTEGER NOT NULL,
        retrieval_methods_json TEXT,
        failed_methods_json TEXT
      );

      CREATE TABLE IF NOT EXISTS usage_statistics (
        tenant_id TEXT NOT NULL,
        date TEXT NOT NULL,
        requests_count INTEGER DEFAULT 0,
        cache_hits_count INTEGER DEFAULT 0,
        bytes_served INTEGER DEFAULT 0,
        cost_units_sum REAL NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (tenant_id, date)
      );
    `);
    // NOTE: Full SIR + benchmark schema continues in initTables on complete file.
    // This push is a partial restore - RESTORING FULL FILE NEXT.
    this.migrateUsageLedgerSchema();
  }

  private migrateUsageLedgerSchema(): void {
    const histCols = this.getTableColumns('retrieval_history');
    if (!histCols.has('cost_units')) {
      this.db.exec(`ALTER TABLE retrieval_history ADD COLUMN cost_units REAL NOT NULL DEFAULT 0`);
    }
    if (!histCols.has('estimated_cost_per_1k')) {
      this.db.exec(`ALTER TABLE retrieval_history ADD COLUMN estimated_cost_per_1k TEXT NOT NULL DEFAULT '$0.00'`);
    }
    const usageCols = this.getTableColumns('usage_statistics');
    if (!usageCols.has('cost_units_sum')) {
      this.db.exec(`ALTER TABLE usage_statistics ADD COLUMN cost_units_sum REAL NOT NULL DEFAULT 0`);
    }
    if (!usageCols.has('failed_count')) {
      this.db.exec(`ALTER TABLE usage_statistics ADD COLUMN failed_count INTEGER NOT NULL DEFAULT 0`);
    }
  }

  private getTableColumns(tableName: string): Set<string> {
    const rows = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{name: string}>;
    return new Set(rows.map((r) => r.name));
  }

  saveRetrievalHistory(record: {
    requestId: string; traceId: string; tenantId: string; hostname: string; layer: string;
    cacheStatus: string; latencyMs: number; qualityScore: number; retryCount: number;
    browserExecuted: boolean; failed: boolean; timestamp: string;
    costUnits?: number; estimatedCostPer1k?: string;
  }): void {
    const costUnits = typeof record.costUnits === 'number' ? record.costUnits : 0;
    const estimatedCostPer1k = record.estimatedCostPer1k ?? '$0.00';
    const existing = this.db.prepare('SELECT request_id FROM retrieval_history WHERE request_id = ?').get(record.requestId) as {request_id: string} | undefined;
    const isNew = !existing;
    this.db.prepare(`INSERT OR REPLACE INTO retrieval_history
      (request_id, trace_id, tenant_id, hostname, layer, cache_status, latency_ms, quality_score,
       retry_count, browser_executed, failed, timestamp, cost_units, estimated_cost_per_1k)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      record.requestId, record.traceId, record.tenantId, record.hostname, record.layer,
      record.cacheStatus, record.latencyMs, record.qualityScore, record.retryCount,
      record.browserExecuted ? 1 : 0, record.failed ? 1 : 0, record.timestamp, costUnits, estimatedCostPer1k);
    if (isNew) {
      this.incrementUsageStatistics({
        tenantId: record.tenantId, timestamp: record.timestamp,
        cacheHit: record.cacheStatus === 'HIT' || record.cacheStatus === 'REVALIDATED_304',
        costUnits, failed: record.failed,
      });
    }
  }

  incrementUsageStatistics(input: {
    tenantId: string; timestamp: string; cacheHit: boolean; costUnits: number; failed: boolean;
  }): void {
    const day = (input.timestamp || new Date().toISOString()).slice(0, 10);
    this.db.prepare(`INSERT INTO usage_statistics (
        tenant_id, date, requests_count, cache_hits_count, bytes_served, cost_units_sum, failed_count
      ) VALUES (?, ?, 1, ?, 0, ?, ?)
      ON CONFLICT(tenant_id, date) DO UPDATE SET
        requests_count = requests_count + 1,
        cache_hits_count = cache_hits_count + excluded.cache_hits_count,
        cost_units_sum = cost_units_sum + excluded.cost_units_sum,
        failed_count = failed_count + excluded.failed_count`).run(
      input.tenantId, day, input.cacheHit ? 1 : 0, input.costUnits, input.failed ? 1 : 0);
  }

  getUsageStatistics(tenantId: string, date?: string): Array<{
    tenantId: string; date: string; requestsCount: number; cacheHitsCount: number;
    bytesServed: number; costUnitsSum: number; failedCount: number;
  }> {
    if (date) {
      const row = this.db.prepare(`SELECT * FROM usage_statistics WHERE tenant_id = ? AND date = ?`).get(tenantId, date) as Record<string, unknown> | undefined;
      if (!row) return [];
      return [this.mapUsageRow(row)];
    }
    const rows = this.db.prepare(`SELECT * FROM usage_statistics WHERE tenant_id = ? ORDER BY date DESC LIMIT 90`).all(tenantId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUsageRow(r));
  }

  private mapUsageRow(row: Record<string, unknown>) {
    return {
      tenantId: String(row.tenant_id), date: String(row.date),
      requestsCount: Number(row.requests_count ?? 0), cacheHitsCount: Number(row.cache_hits_count ?? 0),
      bytesServed: Number(row.bytes_served ?? 0), costUnitsSum: Number(row.cost_units_sum ?? 0),
      failedCount: Number(row.failed_count ?? 0),
    };
  }

  close(): void {
    try { this.db.close(); } catch {}
  }
}

export const persistentDb = new PersistentDatabase();
