-- =============================================================================
-- OriginZero Migration 002 (DOWN): Rollback Temporal Intelligence Subsystem
-- Strictly reverses 002_temporal_intelligence.up.sql in dependency order.
-- =============================================================================

DROP TABLE IF EXISTS temporal_monitor_checks;
DROP TABLE IF EXISTS temporal_changes;
DROP TABLE IF EXISTS temporal_monitors;
DROP TABLE IF EXISTS temporal_snapshots;
DROP TABLE IF EXISTS temporal_content_blobs;
