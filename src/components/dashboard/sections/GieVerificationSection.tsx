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
import { EmptyState, PageHero, StatStrip } from '@/src/components/shared/page';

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
      <PageHero
        compact
        variant="violet"
        eyebrow="Global Intelligence · Beta"
        title="Verification & Reasoning"
        subline="Audit claim verification statuses, contradictions, source reliability assessments, and review decisions."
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
          { label: 'Claims', value: String(claims.length), detail: 'Audited statements' },
          { label: 'Contradictions', value: String(contradictions.length), detail: `${contradictions.filter((c) => c.isTrueContradiction).length} true conflicts` },
          { label: 'Sources', value: String(sources.length), detail: 'Reliability scored' },
          { label: 'Pending Reviews', value: String(reviews.filter((r) => r.status === 'pending').length), detail: 'Awaiting decision' },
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
          onClick={() => setTab('claims')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'claims'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <CheckCircle2 className="size-3.5" />
          <span>Claims ({claims.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('contradictions')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'contradictions'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <AlertTriangle className="size-3.5" />
          <span>Contradictions ({contradictions.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('sources')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'sources'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <ShieldCheck className="size-3.5" />
          <span>Sources ({sources.length})</span>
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
          <span>Reviews ({reviews.filter((r) => r.status === 'pending').length} pending)</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading verification records..." />
      ) : tab === 'claims' ? (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {claims.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title="No claims submitted"
              description="No claims submitted for verification yet."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Claim</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Freshness</th>
                    <th className="px-4 py-2.5">Impact</th>
                    <th className="px-4 py-2.5">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {claims.map((claim) => (
                    <tr key={claim.claimId} className="hover:bg-oz-mist">
                      <td className="px-4 py-3">
                        <div className="font-medium text-oz-ink">
                          {claim.subjectLabel}{' '}
                          <span className="font-mono text-oz-indigo">{claim.predicateKey}</span>{' '}
                          {claim.objectLabel || claim.literalValueText || '—'}
                        </div>
                        <div className="font-mono text-[10px] text-oz-muted">{claim.claimId}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-none border border-oz-line bg-oz-stone px-2 py-0.5 font-mono text-[10px] uppercase">
                          {claim.verificationStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted">
                        {claim.freshnessStatus}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] uppercase">{claim.impactLevel}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted whitespace-nowrap">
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
            <EmptyState
              icon={AlertTriangle}
              title="No contradictions detected"
              description="No contradictions detected."
            />
          ) : (
            contradictions.map((c) => (
              <div
                key={c.contradictionId}
                className={cn(
                  'rounded-none border border-oz-ink border-l-4 bg-oz-white p-4 space-y-1.5',
                  c.isTrueContradiction ? 'border-l-rose-600' : 'border-l-amber-500'
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    {c.contradictionType}
                  </span>
                  <span
                    className={cn(
                      'inline-flex rounded-none border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                      c.isTrueContradiction
                        ? 'border-rose-300 bg-rose-50 text-rose-800'
                        : 'border-amber-300 bg-amber-50 text-amber-800'
                    )}
                  >
                    {c.isTrueContradiction ? 'true conflict' : 'apparent conflict'} · {c.severity}
                  </span>
                  <span className="font-mono text-[10px] text-oz-muted">
                    {formatGieDateTime(c.detectedAt)}
                  </span>
                </div>
                <p className="text-sm text-oz-ink">{c.explanation}</p>
                <div className="font-mono text-[11px] text-oz-muted">
                  Primary: {c.primaryClaimId} · Conflicting: {c.conflictingClaimId || '—'}
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === 'sources' ? (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {sources.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="No source assessments"
              description="No source reliability assessments recorded yet."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Source ID</th>
                    <th className="px-4 py-2.5">Domain</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Score</th>
                    <th className="px-4 py-2.5">Assessed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {sources.map((src) => (
                    <tr key={src.assessmentId} className="hover:bg-oz-mist">
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-ink">{src.sourceId}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted">{src.contextDomain}</td>
                      <td className="px-4 py-3 font-mono text-[11px]">{src.sourceRole}</td>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums">
                        {Math.round((src.contextualReliabilityScore || 0) * 100)}%
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted whitespace-nowrap">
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
            <EmptyState
              icon={CheckCircle2}
              title="No verification reviews"
              description="No verification reviews in the queue."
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
                    <span className="inline-flex rounded-none border border-oz-line bg-oz-stone px-2 py-0.5 font-mono text-[10px] uppercase">
                      {rev.status}
                    </span>
                    <span className="font-mono text-[10px] text-oz-muted">
                      {formatGieDateTime(rev.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm text-oz-ink">{rev.reason}</p>
                  <div className="font-mono text-[11px] text-oz-muted">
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
                      className="inline-flex h-8 items-center gap-1 rounded-none border border-oz-ink bg-oz-white px-2.5 text-xs font-semibold text-oz-ink hover:bg-oz-stone cursor-pointer disabled:opacity-50"
                    >
                      <span>Defer</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusyId === rev.reviewId}
                      onClick={() => void handleDecideReview(rev.reviewId, 'rejected')}
                      className="inline-flex h-8 items-center gap-1 rounded-none border border-rose-300 bg-rose-50 px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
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
