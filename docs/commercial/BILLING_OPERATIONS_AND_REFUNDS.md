# Billing Operations, Invoices, Adjustments & Refunds

OriginZero separates **live estimated period charges** from **finalized immutable invoices** to ensure full transparency for customers and finance teams.

## Estimated Unbilled Usage vs. Finalized Invoices

- **Estimated Current Period Charges** (`GET /api/commercial/subscription` -> `estimatedCurrentBill`):
  - Marked `estimatedStatus: 'estimated_unbilled'`.
  - Combines base subscription fee + projected overages above included plan limits (requests, AI tokens, Vault storage GB) minus applied period credits.
- **Finalized Invoices** (`POST /api/commercial/invoices/draft` with `{ finalize: true }` or settled webhook `invoice.paid`):
  - Transitions from `draft` -> `finalized` (locked with `finalizedAt` timestamp) -> `paid`, `void`, or `refunded`.
  - Synced to both `mi_commercial_invoices` (rich line items, tax, credits) and `billing_invoices`.

## Subscription Lifecycle States

`mi_subscriptions.status` supports six explicit lifecycle states:
1. `trial` — Optional trial window (`trialEndsAt`)
2. `active` — Normal standing
3. `past_due` — Set automatically on webhook `payment_failed` with configurable `graceDays` (default 7) before suspension
4. `suspended` — Blocks new metered consumption (`402 SUBSCRIPTION_SUSPENDED`) while preserving all customer data
5. `cancelled` — Scheduled cancellation or immediate termination (`cancelAtPeriodEnd`)
6. `expired` — End of contract/trial without renewal

## Issuing Credits, Waivers & Processing Refunds

Platform administrators manage adjustments from the **Commercial Admin Console** (`/console/commercial-admin` for `admin` users) or via `/api/commercial/admin/*`:

- **Apply Account Credit / Fee Waiver / Chargeback / Refund**:
  - `POST /api/commercial/admin/adjustments` with `{ tenantId, invoiceId?, adjustmentType: 'credit' | 'waiver' | 'refund', amountCents, reason }`.
  - Automatically reduces target invoice `totalCents` (or marks invoice `refunded` when full amount refunded) and writes an entry to `mi_billing_adjustments` and `audit_logs`.
- **Override Organization Quotas**:
  - `POST /api/commercial/admin/quotas/:orgId/override` overrides `monthlyRequestLimit`, `monthlyTokenLimit`, `storageLimitBytes`, `monthlySpendingLimitCents`, `maxConnectors`, `maxSpaces`, `allowOverage`, etc., without modifying the underlying global plan template.
- **Inspect Failed Webhooks & Diagnostics**:
  - `GET /api/commercial/admin/payment-events?status=failed` lists payment failures across providers.
  - `GET /api/commercial/admin/diagnostics/:orgId` returns effective limits, invoices, adjustments, webhook history, and recent audit logs with **all secret credentials redacted**.
