import crypto from 'node:crypto';
import type {OriginZeroConfig} from '../config/env.ts';
import {getDatabase} from '../db/index.ts';

export type PlanCode = 'FREE' | 'PRO' | 'SCALE' | 'ENTERPRISE';

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  monthlyPriceUsd: number | null;
  monthlyRequestLimit: number;
  monthlyCreditLimit: number;
  maxProjects: number;
  maxApiKeys: number;
  retentionDays: number;
  concurrencyLimit: number;
  rateLimitPerMin: number;
  browserEscalationIncluded: boolean;
  isConfigurableProposal: boolean;
  features: string[];
}

export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  FREE: {
    code: 'FREE',
    name: 'Starter Free',
    monthlyPriceUsd: 0,
    monthlyRequestLimit: 10_000,
    monthlyCreditLimit: 5_000,
    maxProjects: 3,
    maxApiKeys: 10,
    retentionDays: 30,
    concurrencyLimit: 12,
    rateLimitPerMin: 120,
    browserEscalationIncluded: true,
    isConfigurableProposal: true,
    features: [
      '10,000 requests / month',
      '5,000 retrieval credits / month',
      '3 projects · 10 API keys',
      '30-day request log retention',
      'Full GHOST → LITE → EDGE → LIVE trace access',
    ],
  },
  PRO: {
    code: 'PRO',
    name: 'Pro',
    monthlyPriceUsd: 49,
    monthlyRequestLimit: 150_000,
    monthlyCreditLimit: 100_000,
    maxProjects: 15,
    maxApiKeys: 50,
    retentionDays: 90,
    concurrencyLimit: 24,
    rateLimitPerMin: 600,
    browserEscalationIncluded: true,
    isConfigurableProposal: true,
    features: [
      '150,000 requests / month',
      '100,000 retrieval credits / month',
      '15 projects · 50 API keys',
      '90-day log & trace retention',
      'SIR Domain Intelligence & Priority Queue',
    ],
  },
  SCALE: {
    code: 'SCALE',
    name: 'Scale',
    monthlyPriceUsd: 249,
    monthlyRequestLimit: 1_500_000,
    monthlyCreditLimit: 1_000_000,
    maxProjects: 50,
    maxApiKeys: 200,
    retentionDays: 180,
    concurrencyLimit: 48,
    rateLimitPerMin: 2400,
    browserEscalationIncluded: true,
    isConfigurableProposal: true,
    features: [
      '1.5M requests / month',
      '1M retrieval credits / month',
      '50 projects · 200 API keys',
      '180-day log & analytics retention',
      'Dedicated LIVE browser worker pool concurrency',
    ],
  },
  ENTERPRISE: {
    code: 'ENTERPRISE',
    name: 'Enterprise',
    monthlyPriceUsd: null,
    monthlyRequestLimit: 25_000_000,
    monthlyCreditLimit: 20_000_000,
    maxProjects: 500,
    maxApiKeys: 2000,
    retentionDays: 365,
    concurrencyLimit: 128,
    rateLimitPerMin: 10000,
    browserEscalationIncluded: true,
    isConfigurableProposal: true,
    features: [
      'Custom SLA & contract pricing',
      'Private VPC / self-hosted deployment option',
      'Unlimited audit log retention',
      'Dedicated telemetry & custom SIR policies',
    ],
  },
};

export async function getOrProvisionOrgSubscription(orgId: string) {
  const db = getDatabase();
  const existing = await db.getSubscription(orgId);
  if (existing) return existing;

  const start = new Date();
  const end = new Date(start.getTime() + 30 * 86_400_000);
  const plan = PLAN_CATALOG.FREE;
  await db.upsertSubscription({
    orgId,
    planCode: plan.code,
    status: 'active',
    monthlyRequestLimit: plan.monthlyRequestLimit,
    monthlyCreditLimit: plan.monthlyCreditLimit,
    maxProjects: plan.maxProjects,
    maxApiKeys: plan.maxApiKeys,
    retentionDays: plan.retentionDays,
    currentPeriodStart: start.toISOString(),
    currentPeriodEnd: end.toISOString(),
  });
  return (await db.getSubscription(orgId))!;
}

export async function getBillingSummaryForTenant(
  tenantId: string,
  config: OriginZeroConfig
) {
  const db = getDatabase();
  const sub = await getOrProvisionOrgSubscription(tenantId);
  const plan = PLAN_CATALOG[(sub.planCode as PlanCode) in PLAN_CATALOG ? (sub.planCode as PlanCode) : 'FREE'];
  const usage = await db.getMonthlyUsageSummary(tenantId, sub.currentPeriodStart);
  const activeProjects = await db.countProjectsForOrg(tenantId);
  const activeApiKeys = await db.countActiveApiKeysForOrg(tenantId);
  const invoices = await db.listInvoicesForOrg(tenantId);

  return {
    billingConfigured: Boolean(config.billing.stripeSecretKey && config.billing.stripeWebhookSecret),
    webhookConfigured: Boolean(config.billing.stripeWebhookSecret),
    portalConfigured: Boolean(config.billing.stripeSecretKey),
    subscription: {
      ...sub,
      planName: plan.name,
      monthlyPriceUsd: plan.monthlyPriceUsd,
    },
    usage: {
      requestsUsed: usage.requestsCount,
      requestsLimit: sub.monthlyRequestLimit,
      requestsRemaining: Math.max(0, sub.monthlyRequestLimit - usage.requestsCount),
      creditsUsed: Number(usage.costUnitsSum.toFixed(2)),
      creditsLimit: sub.monthlyCreditLimit,
      creditsRemaining: Math.max(0, Number((sub.monthlyCreditLimit - usage.costUnitsSum).toFixed(2))),
      cacheHits: usage.cacheHitsCount,
      failedRequests: usage.failedCount,
      activeProjects,
      maxProjects: sub.maxProjects,
      activeApiKeys,
      maxApiKeys: sub.maxApiKeys,
    },
    catalog: Object.values(PLAN_CATALOG),
    invoices,
  };
}

export async function checkProjectAllowance(orgId: string): Promise<{allowed: boolean; reason?: string}> {
  const sub = await getOrProvisionOrgSubscription(orgId);
  const count = await getDatabase().countProjectsForOrg(orgId);
  if (count >= sub.maxProjects) {
    return {
      allowed: false,
      reason: `Plan limit reached: ${sub.planCode} allows up to ${sub.maxProjects} projects.`,
    };
  }
  return {allowed: true};
}

export async function checkApiKeyAllowance(orgId: string): Promise<{allowed: boolean; reason?: string}> {
  const sub = await getOrProvisionOrgSubscription(orgId);
  const count = await getDatabase().countActiveApiKeysForOrg(orgId);
  if (count >= sub.maxApiKeys) {
    return {
      allowed: false,
      reason: `Plan limit reached: ${sub.planCode} allows up to ${sub.maxApiKeys} active API keys.`,
    };
  }
  return {allowed: true};
}

export async function checkRetrievalAllowance(tenantId: string): Promise<{allowed: boolean; reason?: string}> {
  const db = getDatabase();
  const sub = await db.getSubscription(tenantId);
  if (!sub) return {allowed: true};
  if (sub.status === 'canceled' || sub.status === 'unpaid') {
    return {
      allowed: false,
      reason: `Subscription status is "${sub.status}". Update billing to resume API retrievals.`,
    };
  }
  const usage = await db.getMonthlyUsageSummary(tenantId, sub.currentPeriodStart);
  if (usage.requestsCount >= sub.monthlyRequestLimit) {
    return {
      allowed: false,
      reason: `Monthly request quota (${sub.monthlyRequestLimit.toLocaleString()}) exhausted for plan ${sub.planCode}.`,
    };
  }
  if (usage.costUnitsSum >= sub.monthlyCreditLimit) {
    return {
      allowed: false,
      reason: `Monthly retrieval credit quota (${sub.monthlyCreditLimit.toLocaleString()}) exhausted for plan ${sub.planCode}.`,
    };
  }
  return {allowed: true};
}

/**
 * Verifies Stripe-compatible webhook signatures (`t=<ts>,v1=<hmac_sha256>`).
 * Fails closed on missing secret, malformed signature, stale timestamp, or digest mismatch.
 */
export function verifyStripeWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | null | undefined,
  toleranceSeconds = 300
): {valid: boolean; reason?: string} {
  if (!webhookSecret) {
    return {valid: false, reason: 'Webhook secret is not configured.'};
  }
  if (!signatureHeader) {
    return {valid: false, reason: 'Missing Stripe-Signature header.'};
  }

  let timestamp: number | null = null;
  const v1Signatures: string[] = [];

  for (const part of signatureHeader.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't') {
      const parsed = Number(v);
      if (Number.isFinite(parsed)) timestamp = parsed;
    } else if (k === 'v1' && v) {
      v1Signatures.push(v);
    }
  }

  if (!timestamp || v1Signatures.length === 0) {
    return {valid: false, reason: 'Malformed Stripe-Signature header.'};
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
    return {valid: false, reason: 'Webhook timestamp outside allowed tolerance window.'};
  }

  const payloadString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const signedPayload = `${timestamp}.${payloadString}`;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const matched = v1Signatures.some((sig) => {
    try {
      const sigBuf = Buffer.from(sig, 'hex');
      return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
    } catch {
      return false;
    }
  });

  return matched ? {valid: true} : {valid: false, reason: 'Invalid webhook signature.'};
}

export async function processVerifiedBillingWebhookEvent(event: {
  id: string;
  type: string;
  data?: {
    object?: {
      metadata?: {orgId?: string; planCode?: string};
      customer?: string;
      subscription?: string;
      status?: string;
      amount_paid?: number;
      currency?: string;
      id?: string;
      hosted_invoice_url?: string;
      current_period_start?: number;
      current_period_end?: number;
      cancel_at_period_end?: boolean;
    };
  };
}): Promise<{processed: boolean; duplicate?: boolean; orgId?: string; planCode?: string}> {
  const db = getDatabase();
  const payloadHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(event))
    .digest('hex');

  const isNew = await db.recordWebhookEventOnce(
    event.id,
    'stripe',
    event.type,
    payloadHash
  );
  if (!isNew) {
    return {processed: false, duplicate: true};
  }

  const obj = event.data?.object;
  const orgId = obj?.metadata?.orgId?.trim();
  if (!orgId) {
    return {processed: true};
  }
  const org = await db.getOrganization(orgId);
  if (!org) {
    return {processed: false, orgId};
  }

  const rawPlan = (obj?.metadata?.planCode || '').toUpperCase();
  const planCode: PlanCode =
    rawPlan in PLAN_CATALOG ? (rawPlan as PlanCode) : 'PRO';
  const plan = PLAN_CATALOG[planCode];

  const periodStart = obj?.current_period_start
    ? new Date(obj.current_period_start * 1000).toISOString()
    : new Date().toISOString();
  const periodEnd = obj?.current_period_end
    ? new Date(obj.current_period_end * 1000).toISOString()
    : new Date(Date.now() + 30 * 86_400_000).toISOString();

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'customer.subscription.updated'
  ) {
    await db.upsertSubscription({
      orgId,
      planCode,
      status: obj?.status || 'active',
      provider: 'stripe',
      providerCustomerId: obj?.customer ?? null,
      providerSubscriptionId: obj?.subscription ?? obj?.id ?? null,
      monthlyRequestLimit: plan.monthlyRequestLimit,
      monthlyCreditLimit: plan.monthlyCreditLimit,
      maxProjects: plan.maxProjects,
      maxApiKeys: plan.maxApiKeys,
      retentionDays: plan.retentionDays,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: Boolean(obj?.cancel_at_period_end),
    });
    await db.recordAuditLog({
      auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      orgId,
      action: `billing.${event.type}`,
      resourceType: 'subscription',
      resourceId: orgId,
      metadata: {planCode, status: obj?.status || 'active'},
    });
  } else if (event.type === 'customer.subscription.deleted') {
    const free = PLAN_CATALOG.FREE;
    await db.upsertSubscription({
      orgId,
      planCode: 'FREE',
      status: 'active',
      provider: 'stripe',
      providerCustomerId: obj?.customer ?? null,
      providerSubscriptionId: null,
      monthlyRequestLimit: free.monthlyRequestLimit,
      monthlyCreditLimit: free.monthlyCreditLimit,
      maxProjects: free.maxProjects,
      maxApiKeys: free.maxApiKeys,
      retentionDays: free.retentionDays,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
    });
  } else if (event.type === 'invoice.paid') {
    await db.saveInvoice({
      invoiceId: `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      orgId,
      planCode,
      amountCents: Number(obj?.amount_paid ?? 0),
      currency: obj?.currency || 'usd',
      status: 'paid',
      periodStart,
      periodEnd,
      externalInvoiceId: obj?.id ?? null,
      externalUrl: obj?.hosted_invoice_url ?? null,
    });
  }

  return {processed: true, orgId, planCode};
}
