import {useCallback, useEffect, useState} from 'react';
import {
  Activity,
  ArrowRight,
  Clock,
  Layers,
  RefreshCw,
  Search,
  Zap,
} from 'lucide-react';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {
  ConsoleSectionId,
  OverviewResponse,
  RequestDetail,
} from '@/src/components/dashboard/types';

interface OverviewSectionProps {
  selectedProjectId: string;
  onNavigateSection: (section: ConsoleSectionId) => void;
  onSelectRequest: (requestId: string) => void;
}

export function OverviewSection({
  selectedProjectId,
  onNavigateSection,
  onSelectRequest,
}: OverviewSectionProps) {
  const [days, setDays] = useState<number>(30);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [latestDetail, setLatestDetail] = useState<RequestDetail | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({days: String(days)});
      if (selectedProjectId) qs.set('projectId', selectedProjectId);
      const res = await apiRequest<OverviewResponse>(`/api/overview?${qs.toString()}`);
      setData(res);
      if (res.recentRequests.length > 0) {
        try {
          const detailRes = await apiRequest<{request: RequestDetail}>(
            `/api/requests/${encodeURIComponent(res.recentRequests[0].requestId)}`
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            Workspace Overview
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Real-time retrieval metrics, recorded GHOST → LITE → EDGE → LIVE decisions, and recent executions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Date window"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1.5 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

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
            P95: {kpis?.p95LatencyMs ?? 0} ms · Browser: {data?.runtime.browserMode || 'auto'}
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
