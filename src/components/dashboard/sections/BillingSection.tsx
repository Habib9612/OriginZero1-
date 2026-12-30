import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, CreditCard, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

interface CommercialPlan {
  planCode: string;
  displayName: string;
  description: string;
  pricingVersion: string;
  monthlyPriceCents: number | null;
  annualPriceCents: number | null;
  includedRequests: number;
  includedTokens: number;
  includedStorageBytes: number;
  maxProjects: number;
  maxApiKeys: number;
  maxConnectors: number;
  maxSpaces: number;
  maxEvalRuns: number;
  maxMonitoringRules: number;
  maxConcurrency: number;
  rateLimitPerMin: number;
  retentionDays: number;
  features: string[];
  overage: Record<string, unknown>;
}

interface SubscriptionPayload {
  tenantId: string;
  subscription: {
    subscriptionId: string;
    planCode: string;
    pricingVersion: string;
    billingInterval: 'monthly' | 'annual';
    status: string;
    provider: string;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  };
  plan: CommercialPlan;
  account: {
    billingEmail: string | null;
    companyName: string | null;
    countryCode: string;
    taxId: string | null;
    currency: string;
    preferredProvider: 'stripe' | 'paddle' | 'manual_invoice';
    monthlySpendingLimitCents: number | null;
    softAlertThresholdPct: number;
    allowTemporaryOverage: boolean;
    overageGracePct: number;
  };
  effectiveLimits: {
    monthlyRequestLimit: number;
    monthlyTokenLimit: number;
    storageLimitBytes: number;
    maxProjects: number;
    maxApiKeys: number;
    maxConnectors: number;
    maxSpaces: number;
    maxEvalRuns: number;
    maxMonitoringRules: number;
    maxConcurrency: number;
    monthlySpendingLimitCents: number | null;
    softWarningPct: number;
  };
  estimatedCurrentBill: {
    estimatedStatus: 'estimated_unbilled';
    periodKey: string;
    baseSubscriptionCents: number;
    usageOverageCents: number;
    meteredChargesCents: number;
    adjustmentsCreditCents: number;
    estimatedTotalCents: number;
    currency: string;
    lineItems: Array<{
      description: string;
      category: string;
      quantity: number;
      unit: string;
      amountCents: number;
    }>;
  };
  usage: {
    totals: {
      requests: number;
      tokens: number;
      storageBytes: number;
      estimatedUsageCostCents: number;
      eventsCount: number;
    };
    byCategory: Array<{ category: string; unit: string; totalQuantity: number; estimatedCostCents: number; eventCount: number }>;
    byProject: Array<{ projectId: string; totalQuantity: number; estimatedCostCents: number; eventCount: number }>;
    byModelProvider: Array<{ provider: string; callsCount: number; inputTokens: number; outputTokens: number; estimatedCostCents: number }>;
    storage: { vaultBytes: number; vaultFilesCount: number };
  };
  invoices: Array<{
    invoiceId: string;
    planCode: string;
    billingInterval: string;
    status: string;
    totalCents: number;
    amountPaidCents: number;
    amountRefundedCents: number;
    currency: string;
    hostedUrl: string | null;
    createdAt: string;
  }>;
  providers: Array<{
    provider: 'stripe' | 'paddle' | 'manual_invoice';
    displayName: string;
    configured: boolean;
    supportedRegions: string[];
  }>;
}

function formatMoney(cents: number | null | undefined, currency = 'usd') {
  if (cents === null || cents === undefined) return 'Custom';
  return `${(cents / 100).toLocaleString('en-US', { style: 'currency', currency: currency.toUpperCase() })}`;
}

export function BillingSection() {
  const [subData, setSubData] = useState<SubscriptionPayload | null>(null);
  const [plans, setPlans] = useState<CommercialPlan[]>([]);
  const [interval, setInterval] = useState<'monthly' | 'annual'>('monthly');
  const [usageTab, setUsageTab] = useState<'category' | 'project' | 'provider' | 'storage'>('category');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Billing account spending controls
  const [billingEmail, setBillingEmail] = useState('');
  const [countryCode, setCountryCode] = useState('US');
  const [taxId, setTaxId] = useState('');
  const [preferredProvider, setPreferredProvider] = useState<'stripe' | 'paddle' | 'manual_invoice'>('stripe');
  const [spendingCapDollars, setSpendingCapDollars] = useState('');
  const [softAlertPct, setSoftAlertPct] = useState('80');
  const [allowOverage, setAllowOverage] = useState(false);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [subRes, plansRes] = await Promise.all([
        apiRequest<SubscriptionPayload>('/api/commercial/subscription'),
        apiRequest<{ plans: CommercialPlan[] }>('/api/commercial/plans'),
      ]);
      setSubData(subRes);
      setPlans(plansRes.plans || []);
      setInterval(subRes.subscription.billingInterval || 'monthly');
      setBillingEmail(subRes.account.billingEmail || '');
      setCountryCode(subRes.account.countryCode || 'US');
      setTaxId(subRes.account.taxId || '');
      setPreferredProvider(subRes.account.preferredProvider || 'stripe');
      setSpendingCapDollars(
        subRes.account.monthlySpendingLimitCents !== null
          ? String((subRes.account.monthlySpendingLimitCents / 100).toFixed(2))
          : ''
      );
      setSoftAlertPct(String(subRes.account.softAlertThresholdPct ?? 80));
      setAllowOverage(Boolean(subRes.account.allowTemporaryOverage));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load commercial billing state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const handlePlanChange = async (planCode: string) => {
    setBusyAction(`plan:${planCode}`);
    setNotice(null);
    setError(null);
    try {
      const checkout = await apiRequest<{ configured: boolean; status: string; checkoutUrl: string | null; message: string }>(
        '/api/commercial/checkout',
        {
          method: 'POST',
          body: { planCode, billingInterval: interval, provider: preferredProvider },
        }
      );
      if (checkout.configured && checkout.checkoutUrl) {
        window.location.assign(checkout.checkoutUrl);
        return;
      }
      // If free tier or local sandbox without external PSP, allow non-destructive subscription switch
      if (planCode === 'FREE' || checkout.status === 'configuration_required' || checkout.status === 'manual_invoice_pending') {
        const res = await apiRequest<{ message: string }>('/api/commercial/subscription/change', {
          method: 'POST',
          body: { planCode, billingInterval: interval },
        });
        setNotice(`${res.message} (${checkout.message})`);
        await loadBilling();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Plan change failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelSubscription = async () => {
    setBusyAction('cancel');
    setNotice(null);
    setError(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/commercial/subscription/cancel', {
        method: 'POST',
        body: { immediate: false },
      });
      setNotice(res.message);
      await loadBilling();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePortal = async () => {
    setBusyAction('portal');
    setNotice(null);
    try {
      const res = await apiRequest<{ configured: boolean; portalUrl: string | null; message: string }>(
        '/api/commercial/portal',
        { method: 'POST', body: { provider: preferredProvider } }
      );
      if (res.portalUrl) {
        window.location.assign(res.portalUrl);
      } else {
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open billing portal.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveAccountControls = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save_account');
    setNotice(null);
    setError(null);
    try {
      const capNum = spendingCapDollars.trim() ? Math.round(Number(spendingCapDollars) * 100) : null;
      await apiRequest('/api/commercial/account', {
        method: 'PATCH',
        body: {
          billingEmail: billingEmail.trim() || null,
          countryCode: countryCode.trim() || 'US',
          taxId: taxId.trim() || null,
          preferredProvider,
          monthlySpendingLimitCents: capNum !== null && Number.isFinite(capNum) ? Math.max(0, capNum) : null,
          softAlertThresholdPct: Number(softAlertPct) || 80,
          allowTemporaryOverage: allowOverage,
        },
      });
      setNotice('Billing profile and server-enforced spending controls updated.');
      await loadBilling();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update billing controls.');
    } finally {
      setBusyAction(null);
    }
  };

  const reqPct = subData
    ? Math.min(100, Math.round((subData.usage.totals.requests / Math.max(1, subData.effectiveLimits.monthlyRequestLimit)) * 100))
    : 0;
  const tokPct = subData
    ? Math.min(100, Math.round((subData.usage.totals.tokens / Math.max(1, subData.effectiveLimits.monthlyTokenLimit)) * 100))
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            Usage, Quotas &amp; Billing
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Server-authoritative usage metering, spending caps, configurable subscription plans, estimated unbilled charges, and finalized invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction === 'portal'}
            onClick={() => void handlePortal()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-brand-accent/40 hover:bg-secondary cursor-pointer"
          >
            <ExternalLink className="size-3.5 text-brand-accent" />
            <span>Customer Portal</span>
          </button>
          <button
            type="button"
            onClick={() => void loadBilling()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900">{error}</div>
      )}
      {notice && (
        <div className="flex items-start gap-2.5 rounded-none border border-emerald-200 bg-emerald-50/80 p-4 text-xs text-emerald-950">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-700" />
          <span>{notice}</span>
        </div>
      )}

      {/* Subscription & Estimated Unbilled Charges vs Finalized Invoices */}
      {subData && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-none border border-border bg-card p-6 lg:col-span-4 space-y-4">
            <div className="flex items-baseline justify-between border-b border-border pb-3">
              <div>
                <div className="font-mono text-[11px] uppercase text-muted-foreground">Active Subscription</div>
                <div className="mt-1 font-display text-2xl font-semibold text-foreground">
                  {subData.plan.displayName}
                </div>
              </div>
              <span className="font-mono text-xs font-semibold uppercase text-emerald-700">
                {subData.subscription.status}
              </span>
            </div>

            <div className="space-y-1.5 font-mono text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Interval</span>
                <span className="font-semibold text-foreground">{subData.subscription.billingInterval}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pricing Version</span>
                <span className="text-foreground">{subData.subscription.pricingVersion}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Renewal Date</span>
                <span className="tabular-nums text-foreground">
                  {new Date(subData.subscription.currentPeriodEnd).toLocaleDateString()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Spending Cap</span>
                <span className="tabular-nums font-semibold text-foreground">
                  {subData.effectiveLimits.monthlySpendingLimitCents === null
                    ? 'Unlimited / Plan cap'
                    : formatMoney(subData.effectiveLimits.monthlySpendingLimitCents, subData.account.currency)}
                </span>
              </div>
            </div>

            {subData.subscription.status !== 'cancelled' && subData.subscription.planCode !== 'FREE' && (
              <div className="pt-2 border-t border-border">
                <button
                  type="button"
                  disabled={busyAction === 'cancel'}
                  onClick={() => void handleCancelSubscription()}
                  className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                >
                  Cancel at period end (preserves all workspace data)
                </button>
              </div>
            )}
          </div>

          <div className="rounded-none border border-border bg-card p-6 lg:col-span-8 space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
              <div>
                <div className="font-mono text-[11px] uppercase text-amber-700 font-semibold">
                  Estimated Unbilled Period Charges ({subData.estimatedCurrentBill.periodKey})
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Live accrued estimate — distinct from finalized invoices below.
                </div>
              </div>
              <div className="font-display text-2xl font-semibold tabular-nums text-foreground">
                {formatMoney(subData.estimatedCurrentBill.estimatedTotalCents, subData.estimatedCurrentBill.currency)}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 font-mono text-xs">
              <div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Monthly Requests</span>
                  <span className="tabular-nums font-semibold text-foreground">
                    {subData.usage.totals.requests.toLocaleString()} / {subData.effectiveLimits.monthlyRequestLimit.toLocaleString()} ({reqPct}%)
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div className="h-full bg-brand-accent" style={{ width: `${reqPct}%` }} />
                </div>
              </div>

              <div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Metered AI Tokens</span>
                  <span className="tabular-nums font-semibold text-foreground">
                    {subData.usage.totals.tokens.toLocaleString()} / {subData.effectiveLimits.monthlyTokenLimit.toLocaleString()} ({tokPct}%)
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div className="h-full bg-emerald-500" style={{ width: `${tokPct}%` }} />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-border border-t border-border pt-3 font-mono text-xs tabular-nums">
              <div className="pr-3">
                <div className="text-[11px] text-muted-foreground">Base Fee</div>
                <div className="mt-0.5 font-semibold text-foreground">
                  {formatMoney(subData.estimatedCurrentBill.baseSubscriptionCents)}
                </div>
              </div>
              <div className="px-3">
                <div className="text-[11px] text-muted-foreground">Metered / Overage</div>
                <div className="mt-0.5 font-semibold text-foreground">
                  {formatMoney(subData.estimatedCurrentBill.meteredChargesCents + subData.estimatedCurrentBill.usageOverageCents)}
                </div>
              </div>
              <div className="px-3">
                <div className="text-[11px] text-muted-foreground">Credits / Waivers</div>
                <div className="mt-0.5 font-semibold text-emerald-700">
                  {formatMoney(subData.estimatedCurrentBill.adjustmentsCreditCents)}
                </div>
              </div>
              <div className="pl-3">
                <div className="text-[11px] text-muted-foreground">Vault Storage</div>
                <div className="mt-0.5 font-semibold text-foreground">
                  {(subData.usage.storage.vaultBytes / (1024 * 1024)).toFixed(2)} MB
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Dimensional Metered Usage Breakdown */}
      {subData && (
        <div className="rounded-none border border-border bg-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Multi-Dimensional Usage Breakdown
            </h3>
            <div className="flex items-center gap-1 rounded-none border border-border bg-secondary/40 p-1 font-mono text-xs">
              {(
                [
                  { id: 'category', label: 'By Category' },
                  { id: 'project', label: 'By Project' },
                  { id: 'provider', label: 'By Model Provider' },
                  { id: 'storage', label: 'Storage' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setUsageTab(t.id)}
                  className={cn(
                    'rounded px-2.5 py-1 cursor-pointer',
                    usageTab === t.id ? 'bg-card font-semibold text-foreground shadow-subtle' : 'text-muted-foreground'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            {usageTab === 'category' && (
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="pb-2 pr-4">Usage Category</th>
                    <th className="pb-2 pr-4">Quantity</th>
                    <th className="pb-2 pr-4">Events</th>
                    <th className="pb-2 text-right">Est. Unbilled Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {subData.usage.byCategory.map((row) => (
                    <tr key={row.category}>
                      <td className="py-2 pr-4 font-semibold text-foreground">{row.category}</td>
                      <td className="py-2 pr-4">
                        {row.totalQuantity.toLocaleString()} {row.unit}
                      </td>
                      <td className="py-2 pr-4 text-muted-foreground">{row.eventCount}</td>
                      <td className="py-2 text-right text-foreground">{formatMoney(row.estimatedCostCents)}</td>
                    </tr>
                  ))}
                  {subData.usage.byCategory.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No metered usage recorded yet in this billing window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {usageTab === 'project' && (
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="pb-2 pr-4">Project ID</th>
                    <th className="pb-2 pr-4">Total Units</th>
                    <th className="pb-2 pr-4">Events</th>
                    <th className="pb-2 text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {subData.usage.byProject.map((row) => (
                    <tr key={row.projectId}>
                      <td className="py-2 pr-4 font-semibold text-foreground">{row.projectId}</td>
                      <td className="py-2 pr-4">{row.totalQuantity.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-muted-foreground">{row.eventCount}</td>
                      <td className="py-2 text-right text-foreground">{formatMoney(row.estimatedCostCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {usageTab === 'provider' && (
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="pb-2 pr-4">Model Provider</th>
                    <th className="pb-2 pr-4">Calls</th>
                    <th className="pb-2 pr-4">Input / Output Tokens</th>
                    <th className="pb-2 text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {subData.usage.byModelProvider.map((row) => (
                    <tr key={row.provider}>
                      <td className="py-2 pr-4 font-semibold text-foreground">{row.provider}</td>
                      <td className="py-2 pr-4">{row.callsCount.toLocaleString()}</td>
                      <td className="py-2 pr-4">
                        {row.inputTokens.toLocaleString()} / {row.outputTokens.toLocaleString()}
                      </td>
                      <td className="py-2 text-right text-foreground">{formatMoney(row.estimatedCostCents)}</td>
                    </tr>
                  ))}
                  {subData.usage.byModelProvider.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No BYOM model inference recorded yet this month.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {usageTab === 'storage' && (
              <div className="flex flex-wrap items-center justify-between gap-4 py-2 font-mono text-xs">
                <div>
                  <span className="text-muted-foreground">Active Raw Vault Files:</span>{' '}
                  <span className="font-semibold text-foreground">{subData.usage.storage.vaultFilesCount}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Stored Bytes:</span>{' '}
                  <span className="font-semibold tabular-nums text-foreground">
                    {subData.usage.storage.vaultBytes.toLocaleString()} /{' '}
                    {subData.effectiveLimits.storageLimitBytes.toLocaleString()} bytes
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Configurable Plan Tiers (Database-driven) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-foreground">
              Configurable Subscription Plans
            </h3>
            <p className="text-xs text-muted-foreground">
              Initial tier templates stored in database; plans upgrade/downgrade non-destructively.
            </p>
          </div>
          <div className="inline-flex items-center rounded-none border border-border bg-secondary/40 p-1 font-mono text-xs">
            <button
              type="button"
              onClick={() => setInterval('monthly')}
              className={cn(
                'rounded px-3 py-1 cursor-pointer',
                interval === 'monthly' ? 'bg-card font-semibold text-foreground shadow-subtle' : 'text-muted-foreground'
              )}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setInterval('annual')}
              className={cn(
                'rounded px-3 py-1 cursor-pointer',
                interval === 'annual' ? 'bg-card font-semibold text-foreground shadow-subtle' : 'text-muted-foreground'
              )}
            >
              Annual
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          {plans.map((plan) => {
            const isCurrent =
              subData?.subscription.planCode === plan.planCode &&
              subData?.subscription.billingInterval === interval;
            const cents = interval === 'annual' ? plan.annualPriceCents : plan.monthlyPriceCents;
            return (
              <div
                key={plan.planCode}
                className={cn(
                  'flex flex-col justify-between rounded-none border p-5',
                  subData?.subscription.planCode === plan.planCode
                    ? 'border-brand-accent bg-indigo-50/20'
                    : 'border-border bg-card'
                )}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-semibold text-foreground">
                      {plan.displayName}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">{plan.pricingVersion}</span>
                  </div>
                  <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">
                    {formatMoney(cents)}
                    {cents !== null && (
                      <span className="text-xs font-normal text-muted-foreground">
                        /{interval === 'annual' ? 'yr' : 'mo'}
                      </span>
                    )}
                  </div>
                  <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-1.5">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 pt-3 border-t border-border">
                  <Button
                    type="button"
                    variant={isCurrent ? 'outline' : 'default'}
                    disabled={isCurrent || busyAction === `plan:${plan.planCode}`}
                    onClick={() => void handlePlanChange(plan.planCode)}
                    className="w-full min-h-[38px] text-xs cursor-pointer"
                  >
                    {isCurrent
                      ? 'Current Plan'
                      : busyAction === `plan:${plan.planCode}`
                        ? 'Updating...'
                        : `Select ${plan.displayName}`}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Spending Controls & Payment Provider Profile */}
      <form onSubmit={handleSaveAccountControls} className="rounded-none border border-border bg-card p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground">
              Spending Limits, Payment Provider &amp; Tax Profile
            </h3>
            <p className="text-xs text-muted-foreground">
              Server enforces monthly spending caps transactionally before billable operations execute.
            </p>
          </div>
          <CreditCard className="size-4 text-brand-accent" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 font-mono text-xs">
          <div>
            <label className="mb-1 block text-muted-foreground">Billing Email</label>
            <input
              type="email"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              placeholder="finance@company.com"
              className="w-full rounded-none border border-border bg-card px-3 py-2 text-foreground"
            />
          </div>
          <div>
            <label className="mb-1 block text-muted-foreground">Preferred Payment Provider</label>
            <select
              value={preferredProvider}
              onChange={(e) => setPreferredProvider(e.target.value as any)}
              className="w-full rounded-none border border-border bg-card px-3 py-2 text-foreground"
            >
              <option value="stripe">Stripe (Global Cards/ACH)</option>
              <option value="paddle">Paddle (Global MoR / Tax)</option>
              <option value="manual_invoice">Manual Enterprise Invoice / PO</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-muted-foreground">Monthly Spending Cap (USD)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={spendingCapDollars}
              onChange={(e) => setSpendingCapDollars(e.target.value)}
              placeholder="Unbounded"
              className="w-full rounded-none border border-border bg-card px-3 py-2 text-foreground tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-muted-foreground">Country / Tax ID</label>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={4}
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                className="w-16 rounded-none border border-border bg-card px-2 py-2 text-foreground"
              />
              <input
                type="text"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                placeholder="VAT / EIN"
                className="flex-1 rounded-none border border-border bg-card px-2 py-2 text-foreground"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2">
              <span className="text-muted-foreground">Soft alert threshold %</span>
              <input
                type="number"
                min={10}
                max={100}
                value={softAlertPct}
                onChange={(e) => setSoftAlertPct(e.target.value)}
                className="w-16 rounded border border-border bg-card px-2 py-1 font-mono tabular-nums"
              />
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowOverage}
                onChange={(e) => setAllowOverage(e.target.checked)}
                className="accent-brand-accent"
              />
              <span>Allow temporary grace overage (10%)</span>
            </label>
          </div>
          <Button type="submit" disabled={busyAction === 'save_account'} className="cursor-pointer">
            {busyAction === 'save_account' ? 'Saving...' : 'Save Billing Controls'}
          </Button>
        </div>
      </form>

      {/* Finalized Invoices & Receipts */}
      <div className="rounded-none border border-border bg-card p-6">
        <h3 className="font-display text-sm font-semibold text-foreground">
          Finalized Invoices &amp; Receipts
        </h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2 pr-4">Invoice ID</th>
                <th className="pb-2 pr-4">Plan</th>
                <th className="pb-2 pr-4">Status</th>
                <th className="pb-2 pr-4">Total</th>
                <th className="pb-2 pr-4">Refunded</th>
                <th className="pb-2 text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {(subData?.invoices || []).map((inv) => (
                <tr key={inv.invoiceId}>
                  <td className="py-2.5 pr-4 font-semibold text-foreground">{inv.invoiceId}</td>
                  <td className="py-2.5 pr-4">{inv.planCode} ({inv.billingInterval})</td>
                  <td className="py-2.5 pr-4 uppercase">{inv.status}</td>
                  <td className="py-2.5 pr-4">{formatMoney(inv.totalCents, inv.currency)}</td>
                  <td className="py-2.5 pr-4 text-muted-foreground">
                    {inv.amountRefundedCents > 0 ? formatMoney(inv.amountRefundedCents, inv.currency) : '—'}
                  </td>
                  <td className="py-2.5 text-right text-muted-foreground">
                    {new Date(inv.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
              {(!subData || subData.invoices.length === 0) && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertCircle className="size-3.5" />
                      No finalized invoices recorded yet. Unbilled activity appears above under Estimated Period Charges.
                    </span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
