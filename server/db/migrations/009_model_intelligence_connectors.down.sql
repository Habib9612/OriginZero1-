-- =============================================================================
-- OriginZero Migration 009 (DOWN): Model Intelligence — Phase 6 Universal Connectors
-- =============================================================================

DROP TABLE IF EXISTS mi_connector_audit;
DROP TABLE IF EXISTS mi_connector_webhook_events;
DROP TABLE IF EXISTS mi_connector_sync_jobs;
DROP TABLE IF EXISTS mi_connector_permissions;
DROP TABLE IF EXISTS mi_connector_checkpoints;
DROP TABLE IF EXISTS mi_connector_resources;
DROP TABLE IF EXISTS mi_connector_oauth_states;
DROP TABLE IF EXISTS mi_connectors;
DROP TABLE IF EXISTS mi_connector_credentials;
