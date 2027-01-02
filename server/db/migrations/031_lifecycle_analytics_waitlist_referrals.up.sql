-- Migration 031: Lifecycle notification preferences, first-party analytics,
-- public pageviews, waitlist entries with invite tokens, and tenant referral codes.
-- Compatible with both SQLite and PostgreSQL.

CREATE TABLE IF NOT EXISTS notification_preferences (
  tenant_id TEXT NOT NULL,
  email_type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, email_type)
);

CREATE TABLE IF NOT EXISTS analytics_events (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_analytics_events_tenant_event ON analytics_events(tenant_id, event);
CREATE INDEX IF NOT EXISTS idx_analytics_events_event_ts ON analytics_events(event, timestamp);
CREATE INDEX IF NOT EXISTS idx_analytics_events_ts ON analytics_events(timestamp);

CREATE TABLE IF NOT EXISTS public_pageviews (
  pageview_id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  referrer TEXT,
  timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_public_pageviews_ts ON public_pageviews(timestamp);
CREATE INDEX IF NOT EXISTS idx_public_pageviews_path ON public_pageviews(path);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  entry_id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  workload TEXT,
  volume TEXT,
  referral_code TEXT,
  invite_token_hash TEXT,
  invite_expires_at TEXT,
  invite_used_at TEXT,
  invited_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_waitlist_entries_position ON waitlist_entries(position);
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_status ON waitlist_entries(status);
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_token_hash ON waitlist_entries(invite_token_hash);

CREATE TABLE IF NOT EXISTS referral_codes (
  tenant_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
