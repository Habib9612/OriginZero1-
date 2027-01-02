import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Inbox,
  Play,
  Radio,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import {
  formatGieDateTime,
  GieDisabledEmptyState,
  GieLoadingCard,
  isGieDisabledError,
  useGieStatus,
} from '@/src/components/dashboard/sections/GieShared';
import { EmptyState, PageHero, StatStrip } from '@/src/components/shared/page';

interface AcquisitionRunItem {
  runId: string;
  sourceType: 'url' | 'document' | 'snapshot';
  sourceRef: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  signalsExtracted: number;
  proposalsCreated: number;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface AcquisitionSignalItem {
  signalId: string;
  runId: string;
  signalType: 'entity' | 'relationship' | 'claim';
  confidence: number;
  status: 'pending' | 'proposed' | 'rejected' | 'accepted';
  reviewRefId: string | null;
  reviewReason: string | null;
  createdAt: string;
  payload: {
    kind: 'entity' | 'relationship' | 'claim';
    name?: string;
    entityTypeLabel?: string;
    context?: string;
    subjectName?: string;
    predicateKey?: string;
    objectName?: string;
    statement?: string;
    literalValueText?: string;
    provenance?: {
      sourceType: string;
      sourceRef: string;
      extractionMethod: string;
      evidenceSpan: string;
    };
  };
}

interface AcquisitionStats {
  totalRuns: number;
  totalSignals: number;
  pendingSignals: number;
  proposedSignals: number;
  acceptedSignals: number;
  rejectedSignals: number;
  acceptanceRate: number;
}

function signalTitle(s: AcquisitionSignalItem): string {
  const p = s.payload;
  if (p.kind === 'entity') {
    return `${p.name || 'Entity'} (${p.entityTypeLabel || 'Entity'})`;
  }
  if (p.kind === 'relationship') {
    return `${p.subjectName || '?'} —${p.predicateKey || 'RELATED'}→ ${p.objectName || '?'}`;
  }
  return p.statement || `${p.subjectName || '?'} ${p.predicateKey || ''} ${p.literalValueText || ''}`.trim();
}

export function GieAcquisitionSection() {
  const { status, loading: statusLoading, reload: reloadStatus } = useGieStatus();
  const [tab, setTab] = useState<'inbox' | 'runs'>('inbox');
  const [runs, setRuns] = useState<AcquisitionRunItem[]>([]);
  const [signals, setSignals] = useState<AcquisitionSignalItem[]>([]);
  const [stats, setStats] = useState<AcquisitionStats | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'entity' | 'relationship' | 'claim'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'proposed' | 'rejected' | 'accepted'>('all');

  const [sourceType, setSourceType] = useState<'url' | 'document'>('url');
  const [sourceRef, setSourceRef] = useState('');
  const [sourceContent, setSourceContent] = useState('');
  const [running, setRunning] = useState(false);

  const [loading, setLoading] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [runsRes, sigRes, statsRes] = await Promise.all([
        apiRequest<{ runs: AcquisitionRunItem[] }>('/api/v1/gie/acquisition/runs'),
        apiRequest<{ signals: AcquisitionSignalItem[] }>('/api/v1/gie/acquisition/signals'),
        apiRequest<{ stats: AcquisitionStats }>('/api/v1/gie/acquisition/stats'),
      ]);
      setDisabled(false);
      setRuns(runsRes.runs || []);
      setSignals(sigRes.signals || []);
      setStats(statsRes.stats || null);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load signal acquisition data.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status?.enabled) {
      void loadData();
    }
  }, [status?.enabled, loadData]);

  const handleTriggerRun = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!sourceRef.trim()) {
        setError('Enter a URL or vault document ID.');
        return;
      }
      setRunning(true);
      setError(null);
      setNotice(null);
      try {
        const body: Record<string, unknown> = {
          sourceType,
          sourceRef: sourceRef.trim(),
        };
        if (sourceContent.trim()) {
          if (sourceType === 'url' && /<[a-z][\s\S]*>/i.test(sourceContent)) {
            body.html = sourceContent;
          } else {
            body.text = sourceContent;
          }
        }
        const res = await apiRequest<{
          run: AcquisitionRunItem;
          signals: AcquisitionSignalItem[];
          deduplicatedCount?: number;
        }>('/api/v1/gie/acquisition/runs', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        setNotice(
          `Extracted ${res.run.signalsExtracted} new signal(s)` +
            (res.deduplicatedCount ? ` (${res.deduplicatedCount} duplicate(s) skipped).` : '.')
        );
        setSourceContent('');
        await loadData();
        setTab('inbox');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to run signal extraction.');
      } finally {
        setRunning(false);
      }
    },
    [sourceType, sourceRef, sourceContent, loadData]
  );

  const handlePropose = useCallback(
    async (signalId: string) => {
      setBusyId(signalId);
      setError(null);
      setNotice(null);
      try {
        const res = await apiRequest<{ queue: string; reviewRefId: string }>(
          `/api/v1/gie/acquisition/signals/${encodeURIComponent(signalId)}/propose`,
          { method: 'POST' }
        );
        setNotice(`Sent signal to ${res.queue.replace('_', ' ')} queue (${res.reviewRefId}).`);
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to send signal to review.');
      } finally {
        setBusyId(null);
      }
    },
    [loadData]
  );

  const handleReject = useCallback(
    async (signalId: string) => {
      setBusyId(signalId);
      setError(null);
      setNotice(null);
      try {
        await apiRequest(`/api/v1/gie/acquisition/signals/${encodeURIComponent(signalId)}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason: 'Rejected from Signals & Acquisition inbox.' }),
        });
        setNotice('Signal rejected.');
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to reject signal.');
      } finally {
        setBusyId(null);
      }
    },
    [loadData]
  );

  if (statusLoading) return <GieLoadingCard label="Checking Global Intelligence status..." />;
  if (disabled || status?.enabled === false) {
    return (
      <GieDisabledEmptyState
        title="Signals & Acquisition"
        description="Extract candidate entities, relationships, and claims from retrieved pages and documents into review queues."
        onRetry={() => {
          setDisabled(false);
          void reloadStatus();
        }}
      />
    );
  }

  const filteredSignals = signals.filter((s) => {
    if (typeFilter !== 'all' && s.signalType !== typeFilter) return false;
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    return true;
  });

  const acceptRatePct = stats ? `${Math.round(stats.acceptanceRate * 100)}%` : '0%';

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Global Intelligence · Beta"
        title="Signals & Acquisition"
        subline="Extract candidate entities, relationships, and claims into human review queues."
        actions={
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 text-xs font-semibold text-oz-ink hover:bg-oz-stone cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        }
      />

      <StatStrip
        compact
        variant="stone"
        stats={[
          { label: 'Pending Signals', value: String(stats?.pendingSignals ?? 0), detail: `${stats?.totalSignals ?? 0} total extracted` },
          { label: 'Proposals Created', value: String(stats?.proposedSignals ?? 0), detail: 'Sent to review queues' },
          { label: 'Acceptance Rate', value: acceptRatePct, detail: `${stats?.totalRuns ?? 0} acquisition runs` },
        ]}
      />

      {error && (
        <div className="rounded-none border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-none border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* Run trigger form */}
      <form
        onSubmit={(e) => void handleTriggerRun(e)}
        className="rounded-none border border-oz-ink bg-oz-white p-4 space-y-3"
      >
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-oz-muted">
          <Play className="size-3.5" />
          <span>Run Signal Extraction</span>
        </div>
        <div className="grid gap-3 md:grid-cols-12">
          <select
            aria-label="Source type"
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value as 'url' | 'document')}
            className="md:col-span-2 rounded-none border border-oz-ink bg-oz-white px-2.5 py-2 text-xs"
          >
            <option value="url">Web URL</option>
            <option value="document">Vault Document</option>
          </select>
          <input
            type="text"
            value={sourceRef}
            onChange={(e) => setSourceRef(e.target.value)}
            placeholder={sourceType === 'url' ? 'https://example.com/article' : 'art_document_id'}
            className="md:col-span-8 rounded-none border border-oz-ink bg-oz-white px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={running}
            className="md:col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-none border border-oz-ink bg-oz-ink px-3 text-xs font-semibold text-oz-lime hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <Radio className="size-3.5" />
            <span>{running ? 'Running...' : 'Extract'}</span>
          </button>
        </div>
        <textarea
          rows={2}
          value={sourceContent}
          onChange={(e) => setSourceContent(e.target.value)}
          placeholder="Optional: paste HTML (JSON-LD / OpenGraph) or document text to analyze immediately without waiting for retrieval."
          className="w-full rounded-none border border-oz-line bg-oz-mist/40 px-3 py-2 text-xs"
        />
      </form>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-oz-ink pb-2">
        <button
          type="button"
          onClick={() => setTab('inbox')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'inbox'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <Inbox className="size-3.5" />
          <span>Signal Inbox ({signals.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('runs')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'runs'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <Radio className="size-3.5" />
          <span>Runs ({runs.length})</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading signals and runs..." />
      ) : tab === 'inbox' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'entity', 'relationship', 'claim'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={cn(
                    'rounded-none border px-2.5 py-1 font-mono text-[10px] uppercase font-semibold cursor-pointer',
                    typeFilter === t
                      ? 'border-oz-ink bg-oz-ink text-oz-lime'
                      : 'border-oz-line bg-oz-white text-oz-muted hover:text-oz-ink'
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'pending', 'proposed', 'rejected', 'accepted'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    'rounded-none border px-2.5 py-1 font-mono text-[10px] uppercase font-semibold cursor-pointer',
                    statusFilter === st
                      ? 'border-oz-ink bg-oz-ink text-oz-lime'
                      : 'border-oz-line bg-oz-white text-oz-muted hover:text-oz-ink'
                  )}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
            {filteredSignals.length === 0 ? (
              <EmptyState
                icon={Inbox}
                title="No signals in inbox"
                description="Run extraction on a URL or vault document to capture candidate entities, relationships, and claims."
                className="border-0"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    <tr>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5">Candidate</th>
                      <th className="px-4 py-2.5">Evidence</th>
                      <th className="px-4 py-2.5">Confidence</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-oz-line">
                    {filteredSignals.map((sig) => (
                      <tr key={sig.signalId}>
                        <td className="px-4 py-3 font-mono text-[10px] uppercase font-semibold">
                          {sig.signalType}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-oz-ink">{signalTitle(sig)}</div>
                          <div className="font-mono text-[10px] text-oz-muted">
                            {sig.payload.provenance?.extractionMethod || 'extracted'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-oz-muted max-w-[280px] truncate">
                          {sig.payload.provenance?.evidenceSpan || '—'}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] font-semibold">
                          {Math.round(sig.confidence * 100)}%
                        </td>
                        <td className="px-4 py-3 font-mono text-[10px] uppercase font-semibold">
                          {sig.status}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {sig.status === 'pending' ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyId === sig.signalId}
                                onClick={() => void handlePropose(sig.signalId)}
                                className="inline-flex items-center gap-1 rounded-none border border-oz-ink bg-oz-ink px-2 py-1 text-[10px] font-semibold uppercase text-oz-lime hover:opacity-90 cursor-pointer disabled:opacity-50"
                              >
                                <Send className="size-3" />
                                <span>Send to review</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === sig.signalId}
                                onClick={() => void handleReject(sig.signalId)}
                                className="inline-flex items-center gap-1 rounded-none border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-semibold uppercase text-rose-900 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
                              >
                                <X className="size-3" />
                                <span>Reject</span>
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-oz-muted">
                              {sig.status === 'proposed' && <Check className="size-3 text-emerald-700" />}
                              <span>{sig.reviewRefId || sig.status}</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {runs.length === 0 ? (
            <EmptyState
              icon={Radio}
              title="No acquisition runs yet"
              description="Trigger a URL or document extraction above to record your first run."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Source</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Signals Extracted</th>
                    <th className="px-4 py-2.5">Proposals Created</th>
                    <th className="px-4 py-2.5">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {runs.map((r) => (
                    <tr key={r.runId}>
                      <td className="px-4 py-3">
                        <div className="font-mono text-[11px] font-semibold text-oz-ink truncate max-w-[320px]">
                          {r.sourceRef}
                        </div>
                        <div className="font-mono text-[10px] uppercase text-oz-muted">
                          {r.sourceType}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase font-semibold">
                        {r.status}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">{r.signalsExtracted}</td>
                      <td className="px-4 py-3 font-mono text-[11px]">{r.proposalsCreated}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted whitespace-nowrap">
                        {formatGieDateTime(r.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
