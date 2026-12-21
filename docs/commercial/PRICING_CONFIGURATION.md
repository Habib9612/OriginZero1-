# OriginZero Pricing & Plan Configuration Guide

OriginZero pricing tiers are **database-driven templates** stored in `mi_subscription_plans`, never hardcoded constants in business logic or frontend views. Platform administrators can create custom tiers or adjust limits, monthly/annual prices, and overage schedules at runtime.

## Initial Seeded Tiers (Configurable)

| Plan Code | Monthly Price | Annual Price | Included Requests / mo | Included AI Tokens / mo | Vault Storage Limit |
| --- | --- | --- | --- | --- | --- |
| `FREE` | $0 | $0 | 10,000 | 250,000 | 1 GB |
| `PRO` | $79 | $790 | 250,000 | 5,000,000 | 25 GB |
| `GROWTH` | $299 | $2,990 | 1,500,000 | 25,000,000 | 200 GB |
| `ENTERPRISE` | Custom | Custom | 10,000,000+ | 200,000,000+ | 2 TB+ |

Each plan also defines `maxProjects`, `maxApiKeys`, `maxConnectors`, `maxSpaces`, `maxEvalRuns`, `maxMonitoringRules`, `maxConcurrency`, `rateLimitPerMin`, `defaultSpendingLimitCents`, `retentionDays`, and JSON `overageSchedule`.

## Modifying Pricing via Admin Console or API

Only authenticated global platform administrators (`user.role === 'admin'` or `X-API-Key: $ORIGINZERO_ADMIN_KEY`) can mutate plan definitions:

```bash
curl -X PUT http://localhost:3000/api/commercial/admin/plans/PRO \
  -H "X-API-Key: $ORIGINZERO_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "displayName": "Pro Team",
    "monthlyPriceCents": 9900,
    "annualPriceCents": 99000,
    "includedRequests": 500000,
    "overage": {
      "per1kRequestsCents": 35,
      "per1mTokensCents": 150,
      "perGbMonthCents": 15
    }
  }'
```

Every plan mutation increments/records `pricingVersion` and appends an `audit_logs` record.

## Subscription Upgrades, Downgrades & Non-Destructive Lifecycle

`POST /api/commercial/subscription/change` accepts `planCode` and `billingInterval` (`monthly` | `annual`):
- **Instant upgrade / downgrade**: Updates subscription tier and effective quota thresholds immediately.
- **Data preservation guarantee**: Downgrading, cancelling (`POST /api/commercial/subscription/cancel`), or transitioning through `past_due` -> `suspended` -> `expired` **never deletes** Raw Vault artifacts, Knowledge Spaces, retrieval indexes, connector definitions, or historical analytics. Suspended or expired plans return HTTP `402 SUBSCRIPTION_SUSPENDED` on new metered operations until billing is resumed.
