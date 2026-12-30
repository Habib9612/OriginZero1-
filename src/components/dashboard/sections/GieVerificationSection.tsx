import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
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

interface ClaimItem {
  claimId: string;
  subjectLabel: string;
  predicateKey: string;
  objectLabel: string | null;
  literalValueText: string | null;
  verificationStatus: string;
  freshnessStatus: string;
  impactLevel: string;
  updatedAt: string;
}

interface ContradictionItem {
  contradictionId: string;
  primaryClaimId: string;
  conflictingClaimId: string | null;
  contradictionType: string;
  isTrueContradiction: boolean;
  severity: string;
  explanation: string;
  status: string;
  detectedAt: string;
}

interface SourceAssessmentItem {
  assessmentId: string;
  sourceId: string;
  contextDomain: string;
  sourceRole: string;
  contextualReliabilityScore: number;
  isOriginalPublication: boolean;
  assessedAt: string;
}

interface VerificationReviewItem {
  reviewId: string;
  claimId: string;
  reviewKind: string;
  status: 'pending' | 'approved' | 'rejected' | 'deferred';
  previousStatus: string;
  reason: string;
  createdAt: string;
}

export function GieVerificationSection() {
  const { status, loading: statusLoading, reload: reloadStatus } = useGieStatus();
  const [tab, setTab] = useState<'claims' | 'contradictions' | 'sources' | 'reviews'>('claims');
  const [claims, setClaims] = useState<ClaimItem[]>([]);
  const [contradictions, setContradictions] = useState<ContradictionItem[]>([]);
  const [sources, setSources] = useState<SourceAssessmentItem[]>([]);
  const [reviews, setReviews] = useState<VerificationReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [claimRes, contraRes, srcRes, revRes] = await Promise.all([
        apiRequest<{ claims: ClaimItem[] }>('/api/v1/gie/verification/claims?limit=100'),
        apiRequest<{ contradictions: ContradictionItem[] }>(
          '/api/v1/gie/verification/contradictions?limit=100'
        ),
        apiRequest<{ sourceAssessments: SourceAssessmentItem[] }>(
          '/api/v1/gie/verification/sources?limit=100'
        ),
        apiRequest<{ reviews: VerificationReviewItem[] }>(
          '/api/v1/gie/verification/reviews?limit=100'
        ),
      ]);
      setDisabled(false);
      setClaims(claimRes.claims || []);
      setContradictions(contraRes.contradictions || []);
      setSources(srcRes.sourceAssessments || []);
      setReviews(revRes.reviews || []);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load verification engine data.');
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

  const handleDecideReview = async (
    reviewId: string,
    decision: 'approved' | 'rejected' | 'deferred'
  ) => {
    setActionBusyId(reviewId);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/gie/verification/reviews/${encodeURIComponent(reviewId)}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reason: `Reviewer marked ${decision} in Global Intelligence console`,
        }),
      });
      setNotice(`Verification review ${reviewId} marked as ${decision}.`);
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
        title="Claim Verification & Reasoning"
        description="Evaluate claims against independent sources, surface true contradictions, score contextual source reliability, and manage human verification reviews."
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
            Verification & Reasoning
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Audit claim verification statuses, contradictions, source reliability assessments, and review decisions.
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
      {notice && (
        <div className="rounded-none border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-border">
        <button
          type="button"
          onClick={() => setTab('claims')}
          className={cn(
            'inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors',
            tab === 'claims'
              ? 'border-brand-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <CheckCircle2 className="size-3.5" />
          <span>Claims ({claims.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('contradictions')}
          className={cn(
            'inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors',
            tab === 'contradictions'
              ? 'border-brand-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <AlertTriangle className="size-3.5" />
          <span>Contradictions ({contradictions.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('sources')}
          className={cn(
            'inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2 text-xs font-medium cursor-pointer transition-colors',
            tab === 'sources'
              ? 'border-brand-accent text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <ShieldCheck className="size-3.5" />
          <span>Sources ({sources.length})</span>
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
          <span>Reviews ({reviews.filter((r) => r.status === 'pending').length} pending)</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading verification records..." />
      ) : tab === 'claims' ? (
        <div className="rounded-none border border-border bg-card shadow-subtle overflow-hidden">
          {claims.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              No claims submitted for verification yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-secondary/40 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Claim</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Freshness</th>
                    <th className="px-4 py-2.5">Impact</th>
                    <th className="px-4 py-2.5">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {claims.map((claim) => (
                    <tr key={claim.claimId}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">
                          {claim.subjectLabel}{' '}
                          <span className="font-mono text-brand-accent">{claim.predicateKey}</span>{' '}
                          {claim.objectLabel || claim.literalValueText || '—'}
                        </div>
                        <div className="font-mono text-[10px] text-muted-foreground">{claim.claimId}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-full border border-border bg-secondary/70 px-2 py-0.5 font-mono text-[10px]">
                          {claim.verificationStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {claim.freshnessStatus}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] uppercase">{claim.impactLevel}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {formatGieDateTime(claim.updatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'contradictions' ? (
        <div className="space-y-3">
          {contradictions.length === 0 ? (
            <div className="rounded-none border border-border bg-card p-8 text-center text-xs text-muted-foreground shadow-subtle">
              No contradictions detected.
            </div>
          ) : (
            contradictions.map((c) => (
              <div key={c.contradictionId} className="rounded-none border border-border bg-card p-4 shadow-subtle space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {c.contradictionType}
                  </span>
                  <span
                    className={cn(
                      'inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase',
                      c.isTrueContradiction
                        ? 'border-rose-200 bg-rose-50 text-rose-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    )}
                  >
                    {c.isTrueContradiction ? 'true conflict' : 'apparent conflict'} · {c.severity}
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {formatGieDateTime(c.detectedAt)}
                  </span>
                </div>
                <p className="text-sm text-foreground">{c.explanation}</p>
                <div className="font-mono text-[11px] text-muted-foreground">
                  Primary: {c.primaryClaimId} · Conflicting: {c.conflictingClaimId || '—'}
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === 'sources' ? (
        <div className="rounded-none border border-border bg-card shadow-subtle overflow-hidden">
          {sources.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              No source reliability assessments recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-secondary/40 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Source ID</th>
                    <th className="px-4 py-2.5">Domain</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Score</th>
                    <th className="px-4 py-2.5">Assessed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sources.map((src) => (
                    <tr key={src.assessmentId}>
                      <td className="px-4 py-3 font-mono text-[11px] text-foreground">{src.sourceId}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{src.contextDomain}</td>
                      <td className="px-4 py-3 font-mono text-[11px]">{src.sourceRole}</td>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums">
                        {Math.round((src.contextualReliabilityScore || 0) * 100)}%
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {formatGieDateTime(src.assessedAt)}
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
              No verification reviews in the queue.
            </div>
          ) : (
            reviews.map((rev) => (
              <div
                key={rev.reviewId}
                className="rounded-none border border-border bg-card p-4 shadow-subtle flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1 min-w-0">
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
                  <div className="font-mono text-[11px] text-muted-foreground">
                    Claim: {rev.claimId} · Previous: {rev.previousStatus}
                  </div>
                </div>

                {rev.status === 'pending' && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecideReview(rev.reviewId, 'approved')}
                      className="inline-flex h-8 items-center gap-1 rounded-none bg-emerald-700 px-2.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="size-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecideReview(rev.reviewId, 'deferred')}
                      className="inline-flex h-8 items-center gap-1 rounded-none border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer disabled:opacity-50"
                    >
                      <span>Defer</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecideReview(rev.reviewId, 'rejected')}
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
