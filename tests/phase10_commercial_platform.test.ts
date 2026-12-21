/**
 * OriginZero Phase 10 — Commercial Platform, Billing & Developer Experience Test Suite.
 *
 * Covers:
 *  1. Self-service signup, email verification, project creation, API key issuance & rotation/revocation.
 *  2. 10-step onboarding tracking & primary activation milestone (`first_api_request`).
 *  3. Idempotent usage ingestion & multi-dimensional breakdowns (category, project, provider, resources).
 *  4. Concurrency-safe server-side spending limits & quotas (10 parallel bursts vs $1.00 cap -> strictly 4 pass / 6 blocked).
 *  5. Configurable DB pricing plans, monthly/annual upgrades/downgrades, lifecycle state machine,
 *     and non-destructive preservation of Spaces & Raw Vault data across downgrade/cancellation/expiry.
 *  6. Estimated unbilled period charges vs finalized invoices + admin credits & refunds.
 *  7. Provider-independent payment abstraction (Stripe, Paddle MoR, Manual Invoice), fail-closed checkout,
 *     cryptographic HMAC webhook verification, timestamp replay rejection, and duplicate event deduplication.
 *  8. Strict admin-only Commercial Console RBAC (`403 ADMIN_REQUIRED` for customer org owners; secret-free diagnostics).
 *  9. Public OpenAPI 3.1 spec + TS/Python SDK parity & exclusion of internal/admin routes + Migration 012 reversibility.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import test from 'node:test';

import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {persistentDb} from '../server/db/persistentDb.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import type {DispatchTokenHookPayload} from '../server/security/customerAuth.ts';
import {OriginZeroClient} from '../sdk/typescript/originzeroClient.ts';

function extractCookieValue(setCookieHeader: string | null, cookieName: string): string | null {
  if (!setCookieHeader) return null;
  const parts = setCookieHeader.split(';')[0]?.trim() || '';
  const eqIdx = parts.indexOf('=');
  if (eqIdx <= 0) return null;
  if (parts.slice(0, eqIdx) !== cookieName) return null;
  return `${cookieName}=${parts.slice(eqIdx + 1)}`;
}

function signStripeWebhook(rawBody: string, secret: string, tsSec?: number): string {
  const timestamp = tsSec ?? Math.floor(Date.now() / 1000);
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

function signPaddleWebhook(rawBody: string, secret: string, tsSec?: number): string {
  const timestamp = tsSec ?? Math.floor(Date.now() / 1000);
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}:${rawBody}`, 'utf8').digest('hex');
  return `ts=${timestamp};h1=${digest}`;
}

function signManualWebhook(rawBody: string, secret: string, tsSec?: number): string {
  const timestamp = tsSec ?? Math.floor(Date.now() / 1000);
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

test('Phase 10 Commercial Platform, Metering, Quotas, Billing & Developer Experience', async () => {
  const prevPaddleSecret = process.env.PADDLE_WEBHOOK_SECRET;
  const prevManualSecret = process.env.ORIGINZERO_MANUAL_BILLING_SECRET;

  const stripeSecret = 'whsec_p10_stripe_0123456789abcdef';
  const paddleSecret = 'pdl_ntfset_p10_0123456789abcdef';
  const manualSecret = 'oz_manual_p10_0123456789abcdef';
  const adminKey = 'oz-p10-admin-key-0123456789abcdef';

  process.env.PADDLE_WEBHOOK_SECRET = paddleSecret;
  process.env.ORIGINZERO_MANUAL_BILLING_SECRET = manualSecret;

  const dispatchedTokens: DispatchTokenHookPayload[] = [];
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_SESSION_SECRET: 'oz-p10-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'oz-p10-api-secret-0123456789abcdef',
      STRIPE_WEBHOOK_SECRET: stripeSecret,
      ORIGINZERO_APP_PUBLIC_URL: 'https://originzero.test',
    },
    ['node', 'server.ts']
  );

  // Mock retrieval origin HTTP target for live first API request verification
  const targetServer = http.createServer((req, res) => {
    if (req.url === '/commercial-doc') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`
        <!doctype html>
        <html>
          <head><title>OriginZero Commercial Docs</title></head>
          <body>
            <article>
              <h1>OriginZero Phase 10 Commercial Infrastructure</h1>
              <p>OriginZero provides multi-tenant knowledge infrastructure with idempotent usage metering, database-driven plans, and provider-independent billing webhooks.</p>
            </article>
          </body>
        </html>
      `);
      return;
    }
    res.writeHead(404, {'Content-Type': 'text/plain'});
    res.end('Not found');
  });
  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetUrl = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}/commercial-doc`;

  const created = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    enableTemporalScheduler: false,
    allowLoopbackForTests: true,
    onDispatchAuthToken: (payload) => {
      dispatchedTokens.push(payload);
    },
  });

  const server = http.createServer(created.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = crypto.randomUUID().slice(0, 8);
  const customerEmail = `p10-founder-${suffix}@originzero.test`;
  const adminEmail = `p10-opsadmin-${suffix}@originzero.test`;

  try {
    // =========================================================================
    // 1. Self-Service Registration, Email Verification, Projects & Key Rotation
    // =========================================================================
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Commercial Customer',
        email: customerEmail,
        password: 'StrongPassword!2026',
        organizationName: `Acme Commercial ${suffix}`,
      }),
    });
    assert.equal(regRes.status, 201);
    const cookie = extractCookieValue(regRes.headers.get('set-cookie'), 'oz_customer_sess')!;
    const regBody = (await regRes.json()) as {
      user: {id: string; email: string; emailVerified: boolean; role: string};
      organization: {orgId: string};
      csrfToken: string;
    };
    assert.ok(cookie);
    assert.equal(regBody.user.emailVerified, false);
    const orgId = regBody.organization.orgId;
    const csrf = regBody.csrfToken;

    const verifyTokenPayload = dispatchedTokens.find(
      (t) => t.purpose === 'email_verification' && t.email === customerEmail
    );
    assert.ok(verifyTokenPayload?.token, 'Verification email hook token must be captured');

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie},
      body: JSON.stringify({token: verifyTokenPayload.token}),
    });
    assert.equal(verifyRes.status, 200);

    // Create project & issue API key
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({name: 'Billing SDK Project', environment: 'production'}),
    });
    assert.equal(projRes.status, 201);
    const projJson = (await projRes.json()) as {project: {projectId: string}};
    const projectId = projJson.project.projectId;

    const keyRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({label: 'Primary SDK Key', projectId, environment: 'production'}),
    });
    assert.equal(keyRes.status, 201);
    const keyJson = (await keyRes.json()) as {keyId: string; apiKey: string};
    assert.ok(keyJson.apiKey.startsWith('oz_live_'));

    // Key rotation revokes the initial key immediately and returns a working replacement
    const rotateRes = await fetch(`${baseUrl}/api/keys/${encodeURIComponent(keyJson.keyId)}/rotate`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({revokePrevious: true}),
    });
    assert.equal(rotateRes.status, 201);
    const rotatedJson = (await rotateRes.json()) as {keyId: string; apiKey: string; revokedPrevious: boolean};
    assert.equal(rotatedJson.revokedPrevious, true);

    const revokedKeyTest = await fetch(`${baseUrl}/api/commercial/onboarding`, {
      headers: {'X-API-Key': keyJson.apiKey},
    });
    assert.equal(revokedKeyTest.status, 401, 'Revoked API key must be rejected immediately');

    const sdk = new OriginZeroClient({
      baseUrl,
      apiKey: rotatedJson.apiKey,
      projectId,
    });

    // =========================================================================
    // 2. 10-Step Onboarding & Primary Activation Milestone (`first_api_request`)
    // =========================================================================
    const onboardingBefore = await sdk.getOnboarding();
    assert.equal(onboardingBefore.totalSteps, 10);
    assert.equal(onboardingBefore.primaryMilestoneKey, 'first_api_request');
    assert.equal(onboardingBefore.activated, false);

    // Execute live retrieval using official TypeScript SDK -> bridges web_retrieval metering + activation
    const retrieved = await sdk.retrieveUrl({url: targetUrl, policy: 'balanced'});
    assert.ok(retrieved.requestId);

    const onboardingAfter = await sdk.getOnboarding();
    assert.equal(onboardingAfter.activated, true, 'Primary milestone first_api_request must activate workspace');
    const step9 = onboardingAfter.steps.find((s: any) => s.key === 'first_api_request');
    assert.equal(step9?.completed, true);

    // =========================================================================
    // 3. Idempotent Usage Ingestion & Multi-Dimensional Breakdowns
    // =========================================================================
    const metersRes = await fetch(`${baseUrl}/api/commercial/meters`, {
      headers: {'X-API-Key': rotatedJson.apiKey},
    });
    assert.equal(metersRes.status, 200);
    const metersJson = (await metersRes.json()) as {meters: Array<{meterCode: string}>};
    assert.ok(metersJson.meters.length >= 12);

    const idemKey = `p10-idem-${suffix}`;
    const firstEmit = await sdk.recordUsageEvent({
      usageCategory: 'hybrid_retrieval',
      operationId: `op_${suffix}_1`,
      idempotencyKey: idemKey,
      quantity: 3,
      providerName: 'internal-hybrid',
    });
    assert.equal(firstEmit.inserted, true);
    assert.equal(firstEmit.duplicate, false);

    const replayEmit = await sdk.recordUsageEvent({
      usageCategory: 'hybrid_retrieval',
      operationId: `op_${suffix}_1`,
      idempotencyKey: idemKey,
      quantity: 3,
      providerName: 'internal-hybrid',
    });
    assert.equal(replayEmit.inserted, false);
    assert.equal(replayEmit.duplicate, true, 'Duplicate idempotencyKey must not double-record usage');

    // Emit AI token usage on a provider so multi-provider breakdown populates
    await sdk.recordUsageEvent({
      usageCategory: 'tokens_input',
      operationId: `op_${suffix}_tok`,
      idempotencyKey: `tok-${suffix}`,
      quantity: 2500,
      providerName: 'anthropic',
    });

    const usageBreakdown = await sdk.getUsageBreakdown();
    const hybridCat = usageBreakdown.byCategory.find((c: any) => c.category === 'hybrid_retrieval');
    assert.ok(hybridCat, 'Usage breakdown must include hybrid_retrieval category');
    assert.equal(hybridCat.totalQuantity, 3, 'Idempotent replay must keep totalQuantity strictly equal to 3');
    assert.ok(
      usageBreakdown.byProject.some((p: any) => p.projectId === projectId),
      'Usage breakdown must isolate per-project usage'
    );
    assert.ok(
      usageBreakdown.byModelProvider.some((p: any) => p.provider === 'anthropic' && p.inputTokens >= 2500),
      'Usage breakdown must aggregate per AI model provider'
    );

    // =========================================================================
    // 4. Concurrency-Safe Server-Side Quotas & Spending Limits
    // =========================================================================
    // Create a clean sub-tenant specifically for concurrency burst testing ($1.00 spending cap)
    const burstTenant = `org_burst_${suffix}`;
    await created.commercialStore.updateBillingAccount(burstTenant, {
      monthlySpendingLimitCents: 100, // Strict $1.00 spending limit
      allowTemporaryOverage: false,
    });

    const burstOutcomes = await Promise.allSettled(
      Array.from({length: 10}, (_, idx) =>
        created.quotaEngine.reserveQuotaAndMeterAtomic({
          quotaRequest: {
            tenantId: burstTenant,
            projectedRequests: 1,
          },
          usageEvent: {
            tenantId: burstTenant,
            projectId: 'proj_burst',
            usageCategory: 'workspace_request',
            operationId: `burst_op_${idx}`,
            idempotencyKey: `burst_idem_${suffix}_${idx}`,
            quantity: 1,
            unitPriceCents: 25, // $0.25 per request -> strictly max 4 allowed within $1.00 cap
          },
        })
      )
    );
    const burstSucceeded = burstOutcomes.filter((r) => r.status === 'fulfilled').length;
    const burstBlocked = burstOutcomes.filter((r) => r.status === 'rejected').length;
    assert.equal(burstSucceeded, 4, `Expected strictly 4 concurrent calls to succeed under $1.00 cap, got ${burstSucceeded}`);
    assert.equal(burstBlocked, 6, `Expected strictly 6 concurrent calls to block with 402, got ${burstBlocked}`);
    for (const r of burstOutcomes) {
      if (r.status === 'rejected') {
        assert.equal((r.reason as any).statusCode, 402);
        assert.equal((r.reason as any).code, 'SPENDING_LIMIT_EXCEEDED');
      }
    }

    // Verify customer self-serve spending limit + soft alert via HTTP endpoint
    const patchAccountRes = await fetch(`${baseUrl}/api/commercial/account`, {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({
        billingEmail: `finance-${suffix}@originzero.test`,
        companyName: 'Acme Commercial Corp',
        countryCode: 'DE',
        preferredProvider: 'paddle',
        monthlySpendingLimitCents: 5000,
        softAlertThresholdPct: 80,
      }),
    });
    assert.equal(patchAccountRes.status, 200);

    // =========================================================================
    // 5. Configurable Pricing, Lifecycle Transitions & Non-Destructive Preservation
    // =========================================================================
    // Admin updates PRO plan in DB (verifies non-hardcoded pricing engine)
    const updateProRes = await fetch(`${baseUrl}/api/commercial/admin/plans/PRO`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-API-Key': adminKey},
      body: JSON.stringify({
        displayName: 'Pro Team Revised',
        monthlyPriceCents: 8900,
        annualPriceCents: 89000,
        includedRequests: 300_000,
      }),
    });
    assert.equal(updateProRes.status, 200);
    const updatedProJson = (await updateProRes.json()) as {plan: {monthlyPriceCents: number; displayName: string}};
    assert.equal(updatedProJson.plan.monthlyPriceCents, 8900);
    assert.equal(updatedProJson.plan.displayName, 'Pro Team Revised');

    // Create Vault file & Knowledge Space so we can prove zero data loss across downgrade/cancel/expiry
    const uploadVaultRes = await fetch(`${baseUrl}/api/model-intelligence/vault/upload`, {
      method: 'POST',
      headers: {
        'X-API-Key': rotatedJson.apiKey,
        'Content-Type': 'text/plain',
        'X-File-Name': 'commercial-preservation-note.txt',
      },
      body: 'Preserved enterprise contract memorandum for Phase 10 lifecycle validation.',
    });
    assert.equal(uploadVaultRes.status, 201);
    const uploadVaultJson = (await uploadVaultRes.json()) as {artifact: {artifactId: string}};
    const createdSpace = await sdk.createSpace({
      name: `Preserved Space ${suffix}`,
      description: 'Must remain intact after subscription downgrade or cancellation',
    });
    assert.ok(createdSpace.space?.spaceId || createdSpace.spaceId);

    // Upgrade FREE -> PRO (monthly) -> PRO (annual) -> downgrade FREE -> cancel -> expire
    const upgradeRes = await fetch(`${baseUrl}/api/commercial/subscription/change`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({planCode: 'PRO', billingInterval: 'annual', startTrialDays: 14}),
    });
    assert.equal(upgradeRes.status, 200);
    const upgradeJson = (await upgradeRes.json()) as {subscription: {planCode: string; status: string; billingInterval: string}; dataPreserved: boolean};
    assert.equal(upgradeJson.subscription.planCode, 'PRO');
    assert.equal(upgradeJson.subscription.status, 'trial');
    assert.equal(upgradeJson.subscription.billingInterval, 'annual');
    assert.equal(upgradeJson.dataPreserved, true);

    const downgradeRes = await fetch(`${baseUrl}/api/commercial/subscription/change`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({planCode: 'FREE', billingInterval: 'monthly'}),
    });
    assert.equal(downgradeRes.status, 200);

    const cancelRes = await fetch(`${baseUrl}/api/commercial/subscription/cancel`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({immediate: true, reason: 'Phase 10 cancellation verification'}),
    });
    assert.equal(cancelRes.status, 200);
    const cancelJson = (await cancelRes.json()) as {subscription: {status: string}; dataPreserved: boolean};
    assert.equal(cancelJson.subscription.status, 'expired');
    assert.equal(cancelJson.dataPreserved, true);

    // Suspended / expired blocks new metered execution (402)
    const expiredQuotaCheck = await sdk.checkQuota({projectedRequests: 1}).catch((e) => e);
    assert.equal(expiredQuotaCheck.status, 402);
    assert.equal(expiredQuotaCheck.code, 'SUBSCRIPTION_SUSPENDED');

    // Existing customer Knowledge Spaces & Raw Vault artifacts remain completely intact & readable!
    const vaultAfter = await sdk.listVaultArtifacts();
    const spacesAfter = await sdk.listSpaces();
    assert.ok(
      (vaultAfter.items || []).some((a: any) => a.artifactId === uploadVaultJson.artifact.artifactId),
      'Vault artifacts must NOT be deleted when subscription expires or cancels'
    );
    assert.ok(
      (spacesAfter.spaces || []).some((s: any) => s.name === `Preserved Space ${suffix}`),
      'Knowledge Spaces must NOT be deleted when subscription expires or cancels'
    );

    // Reactivate tenant onto PRO monthly for invoice & webhook tests
    await fetch(`${baseUrl}/api/commercial/subscription/change`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({planCode: 'PRO', billingInterval: 'monthly'}),
    });

    // =========================================================================
    // 6. Estimated Unbilled Period Charges vs Finalized Invoices & Credits
    // =========================================================================
    const subOverviewRes = await fetch(`${baseUrl}/api/commercial/subscription`, {
      headers: {'X-API-Key': rotatedJson.apiKey},
    });
    assert.equal(subOverviewRes.status, 200);
    const subOverview = (await subOverviewRes.json()) as {
      estimatedCurrentBill: {estimatedStatus: string; estimatedTotalCents: number};
      invoices: any[];
    };
    assert.equal(subOverview.estimatedCurrentBill.estimatedStatus, 'estimated_unbilled');
    assert.ok(subOverview.estimatedCurrentBill.estimatedTotalCents >= 8900);

    // Generate finalized invoice and apply admin credit
    const draftInvRes = await fetch(`${baseUrl}/api/commercial/invoices/draft`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({finalize: true}),
    });
    assert.equal(draftInvRes.status, 201);
    const draftInvJson = (await draftInvRes.json()) as {invoice: {invoiceId: string; status: string; totalCents: number}};
    assert.equal(draftInvJson.invoice.status, 'finalized');

    const creditRes = await fetch(`${baseUrl}/api/commercial/admin/adjustments`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-API-Key': adminKey},
      body: JSON.stringify({
        tenantId: orgId,
        invoiceId: draftInvJson.invoice.invoiceId,
        adjustmentType: 'credit',
        amountCents: 1500,
        reason: 'Onboarding courtesy credit',
      }),
    });
    assert.equal(creditRes.status, 201);
    const invListAfterCredit = await sdk.listInvoices();
    const updatedInv = invListAfterCredit.invoices.find((i: any) => i.invoiceId === draftInvJson.invoice.invoiceId);
    assert.equal(updatedInv.adjustmentsCents, -1500);
    assert.equal(updatedInv.totalCents, draftInvJson.invoice.totalCents - 1500);

    // =========================================================================
    // 7. Payment Abstraction (Fail-Closed Checkout & Signed Webhooks + Replay)
    // =========================================================================
    // Checkout fails closed with honest `configuration_required` when live PSP keys are unset
    const checkoutRes = await fetch(`${baseUrl}/api/commercial/checkout`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf},
      body: JSON.stringify({planCode: 'BUSINESS', billingInterval: 'monthly', provider: 'stripe'}),
    });
    assert.equal(checkoutRes.status, 202);
    const checkoutJson = (await checkoutRes.json()) as {configured: boolean; status: string};
    assert.equal(checkoutJson.configured, false);
    assert.equal(checkoutJson.status, 'configuration_required');

    // Valid Stripe checkout.session.completed webhook upgrades tenant to GROWTH
    const stripeEvtBody = JSON.stringify({
      id: `evt_stripe_${suffix}`,
      type: 'checkout.session.completed',
      data: {
        object: {
          id: `cs_${suffix}`,
          customer: `cus_${suffix}`,
          subscription: `sub_${suffix}`,
          amount_paid: 29900,
          currency: 'usd',
          metadata: {tenantId: orgId, planCode: 'BUSINESS', billingInterval: 'monthly'},
        },
      },
    });
    const stripeWebhookRes = await fetch(`${baseUrl}/api/commercial/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': signStripeWebhook(stripeEvtBody, stripeSecret),
      },
      body: stripeEvtBody,
    });
    assert.equal(stripeWebhookRes.status, 200);
    const subAfterStripe = await sdk.getSubscription();
    assert.equal(subAfterStripe.subscription.planCode, 'BUSINESS');
    assert.equal(subAfterStripe.subscription.status, 'active');

    // Duplicate Stripe webhook event ID must deduplicate idempotently
    const stripeDupRes = await fetch(`${baseUrl}/api/commercial/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': signStripeWebhook(stripeEvtBody, stripeSecret),
      },
      body: stripeEvtBody,
    });
    assert.equal(stripeDupRes.status, 200);
    const stripeDupJson = (await stripeDupRes.json()) as {duplicate: boolean};
    assert.equal(stripeDupJson.duplicate, true);

    // Tampered signature must reject 401
    const badSigRes = await fetch(`${baseUrl}/api/commercial/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': signStripeWebhook(stripeEvtBody, 'wrong-secret'),
      },
      body: stripeEvtBody,
    });
    assert.equal(badSigRes.status, 401);

    // Replay attack (timestamp older than 10 minutes) must reject 401
    const oldTs = Math.floor(Date.now() / 1000) - 900;
    const replayWebhookRes = await fetch(`${baseUrl}/api/commercial/webhooks/stripe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'stripe-signature': signStripeWebhook(stripeEvtBody, stripeSecret, oldTs),
      },
      body: stripeEvtBody,
    });
    assert.equal(replayWebhookRes.status, 401);

    // Valid Paddle webhook reporting payment failure -> past_due + payment event failed
    const paddleFailBody = JSON.stringify({
      event_id: `evt_paddle_fail_${suffix}`,
      event_type: 'transaction.payment_failed',
      data: {
        id: `txn_${suffix}`,
        currency_code: 'eur',
        details: {totals: {total: 29900}},
        payments: [{error_code: 'insufficient_funds'}],
        custom_data: {tenantId: orgId},
      },
    });
    const paddleRes = await fetch(`${baseUrl}/api/commercial/webhooks/paddle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'paddle-signature': signPaddleWebhook(paddleFailBody, paddleSecret),
      },
      body: paddleFailBody,
    });
    assert.equal(paddleRes.status, 200);
    const subAfterPaddleFail = await sdk.getSubscription();
    assert.equal(subAfterPaddleFail.subscription.status, 'past_due');

    // Valid Manual Invoice paid + refund webhook test
    const manualPaidBody = JSON.stringify({
      externalEventId: `evt_manual_paid_${suffix}`,
      eventType: 'invoice.paid',
      tenantId: orgId,
      externalInvoiceId: `ext_po_${suffix}`,
      amountCents: 29900,
      currency: 'usd',
    });
    const manualPaidRes = await fetch(`${baseUrl}/api/commercial/webhooks/manual_invoice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-originzero-signature': signManualWebhook(manualPaidBody, manualSecret),
      },
      body: manualPaidBody,
    });
    assert.equal(manualPaidRes.status, 200);

    const manualRefundBody = JSON.stringify({
      externalEventId: `evt_manual_refund_${suffix}`,
      eventType: 'charge.refunded',
      tenantId: orgId,
      externalInvoiceId: `ext_po_${suffix}`,
      refundedAmountCents: 29900,
      currency: 'usd',
    });
    const manualRefundRes = await fetch(`${baseUrl}/api/commercial/webhooks/manual_invoice`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-originzero-signature': signManualWebhook(manualRefundBody, manualSecret),
      },
      body: manualRefundBody,
    });
    assert.equal(manualRefundRes.status, 200);
    const invListAfterRefund = await sdk.listInvoices();
    const refundedInv = invListAfterRefund.invoices.find((i: any) => i.externalInvoiceId === `ext_po_${suffix}`);
    assert.equal(refundedInv.status, 'refunded');

    // =========================================================================
    // 8. Admin-Only Commercial Console RBAC & Secret-Free Diagnostics
    // =========================================================================
    // Normal customer (even org owner!) is strictly denied with 403 ADMIN_REQUIRED
    const customerAdminDeny = await fetch(`${baseUrl}/api/commercial/admin/organizations`, {
      headers: {Cookie: cookie},
    });
    assert.equal(customerAdminDeny.status, 403);
    const denyJson = (await customerAdminDeny.json()) as {code: string};
    assert.equal(denyJson.code, 'ADMIN_REQUIRED');

    // Register a second user and promote to global role='admin' in DB -> session can manage Admin Console
    const opsRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Platform Admin',
        email: adminEmail,
        password: 'AdminPassword!2026',
      }),
    });
    assert.equal(opsRegRes.status, 201);
    const opsCookie = extractCookieValue(opsRegRes.headers.get('set-cookie'), 'oz_customer_sess')!;
    const opsBody = (await opsRegRes.json()) as {user: {id: string}};
    (persistentDb as any).db.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(opsBody.user.id);

    const adminOrgsRes = await fetch(`${baseUrl}/api/commercial/admin/organizations`, {
      headers: {Cookie: opsCookie},
    });
    assert.equal(adminOrgsRes.status, 200);
    const adminOrgsJson = (await adminOrgsRes.json()) as {organizations: Array<{orgId: string}>};
    assert.ok(adminOrgsJson.organizations.some((o) => o.orgId === orgId));

    const diagRes = await fetch(`${baseUrl}/api/commercial/admin/diagnostics/${encodeURIComponent(orgId)}`, {
      headers: {Cookie: opsCookie},
    });
    assert.equal(diagRes.status, 200);
    const diagText = await diagRes.text();
    assert.ok(!diagText.includes(stripeSecret), 'Diagnostics must never expose payment webhook secrets');
    assert.ok(!diagText.includes(adminKey), 'Diagnostics must never expose admin keys');
    assert.ok(!diagText.includes('keyHash'), 'Diagnostics must never expose API key hashes');

    // =========================================================================
    // 9. Public OpenAPI 3.1 + TS/Python SDK Parity + Admin Exclusion + Migration 012
    // =========================================================================
    const openApiRes = await fetch(`${baseUrl}/openapi.json`);
    assert.equal(openApiRes.status, 200);
    const openApiJson = (await openApiRes.json()) as {openapi: string; paths: Record<string, unknown>};
    assert.equal(openApiJson.openapi, '3.1.0');
    const paths = Object.keys(openApiJson.paths);
    for (const expectedPath of [
      '/api/retrieve',
      '/api/model-intelligence/vault/artifacts',
      '/api/model-intelligence/spaces',
      '/api/model-intelligence/retrieval/search',
      '/api/model-intelligence/workspaces/{workspaceId}/chat',
      '/api/commercial/onboarding',
      '/api/commercial/usage/events',
      '/api/commercial/subscription',
    ]) {
      assert.ok(paths.includes(expectedPath), `OpenAPI spec must document ${expectedPath}`);
    }

    const openApiStr = JSON.stringify(openApiJson);
    const tsSdkSrc = fs.readFileSync(path.resolve(process.cwd(), 'sdk/typescript/originzeroClient.ts'), 'utf8');
    const pySdkSrc = fs.readFileSync(path.resolve(process.cwd(), 'sdk/python/originzero_client.py'), 'utf8');
    for (const artifact of [openApiStr, tsSdkSrc, pySdkSrc]) {
      assert.ok(!artifact.includes('/api/commercial/admin'), 'Admin commercial routes must NOT appear in public OpenAPI or SDKs');
      assert.ok(!artifact.includes('/api/db/backup'), 'Internal backup routes must NOT appear in public OpenAPI or SDKs');
      assert.ok(!artifact.includes('/metrics'), 'Internal metrics routes must NOT appear in public OpenAPI or SDKs');
    }

    // Verify Migration 012 reversibility & registration
    const pgMigrations = getDefaultPostgresMigrations();
    const m12 = pgMigrations.find((m) => m.version === 12);
    assert.ok(m12?.sql && m12?.downSql, 'Postgres migration version 12 must define both up and down SQL');
    assert.ok(m12.downSql!.includes('DROP TABLE IF EXISTS mi_subscription_plans'));
  } finally {
    if (prevPaddleSecret === undefined) delete process.env.PADDLE_WEBHOOK_SECRET;
    else process.env.PADDLE_WEBHOOK_SECRET = prevPaddleSecret;
    if (prevManualSecret === undefined) delete process.env.ORIGINZERO_MANUAL_BILLING_SECRET;
    else process.env.ORIGINZERO_MANUAL_BILLING_SECRET = prevManualSecret;

    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
    created.registry.scheduler.stop();
    created.temporalScheduler.stop();
    created.connectorScheduler.stop();
    created.monitoringScheduler.stop();
    await created.mcpServer.close();
    await created.engine.close();
    await created.customerAuth.close();
    await created.tenantRateLimiter.close();
    await created.waitlistRateLimiter.close();
  }
});
