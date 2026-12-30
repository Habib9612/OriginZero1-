import { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  Layers,
  Mail,
  Play,
  RefreshCw,
  Server,
  Shield,
  Zap,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';

interface IntegrationItem {
  id: string;
  name: string;
  category: string;
  status: 'CONNECTED' | 'MISSING_CREDENTIALS' | 'INVALID_CREDENTIALS' | 'CONFIGURATION_ERROR' | 'CONNECTION_FAILED' | 'NOT_REQUIRED' | 'NOT_TESTED';
  configured: boolean;
  healthy: boolean;
  latencyMs?: number;
  message: string;
  requiredEnv: string[];
  missingEnv: string[];
  setupGuide?: string;
}

interface AuditData {
  timestamp: string;
  overallStatus: 'OPERATIONAL' | 'DEGRADED' | 'ACTION_REQUIRED';
  stats: {
    total: number;
    connected: number;
    missingCredentials: number;
    invalidCredentials: number;
    notRequired: number;
    failed: number;
  };
  integrations: IntegrationItem[];
}

interface BenchmarkItem {
  endpoint: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  throughputRps: number;
  errorRate: number;
}

interface BenchmarkData {
  timestamp: string;
  durationMs: number;
  endpoints: BenchmarkItem[];
  summary: {
    totalRequests: number;
    successRate: number;
    avgLatencyMs: number;
  };
}

export function IntegrationCommandCenterSection() {
  const [audit, setAudit] = useState<AuditData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [benchmark, setBenchmark] = useState<BenchmarkData | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [selectedGuide, setSelectedGuide] = useState<IntegrationItem | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<AuditData & { success: boolean }>('/api/integrations/status');
      setAudit(data);
    } catch (err: any) {
      setError(err?.message || 'Failed to fetch integration diagnostics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleRunBenchmark = async () => {
    setBenchmarking(true);
    try {
      const res = await apiRequest<BenchmarkData & { success: boolean }>('/api/integrations/benchmark', {
        method: 'POST',
        body: { requestsPerEndpoint: 15 },
      });
      setBenchmark(res);
    } catch (err: any) {
      setError(err?.message || 'Benchmark execution failed');
    } finally {
      setBenchmarking(false);
    }
  };

  const getStatusBadge = (status: IntegrationItem['status']) => {
    switch (status) {
      case 'CONNECTED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-mono font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-3.5" /> CONNECTED
          </span>
        );
      case 'MISSING_CREDENTIALS':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-mono font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="size-3.5" /> MISSING CREDENTIALS
          </span>
        );
      case 'INVALID_CREDENTIALS':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-mono font-medium text-red-600 dark:text-red-400">
            <AlertCircle className="size-3.5" /> INVALID CREDENTIALS
          </span>
        );
      case 'NOT_REQUIRED':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-500/10 px-2.5 py-0.5 text-xs font-mono font-medium text-slate-600 dark:text-slate-400">
            <CheckCircle2 className="size-3.5" /> NOT REQUIRED (LOCAL/OPTIONAL)
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-mono font-medium text-red-600 dark:text-red-400">
            <AlertCircle className="size-3.5" /> {status}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground font-display">
            Integration Command Center
          </h2>
          <p className="text-xs text-muted-foreground mt-1">
            Zero-touch discovery, credential detection, live health telemetry, and API benchmarking.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1.5 rounded-none border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            Run Doctor Probes
          </button>
          <button
            type="button"
            disabled={benchmarking}
            onClick={() => void handleRunBenchmark()}
            className="inline-flex items-center gap-1.5 rounded-none bg-brand-accent px-4 py-2 text-xs font-medium text-white hover:bg-brand-accent/90 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Play className={`size-3.5 ${benchmarking ? 'animate-pulse' : ''}`} />
            {benchmarking ? 'Executing Benchmark...' : 'Run API Benchmark'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-none border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
          {error}
        </div>
      )}

      {/* Summary KPI Cards */}
      {audit && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-none border border-border bg-card p-4">
            <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
              System Posture
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span
                className={`size-2.5 rounded-full ${
                  audit.overallStatus === 'OPERATIONAL'
                    ? 'bg-emerald-500'
                    : audit.overallStatus === 'DEGRADED'
                    ? 'bg-amber-500'
                    : 'bg-red-500'
                }`}
              />
              <span className="font-mono text-base font-semibold text-foreground">
                {audit.overallStatus}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {audit.stats.connected} active / {audit.stats.total} total
            </div>
          </div>

          <div className="rounded-none border border-border bg-card p-4">
            <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
              Connected Services
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {audit.stats.connected}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Probes healthy & authenticated
            </div>
          </div>

          <div className="rounded-none border border-border bg-card p-4">
            <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
              Action Required
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-amber-600 dark:text-amber-400">
              {audit.stats.missingCredentials + audit.stats.invalidCredentials}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Missing production secrets
            </div>
          </div>

          <div className="rounded-none border border-border bg-card p-4">
            <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
              Optional / Sandbox
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-foreground">
              {audit.stats.notRequired}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              Fallback or zero-config active
            </div>
          </div>
        </div>
      )}

      {/* Discovered Integrations Table */}
      <div className="rounded-none border border-border bg-card overflow-hidden">
        <div className="border-b border-border px-5 py-3.5 bg-muted/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="size-4 text-brand-accent" />
            <h3 className="text-sm font-semibold text-foreground">Discovered Platform Integrations</h3>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            Auto-Discovered & Verified
          </span>
        </div>

        <div className="divide-y divide-border">
          {loading && !audit ? (
            <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground text-xs font-mono">
              <RefreshCw className="size-4 animate-spin" /> Running diagnostic probes...
            </div>
          ) : (
            audit?.integrations.map((item) => (
              <div key={item.id} className="p-4 sm:p-5 flex flex-col gap-3 hover:bg-muted/20 transition-colors">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-sm font-semibold text-foreground">{item.name}</span>
                    <span className="rounded bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground uppercase">
                      {item.category}
                    </span>
                  </div>
                  <div>{getStatusBadge(item.status)}</div>
                </div>

                <p className="text-xs text-muted-foreground">{item.message}</p>

                {item.missingEnv && item.missingEnv.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">Missing:</span>
                    {item.missingEnv.map((envKey) => (
                      <span
                        key={envKey}
                        className="rounded border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 font-mono text-[11px] text-amber-900 dark:text-amber-200"
                      >
                        {envKey}
                      </span>
                    ))}
                  </div>
                )}

                {item.setupGuide && (
                  <div className="mt-1 flex items-center justify-between text-[11px] pt-1 border-t border-border/50">
                    <span className="text-muted-foreground">{item.setupGuide}</span>
                    <button
                      type="button"
                      onClick={() => setSelectedGuide(item)}
                      className="font-medium text-brand-accent hover:underline cursor-pointer"
                    >
                      View Setup Details
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Benchmark Results */}
      {benchmark && (
        <div className="rounded-none border border-border bg-card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div className="flex items-center gap-2">
              <Zap className="size-4 text-amber-500" />
              <h3 className="text-sm font-semibold text-foreground">Live Automated Benchmark Results</h3>
            </div>
            <div className="font-mono text-xs text-muted-foreground">
              Success Rate: <span className="font-semibold text-emerald-500">{benchmark.summary.successRate}%</span> | Avg: {benchmark.summary.avgLatencyMs}ms
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 font-mono text-[11px] text-muted-foreground uppercase">
                <tr>
                  <th className="py-2.5 px-3">Endpoint</th>
                  <th className="py-2.5 px-3">Requests</th>
                  <th className="py-2.5 px-3">P50</th>
                  <th className="py-2.5 px-3">P95</th>
                  <th className="py-2.5 px-3">P99</th>
                  <th className="py-2.5 px-3">RPS</th>
                  <th className="py-2.5 px-3">Error Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono text-xs">
                {benchmark.endpoints.map((ep) => (
                  <tr key={ep.endpoint} className="hover:bg-muted/20">
                    <td className="py-2.5 px-3 font-semibold text-foreground">{ep.endpoint}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">{ep.successfulRequests}/{ep.totalRequests}</td>
                    <td className="py-2.5 px-3 text-emerald-600 dark:text-emerald-400">{ep.p50LatencyMs}ms</td>
                    <td className="py-2.5 px-3 text-foreground">{ep.p95LatencyMs}ms</td>
                    <td className="py-2.5 px-3 text-muted-foreground">{ep.p99LatencyMs}ms</td>
                    <td className="py-2.5 px-3 text-brand-accent">{ep.throughputRps}</td>
                    <td className="py-2.5 px-3">{ep.errorRate === 0 ? '0.0%' : `${ep.errorRate}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Guide Dialog */}
      {selectedGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-none border border-border bg-card p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h4 className="text-base font-bold text-foreground font-display">{selectedGuide.name} Setup</h4>
              <button
                type="button"
                onClick={() => setSelectedGuide(null)}
                className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="space-y-3 text-xs text-foreground">
              <p className="text-muted-foreground">{selectedGuide.message}</p>
              <div className="rounded-none bg-muted p-3">
                <span className="font-semibold block mb-1">Required Environment Variables:</span>
                <ul className="list-disc list-inside font-mono text-[11px] space-y-0.5">
                  {selectedGuide.requiredEnv.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-none border border-amber-200 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20 p-3 text-[11px]">
                <span className="font-semibold text-amber-900 dark:text-amber-200 block mb-1">Instructions:</span>
                <p className="text-amber-950/90 dark:text-amber-200/80">{selectedGuide.setupGuide}</p>
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setSelectedGuide(null)}
                className="rounded-none bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
