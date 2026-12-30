import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

export function CommercialAdminSection() {
  const [orgs, setOrgs] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [paymentEvents, setPaymentEvents] = useState<any[]>([]);
  const [selectedOrgDiag, setSelectedOrgDiag] = useState<any | null>(null);
  const [consoleFunnel, setConsoleFunnel] = useState<{steps: Array<{step: string; count: number; conversionFromSignupPct: number}>} | null>(null);
  const [studioFunnel, setStudioFunnel] = useState<{steps: Array<{step: string; count: number; conversionFromSignupPct: number}>} | null>(null);
  const [errorBudget, setErrorBudget] = useState<{windows: {'1h': {totalRequests: number; status5xx: number; error5xxRatePct: number; totalGuardTriggers: number}; '24h': {totalRequests: number; status5xx: number; error5xxRatePct: number; totalGuardTriggers: number}}} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admin Override Form
  const [overrideOrgId, setOverrideOrgId] = useState('');
  const [overrideReqLimit, setOverrideReqLimit] = useState('');
  const [overrideSpendCapCents, setOverrideSpendCapCents] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  // Adjustment Form
  const [adjOrgId, setAdjOrgId] = useState('');
  const [adjType, setAdjType] = useState<'credit' | 'debit' | 'waiver' | 'refund'>('credit');
  const [adjAmountCents, setAdjAmountCents] = useState('500');
  const [adjReason, setAdjReason] = useState('');

  const loadAdminConsole = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [orgsRes, plansRes, provRes, evtRes, cFunnel, sFunnel, errBud] = await Promise.all([
        apiRequest<{ organizations: any[] }>('/api/commercial/admin/organizations'),
        apiRequest<{ plans: any[] }>('/api/commercial/plans'),
        apiRequest<{ providers: any[] }>('/api/commercial/admin/payment-providers'),
        apiRequest<{ paymentEvents: any[] }>('/api/commercial/admin/payment-events'),
        apiRequest<any>('/api/console/funnel').catch(() => null),
        apiRequest<any>('/api/studio/funnel').catch(() => null),
        apiRequest<any>('/api/admin/error-budget').catch(() => null),
      ]);
      setOrgs(orgsRes.organizations || []);
      setPlans(plansRes.plans || []);
      setProviders(provRes.providers || []);
      setPaymentEvents(evtRes.paymentEvents || []);
      setConsoleFunnel(cFunnel);
      setStudioFunnel(sFunnel);
      setErrorBudget(errBud);
      if (orgsRes.organizations?.length > 0 && !overrideOrgId) {
        const firstId = orgsRes.organizations[0].orgId;
        setOverrideOrgId(firstId);
        setAdjOrgId(firstId);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Commercial Admin Console requires platform administrator privileges.'
      );
    } finally {
      setLoading(false);
    }
  }, [overrideOrgId]);

  useEffect(() => {
    void loadAdminConsole();
  }, [loadAdminConsole]);

  const handleLoadDiagnostics = async (orgId: string) => {
    try {
      const res = await apiRequest<any>(`/api/commercial/admin/diagnostics/${encodeURIComponent(orgId)}`);
      setSelectedOrgDiag(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load tenant diagnostics.');
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    try {
      await apiRequest(`/api/commercial/admin/quotas/${encodeURIComponent(overrideOrgId)}/override`, {
        method: 'POST',
        body: {
          ...(overrideReqLimit.trim() ? { monthlyRequestLimit: Number(overrideReqLimit) } : {}),
          ...(overrideSpendCapCents.trim() ? { monthlySpendingLimitCents: Number(overrideSpendCapCents) } : {}),
          overrideReason,
        },
      });
      setNotice(`Saved audited quota override for ${overrideOrgId}.`);
      setOverrideReason('');
      await loadAdminConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quota override failed.');
    }
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    try {
      await apiRequest('/api/commercial/admin/adjustments', {
        method: 'POST',
        body: {
          tenantId: adjOrgId,
          adjustmentType: adjType,
          amountCents: Number(adjAmountCents),
          reason: adjReason,
        },
      });
      setNotice(`Applied ${adjType} adjustment of ${adjAmountCents} cents to ${adjOrgId}.`);
      setAdjReason('');
      await loadAdminConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  };

  const handleLifecycleChange = async (orgId: string, status: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/commercial/admin/subscriptions/${encodeURIComponent(orgId)}/lifecycle`, {
        method: 'POST',
        body: { status, reason: `Admin lifecycle update to ${status}` },
      });
      setNotice(`Updated ${orgId} subscription status to ${status}.`);
      await loadAdminConsole();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lifecycle update failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            Commercial Admin Console
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Strictly admin-gated operator controls for organizations, configurable pricing, audited quota overrides, adjustments, payment webhooks, and secret-free diagnostics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAdminConsole()}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-none border border-red-200 bg-red-50/80 p-4 text-xs text-red-900">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-red-700" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-none border border-emerald-200 bg-emerald-50/80 p-4 text-xs text-emerald-950">
          {notice}
        </div>
      )}

      {/* Payment Providers Config Matrix (Zero Secrets) */}
      <div className="rounded-none border border-border bg-card p-6">
        <h3 className="font-display text-sm font-semibold text-foreground mb-3">
          Payment Provider Configuration Status
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2 pr-4">Provider</th>
                <th className="pb-2 pr-4">Configured</th>
                <th className="pb-2 pr-4">Webhooks</th>
                <th className="pb-2">Missing Environment Vars</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {providers.map((p) => (
                <tr key={p.provider}>
                  <td className="py-2 pr-4 font-semibold text-foreground">{p.displayName}</td>
                  <td className={cn('py-2 pr-4', p.configured ? 'text-emerald-700' : 'text-amber-700')}>
                    {p.configured ? 'Configured' : 'Requires Env Keys'}
                  </td>
                  <td className="py-2 pr-4">{p.webhookConfigured ? 'Active' : 'Unset'}</td>
                  <td className="py-2 text-muted-foreground">
                    {(p.missingEnvVars || []).length > 0 ? p.missingEnvVars.join(', ') : 'None'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Organizations & Subscription Lifecycle */}
      <div className="rounded-none border border-border bg-card p-6">
        <h3 className="font-display text-sm font-semibold text-foreground mb-3">
          Customer Organizations &amp; Quotas
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2 pr-4">Organization</th>
                <th className="pb-2 pr-4">Plan / Status</th>
                <th className="pb-2 pr-4">Requests / Tokens</th>
                <th className="pb-2 pr-4">Est. Spend</th>
                <th className="pb-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {orgs.map((o) => (
                <tr key={o.orgId}>
                  <td className="py-2.5 pr-4">
                    <div className="font-semibold text-foreground">{o.name}</div>
                    <div className="text-[11px] text-muted-foreground">{o.orgId}</div>
                  </td>
                  <td className="py-2.5 pr-4">
                    {o.subscription?.planCode} · {o.subscription?.status}
                    {o.hasOverride ? ' (override)' : ''}
                  </td>
                  <td className="py-2.5 pr-4">
                    {(o.usage?.requests ?? 0).toLocaleString()} req · {(o.usage?.tokens ?? 0).toLocaleString()} tok
                  </td>
                  <td className="py-2.5 pr-4">${((o.usage?.estimatedSpendCents ?? 0) / 100).toFixed(2)}</td>
                  <td className="py-2.5 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => void handleLoadDiagnostics(o.orgId)}
                      className="text-brand-accent hover:underline cursor-pointer"
                    >
                      Diagnostics
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLifecycleChange(o.orgId, 'active')}
                      className="text-emerald-700 hover:underline cursor-pointer"
                    >
                      Activate
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLifecycleChange(o.orgId, 'suspended')}
                      className="text-amber-700 hover:underline cursor-pointer"
                    >
                      Suspend
                    </button>
                  </td>
                </tr>
              ))}
              {orgs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-muted-foreground">
                    No customer organizations found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audited Quota Override & Adjustments */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={handleSaveOverride} className="rounded-none border border-border bg-card p-6 space-y-3">
          <h3 className="font-display text-sm font-semibold text-foreground">
            Quota &amp; Spending Limit Override
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 font-mono text-xs">
            <input
              type="text"
              required
              value={overrideOrgId}
              onChange={(e) => setOverrideOrgId(e.target.value)}
              placeholder="org_..."
              className="rounded-none border border-border bg-card px-3 py-2"
            />
            <input
              type="number"
              value={overrideReqLimit}
              onChange={(e) => setOverrideReqLimit(e.target.value)}
              placeholder="Monthly Request Limit"
              className="rounded-none border border-border bg-card px-3 py-2 tabular-nums"
            />
            <input
              type="number"
              value={overrideSpendCapCents}
              onChange={(e) => setOverrideSpendCapCents(e.target.value)}
              placeholder="Spend Cap (cents)"
              className="rounded-none border border-border bg-card px-3 py-2 tabular-nums"
            />
            <input
              type="text"
              required
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Required audit reason"
              className="rounded-none border border-border bg-card px-3 py-2"
            />
          </div>
          <Button type="submit" className="cursor-pointer">
            Apply Audited Override
          </Button>
        </form>

        <form onSubmit={handleCreateAdjustment} className="rounded-none border border-border bg-card p-6 space-y-3">
          <h3 className="font-display text-sm font-semibold text-foreground">
            Credits, Waivers &amp; Refund Adjustments
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 font-mono text-xs">
            <input
              type="text"
              required
              value={adjOrgId}
              onChange={(e) => setAdjOrgId(e.target.value)}
              placeholder="org_..."
              className="rounded-none border border-border bg-card px-3 py-2"
            />
            <select
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as any)}
              className="rounded-none border border-border bg-card px-3 py-2"
            >
              <option value="credit">credit</option>
              <option value="waiver">waiver</option>
              <option value="debit">debit</option>
              <option value="refund">refund</option>
            </select>
            <input
              type="number"
              required
              value={adjAmountCents}
              onChange={(e) => setAdjAmountCents(e.target.value)}
              placeholder="Amount (cents)"
              className="rounded-none border border-border bg-card px-3 py-2 tabular-nums"
            />
            <input
              type="text"
              required
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="Required adjustment reason"
              className="rounded-none border border-border bg-card px-3 py-2"
            />
          </div>
          <Button type="submit" className="cursor-pointer">
            Record Adjustment
          </Button>
        </form>
      </div>

      {/* Configurable Plans Summary */}
      <div className="rounded-none border border-border bg-card p-6">
        <h3 className="font-display text-sm font-semibold text-foreground mb-3">
          Database-Driven Plan Templates ({plans.length})
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-2 pr-4">Code</th>
                <th className="pb-2 pr-4">Version</th>
                <th className="pb-2 pr-4">Monthly / Annual</th>
                <th className="pb-2">Requests / Tokens / Spaces</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {plans.map((p) => (
                <tr key={p.planCode}>
                  <td className="py-2 pr-4 font-semibold text-foreground">{p.planCode}</td>
                  <td className="py-2 pr-4">{p.pricingVersion}</td>
                  <td className="py-2 pr-4">
                    {p.monthlyPriceCents !== null ? `$${(p.monthlyPriceCents / 100).toFixed(2)}` : 'Custom'} /{' '}
                    {p.annualPriceCents !== null ? `$${(p.annualPriceCents / 100).toFixed(2)}` : 'Custom'}
                  </td>
                  <td className="py-2">
                    {p.includedRequests.toLocaleString()} · {p.includedTokens.toLocaleString()} · {p.maxSpaces} spaces
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment Webhook Events & Tenant Support Diagnostics */}
      {paymentEvents.length > 0 && (
        <div className="rounded-none border border-border bg-card p-6">
          <h3 className="font-display text-sm font-semibold text-foreground mb-3">
            Payment &amp; Failed Webhook Events
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-border text-muted-foreground uppercase">
                <tr>
                  <th className="pb-2 pr-4">Provider</th>
                  <th className="pb-2 pr-4">Type</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2 pr-4">Tenant</th>
                  <th className="pb-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {paymentEvents.slice(0, 20).map((evt) => (
                  <tr key={evt.paymentEventId}>
                    <td className="py-2 pr-4">{evt.provider}</td>
                    <td className="py-2 pr-4">{evt.eventType}</td>
                    <td className="py-2 pr-4 uppercase">{evt.status}</td>
                    <td className="py-2 pr-4 text-muted-foreground">{evt.tenantId || '—'}</td>
                    <td className="py-2 text-right">
                      ${(evt.amountCents / 100).toFixed(2)} {evt.currency?.toUpperCase()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(consoleFunnel || studioFunnel || errorBudget) && (
        <div className="rounded-none border border-border bg-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Activation &amp; Error Budget
            </h3>
            {errorBudget && (
              <div className="flex flex-wrap gap-4 font-mono text-[11px] text-muted-foreground tabular-nums">
                <span>1h 5xx: {errorBudget.windows['1h'].error5xxRatePct}% ({errorBudget.windows['1h'].status5xx}/{errorBudget.windows['1h'].totalRequests})</span>
                <span>24h 5xx: {errorBudget.windows['24h'].error5xxRatePct}% ({errorBudget.windows['24h'].status5xx}/{errorBudget.windows['24h'].totalRequests})</span>
                <span>Guards (24h): {errorBudget.windows['24h'].totalGuardTriggers}</span>
              </div>
            )}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {consoleFunnel && (
              <div className="rounded-none border border-border/70 bg-secondary/20 p-4">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Agent Console Funnel
                </div>
                <div className="mt-2 space-y-1.5 text-xs">
                  {consoleFunnel.steps.map((s) => (
                    <div key={s.step} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-foreground">{s.step}</span>
                      <span className="text-muted-foreground">{s.count} ({s.conversionFromSignupPct}%)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {studioFunnel && (
              <div className="rounded-none border border-border/70 bg-secondary/20 p-4">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Model Studio Funnel
                </div>
                <div className="mt-2 space-y-1.5 text-xs">
                  {studioFunnel.steps.map((s) => (
                    <div key={s.step} className="flex items-center justify-between font-mono tabular-nums">
                      <span className="text-foreground">{s.step}</span>
                      <span className="text-muted-foreground">{s.count} ({s.conversionFromSignupPct}%)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedOrgDiag && (
        <div className="rounded-none border border-border bg-card p-6 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-foreground">
              Secret-Free Tenant Diagnostics ({selectedOrgDiag.orgId})
            </h3>
            <button
              type="button"
              onClick={() => setSelectedOrgDiag(null)}
              className="font-mono text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Close
            </button>
          </div>
          <pre className="max-h-80 overflow-auto rounded-none border border-oz-white/15 bg-oz-ink p-4 font-mono text-[11px] text-slate-100">
            {JSON.stringify(selectedOrgDiag, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
