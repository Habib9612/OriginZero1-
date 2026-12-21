-- =============================================================================
-- OriginZero Migration 005 (DOWN): Model Intelligence — Phase 3 Retrieval
-- Strictly reverses 005_model_intelligence_retrieval.up.sql in dependency order.
-- =============================================================================

DROP TABLE IF EXISTS mi_indexing_jobs;
DROP TABLE IF EXISTS mi_evidence_records;
DROP TABLE IF EXISTS mi_kg_edges;
DROP TABLE IF EXISTS mi_kg_entities;
DROP TABLE IF EXISTS mi_chunk_embeddings;
DROP TABLE IF EXISTS mi_chunks;
