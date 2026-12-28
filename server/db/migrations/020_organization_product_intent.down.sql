-- 020_organization_product_intent.down.sql
-- Removes product_intent column and check constraint from organizations.

ALTER TABLE organizations
  DROP CONSTRAINT IF EXISTS chk_organizations_product_intent;

ALTER TABLE organizations
  DROP COLUMN IF EXISTS product_intent;
