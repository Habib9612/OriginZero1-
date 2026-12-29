CREATE TABLE IF NOT EXISTS reflex_strategies (
  strategy_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  intent_shape_hash TEXT NOT NULL,
  domain TEXT NOT NULL,
  strategy_json TEXT NOT NULL,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  avg_latency_ms INTEGER NOT NULL DEFAULT 0,
  avg_quality INTEGER NOT NULL DEFAULT 0,
  last_verified_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, intent_shape_hash)
);

CREATE INDEX IF NOT EXISTS idx_reflex_strategies_tenant_domain ON reflex_strategies(tenant_id, domain);

ALTER TABLE mi_dataset_items ADD COLUMN provenance_certificate TEXT;
