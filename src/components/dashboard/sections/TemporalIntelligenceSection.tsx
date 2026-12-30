import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  GitCompare,
  History,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';

type Severity = 'critical' | 'high' | 'medium' | 'low' | 'insignificant';

interface TemporalSnapshotSummary {
  snapshotId: string;
  canonicalUrl: string;
  originalUrl: string;
  capturedAt: string;
  title: string;
  contentHash: string;
  normalizedHash: string;
  retrievalStrategy: string;
  qualityScore: number;
  httpStatus: number | null;
  sourceLastModified: string | null;
  sourceEtag: string | null;
  extractionVersion: string;
  storageLocation: string;
  byteSize: number;
  compressedBytes: number;
  deduplicated: boolean;
  truncated: boolean;
  hasRawHtml: boolean;
  metadata: Record<string, unknown>;
}

interface TemporalSnapshotDetail extends TemporalSnapshotSummary {
  extractedContent: string;
  normalizedContent: string;
}

interface TemporalChangeEvidence {
  previousSnapshotId: string;
  currentSnapshotId: string;
  previousContentHash: string;
  currentContentHash: string;
  previousText: string;
  currentText: string;
  detectionMethod: string;
  detectedAt: string;
  field?: string;
}

interface TemporalChangeRecord {
  changeId: string;
  canonicalUrl: string;
  previousSnapshotId: string;
  currentSnapshotId: string;
  changeType: string;
  severity: Severity;
  summary: string;
  firstObservedAt: string;
  lastObservedUnchangedAt: string | null;
  estimatedIntervalEarliest: string | null;
  estimatedIntervalLatest: string;
  similarityScore: number | null;
  evidence: TemporalChangeEvidence;
  detectedAt: string;
}

interface TemporalMonitorCheck {
  checkId: string;
  checkedAt: string;
  outcome: string;
  httpStatus: number | null;
  changesDetected: number;
  latencyMs: number;
  errorMessage: string | null;
}

interface TemporalMonitor {
  monitorId: string;
  canonicalUrl: string;
  originalUrl: string;
  label: string | null;
  intervalSeconds: number;
  status: 'active' | 'paused' | 'backoff' | 'restricted';
  respectRobots: boolean;
  notifyOnSeverity: Severity;
  lastEtag: string | null;
  lastModifiedHeader: string | null;
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  nextCheckAt: string;
  consecutiveFailures: number;
  lastError: string | null;
  changeCount: number;
  recentChecks?: TemporalMonitorCheck[];
}

interface TemporalComparison {
  canonicalUrl: string;
  previousSnapshot: TemporalSnapshotSummary;
  currentSnapshot: TemporalSnapshotSummary;
  identical: boolean;
  insignificantOnly: boolean;
  overallSeverity: Severity;
  similarityScore: number;
  observationWindow: {
    firstObservedAt: string;
    lastObservedUnchangedAt: string | null;
    estimatedChangeInterval: {
      earliestPossibleAt: string | null;
      latestObservedAt: string;
      note: string;
    };
  };
  addedPassages: Array<{ currentText: string }>;
  removedPassages: Array<{ previousText: string }>;
  modifiedPassages: Array<{ previousText: string; currentText: string }>;
  metadataDifferences: Array<{
    field: string;
    previousValue: string | null;
    currentValue: string | null;
  }>;
  pricingChanges: Array<{ kind: string; evidenceText: string }>;
  featureChanges: Array<{ kind: string; text: string }>;
  changes: TemporalChangeRecord[];
}

const SEVERITY_STYLES: Record<Severity, string> = {
  critical: 'border-rose-200 bg-rose-50 text-rose-800',
  high: 'border-amber-200 bg-amber-50 text-amber-800',
  medium: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  low: 'border-slate-200 bg-slate-50 text-slate-700',
  insignificant: 'border-border bg-secondary text-muted-foreground',
};

const MONITOR_STATUS_STYLES: Record<TemporalMonitor['status'], string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  paused: 'border-slate-200 bg-slate-50 text-slate-700',
  backoff: 'border-amber-200 bg-amber-50 text-amber-800',
  restricted: 'border-rose-200 bg-rose-50 text-rose-800',
};

function formatInterval(seconds: number): string {
  if (seconds >= 86400) return `${Math.round(seconds / 86400)}d`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 60)}m`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TemporalIntelligenceSection({
  selectedProjectId,
}: {
  selectedProjectId: string;
}) {
  const [activeTab, setActiveTab] = useState<'monitors' | 'changes' | 'timeline'>('monitors');
  const [monitors, setMonitors] = useState<TemporalMonitor[]>([]);
  const [changes, setChanges] = useState<TemporalChangeRecord[]>([]);
  const [snapshots, setSnapshots] = useState<TemporalSnapshotSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Quick capture form
  const [captureUrl, setCaptureUrl] = useState('');
  const [capturing, setCapturing] = useState(false);

  // Monitor creation form
  const [showAddMonitor, setShowAddMonitor] = useState(false);
  const [newMonUrl, setNewMonUrl] = useState('');
  const [newMonLabel, setNewMonLabel] = useState('');
  const [newMonInterval, setNewMonInterval] = useState(3600);
  const [newMonSeverity, setNewMonSeverity] = useState<Severity>('medium');
  const [addingMonitor, setAddingMonitor] = useState(false);
  const [busyMonitorId, setBusyMonitorId] = useState<string | null>(null);

  // Change filters & evidence selection
  const [severityFilter, setSeverityFilter] = useState('');
  const [selectedEvidence, setSelectedEvidence] = useState<TemporalChangeRecord | null>(null);

  // Timeline & version comparison
  const [timelineUrl, setTimelineUrl] = useState('');
  const [prevId, setPrevId] = useState('');
  const [currId, setCurrId] = useState('');
  const [comparing, setComparing] = useState(false);
  const [comparison, setComparison] = useState<TemporalComparison | null>(null);

  // Snapshot inspector drawer
  const [inspectedSnapshot, setInspectedSnapshot] = useState<TemporalSnapshotDetail | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const projQs = selectedProjectId
        ? `?projectId=${encodeURIComponent(selectedProjectId)}`
        : '';
      const chQs = new URLSearchParams();
      if (selectedProjectId) chQs.set('projectId', selectedProjectId);
      if (severityFilter) chQs.set('severity', severityFilter);
      chQs.set('limit', '50');

      const snQs = new URLSearchParams();
      if (selectedProjectId) snQs.set('projectId', selectedProjectId);
      if (timelineUrl.trim()) snQs.set('url', timelineUrl.trim());
      snQs.set('limit', '50');

      const [monRes, chgRes, snpRes] = await Promise.all([
        apiRequest<{ monitors: TemporalMonitor[] }>(`/api/temporal/monitor${projQs}`),
        apiRequest<{ items: TemporalChangeRecord[] }>(`/api/temporal/changes?${chQs.toString()}`),
        apiRequest<{ items: TemporalSnapshotSummary[] }>(`/api/temporal/history?${snQs.toString()}`),
      ]);
      setMonitors(monRes.monitors || []);
      setChanges(chgRes.items || []);
      const list = snpRes.items || [];
      setSnapshots(list);
      if (list.length >= 2 && !prevId && !currId) {
        setCurrId(list[0].snapshotId);
        setPrevId(list[1].snapshotId);
      }
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load Temporal Intelligence data.',
      });
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, severityFilter, timelineUrl, prevId, currId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captureUrl.trim()) return;
    setCapturing(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        snapshot: TemporalSnapshotSummary;
        deduplicated: boolean;
        unchanged: boolean;
        changes: TemporalChangeRecord[];
      }>('/api/temporal/snapshot', {
        method: 'POST',
        body: {
          url: captureUrl.trim(),
          ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
        },
      });
      setTimelineUrl(res.snapshot.canonicalUrl);
      setNotice({
        kind: 'ok',
        text: `Captured ${res.snapshot.snapshotId}${
          res.deduplicated ? ' (deduplicated content)' : ''
        } — ${res.changes.length} substantive change${res.changes.length === 1 ? '' : 's'} detected.`,
      });
      setCaptureUrl('');
      setPrevId('');
      setCurrId('');
      await loadAll();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Snapshot capture failed.',
      });
    } finally {
      setCapturing(false);
    }
  };

  const handleAddMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMonUrl.trim()) return;
    setAddingMonitor(true);
    setNotice(null);
    try {
      await apiRequest('/api/temporal/monitor', {
        method: 'POST',
        body: {
          url: newMonUrl.trim(),
          label: newMonLabel.trim() || undefined,
          intervalSeconds: newMonInterval,
          notifyOnSeverity: newMonSeverity,
          captureImmediately: true,
          ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
        },
      });
      setNewMonUrl('');
      setNewMonLabel('');
      setShowAddMonitor(false);
      setNotice({ kind: 'ok', text: 'Monitor created and baseline snapshot captured.' });
      await loadAll();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to create monitor.',
      });
    } finally {
      setAddingMonitor(false);
    }
  };

  const handleRefreshMonitor = async (monitorId: string) => {
    setBusyMonitorId(monitorId);
    setNotice(null);
    try {
      const res = await apiRequest<{ check: TemporalMonitorCheck }>(
        `/api/temporal/monitor/${encodeURIComponent(monitorId)}/refresh`,
        { method: 'POST' }
      );
      setNotice({
        kind: 'ok',
        text: `Monitor check finished: ${res.check.outcome} (${res.check.changesDetected} changes).`,
      });
      await loadAll();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Monitor refresh failed.',
      });
    } finally {
      setBusyMonitorId(null);
    }
  };

  const handleDeleteMonitor = async (monitorId: string) => {
    setBusyMonitorId(monitorId);
    setNotice(null);
    try {
      await apiRequest(`/api/temporal/monitor/${encodeURIComponent(monitorId)}`, {
        method: 'DELETE',
      });
      setNotice({ kind: 'ok', text: 'Monitor removed.' });
      await loadAll();
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove monitor.',
      });
    } finally {
      setBusyMonitorId(null);
    }
  };

  const handleInspectSnapshot = async (snapshotId: string) => {
    setInspectLoading(true);
    try {
      const res = await apiRequest<{ snapshot: TemporalSnapshotDetail }>(
        `/api/temporal/snapshot/${encodeURIComponent(snapshotId)}`
      );
      setInspectedSnapshot(res.snapshot);
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to load snapshot.',
      });
    } finally {
      setInspectLoading(false);
    }
  };

  const handleCompare = async (format: 'json' | 'markdown' = 'json') => {
    if (!prevId || !currId) return;
    setComparing(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ comparison: TemporalComparison; markdown?: string }>(
        '/api/temporal/compare',
        {
          method: 'POST',
          body: {
            previousSnapshotId: prevId,
            currentSnapshotId: currId,
            format,
          },
        }
      );
      setComparison(res.comparison);
      if (format === 'markdown' && res.markdown) {
        triggerDownload(`temporal-compare-${prevId}-${currId}.md`, res.markdown, 'text/markdown');
      }
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Comparison failed.',
      });
    } finally {
      setComparing(false);
    }
  };

  const dedupCount = snapshots.filter((s) => s.deduplicated).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            <History className="size-3.5" />
            <span>Temporal Intelligence</span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Historical Snapshots &amp; Evidence-Backed Change Detection
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Capture immutable webpage snapshots through the existing OriginZero pipeline, compare
            normalized versions deterministically, and inspect reproducible evidence for every change.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('monitors');
              setShowAddMonitor(true);
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-none bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer"
          >
            <Plus className="size-3.5" />
            <span>Monitor URL</span>
          </button>
        </div>
      </div>

      {/* Quick Capture Bar */}
      <form
        onSubmit={(e) => void handleCapture(e)}
        className="flex flex-col gap-2 rounded-none border border-border bg-card p-3 sm:flex-row sm:items-center"
      >
        <input
          type="url"
          required
          value={captureUrl}
          onChange={(e) => setCaptureUrl(e.target.value)}
          placeholder="https://example.com/pricing — capture an immutable snapshot now"
          className="h-9 flex-1 rounded-none border border-border bg-background px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-brand-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={capturing}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {capturing ? <RefreshCw className="size-3.5 animate-spin" /> : <Camera className="size-3.5" />}
          <span>Capture Snapshot</span>
        </button>
      </form>

      {notice && (
        <div
          role="status"
          className={cn(
            'flex items-center justify-between gap-3 rounded-none border px-4 py-2.5 text-xs',
            notice.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          )}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-none border border-border bg-card p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Monitored URLs
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-foreground">{monitors.length}</div>
        </div>
        <div className="rounded-none border border-border bg-card p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Snapshots
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-foreground">{snapshots.length}</div>
        </div>
        <div className="rounded-none border border-border bg-card p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Recorded Changes
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-foreground">{changes.length}</div>
        </div>
        <div className="rounded-none border border-border bg-card p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Deduplicated Blobs
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-foreground">{dedupCount}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
        {[
          { id: 'monitors' as const, label: 'Monitored Websites', icon: Clock },
          { id: 'changes' as const, label: 'Change Feed & Evidence', icon: ShieldAlert },
          { id: 'timeline' as const, label: 'Timeline & Compare', icon: GitCompare },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-none px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              )}
            >
              <Icon className="size-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Monitored Websites */}
      {activeTab === 'monitors' && (
        <div className="space-y-4">
          {showAddMonitor && (
            <form
              onSubmit={(e) => void handleAddMonitor(e)}
              className="rounded-none border border-border bg-card p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Add Monitored Website</h2>
                <button
                  type="button"
                  onClick={() => setShowAddMonitor(false)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  type="url"
                  required
                  value={newMonUrl}
                  onChange={(e) => setNewMonUrl(e.target.value)}
                  placeholder="https://example.com/pricing"
                  className="h-9 rounded-none border border-border bg-background px-3 font-mono text-xs sm:col-span-2"
                />
                <input
                  type="text"
                  value={newMonLabel}
                  onChange={(e) => setNewMonLabel(e.target.value)}
                  placeholder="Label (optional)"
                  className="h-9 rounded-none border border-border bg-background px-3 text-xs"
                />
                <select
                  value={newMonInterval}
                  onChange={(e) => setNewMonInterval(Number(e.target.value))}
                  className="h-9 rounded-none border border-border bg-background px-2.5 text-xs"
                >
                  <option value={900}>Every 15 minutes</option>
                  <option value={3600}>Every 1 hour</option>
                  <option value={21600}>Every 6 hours</option>
                  <option value={86400}>Every 24 hours</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>Notify on severity:</span>
                  <select
                    value={newMonSeverity}
                    onChange={(e) => setNewMonSeverity(e.target.value as Severity)}
                    className="h-8 rounded-none border border-border bg-background px-2 text-xs text-foreground"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High+</option>
                    <option value="medium">Medium+</option>
                    <option value="low">Low+</option>
                  </select>
                  <span className="ml-2 text-[11px]">Respects robots.txt &amp; rate limits.</span>
                </div>
                <button
                  type="submit"
                  disabled={addingMonitor}
                  className="inline-flex h-9 items-center gap-1.5 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                >
                  {addingMonitor ? <RefreshCw className="size-3.5 animate-spin" /> : null}
                  <span>Start Monitoring</span>
                </button>
              </div>
            </form>
          )}

          {monitors.length === 0 ? (
            <div className="rounded-none border border-dashed border-border bg-card p-10 text-center">
              <Clock className="mx-auto size-6 text-muted-foreground" />
              <div className="mt-2 text-sm font-medium text-foreground">No monitored websites yet</div>
              <p className="mt-1 text-xs text-muted-foreground">
                Add a URL above to capture periodic snapshots with conditional HTTP checks (ETag /
                Last-Modified).
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {monitors.map((m) => (
                <div
                  key={m.monitorId}
                  className="rounded-none border border-border bg-card p-4 space-y-3"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {m.label || m.canonicalUrl}
                        </span>
                        <span
                          className={cn(
                            'rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase',
                            MONITOR_STATUS_STYLES[m.status]
                          )}
                        >
                          {m.status}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          every {formatInterval(m.intervalSeconds)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {m.canonicalUrl}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setTimelineUrl(m.canonicalUrl);
                          setPrevId('');
                          setCurrId('');
                          setActiveTab('timeline');
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-none border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                      >
                        <History className="size-3.5" />
                        <span>Timeline</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyMonitorId === m.monitorId}
                        onClick={() => void handleRefreshMonitor(m.monitorId)}
                        className="inline-flex h-8 items-center gap-1 rounded-none border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw
                          className={cn(
                            'size-3.5',
                            busyMonitorId === m.monitorId && 'animate-spin'
                          )}
                        />
                        <span>Check Now</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete monitor ${m.label || m.canonicalUrl}`}
                        disabled={busyMonitorId === m.monitorId}
                        onClick={() => void handleDeleteMonitor(m.monitorId)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-none border border-border bg-background text-muted-foreground hover:border-rose-300 hover:text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 font-mono text-[11px] text-muted-foreground sm:grid-cols-4">
                    <div>
                      <div className="text-[10px] uppercase">Last Success</div>
                      <div className="text-foreground">{formatDate(m.lastSuccessAt)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase">Next Check</div>
                      <div className="text-foreground">{formatDate(m.nextCheckAt)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase">Changes</div>
                      <div className="text-foreground">{m.changeCount}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase">Failures</div>
                      <div className={m.consecutiveFailures > 0 ? 'text-rose-700' : 'text-foreground'}>
                        {m.consecutiveFailures}
                      </div>
                    </div>
                  </div>
                  {m.lastError && (
                    <div className="rounded-none border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                      {m.lastError}
                    </div>
                  )}
                  {m.recentChecks && m.recentChecks.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.recentChecks.slice(0, 5).map((chk) => (
                        <span
                          key={chk.checkId}
                          title={`${chk.checkedAt}${chk.errorMessage ? ` — ${chk.errorMessage}` : ''}`}
                          className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                        >
                          {chk.outcome} · {chk.latencyMs}ms
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Change Feed & Evidence */}
      {activeTab === 'changes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="h-9 rounded-none border border-border bg-card px-3 text-xs text-foreground"
            >
              <option value="">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <div className="text-xs text-muted-foreground">
              Every record is deterministically verified against immutable snapshots.
            </div>
          </div>

          {changes.length === 0 ? (
            <div className="rounded-none border border-dashed border-border bg-card p-10 text-center">
              <CheckCircle2 className="mx-auto size-6 text-emerald-600" />
              <div className="mt-2 text-sm font-medium text-foreground">No substantive changes recorded</div>
              <p className="mt-1 text-xs text-muted-foreground">
                Capture at least two snapshots of a URL to populate the evidence-backed change feed.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-5">
              <div className="space-y-2.5 lg:col-span-3">
                {changes.map((c) => (
                  <button
                    key={c.changeId}
                    type="button"
                    onClick={() => setSelectedEvidence(c)}
                    className={cn(
                      'w-full rounded-none border p-4 text-left transition-colors cursor-pointer',
                      selectedEvidence?.changeId === c.changeId
                        ? 'border-brand-accent bg-indigo-50/40'
                        : 'border-border bg-card hover:bg-secondary/50'
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase',
                          SEVERITY_STYLES[c.severity]
                        )}
                      >
                        {c.severity}
                      </span>
                      <span className="font-mono text-[11px] font-medium text-foreground">
                        {c.changeType}
                      </span>
                      <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                        {formatDate(c.firstObservedAt)}
                      </span>
                    </div>
                    <div className="mt-1.5 text-xs font-medium text-foreground">{c.summary}</div>
                    <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                      {c.canonicalUrl}
                    </div>
                  </button>
                ))}
              </div>

              <div className="lg:col-span-2">
                {selectedEvidence ? (
                  <div className="sticky top-20 rounded-none border border-border bg-card p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-foreground">
                        Evidence Record
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {selectedEvidence.evidence.detectionMethod}
                      </span>
                    </div>
                    <div className="rounded-none border border-border bg-secondary/50 p-2.5 font-mono text-[10px] space-y-1 text-muted-foreground">
                      <div>prev: {selectedEvidence.evidence.previousSnapshotId}</div>
                      <div>curr: {selectedEvidence.evidence.currentSnapshotId}</div>
                      <div className="truncate">
                        hash: {selectedEvidence.evidence.previousContentHash.slice(0, 12)} →{' '}
                        {selectedEvidence.evidence.currentContentHash.slice(0, 12)}
                      </div>
                    </div>
                    {selectedEvidence.evidence.previousText && (
                      <div>
                        <div className="font-mono text-[10px] uppercase text-rose-700">
                          Previous Text
                        </div>
                        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-none border border-rose-200 bg-rose-50/60 p-2.5 font-mono text-[11px] text-rose-950">
                          {selectedEvidence.evidence.previousText}
                        </pre>
                      </div>
                    )}
                    {selectedEvidence.evidence.currentText && (
                      <div>
                        <div className="font-mono text-[10px] uppercase text-emerald-700">
                          Current Text
                        </div>
                        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-none border border-emerald-200 bg-emerald-50/60 p-2.5 font-mono text-[11px] text-emerald-950">
                          {selectedEvidence.evidence.currentText}
                        </pre>
                      </div>
                    )}
                    <div className="rounded-none border border-amber-200 bg-amber-50/70 p-2.5 text-[11px] text-amber-950">
                      <div>
                        <strong>First observed:</strong> {formatDate(selectedEvidence.firstObservedAt)}
                      </div>
                      <div>
                        <strong>Last observed unchanged:</strong>{' '}
                        {formatDate(selectedEvidence.lastObservedUnchangedAt)}
                      </div>
                      <div className="mt-1 text-[10px] opacity-80">
                        Exact change time is not asserted from discrete snapshots alone.
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleInspectSnapshot(selectedEvidence.previousSnapshotId)}
                        className="flex-1 rounded-none border border-border bg-background py-1.5 text-[11px] font-medium hover:bg-secondary cursor-pointer"
                      >
                        Inspect Previous
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleInspectSnapshot(selectedEvidence.currentSnapshotId)}
                        className="flex-1 rounded-none border border-border bg-background py-1.5 text-[11px] font-medium hover:bg-secondary cursor-pointer"
                      >
                        Inspect Current
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-none border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
                    Select a change record to inspect its exact evidence and hashes.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Timeline & Version Comparison */}
      {activeTab === 'timeline' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-none border border-border bg-card p-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={timelineUrl}
                onChange={(e) => setTimelineUrl(e.target.value)}
                placeholder="Filter by URL (optional)"
                className="h-9 flex-1 rounded-none border border-border bg-background px-3 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => void loadAll()}
                className="h-9 rounded-none border border-border bg-background px-4 text-xs font-medium hover:bg-secondary cursor-pointer"
              >
                Load Timeline
              </button>
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-center">
              <select
                value={prevId}
                onChange={(e) => setPrevId(e.target.value)}
                className="h-9 rounded-none border border-border bg-background px-2.5 font-mono text-xs"
              >
                <option value="">Select older snapshot...</option>
                {snapshots.map((s) => (
                  <option key={s.snapshotId} value={s.snapshotId}>
                    {s.snapshotId} · {formatDate(s.capturedAt)} · {s.canonicalUrl}
                  </option>
                ))}
              </select>
              <ArrowRight className="mx-auto size-4 text-muted-foreground" />
              <select
                value={currId}
                onChange={(e) => setCurrId(e.target.value)}
                className="h-9 rounded-none border border-border bg-background px-2.5 font-mono text-xs"
              >
                <option value="">Select newer snapshot...</option>
                {snapshots.map((s) => (
                  <option key={s.snapshotId} value={s.snapshotId}>
                    {s.snapshotId} · {formatDate(s.capturedAt)} · {s.canonicalUrl}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!prevId || !currId || comparing}
                onClick={() => void handleCompare('json')}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <GitCompare className="size-3.5" />
                <span>{comparing ? 'Comparing...' : 'Compare'}</span>
              </button>
            </div>
          </div>

          {comparison && (
            <div className="rounded-none border border-border bg-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'rounded border px-2 py-0.5 font-mono text-[10px] uppercase',
                      SEVERITY_STYLES[comparison.overallSeverity]
                    )}
                  >
                    {comparison.overallSeverity}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    Similarity: {(comparison.similarityScore * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        `temporal-compare-${comparison.previousSnapshot.snapshotId}-${comparison.currentSnapshot.snapshotId}.json`,
                        JSON.stringify(comparison, null, 2),
                        'application/json'
                      )
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-none border border-border px-2.5 text-xs hover:bg-secondary cursor-pointer"
                  >
                    <Download className="size-3.5" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCompare('markdown')}
                    className="inline-flex h-8 items-center gap-1 rounded-none border border-border px-2.5 text-xs hover:bg-secondary cursor-pointer"
                  >
                    <Download className="size-3.5" />
                    <span>Markdown</span>
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-none border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
                <div>{comparison.observationWindow.estimatedChangeInterval.note}</div>
              </div>

              {comparison.pricingChanges.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                    Pricing Changes
                  </h3>
                  <ul className="mt-1.5 space-y-1 text-xs">
                    {comparison.pricingChanges.map((p, idx) => (
                      <li
                        key={idx}
                        className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 font-mono text-rose-900"
                      >
                        {p.evidenceText}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {comparison.metadataDifferences.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                    Metadata Differences
                  </h3>
                  <div className="mt-1.5 space-y-1 font-mono text-xs">
                    {comparison.metadataDifferences.map((m) => (
                      <div key={m.field} className="rounded border border-border bg-secondary/40 px-3 py-1.5">
                        <span className="font-semibold">{m.field}:</span>{' '}
                        <span className="text-rose-700 line-through">{m.previousValue ?? '(none)'}</span>{' '}
                        → <span className="text-emerald-700">{m.currentValue ?? '(none)'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <h3 className="font-mono text-[11px] font-semibold uppercase text-rose-700">
                    Removed Passages ({comparison.removedPassages.length})
                  </h3>
                  <div className="mt-1.5 space-y-1.5">
                    {comparison.removedPassages.length === 0 && (
                      <div className="text-xs text-muted-foreground">None</div>
                    )}
                    {comparison.removedPassages.map((r, i) => (
                      <div
                        key={i}
                        className="rounded-none border border-rose-200 bg-rose-50/70 p-2.5 font-mono text-[11px] text-rose-950"
                      >
                        - {r.previousText}
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="font-mono text-[11px] font-semibold uppercase text-emerald-700">
                    Added Passages ({comparison.addedPassages.length})
                  </h3>
                  <div className="mt-1.5 space-y-1.5">
                    {comparison.addedPassages.length === 0 && (
                      <div className="text-xs text-muted-foreground">None</div>
                    )}
                    {comparison.addedPassages.map((a, i) => (
                      <div
                        key={i}
                        className="rounded-none border border-emerald-200 bg-emerald-50/70 p-2.5 font-mono text-[11px] text-emerald-950"
                      >
                        + {a.currentText}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {comparison.modifiedPassages.length > 0 && (
                <div>
                  <h3 className="font-mono text-[11px] font-semibold uppercase text-indigo-700">
                    Modified Passages ({comparison.modifiedPassages.length})
                  </h3>
                  <div className="mt-1.5 space-y-2">
                    {comparison.modifiedPassages.map((mod, i) => (
                      <div key={i} className="grid gap-2 rounded-none border border-border p-2.5 md:grid-cols-2">
                        <div className="rounded bg-rose-50 p-2 font-mono text-[11px] text-rose-950">
                          {mod.previousText}
                        </div>
                        <div className="rounded bg-emerald-50 p-2 font-mono text-[11px] text-emerald-950">
                          {mod.currentText}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Snapshot List */}
          <div className="overflow-hidden rounded-none border border-border bg-card">
            <div className="border-b border-border bg-secondary/40 px-4 py-2.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
              Historical Snapshots ({snapshots.length})
            </div>
            <div className="divide-y divide-border">
              {snapshots.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No snapshots captured yet.
                </div>
              ) : (
                snapshots.map((s) => (
                  <div
                    key={s.snapshotId}
                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {s.snapshotId}
                        </span>
                        <span className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {s.retrievalStrategy}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          Quality: {s.qualityScore}/100
                        </span>
                        {s.deduplicated && (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800">
                            deduped
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {s.title || s.canonicalUrl}
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {formatDate(s.capturedAt)} · sha256:{s.contentHash.slice(0, 12)} ·{' '}
                        {s.compressedBytes} B compressed
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleInspectSnapshot(s.snapshotId)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-none border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                    >
                      <Eye className="size-3.5" />
                      <span>Details</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Snapshot Inspector Modal */}
      {(inspectedSnapshot || inspectLoading) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Snapshot Details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-oz-ink p-4 backdrop-blur-xs"
        >
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-none border border-border bg-card shadow-float">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div>
                <div className="font-mono text-xs font-semibold text-foreground">
                  {inspectedSnapshot?.snapshotId || 'Loading snapshot...'}
                </div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {inspectedSnapshot?.canonicalUrl}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close snapshot details"
                onClick={() => setInspectedSnapshot(null)}
                className="rounded-none p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            {inspectLoading && !inspectedSnapshot ? (
              <div className="p-10 text-center text-xs text-muted-foreground">Loading...</div>
            ) : inspectedSnapshot ? (
              <div className="overflow-y-auto p-5 space-y-4">
                <div className="grid grid-cols-2 gap-3 rounded-none border border-border bg-secondary/40 p-3 font-mono text-[11px] sm:grid-cols-3">
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Captured</div>
                    <div>{formatDate(inspectedSnapshot.capturedAt)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Layer / HTTP</div>
                    <div>
                      {inspectedSnapshot.retrievalStrategy} · {inspectedSnapshot.httpStatus ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Quality</div>
                    <div>{inspectedSnapshot.qualityScore}/100</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">ETag</div>
                    <div className="truncate">{inspectedSnapshot.sourceEtag || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Last-Modified</div>
                    <div className="truncate">{inspectedSnapshot.sourceLastModified || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Extractor</div>
                    <div>{inspectedSnapshot.extractionVersion}</div>
                  </div>
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  Content SHA-256: <span className="text-foreground">{inspectedSnapshot.contentHash}</span>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    Extracted Content (Immutable)
                  </div>
                  <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-none border border-border bg-background p-3 font-mono text-xs text-foreground">
                    {inspectedSnapshot.extractedContent}
                  </pre>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
