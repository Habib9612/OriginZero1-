-- =============================================================================
-- OriginZero Migration 003 (DOWN): Rollback Model Intelligence Raw Vault
-- Strictly reverses 003_model_intelligence.up.sql in dependency order.
-- =============================================================================

DROP TRIGGER IF EXISTS trg_mi_artifact_versions_immutable ON mi_artifact_versions;
DROP FUNCTION IF EXISTS mi_prevent_artifact_version_update();
DROP TABLE IF EXISTS mi_artifact_versions;
DROP TABLE IF EXISTS mi_raw_artifacts;
DROP TABLE IF EXISTS mi_storage_blobs;
