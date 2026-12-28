-- 020_organization_product_intent.up.sql
-- Adds optional product_intent column to organizations so unified accounts
-- remember whether a customer signed up for Agents or Model Studio.

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS product_intent TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_organizations_product_intent'
  ) THEN
    ALTER TABLE organizations
      ADD CONSTRAINT chk_organizations_product_intent
      CHECK (product_intent IS NULL OR product_intent IN ('agents', 'models'));
  END IF;
END
$$;
