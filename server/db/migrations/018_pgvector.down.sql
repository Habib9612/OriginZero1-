-- OriginZero Model Intelligence: Reversible DOWN migration for pgvector embedding_vectors
DROP INDEX IF EXISTS idx_embedding_vectors_hnsw_cosine;
DROP INDEX IF EXISTS idx_embedding_vectors_tenant_id;
DROP TABLE IF EXISTS embedding_vectors;
