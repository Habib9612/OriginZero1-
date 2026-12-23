-- OriginZero Model Intelligence: Optional pgvector Embedding Store
-- Strictly additive migration (PostgreSQL DDL).
-- Requires the pgvector extension to be installed on the PostgreSQL server.
-- Default vector dimension matches ORIGINZERO_EMBEDDING_DIMENSIONS (1536).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    RAISE EXCEPTION 'pgvector extension ("vector") is not available on this PostgreSQL server. Install pgvector or keep ORIGINZERO_VECTOR_STORE=legacy.';
  END IF;
  CREATE EXTENSION IF NOT EXISTS vector;
END
$$;

CREATE TABLE IF NOT EXISTS embedding_vectors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  embedding vector(1536) NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, chunk_id)
);

CREATE INDEX IF NOT EXISTS idx_embedding_vectors_tenant_id
  ON embedding_vectors (tenant_id);

-- HNSW works efficiently even on empty tables without requiring a training step.
CREATE INDEX IF NOT EXISTS idx_embedding_vectors_hnsw_cosine
  ON embedding_vectors USING hnsw (embedding vector_cosine_ops);
