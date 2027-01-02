-- OriginZero Migration 030 (DOWN)
ALTER TABLE users DROP COLUMN IF EXISTS terms_accepted_at;
ALTER TABLE api_keys DROP COLUMN IF EXISTS scopes_json;
