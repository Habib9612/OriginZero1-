import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import {
  DEFAULT_STUDIO_CAPABILITIES,
  fetchStudioCapabilities,
  type StudioCapabilities,
} from '@/src/lib/studioCapabilities';
import { cn } from '@/src/lib/utils';

type WatchType = 'url' | 'topic';
type WatchCadence = 'adaptive' | 'realtime' | 'hourly' | 'daily' | 'weekly';
type WatchStatusFilter = 'all' | 'active' | 'paused' | 'error';

interface WatchTargetSummary {
  targetId: string;
  canonicalUrl: string;
  hostname: string;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  nextCheckAt: string;
  recommendedLayer: string | null;
  feedUrl: string | null;
  jsRequired: boolean;
  consecutive304s: number;
  consecutiveFailures: number;
  adaptiveIntervalSeconds: number;
}

interface WatchItem {
  watchId: string;
  tenantId: string;
  projectId: string | null;
  targetId: string;
  watchType: WatchType;
  label: string;
  selectorSpec: Record<string, unknown> | null;
  cadence: WatchCadence;
  checkIntervalHint: number;
  deliveryChannels: {
    webhookUrl?: string | null;
    datasetIds?: string[];
    minConfidence?: number;
  };
  status: 'active' | 'paused' | 'error';
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  target?: WatchTargetSummary;
  deltaCount?: number;
}

interface FactDeltaItem {
  deltaId: string;
  targetId: string;
  watchId: string;
  factType: string;
  summary: string;
  previousValue: unknown;
  currentValue: unknown;
  confidence: number;
  evidence: {
    url: string;
    previousExcerpt: string | null;
    currentExcerpt: string | null;
    detectionLayer: string;
    checkMethod: string;
    latencyMs: number;
  };
  prevHash: string;
  currHash: string;
  checkMethod: string;
  costUnitsSaved: number;
  certificateHmac: string;
  detectedAt: string;
}

interface CheckSummary {
  totalChecks: number;
  totalDeltas: number;
  costUnitsSaved: number;
  checksByMethod: Record<string, number>;
}

interface VerifyDeltaResult {
  deltaId: string;
  valid: boolean;
  algorithm: string;
  certificateHmac: string;
  detectedAt: string;
}

interface WatchStreamSectionProps {
  selectedProjectId: string;
}

function formatInterval(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatMethodLabel(method: string | null | undefined): string {
  if (!method) return 'pending';
  return method.replace(/_/g, ' ');
}

export function WatchStreamSection({ selectedProjectId }: WatchStreamSectionProps) {
  const [capabilities, setCapabilities] = useState<StudioCapabilities>(DEFAULT_STUDIO_CAPABILITIES);
  const [watches, setWatches] = useState<WatchItem[]>([]);
  const [deltas, setDeltas] = useState<FactDeltaItem[]>([]);
  const [summary, setSummary] = useState<CheckSummary>({
    totalChecks: 0,
    totalDeltas: 0,
    costUnitsSaved: 0,
    checksByMethod: {},
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [watchUrl, setWatchUrl] = useState('');
  const [watchLabel, setWatchLabel] = useState('');
  const [watchType, setWatchType] = useState<WatchType>('url');
  const [cadence, setCadence] = useState<WatchCadence>('adaptive');
  const [selectorRegex, setSelectorRegex] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [jsRequired, setJsRequired] = useState(false);
  const [creating, setCreating] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<WatchStatusFilter>('all');
  const [checkingWatchId, setCheckingWatchId] = useState<string | null>(null);
  const [updatingWatchId, setUpdatingWatchId] = useState<string | null>(null);
  const [verifyingDeltaId, setVerifyingDeltaId] = useState<string | null>(null);
  const [verifiedMap, setVerifiedMap] = useState<Record<string, VerifyDeltaResult>>({});

  const loadWatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const caps = await fetchStudioCapabilities();
      setCapabilities(caps);
      if (!caps.factStream) {
        setWatches([]);
        setDeltas([]);
        return;
      }
      const res = await apiRequest<{
        watches: WatchItem[];
        deltas: FactDeltaItem[];
        summary: CheckSummary;
      }>('/api/watches');
      const allWatches = res.watches ?? [];
      const filteredByProject = selectedProjectId
        ? allWatches.filter((w) => !w.projectId || w.projectId === selectedProjectId)
        : allWatches;
      setWatches(filteredByProject);
      setDeltas(res.deltas ?? []);
      setSummary(
        res.summary ?? {
          totalChecks: 0,
          totalDeltas: 0,
          costUnitsSaved: 0,
          checksByMethod: {},
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Watch Stream.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadWatches();
  }, [loadWatches]);

  const filteredWatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return watches.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (!q) return true;
      const targetUrl = w.target?.canonicalUrl?.toLowerCase() ?? '';
      return w.label.toLowerCase().includes(q) || targetUrl.includes(q);
    });
  }, [watches, searchQuery, statusFilter]);

  const handleCreateWatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!watchUrl.trim()) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const selectorSpec = selectorRegex.trim() ? { regex: selectorRegex.trim() } : undefined;
      const deliveryChannels = webhookUrl.trim() ? { webhookUrl: webhookUrl.trim() } : undefined;

      await apiRequest('/api/watches', {
        method: 'POST',
        body: JSON.stringify({
          url: watchUrl.trim(),
          watchType,
          label: watchLabel.trim() || undefined,
          cadence,
          selectorSpec,
          deliveryChannels,
          jsRequired,
          checkImmediately: true,
        }),
      });
      setWatchUrl('');
      setWatchLabel('');
      setSelectorRegex('');
      setWebhookUrl('');
      setJsRequired(false);
      setShowCreateForm(false);
      setNotice('Source watch created and initial baseline snapshot recorded.');
      await loadWatches();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create watch.');
    } finally {
      setCreating(false);
    }
  };

  const handleTriggerCheck = async (watchId: string) => {
    setCheckingWatchId(watchId);
    setError(null);
    setNotice(null);
    try {
      const outcome = await apiRequest<{
        checkMethod: string;
        changed: boolean;
        deltasEmitted?: unknown[];
        costUnitsSaved: number;
      }>(`/api/watches/${watchId}/check`, { method: 'POST' });
      if (outcome.changed) {
        setNotice(
          `Detected semantic change via ${formatMethodLabel(outcome.checkMethod)} and emitted ${outcome.deltasEmitted?.length ?? 1} signed fact-delta.`
        );
      } else {
        setNotice(
          `No semantic change detected via ${formatMethodLabel(outcome.checkMethod)} (${outcome.costUnitsSaved.toFixed(2)} cost units saved vs. headless browser).`
        );
      }
      await loadWatches();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Watch check failed.');
    } finally {
      setCheckingWatchId(null);
    }
  };

  const handleToggleStatus = async (watch: WatchItem) => {
    const nextStatus = watch.status === 'paused' ? 'active' : 'paused';
    setUpdatingWatchId(watch.watchId);
    setError(null);
    try {
      await apiRequest(`/api/watches/${watch.watchId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadWatches();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update watch status.');
    } finally {
      setUpdatingWatchId(null);
    }
  };

  const handleDeleteWatch = async (watchId: string) => {
    setUpdatingWatchId(watchId);
    setError(null);
    try {
      await apiRequest(`/api/watches/${watchId}`, { method: 'DELETE' });
      setNotice('Watch removed.');
      await loadWatches();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove watch.');
    } finally {
      setUpdatingWatchId(null);
    }
  };

  const handleVerifyDelta = async (deltaId: string) => {
    setVerifyingDeltaId(deltaId);
    setError(null);
    try {
      const result = await apiRequest<VerifyDeltaResult>(`/api/watches/deltas/${deltaId}/verify`, {
        method: 'POST',
      });
      setVerifiedMap((prev) => ({ ...prev, [deltaId]: result }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify signature.');
    } finally {
      setVerifyingDeltaId(null);
    }
  };

  const activeWatchesCount = watches.filter((w) => w.status === 'active').length;
  const zeroCostRatioPct =
    summary.totalChecks > 0
      ? Math.round(
          (((summary.checksByMethod.conditional_304 ?? 0) +
            (summary.checksByMethod.feed_rss ?? 0) +
            (summary.checksByMethod.retrieval_piggyback ?? 0)) /
            summary.totalChecks) *
            100
        )
      : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Watch Stream</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Monitor web sources on a cost-tiered detection ladder and stream HMAC-signed fact deltas to agents and training datasets.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadWatches()}
            className="inline-flex items-center gap-1.5 rounded-none border border-border bg-white px-3 py-2 text-xs font-medium text-foreground hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
          <button
            type="button"
            disabled={!capabilities.factStream}
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-none bg-foreground px-3.5 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            New Watch
          </button>
        </div>
      </div>

      {!loading && !capabilities.factStream && (
        <div className="rounded-none border border-border bg-oz-mist p-6 space-y-2">
          <div className="text-sm font-semibold text-foreground">Fact-Delta Stream is disabled on this environment</div>
          <p className="text-xs text-muted-foreground">
            Set <code className="font-mono text-foreground">ORIGINZERO_FACT_STREAM_ENABLED=true</code> to enable source watches, signed fact-deltas, and retrieval piggyback updates. Set <code className="font-mono text-foreground">ORIGINZERO_WATCH_SCHEDULER_ENABLED=true</code> to run background scheduled checks.
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-none border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 rounded-none border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {capabilities.factStream && (
        <>
          {/* Cost Savings KPI Summary */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-none border border-border bg-white p-4 space-y-1">
              <div className="text-xs text-muted-foreground">Active Watches</div>
              <div className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                {loading ? '—' : activeWatchesCount}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {watches.length} total configured
              </div>
            </div>
            <div className="rounded-none border border-border bg-white p-4 space-y-1">
              <div className="text-xs text-muted-foreground">Checks Executed</div>
              <div className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                {loading ? '—' : summary.totalChecks.toLocaleString()}
              </div>
              <div className="text-[11px] text-muted-foreground tabular-nums">
                {zeroCostRatioPct}% short-circuited before full fetch
              </div>
            </div>
            <div className="rounded-none border border-border bg-white p-4 space-y-1">
              <div className="text-xs text-muted-foreground">Signed Fact-Deltas</div>
              <div className="font-mono text-2xl font-semibold tabular-nums text-foreground">
                {loading ? '—' : summary.totalDeltas.toLocaleString()}
              </div>
              <div className="text-[11px] text-muted-foreground">
                HMAC-SHA256 verifiable provenance
              </div>
            </div>
            <div className="rounded-none border border-border bg-white p-4 space-y-1">
              <div className="text-xs text-muted-foreground">Browser Cost Saved</div>
              <div className="font-mono text-2xl font-semibold tabular-nums text-emerald-700">
                {loading ? '—' : summary.costUnitsSaved.toFixed(1)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Cost units avoided vs. headless polling
              </div>
            </div>
          </div>

          {/* Create Watch Form */}
          {showCreateForm && (
            <form
              onSubmit={handleCreateWatch}
              className="space-y-4 rounded-none border border-border bg-oz-mist p-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Create Source Watch</h2>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <label className="space-y-1 text-xs md:col-span-2">
                  <span className="font-medium text-foreground">Target URL</span>
                  <input
                    type="url"
                    required
                    value={watchUrl}
                    onChange={(e) => setWatchUrl(e.target.value)}
                    placeholder="https://example.com/pricing"
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">Label</span>
                  <input
                    type="text"
                    value={watchLabel}
                    onChange={(e) => setWatchLabel(e.target.value)}
                    placeholder="Competitor Pricing"
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">Watch Type</span>
                  <select
                    value={watchType}
                    onChange={(e) => setWatchType(e.target.value as WatchType)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  >
                    <option value="url">URL Snapshot & Structured Fact Diff</option>
                    <option value="topic">Feed / Release Channel Monitor</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">Cadence</span>
                  <select
                    value={cadence}
                    onChange={(e) => setCadence(e.target.value as WatchCadence)}
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  >
                    <option value="adaptive">Adaptive (SIR learned)</option>
                    <option value="hourly">Hourly</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="realtime">Realtime (5m)</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-foreground">Selector Regex (Optional)</span>
                  <input
                    type="text"
                    value={selectorRegex}
                    onChange={(e) => setSelectorRegex(e.target.value)}
                    placeholder="Enterprise:\\s*(\\$[0-9,]+)"
                    className="w-full rounded-none border border-border bg-white px-3 py-2 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs md:col-span-2">
                  <span className="font-medium text-foreground">Webhook Delivery URL (Optional)</span>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://hooks.example.com/fact-deltas"
                    className="w-full rounded-none border border-border bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="flex items-center gap-2 self-end pb-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={jsRequired}
                    onChange={(e) => setJsRequired(e.target.checked)}
                  />
                  <span>Requires JS rendering fallback</span>
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-none bg-foreground px-4 py-2 text-xs font-medium text-white hover:bg-foreground/90 disabled:opacity-50 cursor-pointer"
                >
                  {creating ? 'Capturing Baseline...' : 'Save Watch & Capture Baseline'}
                </button>
              </div>
            </form>
          )}

          {/* Watches Table */}
          <div className="rounded-none border border-border bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter watches by URL or label..."
                  aria-label="Filter watches"
                  className="w-full rounded-none border border-border bg-white pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-brand-accent"
                />
              </div>
              <div className="flex items-center gap-1 rounded-none bg-slate-100 p-1">
                {(['all', 'active', 'paused', 'error'] as const).map((statusOpt) => (
                  <button
                    key={statusOpt}
                    type="button"
                    onClick={() => setStatusFilter(statusOpt)}
                    className={cn(
                      'rounded-none px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap shrink-0',
                      statusFilter === statusOpt
                        ? 'bg-white text-foreground shadow-subtle'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {statusOpt}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-11 rounded bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredWatches.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs text-muted-foreground">
                  {watches.length === 0
                    ? 'No source watches configured yet. Add a URL to track pricing, docs, or feeds for semantic changes.'
                    : 'No watches match the active search or status filter.'}
                </p>
                {watches.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(true)}
                    className="inline-flex items-center gap-1.5 rounded-none bg-foreground px-3.5 py-2 text-xs font-medium text-white hover:bg-foreground/90 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create First Watch
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-oz-mist text-[11px] font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Cadence</th>
                      <th className="px-3 py-2.5 text-right">304 Streak</th>
                      <th className="px-3 py-2.5 text-right">Deltas</th>
                      <th className="px-3 py-2.5">Last Checked</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredWatches.map((watch) => (
                      <tr key={watch.watchId} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3 max-w-xs">
                          <div className="font-semibold text-foreground truncate">{watch.label}</div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                            {watch.target?.canonicalUrl ?? watch.targetId}
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={cn(
                              'font-mono text-[11px] font-medium capitalize',
                              watch.status === 'active'
                                ? 'text-emerald-700'
                                : watch.status === 'error'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            )}
                          >
                            {watch.status}
                          </span>
                          <span className="mx-1.5 text-muted-foreground" aria-hidden="true">·</span>
                          <span className="text-[11px] text-muted-foreground">
                            {watch.watchType}
                          </span>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px] tabular-nums text-foreground">
                          {watch.cadence}{' '}
                          <span className="text-muted-foreground">
                            ({formatInterval(watch.target?.adaptiveIntervalSeconds ?? watch.checkIntervalHint)})
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-foreground">
                          {watch.target?.consecutive304s ?? 0}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-foreground">
                          {watch.deltaCount ?? 0}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                          {formatTimestamp(watch.target?.lastCheckedAt)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={checkingWatchId === watch.watchId}
                              onClick={() => void handleTriggerCheck(watch.watchId)}
                              className="inline-flex items-center gap-1 rounded border border-border bg-white px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <RefreshCw
                                className={cn(
                                  'h-3 w-3',
                                  checkingWatchId === watch.watchId && 'animate-spin'
                                )}
                              />
                              Check Now
                            </button>
                            <button
                              type="button"
                              disabled={updatingWatchId === watch.watchId}
                              onClick={() => void handleToggleStatus(watch)}
                              aria-label={watch.status === 'paused' ? 'Resume watch' : 'Pause watch'}
                              title={watch.status === 'paused' ? 'Resume watch' : 'Pause watch'}
                              className="inline-flex items-center justify-center rounded border border-border bg-white p-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              {watch.status === 'paused' ? (
                                <Play className="h-3 w-3" />
                              ) : (
                                <Pause className="h-3 w-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={updatingWatchId === watch.watchId}
                              onClick={() => void handleDeleteWatch(watch.watchId)}
                              aria-label="Delete watch"
                              title="Delete watch"
                              className="inline-flex items-center justify-center rounded border border-border bg-white p-1.5 text-muted-foreground hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Signed Fact-Delta Stream */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Signed Fact-Delta Feed ({deltas.length})
              </h2>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                Most recent semantic updates
              </span>
            </div>

            {deltas.length === 0 ? (
              <div className="rounded-none border border-dashed border-border bg-oz-mist p-6 text-center text-xs text-muted-foreground">
                No semantic deltas emitted yet. Trigger a watch check after watched content changes to inspect signed fact-deltas.
              </div>
            ) : (
              <div className="space-y-3">
                {deltas.map((delta) => {
                  const verified = verifiedMap[delta.deltaId];
                  return (
                    <div
                      key={delta.deltaId}
                      className="rounded-none border border-border bg-white p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="text-sm font-semibold text-foreground">{delta.summary}</div>
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                            <span>{formatMethodLabel(delta.checkMethod)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{Math.round(delta.confidence * 100)}% confidence</span>
                            <span aria-hidden="true">·</span>
                            <span>{delta.factType.replace(/_/g, ' ')}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatTimestamp(delta.detectedAt)}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={verifyingDeltaId === delta.deltaId}
                          onClick={() => void handleVerifyDelta(delta.deltaId)}
                          className="inline-flex items-center gap-1.5 rounded-none border border-border bg-white px-3 py-1.5 text-xs font-medium text-foreground hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {verifyingDeltaId === delta.deltaId ? 'Verifying...' : 'Verify Signature'}
                        </button>
                      </div>

                      {(delta.evidence.previousExcerpt || delta.evidence.currentExcerpt) && (
                        <div className="grid gap-2 md:grid-cols-2 text-xs">
                          <div className="rounded-none border border-border bg-oz-mist p-2.5 space-y-1">
                            <div className="font-mono text-[10px] text-muted-foreground">Previous</div>
                            <div className="font-mono text-[11px] text-foreground break-words">
                              {delta.evidence.previousExcerpt ?? '—'}
                            </div>
                          </div>
                          <div className="rounded-none border border-border bg-oz-mist p-2.5 space-y-1">
                            <div className="font-mono text-[10px] text-muted-foreground">Current</div>
                            <div className="font-mono text-[11px] text-foreground break-words">
                              {delta.evidence.currentExcerpt ?? '—'}
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                        <span className="truncate max-w-md">{delta.evidence.url}</span>
                        <span>
                          {verified
                            ? verified.valid
                              ? `Verified (${verified.algorithm} · ${verified.certificateHmac.slice(0, 12)}…)`
                              : 'Signature verification failed'
                            : `HMAC ${delta.certificateHmac.slice(0, 12)}…`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
