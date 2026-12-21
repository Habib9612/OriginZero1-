-- =============================================================================
-- OriginZero Migration 015 (DOWN): GIE-04 — Relationship Intelligence & KG
-- Safely removes only GIE-04 tables in reverse dependency order.
-- =============================================================================

DROP TABLE IF EXISTS gid_relationship_review_queue;
DROP TABLE IF EXISTS gid_relationship_history;
DROP TABLE IF EXISTS gid_relationship_properties;
DROP TABLE IF EXISTS gid_relationship_observations;
DROP TABLE IF EXISTS gid_relationship_evidence;
DROP TABLE IF EXISTS gid_relationship_assertions;
DROP TABLE IF EXISTS gid_relationship_candidates;
DROP TABLE IF EXISTS gid_relationship_mentions;
