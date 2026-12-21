-- =============================================================================
-- OriginZero Migration 013 (DOWN): GIE-02 — Ontology Foundation & Schema Registry
-- Reversibly removes GIE-02 additive tables without touching legacy schemas.
-- =============================================================================

DROP TABLE IF EXISTS gid_source_policies;
DROP TABLE IF EXISTS gid_ontology_audit_events;
DROP TABLE IF EXISTS gid_ontology_predicates;
DROP TABLE IF EXISTS gid_ontology_types;
DROP TABLE IF EXISTS gid_ontology_versions;
DROP TABLE IF EXISTS gid_ontologies;
