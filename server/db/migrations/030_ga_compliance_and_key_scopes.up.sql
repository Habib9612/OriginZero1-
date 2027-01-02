-- =============================================================================
-- OriginZero Migration 030 (UP): GA Compliance & Scoped API Keys
--   1. api_keys.scopes_json (default '["read","write"]') for read/write enforcement
--   2. users.terms_accepted_at for auditable signup Terms & Privacy consent
-- =============================================================================

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS scopes_json TEXT NOT NULL DEFAULT '["read","write"]';
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TEXT;
