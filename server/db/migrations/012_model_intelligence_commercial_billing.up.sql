-- =============================================================================
-- OriginZero Migration 012 (UP): Phase 10 — Commercial Platform, Billing & DX
-- Dual-driver compatible (PostgreSQL & SQLite) & strictly additive.
-- Reuses existing users, organizations, projects, api_keys, org_subscriptions,
-- retrieval_history, mi_model_usage, and audit_logs tables.
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_subscription_plans (
  plan_code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  pricing_version TEXT NOT NULL DEFAULT 'v1',
  monthly_price_cents BIGINT,
  annual_price_cents BIGINT,
  included_requests BIGINT NOT NULL DEFAULT 10000,
  included_tokens BIGINT NOT NULL DEFAULT 250000,
  included_storage_bytes BIGINT NOT NULL DEFAULT 1073741824,
  max_projects INTEGER NOT NULL DEFAULT 3,
  max_api_keys INTEGER NOT NULL DEFAULT 10,
  max_connectors INTEGER NOT NULL DEFAULT 2,
  max_spaces INTEGER NOT NULL DEFAULT 3,
  max_eval_runs INTEGER NOT NULL DEFAULT 20,
  max_monitoring_rules INTEGER NOT NULL DEFAULT 5,
  max_concurrency INTEGER NOT NULL DEFAULT 12,
  rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
  default_spending_limit_cents BIGINT,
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
  monthly_spending_limit_cents BIGINT,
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

CREATE INDEX IF NOT EXISTS idx_mi_subscriptions_status
  ON mi_subscriptions(status, current_period_end);

CREATE TABLE IF NOT EXISTS mi_subscription_items (
  item_id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES mi_subscriptions(subscription_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  item_code TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price_cents BIGINT NOT NULL DEFAULT 0,
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_sub_items_tenant
  ON mi_subscription_items(tenant_id, subscription_id);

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_usage_events_idemp
  ON mi_usage_events(tenant_id, idempotency_key);

CREATE INDEX IF NOT EXISTS idx_mi_usage_events_period
  ON mi_usage_events(tenant_id, period_key, usage_category, occurred_at DESC);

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_usage_agg_key
  ON mi_usage_aggregations(tenant_id, project_id, period_key, usage_category, provider_name);

CREATE TABLE IF NOT EXISTS mi_quota_policies (
  policy_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE,
  monthly_request_limit BIGINT,
  monthly_token_limit BIGINT,
  storage_limit_bytes BIGINT,
  max_concurrent_requests INTEGER,
  max_connectors INTEGER,
  max_eval_runs INTEGER,
  max_spaces INTEGER,
  max_monitoring_rules INTEGER,
  monthly_spending_limit_cents BIGINT,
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
  subtotal_cents BIGINT NOT NULL DEFAULT 0,
  usage_charges_cents BIGINT NOT NULL DEFAULT 0,
  adjustments_cents BIGINT NOT NULL DEFAULT 0,
  total_cents BIGINT NOT NULL DEFAULT 0,
  amount_paid_cents BIGINT NOT NULL DEFAULT 0,
  amount_refunded_cents BIGINT NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'none',
  external_invoice_id TEXT,
  hosted_url TEXT,
  line_items_json TEXT NOT NULL DEFAULT '[]',
  finalized_at TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_invoices_tenant
  ON mi_invoices(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_payment_events (
  payment_event_id TEXT PRIMARY KEY,
  tenant_id TEXT,
  invoice_id TEXT,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  amount_cents BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  failure_code TEXT,
  failure_reason TEXT,
  payload_hash TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_payment_events_dedup
  ON mi_payment_events(provider, external_event_id);

CREATE INDEX IF NOT EXISTS idx_mi_payment_events_tenant
  ON mi_payment_events(tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_billing_adjustments (
  adjustment_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  invoice_id TEXT,
  adjustment_type TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  reason TEXT NOT NULL,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_billing_adj_tenant
  ON mi_billing_adjustments(tenant_id, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_mi_prod_analytics_tenant
  ON mi_product_analytics_events(tenant_id, event_name, occurred_at DESC);
