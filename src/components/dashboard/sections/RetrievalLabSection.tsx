import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  History,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { apiRequest } from '@/src/lib/apiClient';
import { cn } from '@/src/lib/utils';
import {
  AnimatedBeam,
  DataTable,
  EmptyState,
  PageHero,
  SectionBand,
  StatCard,
} from '@/src/components/shared/page';

type RetrievalMode = 'hybrid' | 'keyword' | 'semantic';
type LabTab = 'search' | 'history';

interface SpaceOption {
  spaceId: string;
  name: string;
  status: string;
  documentCount?: number;
}

interface CapabilitiesDto {
  modes: string[];
  chunkingStrategies: string[];
  lexicalEngine: {
    driver: string;
    bm25Supported: boolean;
    exactPhraseSupported: boolean;
    prefixSupported: boolean;
  };
  semanticEngine: {
    available: boolean;
    provider: string;
    modelName: string;
    modelVersion: string;
    dimensions: number;
    storageBackend: string;
    notes: string;
  };
  reranking: {
    defaultReranker: string;
    externalApiRequired: boolean;
  };
  governanceBoundary: string;
  cache: {
    enabled: boolean;
    ttlMs: number;
    maxEntries: number;
  };
}

interface Bm25ExplanationDto {
  score: number;
  k1: number;
  b: number;
  docLength: number;
  avgDocLength: number;
  lengthNorm: number;
  exactPhraseMatched: boolean;
  matchedTerms: Array<{
    term: string;
    tf: number;
    df: number;
    idf: number;
    contribution: number;
    fields: string[];
  }>;
}

interface RetrievalResultItemDto {
  chunkId: string;
  document: string;
  fileCategory: string;
  fileExtension: string;
  chunkType: string;
  sectionHeading: string | null;
  headingPath: string[];
  page: number | null;
  pageNumbers: number[];
  text: string;
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
  matchedCells: Array<{
    rowIndex: number;
    columnName: string;
    value: string | number | boolean | null;
  }>;
  retrieval: {
    lexicalRank: number | null;
    semanticRank: number | null;
    structuredRank: number | null;
    hybridRank: number;
    method: string;
    score: number;
    lexicalScore: number | null;
    semanticScore: number | null;
    structuredScore: number | null;
    rrfScore: number | null;
    rerankScore: number | null;
  };
  explanation: {
    summary: string;
    bm25?: Bm25ExplanationDto;
    exactPhraseMatched: boolean;
    headingMatched: boolean;
    rerankSignals?: Record<string, number>;
  };
  evidence: {
    evidenceId: string;
    artifactId: string;
    artifactVersionId: string;
    sourceSha256: string;
    extractionId: string;
    chunkId: string;
    blockIds: string[];
    pageNumber: number | null;
    sourcePosition: number | null;
    spaceId: string;
    governanceRepresentation: 'included' | 'redacted';
    isTrainingBlocked: boolean;
    verified: boolean;
  };
}

interface RetrievalSearchResponseDto {
  retrievalId: string;
  query: string;
  normalizedQuery: string;
  modeRequested: string;
  modeUsed: string;
  results: RetrievalResultItemDto[];
  total: number;
  telemetry: {
    latencyMs: number;
    embeddingLatencyMs: number;
    rerankingLatencyMs: number;
    candidateCount: number;
    resultCount: number;
    authorizedSpaces: number;
    authorizedDocuments: number;
    excludedDocumentsFiltered: number;
    redactedDocumentsServed: number;
    cacheHit: boolean;
    embeddingAvailable: boolean;
    degradedToLexical: boolean;
    rerankerUsed: string | null;
  };
  warnings: string[];
}

interface RetrievalRunSummaryDto {
  retrievalId: string;
  queryText: string;
  modeRequested: string;
  modeUsed: string;
  topK: number;
  candidateCount: number;
  resultCount: number;
  cacheHit: boolean;
  degradedToLexical: boolean;
  latencyMs: number;
  rerankerUsed: string | null;
  createdAt: string;
  resultsSummary: Array<{
    chunkId: string;
    spaceId: string;
    artifactVersionId: string;
    extractionId: string;
    document: string;
    page: number | null;
    hybridRank: number;
    lexicalRank: number | null;
    semanticRank: number | null;
    score: number;
    method: string;
    governanceRepresentation: 'included' | 'redacted';
    isTrainingBlocked: boolean;
  }>;
}

export function RetrievalLabSection({ selectedProjectId }: { selectedProjectId: string }) {
  const [tab, setTab] = useState<LabTab>('search');
  const [capabilities, setCapabilities] = useState<CapabilitiesDto | null>(null);
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>('');
  const [query, setQuery] = useState<string>('');
  const [mode, setMode] = useState<RetrievalMode>('hybrid');
  const [topK, setTopK] = useState<number>(10);
  const [rerank, setRerank] = useState<boolean>(true);
  const [exactMatchPriority, setExactMatchPriority] = useState<boolean>(false);

  const [searching, setSearching] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<RetrievalSearchResponseDto | null>(null);
  const [expandedChunkIds, setExpandedChunkIds] = useState<Record<string, boolean>>({});

  const [history, setHistory] = useState<RetrievalRunSummaryDto[]>([]);
  const [historyTotal, setHistoryTotal] = useState<number>(0);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [inspectedRun, setInspectedRun] = useState<RetrievalRunSummaryDto | null>(null);
  const [inspectLoading, setInspectLoading] = useState<boolean>(false);

  const loadBootstrap = useCallback(async () => {
    try {
      const [capsRes, spacesRes] = await Promise.all([
        apiRequest<CapabilitiesDto>('/api/model-intelligence/retrieval/capabilities'),
        apiRequest<{ spaces: SpaceOption[] }>(
          selectedProjectId
            ? `/api/model-intelligence/spaces?projectId=${encodeURIComponent(selectedProjectId)}`
            : '/api/model-intelligence/spaces'
        ),
      ]);
      setCapabilities(capsRes);
      setSpaces(Array.isArray(spacesRes?.spaces) ? spacesRes.spaces : []);
    } catch {
      // Surface errors lazily when searching or reloading
    }
  }, [selectedProjectId]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{ runs: RetrievalRunSummaryDto[]; total: number }>(
        '/api/model-intelligence/retrieval/history?limit=30'
      );
      setHistory(Array.isArray(res?.runs) ? res.runs : []);
      setHistoryTotal(Number(res?.total ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load retrieval history.');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (tab === 'history') {
      void loadHistory();
    }
  }, [tab, loadHistory]);

  const runSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setError('Enter a search query to test governed retrieval.');
      return;
    }

    setSearching(true);
    setError(null);
    setExpandedChunkIds({});

    const endpoint =
      mode === 'keyword'
        ? '/api/model-intelligence/retrieval/search/lexical'
        : mode === 'semantic'
          ? '/api/model-intelligence/retrieval/search/semantic'
          : '/api/model-intelligence/retrieval/search/hybrid';

    try {
      const res = await apiRequest<RetrievalSearchResponseDto>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          query: trimmed,
          spaceIds: selectedSpaceId ? [selectedSpaceId] : undefined,
          topK,
          rerank,
          exactMatchPriority: exactMatchPriority || undefined,
        }),
      });
      setResponse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrieval request failed.');
    } finally {
      setSearching(false);
    }
  };

  const inspectHistoryRun = async (retrievalId: string) => {
    setInspectLoading(true);
    setError(null);
    try {
      const res = await apiRequest<RetrievalRunSummaryDto>(
        `/api/model-intelligence/retrieval/results/${encodeURIComponent(retrievalId)}`
      );
      setInspectedRun(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load retrieval run details.');
    } finally {
      setInspectLoading(false);
    }
  };

  const toggleExpanded = (chunkId: string) => {
    setExpandedChunkIds((prev) => ({ ...prev, [chunkId]: !prev[chunkId] }));
  };

  const lexicalDriverLabel =
    capabilities?.lexicalEngine.driver === 'postgres_tsvector'
      ? 'PostgreSQL tsvector'
      : 'SQLite FTS5';

  return (
    <div className="space-y-6">
      <PageHero
        compact
        variant="violet"
        eyebrow="Governed Search · Evidence"
        title="Retrieval Lab"
        subline="Test governed hybrid retrieval, compare lexical and semantic rankings, and inspect verified source evidence."
        actions={
          <div className="flex items-center gap-0 rounded-none border border-oz-ink bg-oz-white">
            <button
              type="button"
              onClick={() => setTab('search')}
              className={cn(
                'min-h-[38px] whitespace-nowrap rounded-none px-3.5 text-xs font-semibold transition-colors cursor-pointer',
                tab === 'search'
                  ? 'bg-oz-ink text-oz-lime'
                  : 'text-oz-muted hover:text-oz-ink'
              )}
            >
              Search
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={cn(
                'flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-none border-l border-oz-ink px-3.5 text-xs font-semibold transition-colors cursor-pointer',
                tab === 'history'
                  ? 'bg-oz-ink text-oz-lime'
                  : 'text-oz-muted hover:text-oz-ink'
              )}
            >
              <History className="size-3.5" />
              History
            </button>
          </div>
        }
      >
        {capabilities && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-oz-muted">
            <span>{lexicalDriverLabel}</span>
            <span>·</span>
            <span>
              {capabilities.semanticEngine.available
                ? `Embeddings: ${capabilities.semanticEngine.modelName}`
                : 'Embeddings: unconfigured (lexical mode)'}
            </span>
            <span>·</span>
            <span>Reranker: {capabilities.reranking.defaultReranker}</span>
          </div>
        )}
      </PageHero>

      <AnimatedBeam
        accent="indigo"
        eyebrow="Hybrid retrieval pipeline"
        activeIndex={
          mode === 'keyword'
            ? 0
            : mode === 'semantic'
              ? 1
              : rerank
                ? 3
                : 2
        }
        nodes={[
          {
            id: 'lexical',
            label: 'LEXICAL',
            detail: lexicalDriverLabel,
            status: mode === 'keyword' || mode === 'hybrid' ? 'active' : 'idle',
            onClick: () => setMode('keyword'),
          },
          {
            id: 'semantic',
            label: 'SEMANTIC',
            detail: capabilities?.semanticEngine.available ? 'Dense vectors' : 'Fallback safe',
            status: mode === 'semantic' || mode === 'hybrid' ? 'active' : 'idle',
            onClick: () => setMode('semantic'),
          },
          {
            id: 'rrf',
            label: 'RRF FUSION',
            detail: 'Rank merge',
            status: mode === 'hybrid' ? 'active' : 'idle',
            onClick: () => setMode('hybrid'),
          },
          {
            id: 'rerank',
            label: 'RERANK',
            detail: rerank ? 'Signals enabled' : 'Bypassed',
            status: rerank ? 'served' : 'skipped',
            onClick: () => setRerank((prev) => !prev),
          },
        ]}
      />

      {/* Embedding Availability Banner */}
      {capabilities && !capabilities.semanticEngine.available && (
        <div className="flex items-start gap-2.5 rounded-none border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <div className="space-y-0.5">
            <p className="font-semibold text-amber-950">Semantic vector search is currently unavailable</p>
            <p className="text-amber-900/90">
              No embedding provider is configured on this runtime. Hybrid and semantic queries safely fall back to native BM25 lexical and structured ranking with zero fabricated vector scores.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-none border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'search' ? (
        <div className="space-y-5">
          {/* Search Form */}
          <SectionBand surface="stone" compact className="border-oz-ink">
            <form onSubmit={runSearch} className="space-y-3">
              <div className="flex flex-col gap-2.5 md:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-oz-muted" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder='Query authorized knowledge (supports "exact phrases" and prefix*)'
                    className="h-10 w-full rounded-none border border-oz-ink bg-oz-white pl-9 pr-3 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-none border border-oz-ink bg-oz-ink px-5 text-xs font-semibold text-oz-lime transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white disabled:opacity-60 cursor-pointer"
                >
                  {searching ? (
                    <>
                      <RefreshCw className="size-3.5 animate-spin" />
                      Searching...
                    </>
                  ) : (
                    <>
                      <Search className="size-3.5" />
                      Run Retrieval
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-oz-muted">
                    <Layers className="size-3.5" />
                    <span className="whitespace-nowrap">Space</span>
                    <select
                      value={selectedSpaceId}
                      onChange={(e) => setSelectedSpaceId(e.target.value)}
                      className="h-8 rounded-none border border-oz-ink bg-oz-white px-2 text-xs text-oz-ink focus:border-oz-indigo focus:outline-none"
                    >
                      <option value="">All authorized spaces</option>
                      {spaces.map((sp) => (
                        <option key={sp.spaceId} value={sp.spaceId}>
                          {sp.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-center rounded-none border border-oz-ink bg-oz-white">
                    {(['hybrid', 'keyword', 'semantic'] as RetrievalMode[]).map((m, idx) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={cn(
                          'h-8 whitespace-nowrap rounded-none px-2.5 text-xs font-semibold capitalize transition-colors cursor-pointer',
                          idx > 0 && 'border-l border-oz-ink',
                          mode === m
                            ? 'bg-oz-ink text-oz-lime'
                            : 'text-oz-muted hover:text-oz-ink'
                        )}
                      >
                        {m === 'keyword' ? 'Lexical' : m}
                      </button>
                    ))}
                  </div>

                  <label className="flex items-center gap-1.5 text-oz-muted">
                    <SlidersHorizontal className="size-3.5" />
                    <span className="whitespace-nowrap">Top K</span>
                    <select
                      value={topK}
                      onChange={(e) => setTopK(Number(e.target.value))}
                      className="h-8 rounded-none border border-oz-ink bg-oz-white px-2 text-xs tabular-nums text-oz-ink focus:border-oz-indigo focus:outline-none"
                    >
                      {[5, 10, 20, 50].map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-oz-muted">
                  <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={rerank}
                      onChange={(e) => setRerank(e.target.checked)}
                      className="size-3.5 rounded-none border-oz-ink accent-oz-indigo"
                    />
                    <span>Rerank</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={exactMatchPriority}
                      onChange={(e) => setExactMatchPriority(e.target.checked)}
                      className="size-3.5 rounded-none border-oz-ink accent-oz-indigo"
                    />
                    <span>Exact-match priority</span>
                  </label>
                </div>
              </div>
            </form>
          </SectionBand>

          {/* Response Telemetry & Warnings */}
          {response && (
            <div className="space-y-4">
              {response.warnings.length > 0 && (
                <div className="space-y-1 rounded-none border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
                  {response.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Mode Used"
                  value={response.modeUsed}
                  detail={`Requested: ${response.modeRequested}`}
                  icon={Layers}
                />
                <StatCard
                  variant="lime"
                  label="Latency"
                  value={`${response.telemetry.latencyMs} ms`}
                  tickerValue={response.telemetry.latencyMs}
                  tickerSuffix=" ms"
                  detail={`Cache: ${response.telemetry.cacheHit ? 'Hit' : 'Miss'}`}
                  icon={Clock}
                />
                <StatCard
                  label="Results"
                  value={`${response.results.length} / ${response.total}`}
                  detail={`${response.telemetry.candidateCount} candidates scored`}
                  icon={Search}
                />
                <StatCard
                  variant="stone"
                  label="Authorized Docs"
                  value={String(response.telemetry.authorizedDocuments)}
                  tickerValue={response.telemetry.authorizedDocuments}
                  detail={`${response.telemetry.excludedDocumentsFiltered} excluded`}
                  icon={ShieldCheck}
                />
              </div>

              {/* Ranked Results */}
              {response.results.length === 0 ? (
                <EmptyState
                  icon={FileText}
                  title="No authorized matches"
                  description="Try broadening your terms, switching Knowledge Spaces, or verifying documents are extracted, indexed, and not excluded."
                />
              ) : (
                <div className="space-y-3">
                  {response.results.map((item) => {
                    const isExpanded = Boolean(expandedChunkIds[item.chunkId]);
                    return (
                      <article
                        key={`${item.chunkId}-${item.spaceId}`}
                        className="rounded-none border border-oz-ink bg-oz-white p-4 transition-colors hover:border-oz-indigo"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono text-xs font-semibold tabular-nums text-oz-indigo">
                                #{item.retrieval.hybridRank}
                              </span>
                              <span className="truncate text-sm font-semibold text-oz-ink">
                                {item.document}
                              </span>
                              {item.page !== null && (
                                <>
                                  <span className="text-oz-muted">·</span>
                                  <span className="font-mono text-xs tabular-nums text-oz-muted">
                                    p. {item.page}
                                  </span>
                                </>
                              )}
                              <span className="text-oz-muted">·</span>
                              <span className="text-xs capitalize text-oz-muted">
                                {item.chunkType}
                              </span>
                              <span className="text-oz-muted">·</span>
                              <span
                                className={cn(
                                  'text-xs font-semibold',
                                  item.governanceRepresentation === 'redacted'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                )}
                              >
                                {item.governanceRepresentation === 'redacted'
                                  ? 'Redacted'
                                  : 'Included'}
                              </span>
                              {item.isTrainingBlocked && (
                                <>
                                  <span className="text-oz-muted">·</span>
                                  <span className="text-xs font-semibold text-amber-700">
                                    Training blocked
                                  </span>
                                </>
                              )}
                            </div>

                            {item.sectionHeading && (
                              <p className="text-xs text-oz-muted">
                                Section: {item.headingPath.length > 0 ? item.headingPath.join(' › ') : item.sectionHeading}
                              </p>
                            )}
                          </div>

                          {/* Side-by-side channel ranks & score */}
                          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-oz-muted">
                            <span>
                              Score <strong className="text-oz-ink">{item.retrieval.score.toFixed(3)}</strong>
                            </span>
                            <span>Lex {item.retrieval.lexicalRank !== null ? `#${item.retrieval.lexicalRank}` : '—'}</span>
                            <span>Sem {item.retrieval.semanticRank !== null ? `#${item.retrieval.semanticRank}` : '—'}</span>
                            <span>Hyb #{item.retrieval.hybridRank}</span>
                          </div>
                        </div>

                        <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-oz-ink/90">
                          {item.text.length > 600 ? `${item.text.slice(0, 600)}…` : item.text}
                        </p>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-oz-line pt-2.5 text-xs">
                          <span className="text-oz-muted">{item.explanation.summary}</span>
                          <button
                            type="button"
                            onClick={() => toggleExpanded(item.chunkId)}
                            className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap font-semibold text-oz-indigo hover:underline"
                          >
                            {isExpanded ? (
                              <ChevronDown className="size-3.5" />
                            ) : (
                              <ChevronRight className="size-3.5" />
                            )}
                            Evidence & Lineage
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="mt-3 space-y-3 rounded-none border border-oz-line bg-oz-mist p-3 text-xs">
                            <div className="grid grid-cols-1 gap-2 font-mono sm:grid-cols-2 lg:grid-cols-3">
                              <LineageField label="Evidence ID" value={item.evidence.evidenceId} />
                              <LineageField label="Artifact ID" value={item.evidence.artifactId} />
                              <LineageField label="Version ID" value={item.evidence.artifactVersionId} />
                              <LineageField label="Extraction ID" value={item.evidence.extractionId} />
                              <LineageField label="Chunk ID" value={item.evidence.chunkId} />
                              <LineageField
                                label="Source SHA-256"
                                value={
                                  item.evidence.sourceSha256
                                    ? `${item.evidence.sourceSha256.slice(0, 16)}…`
                                    : 'Unavailable'
                                }
                              />
                              <LineageField
                                label="Blocks"
                                value={item.evidence.blockIds.join(', ') || '—'}
                              />
                              <LineageField
                                label="Page"
                                value={item.evidence.pageNumber !== null ? String(item.evidence.pageNumber) : 'None'}
                              />
                              <LineageField
                                label="Verification"
                                value={item.evidence.verified ? 'Verified' : 'Unverified'}
                              />
                            </div>

                            {item.explanation.bm25 && item.explanation.bm25.matchedTerms.length > 0 && (
                              <div className="space-y-1.5 border-t border-oz-line pt-2.5">
                                <p className="font-semibold text-oz-ink">
                                  BM25 Term Breakdown (k1={item.explanation.bm25.k1}, b={item.explanation.bm25.b})
                                </p>
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left font-mono text-[11px] tabular-nums">
                                    <thead>
                                      <tr className="border-b border-oz-line text-oz-muted">
                                        <th className="py-1 pr-3 font-medium">Term</th>
                                        <th className="py-1 pr-3 font-medium">TF</th>
                                        <th className="py-1 pr-3 font-medium">DF</th>
                                        <th className="py-1 pr-3 font-medium">IDF</th>
                                        <th className="py-1 pr-3 font-medium">Score</th>
                                        <th className="py-1 font-medium">Fields</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {item.explanation.bm25.matchedTerms.map((t) => (
                                        <tr key={t.term} className="border-b border-oz-line/60 last:border-0">
                                          <td className="py-1 pr-3 text-oz-ink">{t.term}</td>
                                          <td className="py-1 pr-3">{t.tf}</td>
                                          <td className="py-1 pr-3">{t.df}</td>
                                          <td className="py-1 pr-3">{t.idf}</td>
                                          <td className="py-1 pr-3 text-oz-ink">{t.contribution}</td>
                                          <td className="py-1 text-oz-muted">{t.fields.join(', ')}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}

                            {item.explanation.rerankSignals && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-oz-line pt-2.5 font-mono text-[11px] tabular-nums text-oz-muted">
                                <span className="font-sans font-semibold text-oz-ink">Rerank signals:</span>
                                {Object.entries(item.explanation.rerankSignals).map(([k, v]) => (
                                  <span key={k}>
                                    {k} <span className="text-oz-ink">{v}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {!response && !searching && (
            <EmptyState
              icon={ShieldCheck}
              title="Ready to run governed retrieval"
              description="Every query evaluates Space, document, and block permissions before ranking. Excluded documents are omitted and redacted documents serve only their masked text."
            />
          )}
        </div>
      ) : (
        /* History Tab */
        <SectionBand
          surface="white"
          eyebrow="Audit log"
          title="Recent Retrieval Runs"
          description={`Showing ${history.length} of ${historyTotal} recent retrieval runs (metadata only)`}
          actions={
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 text-xs font-semibold text-oz-ink transition-colors hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
            >
              <RefreshCw className={cn('size-3.5', historyLoading && 'animate-spin')} />
              Refresh
            </button>
          }
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <DataTable
              eyebrow="Query history"
              title="Executed Runs"
              count={history.length}
              className="border-oz-ink lg:col-span-2"
            >
              {history.length === 0 ? (
                <div className="px-6 py-10 text-center text-xs text-oz-muted">
                  No retrieval runs recorded yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-oz-ink bg-oz-stone text-[10px] font-semibold uppercase tracking-wider text-oz-muted">
                      <th className="px-3 py-2.5">Query</th>
                      <th className="px-3 py-2.5">Mode</th>
                      <th className="px-3 py-2.5 text-right">Hits</th>
                      <th className="px-3 py-2.5 text-right">Latency</th>
                      <th className="px-3 py-2.5">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((run) => (
                      <tr
                        key={run.retrievalId}
                        onClick={() => void inspectHistoryRun(run.retrievalId)}
                        className={cn(
                          'cursor-pointer border-b border-oz-line transition-colors last:border-0 hover:bg-oz-mist',
                          inspectedRun?.retrievalId === run.retrievalId && 'bg-oz-stone'
                        )}
                      >
                        <td className="max-w-[260px] truncate px-3 py-2.5 font-medium text-oz-ink">
                          {run.queryText}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-oz-muted">
                          {run.modeUsed}
                          {run.cacheHit ? ' · cache' : ''}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-oz-ink">
                          {run.resultCount}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-oz-muted">
                          {run.latencyMs} ms
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-oz-muted">
                          {new Date(run.createdAt).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </DataTable>

            <div className="rounded-none border border-oz-ink bg-oz-mist p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-oz-ink">
                <Clock className="size-3.5 text-oz-indigo" />
                <span>Run Summary</span>
              </div>
              {inspectLoading ? (
                <p className="mt-4 text-xs text-oz-muted">Re-authorizing results...</p>
              ) : !inspectedRun ? (
                <p className="mt-4 text-xs text-oz-muted">
                  Select a retrieval run to inspect its currently authorized evidence summary.
                </p>
              ) : (
                <div className="mt-3 space-y-3 text-xs">
                  <div className="space-y-1 font-mono text-[11px] text-oz-muted">
                    <div className="truncate font-semibold text-oz-ink">{inspectedRun.retrievalId}</div>
                    <div>
                      {inspectedRun.modeRequested} → {inspectedRun.modeUsed} · {inspectedRun.latencyMs} ms
                    </div>
                    <div>Candidates: {inspectedRun.candidateCount} · Reranker: {inspectedRun.rerankerUsed ?? 'off'}</div>
                  </div>
                  <div className="space-y-2 border-t border-oz-line pt-2.5">
                    {inspectedRun.resultsSummary.length === 0 ? (
                      <p className="text-oz-muted">
                        No currently authorized result items remain for this run.
                      </p>
                    ) : (
                      inspectedRun.resultsSummary.map((r) => (
                        <div key={r.chunkId} className="space-y-0.5 border-b border-oz-line/60 pb-2 last:border-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-oz-ink">
                              #{r.hybridRank} {r.document}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-oz-muted">
                              {r.score.toFixed(3)}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-oz-muted">
                            {r.governanceRepresentation}
                            {r.isTrainingBlocked ? ' · training blocked' : ''}
                            {r.page !== null ? ` · p. ${r.page}` : ''}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </SectionBand>
      )}
    </div>
  );
}

function LineageField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-sans text-[10px] uppercase tracking-wider text-oz-muted">{label}</div>
      <div className="truncate text-[11px] text-oz-ink">{value}</div>
    </div>
  );
}
