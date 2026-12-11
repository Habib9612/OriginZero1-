import {useCallback, useEffect, useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {BenchmarkDashboard} from '@/src/components/BenchmarkDashboard';
import {useCustomerAuth} from '@/src/contexts/CustomerAuthContext';
import {apiRequest} from '@/src/lib/apiClient';
import {cn} from '@/src/lib/utils';
import type {AnalyticsResponse} from '@/src/components/dashboard/types';

export function AnalyticsSection({selectedProjectId}: {selectedProjectId: string}) {
  const {getDashboardHeaders} = useCustomerAuth();
  const [days, setDays] = useState<number>(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [showBenchmark, setShowBenchmark] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({days: String(days)});
      if (selectedProjectId) qs.set('projectId', selectedProjectId);
      const res = await apiRequest<AnalyticsResponse>(`/api/analytics?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [days, selectedProjectId]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const initSession = useCallback(async () => '__cookie_session__', []);
  const getHeaders = useCallback(
    (_tokenOverride?: string | null) => getDashboardHeaders(),
    [getDashboardHeaders]
  );

  const maxDailyRequests = Math.max(
    1,
    ...(data?.dailySeries || []).map((d) => d.requests)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#111111]">
            Analytics
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            Real SQLite-backed request volume, latency percentiles, cache efficiency, browser escalation rate, and domain performance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Analytics range"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3 py-1.5 font-mono text-xs text-[#111111]"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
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

      {/* Percentile & Efficiency Summary */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="text-xs text-[#6B7280]">Success Rate</div>
          <div className="mt-1.5 font-display text-xl font-semibold tabular-nums text-[#111111]">
            {data ? `${data.successRatePct}%` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
            {data ? `${data.successfulRequests}/${data.totalRequests}` : '0/0'}
          </div>
        </div>
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="text-xs text-[#6B7280]">P50 Latency</div>
          <div className="mt-1.5 font-display text-xl font-semibold tabular-nums text-[#111111]">
            {data ? `${data.p50LatencyMs} ms` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
            Avg: {data?.avgLatencyMs ?? 0} ms
          </div>
        </div>
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="text-xs text-[#6B7280]">P95 Latency</div>
          <div className="mt-1.5 font-display text-xl font-semibold tabular-nums text-[#111111]">
            {data ? `${data.p95LatencyMs} ms` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#6B7280]">Tail threshold</div>
        </div>
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="text-xs text-[#6B7280]">Cache Hit Rate</div>
          <div className="mt-1.5 font-display text-xl font-semibold tabular-nums text-[#111111]">
            {data ? `${data.cacheHitRatePct}%` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
            {data?.cacheHits ?? 0} hits
          </div>
        </div>
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-4">
          <div className="text-xs text-[#6B7280]">Browser Escalation</div>
          <div className="mt-1.5 font-display text-xl font-semibold tabular-nums text-[#111111]">
            {data ? `${data.browserEscalationRatePct}%` : '—'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
            {data?.browserExecutions ?? 0} LIVE renders
          </div>
        </div>
      </div>

      {/* Real Daily Volume Time Series */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-3">
          <h3 className="font-display text-sm font-semibold text-[#111111]">
            Daily Request &amp; Cache Hit Volume
          </h3>
          <span className="font-mono text-[11px] text-[#6B7280]">
            Persisted daily buckets ({data?.dailySeries.length ?? 0} active days)
          </span>
        </div>

        {data && data.dailySeries.length > 0 ? (
          <div className="mt-5 space-y-3">
            <div className="flex h-40 items-end gap-2 overflow-x-auto pb-2">
              {data.dailySeries.map((day) => {
                const heightPct = Math.max(8, Math.round((day.requests / maxDailyRequests) * 100));
                const hitPct = day.requests
                  ? Math.round((day.cacheHits / day.requests) * 100)
                  : 0;
                return (
                  <div
                    key={day.date}
                    className="flex min-w-[44px] flex-1 flex-col items-center gap-1.5"
                    title={`${day.date}: ${day.requests} reqs (${day.cacheHits} cache hits, ${day.failed} failed)`}
                  >
                    <span className="font-mono text-[10px] tabular-nums text-[#6B7280]">
                      {day.requests}
                    </span>
                    <div className="flex h-28 w-full max-w-[36px] items-end rounded-md border border-[#EAEAEA] bg-[#F7F7F7] overflow-hidden">
                      <div
                        style={{height: `${heightPct}%`}}
                        className="relative w-full bg-[#111111] transition-all"
                      >
                        {hitPct > 0 && (
                          <div
                            style={{height: `${hitPct}%`}}
                            className="absolute bottom-0 left-0 right-0 bg-[#6B7280]"
                          />
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-[10px] tabular-nums text-[#6B7280]">
                      {day.date.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-4 font-mono text-[11px] text-[#6B7280]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 bg-[#111111]" /> Total Requests
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 bg-[#6B7280]" /> GHOST Cache Hits
              </span>
            </div>
          </div>
        ) : (
          <div className="py-10 text-center font-mono text-xs text-[#6B7280]">
            No daily retrieval buckets recorded for the selected window yet.
          </div>
        )}
      </div>

      {/* Layer Distribution & Top Domains */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
          <h3 className="font-display text-sm font-semibold text-[#111111]">
            Retrieval Layer Distribution
          </h3>
          {data && data.layerDistribution.length > 0 ? (
            <div className="mt-4 space-y-3 font-mono text-xs">
              {data.layerDistribution.map((l) => (
                <div key={l.layer} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#111111]">{l.layer}</span>
                    <span className="tabular-nums text-[#6B7280]">
                      {l.count} ({l.pct}%) · avg {l.avgLatencyMs} ms
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#F7F7F7]">
                    <div
                      style={{width: `${Math.max(4, l.pct)}%`}}
                      className="h-full bg-[#111111]"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-4 font-mono text-xs text-[#6B7280]">No layer execution data yet.</p>
          )}
        </div>

        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
          <h3 className="font-display text-sm font-semibold text-[#111111]">
            Top Target Domains
          </h3>
          {data && data.domainBreakdown.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-[#EAEAEA] text-[#6B7280] uppercase">
                  <tr>
                    <th className="pb-2 pr-3 font-medium">Hostname</th>
                    <th className="pb-2 pr-3 font-medium">Reqs</th>
                    <th className="pb-2 pr-3 font-medium">Cache Hits</th>
                    <th className="pb-2 pr-3 font-medium">Failed</th>
                    <th className="pb-2 font-medium text-right">Avg Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
                  {data.domainBreakdown.map((d) => (
                    <tr key={d.hostname}>
                      <td className="py-2.5 pr-3 font-medium">{d.hostname}</td>
                      <td className="py-2.5 pr-3 tabular-nums">{d.requests}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#6B7280]">{d.cacheHits}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#6B7280]">{d.failures}</td>
                      <td className="py-2.5 text-right tabular-nums">{d.avgLatencyMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 font-mono text-xs text-[#6B7280]">No domain traffic recorded yet.</p>
          )}
        </div>
      </div>

      {/* Live Infrastructure Benchmark Suite */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#111111]">
              Corpus Benchmark Suite
            </h3>
            <p className="mt-0.5 text-xs text-[#6B7280]">
              Execute live end-to-end validation runs against the curated benchmark corpus.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowBenchmark(!showBenchmark)}
            className="rounded-full border border-[#EAEAEA] px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:border-[#111111] cursor-pointer"
          >
            {showBenchmark ? 'Hide Benchmark Runner' : 'Open Benchmark Runner'}
          </button>
        </div>
        {showBenchmark && (
          <div className="mt-6">
            <BenchmarkDashboard getHeaders={getHeaders} initSession={initSession} />
          </div>
        )}
      </div>
    </div>
  );
}
