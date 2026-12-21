# Payment Provider Setup & Webhook Verification

OriginZero decouples billing from any single PSP through `PaymentRouterService` (`server/model-intelligence/commercial/paymentProvider.ts`). No raw card numbers, CVVs, bank account numbers, or payment secret tokens are ever stored in OriginZero's database.

## Supported Providers

1. **Stripe** (`stripe`) — Cards, ACH Direct Debit, SEPA (`US`, `CA`, `EU`, `UK`, `AU`, `JP`, `SG`)
2. **Paddle** (`paddle`) — Merchant of Record (MoR) with global VAT/GST tax collection (`EU`, `UK`, `LATAM`, `APAC`, `MENA`, `IN`)
3. **Manual Invoice / Wire PO** (`manual_invoice`) — Enterprise annual contracts settled via wire transfer or ERP webhook confirmation.

## Environment Variables

Configure only the providers you activate in your deployment environment (`.env` / Secret Manager):

### Stripe
- `STRIPE_SECRET_KEY`: Secret API key (`sk_live_...` or `sk_test_...`)
- `STRIPE_WEBHOOK_SECRET`: Signing secret (`whsec_...`)
- Price ID mappings per plan/interval:
  - `STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_PRO_ANNUAL`
  - `STRIPE_PRICE_GROWTH_MONTHLY`, `STRIPE_PRICE_GROWTH_ANNUAL`

### Paddle (Merchant of Record)
- `PADDLE_API_KEY`: Paddle Billing API token
- `PADDLE_WEBHOOK_SECRET`: Paddle notification signing secret

### Manual Invoice Callbacks (Optional)
- `ORIGINZERO_MANUAL_BILLING_SECRET`: HMAC-SHA256 secret used by internal ERP/wire reconciliation hooks.

> **Fail-Closed Behavior**: If a tenant initiates hosted checkout (`POST /api/commercial/checkout`) for a provider whose credentials or price IDs are unset, OriginZero returns HTTP `202` with `status: "configuration_required"`, `configured: false`, and never fakes a payment session.

## Raw Webhook Endpoint & Cryptographic Verification

Configure your payment provider webhook URL to point to:

```text
POST https://<your-domain>/api/commercial/webhooks/<provider>
```

where `<provider>` is `stripe`, `paddle`, or `manual_invoice`.

Security guarantees enforced in `server.ts` and `paymentProvider.ts`:
- Mounted **before** `express.json()` using `express.raw({ type: 'application/json' })` so byte-for-byte signature validation matches provider digests.
- Verified with `crypto.timingSafeEqual` against HMAC-SHA256 signatures:
  - Stripe: `stripe-signature: t=<unix>,v1=<hex>` (signed payload: `<timestamp>.<rawBody>`)
  - Paddle: `paddle-signature: ts=<unix>;h1=<hex>` (signed payload: `<timestamp>:<rawBody>`)
  - Manual: `x-originzero-signature: t=<unix>,v1=<hex>` (signed payload: `<timestamp>.<rawBody>`)
- **Replay Protection**: Rejects timestamps outside the ±300-second window with HTTP `401 WEBHOOK_SIGNATURE_INVALID`.
- **Idempotent Deduplication**: `mi_payment_events` enforces `UNIQUE(provider, external_event_id)` so retried provider deliveries return `{ accepted: true, duplicate: true }` without double-applying refunds, invoices, or plan activations.
