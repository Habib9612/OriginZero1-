import { useState, useEffect } from 'react';
import {
  Play,
  History,
  CheckCircle2,
  AlertCircle,
  Download,
  Layers,
  Compass,
  DollarSign,
  Clock,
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
import { cn } from '@/src/lib/utils';

interface BenchmarkDashboardProps {
  getHeaders: (tokenOverride?: string | null) => Record<string, string>;
  initSession: () => Promise<string | null>;
}

export function BenchmarkDashboard({ getHeaders, initSession }: BenchmarkDashboardProps) {
  const [running, setRunning] = useState(false);
  const [includeCompetitors, setIncludeCompetitors] = useState(false);
  const [runs, setRuns] = useState<any[]>([]);
  const [activeRun, setActiveRun] = useState<any | null>(null);
  const [runDetails, setRunDetails] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRunDetail = async (runId: string) => {
    try {
      const token = await initSession();
      if (!token) return;
      const res = await fetch(`/api/benchmarks/run/${encodeURIComponent(runId)}`, {
        headers: getHeaders(token),
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        setRunDetails(data);
      }
    } catch {}
  };

  const loadHistory = async () => {
    try {
      const token = await initSession();
      if (!token) return;
      const res = await fetch('/api/benchmarks/history', {
        headers: getHeaders(token),
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        const list = data.runs || [];
        setRuns(list);
        if (!activeRun && list.length > 0) {
          setActiveRun(list[0]);
          void loadRunDetail(list[0].runId);
        }
      }
    } catch {}
  };

  useEffect(() => {
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setErrorMsg(null);
    try {
      const token = await initSession();
      if (!token) {
        setErrorMsg('Authentication required to run benchmarks.');
        setRunning(false);
        return;
      }
      const res = await fetch('/api/benchmarks/run', {
        method: 'POST',
        headers: getHeaders(token),
        credentials: 'include',
        body: JSON.stringify({ includeCompetitors }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        setErrorMsg(d?.error || 'Benchmark run failed.');
        setRunning(false);
        return;
      }
      const newRun = await res.json();
      setActiveRun(newRun);
      await loadHistory();
      await loadRunDetail(newRun.runId);
    } catch {
      setErrorMsg('Network error executing benchmark suite.');
    } finally {
      setRunning(false);
    }
  };

  const exportReport = () => {
    if (!activeRun) return;
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(activeRun, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `originzero-benchmark-${activeRun.runId}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const latencyChartData = activeRun
    ? [
        { percentile: 'p50', ms: activeRun.p50LatencyMs ?? 0 },
        { percentile: 'avg', ms: activeRun.avgLatencyMs ?? 0 },
        { percentile: 'p90', ms: activeRun.p90LatencyMs ?? 0 },
        { percentile: 'p95', ms: activeRun.p95LatencyMs ?? 0 },
        { percentile: 'p99', ms: activeRun.p99LatencyMs ?? 0 },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Run Benchmark Header */}
      <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h4 className="font-display text-base font-semibold text-[#111111]">
              Real-World Performance Validation Engine
            </h4>
            <p className="mt-1 text-xs text-[#6B7280]">
              Execute live benchmark targets across OriginZero to measure retrieval success rate, latency percentiles (p50–p99), extraction quality, and cache efficiency.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#6B7280] cursor-pointer">
              <input
                type="checkbox"
                checked={includeCompetitors}
                onChange={(e) => setIncludeCompetitors(e.target.checked)}
                className="rounded border-[#EAEAEA] accent-[#111111]"
              />
              <span>Include Configured Adapter Comparison (Unconfigured external providers omitted)</span>
            </label>
            <button
              type="button"
              onClick={handleRunBenchmark}
              disabled={running}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-xs font-medium text-[#FFFFFF] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Play className="size-3.5" />
              <span>{running ? 'Executing Benchmark Suite...' : 'Run Benchmark Suite'}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#111111]/25 bg-[#F7F7F7] p-3 text-xs text-[#111111]">
            <AlertCircle className="size-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {activeRun && (
        <div className="space-y-6">
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
              <div className="flex items-center justify-between text-[#6B7280]">
                <span className="text-xs font-medium uppercase tracking-wider">
                  Retrieval Success
                </span>
                <CheckCircle2 className="size-4 text-[#111111]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-[#111111]">
                  {Math.round(
                    (activeRun.successRate ?? activeRun.accessibleSuccessRate ?? 0) * 100
                  )}
                  %
                </span>
                <span className="font-mono text-xs text-[#6B7280] tabular-nums">
                  ({activeRun.successfulRetrievals ?? 0}/
                  {activeRun.expectedAccessibleCount ?? activeRun.totalUrls ?? 0} accessible)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
              <div className="flex items-center justify-between text-[#6B7280]">
                <span className="text-xs font-medium uppercase tracking-wider">p95 Latency</span>
                <Clock className="size-4 text-[#111111]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-[#111111]">
                  {activeRun.p95LatencyMs ?? 0} ms
                </span>
                <span className="font-mono text-xs text-[#6B7280] tabular-nums">
                  p50: {activeRun.p50LatencyMs ?? 0} ms
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
              <div className="flex items-center justify-between text-[#6B7280]">
                <span className="text-xs font-medium uppercase tracking-wider">
                  Extraction Quality
                </span>
                <Zap className="size-4 text-[#111111]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-[#111111]">
                  {activeRun.qualityMetrics?.avgQualityScore ?? 0} / 100
                </span>
                <span className="font-mono text-xs text-[#6B7280] tabular-nums">
                  Title:{' '}
                  {Math.round(
                    (activeRun.qualityMetrics?.titleExactMatchRate ??
                      activeRun.qualityMetrics?.titleAccuracyRate ??
                      0) * 100
                  )}
                  %
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-5">
              <div className="flex items-center justify-between text-[#6B7280]">
                <span className="text-xs font-medium uppercase tracking-wider">
                  Cost / 1k Success
                </span>
                <DollarSign className="size-4 text-[#111111]" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-[#111111]">
                  ${activeRun.costMetrics?.costPer1kSuccessUsd ?? 0}
                </span>
                <span className="font-mono text-xs text-[#6B7280] tabular-nums">
                  Cache hit: {Math.round((activeRun.coldVsWarm?.cacheHitRate ?? 0) * 100)}%
                </span>
              </div>
            </div>
          </div>

          {/* Latency Percentile Recharts Visualization + SIR Routing */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
              <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-3">
                <h4 className="font-display text-sm font-semibold text-[#111111] flex items-center gap-2">
                  <Clock className="size-4 text-[#111111]" />
                  Latency Percentile Profile (ms)
                </h4>
                <button
                  type="button"
                  onClick={exportReport}
                  className="inline-flex items-center gap-1 rounded-md border border-[#EAEAEA] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#111111] hover:border-[#111111] transition-colors cursor-pointer"
                >
                  <Download className="size-3" />
                  Export JSON
                </button>
              </div>
              <div className="mt-4 h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={latencyChartData}
                    margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#EAEAEA" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="percentile"
                      tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                      axisLine={{ stroke: '#EAEAEA' }}
                      tickLine={false}
                    />
                    <YAxis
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
                    <Bar dataKey="ms" name="Latency (ms)" fill="#111111" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
              <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-3">
                <h4 className="font-display text-sm font-semibold text-[#111111] flex items-center gap-2">
                  <Compass className="size-4 text-[#111111]" />
                  SIR Intelligence &amp; Layer Distribution
                </h4>
                <span className="rounded-md border border-[#EAEAEA] bg-[#F7F7F7] px-2.5 py-0.5 font-mono text-xs text-[#111111]">
                  {Math.round((activeRun.expectedOutcomeAccuracy ?? 0) * 100)}% Outcome Accuracy
                </span>
              </div>
              <div className="mt-4 space-y-4 font-mono text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                    <span className="text-[#6B7280]">Browsers Avoided</span>
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#111111]">
                      {activeRun.costMetrics?.browsersAvoidedCount ??
                        activeRun.sirComparison?.browsersAvoidedCount ??
                        0}{' '}
                      req
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                    <span className="text-[#6B7280]">Cold vs Warm</span>
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#111111]">
                      {activeRun.coldVsWarm?.warmAvgLatencyMs
                        ? `${activeRun.coldVsWarm.warmAvgLatencyMs} ms warm`
                        : `${activeRun.coldVsWarm?.coldAvgLatencyMs ?? activeRun.avgLatencyMs ?? 0} ms cold`}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] uppercase text-[#6B7280]">
                    <Layers className="size-3.5" />
                    <span>Executed Layers</span>
                  </div>
                  {Object.entries(activeRun.layerDistribution || {}).map(
                    ([layer, count]: [string, any]) => {
                      const pct =
                        activeRun.totalUrls > 0
                          ? Math.round((count / activeRun.totalUrls) * 100)
                          : 0;
                      return (
                        <div key={layer}>
                          <div className="flex justify-between text-[#6B7280] mb-1">
                            <span className="capitalize text-[#111111]">
                              {layer.replace(/_/g, ' ')}
                            </span>
                            <span className="tabular-nums">
                              {count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-[#F7F7F7] overflow-hidden">
                            <div
                              className="h-full bg-[#111111] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Configured Provider Matrix (Only real adapters returned by backend) */}
          {activeRun.competitorComparison && activeRun.competitorComparison.length > 0 && (
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
              <h4 className="font-display text-sm font-semibold text-[#111111] mb-4">
                Measured Provider Matrix
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#EAEAEA] bg-[#F7F7F7] text-[#6B7280] uppercase">
                    <tr>
                      <th className="p-3 font-medium">Provider</th>
                      <th className="p-3 font-medium">Success Rate</th>
                      <th className="p-3 font-medium">Avg Latency</th>
                      <th className="p-3 font-medium">Quality</th>
                      <th className="p-3 font-medium">Cost / 1k Requests</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
                    {activeRun.competitorComparison.map((comp: any) => (
                      <tr
                        key={comp.name}
                        className={comp.name === 'OriginZero' ? 'bg-[#F7F7F7] font-semibold' : ''}
                      >
                        <td className="p-3 flex items-center gap-2">
                          <span>{comp.name}</span>
                          {comp.name === 'OriginZero' && (
                            <span className="rounded-md bg-[#111111] px-2 py-0.5 text-[10px] text-[#FFFFFF]">
                              Measured Run
                            </span>
                          )}
                        </td>
                        <td className="p-3 tabular-nums">{Math.round(comp.successRate * 100)}%</td>
                        <td className="p-3 tabular-nums text-[#6B7280]">{comp.avgLatencyMs} ms</td>
                        <td className="p-3 tabular-nums text-[#111111]">{comp.avgQuality} / 100</td>
                        <td className="p-3 tabular-nums font-semibold">${comp.costPer1kUsd}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Detailed Item Results Table */}
          {runDetails && runDetails.results && (
            <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
              <h4 className="font-display text-sm font-semibold text-[#111111] mb-4">
                Dataset Test Item Execution Breakdown
              </h4>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[#EAEAEA] bg-[#F7F7F7] text-[#6B7280] uppercase sticky top-0">
                    <tr>
                      <th className="p-3 font-medium">Category</th>
                      <th className="p-3 font-medium">URL</th>
                      <th className="p-3 font-medium">Status</th>
                      <th className="p-3 font-medium">Layer</th>
                      <th className="p-3 font-medium">Latency</th>
                      <th className="p-3 font-medium">Quality</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAEAEA] text-[#111111]">
                    {runDetails.results.map((item: any, idx: number) => (
                      <tr key={idx}>
                        <td className="p-3 font-semibold text-[#6B7280]">{item.category}</td>
                        <td className="p-3 max-w-[280px] truncate">{item.url}</td>
                        <td className="p-3">
                          {item.success ? (
                            <span className="inline-flex items-center gap-1 text-[#111111]">
                              <CheckCircle2 className="size-3.5" /> Success
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#6B7280]">
                              <AlertCircle className="size-3.5" /> Failed
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-medium">{item.layer}</td>
                        <td className="p-3 tabular-nums">{item.latencyMs} ms</td>
                        <td className="p-3 tabular-nums text-[#111111]">
                          {item.qualityScore} / 100
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Historical Runs List */}
      {runs.length > 0 && (
        <div className="rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] p-6">
          <h4 className="font-display text-sm font-semibold text-[#111111] mb-4 flex items-center gap-2">
            <History className="size-4 text-[#111111]" />
            Historical Benchmark Runs
          </h4>
          <div className="space-y-2">
            {runs.map((r) => (
              <div
                key={r.runId}
                onClick={() => {
                  setActiveRun(r);
                  void loadRunDetail(r.runId);
                }}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 transition-colors cursor-pointer',
                  activeRun?.runId === r.runId
                    ? 'border-[#111111] bg-[#F7F7F7]'
                    : 'border-[#EAEAEA] bg-[#FFFFFF] hover:bg-[#F7F7F7]'
                )}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-[#111111]">{r.runId}</span>
                  <span className="text-xs text-[#6B7280]">
                    {new Date(r.startedAt).toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-6 font-mono text-xs">
                  <span>
                    Success:{' '}
                    <strong className="text-[#111111] tabular-nums">
                      {Math.round((r.successRate ?? r.accessibleSuccessRate ?? 0) * 100)}%
                    </strong>
                  </span>
                  <span>
                    p95: <strong className="text-[#111111] tabular-nums">{r.p95LatencyMs} ms</strong>
                  </span>
                  <span>
                    Quality:{' '}
                    <strong className="text-[#111111] tabular-nums">
                      {r.qualityMetrics?.avgQualityScore || 0}/100
                    </strong>
                  </span>
                  <span>
                    Cost/1k:{' '}
                    <strong className="text-[#111111] tabular-nums">
                      ${r.costMetrics?.costPer1kSuccessUsd ?? 0}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
