-- =============================================================================
-- OriginZero Migration 028 (UP): Persistent Per-Tenant Onboarding Checklist
-- SQLite & PostgreSQL parity.
-- (Note: Version 020 is already occupied by 020_organization_product_intent.)
-- Item keys: 'api_key', 'first_retrieve', 'first_document', 'first_space',
--            'first_search', 'checklist_dismissed'.
-- =============================================================================

CREATE TABLE IF NOT EXISTS tenant_onboarding (
  tenant_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  completed_at TEXT,
  dismissed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, item_key)
);
