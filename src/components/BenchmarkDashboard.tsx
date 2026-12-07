import { useState, useEffect } from 'react';
import {
  BarChart3,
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

  const loadHistory = async () => {
    try {
      const token = await initSession();
      if (!token) return;
      const res = await fetch('/api/benchmarks/history', {
        headers: getHeaders(token),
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

  const loadRunDetail = async (runId: string) => {
    try {
      const token = await initSession();
      if (!token) return;
      const res = await fetch(`/api/benchmarks/run/${encodeURIComponent(runId)}`, {
        headers: getHeaders(token),
      });
      if (res.ok) {
        const data = await res.json();
        setRunDetails(data);
      }
    } catch {}
  };

  useEffect(() => {
    void loadHistory();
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
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(activeRun, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `originzero-benchmark-${activeRun.runId}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <div className="space-y-6">
      {/* Run Benchmark Header */}
      <div className="rounded-xl border border-border bg-background/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h4 className="font-display text-base font-semibold text-foreground">
              Real-World Performance Validation Engine
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">
              Evaluate retrieval success, latency percentiles, extraction quality, cache efficiency, and SIR routing against baseline.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeCompetitors}
                onChange={(e) => setIncludeCompetitors(e.target.checked)}
                className="rounded border-input accent-primary"
              />
              Run Configured Adapter Sample
            </label>
            <button
              type="button"
              onClick={handleRunBenchmark}
              disabled={running}
              className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Play className="size-3.5" />
              <span>{running ? 'Executing Benchmark Suite...' : 'Run Benchmark Suite'}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {activeRun && (
        <div className="space-y-6">
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">Accessible Success</span>
                <CheckCircle2 className="size-4 text-emerald-500" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-bold text-foreground">
                  {Math.round(((activeRun.accessibleSuccessRate ?? activeRun.successRate ?? 0) as number) * 100)}%
                </span>
                <span className="text-xs text-muted-foreground">
                  ({activeRun.successfulRetrievals ?? 0}/{activeRun.expectedAccessibleCount ?? activeRun.totalUrls} accessible)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">p95 Latency</span>
                <Clock className="size-4 text-primary" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-bold text-foreground">
                  {activeRun.p95LatencyMs ?? 0} ms
                </span>
                <span className="text-xs text-muted-foreground">p50: {activeRun.p50LatencyMs ?? 0} ms</span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">Extraction Quality</span>
                <Zap className="size-4 text-primary" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-bold text-primary">
                  {activeRun.qualityMetrics?.avgQualityScore ?? 0} / 100
                </span>
                <span className="text-xs text-muted-foreground">
                  Title match: {Math.round(((activeRun.qualityMetrics?.titleExactMatchRate ?? activeRun.qualityMetrics?.titleAccuracyRate ?? 0) as number) * 100)}%
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="text-xs font-medium uppercase tracking-wider">Cost / 1k Success</span>
                <DollarSign className="size-4 text-emerald-500" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-display text-2xl font-bold text-foreground">
                  {activeRun.costMetrics?.costPer1kSuccessUsd != null ? `$${activeRun.costMetrics.costPer1kSuccessUsd}` : 'N/A'}
                </span>
                <span className="text-xs text-muted-foreground">
                  Cache hit: {Math.round(((activeRun.coldVsWarm?.cacheHitRate ?? 0) as number) * 100)}%
                </span>
              </div>
            </div>
          </div>

          {activeRun.splits && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-card p-4 font-mono text-xs">
                <div className="font-semibold text-foreground">Public-Live Split ({activeRun.splits.publicLive.totalUrls} URLs)</div>
                <div className="mt-2 flex flex-wrap gap-4 text-muted-foreground">
                  <span>Accessible: <strong className="text-foreground">{Math.round(activeRun.splits.publicLive.accessibleSuccessRate * 100)}%</strong> ({activeRun.splits.publicLive.successfulRetrievals}/{activeRun.splits.publicLive.expectedAccessibleCount})</span>
                  <span>Outcome: <strong className="text-foreground">{Math.round(activeRun.splits.publicLive.expectedOutcomeAccuracy * 100)}%</strong></span>
                  <span>p95: <strong className="text-foreground">{activeRun.splits.publicLive.p95LatencyMs} ms</strong></span>
                </div>
              </div>
              <div className="rounded-xl border border-border bg-card p-4 font-mono text-xs">
                <div className="font-semibold text-foreground">Controlled Fixture Split ({activeRun.splits.controlledFixture.totalUrls} URLs)</div>
                <div className="mt-2 flex flex-wrap gap-4 text-muted-foreground">
                  <span>Accessible: <strong className="text-foreground">{Math.round(activeRun.splits.controlledFixture.accessibleSuccessRate * 100)}%</strong> ({activeRun.splits.controlledFixture.successfulRetrievals}/{activeRun.splits.controlledFixture.expectedAccessibleCount})</span>
                  <span>Outcome: <strong className="text-foreground">{Math.round(activeRun.splits.controlledFixture.expectedOutcomeAccuracy * 100)}%</strong></span>
                  <span>p95: <strong className="text-foreground">{activeRun.splits.controlledFixture.p95LatencyMs} ms</strong></span>
                </div>
              </div>
            </div>
          )}

          {/* Routing Observations & Cache Metrics */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-6">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <h4 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
                  <Compass className="size-4 text-primary" />
                  SIR Routing & Outcome Accuracy
                </h4>
                <span className="font-mono text-xs text-muted-foreground bg-muted px-2.5 py-0.5 rounded-md">
                  {activeRun.sirComparison?.measured === false ? 'Recommendation-only (no synthetic baseline)' : 'Historical run'}
                </span>
              </div>
              <div className="mt-4 space-y-4 font-mono text-xs">
                <div>
                  <div className="flex justify-between text-muted-foreground mb-1">
                    <span>Expected-Outcome Accuracy</span>
                    <span>{Math.round(((activeRun.expectedOutcomeAccuracy ?? activeRun.sirComparison?.sirOutcomeAccuracy ?? 0) as number) * 100)}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full"
                      style={{ width: `${Math.round(((activeRun.expectedOutcomeAccuracy ?? activeRun.sirComparison?.sirOutcomeAccuracy ?? 0) as number) * 100)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-muted-foreground mb-1">
                    <span>Average Quality Score</span>
                    <span>{activeRun.qualityMetrics?.avgQualityScore ?? 0} / 100</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${activeRun.qualityMetrics?.avgQualityScore ?? 0}%` }} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <span className="text-muted-foreground">Browsers Avoided</span>
                    <div className="mt-1 text-base font-semibold text-foreground">
                      {activeRun.costMetrics?.browsersAvoidedCount ?? 0} requests
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background/50 p-3">
                    <span className="text-muted-foreground">Cold / Warm Avg Latency</span>
                    <div className="mt-1 text-base font-semibold text-foreground">
                      {activeRun.coldVsWarm?.coldAvgLatencyMs != null ? `${activeRun.coldVsWarm.coldAvgLatencyMs} ms` : 'N/A'} / {activeRun.coldVsWarm?.warmAvgLatencyMs != null ? `${activeRun.coldVsWarm.warmAvgLatencyMs} ms` : 'No hits'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Layer Distribution */}
            <div className="rounded-xl border border-border bg-card p-6">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <h4 className="font-display text-sm font-semibold text-foreground flex items-center gap-2">
                  <Layers className="size-4 text-primary" />
                  Retrieval Layer Distribution
                </h4>
                <button
                  type="button"
                  onClick={exportReport}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
                >
                  <Download className="size-3" />
                  Export Report
                </button>
              </div>
              <div className="mt-4 space-y-3 font-mono text-xs">
                {Object.entries(activeRun.layerDistribution || {}).map(([layer, count]: [string, any]) => {
                  const pct = activeRun.totalUrls > 0 ? Math.round((count / activeRun.totalUrls) * 100) : 0;
                  return (
                    <div key={layer}>
                      <div className="flex justify-between text-muted-foreground mb-1">
                        <span className="capitalize">{layer.replace(/_/g, ' ')}</span>
                        <span>{count} ({pct}%)</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div className="h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Competitor Benchmark Comparison */}
          {activeRun.competitorComparison && activeRun.competitorComparison.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-6">
              <h4 className="font-display text-sm font-semibold text-foreground mb-4">
                Competitive Benchmark Matrix (OriginZero vs External Providers)
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground uppercase">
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
                      <tr key={comp.name} className={comp.name === 'OriginZero' ? 'bg-primary/5 font-semibold' : ''}>
                        <td className="p-3 flex items-center gap-2">
                          {comp.name}
                          {comp.name === 'OriginZero' && (
                            <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] text-primary-foreground">This Run</span>
                          )}
                        </td>
                        <td className="p-3 tabular-nums">{Math.round(comp.successRate * 100)}%</td>
                        <td className="p-3 tabular-nums text-muted-foreground">{comp.avgLatencyMs} ms</td>
                        <td className="p-3 tabular-nums text-primary">{comp.avgQuality} / 100</td>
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
            <div className="rounded-xl border border-border bg-card p-6">
              <h4 className="font-display text-sm font-semibold text-foreground mb-4">
                Dataset Test Item Execution Breakdown
              </h4>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground uppercase sticky top-0">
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
                      <tr key={idx}>
                        <td className="p-3 font-semibold text-muted-foreground">{item.category}</td>
                        <td className="p-3 max-w-[280px] truncate">{item.url}</td>
                        <td className="p-3">
                          {item.success ? (
                            <span className="inline-flex items-center gap-1 text-emerald-500">
                              <CheckCircle2 className="size-3.5" /> Success
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-destructive">
                              <AlertCircle className="size-3.5" /> Failed
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-medium">{item.layer}</td>
                        <td className="p-3 tabular-nums">{item.latencyMs} ms</td>
                        <td className="p-3 tabular-nums text-primary">{item.qualityScore} / 100</td>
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
        <div className="rounded-xl border border-border bg-card p-6">
          <h4 className="font-display text-sm font-semibold text-foreground mb-4 flex items-center gap-2">
            <History className="size-4 text-primary" />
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
                  activeRun?.runId === r.runId ? 'border-primary bg-primary/5' : 'border-border bg-background/50 hover:bg-muted/50'
                )}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-semibold text-primary">{r.runId}</span>
                  <span className="text-xs text-muted-foreground">{new Date(r.startedAt).toLocaleString()}</span>
                </div>
                <div className="flex items-center gap-6 font-mono text-xs">
                  <span>Success: <strong className="text-foreground">{Math.round(((r.accessibleSuccessRate ?? r.successRate ?? 0) as number) * 100)}%</strong></span>
                  <span>p95: <strong className="text-foreground">{r.p95LatencyMs ?? 0} ms</strong></span>
                  <span>Quality: <strong className="text-primary">{r.qualityMetrics?.avgQualityScore ?? 0}/100</strong></span>
                  <span>Cost/1k: <strong className="text-emerald-500">{r.costMetrics?.costPer1kSuccessUsd != null ? `$${r.costMetrics.costPer1kSuccessUsd}` : 'N/A'}</strong></span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
