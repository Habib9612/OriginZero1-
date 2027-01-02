import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {GhostFieldRecord} from '../memory/ghostFieldCore.ts';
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
import type {
  GhostFieldHistoryItem,
  GhostFieldUpsertInput,
  IDatabase,
  TenantDeletionResult,
} from './databaseTypes.ts';
import {
  TENANT_SCOPED_PURGE_RULES,
  expandTenantScopes,
  normalizeScopes,
} from './tenantPurgePlan.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'originzero.db');

export class PersistentDatabase implements IDatabase {
  readonly driver = 'sqlite' as const;
  private db: DatabaseSync;
  private readonly dbPath: string;
  private asyncTxQueue: Promise<void> = Promise.resolve();

  constructor(dbPath = DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, {recursive: true});
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 10000');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL');
    }
    this.db.exec('PRAGMA foreign_keys = ON');
    this.initTables();
  }

  getDbPath(): string {
    return this.dbPath;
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

      CREATE TABLE IF NOT EXISTS reflex_strategies (
        strategy_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        intent_shape_hash TEXT NOT NULL,
        domain TEXT NOT NULL,
        strategy_json TEXT NOT NULL,
        success_count INTEGER NOT NULL DEFAULT 0,
        failure_count INTEGER NOT NULL DEFAULT 0,
        avg_latency_ms INTEGER NOT NULL DEFAULT 0,
        avg_quality INTEGER NOT NULL DEFAULT 0,
        last_verified_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, intent_shape_hash)
      );

      CREATE INDEX IF NOT EXISTS idx_reflex_strategies_tenant_domain ON reflex_strategies(tenant_id, domain);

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
        tenant_id TEXT,
        project_id TEXT,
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
      CREATE TABLE IF NOT EXISTS organizations (
        org_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        product_intent TEXT CHECK (product_intent IS NULL OR product_intent IN ('agents', 'models')),
        first_retrieval_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS organization_members (
        org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'owner',
        created_at TEXT NOT NULL,
        PRIMARY KEY (org_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        environment TEXT NOT NULL DEFAULT 'development',
        created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_sessions (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT UNIQUE NOT NULL,
        active_org_id TEXT REFERENCES organizations(org_id) ON DELETE SET NULL,
        csrf_token TEXT NOT NULL,
        user_agent TEXT,
        ip_address TEXT,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        org_id TEXT PRIMARY KEY REFERENCES organizations(org_id) ON DELETE CASCADE,
        plan_code TEXT NOT NULL DEFAULT 'FREE',
        status TEXT NOT NULL DEFAULT 'active',
        provider TEXT,
        provider_customer_id TEXT,
        provider_subscription_id TEXT,
        monthly_request_limit INTEGER NOT NULL DEFAULT 10000,
        monthly_credit_limit REAL NOT NULL DEFAULT 5000,
        max_projects INTEGER NOT NULL DEFAULT 3,
        max_api_keys INTEGER NOT NULL DEFAULT 10,
        retention_days INTEGER NOT NULL DEFAULT 30,
        current_period_start TEXT NOT NULL,
        current_period_end TEXT NOT NULL,
        cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invoices (
        invoice_id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
        plan_code TEXT NOT NULL,
        amount_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'usd',
        status TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        external_invoice_id TEXT,
        external_url TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_events (
        event_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_id TEXT PRIMARY KEY,
        org_id TEXT REFERENCES organizations(org_id) ON DELETE SET NULL,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS beta_feedback (
        feedback_id TEXT PRIMARY KEY,
        org_id TEXT REFERENCES organizations(org_id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        message TEXT NOT NULL,
        url TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ghost_fields (
        field_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        project_id TEXT,
        project_scope TEXT NOT NULL DEFAULT '',
        hostname TEXT NOT NULL,
        url TEXT NOT NULL,
        entity_key TEXT NOT NULL,
        field_name TEXT NOT NULL,
        value_text TEXT NOT NULL,
        value_type TEXT NOT NULL DEFAULT 'string',
        content_hash TEXT NOT NULL,
        confidence INTEGER NOT NULL DEFAULT 0,
        source_layer TEXT NOT NULL,
        extraction_method TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        first_seen_at TEXT NOT NULL,
        last_verified_at TEXT NOT NULL,
        last_changed_at TEXT NOT NULL,
        fetch_count INTEGER NOT NULL DEFAULT 1,
        ttl_seconds INTEGER NOT NULL DEFAULT 3600,
        UNIQUE(tenant_id, project_scope, url, field_name)
      );

      CREATE TABLE IF NOT EXISTS ghost_field_history (
        history_id TEXT PRIMARY KEY,
        field_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        project_id TEXT,
        field_name TEXT NOT NULL,
        old_value_text TEXT,
        new_value_text TEXT NOT NULL,
        old_hash TEXT,
        new_hash TEXT NOT NULL,
        confidence INTEGER NOT NULL,
        source_layer TEXT NOT NULL,
        request_id TEXT,
        observed_at TEXT NOT NULL
      );
    `);

    this.migrateSirTenantScoping();
    this.migrateBenchmarkSchema();
    this.migrateUsageLedgerSchema();
    this.migrateApiKeysSchema();
    this.migrateCustomerSaasSchema();
    this.migrateForeignKeys();
    this.migrateGhostFieldSchema();
    this.ensureSirIndexes();
  }

  private migrateGhostFieldSchema(): void {
    const fieldCols = this.getTableColumns('ghost_fields');
    if (!fieldCols.has('project_scope')) {
      this.runInTransaction(() => {
        this.db.exec(`
          CREATE TABLE ghost_fields_v2 (
            field_id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            project_id TEXT,
            project_scope TEXT NOT NULL DEFAULT '',
            hostname TEXT NOT NULL,
            url TEXT NOT NULL,
            entity_key TEXT NOT NULL,
            field_name TEXT NOT NULL,
            value_text TEXT NOT NULL,
            value_type TEXT NOT NULL DEFAULT 'string',
            content_hash TEXT NOT NULL,
            confidence INTEGER NOT NULL DEFAULT 0,
            source_layer TEXT NOT NULL,
            extraction_method TEXT NOT NULL,
            verified INTEGER NOT NULL DEFAULT 0,
            first_seen_at TEXT NOT NULL,
            last_verified_at TEXT NOT NULL,
            last_changed_at TEXT NOT NULL,
            fetch_count INTEGER NOT NULL DEFAULT 1,
            ttl_seconds INTEGER NOT NULL DEFAULT 3600,
            UNIQUE(tenant_id, project_scope, url, field_name)
          );
          INSERT INTO ghost_fields_v2 (
            field_id, tenant_id, project_id, project_scope, hostname, url, entity_key,
            field_name, value_text, value_type, content_hash, confidence, source_layer,
            extraction_method, verified, first_seen_at, last_verified_at, last_changed_at,
            fetch_count, ttl_seconds
          )
          SELECT
            field_id, tenant_id, project_id, COALESCE(project_id, ''), hostname, url, entity_key,
            field_name, value_text, value_type, content_hash, confidence, source_layer,
            extraction_method, verified, first_seen_at, last_verified_at, last_changed_at,
            fetch_count, ttl_seconds
          FROM ghost_fields;
          DROP TABLE ghost_fields;
          ALTER TABLE ghost_fields_v2 RENAME TO ghost_fields;
        `);
      });
    }

    const historyCols = this.getTableColumns('ghost_field_history');
    if (!historyCols.has('project_id')) {
      this.db.exec(`ALTER TABLE ghost_field_history ADD COLUMN project_id TEXT;`);
    }

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_url ON ghost_fields(tenant_id, project_scope, url);
      CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_host ON ghost_fields(tenant_id, hostname);
      CREATE INDEX IF NOT EXISTS idx_ghost_field_history_field ON ghost_field_history(field_id, observed_at DESC);
    `);
  }

  /** Additive non-secret key_prefix column on api_keys (idempotent). */
  private migrateApiKeysSchema(): void {
    const keyCols = this.getTableColumns('api_keys');
    if (!keyCols.has('key_prefix')) {
      this.db.exec(`ALTER TABLE api_keys ADD COLUMN key_prefix TEXT`);
    }
    const keyAdditions: Array<[string, string]> = [
      ['key_id', 'TEXT'],
      ['org_id', 'TEXT'],
      ['project_id', 'TEXT'],
      ['user_id', 'TEXT'],
      ['environment', "TEXT DEFAULT 'development'"],
      ['revoked_at', 'TEXT'],
      ['rotated_from_key_id', 'TEXT'],
      ['scopes_json', 'TEXT NOT NULL DEFAULT \'["read","write"]\''],
    ];
    for (const [col, def] of keyAdditions) {
      if (!keyCols.has(col)) {
        this.db.exec(`ALTER TABLE api_keys ADD COLUMN ${col} ${def}`);
      }
    }
    // Backfill key_id deterministically from non-secret prefix+hash slice for legacy rows
    this.db.exec(`
      UPDATE api_keys
      SET key_id = 'key_' || substr(key_hash, 1, 16)
      WHERE key_id IS NULL
    `);
  }

  private migrateCustomerSaasSchema(): void {
    const userCols = this.getTableColumns('users');
    const userAdditions: Array<[string, string]> = [
      ['name', 'TEXT'],
      ['email_verified', 'INTEGER NOT NULL DEFAULT 0'],
      ['email_verified_at', 'TEXT'],
      ['default_org_id', 'TEXT'],
      ['terms_accepted_at', 'TEXT'],
      ['updated_at', 'TEXT'],
    ];
    for (const [col, def] of userAdditions) {
      if (!userCols.has(col)) {
        this.db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
      }
    }

    const histCols = this.getTableColumns('retrieval_history');
    const histAdditions: Array<[string, string]> = [
      ['project_id', 'TEXT'],
      ['api_key_id', 'TEXT'],
      ['url', 'TEXT'],
      ['policy', 'TEXT'],
      ['http_status', 'INTEGER'],
      ['result_status', 'TEXT'],
      ['error_code', 'TEXT'],
      ['error_message', 'TEXT'],
      ['steps_json', 'TEXT'],
      ['decision_json', 'TEXT'],
      ['markdown_preview', 'TEXT'],
      ['content_type', 'TEXT'],
    ];
    for (const [col, def] of histAdditions) {
      if (!histCols.has(col)) {
        this.db.exec(`ALTER TABLE retrieval_history ADD COLUMN ${col} ${def}`);
      }
    }

    const orgCols = this.getTableColumns('organizations');
    if (!orgCols.has('product_intent')) {
      this.db.exec(`ALTER TABLE organizations ADD COLUMN product_intent TEXT`);
    }
    if (!orgCols.has('first_retrieval_at')) {
      this.db.exec(`ALTER TABLE organizations ADD COLUMN first_retrieval_at TEXT`);
    }
    // One-time defensive cleanup for pre-existing databases upgraded via ALTER TABLE
    this.db.exec(
      `UPDATE organizations SET product_intent = NULL WHERE product_intent IS NOT NULL AND product_intent NOT IN ('agents', 'models')`
    );

    this.ensureCustomerSaasIndexes();
  }

  private ensureCustomerSaasIndexes(): void {
    // Safely deduplicate any hypothetical conflicting slugs before adding UNIQUE index
    const dupSlugs = this.db
      .prepare('SELECT slug FROM organizations GROUP BY slug HAVING COUNT(*) > 1')
      .all() as Array<{slug: string}>;
    if (dupSlugs.length > 0) {
      this.db.exec(`
        UPDATE organizations
        SET slug = slug || '-' || substr(org_id, 5, 4)
        WHERE rowid NOT IN (SELECT MIN(rowid) FROM organizations GROUP BY slug)
      `);
    }

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_slug_unique ON organizations(slug);
      CREATE INDEX IF NOT EXISTS idx_api_keys_key_id ON api_keys(key_id);
      CREATE INDEX IF NOT EXISTS idx_api_keys_org ON api_keys(org_id);
      CREATE INDEX IF NOT EXISTS idx_api_keys_project ON api_keys(project_id);
      CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON customer_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_hist_tenant_ts ON retrieval_history(tenant_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_hist_project_ts ON retrieval_history(project_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_org_ts ON audit_logs(org_id, created_at DESC);
    `);
  }

  private hasForeignKeys(tableName: string): boolean {
    const fks = this.db.prepare(`PRAGMA foreign_key_list(${tableName})`).all();
    return fks.length > 0;
  }

  /**
   * Idempotently upgrades pre-Phase-B.1 SQLite tables that were created without
   * FOREIGN KEY constraints so PRAGMA foreign_keys = ON enforces integrity.
   */
  private migrateForeignKeys(): void {
    const tablesToCheck = [
      'organizations',
      'organization_members',
      'projects',
      'customer_sessions',
      'auth_tokens',
      'subscriptions',
      'invoices',
      'api_keys',
      'audit_logs',
    ];
    const needsMigration = tablesToCheck.some((t) => !this.hasForeignKeys(t));
    if (!needsMigration) return;

    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.runInTransaction(() => {
        if (!this.hasForeignKeys('organizations')) {
          this.db.exec(`
            CREATE TABLE organizations_fk (
              org_id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              slug TEXT NOT NULL,
              owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
              product_intent TEXT CHECK (product_intent IS NULL OR product_intent IN ('agents', 'models')),
              first_retrieval_at TEXT,
              created_at TEXT NOT NULL
            );
            INSERT INTO organizations_fk (org_id, name, slug, owner_user_id, product_intent, first_retrieval_at, created_at)
            SELECT org_id, name, slug, owner_user_id, NULL, NULL, created_at
            FROM organizations
            WHERE owner_user_id IN (SELECT id FROM users);
            DROP TABLE organizations;
            ALTER TABLE organizations_fk RENAME TO organizations;
          `);
        }

        if (!this.hasForeignKeys('organization_members')) {
          this.db.exec(`
            CREATE TABLE organization_members_fk (
              org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              role TEXT NOT NULL DEFAULT 'owner',
              created_at TEXT NOT NULL,
              PRIMARY KEY (org_id, user_id)
            );
            INSERT INTO organization_members_fk (org_id, user_id, role, created_at)
            SELECT org_id, user_id, role, created_at
            FROM organization_members
            WHERE org_id IN (SELECT org_id FROM organizations)
              AND user_id IN (SELECT id FROM users);
            DROP TABLE organization_members;
            ALTER TABLE organization_members_fk RENAME TO organization_members;
          `);
        }

        if (!this.hasForeignKeys('projects')) {
          this.db.exec(`
            CREATE TABLE projects_fk (
              project_id TEXT PRIMARY KEY,
              org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
              name TEXT NOT NULL,
              environment TEXT NOT NULL DEFAULT 'development',
              created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            INSERT INTO projects_fk (project_id, org_id, name, environment, created_by_user_id, created_at, updated_at)
            SELECT project_id, org_id, name, environment,
                   CASE WHEN created_by_user_id IN (SELECT id FROM users) THEN created_by_user_id ELSE NULL END,
                   created_at, updated_at
            FROM projects
            WHERE org_id IN (SELECT org_id FROM organizations);
            DROP TABLE projects;
            ALTER TABLE projects_fk RENAME TO projects;
          `);
        }

        if (!this.hasForeignKeys('customer_sessions')) {
          this.db.exec(`
            CREATE TABLE customer_sessions_fk (
              session_id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              token_hash TEXT UNIQUE NOT NULL,
              active_org_id TEXT REFERENCES organizations(org_id) ON DELETE SET NULL,
              csrf_token TEXT NOT NULL,
              user_agent TEXT,
              ip_address TEXT,
              expires_at TEXT NOT NULL,
              revoked_at TEXT,
              created_at TEXT NOT NULL
            );
            INSERT INTO customer_sessions_fk (session_id, user_id, token_hash, active_org_id, csrf_token, user_agent, ip_address, expires_at, revoked_at, created_at)
            SELECT session_id, user_id, token_hash,
                   CASE WHEN active_org_id IN (SELECT org_id FROM organizations) THEN active_org_id ELSE NULL END,
                   csrf_token, user_agent, ip_address, expires_at, revoked_at, created_at
            FROM customer_sessions
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE customer_sessions;
            ALTER TABLE customer_sessions_fk RENAME TO customer_sessions;
          `);
        }

        if (!this.hasForeignKeys('auth_tokens')) {
          this.db.exec(`
            CREATE TABLE auth_tokens_fk (
              token_hash TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              purpose TEXT NOT NULL,
              expires_at TEXT NOT NULL,
              used_at TEXT,
              created_at TEXT NOT NULL
            );
            INSERT INTO auth_tokens_fk (token_hash, user_id, purpose, expires_at, used_at, created_at)
            SELECT token_hash, user_id, purpose, expires_at, used_at, created_at
            FROM auth_tokens
            WHERE user_id IN (SELECT id FROM users);
            DROP TABLE auth_tokens;
            ALTER TABLE auth_tokens_fk RENAME TO auth_tokens;
          `);
        }

        if (!this.hasForeignKeys('subscriptions')) {
          this.db.exec(`
            CREATE TABLE subscriptions_fk (
              org_id TEXT PRIMARY KEY REFERENCES organizations(org_id) ON DELETE CASCADE,
              plan_code TEXT NOT NULL DEFAULT 'FREE',
              status TEXT NOT NULL DEFAULT 'active',
              provider TEXT,
              provider_customer_id TEXT,
              provider_subscription_id TEXT,
              monthly_request_limit INTEGER NOT NULL DEFAULT 10000,
              monthly_credit_limit REAL NOT NULL DEFAULT 5000,
              max_projects INTEGER NOT NULL DEFAULT 3,
              max_api_keys INTEGER NOT NULL DEFAULT 10,
              retention_days INTEGER NOT NULL DEFAULT 30,
              current_period_start TEXT NOT NULL,
              current_period_end TEXT NOT NULL,
              cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
              updated_at TEXT NOT NULL
            );
            INSERT INTO subscriptions_fk (org_id, plan_code, status, provider, provider_customer_id, provider_subscription_id, monthly_request_limit, monthly_credit_limit, max_projects, max_api_keys, retention_days, current_period_start, current_period_end, cancel_at_period_end, updated_at)
            SELECT org_id, plan_code, status, provider, provider_customer_id, provider_subscription_id, monthly_request_limit, monthly_credit_limit, max_projects, max_api_keys, retention_days, current_period_start, current_period_end, cancel_at_period_end, updated_at
            FROM subscriptions
            WHERE org_id IN (SELECT org_id FROM organizations);
            DROP TABLE subscriptions;
            ALTER TABLE subscriptions_fk RENAME TO subscriptions;
          `);
        }

        if (!this.hasForeignKeys('invoices')) {
          this.db.exec(`
            CREATE TABLE invoices_fk (
              invoice_id TEXT PRIMARY KEY,
              org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
              plan_code TEXT NOT NULL,
              amount_cents INTEGER NOT NULL DEFAULT 0,
              currency TEXT NOT NULL DEFAULT 'usd',
              status TEXT NOT NULL,
              period_start TEXT NOT NULL,
              period_end TEXT NOT NULL,
              external_invoice_id TEXT,
              external_url TEXT,
              created_at TEXT NOT NULL
            );
            INSERT INTO invoices_fk (invoice_id, org_id, plan_code, amount_cents, currency, status, period_start, period_end, external_invoice_id, external_url, created_at)
            SELECT invoice_id, org_id, plan_code, amount_cents, currency, status, period_start, period_end, external_invoice_id, external_url, created_at
            FROM invoices
            WHERE org_id IN (SELECT org_id FROM organizations);
            DROP TABLE invoices;
            ALTER TABLE invoices_fk RENAME TO invoices;
          `);
        }

        if (!this.hasForeignKeys('api_keys')) {
          this.db.exec(`
            CREATE TABLE api_keys_fk (
              key_hash TEXT PRIMARY KEY,
              tenant_id TEXT NOT NULL,
              label TEXT NOT NULL,
              is_admin INTEGER DEFAULT 0,
              is_revoked INTEGER DEFAULT 0,
              concurrency_limit INTEGER DEFAULT 12,
              created_at TEXT NOT NULL,
              last_used_at TEXT,
              key_prefix TEXT,
              key_id TEXT,
              org_id TEXT REFERENCES organizations(org_id) ON DELETE CASCADE,
              project_id TEXT REFERENCES projects(project_id) ON DELETE CASCADE,
              user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              environment TEXT DEFAULT 'development',
              revoked_at TEXT,
              rotated_from_key_id TEXT,
              scopes_json TEXT NOT NULL DEFAULT '["read","write"]'
            );
            INSERT INTO api_keys_fk (key_hash, tenant_id, label, is_admin, is_revoked, concurrency_limit, created_at, last_used_at, key_prefix, key_id, org_id, project_id, user_id, environment, revoked_at, rotated_from_key_id, scopes_json)
            SELECT key_hash, tenant_id, label, is_admin, is_revoked, concurrency_limit, created_at, last_used_at, key_prefix, key_id,
                   CASE WHEN org_id IN (SELECT org_id FROM organizations) THEN org_id ELSE NULL END,
                   CASE WHEN project_id IN (SELECT project_id FROM projects) THEN project_id ELSE NULL END,
                   CASE WHEN user_id IN (SELECT id FROM users) THEN user_id ELSE NULL END,
                   environment, revoked_at, rotated_from_key_id, COALESCE(scopes_json, '["read","write"]')
            FROM api_keys;
            DROP TABLE api_keys;
            ALTER TABLE api_keys_fk RENAME TO api_keys;
          `);
        }

        if (!this.hasForeignKeys('audit_logs')) {
          this.db.exec(`
            CREATE TABLE audit_logs_fk (
              audit_id TEXT PRIMARY KEY,
              org_id TEXT REFERENCES organizations(org_id) ON DELETE SET NULL,
              user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              action TEXT NOT NULL,
              resource_type TEXT NOT NULL,
              resource_id TEXT,
              metadata_json TEXT NOT NULL DEFAULT '{}',
              ip_address TEXT,
              created_at TEXT NOT NULL
            );
            INSERT INTO audit_logs_fk (audit_id, org_id, user_id, action, resource_type, resource_id, metadata_json, ip_address, created_at)
            SELECT audit_id,
                   CASE WHEN org_id IN (SELECT org_id FROM organizations) THEN org_id ELSE NULL END,
                   CASE WHEN user_id IN (SELECT id FROM users) THEN user_id ELSE NULL END,
                   action, resource_type, resource_id, metadata_json, ip_address, created_at
            FROM audit_logs;
            DROP TABLE audit_logs;
            ALTER TABLE audit_logs_fk RENAME TO audit_logs;
          `);
        }
      });
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
    this.ensureCustomerSaasIndexes();
  }

  private migrateBenchmarkSchema(): void {
    const runCols = this.getTableColumns('benchmark_runs');
    if (!runCols.has('tenant_id')) {
      this.db.exec(`ALTER TABLE benchmark_runs ADD COLUMN tenant_id TEXT`);
    }
    if (!runCols.has('project_id')) {
      this.db.exec(`ALTER TABLE benchmark_runs ADD COLUMN project_id TEXT`);
    }
    this.db.exec(
      `CREATE INDEX IF NOT EXISTS idx_benchmark_runs_tenant ON benchmark_runs(tenant_id, started_at DESC)`
    );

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
  }): void {
    const keyId = record.keyId ?? `key_${record.keyHash.slice(0, 16)}`;
    const scopesJson = JSON.stringify(normalizeScopes(record.scopes));
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO api_keys (
        key_hash, key_id, key_prefix, tenant_id, org_id, project_id, user_id,
        environment, label, is_admin, is_revoked, concurrency_limit, scopes_json, created_at, last_used_at, rotated_from_key_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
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
      record.rotatedFromKeyId ?? null
    );
  }

  getApiKey(keyHash: string): {
    keyHash: string;
    keyId: string;
    keyPrefix: string | null;
    tenantId: string;
    orgId: string | null;
    projectId: string | null;
    userId: string | null;
    environment: 'development' | 'production';
    label: string;
    isAdmin: boolean;
    isRevoked: boolean;
    revokedAt: string | null;
    concurrencyLimit: number;
    scopes: string[];
    createdAt: string;
    lastUsedAt: string | null;
  } | null {
    const stmt = this.db.prepare('SELECT * FROM api_keys WHERE key_hash = ?');
    const row = stmt.get(keyHash) as any;
    return row ? mapApiKeyRow(row) : null;
  }

  getApiKeyById(keyId: string): ReturnType<PersistentDatabase['getApiKey']> {
    const stmt = this.db.prepare('SELECT * FROM api_keys WHERE key_id = ?');
    const row = stmt.get(keyId) as any;
    return row ? mapApiKeyRow(row) : null;
  }

  touchApiKeyLastUsed(keyHash: string, usedAt = new Date().toISOString()): void {
    const stmt = this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE key_hash = ?');
    stmt.run(usedAt, keyHash);
  }

  listApiKeys(
    tenantId?: string,
    filter?: {projectId?: string; includeRevoked?: boolean}
  ): Array<{
    keyId: string;
    tenantId: string;
    orgId: string | null;
    projectId: string | null;
    environment: 'development' | 'production';
    keyPrefix: string | null;
    label: string;
    isAdmin: boolean;
    isRevoked: boolean;
    revokedAt: string | null;
    concurrencyLimit: number;
    scopes: string[];
    createdAt: string;
    lastUsedAt: string | null;
  }> {
    const clauses: string[] = [];
    const params: Array<string> = [];
    if (tenantId) {
      clauses.push('(tenant_id = ? OR org_id = ?)');
      params.push(tenantId, tenantId);
    }
    if (filter?.projectId) {
      clauses.push('project_id = ?');
      params.push(filter.projectId);
    }
    if (filter?.includeRevoked === false) {
      clauses.push('is_revoked = 0');
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = this.db.prepare(
      `SELECT key_id, tenant_id, org_id, project_id, environment, key_prefix, label, is_admin, is_revoked, revoked_at, concurrency_limit, scopes_json, created_at, last_used_at FROM api_keys ${whereSql} ORDER BY created_at DESC`
    );
    const rows = stmt.all(...params) as any[];
    return rows.map((r) => ({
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
      concurrencyLimit: r.concurrency_limit,
      scopes: normalizeScopes(r.scopes_json),
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at ?? null,
    }));
  }

  renameApiKey(keyId: string, label: string): boolean {
    const res = this.db
      .prepare('UPDATE api_keys SET label = ? WHERE key_id = ? AND is_admin = 0')
      .run(label, keyId);
    return res.changes > 0;
  }

  revokeApiKey(keyHash: string): boolean {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      'UPDATE api_keys SET is_revoked = 1, revoked_at = ? WHERE key_hash = ? AND is_revoked = 0'
    );
    const res = stmt.run(now, keyHash);
    return res.changes > 0;
  }

  revokeApiKeyById(keyId: string): boolean {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      'UPDATE api_keys SET is_revoked = 1, revoked_at = ? WHERE key_id = ? AND is_admin = 0 AND is_revoked = 0'
    );
    const res = stmt.run(now, keyId);
    return res.changes > 0;
  }

  revokeApiKeysByTenantId(tenantId: string): boolean {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      'UPDATE api_keys SET is_revoked = 1, revoked_at = ? WHERE (tenant_id = ? OR org_id = ?) AND is_admin = 0 AND is_revoked = 0'
    );
    const res = stmt.run(now, tenantId, tenantId);
    return res.changes > 0;
  }

  countActiveApiKeysForOrg(orgId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM api_keys WHERE (org_id = ? OR tenant_id = ?) AND is_revoked = 0 AND is_admin = 0')
      .get(orgId, orgId) as {cnt?: number} | undefined;
    return Number(row?.cnt ?? 0);
  }

  revokeStaleAdminKeys(activeKeyHash: string): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      "UPDATE api_keys SET is_revoked = 1, revoked_at = ? WHERE tenant_id = 'admin:root' AND label = 'Configured Admin Key' AND key_hash != ? AND is_revoked = 0"
    );
    stmt.run(now, activeKeyHash);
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
  }): void {
    const costUnits = typeof record.costUnits === 'number' ? record.costUnits : 0;
    const estimatedCostPer1k = record.estimatedCostPer1k ?? '$0.00';

    const existing = this.db
      .prepare('SELECT request_id FROM retrieval_history WHERE request_id = ?')
      .get(record.requestId) as {request_id: string} | undefined;
    const isNew = !existing;

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO retrieval_history
      (request_id, trace_id, tenant_id, project_id, api_key_id, hostname, url, policy, http_status,
       result_status, error_code, error_message, layer, cache_status, latency_ms, quality_score,
       retry_count, browser_executed, failed, timestamp, cost_units, estimated_cost_per_1k,
       steps_json, decision_json, markdown_preview, content_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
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
      record.contentType ?? null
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
    const isAsyncFn = fn.constructor?.name === 'AsyncFunction';
    if (!isAsyncFn) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        if (result instanceof Promise) {
          // Promise returned from non-async wrapper: manage commit/rollback asynchronously.
          return result.then(
            (val) => {
              this.db.exec('COMMIT');
              return val;
            },
            (err) => {
              try {
                this.db.exec('ROLLBACK');
              } catch {}
              throw err;
            }
          ) as unknown as T;
        }
        this.db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    }

    let release!: () => void;
    const nextLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prevLock = this.asyncTxQueue;
    this.asyncTxQueue = prevLock.then(
      () => nextLock,
      () => nextLock
    );

    const execAsync = async () => {
      await prevLock;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const val = await (fn() as unknown as Promise<unknown>);
        this.db.exec('COMMIT');
        return val;
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {}
        throw err;
      } finally {
        release();
      }
    };

    return execAsync() as unknown as T;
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
        run_id, tenant_id, project_id, started_at, completed_at, dataset_version, total_urls,
        successful_retrievals, failed_retrievals, timeout_count, success_rate,
        avg_latency_ms, p50_latency_ms, p90_latency_ms, p95_latency_ms, p99_latency_ms, metrics_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

  listBenchmarkRuns(
    limit = 20,
    opts?: {tenantId?: string; projectId?: string; isAdmin?: boolean}
  ): any[] {
    const safeLimit = Math.max(1, Math.min(100, limit));
    if (!opts?.isAdmin && !opts?.tenantId) {
      return [];
    }
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (!opts?.isAdmin && opts?.tenantId) {
      clauses.push('tenant_id = ?');
      params.push(opts.tenantId);
    }
    if (opts?.projectId) {
      clauses.push('project_id = ?');
      params.push(opts.projectId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM benchmark_runs ${whereSql} ORDER BY started_at DESC LIMIT ?`)
      .all(...params, safeLimit) as any[];
    return rows.map((r) => ({
      ...safeJsonParse(r.metrics_json, {}),
      runId: r.run_id,
      tenantId: r.tenant_id ?? null,
      projectId: r.project_id ?? null,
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
        tenantId: runRow.tenant_id ?? null,
        projectId: runRow.project_id ?? null,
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

  // ===========================================================================
  // Customer Auth, Organizations, Projects, Billing, Explorer & Analytics
  // ===========================================================================

  createUser(record: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role?: string;
    emailVerified?: boolean;
    defaultOrgId?: string | null;
    termsAcceptedAt?: string | null;
    createdAt?: string;
  }): void {
    const now = record.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, role, email_verified, email_verified_at, default_org_id, terms_accepted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        now
      );
  }

  private sqliteTableExists(tableName: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(tableName) as {ok?: number} | undefined;
    return Boolean(row?.ok);
  }

  deleteTenantAccount(input: {orgId: string; userId: string}): TenantDeletionResult {
    return this.runInTransaction(() => {
      const ownedRows = this.db
        .prepare('SELECT org_id FROM organizations WHERE owner_user_id = ?')
        .all(input.userId) as Array<{org_id: string}>;
      const orgSet = new Set<string>(ownedRows.map((r) => String(r.org_id)));
      const requestedOrg = this.db
        .prepare('SELECT org_id, owner_user_id FROM organizations WHERE org_id = ?')
        .get(input.orgId) as {org_id: string; owner_user_id: string} | undefined;
      if (requestedOrg && requestedOrg.owner_user_id === input.userId) {
        orgSet.add(requestedOrg.org_id);
      }
      const deletedOrgIds = Array.from(orgSet);
      const tenantScopes = expandTenantScopes(deletedOrgIds);
      const purgedTables: string[] = [];
      const storageTargets: Array<{storageDriver: string; storageKey: string}> = [];

      if (tenantScopes.length > 0) {
        const scopePh = tenantScopes.map(() => '?').join(', ');

        // 1. Collect & purge vault artifact versions + unreferenced storage blobs
        if (this.sqliteTableExists('mi_artifact_versions') && this.sqliteTableExists('mi_raw_artifacts')) {
          const versionBlobs = this.db
            .prepare(
              `SELECT DISTINCT sha256, storage_driver, storage_key
               FROM mi_artifact_versions
               WHERE tenant_id IN (${scopePh})`
            )
            .all(...tenantScopes) as Array<{
              sha256: string;
              storage_driver: string;
              storage_key: string;
            }>;

          this.db
            .prepare(`DELETE FROM mi_artifact_versions WHERE tenant_id IN (${scopePh})`)
            .run(...tenantScopes);
          purgedTables.push('mi_artifact_versions');
          this.db
            .prepare(`DELETE FROM mi_raw_artifacts WHERE tenant_id IN (${scopePh})`)
            .run(...tenantScopes);
          purgedTables.push('mi_raw_artifacts');

          if (this.sqliteTableExists('mi_storage_blobs')) {
            for (const b of versionBlobs) {
              const ref = this.db
                .prepare(`SELECT COUNT(*) AS cnt FROM mi_artifact_versions WHERE sha256 = ?`)
                .get(b.sha256) as {cnt?: number} | undefined;
              if (Number(ref?.cnt ?? 0) === 0) {
                this.db.prepare(`DELETE FROM mi_storage_blobs WHERE blob_hash = ?`).run(b.sha256);
                storageTargets.push({
                  storageDriver: b.storage_driver,
                  storageKey: b.storage_key,
                });
              }
            }
          }
        }

        // 2. Collect temporal content hashes belonging to snapshots of this tenant before deleting snapshots
        let candidateTemporalHashes: string[] = [];
        if (this.sqliteTableExists('temporal_snapshots')) {
          const snapHashes = this.db
            .prepare(
              `SELECT content_hash, normalized_hash, raw_html_hash
               FROM temporal_snapshots WHERE tenant_id IN (${scopePh})`
            )
            .all(...tenantScopes) as Array<{
              content_hash: string;
              normalized_hash: string;
              raw_html_hash: string | null;
            }>;
          const hashSet = new Set<string>();
          for (const h of snapHashes) {
            if (h.content_hash) hashSet.add(h.content_hash);
            if (h.normalized_hash) hashSet.add(h.normalized_hash);
            if (h.raw_html_hash) hashSet.add(h.raw_html_hash);
          }
          candidateTemporalHashes = Array.from(hashSet);
        }

        // 3. Delete child document blocks without direct tenant_id column prior to mi_extractions
        if (this.sqliteTableExists('mi_document_blocks') && this.sqliteTableExists('mi_extractions')) {
          this.db
            .prepare(
              `DELETE FROM mi_document_blocks
               WHERE extraction_id IN (SELECT extraction_id FROM mi_extractions WHERE tenant_id IN (${scopePh}))`
            )
            .run(...tenantScopes);
          purgedTables.push('mi_document_blocks');
        }

        // 4. Tenant-scoped operational, MI, GIE, temporal & registry tables
        for (const rule of TENANT_SCOPED_PURGE_RULES) {
          if (!this.sqliteTableExists(rule.table)) continue;
          this.db
            .prepare(`DELETE FROM ${rule.table} WHERE ${rule.column} IN (${scopePh})`)
            .run(...tenantScopes);
          purgedTables.push(rule.table);
        }

        // Clean orphaned temporal blobs from deleted snapshots
        if (candidateTemporalHashes.length > 0 && this.sqliteTableExists('temporal_content_blobs') && this.sqliteTableExists('temporal_snapshots')) {
          for (const h of candidateTemporalHashes) {
            const remaining = this.db
              .prepare(
                `SELECT COUNT(*) AS cnt FROM temporal_snapshots
                 WHERE content_hash = ? OR normalized_hash = ? OR raw_html_hash = ?`
              )
              .get(h, h, h) as {cnt?: number} | undefined;
            if (Number(remaining?.cnt ?? 0) === 0) {
              this.db.prepare(`DELETE FROM temporal_content_blobs WHERE content_hash = ?`).run(h);
            }
          }
        }

        // 4. Tenant-owned ontologies (never global ontologies)
        if (this.sqliteTableExists('gid_ontologies')) {
          for (const childTable of ['gid_ontology_predicates', 'gid_ontology_types', 'gid_ontology_versions']) {
            if (this.sqliteTableExists(childTable)) {
              this.db
                .prepare(
                  `DELETE FROM ${childTable}
                   WHERE ontology_id IN (SELECT ontology_id FROM gid_ontologies WHERE tenant_scope IN (${scopePh}))`
                )
                .run(...tenantScopes);
              purgedTables.push(childTable);
            }
          }
          this.db
            .prepare(`DELETE FROM gid_ontologies WHERE tenant_scope IN (${scopePh})`)
            .run(...tenantScopes);
          purgedTables.push('gid_ontologies');
        }

        // 5. Benchmarks
        if (this.sqliteTableExists('benchmark_results')) {
          this.db
            .prepare(
              `DELETE FROM benchmark_results
               WHERE run_id IN (SELECT run_id FROM benchmark_runs WHERE tenant_id IN (${scopePh}))`
            )
            .run(...tenantScopes);
          purgedTables.push('benchmark_results');
        }
        if (this.sqliteTableExists('benchmark_runs')) {
          this.db
            .prepare(`DELETE FROM benchmark_runs WHERE tenant_id IN (${scopePh})`)
            .run(...tenantScopes);
          purgedTables.push('benchmark_runs');
        }
      }

      // 6. Core SaaS & Auth tables in strict FK order
      if (deletedOrgIds.length > 0) {
        const orgPh = deletedOrgIds.map(() => '?').join(', ');
        const scopePh = tenantScopes.map(() => '?').join(', ');

        this.db
          .prepare(`DELETE FROM beta_feedback WHERE org_id IN (${orgPh}) OR user_id = ?`)
          .run(...deletedOrgIds, input.userId);
        purgedTables.push('beta_feedback');

        this.db
          .prepare(`DELETE FROM audit_logs WHERE org_id IN (${orgPh}) OR user_id = ?`)
          .run(...deletedOrgIds, input.userId);
        purgedTables.push('audit_logs');

        this.db
          .prepare(`DELETE FROM invoices WHERE org_id IN (${orgPh})`)
          .run(...deletedOrgIds);
        purgedTables.push('invoices');

        this.db
          .prepare(`DELETE FROM subscriptions WHERE org_id IN (${orgPh})`)
          .run(...deletedOrgIds);
        purgedTables.push('subscriptions');

        this.db
          .prepare(
            `DELETE FROM api_keys
             WHERE is_admin = 0 AND (org_id IN (${orgPh}) OR tenant_id IN (${scopePh}) OR user_id = ?)`
          )
          .run(...deletedOrgIds, ...tenantScopes, input.userId);
        purgedTables.push('api_keys');

        this.db
          .prepare(`DELETE FROM projects WHERE org_id IN (${orgPh})`)
          .run(...deletedOrgIds);
        purgedTables.push('projects');

        this.db
          .prepare(`DELETE FROM customer_sessions WHERE user_id = ? OR active_org_id IN (${orgPh})`)
          .run(input.userId, ...deletedOrgIds);
        purgedTables.push('customer_sessions');

        this.db.prepare(`DELETE FROM auth_tokens WHERE user_id = ?`).run(input.userId);
        purgedTables.push('auth_tokens');

        this.db
          .prepare(`DELETE FROM organization_members WHERE org_id IN (${orgPh}) OR user_id = ?`)
          .run(...deletedOrgIds, input.userId);
        purgedTables.push('organization_members');

        this.db
          .prepare(`DELETE FROM organizations WHERE org_id IN (${orgPh}) AND owner_user_id = ?`)
          .run(...deletedOrgIds, input.userId);
        purgedTables.push('organizations');
      } else {
        this.db.prepare(`DELETE FROM beta_feedback WHERE user_id = ?`).run(input.userId);
        this.db.prepare(`DELETE FROM audit_logs WHERE user_id = ?`).run(input.userId);
        this.db.prepare(`DELETE FROM api_keys WHERE is_admin = 0 AND user_id = ?`).run(input.userId);
        this.db.prepare(`DELETE FROM customer_sessions WHERE user_id = ?`).run(input.userId);
        this.db.prepare(`DELETE FROM auth_tokens WHERE user_id = ?`).run(input.userId);
        this.db.prepare(`DELETE FROM organization_members WHERE user_id = ?`).run(input.userId);
      }

      const userDel = this.db.prepare(`DELETE FROM users WHERE id = ?`).run(input.userId);
      purgedTables.push('users');

      return {
        deleted: userDel.changes > 0 || deletedOrgIds.length > 0,
        deletedUser: userDel.changes > 0,
        deletedOrgIds,
        purgedTables,
        storageTargets,
      };
    });
  }

  getUserByEmail(email: string): {
    id: string;
    email: string;
    name: string | null;
    passwordHash: string | null;
    role: string;
    emailVerified: boolean;
    emailVerifiedAt: string | null;
    defaultOrgId: string | null;
    termsAcceptedAt: string | null;
    createdAt: string;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
      .get(email.trim()) as any;
    return row ? mapUserRow(row) : null;
  }

  getUserById(userId: string): ReturnType<PersistentDatabase['getUserByEmail']> {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    return row ? mapUserRow(row) : null;
  }

  updateUserProfile(userId: string, updates: {name?: string; defaultOrgId?: string}): boolean {
    const now = new Date().toISOString();
    const parts: string[] = ['updated_at = ?'];
    const params: any[] = [now];
    if (updates.name !== undefined) {
      parts.push('name = ?');
      params.push(updates.name.trim());
    }
    if (updates.defaultOrgId !== undefined) {
      parts.push('default_org_id = ?');
      params.push(updates.defaultOrgId);
    }
    params.push(userId);
    const res = this.db.prepare(`UPDATE users SET ${parts.join(', ')} WHERE id = ?`).run(...params);
    return res.changes > 0;
  }

  markUserEmailVerified(userId: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE users SET email_verified = 1, email_verified_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, userId);
    return res.changes > 0;
  }

  updateUserPasswordHash(userId: string, passwordHash: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, now, userId);
    return res.changes > 0;
  }

  saveAuthToken(record: {
    tokenHash: string;
    userId: string;
    purpose: 'email_verification' | 'password_reset';
    expiresAt: string;
    createdAt?: string;
  }): void {
    const now = record.createdAt ?? new Date().toISOString();
    this.runInTransaction(() => {
      this.db
        .prepare(
          'UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL'
        )
        .run(now, record.userId, record.purpose);

      this.db
        .prepare(
          `INSERT OR REPLACE INTO auth_tokens (token_hash, user_id, purpose, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, NULL, ?)`
        )
        .run(record.tokenHash, record.userId, record.purpose, record.expiresAt, now);
    });
  }

  consumeAuthToken(
    tokenHash: string,
    purpose: 'email_verification' | 'password_reset'
  ): {userId: string} | null {
    const now = new Date().toISOString();
    return this.runInTransaction(() => {
      const row = this.db
        .prepare(
          `SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL`
        )
        .get(tokenHash, purpose) as any;
      if (!row) return null;
      if (String(row.expires_at) <= now) return null;
      const upd = this.db
        .prepare('UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL')
        .run(now, tokenHash);
      if (upd.changes === 0) return null;
      return {userId: String(row.user_id)};
    });
  }

  saveCustomerSession(record: {
    sessionId: string;
    userId: string;
    tokenHash: string;
    activeOrgId: string;
    csrfToken: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: string;
    createdAt?: string;
  }): void {
    const now = record.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO customer_sessions
         (session_id, user_id, token_hash, active_org_id, csrf_token, user_agent, ip_address, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(
        record.sessionId,
        record.userId,
        record.tokenHash,
        record.activeOrgId,
        record.csrfToken,
        record.userAgent,
        record.ipAddress,
        record.expiresAt,
        now
      );
  }

  getCustomerSessionByTokenHash(tokenHash: string): {
    sessionId: string;
    userId: string;
    activeOrgId: string | null;
    csrfToken: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: string;
    revokedAt: string | null;
    createdAt: string;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM customer_sessions WHERE token_hash = ?')
      .get(tokenHash) as any;
    if (!row) return null;
    return {
      sessionId: row.session_id,
      userId: row.user_id,
      activeOrgId: row.active_org_id ?? null,
      csrfToken: row.csrf_token,
      userAgent: row.user_agent ?? null,
      ipAddress: row.ip_address ?? null,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at ?? null,
      createdAt: row.created_at,
    };
  }

  listCustomerSessionsForUser(userId: string): Array<{
    sessionId: string;
    activeOrgId: string | null;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: string;
    revokedAt: string | null;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT session_id, active_org_id, user_agent, ip_address, expires_at, revoked_at, created_at
         FROM customer_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`
      )
      .all(userId) as any[];
    return rows.map((r) => ({
      sessionId: r.session_id,
      activeOrgId: r.active_org_id ?? null,
      userAgent: r.user_agent ?? null,
      ipAddress: r.ip_address ?? null,
      expiresAt: r.expires_at,
      revokedAt: r.revoked_at ?? null,
      createdAt: r.created_at,
    }));
  }

  revokeCustomerSessionById(sessionId: string, userId: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        'UPDATE customer_sessions SET revoked_at = ? WHERE session_id = ? AND user_id = ? AND revoked_at IS NULL'
      )
      .run(now, sessionId, userId);
    return res.changes > 0;
  }

  revokeAllCustomerSessionsForUser(userId: string, exceptSessionId?: string): number {
    const now = new Date().toISOString();
    if (exceptSessionId) {
      const res = this.db
        .prepare(
          'UPDATE customer_sessions SET revoked_at = ? WHERE user_id = ? AND session_id != ? AND revoked_at IS NULL'
        )
        .run(now, userId, exceptSessionId);
      return Number(res.changes);
    }
    const res = this.db
      .prepare('UPDATE customer_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, userId);
    return Number(res.changes);
  }

  createOrganizationWithOwner(record: {
    orgId: string;
    name: string;
    slug: string;
    ownerUserId: string;
    productIntent?: 'agents' | 'models' | null;
    createdAt?: string;
  }): void {
    const now = record.createdAt ?? new Date().toISOString();
    const normalizedIntent: 'agents' | 'models' | null =
      record.productIntent === 'agents' || record.productIntent === 'models'
        ? record.productIntent
        : null;
    this.db
      .prepare(
        'INSERT INTO organizations (org_id, name, slug, owner_user_id, product_intent, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        record.orgId,
        record.name.trim(),
        record.slug,
        record.ownerUserId,
        normalizedIntent,
        now
      );
    this.db
      .prepare(
        'INSERT INTO organization_members (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)'
      )
      .run(record.orgId, record.ownerUserId, 'owner', now);
  }

  getOrganization(orgId: string): {
    orgId: string;
    name: string;
    slug: string;
    ownerUserId: string;
    productIntent: 'agents' | 'models' | null;
    firstRetrievalAt: string | null;
    createdAt: string;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM organizations WHERE org_id = ?')
      .get(orgId) as any;
    if (!row) return null;
    return {
      orgId: row.org_id,
      name: row.name,
      slug: row.slug,
      ownerUserId: row.owner_user_id,
      productIntent: row.product_intent === 'agents' || row.product_intent === 'models' ? row.product_intent : null,
      firstRetrievalAt: row.first_retrieval_at ?? null,
      createdAt: row.created_at,
    };
  }

  recordOrganizationFirstRetrieval(orgId: string, timestampIso: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE organizations
         SET first_retrieval_at = ?
         WHERE org_id = ? AND first_retrieval_at IS NULL`
      )
      .run(timestampIso, orgId);
    return res.changes > 0;
  }

  getActivationSummary(): {
    totalOrganizations: number;
    activatedOrganizations: number;
    activationRatePct: number;
    medianTimeToFirstRetrievalSeconds: number | null;
    recentOrganizations: Array<{
      orgId: string;
      name: string;
      slug: string;
      productIntent: 'agents' | 'models' | null;
      createdAt: string;
      firstRetrievalAt: string | null;
      timeToFirstRetrievalSeconds: number | null;
    }>;
  } {
    const rows = this.db
      .prepare(
        `SELECT org_id, name, slug, product_intent, created_at, first_retrieval_at
         FROM organizations
         ORDER BY created_at DESC`
      )
      .all() as Array<{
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

  listOrganizationsForUser(userId: string): Array<{
    orgId: string;
    name: string;
    slug: string;
    role: string;
    productIntent: 'agents' | 'models' | null;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT o.org_id, o.name, o.slug, m.role, o.product_intent, o.created_at
         FROM organizations o
         JOIN organization_members m ON m.org_id = o.org_id
         WHERE m.user_id = ?
         ORDER BY o.created_at ASC`
      )
      .all(userId) as any[];
    return rows.map((r) => ({
      orgId: r.org_id,
      name: r.name,
      slug: r.slug,
      role: r.role,
      productIntent: r.product_intent === 'agents' || r.product_intent === 'models' ? r.product_intent : null,
      createdAt: r.created_at,
    }));
  }

  getOrganizationMember(orgId: string, userId: string): {orgId: string; userId: string; role: string} | null {
    const row = this.db.prepare('SELECT * FROM organization_members WHERE org_id = ? AND user_id = ?').get(orgId, userId) as any;
    return row ? {orgId: row.org_id, userId: row.user_id, role: row.role} : null;
  }

  upsertOrganizationMember(orgId: string, userId: string, role: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO organization_members (org_id, user_id, role, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role`
      )
      .run(orgId, userId, role, now);
  }

  removeOrganizationMember(orgId: string, userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM organization_members WHERE org_id = ? AND user_id = ?')
      .run(orgId, userId);
    return Number(res.changes) > 0;
  }

  cleanupExpiredAuthState(options?: {
    revokedSessionRetentionDays?: number;
    usedTokenRetentionDays?: number;
    nowIso?: string;
  }): {deletedTokens: number; deletedSessions: number} {
    const nowMs = options?.nowIso ? Date.parse(options.nowIso) : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const revokedDays = Math.max(1, options?.revokedSessionRetentionDays ?? 7);
    const usedTokenDays = Math.max(1, options?.usedTokenRetentionDays ?? 1);
    const revokedCutoffIso = new Date(nowMs - revokedDays * 86_400_000).toISOString();
    const usedTokenCutoffIso = new Date(nowMs - usedTokenDays * 86_400_000).toISOString();

    return this.runInTransaction(() => {
      const tokRes = this.db
        .prepare(
          `DELETE FROM auth_tokens
           WHERE expires_at <= ?
              OR (used_at IS NOT NULL AND used_at <= ?)`
        )
        .run(nowIso, usedTokenCutoffIso);

      const sessRes = this.db
        .prepare(
          `DELETE FROM customer_sessions
           WHERE expires_at <= ?
              OR (revoked_at IS NOT NULL AND revoked_at <= ?)`
        )
        .run(nowIso, revokedCutoffIso);

      return {
        deletedTokens: Number(tokRes.changes),
        deletedSessions: Number(sessRes.changes),
      };
    });
  }

  getTableForeignKeys(tableName: string): Array<Record<string, unknown>> {
    const allowedTables = new Set([
      'organizations',
      'organization_members',
      'projects',
      'customer_sessions',
      'auth_tokens',
      'subscriptions',
      'invoices',
      'api_keys',
      'audit_logs',
    ]);
    if (!allowedTables.has(tableName)) {
      throw new Error(`Unsupported table name for foreign key inspection: ${tableName}`);
    }
    return this.db.prepare(`PRAGMA foreign_key_list(${tableName})`).all() as Array<
      Record<string, unknown>
    >;
  }

  updateSubscriptionMonthlyLimit(orgId: string, monthlyRequestLimit: number): boolean {
    const res = this.db
      .prepare('UPDATE subscriptions SET monthly_request_limit = ? WHERE org_id = ?')
      .run(monthlyRequestLimit, orgId);
    return Number(res.changes) > 0;
  }

  listRetrievalHistoryForTenant(
    tenantId: string,
    limit = 25,
    projectId?: string
  ): Array<{
    requestId: string;
    url: string;
    layer: string;
    cacheStatus: string;
    latencyMs: number;
    qualityScore: number;
    timestamp: string;
  }> {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows = projectId
      ? (this.db
          .prepare(
            'SELECT request_id, hostname, url, layer, cache_status, latency_ms, quality_score, timestamp FROM retrieval_history WHERE tenant_id = ? AND project_id = ? ORDER BY timestamp DESC LIMIT ?'
          )
          .all(tenantId, projectId, safeLimit) as any[])
      : (this.db
          .prepare(
            'SELECT request_id, hostname, url, layer, cache_status, latency_ms, quality_score, timestamp FROM retrieval_history WHERE tenant_id = ? ORDER BY timestamp DESC LIMIT ?'
          )
          .all(tenantId, safeLimit) as any[]);
    return rows.map((r) => ({
      requestId: r.request_id,
      url: r.url || `https://${r.hostname}/`,
      layer: r.layer,
      cacheStatus: r.cache_status,
      latencyMs: Number(r.latency_ms ?? 0),
      qualityScore: Number(r.quality_score ?? 0),
      timestamp: r.timestamp,
    }));
  }

  updateOrganizationName(orgId: string, name: string): boolean {
    const res = this.db
      .prepare('UPDATE organizations SET name = ? WHERE org_id = ?')
      .run(name.trim(), orgId);
    return res.changes > 0;
  }

  createProject(record: {
    projectId: string;
    orgId: string;
    name: string;
    environment: 'development' | 'production';
    createdByUserId?: string | null;
    createdAt?: string;
  }): {
    projectId: string;
    orgId: string;
    name: string;
    environment: 'development' | 'production';
    createdAt: string;
    updatedAt: string;
  } {
    const now = record.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO projects (project_id, org_id, name, environment, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.projectId,
        record.orgId,
        record.name.trim(),
        record.environment,
        record.createdByUserId ?? null,
        now,
        now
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

  getProject(projectId: string): {
    projectId: string;
    orgId: string;
    name: string;
    environment: 'development' | 'production';
    createdAt: string;
    updatedAt: string;
  } | null {
    const row = this.db
      .prepare('SELECT * FROM projects WHERE project_id = ?')
      .get(projectId) as any;
    if (!row) return null;
    return {
      projectId: row.project_id,
      orgId: row.org_id,
      name: row.name,
      environment: row.environment === 'production' ? 'production' : 'development',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listProjectsForOrg(orgId: string): Array<{
    projectId: string;
    orgId: string;
    name: string;
    environment: 'development' | 'production';
    createdAt: string;
    updatedAt: string;
    keyCount: number;
    requestCount: number;
    costUnitsSum: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM api_keys k WHERE k.project_id = p.project_id AND k.is_revoked = 0) AS key_count,
          (SELECT COUNT(*) FROM retrieval_history h WHERE h.project_id = p.project_id) AS req_count,
          (SELECT COALESCE(SUM(h.cost_units), 0) FROM retrieval_history h WHERE h.project_id = p.project_id) AS cost_sum
         FROM projects p
         WHERE p.org_id = ?
         ORDER BY p.created_at DESC`
      )
      .all(orgId) as any[];
    return rows.map((r) => ({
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

  updateProject(
    projectId: string,
    orgId: string,
    updates: {name?: string; environment?: 'development' | 'production'}
  ): boolean {
    const now = new Date().toISOString();
    const parts: string[] = ['updated_at = ?'];
    const params: any[] = [now];
    if (updates.name !== undefined) {
      parts.push('name = ?');
      params.push(updates.name.trim());
    }
    if (updates.environment !== undefined) {
      parts.push('environment = ?');
      params.push(updates.environment);
    }
    params.push(projectId, orgId);
    const res = this.db
      .prepare(`UPDATE projects SET ${parts.join(', ')} WHERE project_id = ? AND org_id = ?`)
      .run(...params);
    return res.changes > 0;
  }

  countProjectsForOrg(orgId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM projects WHERE org_id = ?')
      .get(orgId) as {cnt?: number} | undefined;
    return Number(row?.cnt ?? 0);
  }

  queryRetrievalHistory(input: {
    tenantId: string;
    projectId?: string;
    status?: string;
    layer?: string;
    cacheStatus?: string;
    domain?: string;
    search?: string;
    errorType?: string;
    fromIso?: string;
    toIso?: string;
    limit?: number;
    offset?: number;
  }): {
    items: Array<{
      requestId: string;
      traceId: string;
      projectId: string | null;
      apiKeyId: string | null;
      hostname: string;
      url: string;
      policy: string | null;
      httpStatus: number | null;
      resultStatus: string;
      errorCode: string | null;
      errorMessage: string | null;
      layer: string;
      cacheStatus: string;
      latencyMs: number;
      qualityScore: number;
      retryCount: number;
      browserExecuted: boolean;
      failed: boolean;
      costUnits: number;
      estimatedCostPer1k: string;
      timestamp: string;
    }>;
    total: number;
  } {
    const clauses: string[] = ['tenant_id = ?'];
    const params: Array<string | number> = [input.tenantId];

    if (input.projectId) {
      clauses.push('project_id = ?');
      params.push(input.projectId);
    }
    if (input.status === 'success') {
      clauses.push('failed = 0');
    } else if (input.status === 'failed') {
      clauses.push('failed = 1');
    } else if (input.status && input.status !== 'all') {
      clauses.push('result_status = ?');
      params.push(input.status);
    }
    if (input.layer && input.layer !== 'all') {
      clauses.push('layer = ?');
      params.push(input.layer);
    }
    if (input.cacheStatus && input.cacheStatus !== 'all') {
      clauses.push('cache_status = ?');
      params.push(input.cacheStatus);
    }
    if (input.domain) {
      clauses.push('lower(hostname) LIKE ?');
      params.push(`%${input.domain.trim().toLowerCase()}%`);
    }
    if (input.errorType && input.errorType !== 'all') {
      clauses.push('error_code = ?');
      params.push(input.errorType);
    }
    if (input.search) {
      const q = `%${input.search.trim().toLowerCase()}%`;
      clauses.push('(lower(request_id) LIKE ? OR lower(hostname) LIKE ? OR lower(COALESCE(url, \'\')) LIKE ?)');
      params.push(q, q, q);
    }
    if (input.fromIso) {
      clauses.push('timestamp >= ?');
      params.push(input.fromIso);
    }
    if (input.toIso) {
      clauses.push('timestamp <= ?');
      params.push(input.toIso);
    }

    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM retrieval_history ${whereSql}`)
      .get(...params) as {cnt?: number} | undefined;
    const total = Number(totalRow?.cnt ?? 0);

    const limit = Math.max(1, Math.min(100, input.limit ?? 25));
    const offset = Math.max(0, input.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT request_id, trace_id, project_id, api_key_id, hostname, url, policy, http_status,
                result_status, error_code, error_message, layer, cache_status, latency_ms, quality_score,
                retry_count, browser_executed, failed, cost_units, estimated_cost_per_1k, timestamp
         FROM retrieval_history ${whereSql}
         ORDER BY timestamp DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as any[];

    return {
      total,
      items: rows.map((r) => ({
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

  getRetrievalDetail(tenantId: string, requestId: string): {
    requestId: string;
    traceId: string;
    tenantId: string;
    projectId: string | null;
    apiKeyId: string | null;
    hostname: string;
    url: string;
    policy: string | null;
    httpStatus: number | null;
    resultStatus: string;
    errorCode: string | null;
    errorMessage: string | null;
    layer: string;
    cacheStatus: string;
    latencyMs: number;
    qualityScore: number;
    retryCount: number;
    browserExecuted: boolean;
    failed: boolean;
    costUnits: number;
    estimatedCostPer1k: string;
    contentType: string | null;
    steps: unknown[];
    decision: Record<string, unknown> | null;
    markdownPreview: string | null;
    timestamp: string;
  } | null {
    const r = this.db
      .prepare('SELECT * FROM retrieval_history WHERE request_id = ? AND tenant_id = ?')
      .get(requestId, tenantId) as any;
    if (!r) return null;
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

  getRetrievalTrace(
    requestId: string,
    opts: {
      tenantId: string;
      orgId?: string | null;
      projectId?: string | null;
    }
  ): ReturnType<PersistentDatabase['getRetrievalDetail']> {
    const org = opts.orgId ?? opts.tenantId;
    const r = this.db
      .prepare(
        'SELECT * FROM retrieval_history WHERE request_id = ? AND (tenant_id = ? OR tenant_id = ?)'
      )
      .get(requestId, opts.tenantId, org) as any;
    if (!r) return null;
    if (opts.projectId && r.project_id !== opts.projectId) {
      return null;
    }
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

  getOverviewAndAnalytics(
    tenantId: string,
    opts: {projectId?: string; days?: number} = {}
  ): {
    days: number;
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    successRatePct: number;
    cacheHits: number;
    cacheHitRatePct: number;
    browserExecutions: number;
    browserEscalationRatePct: number;
    avgLatencyMs: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    avgQualityScore: number;
    costUnitsTotal: number;
    layerDistribution: Array<{layer: string; count: number; avgLatencyMs: number; pct: number}>;
    domainBreakdown: Array<{hostname: string; requests: number; failures: number; avgLatencyMs: number; cacheHits: number}>;
    dailySeries: Array<{
      date: string;
      requests: number;
      failed: number;
      cacheHits: number;
      browserExecutions: number;
      avgLatencyMs: number;
      costUnits: number;
    }>;
  } {
    const days = Math.max(1, Math.min(90, opts.days ?? 30));
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const clauses = ['tenant_id = ?', 'timestamp >= ?'];
    const params: any[] = [tenantId, cutoff];
    if (opts.projectId) {
      clauses.push('project_id = ?');
      params.push(opts.projectId);
    }
    const whereSql = `WHERE ${clauses.join(' AND ')}`;

    const rows = this.db
      .prepare(
        `SELECT hostname, layer, cache_status, latency_ms, quality_score, browser_executed, failed, cost_units, timestamp
         FROM retrieval_history ${whereSql} ORDER BY timestamp ASC`
      )
      .all(...params) as any[];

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
    const dailyMap = new Map<string, {
      requests: number;
      failed: number;
      cacheHits: number;
      browserExecutions: number;
      latencySum: number;
      costUnits: number;
    }>();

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

  getSubscription(orgId: string): {
    orgId: string;
    planCode: string;
    status: string;
    provider: string | null;
    providerCustomerId: string | null;
    providerSubscriptionId: string | null;
    monthlyRequestLimit: number;
    monthlyCreditLimit: number;
    maxProjects: number;
    maxApiKeys: number;
    retentionDays: number;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    updatedAt: string;
  } | null {
    const row = this.db.prepare('SELECT * FROM subscriptions WHERE org_id = ?').get(orgId) as any;
    if (!row) return null;
    return {
      orgId: row.org_id,
      planCode: row.plan_code,
      status: row.status,
      provider: row.provider ?? null,
      providerCustomerId: row.provider_customer_id ?? null,
      providerSubscriptionId: row.provider_subscription_id ?? null,
      monthlyRequestLimit: Number(row.monthly_request_limit),
      monthlyCreditLimit: Number(row.monthly_credit_limit),
      maxProjects: Number(row.max_projects),
      maxApiKeys: Number(row.max_api_keys),
      retentionDays: Number(row.retention_days),
      currentPeriodStart: row.current_period_start,
      currentPeriodEnd: row.current_period_end,
      cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
      updatedAt: row.updated_at,
    };
  }

  upsertSubscription(record: {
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
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO subscriptions (
          org_id, plan_code, status, provider, provider_customer_id, provider_subscription_id,
          monthly_request_limit, monthly_credit_limit, max_projects, max_api_keys, retention_days,
          current_period_start, current_period_end, cancel_at_period_end, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        now
      );
  }

  getMonthlyUsageSummary(tenantId: string, periodStartIso: string): {
    requestsCount: number;
    cacheHitsCount: number;
    costUnitsSum: number;
    failedCount: number;
  } {
    const startDay = periodStartIso.slice(0, 10);
    const row = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(requests_count), 0) AS reqs,
          COALESCE(SUM(cache_hits_count), 0) AS hits,
          COALESCE(SUM(cost_units_sum), 0) AS units,
          COALESCE(SUM(failed_count), 0) AS failed
         FROM usage_statistics WHERE tenant_id = ? AND date >= ?`
      )
      .get(tenantId, startDay) as any;
    return {
      requestsCount: Number(row?.reqs ?? 0),
      cacheHitsCount: Number(row?.hits ?? 0),
      costUnitsSum: Number(row?.units ?? 0),
      failedCount: Number(row?.failed ?? 0),
    };
  }

  saveInvoice(record: {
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
  }): void {
    const now = record.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO invoices (
          invoice_id, org_id, plan_code, amount_cents, currency, status,
          period_start, period_end, external_invoice_id, external_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        now
      );
  }

  listInvoicesForOrg(orgId: string): Array<{
    invoiceId: string;
    planCode: string;
    amountCents: number;
    currency: string;
    status: string;
    periodStart: string;
    periodEnd: string;
    externalUrl: string | null;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare('SELECT * FROM invoices WHERE org_id = ? ORDER BY created_at DESC LIMIT 24')
      .all(orgId) as any[];
    return rows.map((r) => ({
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

  recordWebhookEventOnce(
    eventId: string,
    provider: string,
    eventType: string,
    payloadHash: string
  ): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO webhook_events (event_id, provider, event_type, payload_hash, processed_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(eventId, provider, eventType, payloadHash, now);
    return res.changes > 0;
  }

  recordAuditLog(record: {
    auditId: string;
    orgId?: string | null;
    userId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
    createdAt?: string;
  }): void {
    const now = record.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO audit_logs (audit_id, org_id, user_id, action, resource_type, resource_id, metadata_json, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.auditId,
        record.orgId ?? null,
        record.userId ?? null,
        record.action,
        record.resourceType,
        record.resourceId ?? null,
        JSON.stringify(record.metadata ?? {}),
        record.ipAddress ?? null,
        now
      );
  }

  listAuditLogsForOrg(orgId: string, limit = 50): Array<{
    auditId: string;
    userId: string | null;
    action: string;
    resourceType: string;
    resourceId: string | null;
    metadata: Record<string, unknown>;
    ipAddress: string | null;
    createdAt: string;
  }> {
    const rows = this.db
      .prepare('SELECT * FROM audit_logs WHERE org_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(orgId, Math.max(1, Math.min(200, limit))) as any[];
    return rows.map((r) => ({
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

  saveBetaFeedback(record: {
    feedbackId: string;
    orgId?: string | null;
    userId?: string | null;
    category: string;
    message: string;
    url?: string | null;
  }): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO beta_feedback (feedback_id, org_id, user_id, category, message, url, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.feedbackId,
      record.orgId ?? null,
      record.userId ?? null,
      record.category,
      record.message,
      record.url ?? null,
      now
    );
  }

  // GHOST Field Memory
  upsertGhostField(
    input: GhostFieldUpsertInput
  ): {written: boolean; changed: boolean; fieldId: string} {
    const projectScope = input.projectId ?? '';
    return this.runInTransaction(() => {
      const existing = this.db
        .prepare(
          `SELECT field_id, content_hash, confidence, verified, value_text
           FROM ghost_fields WHERE tenant_id = ? AND project_scope = ? AND url = ? AND field_name = ?`
        )
        .get(input.tenantId, projectScope, input.url, input.fieldName) as
        | {
            field_id: string;
            content_hash: string;
            confidence: number;
            verified: number;
            value_text: string;
          }
        | undefined;

      if (existing) {
        if (
          Boolean(existing.verified) &&
          existing.confidence > input.confidence &&
          existing.content_hash !== input.contentHash
        ) {
          this.db
            .prepare(
              `UPDATE ghost_fields SET fetch_count = fetch_count + 1, last_verified_at = ? WHERE field_id = ?`
            )
            .run(input.observedAt, existing.field_id);
          return {written: false, changed: false, fieldId: existing.field_id};
        }

        const changed = existing.content_hash !== input.contentHash;
        if (changed) {
          this.db
            .prepare(
              `UPDATE ghost_fields SET
                project_id = ?, project_scope = ?, hostname = ?, entity_key = ?, value_text = ?, value_type = ?,
                content_hash = ?, confidence = ?, source_layer = ?, extraction_method = ?,
                verified = ?, last_verified_at = ?, last_changed_at = ?, fetch_count = fetch_count + 1,
                ttl_seconds = ?
              WHERE field_id = ?`
            )
            .run(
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
              existing.field_id
            );
          this.db
            .prepare(
              `INSERT INTO ghost_field_history
               (history_id, field_id, tenant_id, project_id, field_name, old_value_text, new_value_text,
                old_hash, new_hash, confidence, source_layer, request_id, observed_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              `gfh_${crypto.randomBytes(8).toString('hex')}`,
              existing.field_id,
              input.tenantId,
              input.projectId,
              input.fieldName,
              existing.value_text,
              input.valueText,
              existing.content_hash,
              input.contentHash,
              input.confidence,
              input.sourceLayer,
              input.requestId ?? null,
              input.observedAt
            );
        } else {
          this.db
            .prepare(
              `UPDATE ghost_fields SET
                fetch_count = fetch_count + 1, last_verified_at = ?, confidence = ?,
                source_layer = ?, extraction_method = ?, verified = ?, ttl_seconds = ?
              WHERE field_id = ?`
            )
            .run(
              input.observedAt,
              input.confidence,
              input.sourceLayer,
              input.extractionMethod,
              input.verified ? 1 : 0,
              input.ttlSeconds,
              existing.field_id
            );
        }
        return {written: true, changed, fieldId: existing.field_id};
      }

      const fieldId = `gf_${crypto.randomBytes(8).toString('hex')}`;
      this.db
        .prepare(
          `INSERT INTO ghost_fields
           (field_id, tenant_id, project_id, project_scope, hostname, url, entity_key, field_name,
            value_text, value_type, content_hash, confidence, source_layer, extraction_method,
            verified, first_seen_at, last_verified_at, last_changed_at, fetch_count, ttl_seconds)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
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
          input.ttlSeconds
        );
      this.db
        .prepare(
          `INSERT INTO ghost_field_history
           (history_id, field_id, tenant_id, project_id, field_name, old_value_text, new_value_text,
            old_hash, new_hash, confidence, source_layer, request_id, observed_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?)`
        )
        .run(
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
          input.observedAt
        );
      return {written: true, changed: true, fieldId};
    });
  }

  readGhostFieldsForUrl(
    tenantId: string,
    url: string,
    opts?: {projectId?: string | null; onlyFresh?: boolean}
  ): GhostFieldRecord[] {
    const hasProjectScope = opts !== undefined && 'projectId' in opts && opts.projectId !== undefined;
    const rows = hasProjectScope
      ? (this.db
          .prepare(
            `SELECT * FROM ghost_fields WHERE tenant_id = ? AND project_scope = ? AND url = ? ORDER BY field_name ASC`
          )
          .all(tenantId, opts.projectId ?? '', url) as any[])
      : (this.db
          .prepare(`SELECT * FROM ghost_fields WHERE tenant_id = ? AND url = ? ORDER BY field_name ASC`)
          .all(tenantId, url) as any[]);
    const now = Date.now();
    return rows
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
        confidence: r.confidence,
        sourceLayer: r.source_layer,
        extractionMethod: r.extraction_method,
        verified: Boolean(r.verified),
        firstSeenAt: r.first_seen_at,
        lastVerifiedAt: r.last_verified_at,
        lastChangedAt: r.last_changed_at,
        fetchCount: r.fetch_count,
        ttlSeconds: r.ttl_seconds,
      }));
  }

  getGhostFieldHistory(
    tenantId: string,
    fieldId: string,
    limit = 20,
    opts?: {projectId?: string | null}
  ): GhostFieldHistoryItem[] {
    const hasProjectScope = opts !== undefined && 'projectId' in opts && opts.projectId !== undefined;
    const rows = hasProjectScope
      ? (this.db
          .prepare(
            `SELECT h.* FROM ghost_field_history h
             LEFT JOIN ghost_fields f ON f.field_id = h.field_id
             WHERE h.tenant_id = ? AND h.field_id = ?
               AND COALESCE(h.project_id, f.project_id, '') = ?
             ORDER BY h.observed_at DESC LIMIT ?`
          )
          .all(tenantId, fieldId, opts.projectId ?? '', limit) as any[])
      : (this.db
          .prepare(
            `SELECT * FROM ghost_field_history WHERE tenant_id = ? AND field_id = ?
             ORDER BY observed_at DESC LIMIT ?`
          )
          .all(tenantId, fieldId, limit) as any[]);
    return rows.map((r) => ({
      historyId: r.history_id,
      fieldId: r.field_id,
      fieldName: r.field_name,
      oldValueText: r.old_value_text ?? null,
      newValueText: r.new_value_text,
      observedAt: r.observed_at,
      confidence: r.confidence,
      sourceLayer: r.source_layer,
    }));
  }

  async checkHealth(): Promise<{healthy: boolean; driver: string; details?: Record<string, unknown>}> {
    try {
      const start = Date.now();
      const row = this.db.prepare('SELECT 1 AS alive').get() as {alive?: number} | undefined;
      const latencyMs = Date.now() - start;
      let sizeBytes: number | undefined;
      if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
        sizeBytes = fs.statSync(this.dbPath).size;
      }
      return {
        healthy: Number(row?.alive) === 1,
        driver: 'sqlite',
        details: {
          latencyMs,
          dbPath: this.dbPath === ':memory:' ? ':memory:' : path.basename(this.dbPath),
          ...(sizeBytes !== undefined ? {sizeBytes} : {}),
        },
      };
    } catch (err) {
      return {
        healthy: false,
        driver: 'sqlite',
        details: {error: err instanceof Error ? err.message : 'Unknown SQLite error'},
      };
    }
  }

  backupTo(destinationPath: string): void {
    // VACUUM INTO produces a transactionally consistent copy that includes un-checkpointed WAL pages.
    this.db.prepare('VACUUM INTO ?').run(destinationPath);
  }

  /**
   * Exposes the active SQLite connection for co-located modules (e.g. Temporal Intelligence)
   * so they share one WAL journal, connection, and transaction boundary.
   */
  getSqliteConnection(): DatabaseSync {
    return this.db;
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

function mapApiKeyRow(r: any) {
  return {
    keyHash: r.key_hash,
    keyId: r.key_id || `key_${String(r.key_hash).slice(0, 16)}`,
    keyPrefix: r.key_prefix ?? null,
    tenantId: r.tenant_id,
    orgId: r.org_id ?? null,
    projectId: r.project_id ?? null,
    userId: r.user_id ?? null,
    environment: (r.environment === 'production' ? 'production' : 'development') as 'development' | 'production',
    label: r.label,
    isAdmin: Boolean(r.is_admin),
    isRevoked: Boolean(r.is_revoked),
    revokedAt: r.revoked_at ?? null,
    concurrencyLimit: r.concurrency_limit,
    scopes: normalizeScopes(r.scopes_json),
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at ?? null,
  };
}

function mapUserRow(r: any) {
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

const initialSqliteEnv = process.env.ORIGINZERO_SQLITE_PATH?.trim();
const initialSqlitePath = initialSqliteEnv
  ? initialSqliteEnv === ':memory:'
    ? ':memory:'
    : path.resolve(initialSqliteEnv)
  : DB_PATH;

export const persistentDb = new PersistentDatabase(initialSqlitePath);
