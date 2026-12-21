/**
 * OriginZero Phase 10 — Configurable Pricing & Subscription Lifecycle Engine.
 *
 * Design principles:
 * - Zero hardcoded prices across UI or routes; initial product tier templates live in DB and are editable by admins.
 * - Full subscription lifecycle: trial -> active -> past_due -> suspended -> cancelled -> expired.
 * - Non-destructive plan upgrades, downgrades, cancellation, and expiration: customer Knowledge Spaces,
 *   Raw Vault files, API keys, projects, and connectors are NEVER deleted on plan transitions or expiry.
 * - Explicitly separates estimated unbilled period charges from finalized invoices.
 */
import crypto from 'node:crypto';
import {getDatabase} from '../../db/index.ts';
import {CommercialStore, currentPeriodKey} from './commercialStore.ts';
import {
  CommercialError,
  type BillingAdjustmentRecord,
  type BillingInterval,
  type CommercialInvoiceRecord,
  type CommercialPlanRecord,
  type CommercialSubscriptionRecord,
  type InvoiceLineItem,
  type SubscriptionLifecycleStatus,
} from './types.ts';

export const ALLOWED_LIFECYCLE_STATUSES: ReadonlySet<SubscriptionLifecycleStatus> = new Set([
  'trial',
  'active',
  'past_due',
  'suspended',
  'cancelled',
  'expired',
]);

export class PricingEngine {
  readonly store: CommercialStore;

  constructor(store = new CommercialStore()) {
    this.store = store;
  }

  async listPlans(opts: {includeInactive?: boolean} = {}): Promise<CommercialPlanRecord[]> {
    return this.store.listPlans(opts);
  }

  async getPlan(planCode: string): Promise<CommercialPlanRecord> {
    const plan = await this.store.getPlan(planCode);
    if (!plan) {
      throw new CommercialError(`Plan "${planCode}" does not exist.`, 404, 'PLAN_NOT_FOUND');
    }
    return plan;
  }

  async configurePlan(
    planCode: string,
    updates: Partial<CommercialPlanRecord>,
    adminUserId: string | null
  ): Promise<CommercialPlanRecord> {
    const updated = await this.store.upsertPlan({
      ...updates,
      planCode: planCode.trim().toUpperCase(),
      updatedByUserId: adminUserId,
    });

    await this.safeAuditLog({
      orgId: null,
      userId: adminUserId,
      action: 'commercial.plan_configured',
      resourceType: 'subscription_plan',
      resourceId: updated.planCode,
      metadata: {
        pricingVersion: updated.pricingVersion,
        monthlyPriceCents: updated.monthlyPriceCents,
        annualPriceCents: updated.annualPriceCents,
        includedRequests: updated.includedRequests,
      },
    });

    return updated;
  }

  /**
   * Transitions a tenant's subscription plan & interval while preserving all existing customer data
   * (Raw Vault files, Knowledge Spaces, projects, API keys, connectors, and evaluation history).
   */
  async changeSubscriptionPlan(input: {
    tenantId: string;
    planCode: string;
    billingInterval?: BillingInterval;
    startTrialDays?: number;
    actorUserId?: string | null;
    provider?: string;
    providerSubscriptionId?: string | null;
    syncLegacySubscriptionsTable?: boolean;
  }): Promise<CommercialSubscriptionRecord> {
    const targetPlan = await this.getPlan(input.planCode);
    if (!targetPlan.isActive) {
      throw new CommercialError(`Plan "${targetPlan.planCode}" is currently archived.`, 400, 'PLAN_INACTIVE');
    }

    const current = await this.store.getOrCreateSubscription(input.tenantId);
    const interval: BillingInterval = input.billingInterval ?? current.billingInterval ?? 'monthly';
    const now = new Date();
    const periodDays = input.startTrialDays
      ? input.startTrialDays
      : interval === 'annual'
        ? 365
        : 30;
    const periodStart = now.toISOString();
    const periodEnd = new Date(now.getTime() + periodDays * 86_400_000).toISOString();
    const nextStatus: SubscriptionLifecycleStatus =
      input.startTrialDays && input.startTrialDays > 0 ? 'trial' : 'active';

    const saved = await this.store.saveSubscription({
      subscriptionId: current.subscriptionId,
      tenantId: input.tenantId,
      planCode: targetPlan.planCode,
      pricingVersion: targetPlan.pricingVersion,
      billingInterval: interval,
      status: nextStatus,
      provider: input.provider ?? current.provider,
      providerSubscriptionId:
        input.providerSubscriptionId !== undefined
          ? input.providerSubscriptionId
          : current.providerSubscriptionId,
      trialEndsAt: input.startTrialDays ? periodEnd : null,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      suspendedAt: null,
      expiredAt: null,
      graceUntil: null,
      metadata: {
        ...current.metadata,
        previousPlanCode: current.planCode,
        dataPreserved: true,
        lastChangedAt: periodStart,
      },
      createdAt: current.createdAt,
    });

    // Keep legacy `subscriptions` table synchronized without breaking Phase E code
    if (input.syncLegacySubscriptionsTable !== false) {
      try {
        await getDatabase().upsertSubscription({
          orgId: input.tenantId,
          planCode: targetPlan.planCode,
          status: 'active',
          provider: saved.provider === 'none' ? null : saved.provider,
          providerSubscriptionId: saved.providerSubscriptionId,
          monthlyRequestLimit: targetPlan.includedRequests,
          monthlyCreditLimit: targetPlan.includedRequests,
          maxProjects: targetPlan.maxProjects,
          maxApiKeys: targetPlan.maxApiKeys,
          retentionDays: targetPlan.retentionDays,
          currentPeriodStart: saved.currentPeriodStart,
          currentPeriodEnd: saved.currentPeriodEnd,
          cancelAtPeriodEnd: false,
        });
      } catch {
        // Resilient when unit tests run CommercialStore standalone without org row in `organizations`
      }
    }

    await this.safeAuditLog({
      orgId: input.tenantId,
      userId: input.actorUserId ?? null,
      action: 'commercial.subscription_changed',
      resourceType: 'subscription',
      resourceId: saved.subscriptionId,
      metadata: {
        fromPlan: current.planCode,
        toPlan: saved.planCode,
        billingInterval: interval,
        status: saved.status,
      },
    });

    return saved;
  }

  /**
   * Lifecycle state machine transition (`trial`, `active`, `past_due`, `suspended`, `cancelled`, `expired`).
   * Preserves all customer data regardless of status.
   */
  async transitionLifecycleStatus(input: {
    tenantId: string;
    status: SubscriptionLifecycleStatus;
    cancelAtPeriodEnd?: boolean;
    reason?: string;
    actorUserId?: string | null;
    graceDays?: number;
  }): Promise<CommercialSubscriptionRecord> {
    if (!ALLOWED_LIFECYCLE_STATUSES.has(input.status)) {
      throw new CommercialError(`Invalid subscription status "${input.status}".`, 400, 'INVALID_STATUS');
    }
    const current = await this.store.getOrCreateSubscription(input.tenantId);
    const nowIso = new Date().toISOString();
    const graceUntil =
      input.status === 'past_due' && input.graceDays
        ? new Date(Date.now() + input.graceDays * 86_400_000).toISOString()
        : current.graceUntil;

    const updated = await this.store.saveSubscription({
      ...current,
      status: input.status,
      cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? (input.status === 'cancelled' ? true : current.cancelAtPeriodEnd),
      cancelledAt: input.status === 'cancelled' ? current.cancelledAt || nowIso : current.cancelledAt,
      suspendedAt: input.status === 'suspended' ? nowIso : current.suspendedAt,
      expiredAt: input.status === 'expired' ? nowIso : current.expiredAt,
      graceUntil,
      metadata: {
        ...current.metadata,
        lastLifecycleReason: input.reason || null,
        dataPreserved: true,
      },
    });

    try {
      const legacyStatus =
        input.status === 'cancelled' || input.status === 'expired'
          ? 'canceled'
          : input.status === 'suspended'
            ? 'unpaid'
            : input.status === 'past_due'
              ? 'past_due'
              : 'active';
      const plan = await this.getPlan(updated.planCode);
      await getDatabase().upsertSubscription({
        orgId: input.tenantId,
        planCode: updated.planCode,
        status: legacyStatus,
        provider: updated.provider === 'none' ? null : updated.provider,
        providerSubscriptionId: updated.providerSubscriptionId,
        monthlyRequestLimit: plan.includedRequests,
        monthlyCreditLimit: plan.includedRequests,
        maxProjects: plan.maxProjects,
        maxApiKeys: plan.maxApiKeys,
        retentionDays: plan.retentionDays,
        currentPeriodStart: updated.currentPeriodStart,
        currentPeriodEnd: updated.currentPeriodEnd,
        cancelAtPeriodEnd: updated.cancelAtPeriodEnd,
      });
    } catch {}

    await this.safeAuditLog({
      orgId: input.tenantId,
      userId: input.actorUserId ?? null,
      action: `commercial.subscription_${input.status}`,
      resourceType: 'subscription',
      resourceId: updated.subscriptionId,
      metadata: {reason: input.reason ?? null, cancelAtPeriodEnd: updated.cancelAtPeriodEnd},
    });

    return updated;
  }

  /**
   * Computes current unbilled period estimate from live metered usage & plan configuration.
   * Explicitly returns `estimatedStatus: 'estimated_unbilled'` to distinguish from finalized invoices.
   */
  async calculateEstimatedPeriodCharges(
    tenantId: string,
    periodKey = currentPeriodKey()
  ): Promise<{
    estimatedStatus: 'estimated_unbilled';
    periodKey: string;
    planCode: string;
    billingInterval: BillingInterval;
    baseSubscriptionCents: number;
    usageOverageCents: number;
    meteredChargesCents: number;
    adjustmentsCreditCents: number;
    estimatedTotalCents: number;
    currency: string;
    lineItems: InvoiceLineItem[];
  }> {
    const sub = await this.store.getOrCreateSubscription(tenantId);
    const plan = await this.getPlan(sub.planCode);
    const account = await this.store.getOrCreateBillingAccount(tenantId);
    const aggs = await this.store.listUsageAggregations(tenantId, periodKey);
    const live = await this.store.getLivePlatformConsumption(tenantId, periodKey);
    const adjustments = await this.store.listAdjustments(tenantId);

    const baseSubscriptionCents =
      sub.billingInterval === 'annual'
        ? (plan.annualPriceCents ?? 0)
        : (plan.monthlyPriceCents ?? 0);

    const lineItems: InvoiceLineItem[] = [
      {
        description: `${plan.displayName} Plan (${sub.billingInterval} base fee)`,
        category: 'subscription_base',
        quantity: 1,
        unit: sub.billingInterval,
        unitPriceCents: baseSubscriptionCents,
        amountCents: baseSubscriptionCents,
      },
    ];

    let meteredChargesCents = 0;
    for (const a of aggs) {
      if (a.estimatedCostCents > 0) {
        const roundedCents = Math.round(a.estimatedCostCents);
        meteredChargesCents += roundedCents;
        lineItems.push({
          description: `Metered ${a.usageCategory}${a.providerName ? ` (${a.providerName})` : ''}`,
          category: a.usageCategory,
          quantity: Number(a.totalQuantity.toFixed(4)),
          unit: a.unit,
          unitPriceCents: a.totalQuantity > 0 ? Number((a.estimatedCostCents / a.totalQuantity).toFixed(4)) : 0,
          amountCents: roundedCents,
        });
      }
    }

    // Overage calculation based on configurable plan overage rules
    let usageOverageCents = 0;
    const reqOverage = Math.max(0, live.meteredRequestsCount - plan.includedRequests);
    if (reqOverage > 0 && plan.overage.requestPer1kCents) {
      const units1k = Math.ceil(reqOverage / 1000);
      const cents = units1k * plan.overage.requestPer1kCents;
      usageOverageCents += cents;
      lineItems.push({
        description: `Request overage (${reqOverage.toLocaleString()} requests above ${plan.includedRequests.toLocaleString()} included)`,
        category: 'request_overage',
        quantity: units1k,
        unit: '1k_requests',
        unitPriceCents: plan.overage.requestPer1kCents,
        amountCents: cents,
      });
    }

    const tokOverage = Math.max(0, live.meteredTokensCount - plan.includedTokens);
    if (tokOverage > 0 && plan.overage.tokenPer1mCents) {
      const units1m = Number((tokOverage / 1_000_000).toFixed(4));
      const cents = Math.ceil(units1m * plan.overage.tokenPer1mCents);
      usageOverageCents += cents;
      lineItems.push({
        description: `Token overage (${tokOverage.toLocaleString()} tokens above ${plan.includedTokens.toLocaleString()} included)`,
        category: 'token_overage',
        quantity: units1m,
        unit: '1m_tokens',
        unitPriceCents: plan.overage.tokenPer1mCents,
        amountCents: cents,
      });
    }

    const periodPrefix = `${periodKey}`;
    let adjustmentsCreditCents = 0;
    for (const adj of adjustments) {
      if (!adj.invoiceId && adj.createdAt.startsWith(periodPrefix)) {
        if (adj.adjustmentType === 'credit' || adj.adjustmentType === 'waiver') {
          adjustmentsCreditCents -= Math.abs(adj.amountCents);
        } else if (adj.adjustmentType === 'debit') {
          adjustmentsCreditCents += Math.abs(adj.amountCents);
        }
      }
    }

    const rawTotal = baseSubscriptionCents + usageOverageCents + meteredChargesCents + adjustmentsCreditCents;
    const estimatedTotalCents = Math.max(0, Math.round(rawTotal));

    return {
      estimatedStatus: 'estimated_unbilled',
      periodKey,
      planCode: plan.planCode,
      billingInterval: sub.billingInterval,
      baseSubscriptionCents,
      usageOverageCents,
      meteredChargesCents,
      adjustmentsCreditCents,
      estimatedTotalCents,
      currency: account.currency,
      lineItems,
    };
  }

  async generateAndSaveInvoice(input: {
    tenantId: string;
    periodKey?: string;
    finalize?: boolean;
    markPaid?: boolean;
    provider?: string;
    externalInvoiceId?: string | null;
    hostedUrl?: string | null;
  }): Promise<CommercialInvoiceRecord> {
    const periodKey = input.periodKey || currentPeriodKey();
    const sub = await this.store.getOrCreateSubscription(input.tenantId);
    const est = await this.calculateEstimatedPeriodCharges(input.tenantId, periodKey);
    const nowIso = new Date().toISOString();
    const invoiceId = `cinv_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const status = input.markPaid ? 'paid' : input.finalize ? 'finalized' : 'draft';

    const inv = await this.store.saveInvoice({
      invoiceId,
      tenantId: input.tenantId,
      subscriptionId: sub.subscriptionId,
      planCode: est.planCode,
      billingInterval: est.billingInterval,
      periodStart: sub.currentPeriodStart,
      periodEnd: sub.currentPeriodEnd,
      status,
      currency: est.currency,
      subtotalCents: est.baseSubscriptionCents,
      usageChargesCents: est.usageOverageCents + est.meteredChargesCents,
      adjustmentsCents: est.adjustmentsCreditCents,
      totalCents: est.estimatedTotalCents,
      amountPaidCents: input.markPaid ? est.estimatedTotalCents : 0,
      amountRefundedCents: 0,
      provider: input.provider || sub.provider || 'none',
      externalInvoiceId: input.externalInvoiceId ?? null,
      hostedUrl: input.hostedUrl ?? null,
      lineItems: est.lineItems,
      finalizedAt: input.finalize || input.markPaid ? nowIso : null,
      paidAt: input.markPaid ? nowIso : null,
    });

    if (inv.status === 'finalized' || inv.status === 'paid') {
      try {
        await getDatabase().saveInvoice({
          invoiceId: inv.invoiceId,
          orgId: inv.tenantId,
          planCode: inv.planCode,
          amountCents: inv.totalCents,
          currency: inv.currency,
          status: inv.status,
          periodStart: inv.periodStart,
          periodEnd: inv.periodEnd,
          externalInvoiceId: inv.externalInvoiceId,
          externalUrl: inv.hostedUrl,
        });
      } catch {}
    }

    return inv;
  }

  async applyBillingAdjustment(input: {
    tenantId: string;
    invoiceId?: string | null;
    adjustmentType: BillingAdjustmentRecord['adjustmentType'];
    amountCents: number;
    currency?: string;
    reason: string;
    createdByUserId?: string | null;
  }): Promise<BillingAdjustmentRecord> {
    if (!Number.isFinite(input.amountCents) || input.amountCents === 0) {
      throw new CommercialError('Adjustment amountCents must be a non-zero integer.', 400, 'VALIDATION_ERROR');
    }
    if (!input.reason?.trim()) {
      throw new CommercialError('Adjustment reason is required.', 400, 'VALIDATION_ERROR');
    }

    const adj = await this.store.createAdjustment({
      tenantId: input.tenantId,
      invoiceId: input.invoiceId ?? null,
      adjustmentType: input.adjustmentType,
      amountCents: Math.round(input.amountCents),
      currency: input.currency || 'usd',
      reason: input.reason.trim(),
      createdByUserId: input.createdByUserId ?? null,
    });

    if (input.invoiceId) {
      const inv = await this.store.getInvoice(input.invoiceId);
      if (inv && inv.tenantId === input.tenantId) {
        const delta =
          input.adjustmentType === 'credit' || input.adjustmentType === 'waiver'
            ? -Math.abs(adj.amountCents)
            : input.adjustmentType === 'debit'
              ? Math.abs(adj.amountCents)
              : 0;
        const nextRefunded =
          input.adjustmentType === 'refund'
            ? inv.amountRefundedCents + Math.abs(adj.amountCents)
            : inv.amountRefundedCents;
        const nextStatus =
          input.adjustmentType === 'refund'
            ? nextRefunded >= inv.amountPaidCents && inv.amountPaidCents > 0
              ? 'refunded'
              : 'partially_refunded'
            : inv.status;
        await this.store.saveInvoice({
          ...inv,
          adjustmentsCents: inv.adjustmentsCents + delta,
          totalCents: Math.max(0, inv.totalCents + delta),
          amountRefundedCents: nextRefunded,
          status: nextStatus,
        });
      }
    }

    await this.safeAuditLog({
      orgId: input.tenantId,
      userId: input.createdByUserId ?? null,
      action: `commercial.adjustment_${input.adjustmentType}`,
      resourceType: 'billing_adjustment',
      resourceId: adj.adjustmentId,
      metadata: {
        invoiceId: adj.invoiceId,
        amountCents: adj.amountCents,
        reason: adj.reason,
      },
    });

    return adj;
  }

  private async safeAuditLog(input: {
    orgId: string | null;
    userId: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    try {
      await getDatabase().recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId: input.orgId,
        userId: input.userId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: input.metadata,
      });
    } catch {}
  }
}
