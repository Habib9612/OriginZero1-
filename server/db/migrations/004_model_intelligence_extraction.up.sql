-- =============================================================================
-- OriginZero Migration 004 (UP): Model Intelligence — Phase 2 Extraction & Structure
-- Tables:
--   - mi_extractions      (independent extraction execution records referencing artifact versions & SHA-256)
--   - mi_document_blocks  (hierarchical structured document blocks with table json & page/offset refs)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_extractions (
  extraction_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  source_sha256 TEXT NOT NULL,
  parser_name TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  extraction_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued',
  document_metadata TEXT NOT NULL DEFAULT '{}',
  block_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_extractions_tenant_artifact
  ON mi_extractions(tenant_id, artifact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_extractions_version_parser
  ON mi_extractions(artifact_version_id, parser_name, parser_version);
CREATE INDEX IF NOT EXISTS idx_mi_extractions_sha256
  ON mi_extractions(source_sha256);

CREATE TABLE IF NOT EXISTS mi_document_blocks (
  block_id TEXT PRIMARY KEY,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  parent_block_id TEXT,
  block_type TEXT NOT NULL,
  content_text TEXT NOT NULL DEFAULT '',
  content_json TEXT NOT NULL DEFAULT '{}',
  page_number INTEGER,
  source_position INTEGER,
  bounding_box TEXT,
  confidence REAL NOT NULL DEFAULT 1.0,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_document_blocks_extraction
  ON mi_document_blocks(extraction_id, page_number, source_position);
CREATE INDEX IF NOT EXISTS idx_mi_document_blocks_parent
  ON mi_document_blocks(parent_block_id);
CREATE INDEX IF NOT EXISTS idx_mi_document_blocks_type
  ON mi_document_blocks(extraction_id, block_type);
