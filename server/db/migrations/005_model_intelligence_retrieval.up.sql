-- =============================================================================
-- OriginZero Migration 005 (UP): Model Intelligence — Phase 3 Semantic Intelligence & Retrieval
-- Tables:
--   - mi_chunks            (context-preserving deterministic retrieval units)
--   - mi_chunk_embeddings  (provider-independent versioned vector embeddings)
--   - mi_kg_entities       (canonicalized entities with duplicate/alias tracking)
--   - mi_kg_edges          (provenance-backed cross-document relationships)
--   - mi_evidence_records  (verifiable result -> chunk -> block -> extraction -> artifact chain)
--   - mi_indexing_jobs     (incremental indexing & retry job tracking)
-- =============================================================================

CREATE TABLE IF NOT EXISTS mi_chunks (
  chunk_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  document_version INTEGER NOT NULL DEFAULT 1,
  parent_chunk_id TEXT,
  chunk_type TEXT NOT NULL,
  chunk_index INTEGER NOT NULL DEFAULT 0,
  section_heading TEXT,
  heading_path_json TEXT NOT NULL DEFAULT '[]',
  content_text TEXT NOT NULL DEFAULT '',
  content_json TEXT NOT NULL DEFAULT '{}',
  source_block_ids_json TEXT NOT NULL DEFAULT '[]',
  page_numbers_json TEXT NOT NULL DEFAULT '[]',
  cross_references_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  source_confidence REAL NOT NULL DEFAULT 1.0,
  is_active INTEGER NOT NULL DEFAULT 1,
  artifact_created_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_chunks_tenant_active
  ON mi_chunks(tenant_id, is_active, artifact_id, document_version DESC);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_extraction
  ON mi_chunks(extraction_id, chunk_index ASC);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_hash
  ON mi_chunks(tenant_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_type
  ON mi_chunks(tenant_id, is_active, chunk_type);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_parent
  ON mi_chunks(parent_chunk_id);
CREATE INDEX IF NOT EXISTS idx_mi_chunks_fts
  ON mi_chunks USING GIN (to_tsvector('english', coalesce(section_heading, '') || ' ' || coalesce(content_text, '')));

CREATE TABLE IF NOT EXISTS mi_chunk_embeddings (
  embedding_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL REFERENCES mi_chunks(chunk_id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  model_version TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  embedding_json TEXT NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(chunk_id, model_name, model_version)
);

CREATE INDEX IF NOT EXISTS idx_mi_chunk_embeddings_lookup
  ON mi_chunk_embeddings(tenant_id, model_name, model_version, status);
CREATE INDEX IF NOT EXISTS idx_mi_chunk_embeddings_reuse
  ON mi_chunk_embeddings(tenant_id, content_hash, model_name, model_version, status);

CREATE TABLE IF NOT EXISTS mi_kg_entities (
  entity_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  confidence REAL NOT NULL DEFAULT 1.0,
  classification TEXT NOT NULL DEFAULT 'SOURCE_EXPLICIT',
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, entity_type, normalized_name)
);

CREATE INDEX IF NOT EXISTS idx_mi_kg_entities_tenant_name
  ON mi_kg_entities(tenant_id, normalized_name);

CREATE TABLE IF NOT EXISTS mi_kg_edges (
  edge_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_entity_id TEXT NOT NULL REFERENCES mi_kg_entities(entity_id) ON DELETE CASCADE,
  target_entity_id TEXT NOT NULL REFERENCES mi_kg_entities(entity_id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  chunk_id TEXT REFERENCES mi_chunks(chunk_id) ON DELETE CASCADE,
  block_id TEXT,
  source_quote TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1.0,
  classification TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  reviewed_by_user_id TEXT,
  reviewed_at TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_kg_edges_source
  ON mi_kg_edges(tenant_id, source_entity_id, relation_type);
CREATE INDEX IF NOT EXISTS idx_mi_kg_edges_target
  ON mi_kg_edges(tenant_id, target_entity_id);
CREATE INDEX IF NOT EXISTS idx_mi_kg_edges_artifact
  ON mi_kg_edges(tenant_id, artifact_id, extraction_id);

CREATE TABLE IF NOT EXISTS mi_evidence_records (
  evidence_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  query_text TEXT,
  retrieval_method TEXT NOT NULL,
  ranking_score REAL NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT NOT NULL REFERENCES mi_extractions(extraction_id) ON DELETE CASCADE,
  chunk_id TEXT NOT NULL REFERENCES mi_chunks(chunk_id) ON DELETE CASCADE,
  document_version INTEGER NOT NULL DEFAULT 1,
  block_ids_json TEXT NOT NULL DEFAULT '[]',
  page_number INTEGER,
  section_heading TEXT,
  table_row_index INTEGER,
  table_column_name TEXT,
  source_text TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT 'SOURCE_EXPLICIT',
  evidence_metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_evidence_tenant_created
  ON mi_evidence_records(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_evidence_chunk
  ON mi_evidence_records(chunk_id);

CREATE TABLE IF NOT EXISTS mi_indexing_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT,
  extraction_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'queued',
  chunks_total INTEGER NOT NULL DEFAULT 0,
  chunks_reused INTEGER NOT NULL DEFAULT 0,
  chunks_created INTEGER NOT NULL DEFAULT 0,
  embeddings_queued INTEGER NOT NULL DEFAULT 0,
  embeddings_completed INTEGER NOT NULL DEFAULT 0,
  embeddings_reused INTEGER NOT NULL DEFAULT 0,
  embeddings_failed INTEGER NOT NULL DEFAULT 0,
  entities_extracted INTEGER NOT NULL DEFAULT 0,
  edges_extracted INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_indexing_jobs_tenant_artifact
  ON mi_indexing_jobs(tenant_id, artifact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_indexing_jobs_status
  ON mi_indexing_jobs(tenant_id, status, created_at DESC);
