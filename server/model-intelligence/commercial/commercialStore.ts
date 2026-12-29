/**
 * OriginZero Phase 10 — Commercial Platform Dual-Driver Store (SQLite & PostgreSQL).
 *
 * Reuses existing organizations, users, projects, api_keys, retrieval_history,
 * mi_raw_artifacts, mi_knowledge_spaces, mi_connectors, mi_model_configs,
 * mi_model_usage, mi_evaluation_runs, mi_monitoring_rules, and audit_logs tables.
 *
 * Implements:
 *  - Configurable subscription plans & usage meters
 *  - Strictly idempotent usage event ingestion (UNIQUE(tenant_id, idempotency_key))
 *  - Transaction-serialized atomic quota & spending cap checks
 *  - Multi-category / project / provider aggregations
 *  - Draft vs finalized invoices, billing adjustments & payment events
 *  - Product analytics funnel events & live cross-phase onboarding metrics
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {
  CommercialError,
  type BillingAccountRecord,
  type BillingAdjustmentRecord,
  type BillingInterval,
  type CommercialInvoiceRecord,
  type CommercialPlanRecord,
  type CommercialSubscriptionRecord,
  type InvoiceLineItem,
  type InvoiceStatus,
  type PaymentEventRecord,
  type PaymentProviderId,
  type ProductAnalyticsEventRecord,
  type QuotaPolicyRecord,
  type SubscriptionItemRecord,
  type SubscriptionLifecycleStatus,
  type UsageAggregationRecord,
  type UsageCategory,
  type UsageEventInput,
  type UsageEventRecord,
  type UsageMeterRecord,
} from './types.ts';

export const SQLITE_COMMERCIAL_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_subscription_plans (
  plan_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  pricing_version TEXT NOT NULL DEFAULT 'v1',
  monthly_price_cents INTEGER,
  annual_price_cents INTEGER,
  included_requests INTEGER NOT NULL DEFAULT 10000,
  included_tokens INTEGER NOT NULL DEFAULT 250000,
  included_storage_bytes INTEGER NOT NULL DEFAULT 1073741824,
  max_projects INTEGER NOT NULL DEFAULT 3,
  max_api_keys INTEGER NOT NULL DEFAULT 10,
  max_connectors INTEGER NOT NULL DEFAULT 2,
  max_spaces INTEGER NOT NULL DEFAULT 3,
  max_eval_runs INTEGER NOT NULL DEFAULT 20,
  max_monitoring_rules INTEGER NOT NULL DEFAULT 5,
  max_watches INTEGER NOT NULL DEFAULT 5,
  max_watch_checks_per_day INTEGER NOT NULL DEFAULT 100,
  max_live_checks_per_day INTEGER NOT NULL DEFAULT 5,
  max_concurrency INTEGER NOT NULL DEFAULT 12,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  default_spending_limit_cents INTEGER,
  retention_days INTEGER NOT NULL DEFAULT 30,
  overage_json TEXT NOT NULL DEFAULT '{}',
  features_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_custom INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mi_billing_accounts (
  tenant_id TEXT PRIMARY KEY,
  billing_email TEXT,
  company_name TEXT,
  country_code TEXT NOT NULL DEFAULT 'US',
  tax_id TEXT,
  currency TEXT NOT NULL DEFAULT 'usd',
  preferred_provider TEXT NOT NULL DEFAULT 'stripe',
  provider_customer_id TEXT,
  monthly_spending_limit_cents INTEGER,
  soft_alert_threshold_pct INTEGER NOT NULL DEFAULT 80,
  allow_temporary_overage INTEGER NOT NULL DEFAULT 0,
  overage_grace_pct INTEGER NOT NULL DEFAULT 10,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mi_subscriptions (
  subscription_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE,
  plan_code TEXT NOT NULL,
  pricing_version TEXT NOT NULL DEFAULT 'v1',
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  status TEXT NOT NULL DEFAULT 'active',
  provider TEXT NOT NULL DEFAULT 'none',
  provider_subscription_id TEXT,
  trial_ends_at TEXT,
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  cancelled_at TEXT,
  suspended_at TEXT,
  expired_at TEXT,
  grace_until TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_subscriptions_status ON mi_subscriptions(status, current_period_end);

CREATE TABLE IF NOT EXISTS mi_subscription_items (
  item_id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES mi_subscriptions(subscription_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  item_code TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price_cents INTEGER NOT NULL DEFAULT 0,
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_sub_items_tenant ON mi_subscription_items(tenant_id, subscription_id);

CREATE TABLE IF NOT EXISTS mi_usage_meters (
  meter_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  usage_category TEXT NOT NULL,
  unit TEXT NOT NULL,
  aggregation_type TEXT NOT NULL DEFAULT 'sum',
  default_unit_price_cents REAL NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mi_usage_events (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  api_key_id TEXT,
  usage_category TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  meter_code TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price_cents REAL NOT NULL DEFAULT 0,
  rated_cost_cents REAL NOT NULL DEFAULT 0,
  pricing_version TEXT NOT NULL DEFAULT 'v1',
  idempotency_key TEXT NOT NULL,
  period_key TEXT NOT NULL,
  provider_name TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_usage_events_idemp ON mi_usage_events(tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_mi_usage_events_period ON mi_usage_events(tenant_id, period_key, usage_category, occurred_at DESC);

CREATE TABLE IF NOT EXISTS mi_usage_aggregations (
  aggregation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  period_key TEXT NOT NULL,
  usage_category TEXT NOT NULL,
  provider_name TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL,
  total_quantity REAL NOT NULL DEFAULT 0,
  estimated_cost_cents REAL NOT NULL DEFAULT 0,
  event_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_usage_agg_key ON mi_usage_aggregations(tenant_id, project_id, period_key, usage_category, provider_name);

CREATE TABLE IF NOT EXISTS mi_quota_policies (
  policy_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE,
  monthly_request_limit INTEGER,
  monthly_token_limit INTEGER,
  storage_limit_bytes INTEGER,
  max_concurrent_requests INTEGER,
  max_connectors INTEGER,
  max_eval_runs INTEGER,
  max_spaces INTEGER,
  max_monitoring_rules INTEGER,
  monthly_spending_limit_cents INTEGER,
  soft_warning_pct INTEGER NOT NULL DEFAULT 80,
  allow_overage INTEGER NOT NULL DEFAULT 0,
  overage_grace_pct INTEGER NOT NULL DEFAULT 10,
  override_reason TEXT,
  updated_by_user_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mi_invoices (
  invoice_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  subscription_id TEXT,
  plan_code TEXT NOT NULL,
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  currency TEXT NOT NULL DEFAULT 'usd',
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  usage_charges_cents INTEGER NOT NULL DEFAULT 0,
  adjustments_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  amount_paid_cents INTEGER NOT NULL DEFAULT 0,
  amount_refunded_cents INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'none',
  external_invoice_id TEXT,
  hosted_url TEXT,
  line_items_json TEXT NOT NULL DEFAULT '[]',
  finalized_at TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_invoices_tenant ON mi_invoices(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_payment_events (
  payment_event_id TEXT PRIMARY KEY,
  tenant_id TEXT,
  invoice_id TEXT,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  failure_code TEXT,
  failure_reason TEXT,
  payload_hash TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_payment_events_dedup ON mi_payment_events(provider, external_event_id);
CREATE INDEX IF NOT EXISTS idx_mi_payment_events_tenant ON mi_payment_events(tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_billing_adjustments (
  adjustment_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  invoice_id TEXT,
  adjustment_type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  reason TEXT NOT NULL,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_billing_adj_tenant ON mi_billing_adjustments(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_product_analytics_events (
  analytics_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT,
  project_id TEXT,
  event_name TEXT NOT NULL,
  milestone_step TEXT,
  properties_json TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_prod_analytics_tenant ON mi_product_analytics_events(tenant_id, event_name, occurred_at DESC);
`;

const DEFAULT_PLANS_SEED: Array<Omit<CommercialPlanRecord, 'createdAt' | 'updatedAt' | 'isInitialTierTemplate' | 'updatedByUserId'>> = [
  {
    planCode: 'FREE',
    displayName: 'Free',
    description: 'Initial sandbox product tier template for evaluation and first integration.',
    pricingVersion: 'v1',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    includedRequests: 10_000,
    includedTokens: 250_000,
    includedStorageBytes: 512 * 1024 * 1024,
    maxProjects: 3,
    maxApiKeys: 10,
    maxConnectors: 2,
    maxSpaces: 3,
    maxEvalRuns: 20,
    maxMonitoringRules: 5,
    maxWatches: 5,
    maxWatchChecksPerDay: 100,
    maxLiveChecksPerDay: 5,
    maxConcurrency: 12,
    rateLimitPerMin: 120,
    defaultSpendingLimitCents: null,
    retentionDays: 30,
    overage: {note: 'Configurable initial tier template'},
    features: [
      '10,000 API & retrieval requests / mo',
      '250,000 metered AI tokens / mo',
      '512 MB Raw Vault storage',
      '2 external connectors · 3 Knowledge Spaces',
      '20 model evaluation runs · 5 monitoring rules',
    ],
    sortOrder: 1,
    isCustom: false,
    isActive: true,
  },
  {
    planCode: 'DEVELOPER',
    displayName: 'Developer',
    description: 'Configurable entry developer tier template for growing agent builders.',
    pricingVersion: 'v1',
    monthlyPriceCents: 2900,
    annualPriceCents: 29000,
    includedRequests: 75_000,
    includedTokens: 2_000_000,
    includedStorageBytes: 5 * 1024 * 1024 * 1024,
    maxProjects: 8,
    maxApiKeys: 25,
    maxConnectors: 5,
    maxSpaces: 10,
    maxEvalRuns: 100,
    maxMonitoringRules: 15,
    maxWatches: 25,
    maxWatchChecksPerDay: 1000,
    maxLiveChecksPerDay: 50,
    maxConcurrency: 20,
    rateLimitPerMin: 360,
    defaultSpendingLimitCents: 10000,
    retentionDays: 60,
    overage: {requestPer1kCents: 40, tokenPer1mCents: 150, storagePerGbMonthCents: 100},
    features: [
      '75,000 API & retrieval requests / mo',
      '2M metered tokens · 5 GB Raw Vault storage',
      '5 connectors · 10 Knowledge Spaces',
      '100 evaluation runs · 15 monitoring rules',
      'Usage overage & spending cap controls',
    ],
    sortOrder: 2,
    isCustom: false,
    isActive: true,
  },
  {
    planCode: 'PRO',
    displayName: 'Pro',
    description: 'Configurable production tier template for teams running continuous retrieval & AI workspaces.',
    pricingVersion: 'v1',
    monthlyPriceCents: 7900,
    annualPriceCents: 79000,
    includedRequests: 250_000,
    includedTokens: 10_000_000,
    includedStorageBytes: 25 * 1024 * 1024 * 1024,
    maxProjects: 20,
    maxApiKeys: 60,
    maxConnectors: 15,
    maxSpaces: 30,
    maxEvalRuns: 500,
    maxMonitoringRules: 50,
    maxWatches: 100,
    maxWatchChecksPerDay: 5000,
    maxLiveChecksPerDay: 250,
    maxConcurrency: 32,
    rateLimitPerMin: 900,
    defaultSpendingLimitCents: 50000,
    retentionDays: 90,
    overage: {requestPer1kCents: 30, tokenPer1mCents: 120, storagePerGbMonthCents: 80},
    features: [
      '250,000 API & retrieval requests / mo',
      '10M metered tokens · 25 GB Raw Vault storage',
      '15 connectors · 30 Knowledge Spaces',
      '500 evaluation runs · 50 monitoring rules',
      'Hybrid retrieval + Temporal & ModelOps',
    ],
    sortOrder: 3,
    isCustom: false,
    isActive: true,
  },
  {
    planCode: 'BUSINESS',
    displayName: 'Business',
    description: 'Configurable multi-team tier template for high-concurrency operations & connectors.',
    pricingVersion: 'v1',
    monthlyPriceCents: 24900,
    annualPriceCents: 249000,
    includedRequests: 1_500_000,
    includedTokens: 50_000_000,
    includedStorageBytes: 150 * 1024 * 1024 * 1024,
    maxProjects: 60,
    maxApiKeys: 200,
    maxConnectors: 50,
    maxSpaces: 100,
    maxEvalRuns: 2500,
    maxMonitoringRules: 200,
    maxWatches: 500,
    maxWatchChecksPerDay: 25000,
    maxLiveChecksPerDay: 1500,
    maxConcurrency: 64,
    rateLimitPerMin: 2400,
    defaultSpendingLimitCents: 200000,
    retentionDays: 180,
    overage: {requestPer1kCents: 20, tokenPer1mCents: 90, storagePerGbMonthCents: 60},
    features: [
      '1.5M API & retrieval requests / mo',
      '50M metered tokens · 150 GB Raw Vault storage',
      '50 connectors · 100 Knowledge Spaces',
      '2,500 evaluation runs · 200 monitoring rules',
      'Multi-region invoice & priority concurrency',
    ],
    sortOrder: 4,
    isCustom: false,
    isActive: true,
  },
  {
    planCode: 'ENTERPRISE',
    displayName: 'Enterprise',
    description: 'Custom enterprise agreement with configurable limits, overrides, and invoicing.',
    pricingVersion: 'v1',
    monthlyPriceCents: null,
    annualPriceCents: null,
    includedRequests: 25_000_000,
    includedTokens: 500_000_000,
    includedStorageBytes: 2 * 1024 * 1024 * 1024 * 1024,
    maxProjects: 500,
    maxApiKeys: 2000,
    maxConnectors: 500,
    maxSpaces: 1000,
    maxEvalRuns: 50000,
    maxMonitoringRules: 2000,
    maxWatches: 5000,
    maxWatchChecksPerDay: 250000,
    maxLiveChecksPerDay: 25000,
    maxConcurrency: 128,
    rateLimitPerMin: 10000,
    defaultSpendingLimitCents: null,
    retentionDays: 365,
    overage: {note: 'Custom enterprise contract pricing'},
    features: [
      'Custom contract & purchase order invoicing',
      'Configurable quota & spending overrides',
      'Private VPC / PostgreSQL + Valkey topology',
      'Unlimited audit trail & dedicated support SLA',
    ],
    sortOrder: 5,
    isCustom: true,
    isActive: true,
  },
];

const DEFAULT_METERS_SEED: Array<Omit<UsageMeterRecord, 'createdAt'>> = [
  {meterCode: 'api_request', displayName: 'API Requests', usageCategory: 'api_request', unit: 'requests', aggregationType: 'count', defaultUnitPriceCents: 0.04, description: 'Authenticated API requests routed through OriginZero.', isActive: true},
  {meterCode: 'web_retrieval', displayName: 'Web Retrieval Units', usageCategory: 'web_retrieval', unit: 'credits', aggregationType: 'sum', defaultUnitPriceCents: 0.1, description: 'Weighted web retrieval credits across GHOST/LITE/EDGE/LIVE.', isActive: true},
  {meterCode: 'workspace_request', displayName: 'AI Workspace Requests', usageCategory: 'workspace_request', unit: 'requests', aggregationType: 'count', defaultUnitPriceCents: 0.5, description: 'Grounded AI Workspace turns with citation verification.', isActive: true},
  {meterCode: 'model_inference', displayName: 'Model Inference Calls', usageCategory: 'model_inference', unit: 'calls', aggregationType: 'count', defaultUnitPriceCents: 0.25, description: 'BYOM gateway inference executions.', isActive: true},
  {meterCode: 'tokens_input', displayName: 'Input Tokens', usageCategory: 'tokens_input', unit: 'tokens', aggregationType: 'sum', defaultUnitPriceCents: 0.0001, description: 'Prompt & retrieved context tokens processed.', isActive: true},
  {meterCode: 'tokens_output', displayName: 'Output Tokens', usageCategory: 'tokens_output', unit: 'tokens', aggregationType: 'sum', defaultUnitPriceCents: 0.0003, description: 'Model completion tokens generated.', isActive: true},
  {meterCode: 'connector_sync', displayName: 'Connector Sync Runs', usageCategory: 'connector_sync', unit: 'syncs', aggregationType: 'count', defaultUnitPriceCents: 2.0, description: 'External connector discovery and incremental sync operations.', isActive: true},
  {meterCode: 'document_ingestion', displayName: 'Document Ingestions', usageCategory: 'document_ingestion', unit: 'documents', aggregationType: 'count', defaultUnitPriceCents: 0.5, description: 'Documents stored in Raw Vault and indexed into Knowledge Spaces.', isActive: true},
  {meterCode: 'storage_bytes', displayName: 'Storage Consumption', usageCategory: 'storage_bytes', unit: 'bytes', aggregationType: 'max', defaultUnitPriceCents: 0, description: 'Active Raw Vault and versioned artifact storage footprint.', isActive: true},
  {meterCode: 'dataset_generation', displayName: 'Dataset Generation', usageCategory: 'dataset_generation', unit: 'records', aggregationType: 'sum', defaultUnitPriceCents: 0.05, description: 'Training & evaluation dataset records synthesized.', isActive: true},
  {meterCode: 'model_evaluation', displayName: 'Model Evaluation Runs', usageCategory: 'model_evaluation', unit: 'runs', aggregationType: 'count', defaultUnitPriceCents: 5.0, description: 'Model evaluation suite executions.', isActive: true},
  {meterCode: 'monitoring_operation', displayName: 'Monitoring Operations', usageCategory: 'monitoring_operation', unit: 'checks', aggregationType: 'count', defaultUnitPriceCents: 1.0, description: 'Continuous ModelOps monitoring rules and drift checks.', isActive: true},
  {meterCode: 'fine_tuning', displayName: 'Fine-Tuning Jobs', usageCategory: 'fine_tuning', unit: 'jobs', aggregationType: 'count', defaultUnitPriceCents: 10.0, description: 'Provider fine-tuning jobs launched from approved Training Studio datasets.', isActive: true},
  {meterCode: 'watch_check', displayName: 'Fact Watch Checks', usageCategory: 'watch_check', unit: 'checks', aggregationType: 'count', defaultUnitPriceCents: 0.02, description: 'Scheduled or piggybacked source freshness checks across conditional HTTP/hash/LIVE tiers.', isActive: true},
  {meterCode: 'delta_delivery', displayName: 'Fact-Delta Deliveries', usageCategory: 'delta_delivery', unit: 'deltas', aggregationType: 'count', defaultUnitPriceCents: 0.05, description: 'Signed semantic or content Fact-Delta updates pushed to subscriber streams.', isActive: true},
];

const initializedSqliteDbs = new WeakSet<DatabaseSync>();

export function applySqliteCommercialSchema(db: DatabaseSync): void {
  if (initializedSqliteDbs.has(db)) return;
  db.exec(SQLITE_COMMERCIAL_UP_SQL);
  try {
    const cols = new Set(
      (db.prepare('PRAGMA table_info(mi_subscription_plans)').all() as Array<{name?: string}>).map((r) => String(r.name))
    );
    if (!cols.has('max_watches')) {
      db.exec('ALTER TABLE mi_subscription_plans ADD COLUMN max_watches INTEGER NOT NULL DEFAULT 5');
    }
    if (!cols.has('max_watch_checks_per_day')) {
      db.exec('ALTER TABLE mi_subscription_plans ADD COLUMN max_watch_checks_per_day INTEGER NOT NULL DEFAULT 100');
    }
    if (!cols.has('max_live_checks_per_day')) {
      db.exec('ALTER TABLE mi_subscription_plans ADD COLUMN max_live_checks_per_day INTEGER NOT NULL DEFAULT 5');
    }
  } catch {
    // Table creation above guarantees columns on fresh DBs
  }
  initializedSqliteDbs.add(db);
}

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

export function currentPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

export class CommercialStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;
  private seeded = false;
  private seedPromise: Promise<void> | null = null;
  private localMutex: Promise<void> = Promise.resolve();

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      applySqliteCommercialSchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
    const raw = (pDb as any).rawDb ?? (pDb as any).db;
    if (!raw) {
      throw new CommercialError('Database handle unavailable for commercial billing.', 503, 'DB_UNAVAILABLE');
    }
    applySqliteCommercialSchema(raw);
    return {driver: 'sqlite', db: raw};
  }

  async ensureSeeded(): Promise<void> {
    if (this.seeded) return;
    if (this.seedPromise) return this.seedPromise;
    this.seedPromise = (async () => {
      try {
        await this.seedDefaultsInternal();
        this.seeded = true;
      } finally {
        this.seedPromise = null;
      }
    })();
    return this.seedPromise;
  }

  private async seedDefaultsInternal(): Promise<void> {
    const now = new Date().toISOString();
    const existingPlans = await this.queryAll(`SELECT plan_code FROM mi_subscription_plans`);
    const existingCodes = new Set(existingPlans.map((r) => String(r.plan_code)));
    for (const p of DEFAULT_PLANS_SEED) {
      if (existingCodes.has(p.planCode)) continue;
      await this.execute(
        `INSERT INTO mi_subscription_plans (
          plan_code, display_name, description, pricing_version,
          monthly_price_cents, annual_price_cents,
          included_requests, included_tokens, included_storage_bytes,
          max_projects, max_api_keys, max_connectors, max_spaces,
          max_eval_runs, max_monitoring_rules,
          max_watches, max_watch_checks_per_day, max_live_checks_per_day,
          max_concurrency, rate_limit_per_min,
          default_spending_limit_cents, retention_days,
          overage_json, features_json, sort_order, is_custom, is_active,
          updated_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plan_code) DO NOTHING`,
        [
          p.planCode,
          p.displayName,
          p.description,
          p.pricingVersion,
          p.monthlyPriceCents,
          p.annualPriceCents,
          p.includedRequests,
          p.includedTokens,
          p.includedStorageBytes,
          p.maxProjects,
          p.maxApiKeys,
          p.maxConnectors,
          p.maxSpaces,
          p.maxEvalRuns,
          p.maxMonitoringRules,
          p.maxWatches ?? 5,
          p.maxWatchChecksPerDay ?? 100,
          p.maxLiveChecksPerDay ?? 5,
          p.maxConcurrency,
          p.rateLimitPerMin,
          p.defaultSpendingLimitCents,
          p.retentionDays,
          JSON.stringify(p.overage),
          JSON.stringify(p.features),
          p.sortOrder,
          p.isCustom ? 1 : 0,
          p.isActive ? 1 : 0,
          null,
          now,
          now,
        ]
      );
    }

    const existingMeters = await this.queryAll(`SELECT meter_code FROM mi_usage_meters`);
    const existingMeterCodes = new Set(existingMeters.map((r) => String(r.meter_code)));
    for (const m of DEFAULT_METERS_SEED) {
      if (existingMeterCodes.has(m.meterCode)) continue;
      await this.execute(
        `INSERT INTO mi_usage_meters (
          meter_code, display_name, usage_category, unit, aggregation_type,
          default_unit_price_cents, description, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meter_code) DO NOTHING`,
        [
          m.meterCode,
          m.displayName,
          m.usageCategory,
          m.unit,
          m.aggregationType,
          m.defaultUnitPriceCents,
          m.description,
          m.isActive ? 1 : 0,
          now,
        ]
      );
    }
  }

  async runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.localMutex;
    let release!: () => void;
    this.localMutex = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      const backend = this.resolveBackend();
      if (backend.driver === 'postgres') {
        return await backend.db.runInTransaction(async () => await fn());
      }
      backend.db.exec('BEGIN IMMEDIATE');
      try {
        const res = await fn();
        backend.db.exec('COMMIT');
        return res;
      } catch (err) {
        try {
          backend.db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    } finally {
      release();
    }
  }

  async queryAll(sql: string, params: unknown[] = []): Promise<any[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      return backend.db.prepare(sql).all(...(params as any[])) as any[];
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return res.rows as any[];
  }

  async queryOne(sql: string, params: unknown[] = []): Promise<any | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: unknown[] = []): Promise<{changes: number}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const info = backend.db.prepare(sql).run(...(params as any[])) as {changes?: number | bigint};
      return {changes: Number(info.changes ?? 0)};
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return {changes: Number(res.rowCount ?? 0)};
  }

  async safeScalarQuery(sql: string, params: unknown[] = [], fallback = 0): Promise<number> {
    try {
      const row = await this.queryOne(sql, params);
      if (!row) return fallback;
      const firstVal = Object.values(row)[0];
      const num = Number(firstVal ?? fallback);
      return Number.isFinite(num) ? num : fallback;
    } catch {
      return fallback;
    }
  }

  // -------------------------------------------------------------------------
  // Plans
  // -------------------------------------------------------------------------

  private mapPlan(row: any): CommercialPlanRecord {
    return {
      planCode: String(row.plan_code),
      displayName: String(row.display_name),
      description: String(row.description ?? ''),
      pricingVersion: String(row.pricing_version ?? 'v1'),
      monthlyPriceCents: row.monthly_price_cents !== null && row.monthly_price_cents !== undefined ? Number(row.monthly_price_cents) : null,
      annualPriceCents: row.annual_price_cents !== null && row.annual_price_cents !== undefined ? Number(row.annual_price_cents) : null,
      includedRequests: Number(row.included_requests ?? 0),
      includedTokens: Number(row.included_tokens ?? 0),
      includedStorageBytes: Number(row.included_storage_bytes ?? 0),
      maxProjects: Number(row.max_projects ?? 0),
      maxApiKeys: Number(row.max_api_keys ?? 0),
      maxConnectors: Number(row.max_connectors ?? 0),
      maxSpaces: Number(row.max_spaces ?? 0),
      maxEvalRuns: Number(row.max_eval_runs ?? 0),
      maxMonitoringRules: Number(row.max_monitoring_rules ?? 0),
      maxWatches: row.max_watches !== undefined && row.max_watches !== null ? Number(row.max_watches) : 5,
      maxWatchChecksPerDay: row.max_watch_checks_per_day !== undefined && row.max_watch_checks_per_day !== null ? Number(row.max_watch_checks_per_day) : 100,
      maxLiveChecksPerDay: row.max_live_checks_per_day !== undefined && row.max_live_checks_per_day !== null ? Number(row.max_live_checks_per_day) : 5,
      maxConcurrency: Number(row.max_concurrency ?? 12),
      rateLimitPerMin: Number(row.rate_limit_per_min ?? 120),
      defaultSpendingLimitCents:
        row.default_spending_limit_cents !== null && row.default_spending_limit_cents !== undefined
          ? Number(row.default_spending_limit_cents)
          : null,
      retentionDays: Number(row.retention_days ?? 30),
      overage: safeJsonParse(row.overage_json, {}),
      features: safeJsonParse(row.features_json, []),
      sortOrder: Number(row.sort_order ?? 0),
      isCustom: Boolean(Number(row.is_custom ?? 0)),
      isActive: Boolean(Number(row.is_active ?? 1)),
      isInitialTierTemplate: true,
      updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async listPlans(options: {includeInactive?: boolean} = {}): Promise<CommercialPlanRecord[]> {
    await this.ensureSeeded();
    const rows = await this.queryAll(
      options.includeInactive
        ? `SELECT * FROM mi_subscription_plans ORDER BY sort_order ASC, plan_code ASC`
        : `SELECT * FROM mi_subscription_plans WHERE is_active = 1 ORDER BY sort_order ASC, plan_code ASC`
    );
    return rows.map((r) => this.mapPlan(r));
  }

  async getPlan(planCode: string): Promise<CommercialPlanRecord | null> {
    await this.ensureSeeded();
    const row = await this.queryOne(`SELECT * FROM mi_subscription_plans WHERE plan_code = ?`, [
      planCode.toUpperCase(),
    ]);
    return row ? this.mapPlan(row) : null;
  }

  async upsertPlan(input: Partial<CommercialPlanRecord> & {planCode: string; updatedByUserId?: string | null}): Promise<CommercialPlanRecord> {
    await this.ensureSeeded();
    const code = input.planCode.trim().toUpperCase();
    const existing = await this.getPlan(code);
    const now = new Date().toISOString();
    const nextVersion = input.pricingVersion ?? (existing ? `v${Number(existing.pricingVersion.replace(/^v/, '') || 1) + 1}` : 'v1');
    const merged: CommercialPlanRecord = {
      planCode: code,
      displayName: input.displayName ?? existing?.displayName ?? code,
      description: input.description ?? existing?.description ?? '',
      pricingVersion: nextVersion,
      monthlyPriceCents: input.monthlyPriceCents !== undefined ? input.monthlyPriceCents : (existing?.monthlyPriceCents ?? 0),
      annualPriceCents: input.annualPriceCents !== undefined ? input.annualPriceCents : (existing?.annualPriceCents ?? 0),
      includedRequests: input.includedRequests ?? existing?.includedRequests ?? 10000,
      includedTokens: input.includedTokens ?? existing?.includedTokens ?? 250000,
      includedStorageBytes: input.includedStorageBytes ?? existing?.includedStorageBytes ?? 1073741824,
      maxProjects: input.maxProjects ?? existing?.maxProjects ?? 3,
      maxApiKeys: input.maxApiKeys ?? existing?.maxApiKeys ?? 10,
      maxConnectors: input.maxConnectors ?? existing?.maxConnectors ?? 2,
      maxSpaces: input.maxSpaces ?? existing?.maxSpaces ?? 3,
      maxEvalRuns: input.maxEvalRuns ?? existing?.maxEvalRuns ?? 20,
      maxMonitoringRules: input.maxMonitoringRules ?? existing?.maxMonitoringRules ?? 5,
      maxWatches: input.maxWatches ?? existing?.maxWatches ?? 5,
      maxWatchChecksPerDay: input.maxWatchChecksPerDay ?? existing?.maxWatchChecksPerDay ?? 100,
      maxLiveChecksPerDay: input.maxLiveChecksPerDay ?? existing?.maxLiveChecksPerDay ?? 5,
      maxConcurrency: input.maxConcurrency ?? existing?.maxConcurrency ?? 12,
      rateLimitPerMin: input.rateLimitPerMin ?? existing?.rateLimitPerMin ?? 120,
      defaultSpendingLimitCents:
        input.defaultSpendingLimitCents !== undefined
          ? input.defaultSpendingLimitCents
          : (existing?.defaultSpendingLimitCents ?? null),
      retentionDays: input.retentionDays ?? existing?.retentionDays ?? 30,
      overage: input.overage ?? existing?.overage ?? {},
      features: input.features ?? existing?.features ?? [],
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? 99,
      isCustom: input.isCustom ?? existing?.isCustom ?? false,
      isActive: input.isActive ?? existing?.isActive ?? true,
      isInitialTierTemplate: true,
      updatedByUserId: input.updatedByUserId ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await this.execute(
      `INSERT INTO mi_subscription_plans (
        plan_code, display_name, description, pricing_version,
        monthly_price_cents, annual_price_cents,
        included_requests, included_tokens, included_storage_bytes,
        max_projects, max_api_keys, max_connectors, max_spaces,
        max_eval_runs, max_monitoring_rules,
        max_watches, max_watch_checks_per_day, max_live_checks_per_day,
        max_concurrency, rate_limit_per_min,
        default_spending_limit_cents, retention_days,
        overage_json, features_json, sort_order, is_custom, is_active,
        updated_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(plan_code) DO UPDATE SET
        display_name = excluded.display_name,
        description = excluded.description,
        pricing_version = excluded.pricing_version,
        monthly_price_cents = excluded.monthly_price_cents,
        annual_price_cents = excluded.annual_price_cents,
        included_requests = excluded.included_requests,
        included_tokens = excluded.included_tokens,
        included_storage_bytes = excluded.included_storage_bytes,
        max_projects = excluded.max_projects,
        max_api_keys = excluded.max_api_keys,
        max_connectors = excluded.max_connectors,
        max_spaces = excluded.max_spaces,
        max_eval_runs = excluded.max_eval_runs,
        max_monitoring_rules = excluded.max_monitoring_rules,
        max_watches = excluded.max_watches,
        max_watch_checks_per_day = excluded.max_watch_checks_per_day,
        max_live_checks_per_day = excluded.max_live_checks_per_day,
        max_concurrency = excluded.max_concurrency,
        rate_limit_per_min = excluded.rate_limit_per_min,
        default_spending_limit_cents = excluded.default_spending_limit_cents,
        retention_days = excluded.retention_days,
        overage_json = excluded.overage_json,
        features_json = excluded.features_json,
        sort_order = excluded.sort_order,
        is_custom = excluded.is_custom,
        is_active = excluded.is_active,
        updated_by_user_id = excluded.updated_by_user_id,
        updated_at = excluded.updated_at`,
      [
        merged.planCode,
        merged.displayName,
        merged.description,
        merged.pricingVersion,
        merged.monthlyPriceCents,
        merged.annualPriceCents,
        merged.includedRequests,
        merged.includedTokens,
        merged.includedStorageBytes,
        merged.maxProjects,
        merged.maxApiKeys,
        merged.maxConnectors,
        merged.maxSpaces,
        merged.maxEvalRuns,
        merged.maxMonitoringRules,
        merged.maxWatches ?? 5,
        merged.maxWatchChecksPerDay ?? 100,
        merged.maxLiveChecksPerDay ?? 5,
        merged.maxConcurrency,
        merged.rateLimitPerMin,
        merged.defaultSpendingLimitCents,
        merged.retentionDays,
        JSON.stringify(merged.overage),
        JSON.stringify(merged.features),
        merged.sortOrder,
        merged.isCustom ? 1 : 0,
        merged.isActive ? 1 : 0,
        merged.updatedByUserId,
        merged.createdAt,
        merged.updatedAt,
      ]
    );
    return (await this.getPlan(code))!;
  }

  // -------------------------------------------------------------------------
  // Billing Accounts & Commercial Subscriptions
  // -------------------------------------------------------------------------

  private mapBillingAccount(row: any): BillingAccountRecord {
    return {
      tenantId: String(row.tenant_id),
      billingEmail: row.billing_email ? String(row.billing_email) : null,
      companyName: row.company_name ? String(row.company_name) : null,
      countryCode: String(row.country_code || 'US'),
      taxId: row.tax_id ? String(row.tax_id) : null,
      currency: String(row.currency || 'usd'),
      preferredProvider: (String(row.preferred_provider || 'stripe') as PaymentProviderId),
      providerCustomerId: row.provider_customer_id ? String(row.provider_customer_id) : null,
      monthlySpendingLimitCents:
        row.monthly_spending_limit_cents !== null && row.monthly_spending_limit_cents !== undefined
          ? Number(row.monthly_spending_limit_cents)
          : null,
      softAlertThresholdPct: Number(row.soft_alert_threshold_pct ?? 80),
      allowTemporaryOverage: Boolean(Number(row.allow_temporary_overage ?? 0)),
      overageGracePct: Number(row.overage_grace_pct ?? 10),
      metadata: safeJsonParse(row.metadata_json, {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async getOrCreateBillingAccount(tenantId: string): Promise<BillingAccountRecord> {
    await this.ensureSeeded();
    const existing = await this.queryOne(`SELECT * FROM mi_billing_accounts WHERE tenant_id = ?`, [tenantId]);
    if (existing) return this.mapBillingAccount(existing);
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_billing_accounts (
        tenant_id, country_code, currency, preferred_provider, soft_alert_threshold_pct,
        allow_temporary_overage, overage_grace_pct, metadata_json, created_at, updated_at
      ) VALUES (?, 'US', 'usd', 'stripe', 80, 0, 10, '{}', ?, ?)
      ON CONFLICT(tenant_id) DO NOTHING`,
      [tenantId, now, now]
    );
    const row = await this.queryOne(`SELECT * FROM mi_billing_accounts WHERE tenant_id = ?`, [tenantId]);
    return this.mapBillingAccount(row);
  }

  async updateBillingAccount(
    tenantId: string,
    updates: Partial<Omit<BillingAccountRecord, 'tenantId' | 'createdAt' | 'updatedAt'>>
  ): Promise<BillingAccountRecord> {
    const current = await this.getOrCreateBillingAccount(tenantId);
    const now = new Date().toISOString();
    await this.execute(
      `UPDATE mi_billing_accounts SET
        billing_email = ?,
        company_name = ?,
        country_code = ?,
        tax_id = ?,
        currency = ?,
        preferred_provider = ?,
        provider_customer_id = ?,
        monthly_spending_limit_cents = ?,
        soft_alert_threshold_pct = ?,
        allow_temporary_overage = ?,
        overage_grace_pct = ?,
        metadata_json = ?,
        updated_at = ?
      WHERE tenant_id = ?`,
      [
        updates.billingEmail !== undefined ? updates.billingEmail : current.billingEmail,
        updates.companyName !== undefined ? updates.companyName : current.companyName,
        updates.countryCode ?? current.countryCode,
        updates.taxId !== undefined ? updates.taxId : current.taxId,
        updates.currency ?? current.currency,
        updates.preferredProvider ?? current.preferredProvider,
        updates.providerCustomerId !== undefined ? updates.providerCustomerId : current.providerCustomerId,
        updates.monthlySpendingLimitCents !== undefined
          ? updates.monthlySpendingLimitCents
          : current.monthlySpendingLimitCents,
        updates.softAlertThresholdPct ?? current.softAlertThresholdPct,
        (updates.allowTemporaryOverage ?? current.allowTemporaryOverage) ? 1 : 0,
        updates.overageGracePct ?? current.overageGracePct,
        JSON.stringify(updates.metadata ?? current.metadata),
        now,
        tenantId,
      ]
    );
    return this.getOrCreateBillingAccount(tenantId);
  }

  private mapSubscription(row: any): CommercialSubscriptionRecord {
    return {
      subscriptionId: String(row.subscription_id),
      tenantId: String(row.tenant_id),
      planCode: String(row.plan_code),
      pricingVersion: String(row.pricing_version ?? 'v1'),
      billingInterval: (String(row.billing_interval || 'monthly') as BillingInterval),
      status: (String(row.status || 'active') as SubscriptionLifecycleStatus),
      provider: String(row.provider || 'none'),
      providerSubscriptionId: row.provider_subscription_id ? String(row.provider_subscription_id) : null,
      trialEndsAt: row.trial_ends_at ? String(row.trial_ends_at) : null,
      currentPeriodStart: String(row.current_period_start),
      currentPeriodEnd: String(row.current_period_end),
      cancelAtPeriodEnd: Boolean(Number(row.cancel_at_period_end ?? 0)),
      cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
      suspendedAt: row.suspended_at ? String(row.suspended_at) : null,
      expiredAt: row.expired_at ? String(row.expired_at) : null,
      graceUntil: row.grace_until ? String(row.grace_until) : null,
      metadata: safeJsonParse(row.metadata_json, {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async getOrCreateSubscription(tenantId: string): Promise<CommercialSubscriptionRecord> {
    await this.ensureSeeded();
    const existing = await this.queryOne(`SELECT * FROM mi_subscriptions WHERE tenant_id = ?`, [tenantId]);
    if (existing) return this.mapSubscription(existing);

    // Check legacy subscriptions table if exists to stay synchronized
    let legacyPlanCode = 'FREE';
    let legacyStatus: SubscriptionLifecycleStatus = 'active';
    let legacyStart = new Date().toISOString();
    let legacyEnd = new Date(Date.now() + 30 * 86_400_000).toISOString();
    try {
      const leg = await getDatabase().getSubscription(tenantId);
      if (leg) {
        legacyPlanCode = leg.planCode.toUpperCase();
        if (leg.status === 'canceled') legacyStatus = 'cancelled';
        else if (leg.status === 'past_due') legacyStatus = 'past_due';
        else if (leg.status === 'unpaid') legacyStatus = 'suspended';
        else legacyStatus = 'active';
        legacyStart = leg.currentPeriodStart || legacyStart;
        legacyEnd = leg.currentPeriodEnd || legacyEnd;
      }
    } catch {}

    const plan = (await this.getPlan(legacyPlanCode)) || (await this.getPlan('FREE'))!;
    const now = new Date().toISOString();
    const subId = `sub_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    await this.execute(
      `INSERT INTO mi_subscriptions (
        subscription_id, tenant_id, plan_code, pricing_version, billing_interval,
        status, provider, current_period_start, current_period_end,
        cancel_at_period_end, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'monthly', ?, 'none', ?, ?, 0, '{}', ?, ?)
      ON CONFLICT(tenant_id) DO NOTHING`,
      [subId, tenantId, plan.planCode, plan.pricingVersion, legacyStatus, legacyStart, legacyEnd, now, now]
    );
    await this.getOrCreateBillingAccount(tenantId);
    const row = await this.queryOne(`SELECT * FROM mi_subscriptions WHERE tenant_id = ?`, [tenantId]);
    return this.mapSubscription(row);
  }

  async saveSubscription(sub: Omit<CommercialSubscriptionRecord, 'createdAt' | 'updatedAt'> & {createdAt?: string}): Promise<CommercialSubscriptionRecord> {
    await this.ensureSeeded();
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_subscriptions (
        subscription_id, tenant_id, plan_code, pricing_version, billing_interval,
        status, provider, provider_subscription_id, trial_ends_at,
        current_period_start, current_period_end, cancel_at_period_end,
        cancelled_at, suspended_at, expired_at, grace_until, metadata_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        plan_code = excluded.plan_code,
        pricing_version = excluded.pricing_version,
        billing_interval = excluded.billing_interval,
        status = excluded.status,
        provider = excluded.provider,
        provider_subscription_id = excluded.provider_subscription_id,
        trial_ends_at = excluded.trial_ends_at,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        cancelled_at = excluded.cancelled_at,
        suspended_at = excluded.suspended_at,
        expired_at = excluded.expired_at,
        grace_until = excluded.grace_until,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at`,
      [
        sub.subscriptionId,
        sub.tenantId,
        sub.planCode,
        sub.pricingVersion,
        sub.billingInterval,
        sub.status,
        sub.provider,
        sub.providerSubscriptionId,
        sub.trialEndsAt,
        sub.currentPeriodStart,
        sub.currentPeriodEnd,
        sub.cancelAtPeriodEnd ? 1 : 0,
        sub.cancelledAt,
        sub.suspendedAt,
        sub.expiredAt,
        sub.graceUntil,
        JSON.stringify(sub.metadata ?? {}),
        sub.createdAt ?? now,
        now,
      ]
    );
    return (await this.getOrCreateSubscription(sub.tenantId));
  }

  async addSubscriptionItem(item: Omit<SubscriptionItemRecord, 'createdAt' | 'updatedAt'>): Promise<SubscriptionItemRecord> {
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_subscription_items (
        item_id, subscription_id, tenant_id, item_code, description,
        quantity, unit_price_cents, billing_interval, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.itemId,
        item.subscriptionId,
        item.tenantId,
        item.itemCode,
        item.description,
        item.quantity,
        item.unitPriceCents,
        item.billingInterval,
        item.status,
        now,
        now,
      ]
    );
    const row = await this.queryOne(`SELECT * FROM mi_subscription_items WHERE item_id = ?`, [item.itemId]);
    return {
      itemId: String(row.item_id),
      subscriptionId: String(row.subscription_id),
      tenantId: String(row.tenant_id),
      itemCode: String(row.item_code),
      description: String(row.description),
      quantity: Number(row.quantity),
      unitPriceCents: Number(row.unit_price_cents),
      billingInterval: row.billing_interval as BillingInterval,
      status: String(row.status),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // -------------------------------------------------------------------------
  // Meters, Idempotent Usage Events & Aggregations
  // -------------------------------------------------------------------------

  async listMeters(): Promise<UsageMeterRecord[]> {
    await this.ensureSeeded();
    const rows = await this.queryAll(`SELECT * FROM mi_usage_meters WHERE is_active = 1 ORDER BY meter_code ASC`);
    return rows.map((r) => ({
      meterCode: String(r.meter_code),
      displayName: String(r.display_name),
      usageCategory: r.usage_category as UsageCategory,
      unit: String(r.unit),
      aggregationType: r.aggregation_type as 'sum' | 'max' | 'count',
      defaultUnitPriceCents: Number(r.default_unit_price_cents ?? 0),
      description: String(r.description ?? ''),
      isActive: Boolean(Number(r.is_active ?? 1)),
      createdAt: String(r.created_at),
    }));
  }

  async getMeter(meterCode: string): Promise<UsageMeterRecord | null> {
    await this.ensureSeeded();
    const r = await this.queryOne(`SELECT * FROM mi_usage_meters WHERE meter_code = ?`, [meterCode]);
    if (!r) return null;
    return {
      meterCode: String(r.meter_code),
      displayName: String(r.display_name),
      usageCategory: r.usage_category as UsageCategory,
      unit: String(r.unit),
      aggregationType: r.aggregation_type as 'sum' | 'max' | 'count',
      defaultUnitPriceCents: Number(r.default_unit_price_cents ?? 0),
      description: String(r.description ?? ''),
      isActive: Boolean(Number(r.is_active ?? 1)),
      createdAt: String(r.created_at),
    };
  }

  private mapUsageEvent(row: any): UsageEventRecord {
    return {
      eventId: String(row.event_id),
      tenantId: String(row.tenant_id),
      projectId: String(row.project_id ?? ''),
      apiKeyId: row.api_key_id ? String(row.api_key_id) : null,
      usageCategory: row.usage_category as UsageCategory,
      operationId: String(row.operation_id),
      meterCode: String(row.meter_code),
      quantity: Number(row.quantity ?? 0),
      unit: String(row.unit),
      unitPriceCents: Number(row.unit_price_cents ?? 0),
      ratedCostCents: Number(row.rated_cost_cents ?? 0),
      pricingVersion: String(row.pricing_version ?? 'v1'),
      idempotencyKey: String(row.idempotency_key),
      periodKey: String(row.period_key),
      providerName: String(row.provider_name ?? ''),
      metadata: safeJsonParse(row.metadata_json, {}),
      occurredAt: String(row.occurred_at),
      recordedAt: String(row.recorded_at),
    };
  }

  /**
   * Idempotently inserts a usage event and updates the materialized aggregation window
   * inside a single serialized transaction. Duplicate `(tenantId, idempotencyKey)` pairs
   * return `{ duplicate: true, event: existing }` without double-counting.
   */
  async insertUsageEventIdempotent(input: UsageEventInput & {
    unit: string;
    unitPriceCents: number;
    ratedCostCents: number;
    pricingVersion: string;
    periodKey: string;
    meterCode: string;
    aggregationType: 'sum' | 'max' | 'count';
  }): Promise<{inserted: boolean; duplicate: boolean; event: UsageEventRecord}> {
    return this.runSerialized(async () => {
      return this.insertUsageEventInCurrentTx(input);
    });
  }

  async insertUsageEventInCurrentTx(input: UsageEventInput & {
    unit: string;
    unitPriceCents: number;
    ratedCostCents: number;
    pricingVersion: string;
    periodKey: string;
    meterCode: string;
    aggregationType: 'sum' | 'max' | 'count';
  }): Promise<{inserted: boolean; duplicate: boolean; event: UsageEventRecord}> {
    const projectId = input.projectId?.trim() || '';
    const providerName = input.providerName?.trim() || '';
    const existing = await this.queryOne(
      `SELECT * FROM mi_usage_events WHERE tenant_id = ? AND idempotency_key = ?`,
      [input.tenantId, input.idempotencyKey]
    );
    if (existing) {
      return {inserted: false, duplicate: true, event: this.mapUsageEvent(existing)};
    }

    const now = new Date().toISOString();
    const occurredAt = input.occurredAt || now;
    const eventId = `uevt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const res = await this.execute(
      `INSERT INTO mi_usage_events (
        event_id, tenant_id, project_id, api_key_id, usage_category, operation_id,
        meter_code, quantity, unit, unit_price_cents, rated_cost_cents,
        pricing_version, idempotency_key, period_key, provider_name, metadata_json,
        occurred_at, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id, idempotency_key) DO NOTHING`,
      [
        eventId,
        input.tenantId,
        projectId,
        input.apiKeyId ?? null,
        input.usageCategory,
        input.operationId,
        input.meterCode,
        input.quantity,
        input.unit,
        input.unitPriceCents,
        input.ratedCostCents,
        input.pricingVersion,
        input.idempotencyKey,
        input.periodKey,
        providerName,
        JSON.stringify(input.metadata ?? {}),
        occurredAt,
        now,
      ]
    );

    if (res.changes === 0) {
      const dupe = await this.queryOne(
        `SELECT * FROM mi_usage_events WHERE tenant_id = ? AND idempotency_key = ?`,
        [input.tenantId, input.idempotencyKey]
      );
      return {inserted: false, duplicate: true, event: this.mapUsageEvent(dupe)};
    }

    const aggId = `uagg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    if (input.aggregationType === 'max') {
      await this.execute(
        `INSERT INTO mi_usage_aggregations (
          aggregation_id, tenant_id, project_id, period_key, usage_category,
          provider_name, unit, total_quantity, estimated_cost_cents, event_count, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(tenant_id, project_id, period_key, usage_category, provider_name) DO UPDATE SET
          total_quantity = CASE WHEN excluded.total_quantity > mi_usage_aggregations.total_quantity THEN excluded.total_quantity ELSE mi_usage_aggregations.total_quantity END,
          estimated_cost_cents = CASE WHEN excluded.estimated_cost_cents > mi_usage_aggregations.estimated_cost_cents THEN excluded.estimated_cost_cents ELSE mi_usage_aggregations.estimated_cost_cents END,
          event_count = mi_usage_aggregations.event_count + 1,
          updated_at = excluded.updated_at`,
        [aggId, input.tenantId, projectId, input.periodKey, input.usageCategory, providerName, input.unit, input.quantity, input.ratedCostCents, now]
      );
    } else {
      await this.execute(
        `INSERT INTO mi_usage_aggregations (
          aggregation_id, tenant_id, project_id, period_key, usage_category,
          provider_name, unit, total_quantity, estimated_cost_cents, event_count, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(tenant_id, project_id, period_key, usage_category, provider_name) DO UPDATE SET
          total_quantity = mi_usage_aggregations.total_quantity + excluded.total_quantity,
          estimated_cost_cents = mi_usage_aggregations.estimated_cost_cents + excluded.estimated_cost_cents,
          event_count = mi_usage_aggregations.event_count + 1,
          updated_at = excluded.updated_at`,
        [aggId, input.tenantId, projectId, input.periodKey, input.usageCategory, providerName, input.unit, input.quantity, input.ratedCostCents, now]
      );
    }

    const row = await this.queryOne(`SELECT * FROM mi_usage_events WHERE event_id = ?`, [eventId]);
    return {inserted: true, duplicate: false, event: this.mapUsageEvent(row)};
  }

  async listUsageEvents(tenantId: string, opts: {periodKey?: string; category?: string; projectId?: string; limit?: number} = {}): Promise<UsageEventRecord[]> {
    await this.ensureSeeded();
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (opts.periodKey) {
      clauses.push('period_key = ?');
      params.push(opts.periodKey);
    }
    if (opts.category) {
      clauses.push('usage_category = ?');
      params.push(opts.category);
    }
    if (opts.projectId) {
      clauses.push('project_id = ?');
      params.push(opts.projectId);
    }
    const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
    params.push(limit);
    const rows = await this.queryAll(
      `SELECT * FROM mi_usage_events WHERE ${clauses.join(' AND ')} ORDER BY occurred_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => this.mapUsageEvent(r));
  }

  async listUsageAggregations(tenantId: string, periodKey?: string): Promise<UsageAggregationRecord[]> {
    await this.ensureSeeded();
    const rows = periodKey
      ? await this.queryAll(
          `SELECT * FROM mi_usage_aggregations WHERE tenant_id = ? AND period_key = ? ORDER BY estimated_cost_cents DESC`,
          [tenantId, periodKey]
        )
      : await this.queryAll(
          `SELECT * FROM mi_usage_aggregations WHERE tenant_id = ? ORDER BY period_key DESC, estimated_cost_cents DESC`,
          [tenantId]
        );
    return rows.map((r) => ({
      aggregationId: String(r.aggregation_id),
      tenantId: String(r.tenant_id),
      projectId: String(r.project_id ?? ''),
      periodKey: String(r.period_key),
      usageCategory: r.usage_category as UsageCategory,
      providerName: String(r.provider_name ?? ''),
      unit: String(r.unit),
      totalQuantity: Number(r.total_quantity ?? 0),
      estimatedCostCents: Number(r.estimated_cost_cents ?? 0),
      eventCount: Number(r.event_count ?? 0),
      updatedAt: String(r.updated_at),
    }));
  }

  // -------------------------------------------------------------------------
  // Quota Policies
  // -------------------------------------------------------------------------

  private mapQuotaPolicy(row: any): QuotaPolicyRecord {
    return {
      policyId: String(row.policy_id),
      tenantId: String(row.tenant_id),
      monthlyRequestLimit: row.monthly_request_limit !== null ? Number(row.monthly_request_limit) : null,
      monthlyTokenLimit: row.monthly_token_limit !== null ? Number(row.monthly_token_limit) : null,
      storageLimitBytes: row.storage_limit_bytes !== null ? Number(row.storage_limit_bytes) : null,
      maxConcurrentRequests: row.max_concurrent_requests !== null ? Number(row.max_concurrent_requests) : null,
      maxConnectors: row.max_connectors !== null ? Number(row.max_connectors) : null,
      maxEvalRuns: row.max_eval_runs !== null ? Number(row.max_eval_runs) : null,
      maxSpaces: row.max_spaces !== null ? Number(row.max_spaces) : null,
      maxMonitoringRules: row.max_monitoring_rules !== null ? Number(row.max_monitoring_rules) : null,
      monthlySpendingLimitCents: row.monthly_spending_limit_cents !== null ? Number(row.monthly_spending_limit_cents) : null,
      softWarningPct: Number(row.soft_warning_pct ?? 80),
      allowOverage: Boolean(Number(row.allow_overage ?? 0)),
      overageGracePct: Number(row.overage_grace_pct ?? 10),
      overrideReason: row.override_reason ? String(row.override_reason) : null,
      updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : null,
      updatedAt: String(row.updated_at),
    };
  }

  async getQuotaPolicy(tenantId: string): Promise<QuotaPolicyRecord | null> {
    await this.ensureSeeded();
    const row = await this.queryOne(`SELECT * FROM mi_quota_policies WHERE tenant_id = ?`, [tenantId]);
    return row ? this.mapQuotaPolicy(row) : null;
  }

  async upsertQuotaPolicy(
    tenantId: string,
    updates: Partial<Omit<QuotaPolicyRecord, 'policyId' | 'tenantId' | 'updatedAt'>>
  ): Promise<QuotaPolicyRecord> {
    await this.ensureSeeded();
    const existing = await this.getQuotaPolicy(tenantId);
    const now = new Date().toISOString();
    const policyId = existing?.policyId ?? `qpol_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    await this.execute(
      `INSERT INTO mi_quota_policies (
        policy_id, tenant_id, monthly_request_limit, monthly_token_limit, storage_limit_bytes,
        max_concurrent_requests, max_connectors, max_eval_runs, max_spaces, max_monitoring_rules,
        monthly_spending_limit_cents, soft_warning_pct, allow_overage, overage_grace_pct,
        override_reason, updated_by_user_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        monthly_request_limit = excluded.monthly_request_limit,
        monthly_token_limit = excluded.monthly_token_limit,
        storage_limit_bytes = excluded.storage_limit_bytes,
        max_concurrent_requests = excluded.max_concurrent_requests,
        max_connectors = excluded.max_connectors,
        max_eval_runs = excluded.max_eval_runs,
        max_spaces = excluded.max_spaces,
        max_monitoring_rules = excluded.max_monitoring_rules,
        monthly_spending_limit_cents = excluded.monthly_spending_limit_cents,
        soft_warning_pct = excluded.soft_warning_pct,
        allow_overage = excluded.allow_overage,
        overage_grace_pct = excluded.overage_grace_pct,
        override_reason = excluded.override_reason,
        updated_by_user_id = excluded.updated_by_user_id,
        updated_at = excluded.updated_at`,
      [
        policyId,
        tenantId,
        updates.monthlyRequestLimit !== undefined ? updates.monthlyRequestLimit : (existing?.monthlyRequestLimit ?? null),
        updates.monthlyTokenLimit !== undefined ? updates.monthlyTokenLimit : (existing?.monthlyTokenLimit ?? null),
        updates.storageLimitBytes !== undefined ? updates.storageLimitBytes : (existing?.storageLimitBytes ?? null),
        updates.maxConcurrentRequests !== undefined ? updates.maxConcurrentRequests : (existing?.maxConcurrentRequests ?? null),
        updates.maxConnectors !== undefined ? updates.maxConnectors : (existing?.maxConnectors ?? null),
        updates.maxEvalRuns !== undefined ? updates.maxEvalRuns : (existing?.maxEvalRuns ?? null),
        updates.maxSpaces !== undefined ? updates.maxSpaces : (existing?.maxSpaces ?? null),
        updates.maxMonitoringRules !== undefined ? updates.maxMonitoringRules : (existing?.maxMonitoringRules ?? null),
        updates.monthlySpendingLimitCents !== undefined ? updates.monthlySpendingLimitCents : (existing?.monthlySpendingLimitCents ?? null),
        updates.softWarningPct ?? existing?.softWarningPct ?? 80,
        (updates.allowOverage ?? existing?.allowOverage ?? false) ? 1 : 0,
        updates.overageGracePct ?? existing?.overageGracePct ?? 10,
        updates.overrideReason !== undefined ? updates.overrideReason : (existing?.overrideReason ?? null),
        updates.updatedByUserId !== undefined ? updates.updatedByUserId : (existing?.updatedByUserId ?? null),
        now,
      ]
    );
    return (await this.getQuotaPolicy(tenantId))!;
  }

  // -------------------------------------------------------------------------
  // Invoices, Payment Events & Billing Adjustments
  // -------------------------------------------------------------------------

  private mapInvoice(row: any): CommercialInvoiceRecord {
    return {
      invoiceId: String(row.invoice_id),
      tenantId: String(row.tenant_id),
      subscriptionId: row.subscription_id ? String(row.subscription_id) : null,
      planCode: String(row.plan_code),
      billingInterval: (String(row.billing_interval || 'monthly') as BillingInterval),
      periodStart: String(row.period_start),
      periodEnd: String(row.period_end),
      status: (String(row.status || 'draft') as InvoiceStatus),
      currency: String(row.currency || 'usd'),
      subtotalCents: Number(row.subtotal_cents ?? 0),
      usageChargesCents: Number(row.usage_charges_cents ?? 0),
      adjustmentsCents: Number(row.adjustments_cents ?? 0),
      totalCents: Number(row.total_cents ?? 0),
      amountPaidCents: Number(row.amount_paid_cents ?? 0),
      amountRefundedCents: Number(row.amount_refunded_cents ?? 0),
      provider: String(row.provider || 'none'),
      externalInvoiceId: row.external_invoice_id ? String(row.external_invoice_id) : null,
      hostedUrl: row.hosted_url ? String(row.hosted_url) : null,
      lineItems: safeJsonParse<InvoiceLineItem[]>(row.line_items_json, []),
      finalizedAt: row.finalized_at ? String(row.finalized_at) : null,
      paidAt: row.paid_at ? String(row.paid_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async saveInvoice(inv: Omit<CommercialInvoiceRecord, 'createdAt' | 'updatedAt'> & {createdAt?: string}): Promise<CommercialInvoiceRecord> {
    await this.ensureSeeded();
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_invoices (
        invoice_id, tenant_id, subscription_id, plan_code, billing_interval,
        period_start, period_end, status, currency,
        subtotal_cents, usage_charges_cents, adjustments_cents, total_cents,
        amount_paid_cents, amount_refunded_cents, provider, external_invoice_id,
        hosted_url, line_items_json, finalized_at, paid_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(invoice_id) DO UPDATE SET
        status = excluded.status,
        subtotal_cents = excluded.subtotal_cents,
        usage_charges_cents = excluded.usage_charges_cents,
        adjustments_cents = excluded.adjustments_cents,
        total_cents = excluded.total_cents,
        amount_paid_cents = excluded.amount_paid_cents,
        amount_refunded_cents = excluded.amount_refunded_cents,
        provider = excluded.provider,
        external_invoice_id = excluded.external_invoice_id,
        hosted_url = excluded.hosted_url,
        line_items_json = excluded.line_items_json,
        finalized_at = excluded.finalized_at,
        paid_at = excluded.paid_at,
        updated_at = excluded.updated_at`,
      [
        inv.invoiceId,
        inv.tenantId,
        inv.subscriptionId,
        inv.planCode,
        inv.billingInterval,
        inv.periodStart,
        inv.periodEnd,
        inv.status,
        inv.currency,
        inv.subtotalCents,
        inv.usageChargesCents,
        inv.adjustmentsCents,
        inv.totalCents,
        inv.amountPaidCents,
        inv.amountRefundedCents,
        inv.provider,
        inv.externalInvoiceId,
        inv.hostedUrl,
        JSON.stringify(inv.lineItems ?? []),
        inv.finalizedAt,
        inv.paidAt,
        inv.createdAt ?? now,
        now,
      ]
    );
    const row = await this.queryOne(`SELECT * FROM mi_invoices WHERE invoice_id = ?`, [inv.invoiceId]);
    return this.mapInvoice(row);
  }

  async getInvoice(invoiceId: string): Promise<CommercialInvoiceRecord | null> {
    const row = await this.queryOne(`SELECT * FROM mi_invoices WHERE invoice_id = ?`, [invoiceId]);
    return row ? this.mapInvoice(row) : null;
  }

  async findInvoiceByExternalId(externalInvoiceId: string): Promise<CommercialInvoiceRecord | null> {
    const row = await this.queryOne(`SELECT * FROM mi_invoices WHERE external_invoice_id = ?`, [externalInvoiceId]);
    return row ? this.mapInvoice(row) : null;
  }

  async listInvoices(tenantId: string, limit = 50): Promise<CommercialInvoiceRecord[]> {
    await this.ensureSeeded();
    const rows = await this.queryAll(
      `SELECT * FROM mi_invoices WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`,
      [tenantId, Math.max(1, Math.min(200, limit))]
    );
    return rows.map((r) => this.mapInvoice(r));
  }

  async recordPaymentEventOnce(input: {
    tenantId?: string | null;
    invoiceId?: string | null;
    provider: string;
    externalEventId: string;
    eventType: string;
    status: PaymentEventRecord['status'];
    amountCents: number;
    currency: string;
    failureCode?: string | null;
    failureReason?: string | null;
    payloadHash: string;
    metadata?: Record<string, unknown>;
    occurredAt?: string;
  }): Promise<{inserted: boolean; event: PaymentEventRecord}> {
    await this.ensureSeeded();
    const now = new Date().toISOString();
    const paymentEventId = `pevt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const res = await this.execute(
      `INSERT INTO mi_payment_events (
        payment_event_id, tenant_id, invoice_id, provider, external_event_id,
        event_type, status, amount_cents, currency, failure_code, failure_reason,
        payload_hash, metadata_json, occurred_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, external_event_id) DO NOTHING`,
      [
        paymentEventId,
        input.tenantId ?? null,
        input.invoiceId ?? null,
        input.provider,
        input.externalEventId,
        input.eventType,
        input.status,
        input.amountCents,
        input.currency,
        input.failureCode ?? null,
        input.failureReason ?? null,
        input.payloadHash,
        JSON.stringify(input.metadata ?? {}),
        input.occurredAt ?? now,
        now,
      ]
    );

    const row = await this.queryOne(
      `SELECT * FROM mi_payment_events WHERE provider = ? AND external_event_id = ?`,
      [input.provider, input.externalEventId]
    );
    return {
      inserted: res.changes > 0,
      event: {
        paymentEventId: String(row.payment_event_id),
        tenantId: row.tenant_id ? String(row.tenant_id) : null,
        invoiceId: row.invoice_id ? String(row.invoice_id) : null,
        provider: String(row.provider),
        externalEventId: String(row.external_event_id),
        eventType: String(row.event_type),
        status: row.status as PaymentEventRecord['status'],
        amountCents: Number(row.amount_cents ?? 0),
        currency: String(row.currency || 'usd'),
        failureCode: row.failure_code ? String(row.failure_code) : null,
        failureReason: row.failure_reason ? String(row.failure_reason) : null,
        payloadHash: String(row.payload_hash),
        metadata: safeJsonParse(row.metadata_json, {}),
        occurredAt: String(row.occurred_at),
        createdAt: String(row.created_at),
      },
    };
  }

  async listPaymentEvents(opts: {tenantId?: string; status?: string; limit?: number} = {}): Promise<PaymentEventRecord[]> {
    await this.ensureSeeded();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (opts.tenantId) {
      clauses.push('tenant_id = ?');
      params.push(opts.tenantId);
    }
    if (opts.status) {
      clauses.push('status = ?');
      params.push(opts.status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.max(1, Math.min(200, opts.limit ?? 50)));
    const rows = await this.queryAll(
      `SELECT * FROM mi_payment_events ${where} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map((row) => ({
      paymentEventId: String(row.payment_event_id),
      tenantId: row.tenant_id ? String(row.tenant_id) : null,
      invoiceId: row.invoice_id ? String(row.invoice_id) : null,
      provider: String(row.provider),
      externalEventId: String(row.external_event_id),
      eventType: String(row.event_type),
      status: row.status as PaymentEventRecord['status'],
      amountCents: Number(row.amount_cents ?? 0),
      currency: String(row.currency || 'usd'),
      failureCode: row.failure_code ? String(row.failure_code) : null,
      failureReason: row.failure_reason ? String(row.failure_reason) : null,
      payloadHash: String(row.payload_hash),
      metadata: safeJsonParse(row.metadata_json, {}),
      occurredAt: String(row.occurred_at),
      createdAt: String(row.created_at),
    }));
  }

  async createAdjustment(input: Omit<BillingAdjustmentRecord, 'adjustmentId' | 'createdAt'>): Promise<BillingAdjustmentRecord> {
    await this.ensureSeeded();
    const now = new Date().toISOString();
    const adjustmentId = `badj_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    await this.execute(
      `INSERT INTO mi_billing_adjustments (
        adjustment_id, tenant_id, invoice_id, adjustment_type, amount_cents, currency,
        reason, created_by_user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        adjustmentId,
        input.tenantId,
        input.invoiceId ?? null,
        input.adjustmentType,
        input.amountCents,
        input.currency || 'usd',
        input.reason,
        input.createdByUserId ?? null,
        now,
      ]
    );
    return {
      adjustmentId,
      tenantId: input.tenantId,
      invoiceId: input.invoiceId ?? null,
      adjustmentType: input.adjustmentType,
      amountCents: input.amountCents,
      currency: input.currency || 'usd',
      reason: input.reason,
      createdByUserId: input.createdByUserId ?? null,
      createdAt: now,
    };
  }

  async listAdjustments(tenantId: string): Promise<BillingAdjustmentRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_billing_adjustments WHERE tenant_id = ? ORDER BY created_at DESC`,
      [tenantId]
    );
    return rows.map((r) => ({
      adjustmentId: String(r.adjustment_id),
      tenantId: String(r.tenant_id),
      invoiceId: r.invoice_id ? String(r.invoice_id) : null,
      adjustmentType: r.adjustment_type as BillingAdjustmentRecord['adjustmentType'],
      amountCents: Number(r.amount_cents ?? 0),
      currency: String(r.currency || 'usd'),
      reason: String(r.reason),
      createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
      createdAt: String(r.created_at),
    }));
  }

  // -------------------------------------------------------------------------
  // Product Analytics & Cross-Phase Snapshot Helpers
  // -------------------------------------------------------------------------

  async recordProductAnalyticsEvent(input: {
    tenantId: string;
    userId?: string | null;
    projectId?: string | null;
    eventName: string;
    milestoneStep?: string | null;
    properties?: Record<string, unknown>;
  }): Promise<ProductAnalyticsEventRecord> {
    await this.ensureSeeded();
    const analyticsId = `pae_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_product_analytics_events (
        analytics_id, tenant_id, user_id, project_id, event_name,
        milestone_step, properties_json, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        analyticsId,
        input.tenantId,
        input.userId ?? null,
        input.projectId ?? null,
        input.eventName,
        input.milestoneStep ?? null,
        JSON.stringify(input.properties ?? {}),
        now,
      ]
    );
    return {
      analyticsId,
      tenantId: input.tenantId,
      userId: input.userId ?? null,
      projectId: input.projectId ?? null,
      eventName: input.eventName,
      milestoneStep: input.milestoneStep ?? null,
      properties: input.properties ?? {},
      occurredAt: now,
    };
  }

  async listProductAnalyticsEvents(tenantId: string, limit = 100): Promise<ProductAnalyticsEventRecord[]> {
    await this.ensureSeeded();
    const rows = await this.queryAll(
      `SELECT * FROM mi_product_analytics_events WHERE tenant_id = ? ORDER BY occurred_at DESC LIMIT ?`,
      [tenantId, Math.max(1, Math.min(500, limit))]
    );
    return rows.map((r) => ({
      analyticsId: String(r.analytics_id),
      tenantId: String(r.tenant_id),
      userId: r.user_id ? String(r.user_id) : null,
      projectId: r.project_id ? String(r.project_id) : null,
      eventName: String(r.event_name),
      milestoneStep: r.milestone_step ? String(r.milestone_step) : null,
      properties: safeJsonParse(r.properties_json, {}),
      occurredAt: String(r.occurred_at),
    }));
  }

  /**
   * Computes real, cross-phase resource counts and consumption from existing tables
   * plus Phase 10 usage aggregations. Resilient to empty/uninitialized phase tables.
   */
  async getLivePlatformConsumption(tenantId: string, periodKey = currentPeriodKey()): Promise<{
    projectsCount: number;
    apiKeysCount: number;
    connectorsCount: number;
    spacesCount: number;
    evalRunsCount: number;
    monitoringRulesCount: number;
    watchesCount: number;
    vaultFilesCount: number;
    vaultStorageBytes: number;
    modelsCount: number;
    retrievalRequestsCount: number;
    successfulRetrievalsCount: number;
    workspaceMessagesWithEvidenceCount: number;
    modelInputTokens: number;
    modelOutputTokens: number;
    modelUsageCostUsd: number;
    meteredRequestsCount: number;
    meteredTokensCount: number;
    meteredStorageBytes: number;
    meteredEstimatedSpendCents: number;
  }> {
    await this.ensureSeeded();
    const periodStartIso = `${periodKey}-01T00:00:00.000Z`;

    const [
      projectsCount,
      apiKeysCount,
      connectorsCount,
      spacesCount,
      evalRunsCount,
      monitoringRulesCount,
      watchesCount,
      vaultFilesCount,
      vaultStorageBytes,
      modelsCount,
      retrievalRequestsCount,
      successfulRetrievalsCount,
      workspaceMessagesWithEvidenceCount,
      modelInputTokens,
      modelOutputTokens,
      modelUsageCostUsd,
    ] = await Promise.all([
      this.safeScalarQuery(`SELECT COUNT(*) FROM projects WHERE org_id = ?`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM api_keys WHERE (org_id = ? OR tenant_id = ?) AND is_revoked = 0`, [tenantId, tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM mi_connectors WHERE tenant_id = ? AND status != 'disabled'`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM mi_knowledge_spaces WHERE tenant_id = ?`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM mi_evaluation_runs WHERE tenant_id = ? AND created_at >= ?`, [tenantId, periodStartIso]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM mi_monitoring_rules WHERE tenant_id = ?`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM fact_watches WHERE tenant_id = ?`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM mi_raw_artifacts WHERE tenant_id = ? AND status != 'deleted'`, [tenantId]),
      this.safeScalarQuery(`SELECT COALESCE(SUM(byte_size), 0) FROM mi_raw_artifacts WHERE tenant_id = ? AND status != 'deleted'`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM mi_model_configs WHERE tenant_id = ? AND is_enabled = 1`, [tenantId]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM retrieval_history WHERE tenant_id = ? AND timestamp >= ?`, [tenantId, periodStartIso]),
      this.safeScalarQuery(`SELECT COUNT(*) FROM retrieval_history WHERE tenant_id = ? AND failed = 0`, [tenantId]),
      this.safeScalarQuery(
        `SELECT COUNT(*) FROM mi_workspace_messages WHERE tenant_id = ? AND role = 'assistant' AND citations_json != '[]'`,
        [tenantId]
      ),
      this.safeScalarQuery(`SELECT COALESCE(SUM(input_tokens), 0) FROM mi_model_usage WHERE tenant_id = ? AND created_at >= ?`, [tenantId, periodStartIso]),
      this.safeScalarQuery(`SELECT COALESCE(SUM(output_tokens), 0) FROM mi_model_usage WHERE tenant_id = ? AND created_at >= ?`, [tenantId, periodStartIso]),
      this.safeScalarQuery(`SELECT COALESCE(SUM(estimated_cost_usd), 0) FROM mi_model_usage WHERE tenant_id = ? AND created_at >= ?`, [tenantId, periodStartIso]),
    ]);

    const aggs = await this.listUsageAggregations(tenantId, periodKey);
    let meteredRequestsCount = 0;
    let meteredTokensCount = 0;
    let meteredStorageBytes = 0;
    let meteredEstimatedSpendCents = 0;

    for (const a of aggs) {
      meteredEstimatedSpendCents += a.estimatedCostCents;
      if (a.usageCategory === 'api_request' || a.usageCategory === 'web_retrieval' || a.usageCategory === 'workspace_request') {
        meteredRequestsCount += a.totalQuantity;
      } else if (a.usageCategory === 'tokens_input' || a.usageCategory === 'tokens_output') {
        meteredTokensCount += a.totalQuantity;
      } else if (a.usageCategory === 'storage_bytes') {
        meteredStorageBytes = Math.max(meteredStorageBytes, a.totalQuantity);
      }
    }

    return {
      projectsCount,
      apiKeysCount,
      connectorsCount,
      spacesCount,
      evalRunsCount,
      monitoringRulesCount,
      watchesCount,
      vaultFilesCount,
      vaultStorageBytes: Math.max(vaultStorageBytes, meteredStorageBytes),
      modelsCount,
      retrievalRequestsCount,
      successfulRetrievalsCount,
      workspaceMessagesWithEvidenceCount,
      modelInputTokens,
      modelOutputTokens,
      modelUsageCostUsd,
      meteredRequestsCount: Math.max(meteredRequestsCount, retrievalRequestsCount),
      meteredTokensCount: Math.max(meteredTokensCount, modelInputTokens + modelOutputTokens),
      meteredStorageBytes: Math.max(vaultStorageBytes, meteredStorageBytes),
      meteredEstimatedSpendCents: Number((meteredEstimatedSpendCents + modelUsageCostUsd * 100).toFixed(2)),
    };
  }

  async listAllOrganizationsSummary(): Promise<Array<{orgId: string; name: string; slug: string; ownerUserId: string; createdAt: string}>> {
    try {
      const rows = await this.queryAll(`SELECT org_id, name, slug, owner_user_id, created_at FROM organizations ORDER BY created_at DESC LIMIT 200`);
      return rows.map((r) => ({
        orgId: String(r.org_id),
        name: String(r.name),
        slug: String(r.slug),
        ownerUserId: String(r.owner_user_id),
        createdAt: String(r.created_at),
      }));
    } catch {
      return [];
    }
  }
}
