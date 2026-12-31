import { useState, useEffect } from 'react';
import {
  Play,
  History,
  CheckCircle2,
  AlertCircle,
  Download,
  Layers,
  Compass,
  Clock,
  Activity,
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
import {
  BentoGrid,
  BentoTile,
  EmptyState,
  SectionBand,
  SignatureCard,
  StatStrip,
} from '@/src/components/shared/page';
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
      <SectionBand
        surface="stone"
        compact
        eyebrow="Suite Runner"
        title="Real-World Performance Validation Engine"
        description="Execute live benchmark targets across OriginZero to measure retrieval success rate, latency percentiles (p50–p99), extraction quality, and cache efficiency."
        actions={
          <button
            type="button"
            onClick={handleRunBenchmark}
            disabled={running}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-none border border-oz-ink bg-oz-ink px-5 py-2 text-xs font-semibold uppercase tracking-[0.08em] text-white transition-colors hover:bg-oz-indigo hover:border-oz-indigo disabled:opacity-50 cursor-pointer"
          >
            <Play className="size-3.5" />
            <span>{running ? 'Executing Benchmark Suite...' : 'Run Benchmark Suite'}</span>
          </button>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="inline-flex items-center gap-2.5 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={includeCompetitors}
              onChange={(e) => setIncludeCompetitors(e.target.checked)}
              className="size-4 rounded-none border border-oz-ink accent-oz-indigo"
            />
            <span>Include Configured Adapter Comparison (Unconfigured external providers omitted)</span>
          </label>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-none border border-oz-ink border-l-4 border-l-red-600 bg-red-50 p-3 text-xs text-red-900">
            <AlertCircle className="size-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}
      </SectionBand>

      {!activeRun && runs.length === 0 && (
        <EmptyState
          icon={Activity}
          title="No benchmark runs recorded yet"
          description="Execute the benchmark suite above to capture latency percentiles, extraction quality, and cost per 1k requests."
        />
      )}

      {activeRun && (
        <div className="space-y-6">
          {/* Asymmetric Hero Metric + StatStrip */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <SignatureCard
                accent="lime"
                eyebrow="Active Run KPI"
                label="Retrieval Success"
                value={`${Math.round(
                  (activeRun.successRate ?? activeRun.accessibleSuccessRate ?? 0) * 100
                )}%`}
                detail={`(${activeRun.successfulRetrievals ?? 0}/${
                  activeRun.expectedAccessibleCount ?? activeRun.totalUrls ?? 0
                } accessible)`}
                icon={CheckCircle2}
                className="h-full"
              />
            </div>

            <div className="lg:col-span-8 flex flex-col justify-stretch">
              <StatStrip
                compact
                variant="light"
                className="h-full border border-oz-ink"
                stats={[
                  {
                    label: 'p95 Latency',
                    value: `${activeRun.p95LatencyMs ?? 0} ms`,
                    detail: `p50: ${activeRun.p50LatencyMs ?? 0} ms`,
                  },
                  {
                    label: 'Extraction Quality',
                    value: `${activeRun.qualityMetrics?.avgQualityScore ?? 0} / 100`,
                    detail: `Title: ${Math.round(
                      (activeRun.qualityMetrics?.titleExactMatchRate ??
                        activeRun.qualityMetrics?.titleAccuracyRate ??
                        0) * 100
                    )}%`,
                  },
                  {
                    label: 'Cost / 1k Success',
                    value: `$${activeRun.costMetrics?.costPer1kSuccessUsd ?? 0}`,
                    detail: `Cache hit: ${Math.round((activeRun.coldVsWarm?.cacheHitRate ?? 0) * 100)}%`,
                  },
                ]}
              />
            </div>
          </div>

          {/* Latency Percentile Recharts Visualization + SIR Routing */}
          <BentoGrid columns={2}>
            <BentoTile surface="white" className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <h4 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
                  <Clock className="size-4 text-oz-indigo" />
                  Latency Percentile Profile (ms)
                </h4>
                <button
                  type="button"
                  onClick={exportReport}
                  className="inline-flex items-center gap-1.5 rounded-none border border-oz-ink bg-white px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-oz-ink hover:bg-oz-lime transition-colors cursor-pointer"
                >
                  <Download className="size-3" />
                  Export JSON
                </button>
              </div>
              <div className="mt-4 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={latencyChartData}
                    margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="percentile"
                      tick={{ fill: 'var(--color-muted-foreground)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                      axisLine={{ stroke: 'var(--color-border)' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: 'var(--color-muted-foreground)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--color-card)',
                        borderColor: 'var(--color-oz-ink)',
                        borderRadius: '0px',
                        boxShadow: 'none',
                        fontSize: '12px',
                        fontFamily: 'JetBrains Mono',
                        color: 'var(--color-oz-ink)',
                      }}
                    />
                    <Bar dataKey="ms" name="Latency (ms)" fill="var(--color-oz-indigo)" radius={[0, 0, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </BentoTile>

            <BentoTile surface="stone" className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <h4 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
                  <Compass className="size-4 text-oz-indigo" />
                  SIR Intelligence &amp; Layer Distribution
                </h4>
                <span className="rounded-none border border-oz-ink bg-oz-mist px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-oz-ink">
                  {Math.round((activeRun.expectedOutcomeAccuracy ?? 0) * 100)}% Outcome Accuracy
                </span>
              </div>
              <div className="mt-4 space-y-4 font-mono text-xs">
                <div className="grid grid-cols-2 divide-x divide-oz-ink border border-oz-ink bg-white">
                  <div className="p-3.5">
                    <span className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Browsers Avoided</span>
                    <div className="mt-1 font-display text-lg font-semibold tabular-nums text-foreground">
                      {activeRun.costMetrics?.browsersAvoidedCount ??
                        activeRun.sirComparison?.browsersAvoidedCount ??
                        0}{' '}
                      req
                    </div>
                  </div>
                  <div className="p-3.5">
                    <span className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Cold vs Warm</span>
                    <div className="mt-1 font-display text-lg font-semibold tabular-nums text-foreground">
                      {activeRun.coldVsWarm?.warmAvgLatencyMs
                        ? `${activeRun.coldVsWarm.warmAvgLatencyMs} ms warm`
                        : `${activeRun.coldVsWarm?.coldAvgLatencyMs ?? activeRun.avgLatencyMs ?? 0} ms cold`}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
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
                          <div className="h-2.5 w-full rounded-none border border-oz-ink/20 bg-white overflow-hidden">
                            <div
                              className={cn('h-full rounded-none transition-all', tierColor.bar)}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>
              </div>
            </BentoTile>
          </BentoGrid>

          {/* Configured Provider Matrix (Only real adapters returned by backend) */}
          {activeRun.competitorComparison && activeRun.competitorComparison.length > 0 && (
            <SectionBand surface="white" compact eyebrow="Comparison" title="Measured Provider Matrix">
              <div className="overflow-x-auto border border-oz-ink">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-oz-ink bg-oz-stone text-muted-foreground uppercase">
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
                        className={comp.name === 'OriginZero' ? 'bg-oz-mist/60 font-semibold' : ''}
                      >
                        <td className="p-3 flex items-center gap-2">
                          <span>{comp.name}</span>
                          {comp.name === 'OriginZero' && (
                            <span className="rounded-none bg-oz-indigo px-2 py-0.5 text-[10px] uppercase tracking-[0.06em] text-white">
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
            </SectionBand>
          )}

          {/* Detailed Item Results Table */}
          {runDetails && runDetails.results && (
            <SectionBand
              surface="white"
              compact
              eyebrow="Execution Log"
              title="Dataset Test Item Execution Breakdown"
            >
              <div className="overflow-x-auto max-h-96 border border-oz-ink">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-oz-ink bg-oz-stone text-muted-foreground uppercase sticky top-0">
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
                      <tr key={idx} className="hover:bg-oz-stone/60 transition-colors">
                        <td className="p-3 font-semibold text-muted-foreground">{item.category}</td>
                        <td className="p-3 max-w-[280px] truncate">{item.url}</td>
                        <td className="p-3">
                          {item.success ? (
                            <span className="inline-flex items-center gap-1 rounded-none border border-emerald-700/30 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                              <CheckCircle2 className="size-3.5" /> Success
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-none border border-red-700/30 bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-800">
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
            </SectionBand>
          )}
        </div>
      )}

      {/* Historical Runs List */}
      {runs.length > 0 && (
        <SectionBand
          surface="stone"
          compact
          eyebrow="Archive"
          title="Historical Benchmark Runs"
        >
          <div className="divide-y divide-border overflow-hidden rounded-none border border-oz-ink bg-white">
            {runs.map((r) => (
              <div
                key={r.runId}
                onClick={() => {
                  setActiveRun(r);
                  void loadRunDetail(r.runId);
                }}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-4 p-4 transition-colors cursor-pointer',
                  activeRun?.runId === r.runId
                    ? 'bg-oz-mist/60 border-l-4 border-l-oz-indigo'
                    : 'bg-white hover:bg-oz-stone/60'
                )}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-foreground flex items-center gap-1.5">
                    <History className="size-3.5 text-oz-indigo" />
                    {r.runId}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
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
        </SectionBand>
      )}
    </div>
  );
}
