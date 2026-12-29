-- Phase 8: Privacy-safe activation funnel events (metadata only, no content or PII)
CREATE TABLE IF NOT EXISTS activation_events (
  tenant_id TEXT NOT NULL,
  event_name TEXT NOT NULL CHECK (
    event_name IN (
      'signup',
      'first_api_key',
      'first_retrieval',
      'first_watch',
      'first_dataset',
      'first_finetune'
    )
  ),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, event_name)
);

CREATE INDEX IF NOT EXISTS idx_activation_events_name ON activation_events(event_name);
CREATE INDEX IF NOT EXISTS idx_activation_events_created_at ON activation_events(created_at);
