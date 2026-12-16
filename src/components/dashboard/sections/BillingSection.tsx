import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, CreditCard, ExternalLink, RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type { BillingSummaryResponse } from '@/src/components/dashboard/types';

export function BillingSection() {
  const [data, setData] = useState<BillingSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<BillingSummaryResponse>('/api/billing/summary');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load billing summary.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const handleCheckoutIntent = async (planCode: string) => {
    setActionMsg(null);
    setError(null);
    try {
      const res = await apiRequest<any>('/api/billing/checkout-intent', {
        method: 'POST',
        body: { planCode },
      });
      if (res?.url) {
        window.location.assign(res.url);
      }
    } catch (err) {
      setActionMsg(
        err instanceof Error
          ? err.message
          : 'Live billing provider checkout is not configured yet.'
      );
    }
  };

  const handlePortalIntent = async () => {
    setActionMsg(null);
    setError(null);
    setPortalBusy(true);
    try {
      const res = await apiRequest<any>('/api/billing/portal-intent', {
        method: 'POST',
      });
      if (res?.url) {
        window.location.assign(res.url);
      }
    } catch (err) {
      setActionMsg(
        err instanceof Error
          ? err.message
          : 'Customer billing portal requires configured Stripe credentials.'
      );
    } finally {
      setPortalBusy(false);
    }
  };

  const reqPct = data
    ? Math.min(
        100,
        Math.round((data.usage.requestsUsed / Math.max(1, data.usage.requestsLimit)) * 100)
      )
    : 0;
  const creditPct = data
    ? Math.min(
        100,
        Math.round((data.usage.creditsUsed / Math.max(1, data.usage.creditsLimit)) * 100)
      )
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            Usage &amp; Billing
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Server-authoritative subscription quotas, monthly retrieval credit accounting, plan matrix, and invoice history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={portalBusy}
            onClick={() => void handlePortalIntent()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-brand-accent/40 hover:bg-secondary disabled:opacity-60 transition-colors cursor-pointer"
          >
            <ExternalLink className="size-3.5 text-brand-accent" />
            <span>{portalBusy ? 'Opening Portal...' : 'Billing Portal'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadBilling()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-foreground/40 hover:bg-secondary transition-colors cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {actionMsg && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <span>{actionMsg}</span>
        </div>
      )}

      {data && !data.billingConfigured && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/75 p-4 text-xs text-amber-950">
          <CreditCard className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <span>
            Payment processor credentials (`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`) are not configured on this server. Plan changes remain fail-closed until verified webhooks are active; no simulated charges are enabled.
          </span>
        </div>
      )}

      {/* Current Subscription & Usage Meters */}
      {data && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
            <div className="font-mono text-[11px] uppercase text-muted-foreground">Current Plan</div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-display text-2xl font-semibold text-foreground">
                {data.subscription.planName}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                ({data.subscription.planCode})
              </span>
            </div>
            <div className="mt-2 font-mono text-xs text-muted-foreground">
              Status:{' '}
              <span className="inline-flex items-center rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
                {data.subscription.status}
              </span>
            </div>
            <div className="mt-1 font-mono text-xs text-muted-foreground">
              Log Retention:{' '}
              <span className="tabular-nums text-foreground">
                {data.subscription.retentionDays} days
              </span>
            </div>
            <div className="mt-3 border-t border-border pt-3 font-mono text-[11px] text-muted-foreground">
              Period ends: {new Date(data.subscription.currentPeriodEnd).toLocaleDateString()}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 lg:col-span-2 space-y-5 shadow-subtle">
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">Monthly Requests</span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {data.usage.requestsUsed.toLocaleString()} /{' '}
                  {data.usage.requestsLimit.toLocaleString()} ({reqPct}%)
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div style={{ width: `${reqPct}%` }} className="h-full rounded-full bg-brand-accent transition-all" />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">Retrieval Credits (costUnits)</span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {data.usage.creditsUsed.toLocaleString()} /{' '}
                  {data.usage.creditsLimit.toLocaleString()} ({creditPct}%)
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div style={{ width: `${creditPct}%` }} className="h-full rounded-full bg-emerald-500 transition-all" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1 font-mono text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-secondary/70 p-3">
                <div className="text-muted-foreground">Projects</div>
                <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                  {data.usage.activeProjects} / {data.usage.maxProjects}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/70 p-3">
                <div className="text-muted-foreground">Active Keys</div>
                <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                  {data.usage.activeApiKeys} / {data.usage.maxApiKeys}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/70 p-3">
                <div className="text-muted-foreground">Cache Hits</div>
                <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                  {data.usage.cacheHits.toLocaleString()}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Configurable Plan Tiers */}
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-foreground">
              Available Plan Tiers
            </h3>
            <span className="font-mono text-[11px] text-muted-foreground">
              Credits weighted by layer: GHOST 0.05 · LITE 1.0 · LIVE 25.0
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {data.catalog.map((plan, idx) => {
              const isCurrent = data.subscription.planCode === plan.code;
              const currentIdx = data.catalog.findIndex(
                (p) => p.code === data.subscription.planCode
              );
              const isDowngrade = currentIdx !== -1 && idx < currentIdx;

              return (
                <div
                  key={plan.code}
                  className={cn(
                    'flex flex-col justify-between rounded-xl border p-5 transition-all',
                    isCurrent
                      ? 'border-brand-accent ring-1 ring-brand-accent/20 bg-indigo-50/30 shadow-soft'
                      : 'border-border bg-card shadow-subtle'
                  )}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-display text-base font-semibold text-foreground">
                        {plan.name}
                      </span>
                      {isCurrent && (
                        <span className="rounded-md bg-brand-accent px-2 py-0.5 font-mono text-[10px] font-medium text-white">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">
                      {plan.monthlyPriceUsd === null ? 'Custom' : `$${plan.monthlyPriceUsd}`}
                      {plan.monthlyPriceUsd !== null && (
                        <span className="text-xs font-normal text-muted-foreground"> / mo</span>
                      )}
                    </div>
                    <ul className="mt-4 space-y-2 text-xs text-muted-foreground">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-5 pt-4 border-t border-border">
                    {isCurrent ? (
                      <Button variant="outline" disabled className="w-full min-h-[40px]">
                        Current Plan
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant={isDowngrade ? 'outline' : 'default'}
                        onClick={() => void handleCheckoutIntent(plan.code)}
                        className="w-full min-h-[40px] cursor-pointer"
                      >
                        {plan.code === 'ENTERPRISE'
                          ? 'Request Contract'
                          : isDowngrade
                            ? `Downgrade to ${plan.name}`
                            : `Upgrade to ${plan.name}`}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Plan Comparison Matrix */}
          <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
            <h4 className="font-display text-sm font-semibold text-foreground mb-4">
              Plan Quota &amp; Concurrency Matrix
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border text-muted-foreground uppercase">
                  <tr>
                    <th className="pb-2.5 pr-4 font-medium">Limit / Entitlement</th>
                    {data.catalog.map((plan) => (
                      <th key={plan.code} className="pb-2.5 pr-4 last:pr-0 font-medium">
                        {plan.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground tabular-nums">
                  <tr>
                    <td className="py-2.5 pr-4 text-muted-foreground">Monthly Requests</td>
                    {data.catalog.map((p) => (
                      <td key={p.code} className="py-2.5 pr-4 last:pr-0">
                        {p.monthlyRequestLimit.toLocaleString()}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-muted-foreground">Monthly Credits</td>
                    {data.catalog.map((p) => (
                      <td key={p.code} className="py-2.5 pr-4 last:pr-0">
                        {p.monthlyCreditLimit.toLocaleString()}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-muted-foreground">Projects / Keys</td>
                    {data.catalog.map((p) => (
                      <td key={p.code} className="py-2.5 pr-4 last:pr-0">
                        {p.maxProjects} / {p.maxApiKeys}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-muted-foreground">Concurrency / Rate</td>
                    {data.catalog.map((p) => (
                      <td key={p.code} className="py-2.5 pr-4 last:pr-0">
                        {p.concurrencyLimit} concurrent · {p.rateLimitPerMin}/min
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 text-muted-foreground">Log Retention</td>
                    {data.catalog.map((p) => (
                      <td key={p.code} className="py-2.5 pr-4 last:pr-0">
                        {p.retentionDays} days
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Invoices */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
        <h3 className="font-display text-sm font-semibold text-foreground">
          Invoices &amp; Receipts
        </h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2.5 pr-4 font-medium">Invoice ID</th>
                <th className="pb-2.5 pr-4 font-medium">Plan</th>
                <th className="pb-2.5 pr-4 font-medium">Amount</th>
                <th className="pb-2.5 pr-4 font-medium">Status</th>
                <th className="pb-2.5 font-medium text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {(data?.invoices || []).map((inv) => (
                <tr key={inv.invoiceId}>
                  <td className="py-2.5 pr-4">{inv.invoiceId}</td>
                  <td className="py-2.5 pr-4">{inv.planCode}</td>
                  <td className="py-2.5 pr-4 tabular-nums">
                    ${(inv.amountCents / 100).toFixed(2)} {inv.currency.toUpperCase()}
                  </td>
                  <td className="py-2.5 pr-4">{inv.status}</td>
                  <td className="py-2.5 text-right tabular-nums text-muted-foreground">
                    {new Date(inv.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
              {(!data || data.invoices.length === 0) && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-muted-foreground">
                    No invoices recorded for this workspace.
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
