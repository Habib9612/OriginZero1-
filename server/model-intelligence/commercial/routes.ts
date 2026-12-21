/**
 * OriginZero Phase 10 — Commercial Platform API & Admin Console Routes.
 *
 * Mounts:
 * - Raw webhook handler: POST /api/commercial/webhooks/:provider (before express.json)
 * - Customer self-serve onboarding, metering, quotas, plans, invoices, checkout/portal
 * - Administrator-only commercial console routes (/admin/*) strictly gated to
 *   `tenant.authMode === 'admin_key'` or `user.role === 'admin'`.
 */
import crypto from 'node:crypto';
import express, {type NextFunction, type Request, type RequestHandler, type Response} from 'express';
import {getDatabase} from '../../db/index.ts';
import {requireOrgRole} from '../../security/customerAuth.ts';
import type {TenantContext} from '../../types.ts';
import {currentPeriodKey} from './commercialStore.ts';
import type {MeteringService} from './meteringService.ts';
import type {OnboardingService} from './onboardingService.ts';
import type {PaymentRouterService} from './paymentProvider.ts';
import type {PricingEngine} from './pricingEngine.ts';
import type {QuotaEngine} from './quotaEngine.ts';
import {
  CommercialError,
  type BillingInterval,
  type PaymentProviderId,
  type QuotaCheckRequest,
  type SubscriptionLifecycleStatus,
  type UsageCategory,
} from './types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

function wrapAsync(fn: (req: RequestWithTenant, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as RequestWithTenant, res, next)).catch((err) => {
      if (err instanceof CommercialError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return next(err);
    });
  };
}

function resolveTenantScope(req: RequestWithTenant): {tenantId: string; tenant: TenantContext} {
  const tenant = req.tenant;
  if (!tenant) {
    throw new CommercialError('Authentication required.', 401, 'UNAUTHORIZED');
  }
  return {tenantId: tenant.orgId || tenant.tenantId, tenant};
}

const requireCommercialAdmin: RequestHandler = wrapAsync(async (req, res, next) => {
  const tenant = req.tenant;
  if (!tenant) {
    return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
  }
  if (tenant.authMode === 'admin_key') {
    return next();
  }
  if (tenant.authMode === 'customer_session' && tenant.userId) {
    const user = await getDatabase().getUserById(tenant.userId);
    if (user && user.role === 'admin') {
      return next();
    }
  }
  return res.status(403).json({
    error: 'Administrator privileges required to access the Commercial Admin Console.',
    code: 'ADMIN_REQUIRED',
  });
});

export function createCommercialWebhookRouter(paymentRouter: PaymentRouterService): express.Router {
  const router = express.Router();

  router.post(
    '/:provider',
    express.raw({type: 'application/json', limit: '256kb'}),
    wrapAsync(async (req, res) => {
      const provider = String(req.params.provider || '').toLowerCase() as PaymentProviderId;
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body ?? {});

      const outcome = await paymentRouter.handleVerifiedWebhook({
        provider,
        rawBody,
        headers: req.headers,
      });
      return res.status(200).json(outcome);
    })
  );

  return router;
}

export interface CommercialRouterDeps {
  meteringService: MeteringService;
  pricingEngine: PricingEngine;
  paymentRouter: PaymentRouterService;
  quotaEngine: QuotaEngine;
  onboardingService: OnboardingService;
  verifiedEmailGuard?: RequestHandler;
}

export function createCommercialRouter(deps: CommercialRouterDeps): express.Router {
  const router = express.Router();
  const {meteringService, pricingEngine, paymentRouter, quotaEngine, onboardingService} = deps;
  const emailGuard: RequestHandler = deps.verifiedEmailGuard ?? ((_req, _res, next) => next());
  const ownerOrAdminRole = requireOrgRole(['owner', 'admin']);

  const allowOrgMutation: RequestHandler = (req, res, next) => {
    const tenant = (req as RequestWithTenant).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    if (tenant.authMode === 'admin_key') return next();
    if (tenant.authMode === 'api_key') {
      return emailGuard(req, res, next);
    }
    return emailGuard(req, res, (err?: unknown) => {
      if (err) return next(err);
      return ownerOrAdminRole(req, res, next);
    });
  };

  // =========================================================================
  // Plans, Payment Providers & Self-Service Onboarding
  // =========================================================================

  router.get(
    '/plans',
    wrapAsync(async (_req, res) => {
      const plans = await pricingEngine.listPlans();
      return res.json({
        pricingNote: 'Initial configurable tier templates stored in database; modifiable by platform admins.',
        plans,
      });
    })
  );

  router.get(
    '/payment-providers',
    wrapAsync(async (_req, res) => {
      return res.json({
        providers: paymentRouter.listProviderStatuses(),
      });
    })
  );

  router.get(
    '/onboarding',
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const state = await onboardingService.getOnboardingState({
        tenantId,
        userId: tenant.userId ?? null,
        emailVerified: tenant.emailVerified,
      });
      return res.json(state);
    })
  );

  router.post(
    '/onboarding/events',
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const eventName = typeof req.body?.eventName === 'string' ? req.body.eventName.trim() : '';
      if (!eventName) {
        throw new CommercialError('eventName is required.', 400, 'VALIDATION_ERROR');
      }
      const milestoneStep =
        typeof req.body?.milestoneStep === 'string' && req.body.milestoneStep.trim()
          ? req.body.milestoneStep.trim()
          : null;
      const projectId =
        typeof req.body?.projectId === 'string' && req.body.projectId.trim()
          ? req.body.projectId.trim()
          : tenant.projectId ?? null;
      const properties =
        req.body?.properties && typeof req.body.properties === 'object' ? req.body.properties : {};

      const recorded = await onboardingService.trackEvent({
        tenantId,
        userId: tenant.userId ?? null,
        projectId,
        eventName,
        milestoneStep,
        properties,
      });
      return res.status(201).json({event: recorded});
    })
  );

  router.get(
    '/analytics/summary',
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const summary = await onboardingService.getProductAnalyticsSummary(tenantId);
      return res.json(summary);
    })
  );

  // =========================================================================
  // Subscription, Billing Account, Estimated Charges & Invoices
  // =========================================================================

  router.get(
    '/subscription',
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const periodKey =
        typeof req.query.periodKey === 'string' && /^\d{4}-\d{2}$/.test(req.query.periodKey)
          ? req.query.periodKey
          : currentPeriodKey();

      const [{subscription, plan, account, override, limits}, estimatedCurrentBill, invoices, adjustments, usage] =
        await Promise.all([
          quotaEngine.resolveEffectiveLimits(tenantId),
          pricingEngine.calculateEstimatedPeriodCharges(tenantId, periodKey),
          pricingEngine.store.listInvoices(tenantId, 50),
          pricingEngine.store.listAdjustments(tenantId),
          meteringService.getUsageBreakdown(tenantId, periodKey),
        ]);

      return res.json({
        tenantId,
        subscription,
        plan,
        account,
        quotaOverride: override,
        effectiveLimits: limits,
        estimatedCurrentBill,
        invoices,
        adjustments,
        usage,
        providers: paymentRouter.listProviderStatuses(),
      });
    })
  );

  router.patch(
    '/account',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const body = req.body ?? {};
      const updated = await pricingEngine.store.updateBillingAccount(tenantId, {
        ...(body.billingEmail !== undefined ? {billingEmail: body.billingEmail ? String(body.billingEmail).trim() : null} : {}),
        ...(body.companyName !== undefined ? {companyName: body.companyName ? String(body.companyName).trim() : null} : {}),
        ...(typeof body.countryCode === 'string' && body.countryCode.trim()
          ? {countryCode: body.countryCode.trim().toUpperCase().slice(0, 4)}
          : {}),
        ...(body.taxId !== undefined ? {taxId: body.taxId ? String(body.taxId).trim() : null} : {}),
        ...(typeof body.currency === 'string' && body.currency.trim()
          ? {currency: body.currency.trim().toLowerCase().slice(0, 6)}
          : {}),
        ...(body.preferredProvider ? {preferredProvider: String(body.preferredProvider) as PaymentProviderId} : {}),
        ...(body.monthlySpendingLimitCents !== undefined
          ? {
              monthlySpendingLimitCents:
                body.monthlySpendingLimitCents === null
                  ? null
                  : Math.max(0, Math.round(Number(body.monthlySpendingLimitCents))),
            }
          : {}),
        ...(body.softAlertThresholdPct !== undefined
          ? {softAlertThresholdPct: Math.max(10, Math.min(100, Math.round(Number(body.softAlertThresholdPct))))}
          : {}),
        ...(body.allowTemporaryOverage !== undefined ? {allowTemporaryOverage: Boolean(body.allowTemporaryOverage)} : {}),
        ...(body.overageGracePct !== undefined
          ? {overageGracePct: Math.max(0, Math.min(100, Math.round(Number(body.overageGracePct))))}
          : {}),
      });

      try {
        await getDatabase().recordAuditLog({
          auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          orgId: tenantId,
          userId: tenant.userId ?? null,
          action: 'commercial.billing_account_updated',
          resourceType: 'billing_account',
          resourceId: tenantId,
          metadata: {
            preferredProvider: updated.preferredProvider,
            monthlySpendingLimitCents: updated.monthlySpendingLimitCents,
            allowTemporaryOverage: updated.allowTemporaryOverage,
          },
        });
      } catch {}

      return res.json({account: updated});
    })
  );

  router.post(
    '/subscription/change',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const planCode = typeof req.body?.planCode === 'string' ? req.body.planCode.trim().toUpperCase() : '';
      if (!planCode) {
        throw new CommercialError('planCode is required.', 400, 'VALIDATION_ERROR');
      }
      const billingInterval: BillingInterval = req.body?.billingInterval === 'annual' ? 'annual' : 'monthly';
      const startTrialDays =
        typeof req.body?.startTrialDays === 'number' && req.body.startTrialDays > 0
          ? Math.min(30, Math.round(req.body.startTrialDays))
          : undefined;

      const subscription = await pricingEngine.changeSubscriptionPlan({
        tenantId,
        planCode,
        billingInterval,
        startTrialDays,
        actorUserId: tenant.userId ?? null,
      });

      await onboardingService.trackEvent({
        tenantId,
        userId: tenant.userId ?? null,
        eventName: 'subscription_plan_changed',
        milestoneStep: 'choose_plan',
        properties: {planCode: subscription.planCode, billingInterval},
      });

      return res.json({
        subscription,
        dataPreserved: true,
        message: `Workspace updated to ${subscription.planCode} (${billingInterval}). All existing data remains preserved.`,
      });
    })
  );

  router.post(
    '/subscription/cancel',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const immediate = Boolean(req.body?.immediate);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : 'Customer requested cancellation';
      const subscription = await pricingEngine.transitionLifecycleStatus({
        tenantId,
        status: immediate ? 'expired' : 'cancelled',
        cancelAtPeriodEnd: !immediate,
        reason,
        actorUserId: tenant.userId ?? null,
      });
      return res.json({
        subscription,
        dataPreserved: true,
        message: immediate
          ? 'Subscription ended immediately. All customer Knowledge Spaces, Vault files, and projects remain preserved.'
          : 'Subscription scheduled to cancel at period end. All customer data remains preserved.',
      });
    })
  );

  router.post(
    '/checkout',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const planCode = typeof req.body?.planCode === 'string' ? req.body.planCode.trim().toUpperCase() : '';
      if (!planCode) {
        throw new CommercialError('planCode is required.', 400, 'VALIDATION_ERROR');
      }
      await pricingEngine.getPlan(planCode);
      const billingInterval: BillingInterval = req.body?.billingInterval === 'annual' ? 'annual' : 'monthly';
      const provider =
        typeof req.body?.provider === 'string' && req.body.provider.trim()
          ? (req.body.provider.trim() as PaymentProviderId)
          : undefined;
      const origin = req.header('origin') || `${req.protocol}://${req.header('host') || 'localhost:3000'}`;
      const account = await pricingEngine.store.getOrCreateBillingAccount(tenantId);

      const session = await paymentRouter.createCheckout({
        tenantId,
        planCode,
        billingInterval,
        provider,
        customerEmail: account.billingEmail ?? undefined,
        successUrl: typeof req.body?.successUrl === 'string' ? req.body.successUrl : `${origin}/console/billing?checkout=success`,
        cancelUrl: typeof req.body?.cancelUrl === 'string' ? req.body.cancelUrl : `${origin}/console/billing?checkout=cancel`,
      });

      await onboardingService.trackEvent({
        tenantId,
        userId: tenant.userId ?? null,
        eventName: 'checkout_initiated',
        properties: {planCode, billingInterval, provider: session.provider, status: session.status},
      });

      return res.status(session.configured ? 200 : 202).json(session);
    })
  );

  router.post(
    '/portal',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const origin = req.header('origin') || `${req.protocol}://${req.header('host') || 'localhost:3000'}`;
      const provider =
        typeof req.body?.provider === 'string' && req.body.provider.trim()
          ? (req.body.provider.trim() as PaymentProviderId)
          : undefined;
      const result = await paymentRouter.createCustomerPortal(
        tenantId,
        typeof req.body?.returnUrl === 'string' ? req.body.returnUrl : `${origin}/console/billing`,
        provider
      );
      return res.json(result);
    })
  );

  router.get(
    '/invoices',
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const [invoices, estimatedCurrentBill] = await Promise.all([
        pricingEngine.store.listInvoices(tenantId, 100),
        pricingEngine.calculateEstimatedPeriodCharges(tenantId),
      ]);
      return res.json({invoices, estimatedCurrentBill});
    })
  );

  router.post(
    '/invoices/draft',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const periodKey =
        typeof req.body?.periodKey === 'string' && /^\d{4}-\d{2}$/.test(req.body.periodKey)
          ? req.body.periodKey
          : currentPeriodKey();
      const invoice = await pricingEngine.generateAndSaveInvoice({
        tenantId,
        periodKey,
        finalize: Boolean(req.body?.finalize),
      });
      return res.status(201).json({invoice});
    })
  );

  router.post(
    '/invoices/:invoiceId/finalize',
    allowOrgMutation,
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const inv = await pricingEngine.store.getInvoice(req.params.invoiceId);
      if (!inv || inv.tenantId !== tenantId) {
        throw new CommercialError('Invoice not found in this organization.', 404, 'NOT_FOUND');
      }
      if (inv.status !== 'draft') {
        return res.json({invoice: inv});
      }
      const updated = await pricingEngine.store.saveInvoice({
        ...inv,
        status: 'finalized',
        finalizedAt: new Date().toISOString(),
      });
      try {
        await getDatabase().saveInvoice({
          invoiceId: updated.invoiceId,
          orgId: updated.tenantId,
          planCode: updated.planCode,
          amountCents: updated.totalCents,
          currency: updated.currency,
          status: updated.status,
          periodStart: updated.periodStart,
          periodEnd: updated.periodEnd,
          externalInvoiceId: updated.externalInvoiceId,
          externalUrl: updated.hostedUrl,
        });
      } catch {}
      return res.json({invoice: updated});
    })
  );

  // =========================================================================
  // Unified Usage Metering & Quotas
  // =========================================================================

  router.get(
    '/meters',
    wrapAsync(async (_req, res) => {
      return res.json({meters: await meteringService.listMeters()});
    })
  );

  router.get(
    ['/usage', '/usage/breakdown'],
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const periodKey =
        typeof req.query.periodKey === 'string' && /^\d{4}-\d{2}$/.test(req.query.periodKey)
          ? req.query.periodKey
          : currentPeriodKey();
      const breakdown = await meteringService.getUsageBreakdown(tenantId, periodKey);
      return res.json(breakdown);
    })
  );

  router.post(
    '/usage/events',
    emailGuard,
    wrapAsync(async (req, res) => {
      const {tenantId, tenant} = resolveTenantScope(req);
      const body = req.body ?? {};
      const usageCategory = String(body.usageCategory || '').trim() as UsageCategory;
      const operationId = String(body.operationId || '').trim();
      const idempotencyKey =
        typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim()
          : req.header('idempotency-key')?.trim() || '';
      const quantity = Number(body.quantity ?? 1);

      if (!usageCategory || !operationId || !idempotencyKey) {
        throw new CommercialError(
          'usageCategory, operationId, and idempotencyKey are required.',
          400,
          'VALIDATION_ERROR'
        );
      }

      const projectId =
        typeof body.projectId === 'string' && body.projectId.trim()
          ? body.projectId.trim()
          : tenant.projectId || '';
      if (tenant.projectId && projectId && projectId !== tenant.projectId) {
        throw new CommercialError('Project-scoped API key cannot emit usage for another project.', 403, 'FORBIDDEN');
      }

      if (body.enforceQuota) {
        const result = await quotaEngine.reserveQuotaAndMeterAtomic({
          quotaRequest: {
            tenantId,
            projectedRequests: usageCategory === 'api_request' || usageCategory === 'web_retrieval' || usageCategory === 'workspace_request' ? quantity : 0,
            projectedTokens: usageCategory === 'tokens_input' || usageCategory === 'tokens_output' ? quantity : 0,
            projectedStorageBytes: usageCategory === 'storage_bytes' ? quantity : 0,
          },
          usageEvent: {
            tenantId,
            projectId,
            apiKeyId: tenant.apiKeyId ?? null,
            usageCategory,
            operationId,
            meterCode: typeof body.meterCode === 'string' ? body.meterCode.trim() : undefined,
            quantity,
            unit: typeof body.unit === 'string' ? body.unit.trim() : undefined,
            unitPriceCents: body.unitPriceCents !== undefined ? Number(body.unitPriceCents) : undefined,
            idempotencyKey,
            providerName: typeof body.providerName === 'string' ? body.providerName.trim() : '',
            metadata: body.metadata && typeof body.metadata === 'object' ? body.metadata : {},
            occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : undefined,
          },
        });
        return res.status(result.usage.duplicate ? 200 : 201).json({
          ...result.usage,
          quota: result.quota,
        });
      }

      const recorded = await meteringService.recordUsageEvent({
        tenantId,
        projectId,
        apiKeyId: tenant.apiKeyId ?? null,
        usageCategory,
        operationId,
        meterCode: typeof body.meterCode === 'string' ? body.meterCode.trim() : undefined,
        quantity,
        unit: typeof body.unit === 'string' ? body.unit.trim() : undefined,
        unitPriceCents: body.unitPriceCents !== undefined ? Number(body.unitPriceCents) : undefined,
        idempotencyKey,
        providerName: typeof body.providerName === 'string' ? body.providerName.trim() : '',
        metadata: body.metadata && typeof body.metadata === 'object' ? body.metadata : {},
        occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : undefined,
      });

      return res.status(recorded.duplicate ? 200 : 201).json(recorded);
    })
  );

  router.get(
    '/quotas',
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const check = await quotaEngine.checkQuota({tenantId});
      return res.json(check);
    })
  );

  router.post(
    '/quotas/check',
    wrapAsync(async (req, res) => {
      const {tenantId} = resolveTenantScope(req);
      const b = (req.body ?? {}) as Partial<QuotaCheckRequest>;
      const result = await quotaEngine.checkQuota({
        tenantId,
        projectedRequests: b.projectedRequests,
        projectedTokens: b.projectedTokens,
        projectedStorageBytes: b.projectedStorageBytes,
        projectedSpendCents: b.projectedSpendCents,
        currentConcurrency: b.currentConcurrency,
        resourceCountType: b.resourceCountType,
        currentResourceCount: b.currentResourceCount,
      });
      return res.status(result.allowed ? 200 : (result.statusCode || 402)).json(result);
    })
  );

  // =========================================================================
  // Administrator-Only Commercial Console (/admin/*)
  // =========================================================================

  router.get(
    '/admin/organizations',
    requireCommercialAdmin,
    wrapAsync(async (_req, res) => {
      const orgs = await pricingEngine.store.listAllOrganizationsSummary();
      const items = await Promise.all(
        orgs.map(async (org) => {
          const [limitsInfo, live] = await Promise.all([
            quotaEngine.resolveEffectiveLimits(org.orgId),
            pricingEngine.store.getLivePlatformConsumption(org.orgId),
          ]);
          return {
            ...org,
            subscription: limitsInfo.subscription,
            account: limitsInfo.account,
            hasOverride: Boolean(limitsInfo.override),
            usage: {
              requests: live.meteredRequestsCount,
              tokens: live.meteredTokensCount,
              storageBytes: live.vaultStorageBytes,
              connectors: live.connectorsCount,
              spaces: live.spacesCount,
              estimatedSpendCents: Math.round(live.meteredEstimatedSpendCents),
            },
          };
        })
      );
      return res.json({organizations: items});
    })
  );

  router.put(
    '/admin/plans/:planCode',
    requireCommercialAdmin,
    wrapAsync(async (req, res) => {
      const {tenant} = resolveTenantScope(req);
      const planCode = req.params.planCode.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,32}$/.test(planCode)) {
        throw new CommercialError('Invalid planCode format (use 2–32 alphanumeric/underscore chars).', 400, 'VALIDATION_ERROR');
      }
      const plan = await pricingEngine.configurePlan(planCode, req.body ?? {}, tenant.userId ?? null);
      return res.json({plan});
    })
  );

  router.post(
    '/admin/subscriptions/:orgId/lifecycle',
    requireCommercialAdmin,
    wrapAsync(async (req, res) => {
      const {tenant} = resolveTenantScope(req);
      const targetOrgId = req.params.orgId.trim();
      const b = req.body ?? {};
      if (typeof b.planCode === 'string' && b.planCode.trim()) {
        await pricingEngine.changeSubscriptionPlan({
          tenantId: targetOrgId,
          planCode: b.planCode.trim().toUpperCase(),
          billingInterval: b.billingInterval === 'annual' ? 'annual' : 'monthly',
          actorUserId: tenant.userId ?? null,
        });
      }
      const sub = typeof b.status === 'string' && b.status.trim()
        ? await pricingEngine.transitionLifecycleStatus({
            tenantId: targetOrgId,
            status: b.status.trim() as SubscriptionLifecycleStatus,
            cancelAtPeriodEnd: b.cancelAtPeriodEnd,
            graceDays: typeof b.graceDays === 'number' ? b.graceDays : undefined,
            reason: typeof b.reason === 'string' ? b.reason : 'Admin lifecycle transition',
            actorUserId: tenant.userId ?? null,
          })
        : await pricingEngine.store.getOrCreateSubscription(targetOrgId);
      return res.json({subscription: sub});
    })
  );

  router.post(
    '/admin/quotas/:orgId/override',
    requireCommercialAdmin,
    wrapAsync(async (req, res) => {
      const {tenant} = resolveTenantScope(req);
      const targetOrgId = req.params.orgId.trim();
      const policy = await quotaEngine.setAdminOverride(targetOrgId, req.body ?? {}, tenant.userId ?? null);
      return res.json({policy});
    })
  );

  router.post(
    '/admin/adjustments',
    requireCommercialAdmin,
    wrapAsync(async (req, res) => {
      const {tenant} = resolveTenantScope(req);
      const b = req.body ?? {};
      const targetOrgId = typeof b.tenantId === 'string' ? b.tenantId.trim() : '';
      if (!targetOrgId) {
        throw new CommercialError('tenantId is required for adjustments.', 400, 'VALIDATION_ERROR');
      }
      const adj = await pricingEngine.applyBillingAdjustment({
        tenantId: targetOrgId,
        invoiceId: typeof b.invoiceId === 'string' ? b.invoiceId.trim() || null : null,
        adjustmentType: b.adjustmentType || 'credit',
        amountCents: Number(b.amountCents),
        currency: typeof b.currency === 'string' ? b.currency : 'usd',
        reason: String(b.reason || ''),
        createdByUserId: tenant.userId ?? null,
      });
      return res.status(201).json({adjustment: adj});
    })
  );

  router.get(
    '/admin/payment-events',
    requireCommercialAdmin,
    wrapAsync(async (req, res) => {
      const events = await pricingEngine.store.listPaymentEvents({
        tenantId: typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: Number(req.query.limit) || 100,
      });
      return res.json({paymentEvents: events});
    })
  );

  router.get(
    '/admin/payment-providers',
    requireCommercialAdmin,
    wrapAsync(async (_req, res) => {
      return res.json({providers: paymentRouter.listProviderStatuses()});
    })
  );

  router.get(
    '/admin/diagnostics/:orgId',
    requireCommercialAdmin,
    wrapAsync(async (req, res) => {
      const targetOrgId = req.params.orgId.trim();
      const [limitsInfo, invoices, adjustments, paymentEvents, onboarding, auditLogs] = await Promise.all([
        quotaEngine.resolveEffectiveLimits(targetOrgId),
        pricingEngine.store.listInvoices(targetOrgId, 20),
        pricingEngine.store.listAdjustments(targetOrgId),
        pricingEngine.store.listPaymentEvents({tenantId: targetOrgId, limit: 25}),
        onboardingService.getOnboardingState({tenantId: targetOrgId}),
        Promise.resolve(getDatabase().listAuditLogsForOrg(targetOrgId, 30)).catch(() => []),
      ]);
      // Explicitly omit secrets: only structural diagnostics
      return res.json({
        orgId: targetOrgId,
        subscription: limitsInfo.subscription,
        account: {
          billingEmail: limitsInfo.account.billingEmail,
          companyName: limitsInfo.account.companyName,
          countryCode: limitsInfo.account.countryCode,
          preferredProvider: limitsInfo.account.preferredProvider,
          monthlySpendingLimitCents: limitsInfo.account.monthlySpendingLimitCents,
          softAlertThresholdPct: limitsInfo.account.softAlertThresholdPct,
          allowTemporaryOverage: limitsInfo.account.allowTemporaryOverage,
        },
        effectiveLimits: limitsInfo.limits,
        quotaOverride: limitsInfo.override,
        onboardingSummary: {
          completedCount: onboarding.completedCount,
          totalSteps: onboarding.totalSteps,
          activated: onboarding.activated,
        },
        invoices,
        adjustments,
        paymentEvents,
        recentAuditLogs: auditLogs,
      });
    })
  );

  return router;
}
