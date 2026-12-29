/**
 * OriginZero Phase 10 — Server-Side Concurrency-Safe Quota & Spending Engine.
 *
 * Guarantees:
 * - Server-authoritative enforcement (never depends on client checks).
 * - Atomic serialized reservation (`reserveUsageAndCheckQuota`) so concurrent bursts
 *   cannot bypass `monthlySpendingLimitCents` or `monthlyRequestLimit` via TOCTOU race conditions.
 * - Supports soft warning thresholds, hard enforcement, temporary grace overages,
 *   and audited administrator overrides (`mi_quota_policies`).
 */
import crypto from 'node:crypto';
import {getDatabase} from '../../db/index.ts';
import {CommercialStore, currentPeriodKey} from './commercialStore.ts';
import {PricingEngine} from './pricingEngine.ts';
import {
  CommercialError,
  type QuotaCheckRequest,
  type QuotaCheckResult,
  type QuotaPolicyRecord,
  type UsageEventInput,
  type UsageEventRecord,
} from './types.ts';

export class QuotaEngine {
  readonly store: CommercialStore;
  readonly pricing: PricingEngine;

  constructor(deps: {store?: CommercialStore; pricing?: PricingEngine} = {}) {
    this.store = deps.store ?? new CommercialStore();
    this.pricing = deps.pricing ?? new PricingEngine(this.store);
  }

  async resolveEffectiveLimits(tenantId: string) {
    const [sub, plan, account, override] = await Promise.all([
      this.store.getOrCreateSubscription(tenantId),
      this.store.getOrCreateSubscription(tenantId).then((s) => this.pricing.getPlan(s.planCode)),
      this.store.getOrCreateBillingAccount(tenantId),
      this.store.getQuotaPolicy(tenantId),
    ]);

    return {
      subscription: sub,
      plan,
      account,
      override,
      limits: {
        monthlyRequestLimit: override?.monthlyRequestLimit ?? plan.includedRequests,
        monthlyTokenLimit: override?.monthlyTokenLimit ?? plan.includedTokens,
        storageLimitBytes: override?.storageLimitBytes ?? plan.includedStorageBytes,
        maxProjects: plan.maxProjects,
        maxApiKeys: plan.maxApiKeys,
        maxConnectors: override?.maxConnectors ?? plan.maxConnectors,
        maxSpaces: override?.maxSpaces ?? plan.maxSpaces,
        maxEvalRuns: override?.maxEvalRuns ?? plan.maxEvalRuns,
        maxMonitoringRules: override?.maxMonitoringRules ?? plan.maxMonitoringRules,
        maxWatches: plan.maxWatches ?? 5,
        maxWatchChecksPerDay: plan.maxWatchChecksPerDay ?? 100,
        maxLiveChecksPerDay: plan.maxLiveChecksPerDay ?? 5,
        maxConcurrency: override?.maxConcurrentRequests ?? plan.maxConcurrency,
        monthlySpendingLimitCents:
          override?.monthlySpendingLimitCents !== undefined && override?.monthlySpendingLimitCents !== null
            ? override.monthlySpendingLimitCents
            : account.monthlySpendingLimitCents !== null
              ? account.monthlySpendingLimitCents
              : plan.defaultSpendingLimitCents,
        allowOverage: override?.allowOverage ?? account.allowTemporaryOverage,
        overageGracePct: override?.overageGracePct ?? account.overageGracePct,
        softWarningPct: override?.softWarningPct ?? account.softAlertThresholdPct,
      },
    };
  }

  /**
   * Non-mutating read/pre-flight check of quotas, spending limits, resource counts, and lifecycle status.
   */
  async checkQuota(req: QuotaCheckRequest): Promise<QuotaCheckResult> {
    return this.evaluateQuotaInternal(req);
  }

  private async evaluateQuotaInternal(req: QuotaCheckRequest): Promise<QuotaCheckResult> {
    const [{subscription, limits}, live] = await Promise.all([
      this.resolveEffectiveLimits(req.tenantId),
      this.store.getLivePlatformConsumption(req.tenantId),
    ]);

    const currentUsage = {
      requests: live.meteredRequestsCount,
      tokens: live.meteredTokensCount,
      storageBytes: live.vaultStorageBytes,
      estimatedSpendCents: Math.round(live.meteredEstimatedSpendCents),
    };

    const warnings: string[] = [];

    if (subscription.status === 'suspended' || subscription.status === 'expired' || subscription.status === 'cancelled') {
      return {
        allowed: false,
        reason: `Subscription status is "${subscription.status}". Update billing to resume metered operations (existing customer data remains preserved).`,
        code: 'SUBSCRIPTION_SUSPENDED',
        statusCode: 402,
        softWarning: false,
        warnings,
        effectiveLimits: limits,
        currentUsage,
      };
    }

    const graceFactor = limits.allowOverage ? 1 + Math.max(0, limits.overageGracePct) / 100 : 1;

    // 1. Concurrency check
    if (req.currentConcurrency !== undefined && req.currentConcurrency > limits.maxConcurrency) {
      return {
        allowed: false,
        reason: `Concurrency limit reached (${limits.maxConcurrency} active requests max).`,
        code: 'CONCURRENCY_LIMIT_REACHED',
        statusCode: 429,
        softWarning: true,
        warnings,
        effectiveLimits: limits,
        currentUsage,
      };
    }

    // 2. Resource count checks (projects, keys, connectors, spaces, evals, monitoring rules)
    if (req.resourceCountType) {
      const counts: Record<NonNullable<QuotaCheckRequest['resourceCountType']>, {used: number; limit: number; label: string}> = {
        projects: {used: req.currentResourceCount ?? live.projectsCount, limit: limits.maxProjects, label: 'projects'},
        api_keys: {used: req.currentResourceCount ?? live.apiKeysCount, limit: limits.maxApiKeys, label: 'API keys'},
        connectors: {used: req.currentResourceCount ?? live.connectorsCount, limit: limits.maxConnectors, label: 'connectors'},
        spaces: {used: req.currentResourceCount ?? live.spacesCount, limit: limits.maxSpaces, label: 'Knowledge Spaces'},
        eval_runs: {used: req.currentResourceCount ?? live.evalRunsCount, limit: limits.maxEvalRuns, label: 'monthly model evaluation runs'},
        monitoring_rules: {used: req.currentResourceCount ?? live.monitoringRulesCount, limit: limits.maxMonitoringRules, label: 'monitoring rules'},
        watches: {used: req.currentResourceCount ?? live.watchesCount, limit: limits.maxWatches, label: 'source watches'},
      };
      const entry = counts[req.resourceCountType];
      if (entry.used >= entry.limit) {
        return {
          allowed: false,
          reason: `Plan limit reached: ${subscription.planCode} allows up to ${entry.limit} ${entry.label}.`,
          code: 'PLAN_LIMIT_REACHED',
          statusCode: 403,
          softWarning: true,
          warnings,
          effectiveLimits: limits,
          currentUsage,
        };
      }
      if (entry.limit > 0 && ((entry.used + 1) / entry.limit) * 100 >= limits.softWarningPct) {
        warnings.push(`Approaching ${entry.label} limit (${entry.used}/${entry.limit}).`);
      }
    }

    // 3. Monthly request quota
    const nextRequests = currentUsage.requests + (req.projectedRequests ?? 0);
    if (req.projectedRequests && nextRequests > Math.floor(limits.monthlyRequestLimit * graceFactor)) {
      return {
        allowed: false,
        reason: `Monthly request quota (${limits.monthlyRequestLimit.toLocaleString()}) exhausted for plan ${subscription.planCode}.`,
        code: 'QUOTA_EXCEEDED',
        statusCode: 402,
        softWarning: true,
        warnings,
        effectiveLimits: limits,
        currentUsage,
      };
    }
    if (limits.monthlyRequestLimit > 0 && (nextRequests / limits.monthlyRequestLimit) * 100 >= limits.softWarningPct) {
      warnings.push(`Request usage reached ${Math.round((nextRequests / limits.monthlyRequestLimit) * 100)}% of monthly allowance.`);
    }

    // 4. Monthly token quota
    const nextTokens = currentUsage.tokens + (req.projectedTokens ?? 0);
    if (req.projectedTokens && nextTokens > Math.floor(limits.monthlyTokenLimit * graceFactor)) {
      return {
        allowed: false,
        reason: `Monthly AI token allowance (${limits.monthlyTokenLimit.toLocaleString()}) exhausted.`,
        code: 'QUOTA_EXCEEDED',
        statusCode: 402,
        softWarning: true,
        warnings,
        effectiveLimits: limits,
        currentUsage,
      };
    }

    // 5. Storage quota
    const nextStorage = currentUsage.storageBytes + (req.projectedStorageBytes ?? 0);
    if (req.projectedStorageBytes && nextStorage > Math.floor(limits.storageLimitBytes * graceFactor)) {
      return {
        allowed: false,
        reason: `Raw Vault storage limit (${Math.round(limits.storageLimitBytes / (1024 * 1024))} MB) exceeded.`,
        code: 'QUOTA_EXCEEDED',
        statusCode: 402,
        softWarning: true,
        warnings,
        effectiveLimits: limits,
        currentUsage,
      };
    }

    // 6. Monthly spending cap (cents) — strict hard cap unless overage grace explicitly configured
    if (limits.monthlySpendingLimitCents !== null) {
      const nextSpend = Number((live.meteredEstimatedSpendCents + (req.projectedSpendCents ?? 0)).toFixed(4));
      const effectiveSpendCap = Math.floor(limits.monthlySpendingLimitCents * graceFactor);
      if (nextSpend > effectiveSpendCap && (req.projectedSpendCents ?? 0) > 0) {
        return {
          allowed: false,
          reason: `Monthly spending limit ($${(limits.monthlySpendingLimitCents / 100).toFixed(2)}) reached or exceeded by this request.`,
          code: 'SPENDING_LIMIT_EXCEEDED',
          statusCode: 402,
          softWarning: true,
          warnings,
          effectiveLimits: limits,
          currentUsage,
        };
      }
      if (
        limits.monthlySpendingLimitCents > 0 &&
        (nextSpend / limits.monthlySpendingLimitCents) * 100 >= limits.softWarningPct
      ) {
        warnings.push(
          `Monthly spending reached ${Math.round((nextSpend / limits.monthlySpendingLimitCents) * 100)}% of cap ($${(limits.monthlySpendingLimitCents / 100).toFixed(2)}).`
        );
      }
    }

    return {
      allowed: true,
      softWarning: warnings.length > 0,
      warnings,
      effectiveLimits: limits,
      currentUsage,
    };
  }

  /**
   * Race-safe atomic check + reservation: serializes inside `store.runSerialized`
   * so simultaneous requests cannot exceed `monthlySpendingLimitCents` or `monthlyRequestLimit`.
   */
  async reserveQuotaAndMeterAtomic(input: {
    quotaRequest: QuotaCheckRequest;
    usageEvent: UsageEventInput;
  }): Promise<{
    quota: QuotaCheckResult;
    usage: {inserted: boolean; duplicate: boolean; event: UsageEventRecord};
  }> {
    await this.store.ensureSeeded();
    return this.store.runSerialized(async () => {
      const meterCode = input.usageEvent.meterCode || input.usageEvent.usageCategory;
      const meter = await this.store.getMeter(meterCode);
      const sub = await this.store.getOrCreateSubscription(input.usageEvent.tenantId);

      const unit = input.usageEvent.unit || meter?.unit || 'units';
      const unitPriceCents =
        input.usageEvent.unitPriceCents !== undefined
          ? Number(input.usageEvent.unitPriceCents)
          : Number(meter?.defaultUnitPriceCents ?? 0);
      const ratedCostCents = Number((input.usageEvent.quantity * unitPriceCents).toFixed(4));

      // Check idempotency first inside the transaction: if duplicate, succeed idempotently without re-charging
      const existing = await this.store.queryOne(
        `SELECT * FROM mi_usage_events WHERE tenant_id = ? AND idempotency_key = ?`,
        [input.usageEvent.tenantId, input.usageEvent.idempotencyKey]
      );

      const projectedQuotaReq: QuotaCheckRequest = {
        ...input.quotaRequest,
        projectedSpendCents: input.quotaRequest.projectedSpendCents ?? ratedCostCents,
      };

      const check = await this.evaluateQuotaInternal(projectedQuotaReq);
      if (!existing && !check.allowed) {
        throw new CommercialError(
          check.reason || 'Quota or spending limit exceeded.',
          check.statusCode || 402,
          check.code || 'QUOTA_EXCEEDED'
        );
      }

      const occurredAt = input.usageEvent.occurredAt || new Date().toISOString();
      const usageRes = await this.store.insertUsageEventInCurrentTx({
        ...input.usageEvent,
        meterCode,
        unit,
        unitPriceCents,
        ratedCostCents,
        pricingVersion: input.usageEvent.pricingVersion || sub.pricingVersion || 'v1',
        periodKey: occurredAt.slice(0, 7),
        aggregationType: meter?.aggregationType ?? 'sum',
        occurredAt,
      });

      return {quota: check, usage: usageRes};
    });
  }

  async setAdminOverride(
    tenantId: string,
    updates: Partial<Omit<QuotaPolicyRecord, 'policyId' | 'tenantId' | 'updatedAt'>>,
    adminUserId: string | null
  ): Promise<QuotaPolicyRecord> {
    if (!updates.overrideReason?.trim()) {
      throw new CommercialError('overrideReason is required when saving an administrator quota override.', 400, 'VALIDATION_ERROR');
    }
    const policy = await this.store.upsertQuotaPolicy(tenantId, {
      ...updates,
      updatedByUserId: adminUserId,
    });

    try {
      await getDatabase().recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId: tenantId,
        userId: adminUserId,
        action: 'commercial.admin_quota_override',
        resourceType: 'quota_policy',
        resourceId: policy.policyId,
        metadata: {
          reason: policy.overrideReason,
          monthlyRequestLimit: policy.monthlyRequestLimit,
          monthlyTokenLimit: policy.monthlyTokenLimit,
          monthlySpendingLimitCents: policy.monthlySpendingLimitCents,
          allowOverage: policy.allowOverage,
        },
      });
    } catch {}

    return policy;
  }
}
