import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Code2,
  GitCompareArrows,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sparkles,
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

interface OntologyItem {
  ontologyId: string;
  level: string;
  namespaceUri: string;
  domainKey: string | null;
  tenantScope: string;
  displayName: string;
  description: string;
  activeVersionId: string | null;
  isActive: boolean;
  updatedAt: string;
}

interface SourcePolicyItem {
  policyId: string;
  sourceKey: string;
  displayName: string;
  sourceCategory: string;
  tenantScope: string;
  licenceId: string;
  robotsPolicy: string;
  privacyClassification: string;
  commercialReuseAllowed: boolean;
  aiTrainingEligible: boolean;
  isActive: boolean;
  updatedAt: string;
}

interface OntologyVersionItem {
  versionId: string;
  semver: string;
  status: string;
  releaseNotes: string;
  publishedAt: string | null;
  createdAt: string;
}

interface OntologyTermOption {
  uri: string;
  key: string;
  label: string;
  kind: 'type' | 'predicate';
  deprecated?: boolean;
}

interface AlignmentProposalItem {
  proposalId: string;
  sourceOntologyId: string;
  sourceVersionId: string;
  targetOntologyId: string;
  localUri: string;
  targetUri: string;
  relation: 'exactMatch' | 'closeMatch' | 'narrowMatch' | 'broadMatch';
  confidence: number;
  band: 'suggested' | 'recommended';
  rationale: {
    itemKind: 'type' | 'predicate';
    lexicalScore: number;
    structuralScore: number;
    summary: string;
  };
  status: 'pending' | 'accepted' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

interface PromotionRequestItem {
  requestId: string;
  tenantScope: string;
  sourceOntologyId: string;
  sourceVersionId: string;
  typeUris: string[];
  targetLevel: 'domain' | 'core';
  targetDomainKey: string | null;
  justification: string;
  status: 'pending' | 'approved' | 'rejected' | 'merged';
  reviewedBy: string | null;
  reviewedAt: string | null;
  mergedVersionId: string | null;
  createdAt: string;
}

function shortUri(uri: string): string {
  const hashIdx = uri.lastIndexOf('#');
  if (hashIdx >= 0 && hashIdx < uri.length - 1) return uri.slice(hashIdx + 1);
  const slashIdx = uri.lastIndexOf('/');
  if (slashIdx >= 0 && slashIdx < uri.length - 1) return uri.slice(slashIdx + 1);
  return uri;
}

export function GieOntologySection() {
  const { status, loading: statusLoading, reload: reloadStatus } = useGieStatus();
  const [tab, setTab] = useState<'ontologies' | 'alignments' | 'promotions' | 'policies'>('ontologies');
  const [ontologies, setOntologies] = useState<OntologyItem[]>([]);
  const [policies, setPolicies] = useState<SourcePolicyItem[]>([]);
  const [proposals, setProposals] = useState<AlignmentProposalItem[]>([]);
  const [promotions, setPromotions] = useState<PromotionRequestItem[]>([]);
  const [alignmentFilter, setAlignmentFilter] = useState<'all' | 'pending' | 'accepted' | 'rejected'>('all');
  const [loading, setLoading] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedOntology, setSelectedOntology] = useState<OntologyItem | null>(null);
  const [versions, setVersions] = useState<OntologyVersionItem[]>([]);
  const [exportFormat, setExportFormat] = useState<'jsonld' | 'turtle' | 'shacl'>('jsonld');
  const [exportPreview, setExportPreview] = useState<string | null>(null);
  const [inspectorBusy, setInspectorBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Promote modal state
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteSource, setPromoteSource] = useState<OntologyItem | null>(null);
  const [promoteTerms, setPromoteTerms] = useState<OntologyTermOption[]>([]);
  const [promoteSelectedUris, setPromoteSelectedUris] = useState<string[]>([]);
  const [promoteTargetLevel, setPromoteTargetLevel] = useState<'domain' | 'core'>('domain');
  const [promoteDomainKey, setPromoteDomainKey] = useState('technology');
  const [promoteJustification, setPromoteJustification] = useState('');
  const [promoteBusy, setPromoteBusy] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ontRes, polRes, alnRes, prmRes] = await Promise.all([
        apiRequest<{ ontologies: OntologyItem[] }>('/api/v1/gie/ontologies'),
        apiRequest<{ policies: SourcePolicyItem[] }>('/api/v1/gie/sources/policies'),
        apiRequest<{ proposals: AlignmentProposalItem[] }>('/api/v1/gie/alignments').catch(() => ({
          proposals: [] as AlignmentProposalItem[],
        })),
        apiRequest<{ promotions: PromotionRequestItem[] }>('/api/v1/gie/promotions').catch(() => ({
          promotions: [] as PromotionRequestItem[],
        })),
      ]);
      setDisabled(false);
      setOntologies(ontRes.ontologies || []);
      setPolicies(polRes.policies || []);
      setProposals(alnRes.proposals || []);
      setPromotions(prmRes.promotions || []);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setDisabled(true);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load ontology registry.');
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

  const inspectOntology = useCallback(
    async (item: OntologyItem, format: 'jsonld' | 'turtle' | 'shacl' = exportFormat) => {
      setSelectedOntology(item);
      setExportFormat(format);
      setInspectorBusy(true);
      setExportPreview(null);
      try {
        const [verRes, rawRes] = await Promise.all([
          apiRequest<{ versions: OntologyVersionItem[] }>(
            `/api/v1/gie/ontologies/${encodeURIComponent(item.ontologyId)}/versions`
          ),
          apiRequest<unknown>(
            `/api/v1/gie/ontologies/${encodeURIComponent(item.ontologyId)}/export?format=${format}`
          ),
        ]);
        setVersions(verRes.versions || []);
        setExportPreview(
          typeof rawRes === 'string' ? rawRes : JSON.stringify(rawRes, null, 2)
        );
      } catch (err) {
        if (isGieDisabledError(err)) {
          setDisabled(true);
        } else {
          setExportPreview(err instanceof Error ? err.message : 'Unable to export ontology.');
        }
      } finally {
        setInspectorBusy(false);
      }
    },
    [exportFormat]
  );

  const handleAnalyzeAlignments = useCallback(
    async (ont: OntologyItem) => {
      setActionBusyId(`analyze:${ont.ontologyId}`);
      setError(null);
      setNotice(null);
      try {
        const res = await apiRequest<{ proposals: AlignmentProposalItem[] }>(
          `/api/v1/gie/ontologies/${encodeURIComponent(ont.ontologyId)}/alignments/compute`,
          { method: 'POST' }
        );
        setNotice(
          `Found ${res.proposals.length} candidate alignment(s) for ${ont.displayName}. Human review is required before anything is applied.`
        );
        await loadData();
        setTab('alignments');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to compute alignments.');
      } finally {
        setActionBusyId(null);
      }
    },
    [loadData]
  );

  const handleDecideProposal = useCallback(
    async (proposalId: string, decision: 'accepted' | 'rejected') => {
      setActionBusyId(proposalId);
      setError(null);
      setNotice(null);
      try {
        const res = await apiRequest<{
          proposal: AlignmentProposalItem;
          publishedVersion?: { semver?: string } | null;
        }>(`/api/v1/gie/alignments/${encodeURIComponent(proposalId)}/decide`, {
          method: 'POST',
          body: JSON.stringify({ decision }),
        });
        setNotice(
          decision === 'accepted'
            ? `Alignment accepted and published as v${res.publishedVersion?.semver || 'next'}.`
            : 'Alignment proposal rejected.'
        );
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to ${decision} proposal.`);
      } finally {
        setActionBusyId(null);
      }
    },
    [loadData]
  );

  const openPromoteModal = useCallback(async (ont: OntologyItem) => {
    setPromoteSource(ont);
    setPromoteError(null);
    setPromoteTerms([]);
    setPromoteSelectedUris([]);
    setPromoteJustification('');
    setPromoteTargetLevel('domain');
    setPromoteDomainKey('technology');
    setPromoteOpen(true);

    try {
      const detail = await apiRequest<{
        activeVersion: {
          definition: {
            types?: Array<{ uri: string; typeKey: string; label: string; deprecated?: boolean }>;
            predicates?: Array<{ uri: string; predicateKey: string; label: string; deprecated?: boolean }>;
          };
        } | null;
      }>(`/api/v1/gie/ontologies/${encodeURIComponent(ont.ontologyId)}`);

      const def = detail.activeVersion?.definition;
      const options: OntologyTermOption[] = [
        ...(def?.types || []).map((t) => ({
          uri: t.uri,
          key: t.typeKey,
          label: t.label,
          kind: 'type' as const,
          deprecated: t.deprecated,
        })),
        ...(def?.predicates || []).map((p) => ({
          uri: p.uri,
          key: p.predicateKey,
          label: p.label,
          kind: 'predicate' as const,
          deprecated: p.deprecated,
        })),
      ].filter((item) => !item.deprecated);
      setPromoteTerms(options);
    } catch (err) {
      setPromoteError(err instanceof Error ? err.message : 'Unable to load ontology terms.');
    }
  }, []);

  const handleSubmitPromotion = useCallback(async () => {
    if (!promoteSource) return;
    if (promoteSelectedUris.length === 0) {
      setPromoteError('Select at least one type or predicate to promote.');
      return;
    }
    if (promoteJustification.trim().length < 5) {
      setPromoteError('Provide a short justification (at least 5 characters).');
      return;
    }

    setPromoteBusy(true);
    setPromoteError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/v1/gie/ontologies/${encodeURIComponent(promoteSource.ontologyId)}/promotions`, {
        method: 'POST',
        body: JSON.stringify({
          typeUris: promoteSelectedUris,
          targetLevel: promoteTargetLevel,
          targetDomainKey: promoteTargetLevel === 'domain' ? promoteDomainKey.trim() : null,
          justification: promoteJustification.trim(),
        }),
      });
      setPromoteOpen(false);
      setNotice('Promotion request submitted for platform administrator review.');
      await loadData();
      setTab('promotions');
    } catch (err) {
      setPromoteError(err instanceof Error ? err.message : 'Failed to submit promotion request.');
    } finally {
      setPromoteBusy(false);
    }
  }, [
    promoteSource,
    promoteSelectedUris,
    promoteTargetLevel,
    promoteDomainKey,
    promoteJustification,
    loadData,
  ]);

  const handleReviewPromotion = useCallback(
    async (requestId: string, decision: 'approved' | 'rejected') => {
      setActionBusyId(requestId);
      setError(null);
      setNotice(null);
      try {
        const res = await apiRequest<{
          request: PromotionRequestItem;
          mergedVersionId?: string | null;
          targetOntologyId?: string;
        }>(`/api/v1/gie/promotions/${encodeURIComponent(requestId)}/review`, {
          method: 'POST',
          body: JSON.stringify({ decision }),
        });
        setNotice(
          decision === 'approved'
            ? `Promotion merged into ${res.targetOntologyId || 'target ontology'} (${res.mergedVersionId || 'new version'}).`
            : 'Promotion request rejected.'
        );
        await loadData();
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to ${decision} promotion request.`);
      } finally {
        setActionBusyId(null);
      }
    },
    [loadData]
  );

  if (statusLoading) return <GieLoadingCard label="Checking Global Intelligence status..." />;
  if (disabled || status?.enabled === false) {
    return (
      <GieDisabledEmptyState
        title="Data model"
        description="Define versioned schemas, validation rules, and source rights policies."
        onRetry={() => {
          setDisabled(false);
          void reloadStatus();
        }}
      />
    );
  }

  const pendingProposals = proposals.filter((p) => p.status === 'pending').length;
  const pendingPromotions = promotions.filter((p) => p.status === 'pending').length;
  const filteredProposals =
    alignmentFilter === 'all' ? proposals : proposals.filter((p) => p.status === alignmentFilter);
  const availableDomains = Array.from(
    new Set(ontologies.filter((o) => o.level === 'domain' && o.domainKey).map((o) => o.domainKey as string))
  );

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Global Intelligence · Beta"
        title="Data model"
        subline="Inspect schema versions, review alignments, promote custom types, and manage source rights."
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
          { label: 'Ontologies', value: String(ontologies.length), detail: `${ontologies.filter((o) => o.isActive).length} active` },
          { label: 'Alignments', value: String(proposals.length), detail: `${pendingProposals} pending review` },
          { label: 'Promotions', value: String(promotions.length), detail: `${pendingPromotions} awaiting approval` },
          { label: 'Source Policies', value: String(policies.length), detail: `${policies.filter((p) => p.aiTrainingEligible).length} training-eligible` },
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
          onClick={() => setTab('ontologies')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'ontologies'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <Layers className="size-3.5" />
          <span>Ontologies ({ontologies.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('alignments')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'alignments'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <GitCompareArrows className="size-3.5" />
          <span>Alignments ({pendingProposals > 0 ? `${pendingProposals} pending` : proposals.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('promotions')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'promotions'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <ArrowUpRight className="size-3.5" />
          <span>Promotions ({pendingPromotions > 0 ? `${pendingPromotions} pending` : promotions.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('policies')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-none border px-3.5 py-2 text-xs font-semibold uppercase tracking-wide cursor-pointer transition-colors',
            tab === 'policies'
              ? 'border-oz-ink bg-oz-ink text-oz-lime'
              : 'border-transparent text-oz-muted hover:border-oz-line hover:text-oz-ink'
          )}
        >
          <ShieldCheck className="size-3.5" />
          <span>Source Rights Policies ({policies.length})</span>
        </button>
      </div>

      {loading ? (
        <GieLoadingCard label="Loading ontology registry..." />
      ) : tab === 'ontologies' ? (
        <div className={cn('grid gap-5', selectedOntology ? 'lg:grid-cols-12' : 'grid-cols-1')}>
          <div className={cn('rounded-none border border-oz-ink bg-oz-white overflow-hidden', selectedOntology && 'lg:col-span-7')}>
            {ontologies.length === 0 ? (
              <EmptyState
                icon={Layers}
                title="No ontologies registered"
                description="No ontologies registered in this scope yet."
                className="border-0"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    <tr>
                      <th className="px-4 py-2.5">Ontology</th>
                      <th className="px-4 py-2.5">Level</th>
                      <th className="px-4 py-2.5">Scope</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-oz-line">
                    {ontologies.map((ont) => (
                      <tr
                        key={ont.ontologyId}
                        onClick={() => void inspectOntology(ont)}
                        className={cn(
                          'cursor-pointer hover:bg-oz-mist transition-colors',
                          selectedOntology?.ontologyId === ont.ontologyId && 'bg-oz-stone'
                        )}
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-oz-ink">{ont.displayName}</div>
                          <div className="font-mono text-[10px] text-oz-muted truncate max-w-[260px]">
                            {ont.namespaceUri}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] uppercase">{ont.level}</td>
                        <td className="px-4 py-3 font-mono text-[11px] text-oz-muted">
                          {ont.tenantScope}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              'inline-flex rounded-none px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                              ont.isActive
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                                : 'bg-oz-mist text-oz-muted border border-oz-line'
                            )}
                          >
                            {ont.isActive ? 'active' : 'inactive'}
                          </span>
                        </td>
                        <td
                          className="px-4 py-3 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {ont.level === 'customer' ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={actionBusyId === `analyze:${ont.ontologyId}`}
                                onClick={() => void handleAnalyzeAlignments(ont)}
                                className="inline-flex items-center gap-1 rounded-none border border-oz-ink bg-oz-white px-2 py-1 text-[10px] font-semibold uppercase text-oz-ink hover:bg-oz-stone cursor-pointer disabled:opacity-50"
                              >
                                <Sparkles className="size-3" />
                                <span>Analyze Alignments</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void openPromoteModal(ont)}
                                className="inline-flex items-center gap-1 rounded-none border border-oz-ink bg-oz-ink px-2 py-1 text-[10px] font-semibold uppercase text-oz-lime hover:opacity-90 cursor-pointer"
                              >
                                <ArrowUpRight className="size-3" />
                                <span>Promote</span>
                              </button>
                            </div>
                          ) : (
                            <span className="font-mono text-[11px] text-oz-muted">
                              {formatGieDateTime(ont.updatedAt)}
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

          {selectedOntology && (
            <div className="lg:col-span-5 rounded-none border border-oz-ink bg-oz-white p-5 space-y-4 self-start">
              <div className="flex items-start justify-between gap-2 border-b border-oz-line pb-3">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {selectedOntology.ontologyId} · {selectedOntology.level}
                  </div>
                  <h2 className="mt-1 truncate text-base font-semibold text-foreground">
                    {selectedOntology.displayName}
                  </h2>
                  {selectedOntology.description && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {selectedOntology.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOntology(null)}
                  className="rounded-none p-1.5 text-muted-foreground hover:bg-secondary cursor-pointer"
                  aria-label="Close ontology inspector"
                >
                  <X className="size-4" />
                </button>
              </div>

              {selectedOntology.level === 'customer' && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={actionBusyId === `analyze:${selectedOntology.ontologyId}`}
                    onClick={() => void handleAnalyzeAlignments(selectedOntology)}
                    className="inline-flex items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-stone cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="size-3.5" />
                    <span>Analyze Alignments</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPromoteModal(selectedOntology)}
                    className="inline-flex items-center gap-1.5 rounded-none border border-oz-ink bg-oz-ink px-3 py-1.5 text-xs font-semibold text-oz-lime hover:opacity-90 cursor-pointer"
                  >
                    <ArrowUpRight className="size-3.5" />
                    <span>Promote Types</span>
                  </button>
                </div>
              )}

              <div className="space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Versions ({versions.length})
                </div>
                {versions.length === 0 ? (
                  <div className="text-xs text-muted-foreground">No versions found.</div>
                ) : (
                  <div className="divide-y divide-border rounded-none border border-border">
                    {versions.slice(0, 6).map((v) => (
                      <div key={v.versionId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="font-mono font-medium text-foreground">v{v.semver}</div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] uppercase text-muted-foreground">
                            {v.status}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {formatGieDateTime(v.publishedAt ?? v.createdAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    <Code2 className="size-3.5" />
                    <span>Export Preview</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {(['jsonld', 'turtle', 'shacl'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => void inspectOntology(selectedOntology, fmt)}
                        className={cn(
                          'rounded-none px-2 py-0.5 font-mono text-[10px] uppercase cursor-pointer border font-semibold',
                          exportFormat === fmt
                            ? 'border-oz-ink bg-oz-ink text-oz-lime'
                            : 'border-oz-line bg-oz-white text-oz-muted hover:text-oz-ink'
                        )}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
                <pre className="max-h-64 overflow-auto rounded-none border border-oz-ink bg-oz-ink p-3 font-mono text-[11px] leading-relaxed text-oz-stone">
                  {inspectorBusy ? 'Loading export...' : exportPreview || 'Select a format to inspect.'}
                </pre>
              </div>
            </div>
          )}
        </div>
      ) : tab === 'alignments' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(['all', 'pending', 'accepted', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAlignmentFilter(st)}
                  className={cn(
                    'rounded-none border px-2.5 py-1 font-mono text-[10px] uppercase font-semibold cursor-pointer',
                    alignmentFilter === st
                      ? 'border-oz-ink bg-oz-ink text-oz-lime'
                      : 'border-oz-line bg-oz-white text-oz-muted hover:text-oz-ink'
                  )}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-oz-muted">
              Accepted alignments publish a new customer ontology version.
            </div>
          </div>

          <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
            {filteredProposals.length === 0 ? (
              <EmptyState
                icon={GitCompareArrows}
                title="No alignment proposals"
                description="Run Analyze Alignments on any customer (L3) ontology to compare its terms against shared schemas."
                className="border-0"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    <tr>
                      <th className="px-4 py-2.5">Mapping</th>
                      <th className="px-4 py-2.5">Relation</th>
                      <th className="px-4 py-2.5">Confidence</th>
                      <th className="px-4 py-2.5">Rationale</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-oz-line">
                    {filteredProposals.map((p) => (
                      <tr key={p.proposalId}>
                        <td className="px-4 py-3">
                          <div className="font-mono text-[11px] font-semibold text-oz-ink">
                            {shortUri(p.localUri)} → {shortUri(p.targetUri)}
                          </div>
                          <div className="font-mono text-[10px] text-oz-muted">
                            {p.sourceOntologyId} → {p.targetOntologyId}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px]">{p.relation}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold">
                              {Math.round(p.confidence * 100)}%
                            </span>
                            <span
                              className={cn(
                                'inline-flex rounded-none border px-1.5 py-0.5 font-mono text-[10px] uppercase font-semibold',
                                p.band === 'recommended'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                  : 'border-amber-300 bg-amber-50 text-amber-800'
                              )}
                            >
                              {p.band}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-oz-muted max-w-[300px]">
                          {p.rationale?.summary || '—'}
                        </td>
                        <td className="px-4 py-3 font-mono text-[10px] uppercase font-semibold">
                          {p.status}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {p.status === 'pending' ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={actionBusyId === p.proposalId}
                                onClick={() => void handleDecideProposal(p.proposalId, 'accepted')}
                                className="inline-flex items-center gap-1 rounded-none border border-emerald-700 bg-emerald-50 px-2 py-1 text-[10px] font-semibold uppercase text-emerald-900 hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="size-3" />
                                <span>Accept</span>
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === p.proposalId}
                                onClick={() => void handleDecideProposal(p.proposalId, 'rejected')}
                                className="inline-flex items-center gap-1 rounded-none border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-semibold uppercase text-rose-900 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
                              >
                                <X className="size-3" />
                                <span>Reject</span>
                              </button>
                            </div>
                          ) : (
                            <span className="font-mono text-[10px] text-oz-muted">
                              {formatGieDateTime(p.reviewedAt ?? p.createdAt)}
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
      ) : tab === 'promotions' ? (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {promotions.length === 0 ? (
            <EmptyState
              icon={ArrowUpRight}
              title="No promotion requests"
              description="Submit novel customer (L3) types for review into shared domain or core ontologies."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Source & Terms</th>
                    <th className="px-4 py-2.5">Target</th>
                    <th className="px-4 py-2.5">Justification</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Merged Version</th>
                    <th className="px-4 py-2.5">Admin Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {promotions.map((req) => (
                    <tr key={req.requestId}>
                      <td className="px-4 py-3">
                        <div className="font-mono text-[11px] font-semibold text-oz-ink">
                          {req.sourceOntologyId}
                        </div>
                        <div className="font-mono text-[10px] text-oz-muted">
                          {req.typeUris.map(shortUri).join(', ')}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] uppercase">
                        {req.targetLevel}
                        {req.targetDomainKey ? ` (${req.targetDomainKey})` : ''}
                      </td>
                      <td className="px-4 py-3 text-oz-muted max-w-[260px]">
                        {req.justification}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex rounded-none border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase',
                            req.status === 'merged' || req.status === 'approved'
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : req.status === 'rejected'
                                ? 'border-rose-300 bg-rose-50 text-rose-800'
                                : 'border-amber-300 bg-amber-50 text-amber-800'
                          )}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-oz-muted">
                        {req.mergedVersionId ? (
                          <span className="text-oz-ink font-semibold">{req.mergedVersionId}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {req.status === 'pending' ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={actionBusyId === req.requestId}
                              onClick={() => void handleReviewPromotion(req.requestId, 'approved')}
                              className="inline-flex items-center gap-1 rounded-none border border-oz-ink bg-oz-ink px-2 py-1 text-[10px] font-semibold uppercase text-oz-lime hover:opacity-90 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="size-3" />
                              <span>Approve & Merge</span>
                            </button>
                            <button
                              type="button"
                              disabled={actionBusyId === req.requestId}
                              onClick={() => void handleReviewPromotion(req.requestId, 'rejected')}
                              className="inline-flex items-center gap-1 rounded-none border border-rose-300 bg-rose-50 px-2 py-1 text-[10px] font-semibold uppercase text-rose-900 hover:bg-rose-100 cursor-pointer disabled:opacity-50"
                            >
                              <X className="size-3" />
                              <span>Reject</span>
                            </button>
                          </div>
                        ) : (
                          <span className="font-mono text-[10px] text-oz-muted">
                            {formatGieDateTime(req.reviewedAt ?? req.createdAt)}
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
      ) : (
        <div className="rounded-none border border-oz-ink bg-oz-white overflow-hidden">
          {policies.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="No source rights policies"
              description="No source rights policies registered yet."
              className="border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-oz-ink bg-oz-stone font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  <tr>
                    <th className="px-4 py-2.5">Source</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5">Licence</th>
                    <th className="px-4 py-2.5">Privacy</th>
                    <th className="px-4 py-2.5">Reuse</th>
                    <th className="px-4 py-2.5">Training</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-oz-line">
                  {policies.map((pol) => (
                    <tr key={pol.policyId}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{pol.displayName}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{pol.sourceKey}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">{pol.sourceCategory}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{pol.licenceId}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                        {pol.privacyClassification}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {pol.commercialReuseAllowed ? 'allowed' : 'restricted'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {pol.aiTrainingEligible ? 'eligible' : 'blocked'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {promoteOpen && promoteSource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="promote-modal-title"
        >
          <div className="w-full max-w-lg rounded-none border border-oz-ink bg-oz-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-oz-line pb-3">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  Promote from {promoteSource.ontologyId}
                </div>
                <h3 id="promote-modal-title" className="text-base font-semibold text-oz-ink">
                  Request canonical promotion
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPromoteOpen(false)}
                className="rounded-none p-1 text-oz-muted hover:bg-oz-stone cursor-pointer"
                aria-label="Close promote modal"
              >
                <X className="size-4" />
              </button>
            </div>

            {promoteError && (
              <div className="rounded-none border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                {promoteError}
              </div>
            )}

            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                Select types & predicates
              </div>
              {promoteTerms.length === 0 ? (
                <div className="text-xs text-oz-muted border border-oz-line p-3">
                  No active non-deprecated terms available to promote.
                </div>
              ) : (
                <div className="max-h-40 overflow-auto divide-y divide-oz-line border border-oz-line">
                  {promoteTerms.map((term) => {
                    const checked = promoteSelectedUris.includes(term.uri);
                    return (
                      <label
                        key={term.uri}
                        className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-oz-mist"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setPromoteSelectedUris((prev) => [...prev, term.uri]);
                            } else {
                              setPromoteSelectedUris((prev) => prev.filter((u) => u !== term.uri));
                            }
                          }}
                        />
                        <span className="font-medium text-oz-ink">{term.label}</span>
                        <span className="font-mono text-[10px] uppercase text-oz-muted">
                          {term.kind} · {term.key}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                  Target Level
                </span>
                <select
                  value={promoteTargetLevel}
                  onChange={(e) => setPromoteTargetLevel(e.target.value as 'domain' | 'core')}
                  className="w-full rounded-none border border-oz-ink bg-oz-white px-2.5 py-2 text-xs"
                >
                  <option value="domain">Domain (L2)</option>
                  <option value="core">Core (L1)</option>
                </select>
              </label>
              {promoteTargetLevel === 'domain' && (
                <label className="space-y-1 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                    Domain Key
                  </span>
                  <select
                    value={promoteDomainKey}
                    onChange={(e) => setPromoteDomainKey(e.target.value)}
                    className="w-full rounded-none border border-oz-ink bg-oz-white px-2.5 py-2 text-xs"
                  >
                    {(availableDomains.length > 0 ? availableDomains : ['technology', 'finance']).map(
                      (dk) => (
                        <option key={dk} value={dk}>
                          {dk}
                        </option>
                      )
                    )}
                  </select>
                </label>
              )}
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-mono text-[10px] uppercase tracking-wider text-oz-muted">
                Justification
              </span>
              <textarea
                rows={3}
                value={promoteJustification}
                onChange={(e) => setPromoteJustification(e.target.value)}
                placeholder="Explain why these terms should be promoted into the shared ontology..."
                className="w-full rounded-none border border-oz-ink bg-oz-white p-2.5 text-xs"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-oz-line">
              <button
                type="button"
                onClick={() => setPromoteOpen(false)}
                className="rounded-none border border-oz-line bg-oz-white px-3 py-1.5 text-xs font-semibold text-oz-ink hover:bg-oz-stone cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={promoteBusy}
                onClick={() => void handleSubmitPromotion()}
                className="rounded-none border border-oz-ink bg-oz-ink px-3 py-1.5 text-xs font-semibold text-oz-lime hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {promoteBusy ? 'Submitting...' : 'Submit promotion request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
