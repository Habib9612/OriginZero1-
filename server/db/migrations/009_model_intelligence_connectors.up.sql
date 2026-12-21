-- =============================================================================
-- OriginZero Migration 009 (UP): Model Intelligence — Phase 6 Universal Connectors
-- Tables:
--   - mi_connector_credentials (AES-256-GCM encrypted OAuth/API/DB credentials)
--   - mi_connectors (tenant/project-scoped connector instances & sync policy)
--   - mi_connector_oauth_states (CSPRNG single-use short-lived OAuth state)
--   - mi_connector_resources (source-to-vault immutable lineage map)
--   - mi_connector_checkpoints (durable incremental sync cursors & change tokens)
--   - mi_connector_permissions (source ACL entries & OriginZero mappings)
--   - mi_connector_sync_jobs (durable job queue, retry, cancellation, dead-letter)
--   - mi_connector_webhook_events (replay-protected idempotent webhook events)
--   - mi_connector_audit (metadata-only audit trail)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_connector_credentials (
  credential_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  auth_type TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  masked_preview TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by_user_id TEXT,
  last_rotated_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_conn_creds_tenant
  ON mi_connector_credentials(tenant_id, provider, status);

CREATE TABLE IF NOT EXISTS mi_connectors (
  connector_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  provider TEXT NOT NULL,
  category TEXT NOT NULL,
  display_name TEXT NOT NULL,
  connector_version TEXT NOT NULL DEFAULT '1.0.0',
  auth_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'configured',
  credential_id TEXT REFERENCES mi_connector_credentials(credential_id) ON DELETE SET NULL,
  webhook_secret_credential_id TEXT REFERENCES mi_connector_credentials(credential_id) ON DELETE SET NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  destination_space_ids_json TEXT NOT NULL DEFAULT '[]',
  selected_resource_ids_json TEXT NOT NULL DEFAULT '[]',
  sync_mode TEXT NOT NULL DEFAULT 'incremental',
  sync_interval_seconds INTEGER NOT NULL DEFAULT 3600,
  next_sync_at TEXT,
  deletion_policy TEXT NOT NULL DEFAULT 'remove_from_spaces',
  permission_policy TEXT NOT NULL DEFAULT 'admin_only_if_unknown',
  last_sync_at TEXT,
  last_sync_status TEXT,
  last_sync_error TEXT,
  last_tested_at TEXT,
  last_test_status TEXT,
  last_test_error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_connectors_tenant
  ON mi_connectors(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_connectors_due
  ON mi_connectors(status, next_sync_at);

CREATE TABLE IF NOT EXISTS mi_connector_oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_verifier_ciphertext_b64 TEXT,
  code_verifier_iv_b64 TEXT,
  code_verifier_tag_b64 TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_conn_oauth_expires
  ON mi_connector_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS mi_connector_resources (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  external_resource_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  name TEXT NOT NULL,
  source_url TEXT,
  source_owner TEXT,
  source_modified_at TEXT,
  etag TEXT,
  content_sha256 TEXT,
  artifact_id TEXT,
  latest_version_id TEXT,
  latest_extraction_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'active',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  last_imported_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(connector_id, external_resource_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_conn_resources_conn
  ON mi_connector_resources(tenant_id, connector_id, sync_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_connector_checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL DEFAULT 'default',
  cursor_value TEXT,
  change_token TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  UNIQUE(connector_id, scope_key)
);

CREATE TABLE IF NOT EXISTS mi_connector_permissions (
  permission_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  external_resource_id TEXT NOT NULL,
  principal_type TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  principal_display TEXT,
  source_role TEXT NOT NULL,
  mapped_access_level TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  UNIQUE(connector_id, external_resource_id, principal_type, principal_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_conn_perms_res
  ON mi_connector_permissions(tenant_id, connector_id, external_resource_id);

CREATE TABLE IF NOT EXISTS mi_connector_sync_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  sync_mode TEXT NOT NULL DEFAULT 'incremental',
  status TEXT NOT NULL DEFAULT 'queued',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  discovered_count INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  deleted_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  dead_letter_reason TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_conn_jobs_conn
  ON mi_connector_sync_jobs(tenant_id, connector_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_conn_jobs_status
  ON mi_connector_sync_jobs(status, next_retry_at);

CREATE TABLE IF NOT EXISTS mi_connector_webhook_events (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  delivery_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL DEFAULT 0,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  error_message TEXT,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE(connector_id, delivery_id)
);

CREATE TABLE IF NOT EXISTS mi_connector_audit (
  audit_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_conn_audit_tenant
  ON mi_connector_audit(tenant_id, created_at DESC);
