-- =============================================================================
-- OriginZero Migration 003 (UP): Model Intelligence — Phase 1 Raw Vault
-- Tables:
--   - mi_storage_blobs     (content-addressed physical blob metadata & ref counts)
--   - mi_raw_artifacts     (logical raw artifacts with tenant/project isolation)
--   - mi_artifact_versions (strictly immutable historical version lineage)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_storage_blobs (
  blob_hash TEXT PRIMARY KEY,
  storage_driver TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  byte_size BIGINT NOT NULL,
  detected_mime_type TEXT NOT NULL,
  ref_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_storage_blobs_driver_key
  ON mi_storage_blobs(storage_driver, storage_key);

CREATE TABLE IF NOT EXISTS mi_raw_artifacts (
  artifact_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  project_scope TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'upload',
  source_id TEXT,
  original_filename TEXT NOT NULL,
  sanitized_filename TEXT NOT NULL,
  file_extension TEXT NOT NULL,
  file_category TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  declared_mime_type TEXT,
  byte_size BIGINT NOT NULL,
  latest_version_number INTEGER NOT NULL DEFAULT 1,
  latest_version_id TEXT NOT NULL,
  latest_sha256 TEXT NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'not_processed',
  status TEXT NOT NULL DEFAULT 'active',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_updated
  ON mi_raw_artifacts(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_project
  ON mi_raw_artifacts(tenant_id, project_scope, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_sha256
  ON mi_raw_artifacts(tenant_id, latest_sha256);
CREATE INDEX IF NOT EXISTS idx_mi_raw_artifacts_tenant_ext
  ON mi_raw_artifacts(tenant_id, file_extension, file_category);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mi_raw_artifacts_source_unique
  ON mi_raw_artifacts(tenant_id, project_scope, source_type, source_id)
  WHERE source_id IS NOT NULL AND status != 'deleted';

CREATE TABLE IF NOT EXISTS mi_artifact_versions (
  version_id TEXT PRIMARY KEY,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  version_number INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL,
  storage_driver TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  deduplicated INTEGER NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL DEFAULT 'upload',
  source_id TEXT,
  uploaded_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(artifact_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_mi_artifact_versions_artifact_ver
  ON mi_artifact_versions(artifact_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_mi_artifact_versions_tenant_sha
  ON mi_artifact_versions(tenant_id, sha256);
CREATE INDEX IF NOT EXISTS idx_mi_artifact_versions_sha
  ON mi_artifact_versions(sha256);

CREATE OR REPLACE FUNCTION mi_prevent_artifact_version_update()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Model Intelligence artifact versions are immutable and cannot be modified.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_mi_artifact_versions_immutable ON mi_artifact_versions;
CREATE TRIGGER trg_mi_artifact_versions_immutable
BEFORE UPDATE ON mi_artifact_versions
FOR EACH ROW EXECUTE FUNCTION mi_prevent_artifact_version_update();
