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
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            Workspace Overview
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Retrieval performance, monthly quota usage, layer routing distribution, and recorded pipeline traces.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Date window"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[38px] rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {showOnboardingChecklist && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#111111]/25 bg-[#F7F7F7] p-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#111111]">
              Workspace Setup Checklist
            </div>
            <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[#6B7280]">
              <span className="inline-flex items-center gap-1 text-[#111111]">
                <CheckCircle2 className={cn('size-3.5', !onboarding?.hasProject && 'opacity-30')} />
                Project Created
              </span>
              <span className="inline-flex items-center gap-1 text-[#111111]">
                <CheckCircle2 className={cn('size-3.5', !onboarding?.hasApiKey && 'opacity-30')} />
                API Key Issued
              </span>
              <span className="inline-flex items-center gap-1 text-[#111111]">
                <CheckCircle2
                  className={cn('size-3.5', !onboarding?.hasSuccessfulRequest && 'opacity-30')}
                />
                First Retrieval Verified
              </span>
            </div>
          </div>
          {onResumeOnboarding && (
            <button
              type="button"
              onClick={onResumeOnboarding}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-[#FFFFFF] hover:opacity-90 cursor-pointer"
            >
              <span>Resume Setup</span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#111111]/20 bg-[#F7F7F7] p-4 text-xs text-[#111111]">
          {error}
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
          <div className="flex items-center justify-between text-xs text-[#6B7280]">
            <span>Total Requests ({days}d)</span>
            <Activity className="size-4 text-[#111111]" />
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#111111]">
            {loading && !data ? '—' : (kpis?.totalRequests ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280] tabular-nums">
            Success rate: {kpis?.successRatePct ?? 0}% · Failed: {kpis?.failedRequests ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
          <div className="flex items-center justify-between text-xs text-[#6B7280]">
            <span>GHOST Cache Hit Rate</span>
            <Zap className="size-4 text-[#111111]" />
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#111111]">
            {loading && !data ? '—' : `${kpis?.cacheHitRatePct ?? 0}%`}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280]">
            Backend: {data?.runtime.cacheBackend || 'memory'}
          </div>
        </div>

        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
          <div className="flex items-center justify-between text-xs text-[#6B7280]">
            <span>Latency (Avg / P95)</span>
            <Clock className="size-4 text-[#111111]" />
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#111111]">
            {loading && !data ? '—' : `${kpis?.avgLatencyMs ?? 0} ms`}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280] tabular-nums">
            P95: {kpis?.p95LatencyMs ?? 0} ms · Quality: {analytics?.avgQualityScore ?? 0}/100
          </div>
        </div>

        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
          <div className="flex items-center justify-between text-xs text-[#6B7280]">
            <span>Credits Consumed</span>
            <Layers className="size-4 text-[#111111]" />
          </div>
          <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-[#111111]">
            {loading && !data ? '—' : (kpis?.costUnitsUsed ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#6B7280] tabular-nums">
            {kpis?.activeProjects ?? 0} projects · {kpis?.activeApiKeys ?? 0} active keys
          </div>
        </div>
      </div>

      {/* Subscription & Monthly Quota Strip */}
      {sub && usage && (
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#EAEAEA]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-display text-sm font-semibold text-[#111111]">
                {sub.planName} Plan ({sub.planCode})
              </span>
              <span className="rounded-md border border-[#EAEAEA] bg-[#F7F7F7] px-2 py-0.5 font-mono text-[11px] uppercase text-[#111111]">
                {sub.status}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('billing')}
              className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#111111] hover:underline cursor-pointer"
            >
              <span>Manage Plan &amp; Quotas</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-3 font-mono text-xs">
            <div>
              <div className="flex items-center justify-between text-[#6B7280]">
                <span>Monthly Requests</span>
                <span className="tabular-nums text-[#111111]">
                  {usage.requestsUsed.toLocaleString()} / {usage.requestsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#F7F7F7]">
                <div className="h-full bg-[#111111]" style={{ width: `${reqPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
                {usage.requestsRemaining.toLocaleString()} remaining this period
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[#6B7280]">
                <span>Retrieval Credits</span>
                <span className="tabular-nums text-[#111111]">
                  {usage.creditsUsed.toLocaleString()} / {usage.creditsLimit.toLocaleString()}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#F7F7F7]">
                <div className="h-full bg-[#111111]" style={{ width: `${credPct}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
                {usage.creditsRemaining.toLocaleString()} credits remaining
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                <div className="text-[11px] text-[#6B7280]">Projects</div>
                <div className="mt-1 font-semibold tabular-nums text-[#111111]">
                  {usage.activeProjects} / {usage.maxProjects}
                </div>
              </div>
              <div className="rounded-lg border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                <div className="text-[11px] text-[#6B7280]">API Keys</div>
                <div className="mt-1 font-semibold tabular-nums text-[#111111]">
                  {usage.activeApiKeys} / {usage.maxApiKeys}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recharts Daily Volume & Layer/Domain Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
          <div className="flex items-center justify-between pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#111111]">
                Daily Request &amp; Cache Volume
              </h3>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Fresh origin retrievals vs GHOST cache hits (last 14 active days).
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] text-[#6B7280]">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 bg-[#111111]" />
                Origin
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 bg-[#D1D5DB]" />
                GHOST Hit
              </span>
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke="#EAEAEA" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v: string) => v.slice(5)}
                    axisLine={{ stroke: '#EAEAEA' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#EAEAEA',
                      borderRadius: '10px',
                      fontSize: '12px',
                      fontFamily: 'JetBrains Mono',
                      color: '#111111',
                    }}
                  />
                  <Bar
                    dataKey="freshRequests"
                    name="Origin Retrievals"
                    stackId="vol"
                    fill="#111111"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="cacheHits"
                    name="GHOST Cache Hits"
                    stackId="vol"
                    fill="#D1D5DB"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-48 items-center justify-center rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] font-mono text-xs text-[#6B7280]">
              Execute retrievals in the Playground or API to populate daily volume telemetry.
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-[#111111]">
              Layer Routing Distribution
            </h3>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              GHOST → LITE → EDGE → LIVE layer resolution in this window.
            </p>
          </div>

          {(data?.layerDistribution || []).length > 0 ? (
            <div className="space-y-3">
              {data!.layerDistribution.map((layer) => (
                <div key={layer.layer} className="space-y-1 font-mono text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#111111]">{layer.layer}</span>
                    <span className="tabular-nums text-[#6B7280]">
                      {layer.count} ({layer.pct}%) · {layer.avgLatencyMs} ms
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F7F7F7]">
                    <div
                      className="h-full bg-[#111111]"
                      style={{ width: `${Math.min(100, Math.max(4, layer.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-4 font-mono text-xs text-[#6B7280]">
              No layer routing distribution recorded yet.
            </div>
          )}

          {(analytics?.domainBreakdown || []).length > 0 && (
            <div className="border-t border-[#EAEAEA] pt-4">
              <h4 className="font-mono text-[11px] font-semibold uppercase text-[#6B7280]">
                Top Target Hostnames
              </h4>
              <div className="mt-2.5 space-y-2 font-mono text-xs">
                {analytics!.domainBreakdown.slice(0, 4).map((d) => (
                  <div
                    key={d.hostname}
                    className="flex items-center justify-between gap-2 text-[#111111]"
                  >
                    <span className="truncate">{d.hostname}</span>
                    <span className="shrink-0 tabular-nums text-[#6B7280]">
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
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAEA] pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-[#111111]">
              Recorded Pipeline Execution Trace
            </h3>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              {latestDetail
                ? `Latest recorded decision for ${latestDetail.hostname} (${latestDetail.requestId})`
                : 'Execute a request via API or Playground to inspect the live GHOST → LITE → EDGE → LIVE trace.'}
            </p>
          </div>
          {latestDetail && (
            <button
              type="button"
              onClick={() => onSelectRequest(latestDetail.requestId)}
              className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#111111] hover:underline cursor-pointer"
            >
              <span>Inspect Full Trace</span>
              <ArrowRight className="size-3.5" />
            </button>
          )}
        </div>

        {latestDetail && latestDetail.steps.length > 0 ? (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {latestDetail.steps.map((step, i) => (
                <div
                  key={`${step.stage}-${i}`}
                  className={cn(
                    'rounded-xl border p-4',
                    step.outcome === 'hit'
                      ? 'border-[#111111] bg-[#F7F7F7]'
                      : 'border-[#EAEAEA] bg-[#FFFFFF]'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="font-semibold uppercase text-[#111111]">{step.outcome}</span>
                    <span className="tabular-nums text-[#6B7280]">{step.durationMs} ms</span>
                  </div>
                  <div className="mt-1.5 text-xs font-semibold text-[#111111]">{step.stage}</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">{step.detail}</p>
                </div>
              ))}
            </div>
            {latestDetail.decision?.reason && (
              <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] px-4 py-3 font-mono text-xs text-[#111111]">
                <span className="font-semibold">Decision: </span>
                <span className="text-[#6B7280]">{latestDetail.decision.reason}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-5 sm:flex-row sm:items-center">
            <span className="text-xs text-[#6B7280]">
              No request traces recorded yet in this workspace scope.
            </span>
            <button
              type="button"
              onClick={() => onNavigateSection('playground')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-1.5 text-xs font-medium text-[#FFFFFF] hover:opacity-90 cursor-pointer"
            >
              <span>Open Playground</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Recent Requests Table */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <h3 className="font-display text-base font-semibold text-[#111111]">
            Recent Requests
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter host, URL, ID..."
                className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] py-1.5 pr-3 pl-8 text-xs text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('requests')}
              className="inline-flex items-center gap-1 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
            >
              <span>View All</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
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
            <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
              {filteredRecent.map((item) => (
                <tr
                  key={item.requestId}
                  onClick={() => onSelectRequest(item.requestId)}
                  className="hover:bg-[#F7F7F7] cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-4 font-medium">{item.requestId}</td>
                  <td className="max-w-[220px] truncate py-3 pr-4 text-[#6B7280]">{item.url}</td>
                  <td className="py-3 pr-4">{item.layer}</td>
                  <td className="py-3 pr-4 text-[#6B7280]">{item.cacheStatus}</td>
                  <td className="py-3 pr-4">
                    <span className={item.failed ? 'font-semibold text-[#111111]' : 'text-[#6B7280]'}>
                      {item.httpStatus ?? (item.failed ? 'ERR' : 'OK')} · {item.resultStatus}
                    </span>
                  </td>
                  <td className="py-3 pr-4 tabular-nums">{item.latencyMs} ms</td>
                  <td className="py-3 text-right tabular-nums text-[#6B7280]">
                    {new Date(item.timestamp).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
              {!loading && filteredRecent.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6B7280]">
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
