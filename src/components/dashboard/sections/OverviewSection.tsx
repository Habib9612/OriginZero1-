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
import { OnboardingChecklistCard } from '@/src/components/onboarding/OnboardingChecklistCard';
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
          <h2 className="font-display text-xl font-semibold tracking-tight text-oz-ink">
            Workspace Overview
          </h2>
          <p className="mt-0.5 text-xs text-oz-muted">
            Retrieval performance, monthly quota usage, layer routing distribution, and recorded pipeline traces.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Date window"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[40px] rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 font-mono text-xs text-oz-ink focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <OnboardingChecklistCard
        onNavigateSection={onNavigateSection}
        onResumeWizard={showOnboardingChecklist ? onResumeOnboarding : undefined}
      />

      {/* Model Intelligence Quick Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-none border border-oz-line bg-oz-stone/50 p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-oz-indigo bg-oz-stone border border-oz-violet px-2 py-0.5 rounded-none">
              Phase 1–10 Intelligence Architecture
            </span>
          </div>
          <h2 className="mt-1.5 text-sm font-bold text-oz-ink">
            AI Model Intelligence, Knowledge Spaces &amp; BYOM Gateway
          </h2>
          <p className="mt-0.5 text-xs text-oz-muted">
            Connect Notion, Slack, Drive, and Postgres, preserve artifacts in the immutable Raw Vault, and chat with citation verification.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateSection('model-intelligence')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none bg-oz-indigo px-3.5 py-2 text-xs font-semibold text-oz-white hover:bg-oz-indigo-hover transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Model Intelligence Hub</span>
            <ArrowRight className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('workspace')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3.5 py-2 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Grounded Chat</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-none border border-red-300 bg-red-50 p-4 text-xs text-red-900">
          {error}
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card-interactive rounded-none border border-oz-line bg-oz-white p-5">
          <div className="flex items-center justify-between text-xs text-oz-muted">
            <span>Total Requests ({days}d)</span>
            <span className="flex size-7 items-center justify-center rounded-none border border-oz-violet bg-oz-stone text-oz-indigo">
              <Activity className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-oz-ink">
            {loading && !data ? '—' : (kpis?.totalRequests ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-oz-muted tabular-nums">
            Success rate: {kpis?.successRatePct ?? 0}% · Failed: {kpis?.failedRequests ?? 0}
          </div>
        </div>

        <div className="card-interactive rounded-none border border-oz-line bg-oz-white p-5">
          <div className="flex items-center justify-between text-xs text-oz-muted">
            <span>Cache Hit Rate (GHOST)</span>
            <span className="flex size-7 items-center justify-center rounded-none border border-oz-violet bg-oz-stone text-oz-indigo">
              <Zap className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-oz-ink">
            {loading && !data ? '—' : `${kpis?.cacheHitRatePct ?? 0}%`}
          </div>
          <div className="mt-1 font-mono text-[11px] text-oz-muted">
            Backend: {data?.runtime.cacheBackend || 'memory'}
          </div>
        </div>

        <div className="card-interactive rounded-none border border-oz-line bg-oz-white p-5">
          <div className="flex items-center justify-between text-xs text-oz-muted">
            <span>Latency (Avg / P95)</span>
            <span className="flex size-7 items-center justify-center rounded-none border border-oz-violet bg-oz-stone text-oz-indigo">
              <Clock className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-oz-ink">
            {loading && !data ? '—' : `${kpis?.avgLatencyMs ?? 0} ms`}
          </div>
          <div className="mt-1 font-mono text-[11px] text-oz-muted tabular-nums">
            P95: {kpis?.p95LatencyMs ?? 0} ms · Quality: {analytics?.avgQualityScore ?? 0}/100
          </div>
        </div>

        <div className="card-interactive rounded-none border border-oz-line bg-oz-white p-5">
          <div className="flex items-center justify-between text-xs text-oz-muted">
            <span>Credits Consumed</span>
            <span className="flex size-7 items-center justify-center rounded-none border border-oz-violet bg-oz-stone text-oz-indigo">
              <Layers className="size-4" />
            </span>
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-oz-ink">
            {loading && !data ? '—' : (kpis?.costUnitsUsed ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-oz-muted tabular-nums">
            {kpis?.activeProjects ?? 0} projects · {kpis?.activeApiKeys ?? 0} active keys
          </div>
        </div>
      </div>

      {/* Subscription & Monthly Quota Strip */}
      {sub && usage && (
        <div className="rounded-none border border-oz-line bg-oz-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-oz-line">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-display text-sm font-semibold text-oz-ink">
                {sub.planName} Plan ({sub.planCode})
              </span>
              <span className="rounded-none bg-oz-stone border border-oz-violet px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-oz-indigo">
                {sub.status}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('billing')}
              className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-oz-indigo hover:underline cursor-pointer"
            >
              <span>Manage Plan &amp; Quotas</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-3 font-mono text-xs">
            <div>
              <div className="flex items-center justify-between text-oz-muted">
                <span>Monthly Requests</span>
                <span className="tabular-nums font-semibold text-oz-ink">
                  {usage.requestsUsed.toLocaleString()} / {usage.requestsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden bg-oz-stone">
                <div className="h-full bg-oz-indigo transition-all" style={{ width: `${reqPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-oz-muted tabular-nums">
                {usage.requestsRemaining.toLocaleString()} remaining this period
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-oz-muted">
                <span>Retrieval Credits</span>
                <span className="tabular-nums font-semibold text-oz-ink">
                  {usage.creditsUsed.toLocaleString()} / {usage.creditsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden bg-oz-stone">
                <div className="h-full bg-emerald-600 transition-all" style={{ width: `${credPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-oz-muted tabular-nums">
                {usage.creditsRemaining.toLocaleString()} credits remaining
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-oz-line rounded-none border border-oz-line bg-oz-mist">
              <div className="p-3">
                <div className="text-[11px] text-oz-muted">Projects</div>
                <div className="mt-1 font-semibold tabular-nums text-oz-ink">
                  {usage.activeProjects} / {usage.maxProjects}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-oz-muted">API Keys</div>
                <div className="mt-1 font-semibold tabular-nums text-oz-ink">
                  {usage.activeApiKeys} / {usage.maxApiKeys}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recharts Daily Volume & Layer/Domain Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-none border border-oz-line bg-oz-white p-6">
          <div className="flex items-center justify-between pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-oz-ink">
                Daily Request &amp; Cache Volume
              </h3>
              <p className="mt-0.5 text-xs text-oz-muted">
                Direct fetches vs. cached hits (last 14 active days).
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-oz-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-none bg-oz-indigo" />
                Origin
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-none bg-oz-lime border border-oz-ink/20" />
                GHOST Hit
              </span>
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="var(--color-oz-stone)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: 'var(--color-oz-muted)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v: string) => v.slice(5)}
                    axisLine={{ stroke: 'var(--color-oz-line)' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: 'var(--color-oz-muted)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--color-oz-white)',
                      borderColor: 'var(--color-oz-line)',
                      borderRadius: '0px',
                      boxShadow: '0 4px 12px -2px rgba(14, 13, 20, 0.08)',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono',
                      color: 'var(--color-oz-ink)',
                    }}
                  />
                  <Bar
                    dataKey="freshRequests"
                    name="Origin Retrievals"
                    stackId="vol"
                    fill="var(--color-oz-indigo)"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="cacheHits"
                    name="GHOST Cache Hits"
                    stackId="vol"
                    fill="var(--color-oz-lime)"
                    radius={[0, 0, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center rounded-none border border-oz-line bg-oz-mist px-4 text-center font-mono text-xs text-oz-muted">
              Execute retrievals in the Playground or API to populate daily volume telemetry.
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-none border border-oz-line bg-oz-white p-6 space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-oz-ink">
              Layer Routing Distribution
            </h3>
            <p className="mt-0.5 text-xs text-oz-muted">
              Cache → direct fetch → quality check → browser resolution in this window.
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
                      <span className="tabular-nums text-oz-muted">
                        {layer.count} ({layer.pct}%) · {layer.avgLatencyMs} ms
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden bg-oz-stone">
                      <div
                        className={cn('h-full transition-all', tierColor.bar)}
                        style={{ width: `${Math.min(100, Math.max(4, layer.pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-none border border-oz-line bg-oz-mist p-4 font-mono text-xs text-oz-muted">
              No layer routing distribution recorded yet.
            </div>
          )}

          {(analytics?.domainBreakdown || []).length > 0 && (
            <div className="border-t border-oz-line pt-4">
              <h4 className="font-mono text-[11px] font-semibold uppercase text-oz-muted">
                Top Target Hostnames
              </h4>
              <div className="mt-2.5 space-y-2 font-mono text-xs">
                {analytics!.domainBreakdown.slice(0, 4).map((d) => (
                  <div
                    key={d.hostname}
                    className="flex items-center justify-between gap-2 text-oz-ink"
                  >
                    <span className="truncate font-medium">{d.hostname}</span>
                    <span className="shrink-0 tabular-nums text-oz-muted">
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
      <div className="rounded-none border border-oz-line bg-oz-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-oz-line pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-oz-ink">
              Recorded Pipeline Execution Trace
            </h3>
            <p className="mt-0.5 text-xs text-oz-muted">
              {latestDetail
                ? `Latest recorded decision for ${latestDetail.hostname} (${latestDetail.requestId})`
                : 'Run a request via the API or Playground to inspect the step-by-step routing trace.'}
            </p>
          </div>
          {latestDetail && (
            <button
              type="button"
              onClick={() => onSelectRequest(latestDetail.requestId)}
              className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-oz-indigo hover:underline cursor-pointer"
            >
              <span>Inspect Full Trace</span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
        </div>

        {latestDetail && latestDetail.steps.length > 0 ? (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-1 divide-y md:divide-y-0 md:divide-x divide-oz-line rounded-none border border-oz-line bg-oz-mist md:grid-cols-2 xl:grid-cols-4">
              {latestDetail.steps.map((step, i) => {
                const isHit = step.outcome === 'hit';
                const isError = step.outcome === 'error';
                return (
                  <div
                    key={`${step.stage}-${i}`}
                    className={cn(
                      'p-4 transition-colors',
                      isHit
                        ? 'bg-emerald-50/60'
                        : isError
                          ? 'bg-red-50/60'
                          : ''
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span
                        className={cn(
                          'rounded-none px-1.5 py-0.5 font-semibold uppercase border',
                          isHit
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : isError
                              ? 'bg-red-100 text-red-800 border-red-200'
                              : 'bg-oz-white border-oz-line text-oz-muted'
                        )}
                      >
                        {step.outcome}
                      </span>
                      <span className="tabular-nums text-oz-muted">{step.durationMs} ms</span>
                    </div>
                    <div className="mt-2 text-xs font-semibold text-oz-ink">{step.stage}</div>
                    <p className="mt-1 text-xs leading-relaxed text-oz-muted">{step.detail}</p>
                  </div>
                );
              })}
            </div>
            {latestDetail.decision?.reason && (
              <div className="rounded-none border border-oz-line bg-oz-mist px-4 py-3 font-mono text-xs text-oz-ink">
                <span className="font-semibold">Decision: </span>
                <span className="text-oz-muted">{latestDetail.decision.reason}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-none border border-oz-line bg-oz-mist p-5 sm:flex-row sm:items-center">
            <span className="text-xs text-oz-muted">
              No request traces recorded yet in this workspace scope.
            </span>
            <button
              type="button"
              onClick={() => onNavigateSection('playground')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-none bg-oz-indigo px-4 py-2 text-xs font-semibold text-oz-white hover:bg-oz-indigo-hover cursor-pointer whitespace-nowrap transition-colors"
            >
              <span>Open Playground</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Recent Requests Table */}
      <div className="rounded-none border border-oz-line bg-oz-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <h3 className="font-display text-base font-semibold text-oz-ink">
            Recent Requests
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-oz-muted" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter host, URL, ID..."
                className="h-10 rounded-none border border-oz-line bg-oz-white py-1.5 pr-3 pl-8 text-xs text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none transition-all"
              />
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('requests')}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-none border border-oz-ink bg-oz-white px-3.5 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>View All</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-oz-line text-oz-muted uppercase">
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
            <tbody className="divide-y divide-oz-line text-oz-ink">
              {filteredRecent.map((item) => (
                <tr
                  key={item.requestId}
                  onClick={() => onSelectRequest(item.requestId)}
                  className="hover:bg-oz-stone/40 cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-4 font-medium">{item.requestId}</td>
                  <td className="max-w-[220px] truncate py-3 pr-4 text-oz-muted">{item.url}</td>
                  <td className="py-3 pr-4">
                    <TierBadge label={item.layer} />
                  </td>
                  <td className="py-3 pr-4 text-oz-muted">{item.cacheStatus}</td>
                  <td className="py-3 pr-4">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-none px-1.5 py-0.5 text-[11px] font-medium border',
                        item.failed
                          ? 'border-red-300 bg-red-50 text-red-700 font-semibold'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      )}
                    >
                      {item.httpStatus ?? (item.failed ? 'ERR' : 'OK')} · {item.resultStatus}
                    </span>
                  </td>
                  <td className="py-3 pr-4 tabular-nums">{item.latencyMs} ms</td>
                  <td className="py-3 text-right tabular-nums text-oz-muted">
                    {new Date(item.timestamp).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
              {!loading && filteredRecent.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-oz-muted">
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
