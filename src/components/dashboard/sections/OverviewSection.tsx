import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  RefreshCw,
  Search,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TierBadge, getTierColorClasses } from '@/src/components/shared/tier-badge';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import type {
  AnalyticsResponse,
  BillingSummaryResponse,
  ConsoleSectionId,
  OverviewResponse,
  RequestDetail,
} from '@/src/components/dashboard/types';

interface OverviewSectionProps {
  selectedProjectId: string;
  onNavigateSection: (section: ConsoleSectionId) => void;
  onSelectRequest: (requestId: string) => void;
  onResumeOnboarding?: () => void;
}

export function OverviewSection({
  selectedProjectId,
  onNavigateSection,
  onSelectRequest,
  onResumeOnboarding,
}: OverviewSectionProps) {
  const { onboarding } = useCustomerAuth();
  const [days, setDays] = useState<number>(30);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [billing, setBilling] = useState<BillingSummaryResponse | null>(null);
  const [latestDetail, setLatestDetail] = useState<RequestDetail | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ days: String(days) });
      if (selectedProjectId) qs.set('projectId', selectedProjectId);

      const [overviewRes, analyticsRes, billingRes] = await Promise.all([
        apiRequest<OverviewResponse>(`/api/overview?${qs.toString()}`),
        apiRequest<AnalyticsResponse>(`/api/analytics?${qs.toString()}`).catch(() => null),
        apiRequest<BillingSummaryResponse>('/api/billing/summary').catch(() => null),
      ]);

      setData(overviewRes);
      setAnalytics(analyticsRes);
      setBilling(billingRes);

      if (overviewRes.recentRequests.length > 0) {
        try {
          const detailRes = await apiRequest<{ request: RequestDetail }>(
            `/api/requests/${encodeURIComponent(overviewRes.recentRequests[0].requestId)}`
          );
          setLatestDetail(detailRes.request);
        } catch {
          setLatestDetail(null);
        }
      } else {
        setLatestDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace overview.');
    } finally {
      setLoading(false);
    }
  }, [days, selectedProjectId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredRecent = (data?.recentRequests || []).filter((item) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      item.requestId.toLowerCase().includes(q) ||
      item.hostname.toLowerCase().includes(q) ||
      item.url.toLowerCase().includes(q) ||
      item.layer.toLowerCase().includes(q)
    );
  });

  const kpis = data?.kpis;
  const sub = billing?.subscription;
  const usage = billing?.usage;
  const reqPct =
    usage && usage.requestsLimit > 0
      ? Math.min(100, Math.round((usage.requestsUsed / usage.requestsLimit) * 100))
      : 0;
  const credPct =
    usage && usage.creditsLimit > 0
      ? Math.min(100, Math.round((usage.creditsUsed / usage.creditsLimit) * 100))
      : 0;

  const chartData = (analytics?.dailySeries || []).slice(-14).map((d) => ({
    ...d,
    freshRequests: Math.max(0, d.requests - d.cacheHits),
  }));

  const showOnboardingChecklist = Boolean(onboarding && !onboarding.completed);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
            Workspace Overview
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Retrieval performance, monthly quota usage, layer routing distribution, and recorded pipeline traces.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Date window"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[38px] rounded-xl border border-border bg-card px-3 py-1.5 font-mono text-xs text-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-foreground/40 hover:bg-secondary transition-colors cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {showOnboardingChecklist && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-accent/25 bg-indigo-50/50 p-4 shadow-subtle">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-foreground">
              Workspace Setup Checklist
            </div>
            <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <CheckCircle2
                  className={cn(
                    'size-3.5',
                    onboarding?.hasProject ? 'text-emerald-600' : 'text-muted-foreground/40'
                  )}
                />
                Project Created
              </span>
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <CheckCircle2
                  className={cn(
                    'size-3.5',
                    onboarding?.hasApiKey ? 'text-emerald-600' : 'text-muted-foreground/40'
                  )}
                />
                API Key Issued
              </span>
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <CheckCircle2
                  className={cn(
                    'size-3.5',
                    onboarding?.hasSuccessfulRequest ? 'text-emerald-600' : 'text-muted-foreground/40'
                  )}
                />
                First Retrieval Verified
              </span>
            </div>
          </div>
          {onResumeOnboarding && (
            <button
              type="button"
              onClick={onResumeOnboarding}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer"
            >
              <span>Resume Setup</span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Requests ({days}d)</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-indigo-50 text-brand-accent">
              <Activity className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">
            {loading && !data ? '—' : (kpis?.totalRequests ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
            Success rate: {kpis?.successRatePct ?? 0}% · Failed: {kpis?.failedRequests ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>GHOST Cache Hit Rate</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Zap className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">
            {loading && !data ? '—' : `${kpis?.cacheHitRatePct ?? 0}%`}
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
            Backend: {data?.runtime.cacheBackend || 'memory'}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Latency (Avg / P95)</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <Clock className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">
            {loading && !data ? '—' : `${kpis?.avgLatencyMs ?? 0} ms`}
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
            P95: {kpis?.p95LatencyMs ?? 0} ms · Quality: {analytics?.avgQualityScore ?? 0}/100
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Credits Consumed</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-secondary text-foreground">
              <Layers className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">
            {loading && !data ? '—' : (kpis?.costUnitsUsed ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
            {kpis?.activeProjects ?? 0} projects · {kpis?.activeApiKeys ?? 0} active keys
          </div>
        </div>
      </div>

      {/* Subscription & Monthly Quota Strip */}
      {sub && usage && (
        <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-border">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-display text-sm font-semibold text-foreground">
                {sub.planName} Plan ({sub.planCode})
              </span>
              <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-medium uppercase text-emerald-700">
                {sub.status}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('billing')}
              className="inline-flex items-center gap-1 font-mono text-xs font-medium text-brand-accent hover:underline cursor-pointer"
            >
              <span>Manage Plan &amp; Quotas</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-3 font-mono text-xs">
            <div>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Monthly Requests</span>
                <span className="tabular-nums font-semibold text-foreground">
                  {usage.requestsUsed.toLocaleString()} / {usage.requestsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-brand-accent transition-all" style={{ width: `${reqPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {usage.requestsRemaining.toLocaleString()} remaining this period
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Retrieval Credits</span>
                <span className="tabular-nums font-semibold text-foreground">
                  {usage.creditsUsed.toLocaleString()} / {usage.creditsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${credPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {usage.creditsRemaining.toLocaleString()} credits remaining
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-border bg-secondary/70 p-3">
                <div className="text-[11px] text-muted-foreground">Projects</div>
                <div className="mt-1 font-semibold tabular-nums text-foreground">
                  {usage.activeProjects} / {usage.maxProjects}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-secondary/70 p-3">
                <div className="text-[11px] text-muted-foreground">API Keys</div>
                <div className="mt-1 font-semibold tabular-nums text-foreground">
                  {usage.activeApiKeys} / {usage.maxApiKeys}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recharts Daily Volume & Layer/Domain Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-border bg-card p-6 shadow-subtle">
          <div className="flex items-center justify-between pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-foreground">
                Daily Request &amp; Cache Volume
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Fresh origin retrievals vs GHOST cache hits (last 14 active days).
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-[#4f46e5]" />
                Origin
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-[#10b981]" />
                GHOST Hit
              </span>
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v: string) => v.slice(5)}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#e2e8f0',
                      borderRadius: '10px',
                      boxShadow: '0 8px 24px -4px rgba(15, 23, 42, 0.08)',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono',
                      color: '#090d16',
                    }}
                  />
                  <Bar
                    dataKey="freshRequests"
                    name="Origin Retrievals"
                    stackId="vol"
                    fill="#4f46e5"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="cacheHits"
                    name="GHOST Cache Hits"
                    stackId="vol"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center rounded-xl border border-border bg-secondary/60 px-4 text-center font-mono text-xs text-muted-foreground">
              Execute retrievals in the Playground or API to populate daily volume telemetry.
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-border bg-card p-6 space-y-5 shadow-subtle">
          <div>
            <h3 className="font-display text-base font-semibold text-foreground">
              Layer Routing Distribution
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              GHOST → LITE → EDGE → LIVE layer resolution in this window.
            </p>
          </div>

          {(data?.layerDistribution || []).length > 0 ? (
            <div className="space-y-3">
              {data!.layerDistribution.map((layer) => {
                const tierColor = getTierColorClasses(layer.layer);
                return (
                  <div key={layer.layer} className="space-y-1.5 font-mono text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <TierBadge label={layer.layer} />
                      <span className="tabular-nums text-muted-foreground">
                        {layer.count} ({layer.pct}%) · {layer.avgLatencyMs} ms
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={cn('h-full rounded-full transition-all', tierColor.bar)}
                        style={{ width: `${Math.min(100, Math.max(4, layer.pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-secondary/60 p-4 font-mono text-xs text-muted-foreground">
              No layer routing distribution recorded yet.
            </div>
          )}

          {(analytics?.domainBreakdown || []).length > 0 && (
            <div className="border-t border-border pt-4">
              <h4 className="font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                Top Target Hostnames
              </h4>
              <div className="mt-2.5 space-y-2 font-mono text-xs">
                {analytics!.domainBreakdown.slice(0, 4).map((d) => (
                  <div
                    key={d.hostname}
                    className="flex items-center justify-between gap-2 text-foreground"
                  >
                    <span className="truncate font-medium">{d.hostname}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {d.requests} req · {d.avgLatencyMs} ms
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Latest Recorded Pipeline Decision Trace */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-foreground">
              Recorded Pipeline Execution Trace
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {latestDetail
                ? `Latest recorded decision for ${latestDetail.hostname} (${latestDetail.requestId})`
                : 'Execute a request via API or Playground to inspect the live GHOST → LITE → EDGE → LIVE trace.'}
            </p>
          </div>
          {latestDetail && (
            <button
              type="button"
              onClick={() => onSelectRequest(latestDetail.requestId)}
              className="inline-flex items-center gap-1 font-mono text-xs font-medium text-brand-accent hover:underline cursor-pointer"
            >
              <span>Inspect Full Trace</span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
        </div>

        {latestDetail && latestDetail.steps.length > 0 ? (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {latestDetail.steps.map((step, i) => {
                const isHit = step.outcome === 'hit';
                const isError = step.outcome === 'error';
                return (
                  <div
                    key={`${step.stage}-${i}`}
                    className={cn(
                      'rounded-xl border p-4 transition-colors',
                      isHit
                        ? 'border-emerald-200 bg-emerald-50/50'
                        : isError
                          ? 'border-red-200 bg-red-50/50'
                          : 'border-border bg-secondary/40'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 font-semibold uppercase',
                          isHit
                            ? 'bg-emerald-100 text-emerald-800'
                            : isError
                              ? 'bg-red-100 text-red-800'
                              : 'bg-card text-muted-foreground border border-border'
                        )}
                      >
                        {step.outcome}
                      </span>
                      <span className="tabular-nums text-muted-foreground">{step.durationMs} ms</span>
                    </div>
                    <div className="mt-2 text-xs font-semibold text-foreground">{step.stage}</div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{step.detail}</p>
                  </div>
                );
              })}
            </div>
            {latestDetail.decision?.reason && (
              <div className="rounded-xl border border-border bg-secondary/70 px-4 py-3 font-mono text-xs text-foreground">
                <span className="font-semibold">Decision: </span>
                <span className="text-muted-foreground">{latestDetail.decision.reason}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-xl border border-border bg-secondary/60 p-5 sm:flex-row sm:items-center">
            <span className="text-xs text-muted-foreground">
              No request traces recorded yet in this workspace scope.
            </span>
            <button
              type="button"
              onClick={() => onNavigateSection('playground')}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer"
            >
              <span>Open Playground</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Recent Requests Table */}
      <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <h3 className="font-display text-base font-semibold text-foreground">
            Recent Requests
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter host, URL, ID..."
                className="rounded-xl border border-border bg-card py-1.5 pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:ring-2 focus:ring-brand-accent/15 focus:outline-none transition-all"
              />
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('requests')}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-foreground/40 hover:bg-secondary transition-colors cursor-pointer"
            >
              <span>View All</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-border text-muted-foreground uppercase">
              <tr>
                <th className="pb-3 pr-4 font-medium">Request ID</th>
                <th className="pb-3 pr-4 font-medium">Target</th>
                <th className="pb-3 pr-4 font-medium">Layer</th>
                <th className="pb-3 pr-4 font-medium">Cache</th>
                <th className="pb-3 pr-4 font-medium">Status</th>
                <th className="pb-3 pr-4 font-medium">Latency</th>
                <th className="pb-3 font-medium text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {filteredRecent.map((item) => (
                <tr
                  key={item.requestId}
                  onClick={() => onSelectRequest(item.requestId)}
                  className="hover:bg-secondary/60 cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-4 font-medium">{item.requestId}</td>
                  <td className="max-w-[220px] truncate py-3 pr-4 text-muted-foreground">{item.url}</td>
                  <td className="py-3 pr-4">
                    <TierBadge label={item.layer} />
                  </td>
                  <td className="py-3 pr-4 text-muted-foreground">{item.cacheStatus}</td>
                  <td className="py-3 pr-4">
                    <span
                      className={cn(
                        'inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium',
                        item.failed
                          ? 'bg-red-50 text-red-700 font-semibold'
                          : 'bg-emerald-50 text-emerald-700'
                      )}
                    >
                      {item.httpStatus ?? (item.failed ? 'ERR' : 'OK')} · {item.resultStatus}
                    </span>
                  </td>
                  <td className="py-3 pr-4 tabular-nums">{item.latencyMs} ms</td>
                  <td className="py-3 text-right tabular-nums text-muted-foreground">
                    {new Date(item.timestamp).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
              {!loading && filteredRecent.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-muted-foreground">
                    No requests match the current filter.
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
