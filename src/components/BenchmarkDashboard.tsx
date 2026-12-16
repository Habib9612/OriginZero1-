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
import { TierBadge, getTierColorClasses } from '@/src/components/shared/tier-badge';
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
      <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h4 className="font-display text-base font-semibold text-foreground">
              Real-World Performance Validation Engine
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">
              Execute live benchmark targets across OriginZero to measure retrieval success rate, latency percentiles (p50–p99), extraction quality, and cache efficiency.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeCompetitors}
                onChange={(e) => setIncludeCompetitors(e.target.checked)}
                className="rounded border-border accent-brand-accent"
              />
              <span>Include Configured Adapter Comparison (Unconfigured external providers omitted)</span>
            </label>
            <button
              type="button"
              onClick={handleRunBenchmark}
              disabled={running}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              <Play className="size-3.5" />
              <span>{running ? 'Executing Benchmark Suite...' : 'Run Benchmark Suite'}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
            <AlertCircle className="size-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {activeRun && (
        <div className="space-y-6">
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">
                  Retrieval Success
                </span>
                <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="size-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-foreground">
                  {Math.round(
                    (activeRun.successRate ?? activeRun.accessibleSuccessRate ?? 0) * 100
                  )}
                  %
                </span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  ({activeRun.successfulRetrievals ?? 0}/
                  {activeRun.expectedAccessibleCount ?? activeRun.totalUrls ?? 0} accessible)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">p95 Latency</span>
                <span className="flex size-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                  <Clock className="size-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-foreground">
                  {activeRun.p95LatencyMs ?? 0} ms
                </span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  p50: {activeRun.p50LatencyMs ?? 0} ms
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">
                  Extraction Quality
                </span>
                <span className="flex size-7 items-center justify-center rounded-lg bg-indigo-50 text-brand-accent">
                  <Zap className="size-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-foreground">
                  {activeRun.qualityMetrics?.avgQualityScore ?? 0} / 100
                </span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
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

            <div className="rounded-xl border border-border bg-card p-5 shadow-subtle">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">
                  Cost / 1k Success
                </span>
                <span className="flex size-7 items-center justify-center rounded-lg bg-secondary text-foreground">
                  <DollarSign className="size-4" />
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-semibold tabular-nums text-foreground">
                  ${activeRun.costMetrics?.costPer1kSuccessUsd ?? 0}
                </span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  Cache hit: {Math.round((activeRun.coldVsWarm?.cacheHitRate ?? 0) * 100)}%
                </span>
              </div>
            </div>
          </div>

          {/* Latency Percentile Recharts Visualization + SIR Routing */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <h4 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
                  <Clock className="size-4 text-brand-accent" />
                  Latency Percentile Profile (ms)
                </h4>
                <button
                  type="button"
                  onClick={exportReport}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:border-brand-accent/40 hover:bg-secondary transition-colors cursor-pointer"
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
                    <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="percentile"
                      tick={{ fill: '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tickLine={false}
                    />
                    <YAxis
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
                    <Bar dataKey="ms" name="Latency (ms)" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <h4 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
                  <Compass className="size-4 text-brand-accent" />
                  SIR Intelligence &amp; Layer Distribution
                </h4>
                <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-xs font-medium text-indigo-700">
                  {Math.round((activeRun.expectedOutcomeAccuracy ?? 0) * 100)}% Outcome Accuracy
                </span>
              </div>
              <div className="mt-4 space-y-4 font-mono text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-border bg-secondary/70 p-3">
                    <span className="text-muted-foreground">Browsers Avoided</span>
                    <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                      {activeRun.costMetrics?.browsersAvoidedCount ??
                        activeRun.sirComparison?.browsersAvoidedCount ??
                        0}{' '}
                      req
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-secondary/70 p-3">
                    <span className="text-muted-foreground">Cold vs Warm</span>
                    <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                      {activeRun.coldVsWarm?.warmAvgLatencyMs
                        ? `${activeRun.coldVsWarm.warmAvgLatencyMs} ms warm`
                        : `${activeRun.coldVsWarm?.coldAvgLatencyMs ?? activeRun.avgLatencyMs ?? 0} ms cold`}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] uppercase text-muted-foreground">
                    <Layers className="size-3.5" />
                    <span>Executed Layers</span>
                  </div>
                  {Object.entries(activeRun.layerDistribution || {}).map(
                    ([layer, count]: [string, any]) => {
                      const pct =
                        activeRun.totalUrls > 0
                          ? Math.round((count / activeRun.totalUrls) * 100)
                          : 0;
                      const tierColor = getTierColorClasses(layer);
                      return (
                        <div key={layer}>
                          <div className="flex justify-between text-muted-foreground mb-1">
                            <span className="capitalize font-medium text-foreground">
                              {layer.replace(/_/g, ' ')}
                            </span>
                            <span className="tabular-nums">
                              {count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-secondary overflow-hidden">
                            <div
                              className={cn('h-full rounded-full transition-all', tierColor.bar)}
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
            <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
              <h4 className="font-display text-sm font-semibold text-foreground mb-4">
                Measured Provider Matrix
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-border bg-secondary/70 text-muted-foreground uppercase">
                    <tr>
                      <th className="p-3 font-medium">Provider</th>
                      <th className="p-3 font-medium">Success Rate</th>
                      <th className="p-3 font-medium">Avg Latency</th>
                      <th className="p-3 font-medium">Quality</th>
                      <th className="p-3 font-medium">Cost / 1k Requests</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-foreground">
                    {activeRun.competitorComparison.map((comp: any) => (
                      <tr
                        key={comp.name}
                        className={comp.name === 'OriginZero' ? 'bg-indigo-50/50 font-semibold' : ''}
                      >
                        <td className="p-3 flex items-center gap-2">
                          <span>{comp.name}</span>
                          {comp.name === 'OriginZero' && (
                            <span className="rounded-md bg-brand-accent px-2 py-0.5 text-[10px] text-white">
                              Measured Run
                            </span>
                          )}
                        </td>
                        <td className="p-3 tabular-nums">{Math.round(comp.successRate * 100)}%</td>
                        <td className="p-3 tabular-nums text-muted-foreground">{comp.avgLatencyMs} ms</td>
                        <td className="p-3 tabular-nums text-foreground">{comp.avgQuality} / 100</td>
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
            <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
              <h4 className="font-display text-sm font-semibold text-foreground mb-4">
                Dataset Test Item Execution Breakdown
              </h4>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-border bg-secondary/90 text-muted-foreground uppercase sticky top-0">
                    <tr>
                      <th className="p-3 font-medium">Category</th>
                      <th className="p-3 font-medium">URL</th>
                      <th className="p-3 font-medium">Status</th>
                      <th className="p-3 font-medium">Layer</th>
                      <th className="p-3 font-medium">Latency</th>
                      <th className="p-3 font-medium">Quality</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-foreground">
                    {runDetails.results.map((item: any, idx: number) => (
                      <tr key={idx} className="hover:bg-secondary/40 transition-colors">
                        <td className="p-3 font-semibold text-muted-foreground">{item.category}</td>
                        <td className="p-3 max-w-[280px] truncate">{item.url}</td>
                        <td className="p-3">
                          {item.success ? (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                              <CheckCircle2 className="size-3.5" /> Success
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700">
                              <AlertCircle className="size-3.5" /> Failed
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <TierBadge label={item.layer} />
                        </td>
                        <td className="p-3 tabular-nums">{item.latencyMs} ms</td>
                        <td className="p-3 tabular-nums text-foreground">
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
        <div className="rounded-xl border border-border bg-card p-6 shadow-subtle">
          <h4 className="font-display text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
            <History className="size-4 text-brand-accent" />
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
                  'flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 transition-all cursor-pointer',
                  activeRun?.runId === r.runId
                    ? 'border-brand-accent bg-indigo-50/40 ring-1 ring-brand-accent/15'
                    : 'border-border bg-card hover:bg-secondary/60'
                )}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-foreground">{r.runId}</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(r.startedAt).toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-6 font-mono text-xs">
                  <span>
                    Success:{' '}
                    <strong className="text-foreground tabular-nums">
                      {Math.round((r.successRate ?? r.accessibleSuccessRate ?? 0) * 100)}%
                    </strong>
                  </span>
                  <span>
                    p95: <strong className="text-foreground tabular-nums">{r.p95LatencyMs} ms</strong>
                  </span>
                  <span>
                    Quality:{' '}
                    <strong className="text-foreground tabular-nums">
                      {r.qualityMetrics?.avgQualityScore || 0}/100
                    </strong>
                  </span>
                  <span>
                    Cost/1k:{' '}
                    <strong className="text-foreground tabular-nums">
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
