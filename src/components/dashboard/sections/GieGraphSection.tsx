import { useCallback, useEffect, useState } from 'react';
import { GitBranch, Network, RefreshCw } from 'lucide-react';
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

interface GraphEntitySummary {
  entityId: string;
  canonicalName: string;
  entityTypeUri: string;
}

interface RelationshipCandidateItem {
  candidateId: string;
  subjectEntityId: string | null;
  proposedPredicateKey: string;
  objectEntityId: string | null;
  status: string;
  extractionConfidence: number;
  observedAt: string;
}

interface RelationshipReviewItem {
  reviewId: string;
  reviewKind: string;
  status: string;
  candidateId: string | null;
  assertionId: string | null;
  reason: string;
  createdAt: string;
}

interface RelationshipAssertionItem {
  assertionId: string;
  subjectEntityId: string;
  predicateKey: string;
  objectEntityId: string;
  verificationStatus: string;
  evidenceQuality: number;
  independentCorroborationCount: number;
  validFrom: string | null;
  validUntil: string | null;
}

interface TraversalResponse {
  nodes?: Array<{ entityId?: string; canonicalName?: string; depth?: number }>;
  edges?: Array<{ assertionId?: string; subjectEntityId?: string; predicateKey?: string; objectEntityId?: string }>;
  relationships?: RelationshipAssertionItem[];
  truncated?: boolean;
}

export function GieGraphSection() {
  const { status, loading: statusLoading, reload: reloadStatus } = useGieStatus();
  const [tab, setTab] = useState<'explore' | 'candidates' | 'reviews'>('explore');
  const [entities, setEntities] = useState<GraphEntitySummary[]>([]);
  const [candidates, setCandidates] = useState<RelationshipCandidateItem[]>([]);
  const [reviews, setReviews] = useState<RelationshipReviewItem[]>([]);
  const [selectedEntityId, setSelectedEntityId] = useState('');
  const [relationships, setRelationships] = useState<RelationshipAssertionItem[]>([]);
  const [traversal, setTraversal] = useState<TraversalResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exploreBusy, setExploreBusy] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entRes, candRes, revRes] = await Promise.all([
        apiRequest<{ entities: GraphEntitySummary[] }>('/api/v1/gie/entities?limit=100'),
        apiRequest<{ candidates: RelationshipCandidateItem[] }>(
          '/api/v1/gie/relationships/candidates?limit=100'
        ),
        apiRequest<{ reviews: RelationshipReviewItem[] }>(
          '/api/v1/gie/relationships/reviews?limit=100'
        ),
      ]);
      setDisabled(false);
      const loadedEntities = entRes.entities || [];
      setEntities(loadedEntities);
      setCandidates(candRes.candidates || []);
      setReviews(revRes.reviews || []);
      setSelectedEntityId((prev) => prev || loadedEntities[0]?.entityId || '');
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load knowledge graph data.');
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

  const handleInspectEntity = async (entityId: string) => {
    if (!entityId) return;
    setExploreBusy(true);
    setError(null);
    setTraversal(null);
    try {
      const relRes = await apiRequest<{ relationships: RelationshipAssertionItem[] }>(
        `/api/v1/gie/relationships/entity/${encodeURIComponent(entityId)}?includeEvidence=true&limit=50`
      );
      setRelationships(relRes.relationships || []);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load entity relationships.');
      }
    } finally {
      setExploreBusy(false);
    }
  };

  const handleTraverse = async () => {
    if (!selectedEntityId) return;
    setExploreBusy(true);
    setError(null);
    try {
      const res = await apiRequest<TraversalResponse>('/api/v1/gie/graph/traverse', {
        method: 'POST',
        body: JSON.stringify({
          startEntityId: selectedEntityId,
          maxDepth: 2,
          maxNodes: 25,
          maxRelationships: 50,
        }),
      });
      setTraversal(res);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Graph traversal failed.');
      }
    } finally {
      setExploreBusy(false);
    }
  };

  if (statusLoading) return <GieLoadingCard label="Checking Global Intelligence status..." />;
  if (disabled || status?.enabled === false) {
    return (
      <GieDisabledEmptyState
        title="Evidence-Backed Knowledge Graph"
        description="Explore relationships that track when facts were true, multi-step graph links, extracted candidates, and review queues."
        onRetry={() => {
          setDisabled(false);
          void reloadStatus();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Global Intelligence · Beta"
        title="Knowledge Graph"
        subline="Inspect evidence-backed entity relationships, run bounded graph traversals, and monitor candidate queues."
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
          { label: 'Entities', value: String(entities.length), detail: 'Traversable nodes' },
          { label: 'Candidates', value: String(candidates.length), detail: 'Extracted edges' },
          { label: 'Reviews', value: String(reviews.length), detail: 'Pending verification' },
        ]}
      />

      {error && (
        <div className="rounded-none border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-oz-ink pb-2">
        <button
          type="button"
          onClick={() => setTab('explore')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'explore'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <Network className="size-3.5" />
          <span>Graph Explorer</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('candidates')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'candidates'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <GitBranch className="size-3.5" />
          <span>Candidates ({candidates.length})</span>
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
          <span>Reviews ({reviews.length})</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading knowledge graph..." />
      ) : tab === 'explore' ? (
        <div className="space-y-4">
          <div className="rounded-none border border-oz-ink bg-oz-stone p-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                Start Entity
              </label>
              <select
                value={selectedEntityId}
                onChange={(e) => setSelectedEntityId(e.target.value)}
                className="h-9 w-full rounded-none border border-oz-ink bg-oz-white px-3 text-xs text-oz-ink"
              >
                {entities.length === 0 ? (
                  <option value="">No entities available</option>
                ) : (
                  entities.map((ent) => (
                    <option key={ent.entityId} value={ent.entityId}>
                      {ent.canonicalName} ({ent.entityId})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!selectedEntityId || exploreBusy}
                onClick={() => void handleInspectEntity(selectedEntityId)}
                className="inline-flex h-9 items-center rounded-none border border-oz-ink bg-oz-white px-3.5 text-xs font-semibold text-oz-ink hover:bg-oz-mist cursor-pointer disabled:opacity-50"
              >
                Load Relationships
              </button>
              <button
                type="button"
                disabled={!selectedEntityId || exploreBusy}
                onClick={() => void handleTraverse()}
                className="inline-flex h-9 items-center rounded-none bg-oz-ink px-3.5 text-xs font-semibold text-oz-lime hover:bg-oz-indigo hover:text-oz-white cursor-pointer disabled:opacity-50 transition-colors"
              >
                Traverse (depth 2)
              </button>
            </div>
          </div>

          <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
            <div className="border-b border-oz-ink bg-oz-stone px-4 py-2.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-oz-ink">
              Relationships ({relationships.length})
            </div>
            {relationships.length === 0 ? (
              <EmptyState
                icon={Network}
                title="No relationships loaded"
                description="Select an entity and click Load Relationships to inspect assertions."
                className="border-0"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-oz-line bg-oz-mist font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    <tr>
                      <th className="px-4 py-2.5">Subject</th>
                      <th className="px-4 py-2.5">Predicate</th>
                      <th className="px-4 py-2.5">Object</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Corroborations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-oz-line">
                    {relationships.map((rel) => (
                      <tr key={rel.assertionId} className="hover:bg-oz-mist">
                        <td className="px-4 py-3 font-mono text-[11px]">{rel.subjectEntityId}</td>
                        <td className="px-4 py-3 font-mono text-[11px] font-semibold text-oz-indigo">
                          {rel.predicateKey}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px]">{rel.objectEntityId}</td>
                        <td className="px-4 py-3 font-mono text-[10px] uppercase">
                          {rel.verificationStatus}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] tabular-nums">
                          {rel.independentCorroborationCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {traversal && (
            <div className="rounded-none border border-oz-ink bg-oz-ink p-4 space-y-2">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-oz-lime">
                <span>Traversal Result</span>
                <span>
                  {traversal.nodes?.length ?? 0} nodes ·{' '}
                  {traversal.edges?.length ?? traversal.relationships?.length ?? 0} edges
                  {traversal.truncated ? ' (truncated)' : ''}
                </span>
              </div>
              <pre className="max-h-64 overflow-auto rounded-none border border-oz-white/15 bg-oz-ink p-3 font-mono text-[11px] text-oz-stone">
                {JSON.stringify(traversal, null, 2)}
              </pre>
            </div>
          )}
        </div>
      ) : tab === 'candidates' ? (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {candidates.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title="No candidates extracted"
              description="No extracted relationship candidates yet."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Predicate</th>
                    <th className="px-4 py-2.5">Subject → Object</th>
                    <th className="px-4 py-2.5">Confidence</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Observed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {candidates.map((cand) => (
                    <tr key={cand.candidateId} className="hover:bg-oz-mist">
                      <td className="px-4 py-3 font-mono text-[11px] font-medium text-oz-ink">
                        {cand.proposedPredicateKey}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted">
                        {cand.subjectEntityId || '—'} → {cand.objectEntityId || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums">
                        {Math.round((cand.extractionConfidence || 0) * 100)}%
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">{cand.status}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted whitespace-nowrap">
                        {formatGieDateTime(cand.observedAt)}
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
              icon={Network}
              title="No relationship reviews"
              description="No relationship reviews pending."
            />
          ) : (
            reviews.map((rev) => (
              <div key={rev.reviewId} className="rounded-none border border-oz-ink border-l-4 border-l-oz-indigo bg-oz-white p-4 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    {rev.reviewKind}
                  </span>
                  <span className="inline-flex rounded-none border border-oz-line bg-oz-stone px-2 py-0.5 font-mono text-[10px] uppercase">
                    {rev.status}
                  </span>
                  <span className="font-mono text-[10px] text-oz-muted">
                    {formatGieDateTime(rev.createdAt)}
                  </span>
                </div>
                <p className="text-sm text-oz-ink">{rev.reason}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
