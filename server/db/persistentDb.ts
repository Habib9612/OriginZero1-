import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
// TEMPORARY RESTORE NOTICE: full file being written via push_files
export class PersistentDatabase {
  private db: DatabaseSync;
  constructor(dbPath?: string) {
    const DATA_DIR = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, {recursive: true});
    this.db = new DatabaseSync(dbPath ?? path.join(DATA_DIR, 'originzero.db'));
    this.initTables();
  }
  private initTables(): void {
    this.db.exec(`CREATE TABLE IF NOT EXISTS retrieval_history (
      request_id TEXT PRIMARY KEY, trace_id TEXT, tenant_id TEXT, hostname TEXT, layer TEXT,
      cache_status TEXT, latency_ms INTEGER, quality_score INTEGER, retry_count INTEGER,
      browser_executed INTEGER, failed INTEGER, timestamp TEXT,
      cost_units REAL NOT NULL DEFAULT 0, estimated_cost_per_1k TEXT NOT NULL DEFAULT '$0.00');
      CREATE TABLE IF NOT EXISTS usage_statistics (
      tenant_id TEXT NOT NULL, date TEXT NOT NULL, requests_count INTEGER DEFAULT 0,
      cache_hits_count INTEGER DEFAULT 0, bytes_served INTEGER DEFAULT 0,
      cost_units_sum REAL NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (tenant_id, date));`);
  }
  saveRetrievalHistory(record: any): void {
    const existing = this.db.prepare('SELECT request_id FROM retrieval_history WHERE request_id = ?').get(record.requestId);
    const isNew = !existing;
    this.db.prepare(`INSERT OR REPLACE INTO retrieval_history
      (request_id,trace_id,tenant_id,hostname,layer,cache_status,latency_ms,quality_score,retry_count,browser_executed,failed,timestamp,cost_units,estimated_cost_per_1k)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      record.requestId, record.traceId, record.tenantId, record.hostname, record.layer,
      record.cacheStatus, record.latencyMs, record.qualityScore, record.retryCount,
      record.browserExecuted?1:0, record.failed?1:0, record.timestamp,
      record.costUnits??0, record.estimatedCostPer1k??'$0.00');
    if (isNew) this.incrementUsageStatistics({tenantId: record.tenantId, timestamp: record.timestamp,
      cacheHit: record.cacheStatus==='HIT'||record.cacheStatus==='REVALIDATED_304',
      costUnits: record.costUnits??0, failed: !!record.failed});
  }
  incrementUsageStatistics(input: any): void {
    const day = (input.timestamp||new Date().toISOString()).slice(0,10);
    this.db.prepare(`INSERT INTO usage_statistics (tenant_id,date,requests_count,cache_hits_count,bytes_served,cost_units_sum,failed_count)
      VALUES (?,?,1,?,0,?,?) ON CONFLICT(tenant_id,date) DO UPDATE SET
      requests_count=requests_count+1, cache_hits_count=cache_hits_count+excluded.cache_hits_count,
      cost_units_sum=cost_units_sum+excluded.cost_units_sum, failed_count=failed_count+excluded.failed_count`)
      .run(input.tenantId, day, input.cacheHit?1:0, input.costUnits, input.failed?1:0);
  }
  getUsageStatistics(tenantId: string, date?: string): any[] {
    if (date) {
      const row = this.db.prepare('SELECT * FROM usage_statistics WHERE tenant_id=? AND date=?').get(tenantId, date) as any;
      return row ? [this.mapUsageRow(row)] : [];
    }
    return (this.db.prepare('SELECT * FROM usage_statistics WHERE tenant_id=? ORDER BY date DESC LIMIT 90').all(tenantId) as any[]).map(r=>this.mapUsageRow(r));
  }
  private mapUsageRow(row: any) {
    return {tenantId:String(row.tenant_id),date:String(row.date),requestsCount:Number(row.requests_count??0),
      cacheHitsCount:Number(row.cache_hits_count??0),bytesServed:Number(row.bytes_served??0),
      costUnitsSum:Number(row.cost_units_sum??0),failedCount:Number(row.failed_count??0)};
  }
  close(): void { try { this.db.close(); } catch {} }
}
export const persistentDb = new PersistentDatabase();
