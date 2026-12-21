-- Model Intelligence Phase 3: Knowledge Spaces, Permissions, Data Governance & Redaction
-- Reversible UP migration (PostgreSQL and SQLite compatible)

CREATE TABLE IF NOT EXISTS mi_knowledge_spaces (
  space_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  project_scope TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  configuration_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_spaces_tenant
  ON mi_knowledge_spaces(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_spaces_project
  ON mi_knowledge_spaces(tenant_id, project_id, status);

CREATE TABLE IF NOT EXISTS mi_space_documents (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT REFERENCES mi_extractions(extraction_id) ON DELETE SET NULL,
  governance_state TEXT NOT NULL DEFAULT 'INCLUDED',
  is_redacted INTEGER NOT NULL DEFAULT 0,
  is_training_blocked INTEGER NOT NULL DEFAULT 0,
  added_by_user_id TEXT,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(space_id, artifact_version_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_space_docs_space
  ON mi_space_documents(space_id, added_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_space_docs_artifact
  ON mi_space_documents(tenant_id, artifact_id);
CREATE INDEX IF NOT EXISTS idx_mi_space_docs_gov
  ON mi_space_documents(space_id, governance_state, is_training_blocked);

CREATE TABLE IF NOT EXISTS mi_resource_permissions (
  permission_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  access_level TEXT NOT NULL,
  granted_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, resource_type, resource_id, subject_type, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_perm_resource
  ON mi_resource_permissions(tenant_id, resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_mi_perm_subject
  ON mi_resource_permissions(tenant_id, subject_type, subject_id);

CREATE TABLE IF NOT EXISTS mi_governance_policies (
  policy_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  policy_name TEXT NOT NULL,
  default_inclusion_state TEXT NOT NULL DEFAULT 'INCLUDED',
  default_training_blocked INTEGER NOT NULL DEFAULT 0,
  auto_redaction_enabled INTEGER NOT NULL DEFAULT 0,
  rules_config_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_gov_policies
  ON mi_governance_policies(tenant_id, space_id);

CREATE TABLE IF NOT EXISTS mi_governance_decisions (
  decision_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  artifact_id TEXT NOT NULL,
  artifact_version_id TEXT NOT NULL,
  block_id TEXT,
  inclusion_state TEXT NOT NULL,
  is_redacted INTEGER NOT NULL DEFAULT 0,
  is_training_blocked INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  decided_by_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_gov_decisions
  ON mi_governance_decisions(tenant_id, space_id, artifact_version_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_redaction_rules (
  rule_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  rule_name TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  pattern TEXT NOT NULL,
  mask_replacement TEXT NOT NULL DEFAULT '[REDACTED]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_redaction_rules
  ON mi_redaction_rules(tenant_id, space_id, is_active);

CREATE TABLE IF NOT EXISTS mi_redaction_results (
  result_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL,
  extraction_id TEXT NOT NULL,
  transformation_version INTEGER NOT NULL DEFAULT 1,
  rules_applied_json TEXT NOT NULL DEFAULT '[]',
  redacted_blocks_json TEXT NOT NULL DEFAULT '[]',
  total_replacements INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(space_id, artifact_version_id, transformation_version)
);

CREATE INDEX IF NOT EXISTS idx_mi_redaction_results
  ON mi_redaction_results(tenant_id, space_id, artifact_version_id);

CREATE TABLE IF NOT EXISTS mi_access_audit (
  audit_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT,
  artifact_version_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'retrieval',
  decision TEXT NOT NULL,
  denial_reason TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_access_audit_tenant_space
  ON mi_access_audit(tenant_id, space_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_access_audit_action
  ON mi_access_audit(tenant_id, action, created_at DESC);
