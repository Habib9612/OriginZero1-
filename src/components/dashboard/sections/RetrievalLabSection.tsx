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
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Search className="size-5 text-primary" />
            <h1 className="text-xl font-semibold tracking-tight text-foreground">Retrieval Lab</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Test governed hybrid retrieval, compare lexical and semantic rankings, and inspect verified source evidence.
          </p>
          {capabilities && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs text-muted-foreground font-mono">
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
        </div>

        <div className="flex items-center gap-1 rounded-none border border-border bg-muted/40 p-0.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={cn(
              'whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors',
              tab === 'search'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            Search
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={cn(
              'flex items-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 text-xs font-medium transition-colors',
              tab === 'history'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <History className="size-3.5" />
            History
          </button>
        </div>
      </div>

      {/* Embedding Availability Banner */}
      {capabilities && !capabilities.semanticEngine.available && (
        <div className="flex items-start gap-2.5 rounded-none border border-border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <div className="space-y-0.5">
            <p className="font-medium text-foreground">Semantic vector search is currently unavailable</p>
            <p>
              No embedding provider is configured on this runtime. Hybrid and semantic queries safely fall back to native BM25 lexical and structured ranking with zero fabricated vector scores.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-none border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'search' ? (
        <div className="space-y-5">
          {/* Search Form */}
          <form
            onSubmit={runSearch}
            className="space-y-3 rounded-none border border-border bg-card p-4"
          >
            <div className="flex flex-col gap-2.5 md:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder='Query authorized knowledge (supports "exact phrases" and prefix*)'
                  className="h-9 w-full rounded-none border border-border bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={searching}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-none bg-primary px-4 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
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
                <label className="flex items-center gap-1.5 text-muted-foreground">
                  <Layers className="size-3.5" />
                  <span className="whitespace-nowrap">Space</span>
                  <select
                    value={selectedSpaceId}
                    onChange={(e) => setSelectedSpaceId(e.target.value)}
                    className="h-7 rounded border border-border bg-background px-2 text-xs text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="">All authorized spaces</option>
                    {spaces.map((sp) => (
                      <option key={sp.spaceId} value={sp.spaceId}>
                        {sp.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-center rounded border border-border bg-background p-0.5">
                  {(['hybrid', 'keyword', 'semantic'] as RetrievalMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={cn(
                        'whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors',
                        mode === m
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {m === 'keyword' ? 'Lexical' : m}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 text-muted-foreground">
                  <SlidersHorizontal className="size-3.5" />
                  <span className="whitespace-nowrap">Top K</span>
                  <select
                    value={topK}
                    onChange={(e) => setTopK(Number(e.target.value))}
                    className="h-7 rounded border border-border bg-background px-2 text-xs text-foreground tabular-nums focus:border-primary focus:outline-none"
                  >
                    {[5, 10, 20, 50].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-muted-foreground">
                <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={rerank}
                    onChange={(e) => setRerank(e.target.checked)}
                    className="size-3.5 rounded border-border accent-primary"
                  />
                  <span>Rerank</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={exactMatchPriority}
                    onChange={(e) => setExactMatchPriority(e.target.checked)}
                    className="size-3.5 rounded border-border accent-primary"
                  />
                  <span>Exact-match priority</span>
                </label>
              </div>
            </div>
          </form>

          {/* Response Telemetry & Warnings */}
          {response && (
            <div className="space-y-4">
              {response.warnings.length > 0 && (
                <div className="space-y-1 rounded-none border border-border bg-muted/30 px-3.5 py-2 text-xs text-muted-foreground">
                  {response.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <MetricCell label="Mode Used" value={response.modeUsed} mono />
                <MetricCell
                  label="Latency"
                  value={`${response.telemetry.latencyMs} ms`}
                  mono
                />
                <MetricCell
                  label="Results"
                  value={`${response.results.length} / ${response.total}`}
                  mono
                />
                <MetricCell
                  label="Authorized Docs"
                  value={String(response.telemetry.authorizedDocuments)}
                  mono
                />
                <MetricCell
                  label="Excluded Filtered"
                  value={String(response.telemetry.excludedDocumentsFiltered)}
                  mono
                />
                <MetricCell
                  label="Cache"
                  value={response.telemetry.cacheHit ? 'Hit' : 'Miss'}
                  mono
                />
              </div>

              {/* Ranked Results */}
              {response.results.length === 0 ? (
                <div className="rounded-none border border-dashed border-border bg-card/50 px-6 py-12 text-center">
                  <FileText className="mx-auto size-7 text-muted-foreground/60" />
                  <p className="mt-2.5 text-sm font-medium text-foreground">No authorized matches</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Try broadening your terms, switching Knowledge Spaces, or verifying documents are extracted, indexed, and not excluded.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {response.results.map((item) => {
                    const isExpanded = Boolean(expandedChunkIds[item.chunkId]);
                    return (
                      <article
                        key={`${item.chunkId}-${item.spaceId}`}
                        className="rounded-none border border-border bg-card p-4 transition-colors"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                                #{item.retrieval.hybridRank}
                              </span>
                              <span className="truncate text-sm font-medium text-foreground">
                                {item.document}
                              </span>
                              {item.page !== null && (
                                <>
                                  <span className="text-muted-foreground">·</span>
                                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                    p. {item.page}
                                  </span>
                                </>
                              )}
                              <span className="text-muted-foreground">·</span>
                              <span className="text-xs text-muted-foreground capitalize">
                                {item.chunkType}
                              </span>
                              <span className="text-muted-foreground">·</span>
                              <span
                                className={cn(
                                  'text-xs font-medium',
                                  item.governanceRepresentation === 'redacted'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                )}
                              >
                                {item.governanceRepresentation === 'redacted'
                                  ? 'Redacted'
                                  : 'Included'}
                              </span>
                              {item.isTrainingBlocked && (
                                <>
                                  <span className="text-muted-foreground">·</span>
                                  <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                                    Training blocked
                                  </span>
                                </>
                              )}
                            </div>

                            {item.sectionHeading && (
                              <p className="text-xs text-muted-foreground">
                                Section: {item.headingPath.length > 0 ? item.headingPath.join(' › ') : item.sectionHeading}
                              </p>
                            )}
                          </div>

                          {/* Side-by-side channel ranks & score */}
                          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                            <span>
                              Score <strong className="text-foreground">{item.retrieval.score.toFixed(3)}</strong>
                            </span>
                            <span>Lex {item.retrieval.lexicalRank !== null ? `#${item.retrieval.lexicalRank}` : '—'}</span>
                            <span>Sem {item.retrieval.semanticRank !== null ? `#${item.retrieval.semanticRank}` : '—'}</span>
                            <span>Hyb #{item.retrieval.hybridRank}</span>
                          </div>
                        </div>

                        <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                          {item.text.length > 600 ? `${item.text.slice(0, 600)}…` : item.text}
                        </p>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs">
                          <span className="text-muted-foreground">{item.explanation.summary}</span>
                          <button
                            type="button"
                            onClick={() => toggleExpanded(item.chunkId)}
                            className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary hover:underline"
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
                          <div className="mt-3 space-y-3 rounded-none border border-border bg-muted/20 p-3 text-xs">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 font-mono">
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
                              <div className="space-y-1.5 border-t border-border/60 pt-2.5">
                                <p className="font-medium text-foreground">
                                  BM25 Term Breakdown (k1={item.explanation.bm25.k1}, b={item.explanation.bm25.b})
                                </p>
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left font-mono text-[11px] tabular-nums">
                                    <thead>
                                      <tr className="border-b border-border/60 text-muted-foreground">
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
                                        <tr key={t.term} className="border-b border-border/30 last:border-0">
                                          <td className="py-1 pr-3 text-foreground">{t.term}</td>
                                          <td className="py-1 pr-3">{t.tf}</td>
                                          <td className="py-1 pr-3">{t.df}</td>
                                          <td className="py-1 pr-3">{t.idf}</td>
                                          <td className="py-1 pr-3 text-foreground">{t.contribution}</td>
                                          <td className="py-1 text-muted-foreground">{t.fields.join(', ')}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}

                            {item.explanation.rerankSignals && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 pt-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                                <span className="font-sans font-medium text-foreground">Rerank signals:</span>
                                {Object.entries(item.explanation.rerankSignals).map(([k, v]) => (
                                  <span key={k}>
                                    {k} <span className="text-foreground">{v}</span>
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
            <div className="rounded-none border border-dashed border-border bg-card/40 px-6 py-12 text-center">
              <ShieldCheck className="mx-auto size-7 text-muted-foreground/60" />
              <p className="mt-2.5 text-sm font-medium text-foreground">Ready to run governed retrieval</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Every query evaluates Space, document, and block permissions before ranking. Excluded documents are omitted and redacted documents serve only their masked text.
              </p>
            </div>
          )}
        </div>
      ) : (
        /* History Tab */
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground tabular-nums">
              Showing {history.length} of {historyTotal} recent retrieval runs (metadata only)
            </p>
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="inline-flex items-center gap-1.5 rounded border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted/50"
            >
              <RefreshCw className={cn('size-3.5', historyLoading && 'animate-spin')} />
              Refresh
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="overflow-hidden rounded-none border border-border bg-card lg:col-span-2">
              {history.length === 0 ? (
                <div className="px-6 py-10 text-center text-xs text-muted-foreground">
                  No retrieval runs recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Query</th>
                        <th className="px-3 py-2 font-medium">Mode</th>
                        <th className="px-3 py-2 font-medium text-right">Hits</th>
                        <th className="px-3 py-2 font-medium text-right">Latency</th>
                        <th className="px-3 py-2 font-medium">Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((run) => (
                        <tr
                          key={run.retrievalId}
                          onClick={() => void inspectHistoryRun(run.retrievalId)}
                          className={cn(
                            'cursor-pointer border-b border-border/50 transition-colors last:border-0 hover:bg-muted/40',
                            inspectedRun?.retrievalId === run.retrievalId && 'bg-muted/50'
                          )}
                        >
                          <td className="max-w-[260px] truncate px-3 py-2.5 font-medium text-foreground">
                            {run.queryText}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                            {run.modeUsed}
                            {run.cacheHit ? ' · cache' : ''}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {run.resultCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                            {run.latencyMs} ms
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                            {new Date(run.createdAt).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-none border border-border bg-card p-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Clock className="size-3.5 text-muted-foreground" />
                <span>Run Summary</span>
              </div>
              {inspectLoading ? (
                <p className="mt-4 text-xs text-muted-foreground">Re-authorizing results...</p>
              ) : !inspectedRun ? (
                <p className="mt-4 text-xs text-muted-foreground">
                  Select a retrieval run to inspect its currently authorized evidence summary.
                </p>
              ) : (
                <div className="mt-3 space-y-3 text-xs">
                  <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                    <div className="truncate text-foreground">{inspectedRun.retrievalId}</div>
                    <div>
                      {inspectedRun.modeRequested} → {inspectedRun.modeUsed} · {inspectedRun.latencyMs} ms
                    </div>
                    <div>Candidates: {inspectedRun.candidateCount} · Reranker: {inspectedRun.rerankerUsed ?? 'off'}</div>
                  </div>
                  <div className="space-y-2 border-t border-border/60 pt-2.5">
                    {inspectedRun.resultsSummary.length === 0 ? (
                      <p className="text-muted-foreground">
                        No currently authorized result items remain for this run.
                      </p>
                    ) : (
                      inspectedRun.resultsSummary.map((r) => (
                        <div key={r.chunkId} className="space-y-0.5 border-b border-border/40 pb-2 last:border-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-foreground">
                              #{r.hybridRank} {r.document}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                              {r.score.toFixed(3)}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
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
        </div>
      )}
    </div>
  );
}

function MetricCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-none border border-border bg-card px-3 py-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className={cn('mt-0.5 truncate text-sm font-medium text-foreground tabular-nums', mono && 'font-mono text-xs')}>
        {value}
      </div>
    </div>
  );
}

function LineageField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-sans text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="truncate text-[11px] text-foreground">{value}</div>
    </div>
  );
}
