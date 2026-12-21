-- =============================================================================
-- OriginZero Migration 012 (DOWN): Phase 10 — Commercial Platform, Billing & DX
-- Reversibly removes Phase 10 commercial tables.
-- =============================================================================

DROP TABLE IF EXISTS mi_product_analytics_events;
DROP TABLE IF EXISTS mi_billing_adjustments;
DROP TABLE IF EXISTS mi_payment_events;
DROP TABLE IF EXISTS mi_invoices;
DROP TABLE IF EXISTS mi_quota_policies;
DROP TABLE IF EXISTS mi_usage_aggregations;
DROP TABLE IF EXISTS mi_usage_events;
DROP TABLE IF EXISTS mi_usage_meters;
DROP TABLE IF EXISTS mi_subscription_items;
DROP TABLE IF EXISTS mi_subscriptions;
DROP TABLE IF EXISTS mi_billing_accounts;
DROP TABLE IF EXISTS mi_subscription_plans;
