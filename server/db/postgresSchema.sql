-- =============================================================================
-- OriginZero Production PostgreSQL Database Schema (Google Cloud SQL)
-- Complete 26-table inventory with foreign keys, indexes, and unique constraints.
-- =============================================================================

-- Application UUIDs and tokens are generated in Node.js via node:crypto.

-- -----------------------------------------------------------------------------
-- 1. Users & Customer Authentication
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  name TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  email_verified_at TEXT,
  default_org_id TEXT,
  terms_accepted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- -----------------------------------------------------------------------------
-- 2. Organizations & Multi-Tenant Boundaries
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
  org_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  product_intent TEXT CHECK (product_intent IS NULL OR product_intent IN ('agents', 'models')),
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_slug ON organizations(slug);

CREATE TABLE IF NOT EXISTS organization_members (
  org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id);

-- -----------------------------------------------------------------------------
-- 3. Projects
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS projects (
  project_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(org_id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'development',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id);

-- -----------------------------------------------------------------------------
-- 4. API Keys
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS api_keys (
  key_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_revoked INTEGER NOT NULL DEFAULT 0,
  concurrency_limit INTEGER NOT NULL DEFAULT 12,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  key_prefix TEXT,
  key_id TEXT,
  org_id TEXT REFERENCES organizations(org_id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(project_id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  environment TEXT NOT NULL DEFAULT 'development',
  revoked_at TEXT,
  rotated_from_key_id TEXT,
  scopes_json TEXT NOT NULL DEFAULT '["read","write"]'
);

CREATE INDEX IF NOT EXISTS idx_api_keys_key_id ON api_keys(key_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_org ON api_keys(org_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_project ON api_keys(project_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys(tenant_id);

-- -----------------------------------------------------------------------------
-- 5. Customer Web Sessions & CSRF
-- -----------------------------------------------------------------------------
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_sessions_token_hash ON customer_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_customer_sessions_user ON customer_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_customer_sessions_expires ON customer_sessions(expires_at);

-- -----------------------------------------------------------------------------
-- 6. One-Time Auth Tokens (Email Verification & Password Reset)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires ON auth_tokens(expires_at);

-- -----------------------------------------------------------------------------
-- 7. Subscriptions, Invoices & Billing
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscriptions (
  org_id TEXT PRIMARY KEY REFERENCES organizations(org_id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'FREE',
  status TEXT NOT NULL DEFAULT 'active',
  provider TEXT,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  monthly_request_limit INTEGER NOT NULL DEFAULT 10000,
  monthly_credit_limit DOUBLE PRECISION NOT NULL DEFAULT 5000,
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

CREATE INDEX IF NOT EXISTS idx_invoices_org ON invoices(org_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

-- -----------------------------------------------------------------------------
-- 8. Audit Logs & Feedback
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_audit_org_ts ON audit_logs(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS waitlist_submissions (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  workload TEXT NOT NULL,
  volume TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_waitlist_email ON waitlist_submissions(email);

CREATE TABLE IF NOT EXISTS beta_feedback (
  feedback_id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(org_id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  url TEXT,
  created_at TEXT NOT NULL
);

-- -----------------------------------------------------------------------------
-- 9. Retrieval History & Usage Tracking
-- -----------------------------------------------------------------------------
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
  cost_units DOUBLE PRECISION NOT NULL DEFAULT 0,
  estimated_cost_per_1k TEXT NOT NULL DEFAULT '$0.00',
  project_id TEXT,
  api_key_id TEXT,
  url TEXT,
  policy TEXT,
  http_status INTEGER,
  result_status TEXT,
  error_code TEXT,
  error_message TEXT,
  steps_json TEXT,
  decision_json TEXT,
  markdown_preview TEXT,
  content_type TEXT
);

CREATE INDEX IF NOT EXISTS idx_retrieval_history_tenant_ts ON retrieval_history(tenant_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_retrieval_history_project_ts ON retrieval_history(project_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS usage_statistics (
  tenant_id TEXT NOT NULL,
  date TEXT NOT NULL,
  requests_count INTEGER NOT NULL DEFAULT 0,
  cache_hits_count INTEGER NOT NULL DEFAULT 0,
  bytes_served BIGINT NOT NULL DEFAULT 0,
  cost_units_sum DOUBLE PRECISION NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, date)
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
  last_updated_at BIGINT NOT NULL,
  retrieval_methods_json TEXT,
  failed_methods_json TEXT
);

-- -----------------------------------------------------------------------------
-- 10. Source Intelligence Registry (SIR)
-- -----------------------------------------------------------------------------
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
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  recommended_layer TEXT,
  last_status INTEGER,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sir_domain_profiles_scope_host ON sir_domain_profiles(tenant_scope, hostname);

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

CREATE INDEX IF NOT EXISTS idx_sir_capabilities_lookup ON sir_capabilities(tenant_scope, hostname, capability_type);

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
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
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

CREATE INDEX IF NOT EXISTS idx_sir_cap_host ON sir_capabilities(hostname, status);
CREATE INDEX IF NOT EXISTS idx_sir_cap_scope_host ON sir_capabilities(tenant_scope, hostname, status);
CREATE INDEX IF NOT EXISTS idx_sir_ev_cap ON sir_discovery_evidence(capability_id, observed_at);
CREATE INDEX IF NOT EXISTS idx_sir_ev_scope_host ON sir_discovery_evidence(tenant_scope, hostname, observed_at);
CREATE INDEX IF NOT EXISTS idx_sir_path_host ON sir_path_profiles(tenant_scope, hostname);
CREATE INDEX IF NOT EXISTS idx_sir_fresh_host ON sir_freshness_observations(tenant_scope, hostname);
CREATE INDEX IF NOT EXISTS idx_sir_sched_due ON sir_discovery_schedule(state, next_probe_at);

-- -----------------------------------------------------------------------------
-- 11. Benchmark Engine
-- -----------------------------------------------------------------------------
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
  success_rate DOUBLE PRECISION NOT NULL,
  avg_latency_ms INTEGER NOT NULL,
  p50_latency_ms INTEGER NOT NULL,
  p90_latency_ms INTEGER NOT NULL,
  p95_latency_ms INTEGER NOT NULL,
  p99_latency_ms INTEGER NOT NULL,
  metrics_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_benchmark_runs_tenant ON benchmark_runs(tenant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS benchmark_results (
  result_id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES benchmark_runs(run_id) ON DELETE CASCADE,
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
  test_type TEXT,
  should_succeed INTEGER,
  expected_outcome_matched INTEGER,
  outcome_classification TEXT,
  http_status INTEGER,
  error_category TEXT,
  retry_count INTEGER
);

CREATE INDEX IF NOT EXISTS idx_benchmark_results_run ON benchmark_results(run_id);

-- -----------------------------------------------------------------------------
-- 12. GHOST Field Memory (Agent Memory Cache)
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_project ON ghost_fields(tenant_id, project_scope);
CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_url ON ghost_fields(tenant_id, project_scope, url);
CREATE INDEX IF NOT EXISTS idx_ghost_fields_tenant_host ON ghost_fields(tenant_id, hostname);
CREATE INDEX IF NOT EXISTS idx_ghost_fields_url ON ghost_fields(url);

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

CREATE INDEX IF NOT EXISTS idx_ghost_field_history_field ON ghost_field_history(field_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_ghost_field_history_tenant ON ghost_field_history(tenant_id, project_id);
