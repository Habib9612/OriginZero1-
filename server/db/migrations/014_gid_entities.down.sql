-- =============================================================================
-- OriginZero Migration 014 (DOWN): GIE-03 — Entity Intelligence & Resolution
-- Safely removes only GIE-03 tables in reverse dependency order.
-- =============================================================================

DROP TABLE IF EXISTS gid_entity_review_queue;
DROP TABLE IF EXISTS gid_entity_identity_history;
DROP TABLE IF EXISTS gid_entity_merge_events;
DROP TABLE IF EXISTS gid_entity_resolutions;
DROP TABLE IF EXISTS gid_entity_mentions;
DROP TABLE IF EXISTS gid_entity_blocks;
DROP TABLE IF EXISTS gid_entity_identifiers;
DROP TABLE IF EXISTS gid_entity_aliases;
DROP TABLE IF EXISTS gid_entities;
