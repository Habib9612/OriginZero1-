import { useCallback, useEffect, useState } from 'react';
import { Check, Clock, RefreshCw, Users, X } from 'lucide-react';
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

interface EntityItem {
  entityId: string;
  tenantScope: string;
  entityTypeUri: string;
  canonicalName: string;
  language: string;
  script: string;
  status: string;
  lastObservedAt: string;
  updatedAt: string;
}

interface EntityReviewItem {
  reviewId: string;
  tenantScope: string;
  reviewKind: string;
  status: 'pending' | 'approved' | 'rejected' | 'deferred';
  primaryEntityId: string | null;
  candidateEntityId: string | null;
  reason: string;
  decisionNotes: string | null;
  createdAt: string;
}

export function GieEntitiesSection() {
  const { status, loading: statusLoading, reload: reloadStatus } = useGieStatus();
  const [tab, setTab] = useState<'entities' | 'reviews'>('entities');
  const [entities, setEntities] = useState<EntityItem[]>([]);
  const [reviews, setReviews] = useState<EntityReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entRes, revRes] = await Promise.all([
        apiRequest<{ entities: EntityItem[] }>('/api/v1/gie/entities?limit=100'),
        apiRequest<{ reviews: EntityReviewItem[] }>('/api/v1/gie/entities/reviews?limit=100'),
      ]);
      setDisabled(false);
      setEntities(entRes.entities || []);
      setReviews(revRes.reviews || []);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load entity intelligence data.');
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

  const handleDecide = async (
    reviewId: string,
    decision: 'approved' | 'rejected' | 'deferred'
  ) => {
    setActionBusyId(reviewId);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/gie/entities/reviews/${encodeURIComponent(reviewId)}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          status: decision,
          notes: `Marked ${decision} from Global Intelligence console`,
        }),
      });
      setNotice(`Review ${reviewId} marked as ${decision}.`);
      await loadData();
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to submit review decision.');
      }
    } finally {
      setActionBusyId(null);
    }
  };

  if (statusLoading) return <GieLoadingCard label="Checking Global Intelligence status..." />;
  if (disabled || status?.enabled === false) {
    return (
      <GieDisabledEmptyState
        title="Entity Resolution & Review Queue"
        description="Multilingual entity normalization (en/ar/fr/ko), Fellegi-Sunter matching, identity history, and human-in-the-loop merge/split review queue."
        onRetry={() => {
          setDisabled(false);
          void reloadStatus();
        }}
      />
    );
  }

  const pendingCount = reviews.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Global Intelligence · Beta"
        title="Entity Resolution"
        subline="Browse canonical entities across scripts and languages, and resolve ambiguous match reviews."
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
          { label: 'Resolved Entities', value: String(entities.length), detail: 'Canonical identities' },
          { label: 'Pending Reviews', value: String(pendingCount), detail: 'Human-in-the-loop queue' },
          { label: 'Total Reviews', value: String(reviews.length), detail: 'Historical decisions' },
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

      <div className="flex flex-wrap items-center gap-1.5 border-b border-oz-ink pb-2">
        <button
          type="button"
          onClick={() => setTab('entities')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'entities'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <Users className="size-3.5" />
          <span>Resolved Entities ({entities.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('reviews')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'reviews'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <Clock className="size-3.5" />
          <span>Review Queue ({pendingCount} pending)</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading entity resolution data..." />
      ) : tab === 'entities' ? (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {entities.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No resolved entities"
              description="No canonical entities resolved yet."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Entity</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">Lang / Script</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Last Observed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {entities.map((ent) => (
                    <tr key={ent.entityId} className="hover:bg-oz-mist">
                      <td className="px-4 py-3">
                        <div className="font-medium text-oz-ink">{ent.canonicalName}</div>
                        <div className="font-mono text-[10px] text-oz-muted">{ent.entityId}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted max-w-[220px] truncate">
                        {ent.entityTypeUri.split('/').pop() || ent.entityTypeUri}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {ent.language} / {ent.script}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-none border border-oz-line bg-oz-stone px-2 py-0.5 font-mono text-[10px] uppercase">
                          {ent.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted whitespace-nowrap">
                        {formatGieDateTime(ent.lastObservedAt || ent.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {reviews.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="Queue is clear"
              description="No entity resolution reviews in the queue."
            />
          ) : (
            reviews.map((rev) => (
              <div
                key={rev.reviewId}
                className="rounded-none border border-oz-ink border-l-4 border-l-oz-indigo bg-oz-white p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                      {rev.reviewKind}
                    </span>
                    <span
                      className={cn(
                        'inline-flex rounded-none border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                        rev.status === 'pending'
                          ? 'border-amber-300 bg-amber-50 text-amber-800'
                          : rev.status === 'approved'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-oz-line bg-oz-mist text-oz-muted'
                      )}
                    >
                      {rev.status}
                    </span>
                    <span className="font-mono text-[10px] text-oz-muted">
                      {formatGieDateTime(rev.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm text-foreground">{rev.reason}</p>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    Primary: {rev.primaryEntityId || '—'} · Candidate: {rev.candidateEntityId || '—'}
                  </div>
                </div>

                {rev.status === 'pending' && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecide(rev.reviewId, 'approved')}
                      className="inline-flex h-8 items-center gap-1 rounded-none bg-emerald-700 px-2.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="size-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecide(rev.reviewId, 'deferred')}
                      className="inline-flex h-8 items-center gap-1 rounded-none border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
                    >
                      <span>Defer</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecide(rev.reviewId, 'rejected')}
                      className="inline-flex h-8 items-center gap-1 rounded-none border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-800 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
                    >
                      <X className="size-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
