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

      CREATE TABLE IF NOT EXISTS sir_domain_profiles (
        domain_key TEXT PRIMARY KEY,
        tenant_scope TEXT NOT NULL,
        hostname TEXT NOT NULL,
        total_requests INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        timeout_count INTEGER NOT NULL DEFAULT 0,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        avg_latency_ms INTEGER NOT NULL DEFAULT 0,
        p95_latency_ms INTEGER NOT NULL DEFAULT 0,
        avg_quality_score INTEGER NOT NULL DEFAULT 0,
        confidence REAL NOT NULL DEFAULT 0,
        recommended_layer TEXT,
        last_status INTEGER,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sir_capabilities (
        capability_id TEXT PRIMARY KEY,
        tenant_scope TEXT NOT NULL DEFAULT '__global__',
        hostname TEXT NOT NULL,
        path_pattern TEXT NOT NULL DEFAULT '*',
        capability_type TEXT NOT NULL,
        target_url TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        content_type TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        failure_reason TEXT,
        first_discovered_at TEXT NOT NULL,
        last_verified_at TEXT,
        last_checked_at TEXT NOT NULL,
        UNIQUE(tenant_scope, hostname, path_pattern, capability_type, target_url)
      );

      CREATE TABLE IF NOT EXISTS sir_discovery_evidence (
        evidence_id TEXT PRIMARY KEY,
        tenant_scope TEXT NOT NULL DEFAULT '__global__',
        capability_id TEXT NOT NULL,
        hostname TEXT NOT NULL,
        discovery_method TEXT NOT NULL,
        source_url TEXT NOT NULL,
        matched_signal TEXT NOT NULL,
        http_status INTEGER,
        observed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sir_path_profiles (
        profile_key TEXT PRIMARY KEY,
        tenant_scope TEXT NOT NULL,
        hostname TEXT NOT NULL,
        path_pattern TEXT NOT NULL,
        sample_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        timeout_count INTEGER NOT NULL DEFAULT 0,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        avg_latency_ms INTEGER NOT NULL DEFAULT 0,
        p95_latency_ms INTEGER NOT NULL DEFAULT 0,
        avg_quality_score INTEGER NOT NULL DEFAULT 0,
        browser_escalation_count INTEGER NOT NULL DEFAULT 0,
        method_stats_json TEXT NOT NULL DEFAULT '{}',
        latency_samples_json TEXT NOT NULL DEFAULT '[]',
        confidence REAL NOT NULL DEFAULT 0,
        last_status INTEGER,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sir_freshness_observations (
        freshness_key TEXT PRIMARY KEY,
        tenant_scope TEXT NOT NULL,
        hostname TEXT NOT NULL,
        path_pattern TEXT NOT NULL,
        etag_seen_count INTEGER NOT NULL DEFAULT 0,
        last_modified_seen_count INTEGER NOT NULL DEFAULT 0,
        revalidation_304_count INTEGER NOT NULL DEFAULT 0,
        no_store_count INTEGER NOT NULL DEFAULT 0,
        last_etag TEXT,
        last_modified_header TEXT,
        last_cache_control TEXT,
        observed_max_age_sec INTEGER,
        last_content_hash TEXT,
        content_change_count INTEGER NOT NULL DEFAULT 0,
        unchanged_check_count INTEGER NOT NULL DEFAULT 0,
        last_changed_at TEXT,
        last_checked_at TEXT NOT NULL,
        change_intervals_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE IF NOT EXISTS sir_discovery_schedule (
        hostname TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        probe_interval_sec INTEGER NOT NULL DEFAULT 86400,
        crawl_delay_sec INTEGER,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        last_probe_at TEXT,
        next_probe_at TEXT NOT NULL,
        backoff_until TEXT,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS benchmark_runs (
        run_id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        dataset_version TEXT NOT NULL,
        total_urls INTEGER NOT NULL,
        successful_retrievals INTEGER NOT NULL,
        failed_retrievals INTEGER NOT NULL,
        timeout_count INTEGER NOT NULL,
        success_rate REAL NOT NULL,
        avg_latency_ms INTEGER NOT NULL,
        p50_latency_ms INTEGER NOT NULL,
        p90_latency_ms INTEGER NOT NULL,
        p95_latency_ms INTEGER NOT NULL,
        p99_latency_ms INTEGER NOT NULL,
        metrics_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS benchmark_results (
        result_id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        url TEXT NOT NULL,
        category TEXT NOT NULL,
        success INTEGER NOT NULL,
        layer TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        quality_score INTEGER NOT NULL,
        cache_status TEXT NOT NULL,
        title_match INTEGER NOT NULL,
        error_msg TEXT,
        FOREIGN KEY(run_id) REFERENCES benchmark_runs(run_id)
      );
    `);

    this.migrateSirTenantScoping();
    this.migrateBenchmarkSchema();
    this.migrateUsageLedgerSchema();
    this.migrateApiKeysSchema();
    this.ensureSirIndexes();
  }

  /** Additive non-secret key_prefix column on api_keys (idempotent). */
  private migrateApiKeysSchema(): void {
    const keyCols = this.getTableColumns('api_keys');
    if (!keyCols.has('key_prefix')) {
      this.db.exec(`ALTER TABLE api_keys ADD COLUMN key_prefix TEXT`);
    }
  }

  private migrateBenchmarkSchema(): void {
    const cols = this.getTableColumns('benchmark_results');
    const additions: Array<[string, string]> = [
      ['test_type', 'TEXT'],
      ['should_succeed', 'INTEGER'],
      ['expected_outcome_matched', 'INTEGER'],
      ['outcome_classification', 'TEXT'],
      ['http_status', 'INTEGER'],
      ['error_category', 'TEXT'],
      ['retry_count', 'INTEGER'],
    ];
    for (const [colName, colType] of additions) {
      if (!cols.has(colName)) {
        this.db.exec(`ALTER TABLE benchmark_results ADD COLUMN ${colName} ${colType}`);
      }
    }
  }


  /** Additive columns for commercial usage ledger (idempotent). */
  private migrateUsageLedgerSchema(): void {
    const histCols = this.getTableColumns('retrieval_history');
    if (!histCols.has('cost_units')) {
      this.db.exec(`ALTER TABLE retrieval_history ADD COLUMN cost_units REAL NOT NULL DEFAULT 0`);
    }
    if (!histCols.has('estimated_cost_per_1k')) {
      this.db.exec(
        `ALTER TABLE retrieval_history ADD COLUMN estimated_cost_per_1k TEXT NOT NULL DEFAULT '$0.00'`
      );
    }

    const usageCols = this.getTableColumns('usage_statistics');
    if (!usageCols.has('cost_units_sum')) {
      this.db.exec(
        `ALTER TABLE usage_statistics ADD COLUMN cost_units_sum REAL NOT NULL DEFAULT 0`
      );
    }
    if (!usageCols.has('failed_count')) {
      this.db.exec(
        `ALTER TABLE usage_statistics ADD COLUMN failed_count INTEGER NOT NULL DEFAULT 0`
      );
    }
  }

  private getTableColumns(tableName: string): Set<string> {
    const rows = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{name: string}>;
    return new Set(rows.map((r) => r.name));
  }

  private migrateSirTenantScoping(): void {
    const capCols = this.getTableColumns('sir_capabilities');
    const evCols = this.getTableColumns('sir_discovery_evidence');
    if (capCols.has('tenant_scope') && evCols.has('tenant_scope')) {
      return;
    }

    const rootCapTypes = new Set([
      'robots',
      'llms_txt',
      'sitemap',
      'openapi',
      'rss',
      'atom',
      'feed_json',
    ]);

    this.runInTransaction(() => {
      const capColsInside = this.getTableColumns('sir_capabilities');
      const evColsInside = this.getTableColumns('sir_discovery_evidence');

      if (!capColsInside.has('tenant_scope')) {
        const capRows = this.db.prepare('SELECT * FROM sir_capabilities').all() as Array<Record<string, any>>;
        const evRows = this.db.prepare('SELECT * FROM sir_discovery_evidence').all() as Array<Record<string, any>>;
        const evidenceByCapId = new Map<string, Array<Record<string, any>>>();
        for (const ev of evRows) {
          const arr = evidenceByCapId.get(ev.capability_id) ?? [];
          arr.push(ev);
          evidenceByCapId.set(ev.capability_id, arr);
        }

        this.db.exec(`
          CREATE TABLE sir_capabilities_v2 (
            capability_id TEXT PRIMARY KEY,
            tenant_scope TEXT NOT NULL DEFAULT '__global__',
            hostname TEXT NOT NULL,
            path_pattern TEXT NOT NULL DEFAULT '*',
            capability_type TEXT NOT NULL,
            target_url TEXT NOT NULL,
            status TEXT NOT NULL,
            http_status INTEGER,
            content_type TEXT,
            metadata_json TEXT NOT NULL DEFAULT '{}',
            failure_reason TEXT,
            first_discovered_at TEXT NOT NULL,
            last_verified_at TEXT,
            last_checked_at TEXT NOT NULL,
            UNIQUE(tenant_scope, hostname, path_pattern, capability_type, target_url)
          );
        `);

        const insertCap = this.db.prepare(`
          INSERT INTO sir_capabilities_v2 (
            capability_id, tenant_scope, hostname, path_pattern, capability_type, target_url,
            status, http_status, content_type, metadata_json, failure_reason,
            first_discovered_at, last_verified_at, last_checked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const row of capRows) {
          const evList = evidenceByCapId.get(row.capability_id) ?? [];
          const hasReliableRootEvidence = evList.some(
            (ev) =>
              (ev.discovery_method === 'well_known_probe' ||
                ev.discovery_method === 'robots_directive') &&
              isStrictRootOrWellKnownSourceUrl(ev.source_url, row.hostname)
          );
          const hasTenantOrPageEvidence = evList.some(
            (ev) =>
              ev.discovery_method === 'passive_extraction' ||
              ev.discovery_method === 'html_link_rel'
          );
          const scope =
            row.path_pattern === '*' &&
            rootCapTypes.has(row.capability_type) &&
            hasReliableRootEvidence &&
            !hasTenantOrPageEvidence
              ? GLOBAL_TENANT_SCOPE
              : LEGACY_QUARANTINE_SCOPE;

          insertCap.run(
            row.capability_id,
            scope,
            row.hostname,
            row.path_pattern,
            row.capability_type,
            row.target_url,
            row.status,
            row.http_status,
            row.content_type,
            row.metadata_json,
            row.failure_reason,
            row.first_discovered_at,
            row.last_verified_at,
            row.last_checked_at
          );
        }

        this.db.exec(`
          DROP TABLE sir_capabilities;
          ALTER TABLE sir_capabilities_v2 RENAME TO sir_capabilities;
        `);
      }

      if (!evColsInside.has('tenant_scope')) {
        const capScopeRows = this.db
          .prepare('SELECT capability_id, tenant_scope FROM sir_capabilities')
          .all() as Array<{capability_id: string; tenant_scope: string}>;
        const capScopeById = new Map<string, string>(
          capScopeRows.map((r) => [r.capability_id, r.tenant_scope])
        );
        const evRows = this.db.prepare('SELECT * FROM sir_discovery_evidence').all() as Array<Record<string, any>>;

        this.db.exec(`
          CREATE TABLE sir_discovery_evidence_v2 (
            evidence_id TEXT PRIMARY KEY,
            tenant_scope TEXT NOT NULL DEFAULT '__global__',
            capability_id TEXT NOT NULL,
            hostname TEXT NOT NULL,
            discovery_method TEXT NOT NULL,
            source_url TEXT NOT NULL,
            matched_signal TEXT NOT NULL,
            http_status INTEGER,
            observed_at TEXT NOT NULL
          );
        `);

        const insertEv = this.db.prepare(`
          INSERT INTO sir_discovery_evidence_v2 (
            evidence_id, tenant_scope, capability_id, hostname, discovery_method,
            source_url, matched_signal, http_status, observed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const ev of evRows) {
          const parentScope = capScopeById.get(ev.capability_id);
          const evScope =
            parentScope === GLOBAL_TENANT_SCOPE &&
            (ev.discovery_method === 'well_known_probe' ||
              ev.discovery_method === 'robots_directive') &&
            isStrictRootOrWellKnownSourceUrl(ev.source_url, ev.hostname)
              ? GLOBAL_TENANT_SCOPE
              : LEGACY_QUARANTINE_SCOPE;

          insertEv.run(
            ev.evidence_id,
            evScope,
            ev.capability_id,
            ev.hostname,
            ev.discovery_method,
            ev.source_url,
            ev.matched_signal,
            ev.http_status,
            ev.observed_at
          );
        }

        this.db.exec(`
          DROP TABLE sir_discovery_evidence;
          ALTER TABLE sir_discovery_evidence_v2 RENAME TO sir_discovery_evidence;
        `);
      }
    });
  }

  private ensureSirIndexes(): void {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_sir_cap_host ON sir_capabilities(hostname, status);
      CREATE INDEX IF NOT EXISTS idx_sir_cap_scope_host ON sir_capabilities(tenant_scope, hostname, status);
      CREATE INDEX IF NOT EXISTS idx_sir_ev_cap ON sir_discovery_evidence(capability_id, observed_at);
      CREATE INDEX IF NOT EXISTS idx_sir_ev_scope_host ON sir_discovery_evidence(tenant_scope, hostname, observed_at);
      CREATE INDEX IF NOT EXISTS idx_sir_path_host ON sir_path_profiles(tenant_scope, hostname);
      CREATE INDEX IF NOT EXISTS idx_sir_fresh_host ON sir_freshness_observations(tenant_scope, hostname);
      CREATE INDEX IF NOT EXISTS idx_sir_sched_due ON sir_discovery_schedule(state, next_probe_at);
    `);
  }

  // API Keys
  saveApiKey(record: {
    keyHash: string;
    keyPrefix?: string | null;
    tenantId: string;
    label: string;
    isAdmin: boolean;
    isRevoked?: boolean;
    concurrencyLimit: number;
    createdAt: string;
  }): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO api_keys (key_hash, key_prefix, tenant_id, label, is_admin, is_revoked, concurrency_limit, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.keyHash,
      record.keyPrefix ?? null,
      record.tenantId,
      record.label,
      record.isAdmin ? 1 : 0,
      record.isRevoked ? 1 : 0,
      record.concurrencyLimit,
      record.createdAt
    );
  }

  getApiKey(keyHash: string): {
    keyHash: string;
    keyPrefix: string | null;
    tenantId: string;
    label: string;
    isAdmin: boolean;
    isRevoked: boolean;
    concurrencyLimit: number;
    createdAt: string;
    lastUsedAt: string | null;
  } | null {
    const stmt = this.db.prepare('SELECT * FROM api_keys WHERE key_hash = ?');
    const row = stmt.get(keyHash) as any;
    if (!row) return null;
    return {
      keyHash: row.key_hash,
      keyPrefix: row.key_prefix ?? null,
      tenantId: row.tenant_id,
      label: row.label,
      isAdmin: Boolean(row.is_admin),
      isRevoked: Boolean(row.is_revoked),
      concurrencyLimit: row.concurrency_limit,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at ?? null,
    };
  }

  touchApiKeyLastUsed(keyHash: string, usedAt = new Date().toISOString()): void {
    const stmt = this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE key_hash = ?');
    stmt.run(usedAt, keyHash);
  }

  listApiKeys(tenantId?: string): Array<{
    tenantId: string;
    keyPrefix: string | null;
    label: string;
    isAdmin: boolean;
    isRevoked: boolean;
    concurrencyLimit: number;
    createdAt: string;
    lastUsedAt: string | null;
  }> {
    const stmt = tenantId
      ? this.db.prepare(
          'SELECT tenant_id, key_prefix, label, is_admin, is_revoked, concurrency_limit, created_at, last_used_at FROM api_keys WHERE tenant_id = ? ORDER BY created_at DESC'
        )
      : this.db.prepare(
          'SELECT tenant_id, key_prefix, label, is_admin, is_revoked, concurrency_limit, created_at, last_used_at FROM api_keys ORDER BY created_at DESC'
        );
    const rows = (tenantId ? stmt.all(tenantId) : stmt.all()) as any[];
    return rows.map((r) => ({
      tenantId: r.tenant_id,
      keyPrefix: r.key_prefix ?? null,
      label: r.label,
      isAdmin: Boolean(r.is_admin),
      isRevoked: Boolean(r.is_revoked),
      concurrencyLimit: r.concurrency_limit,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at ?? null,
    }));
  }

  revokeApiKey(keyHash: string): boolean {
    const stmt = this.db.prepare('UPDATE api_keys SET is_revoked = 1 WHERE key_hash = ? AND is_revoked = 0');
    const res = stmt.run(keyHash);
    return res.changes > 0;
  }

  revokeApiKeysByTenantId(tenantId: string): boolean {
    const stmt = this.db.prepare(
      'UPDATE api_keys SET is_revoked = 1 WHERE tenant_id = ? AND is_admin = 0 AND is_revoked = 0'
    );
    const res = stmt.run(tenantId);
    return res.changes > 0;
  }

  revokeStaleAdminKeys(activeKeyHash: string): void {
    const stmt = this.db.prepare(
      "UPDATE api_keys SET is_revoked = 1 WHERE tenant_id = 'admin:root' AND label = 'Configured Admin Key' AND key_hash != ? AND is_revoked = 0"
    );
    stmt.run(activeKeyHash);
  }

  // Waitlist
  saveWaitlist(record: {email: string; workload: string; volume: string; submittedAt: string}): void {
    const stmt = this.db.prepare(`
      INSERT INTO waitlist_submissions (email, workload, volume, submitted_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(record.email, record.workload, record.volume, record.submittedAt);
  }

  listWaitlist(): Array<{email: string; workload: string; volume: string; submittedAt: string}> {
    const stmt = this.db.prepare('SELECT email, workload, volume, submitted_at FROM waitlist_submissions ORDER BY id DESC');
    const rows = stmt.all() as any[];
    return rows.map((r) => ({
      email: r.email,
      workload: r.workload,
      volume: r.volume,
      submittedAt: r.submitted_at,
    }));
  }

  // Retrieval History
  saveRetrievalHistory(record: {
    requestId: string;
    traceId: string;
    tenantId: string;
    hostname: string;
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
  }): void {
    const costUnits = typeof record.costUnits === 'number' ? record.costUnits : 0;
    const estimatedCostPer1k = record.estimatedCostPer1k ?? '$0.00';

    const existing = this.db
      .prepare('SELECT request_id FROM retrieval_history WHERE request_id = ?')
      .get(record.requestId) as {request_id: string} | undefined;
    const isNew = !existing;

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO retrieval_history
      (request_id, trace_id, tenant_id, hostname, layer, cache_status, latency_ms, quality_score,
       retry_count, browser_executed, failed, timestamp, cost_units, estimated_cost_per_1k)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.requestId,
      record.traceId,
      record.tenantId,
      record.hostname,
      record.layer,
      record.cacheStatus,
      record.latencyMs,
      record.qualityScore,
      record.retryCount,
      record.browserExecuted ? 1 : 0,
      record.failed ? 1 : 0,
      record.timestamp,
      costUnits,
      estimatedCostPer1k
    );

    // Daily rollup only on first observation of this request_id (no double-count on REPLACE).
    if (isNew) {
      this.incrementUsageStatistics({
        tenantId: record.tenantId,
        timestamp: record.timestamp,
        cacheHit:
          record.cacheStatus === 'HIT' || record.cacheStatus === 'REVALIDATED_304',
        costUnits,
        failed: record.failed,
      });
    }
  }

  /**
   * Upsert daily usage_statistics for a tenant. Does not record actual provider spend.
   */
  incrementUsageStatistics(input: {
    tenantId: string;
    timestamp: string;
    cacheHit: boolean;
    costUnits: number;
    failed: boolean;
  }): void {
    const day = (input.timestamp || new Date().toISOString()).slice(0, 10);
    this.db
      .prepare(
        `
      INSERT INTO usage_statistics (
        tenant_id, date, requests_count, cache_hits_count, bytes_served, cost_units_sum, failed_count
      ) VALUES (?, ?, 1, ?, 0, ?, ?)
      ON CONFLICT(tenant_id, date) DO UPDATE SET
        requests_count = requests_count + 1,
        cache_hits_count = cache_hits_count + excluded.cache_hits_count,
        cost_units_sum = cost_units_sum + excluded.cost_units_sum,
        failed_count = failed_count + excluded.failed_count
    `
      )
      .run(
        input.tenantId,
        day,
        input.cacheHit ? 1 : 0,
        input.costUnits,
        input.failed ? 1 : 0
      );
  }

  getUsageStatistics(tenantId: string, date?: string): Array<{
    tenantId: string;
    date: string;
    requestsCount: number;
    cacheHitsCount: number;
    bytesServed: number;
    costUnitsSum: number;
    failedCount: number;
  }> {
    if (date) {
      const row = this.db
        .prepare(
          `SELECT * FROM usage_statistics WHERE tenant_id = ? AND date = ?`
        )
        .get(tenantId, date) as Record<string, unknown> | undefined;
      if (!row) return [];
      return [this.mapUsageRow(row)];
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM usage_statistics WHERE tenant_id = ? ORDER BY date DESC LIMIT 90`
      )
      .all(tenantId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUsageRow(r));
  }

  private mapUsageRow(row: Record<string, unknown>): {
    tenantId: string;
    date: string;
    requestsCount: number;
    cacheHitsCount: number;
    bytesServed: number;
    costUnitsSum: number;
    failedCount: number;
  } {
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

  // Website Intelligence Profiles
  saveIntelligenceProfile(profile: {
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
  }): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO website_intelligence_profiles
      (hostname, recommended_tier, requires_browser, known_feed_url, avg_quality_score, avg_latency_ms, success_count, failure_count, last_status, last_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      profile.hostname,
      profile.recommendedTier,
      profile.requiresBrowser ? 1 : 0,
      profile.knownFeedUrl,
      profile.avgQualityScore,
      profile.avgLatencyMs,
      profile.successCount,
      profile.failureCount,
      profile.lastStatus,
      profile.lastUpdatedAt
    );
  }

  getIntelligenceProfile(hostname: string): any | null {
    const stmt = this.db.prepare('SELECT * FROM website_intelligence_profiles WHERE hostname = ?');
    return stmt.get(hostname) || null;
  }

  listIntelligenceProfiles(): any[] {
    const stmt = this.db.prepare('SELECT * FROM website_intelligence_profiles');
    return stmt.all();
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  // ===========================================================================
  // Source Intelligence Registry (SIR) Persistence
  // ===========================================================================

  upsertSirDomainProfile(record: DomainProfileRecord): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO sir_domain_profiles (
        domain_key, tenant_scope, hostname, total_requests, success_count, failure_count,
        timeout_count, consecutive_failures, avg_latency_ms, p95_latency_ms,
        avg_quality_score, confidence, recommended_layer, last_status, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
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
      record.recommendedLayer,
      record.lastStatus,
      record.firstSeenAt,
      record.lastSeenAt
    );
  }

  getSirDomainProfile(tenantScope: string, hostname: string): DomainProfileRecord | null {
    const stmt = this.db.prepare(
      'SELECT * FROM sir_domain_profiles WHERE domain_key = ?'
    );
    const row = stmt.get(`${tenantScope}::${hostname}`) as any;
    return row ? mapDomainRow(row) : null;
  }

  listSirDomainProfiles(tenantScope: string, limit = 50, search = ''): DomainProfileRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    if (search.trim()) {
      const stmt = this.db.prepare(`
        SELECT * FROM sir_domain_profiles
        WHERE tenant_scope = ? AND hostname LIKE ?
        ORDER BY last_seen_at DESC
        LIMIT ?
      `);
      return (stmt.all(tenantScope, `%${search.trim().toLowerCase()}%`, safeLimit) as any[]).map(mapDomainRow);
    }
    const stmt = this.db.prepare(`
      SELECT * FROM sir_domain_profiles
      WHERE tenant_scope = ?
      ORDER BY last_seen_at DESC
      LIMIT ?
    `);
    return (stmt.all(tenantScope, safeLimit) as any[]).map(mapDomainRow);
  }

  upsertSirCapability(record: CapabilityRecord, tenantScope = GLOBAL_TENANT_SCOPE): string {
    const stmt = this.db.prepare(`
      INSERT INTO sir_capabilities (
        capability_id, tenant_scope, hostname, path_pattern, capability_type, target_url,
        status, http_status, content_type, metadata_json, failure_reason,
        first_discovered_at, last_verified_at, last_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_scope, hostname, path_pattern, capability_type, target_url) DO UPDATE SET
        status = excluded.status,
        http_status = excluded.http_status,
        content_type = excluded.content_type,
        metadata_json = excluded.metadata_json,
        failure_reason = excluded.failure_reason,
        last_verified_at = COALESCE(excluded.last_verified_at, sir_capabilities.last_verified_at),
        last_checked_at = excluded.last_checked_at
      RETURNING capability_id
    `);
    const row = stmt.get(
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
      record.lastCheckedAt
    ) as {capability_id: string} | undefined;
    return row?.capability_id ?? record.capabilityId;
  }

  listSirCapabilities(hostname: string, tenantScope = GLOBAL_TENANT_SCOPE): CapabilityRecord[] {
    const stmt = this.db.prepare(`
      SELECT * FROM sir_capabilities
      WHERE hostname = ? AND tenant_scope IN (?, ?)
      ORDER BY CASE status WHEN 'verified' THEN 0 WHEN 'discovered' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END, last_checked_at DESC
    `);
    return (stmt.all(hostname, GLOBAL_TENANT_SCOPE, tenantScope) as any[]).map(mapCapabilityRow);
  }

  insertSirDiscoveryEvidence(ev: DiscoveryEvidenceRecord, tenantScope = GLOBAL_TENANT_SCOPE): void {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO sir_discovery_evidence (
        evidence_id, tenant_scope, capability_id, hostname, discovery_method, source_url,
        matched_signal, http_status, observed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      ev.evidenceId,
      tenantScope,
      ev.capabilityId,
      ev.hostname,
      ev.discoveryMethod,
      ev.sourceUrl,
      ev.matchedSignal,
      ev.httpStatus,
      ev.observedAt
    );
  }

  listSirEvidenceForDomain(
    hostname: string,
    limit = 100,
    tenantScope = GLOBAL_TENANT_SCOPE
  ): DiscoveryEvidenceRecord[] {
    const stmt = this.db.prepare(`
      SELECT * FROM sir_discovery_evidence
      WHERE hostname = ? AND tenant_scope IN (?, ?)
      ORDER BY observed_at DESC
      LIMIT ?
    `);
    return (
      stmt.all(hostname, GLOBAL_TENANT_SCOPE, tenantScope, Math.max(1, Math.min(200, limit))) as any[]
    ).map((r) => ({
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

  upsertSirPathProfile(record: PathProfileRecord): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO sir_path_profiles (
        profile_key, tenant_scope, hostname, path_pattern, sample_count,
        success_count, failure_count, timeout_count, consecutive_failures,
        avg_latency_ms, p95_latency_ms, avg_quality_score, browser_escalation_count,
        method_stats_json, latency_samples_json, confidence, last_status, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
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
      record.lastSeenAt
    );
  }

  getSirPathProfile(tenantScope: string, hostname: string, pathPattern: string): PathProfileRecord | null {
    const stmt = this.db.prepare('SELECT * FROM sir_path_profiles WHERE profile_key = ?');
    const row = stmt.get(`${tenantScope}::${hostname}::${pathPattern}`) as any;
    return row ? mapPathProfileRow(row) : null;
  }

  listSirPathProfiles(tenantScope: string, hostname: string): PathProfileRecord[] {
    const stmt = this.db.prepare(`
      SELECT * FROM sir_path_profiles
      WHERE tenant_scope = ? AND hostname = ?
      ORDER BY sample_count DESC, last_seen_at DESC
      LIMIT 100
    `);
    return (stmt.all(tenantScope, hostname) as any[]).map(mapPathProfileRow);
  }

  upsertSirFreshness(record: FreshnessObservationRecord): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO sir_freshness_observations (
        freshness_key, tenant_scope, hostname, path_pattern,
        etag_seen_count, last_modified_seen_count, revalidation_304_count, no_store_count,
        last_etag, last_modified_header, last_cache_control, observed_max_age_sec,
        last_content_hash, content_change_count, unchanged_check_count,
        last_changed_at, last_checked_at, change_intervals_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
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
      JSON.stringify(record.changeIntervalsSec ?? [])
    );
  }

  getSirFreshness(tenantScope: string, hostname: string, pathPattern: string): FreshnessObservationRecord | null {
    const stmt = this.db.prepare('SELECT * FROM sir_freshness_observations WHERE freshness_key = ?');
    const row = stmt.get(`${tenantScope}::${hostname}::${pathPattern}`) as any;
    return row ? mapFreshnessRow(row) : null;
  }

  listSirFreshnessForDomain(tenantScope: string, hostname: string): FreshnessObservationRecord[] {
    const stmt = this.db.prepare(`
      SELECT * FROM sir_freshness_observations
      WHERE tenant_scope = ? AND hostname = ?
      ORDER BY last_checked_at DESC
      LIMIT 100
    `);
    return (stmt.all(tenantScope, hostname) as any[]).map(mapFreshnessRow);
  }

  upsertSirSchedule(record: DiscoveryScheduleRecord): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO sir_discovery_schedule (
        hostname, state, probe_interval_sec, crawl_delay_sec, consecutive_failures,
        last_probe_at, next_probe_at, backoff_until, last_error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      record.hostname,
      record.state,
      record.probeIntervalSec,
      record.crawlDelaySec,
      record.consecutiveFailures,
      record.lastProbeAt,
      record.nextProbeAt,
      record.backoffUntil,
      record.lastError
    );
  }

  getSirSchedule(hostname: string): DiscoveryScheduleRecord | null {
    const stmt = this.db.prepare('SELECT * FROM sir_discovery_schedule WHERE hostname = ?');
    const row = stmt.get(hostname) as any;
    return row ? mapScheduleRow(row) : null;
  }

  listDueSirSchedules(nowIso: string, limit = 10): DiscoveryScheduleRecord[] {
    const stmt = this.db.prepare(`
      SELECT * FROM sir_discovery_schedule
      WHERE state IN ('idle', 'queued', 'backoff')
        AND next_probe_at <= ?
        AND (backoff_until IS NULL OR backoff_until <= ?)
      ORDER BY next_probe_at ASC
      LIMIT ?
    `);
    return (stmt.all(nowIso, nowIso, Math.max(1, Math.min(50, limit))) as any[]).map(mapScheduleRow);
  }

  listAllKnownSirHostnames(limit = 100, tenantScope?: string): string[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    if (tenantScope) {
      const stmt = this.db.prepare(`
        SELECT DISTINCT hostname FROM sir_capabilities WHERE tenant_scope IN (?, ?)
        UNION
        SELECT DISTINCT hostname FROM sir_domain_profiles WHERE tenant_scope = ?
        LIMIT ?
      `);
      return (stmt.all(GLOBAL_TENANT_SCOPE, tenantScope, tenantScope, safeLimit) as any[]).map((r) =>
        String(r.hostname)
      );
    }
    const stmt = this.db.prepare(`
      SELECT DISTINCT hostname FROM sir_capabilities WHERE tenant_scope = ?
      LIMIT ?
    `);
    return (stmt.all(GLOBAL_TENANT_SCOPE, safeLimit) as any[]).map((r) => String(r.hostname));
  }

  saveBenchmarkRun(run: any, results: any[]): void {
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

    const insertRun = this.db.prepare(`
      INSERT OR REPLACE INTO benchmark_runs (
        run_id, started_at, completed_at, dataset_version, total_urls,
        successful_retrievals, failed_retrievals, timeout_count, success_rate,
        avg_latency_ms, p50_latency_ms, p90_latency_ms, p95_latency_ms, p99_latency_ms, metrics_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertResult = this.db.prepare(`
      INSERT INTO benchmark_results (
        run_id, item_id, url, category, success, layer, latency_ms, quality_score, cache_status, title_match, error_msg,
        test_type, should_succeed, expected_outcome_matched, outcome_classification, http_status, error_category, retry_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.runInTransaction(() => {
      insertRun.run(
        String(run.runId),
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
        JSON.stringify(run)
      );

      for (const r of results) {
        const titleMatched = Boolean(r.titleExactMatch ?? r.titleMatch);
        insertResult.run(
          r.runId,
          r.itemId,
          r.url,
          r.category,
          r.success ? 1 : 0,
          r.layer,
          Number(r.latencyMs) || 0,
          Number(r.qualityScore) || 0,
          String(r.cacheStatus || 'MISS'),
          titleMatched ? 1 : 0,
          r.error ?? null,
          r.testType ?? null,
          typeof r.shouldSucceed === 'boolean' ? (r.shouldSucceed ? 1 : 0) : null,
          typeof r.expectedOutcomeMatched === 'boolean' ? (r.expectedOutcomeMatched ? 1 : 0) : null,
          r.outcomeClassification ?? null,
          typeof r.httpStatus === 'number' ? r.httpStatus : null,
          r.errorCategory ?? null,
          typeof r.retryCount === 'number' ? r.retryCount : 0
        );
      }
    });
  }

  listBenchmarkRuns(limit = 20): any[] {
    const rows = this.db.prepare(`
      SELECT * FROM benchmark_runs ORDER BY started_at DESC LIMIT ?
    `).all(limit) as any[];
    return rows.map((r) => ({
      ...safeJsonParse(r.metrics_json, {}),
      runId: r.run_id,
      startedAt: r.started_at,
      completedAt: r.completed_at,
    }));
  }

  getBenchmarkRun(runId: string): {run: any; results: any[]} | null {
    const runRow = this.db.prepare(`SELECT * FROM benchmark_runs WHERE run_id = ?`).get(runId) as any;
    if (!runRow) return null;
    const resultRows = this.db.prepare(`SELECT * FROM benchmark_results WHERE run_id = ?`).all(runId) as any[];
    return {
      run: {
        ...safeJsonParse(runRow.metrics_json, {}),
        runId: runRow.run_id,
        startedAt: runRow.started_at,
        completedAt: runRow.completed_at,
        structuredColumns: {
          totalUrls: runRow.total_urls,
          successfulRetrievals: runRow.successful_retrievals,
          failedRetrievals: runRow.failed_retrievals,
          timeoutCount: runRow.timeout_count,
          successRate: runRow.success_rate,
        },
      },
      results: resultRows.map((r) => ({
        runId: r.run_id,
        itemId: r.item_id,
        url: r.url,
        category: r.category,
        testType: r.test_type ?? undefined,
        shouldSucceed: r.should_succeed === null || r.should_succeed === undefined ? undefined : Boolean(r.should_succeed),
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
        latencyMs: r.latency_ms,
        qualityScore: r.quality_score,
        cacheStatus: r.cache_status,
        titleMatch: Boolean(r.title_match),
        titleExactMatch: Boolean(r.title_match),
        error: r.error_msg ?? undefined,
      })),
    };
  }

  close(): void {
    try {
      this.db.close();
    } catch {}
  }
}

function isStrictRootOrWellKnownSourceUrl(sourceUrl: string, hostname: string): boolean {
  try {
    const parsed = new URL(sourceUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const expected = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (host !== expected) return false;
    const p = parsed.pathname;
    return (
      p === '/' ||
      p === '/robots.txt' ||
      p === '/llms.txt' ||
      p === '/sitemap.xml' ||
      p === '/sitemap_index.xml' ||
      p === '/.well-known/openapi.json' ||
      p.startsWith('/.well-known/')
    );
  } catch {
    return false;
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapDomainRow(r: any): DomainProfileRecord {
  return {
    domainKey: r.domain_key,
    tenantScope: r.tenant_scope,
    hostname: r.hostname,
    totalRequests: r.total_requests,
    successCount: r.success_count,
    failureCount: r.failure_count,
    timeoutCount: r.timeout_count,
    consecutiveFailures: r.consecutive_failures,
    avgLatencyMs: r.avg_latency_ms,
    p95LatencyMs: r.p95_latency_ms,
    avgQualityScore: r.avg_quality_score,
    confidence: r.confidence,
    recommendedLayer: (r.recommended_layer as RetrievalLayer | null) ?? null,
    lastStatus: r.last_status ?? null,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
  };
}

function mapCapabilityRow(r: any): CapabilityRecord {
  return {
    capabilityId: r.capability_id,
    hostname: r.hostname,
    pathPattern: r.path_pattern,
    capabilityType: r.capability_type as CapabilityType,
    targetUrl: r.target_url,
    status: r.status as CapabilityStatus,
    httpStatus: r.http_status ?? null,
    contentType: r.content_type ?? null,
    metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json, {}),
    failureReason: r.failure_reason ?? null,
    firstDiscoveredAt: r.first_discovered_at,
    lastVerifiedAt: r.last_verified_at ?? null,
    lastCheckedAt: r.last_checked_at,
  };
}

function mapPathProfileRow(r: any): PathProfileRecord {
  return {
    profileKey: r.profile_key,
    tenantScope: r.tenant_scope,
    hostname: r.hostname,
    pathPattern: r.path_pattern,
    sampleCount: r.sample_count,
    successCount: r.success_count,
    failureCount: r.failure_count,
    timeoutCount: r.timeout_count,
    consecutiveFailures: r.consecutive_failures,
    avgLatencyMs: r.avg_latency_ms,
    p95LatencyMs: r.p95_latency_ms,
    avgQualityScore: r.avg_quality_score,
    browserEscalationCount: r.browser_escalation_count,
    methods: safeJsonParse<Partial<Record<RetrievalLayer, MethodStat>>>(r.method_stats_json, {}),
    latencySamples: safeJsonParse<number[]>(r.latency_samples_json, []),
    confidence: r.confidence,
    lastStatus: r.last_status ?? null,
    lastSeenAt: r.last_seen_at,
  };
}

function mapFreshnessRow(r: any): FreshnessObservationRecord {
  return {
    freshnessKey: r.freshness_key,
    tenantScope: r.tenant_scope,
    hostname: r.hostname,
    pathPattern: r.path_pattern,
    etagSeenCount: r.etag_seen_count,
    lastModifiedSeenCount: r.last_modified_seen_count,
    revalidation304Count: r.revalidation_304_count,
    noStoreCount: r.no_store_count,
    lastEtag: r.last_etag ?? null,
    lastModifiedHeader: r.last_modified_header ?? null,
    lastCacheControl: r.last_cache_control ?? null,
    observedMaxAgeSec: r.observed_max_age_sec ?? null,
    lastContentHash: r.last_content_hash ?? null,
    contentChangeCount: r.content_change_count,
    unchangedCheckCount: r.unchanged_check_count,
    lastChangedAt: r.last_changed_at ?? null,
    lastCheckedAt: r.last_checked_at,
    changeIntervalsSec: safeJsonParse<number[]>(r.change_intervals_json, []),
  };
}

function mapScheduleRow(r: any): DiscoveryScheduleRecord {
  return {
    hostname: r.hostname,
    state: r.state as SchedulerState,
    probeIntervalSec: r.probe_interval_sec,
    crawlDelaySec: r.crawl_delay_sec ?? null,
    consecutiveFailures: r.consecutive_failures,
    lastProbeAt: r.last_probe_at ?? null,
    nextProbeAt: r.next_probe_at,
    backoffUntil: r.backoff_until ?? null,
    lastError: r.last_error ?? null,
  };
}

export const persistentDb = new PersistentDatabase();
