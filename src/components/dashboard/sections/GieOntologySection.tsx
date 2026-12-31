import { useCallback, useEffect, useState } from 'react';
import { Code2, Layers, RefreshCw, ShieldCheck, X } from 'lucide-react';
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

export function GieOntologySection() {
  const { status, loading: statusLoading, reload: reloadStatus } = useGieStatus();
  const [tab, setTab] = useState<'ontologies' | 'policies'>('ontologies');
  const [ontologies, setOntologies] = useState<OntologyItem[]>([]);
  const [policies, setPolicies] = useState<SourcePolicyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedOntology, setSelectedOntology] = useState<OntologyItem | null>(null);
  const [versions, setVersions] = useState<OntologyVersionItem[]>([]);
  const [exportFormat, setExportFormat] = useState<'jsonld' | 'turtle' | 'shacl'>('jsonld');
  const [exportPreview, setExportPreview] = useState<string | null>(null);
  const [inspectorBusy, setInspectorBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ontRes, polRes] = await Promise.all([
        apiRequest<{ ontologies: OntologyItem[] }>('/api/v1/gie/ontologies'),
        apiRequest<{ policies: SourcePolicyItem[] }>('/api/v1/gie/sources/policies'),
      ]);
      setDisabled(false);
      setOntologies(ontRes.ontologies || []);
      setPolicies(polRes.policies || []);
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

  if (statusLoading) return <GieLoadingCard label="Checking Global Intelligence status..." />;
  if (disabled || status?.enabled === false) {
    return (
      <GieDisabledEmptyState
        title="Ontology Registry (L1 / L2 / L3)"
        description="Versioned global, domain, and tenant ontologies with JSON-LD, Turtle, and SHACL validation plus source rights policies."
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
        title="Ontology Registry"
        subline="Inspect L1/L2/L3 schema hierarchies, published versions, export formats, and source rights policies."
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
          { label: 'Source Policies', value: String(policies.length), detail: `${policies.filter((p) => p.aiTrainingEligible).length} training-eligible` },
          { label: 'Export Formats', value: '3', detail: 'JSON-LD · Turtle · SHACL' },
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
                      <th className="px-4 py-2.5">Updated</th>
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
                        <td className="px-4 py-3 font-mono text-[11px] text-oz-muted whitespace-nowrap">
                          {formatGieDateTime(ont.updatedAt)}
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
    </div>
  );
}
