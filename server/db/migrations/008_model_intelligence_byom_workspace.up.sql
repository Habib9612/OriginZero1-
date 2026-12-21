-- =============================================================================
-- OriginZero Migration 008 (UP): Model Intelligence — Phase 5 BYOM & AI Workspace
-- Tables:
--   - mi_model_credentials (AES-256-GCM encrypted API keys; never plaintext)
--   - mi_model_configs (tenant-isolated BYOM model registry)
--   - mi_ai_workspaces (explicit Knowledge Space + model bindings)
--   - mi_workspace_permissions (per-workspace explicit ACLs; deny wins)
--   - mi_workspace_conversations (tenant-isolated conversation headers)
--   - mi_workspace_messages (messages, validated citations, model/retrieval refs)
--   - mi_model_usage (provider-separated token/latency/cost observability)
--   - mi_model_audit (metadata-only audit trail for credentials, models, workspaces)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_model_credentials (
  credential_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  provider TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  masked_preview TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by_user_id TEXT,
  last_rotated_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_credentials_tenant
  ON mi_model_credentials(tenant_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_model_configs (
  model_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  endpoint_url TEXT,
  credential_id TEXT REFERENCES mi_model_credentials(credential_id) ON DELETE SET NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  pricing_json TEXT NOT NULL DEFAULT '{}',
  limits_json TEXT NOT NULL DEFAULT '{}',
  last_tested_at TEXT,
  last_test_status TEXT,
  last_test_error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_configs_tenant
  ON mi_model_configs(tenant_id, is_enabled, is_default DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_ai_workspaces (
  workspace_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  model_id TEXT REFERENCES mi_model_configs(model_id) ON DELETE SET NULL,
  space_ids_json TEXT NOT NULL DEFAULT '[]',
  retrieval_config_json TEXT NOT NULL DEFAULT '{}',
  behavior_config_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ai_workspaces_tenant
  ON mi_ai_workspaces(tenant_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_workspace_permissions (
  permission_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES mi_ai_workspaces(workspace_id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  access_level TEXT NOT NULL,
  granted_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, workspace_id, subject_type, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_workspace_perms_ws
  ON mi_workspace_permissions(tenant_id, workspace_id);

CREATE TABLE IF NOT EXISTS mi_workspace_conversations (
  conversation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES mi_ai_workspaces(workspace_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by_actor_type TEXT NOT NULL,
  created_by_actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ws_conversations_ws
  ON mi_workspace_conversations(tenant_id, workspace_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_workspace_messages (
  message_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES mi_ai_workspaces(workspace_id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES mi_workspace_conversations(conversation_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  model_id TEXT,
  provider TEXT,
  model_name TEXT,
  retrieval_id TEXT,
  citations_json TEXT NOT NULL DEFAULT '[]',
  confidence_json TEXT,
  usage_json TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ws_messages_conv
  ON mi_workspace_messages(tenant_id, conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS mi_model_usage (
  usage_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  workspace_id TEXT,
  conversation_id TEXT,
  request_id TEXT NOT NULL,
  model_id TEXT,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  retrieval_latency_ms INTEGER NOT NULL DEFAULT 0,
  inference_latency_ms INTEGER NOT NULL DEFAULT 0,
  total_latency_ms INTEGER NOT NULL DEFAULT 0,
  retrieval_result_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL,
  error_code TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_usage_tenant_created
  ON mi_model_usage(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_model_usage_workspace
  ON mi_model_usage(tenant_id, workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_model_audit (
  audit_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_audit_tenant
  ON mi_model_audit(tenant_id, created_at DESC);
