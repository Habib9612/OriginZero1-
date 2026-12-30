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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Global Intelligence · Beta
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Knowledge Graph
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Inspect evidence-backed entity relationships, run bounded graph traversals, and monitor candidate queues.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-none border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-none border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          {error}
        </div>
      )}

      <div className="flex items-center gap-1 border-b border-border">
        <button
          type="button"
          onClick={() => setTab('explore')}
          className={cn(
            'inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors',
            tab === 'explore'
              ? 'border-brand-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <Network className="size-3.5" />
          <span>Graph Explorer</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('candidates')}
          className={cn(
            'inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors',
            tab === 'candidates'
              ? 'border-brand-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <GitBranch className="size-3.5" />
          <span>Candidates ({candidates.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('reviews')}
          className={cn(
            'inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors',
            tab === 'reviews'
              ? 'border-brand-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <span>Reviews ({reviews.length})</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading knowledge graph..." />
      ) : tab === 'explore' ? (
        <div className="space-y-4">
          <div className="rounded-none border border-border bg-card p-4 shadow-subtle flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Start Entity
              </label>
              <select
                value={selectedEntityId}
                onChange={(e) => setSelectedEntityId(e.target.value)}
                className="h-9 w-full rounded-none border border-border bg-background px-3 text-xs text-foreground"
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!selectedEntityId || exploreBusy}
                onClick={() => void handleInspectEntity(selectedEntityId)}
                className="inline-flex h-9 items-center rounded-none border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
              >
                Load Relationships
              </button>
              <button
                type="button"
                disabled={!selectedEntityId || exploreBusy}
                onClick={() => void handleTraverse()}
                className="inline-flex h-9 items-center rounded-none bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer disabled:opacity-50"
              >
                Traverse (depth 2)
              </button>
            </div>
          </div>

          <div className="rounded-none border border-border bg-card shadow-subtle overflow-hidden">
            <div className="border-b border-border px-4 py-2.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Relationships ({relationships.length})
            </div>
            {relationships.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted-foreground">
                Select an entity and click Load Relationships to inspect assertions.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-secondary/40 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5">Subject</th>
                      <th className="px-4 py-2.5">Predicate</th>
                      <th className="px-4 py-2.5">Object</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Corroborations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {relationships.map((rel) => (
                      <tr key={rel.assertionId}>
                        <td className="px-4 py-3 font-mono text-[11px]">{rel.subjectEntityId}</td>
                        <td className="px-4 py-3 font-mono text-[11px] font-medium text-brand-accent">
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
            <div className="rounded-none border border-border bg-card p-4 shadow-subtle space-y-2">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                <span>Traversal Result</span>
                <span>
                  {traversal.nodes?.length ?? 0} nodes ·{' '}
                  {traversal.edges?.length ?? traversal.relationships?.length ?? 0} edges
                  {traversal.truncated ? ' (truncated)' : ''}
                </span>
              </div>
              <pre className="max-h-64 overflow-auto rounded-none border border-border bg-secondary/40 p-3 font-mono text-[11px] text-foreground">
                {JSON.stringify(traversal, null, 2)}
              </pre>
            </div>
          )}
        </div>
      ) : tab === 'candidates' ? (
        <div className="rounded-none border border-border bg-card shadow-subtle overflow-hidden">
          {candidates.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              No extracted relationship candidates yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-secondary/40 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Predicate</th>
                    <th className="px-4 py-2.5">Subject → Object</th>
                    <th className="px-4 py-2.5">Confidence</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Observed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {candidates.map((cand) => (
                    <tr key={cand.candidateId}>
                      <td className="px-4 py-3 font-mono text-[11px] font-medium text-foreground">
                        {cand.proposedPredicateKey}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {cand.subjectEntityId || '—'} → {cand.objectEntityId || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums">
                        {Math.round((cand.extractionConfidence || 0) * 100)}%
                      </td>
                      <td className="px-4 py-3 font-mono text-[10px] uppercase">{cand.status}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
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
            <div className="rounded-none border border-border bg-card p-8 text-center text-xs text-muted-foreground shadow-subtle">
              No relationship reviews pending.
            </div>
          ) : (
            reviews.map((rev) => (
              <div key={rev.reviewId} className="rounded-none border border-border bg-card p-4 shadow-subtle space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {rev.reviewKind}
                  </span>
                  <span className="inline-flex rounded-full border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] uppercase">
                    {rev.status}
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {formatGieDateTime(rev.createdAt)}
                  </span>
                </div>
                <p className="text-sm text-foreground">{rev.reason}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
