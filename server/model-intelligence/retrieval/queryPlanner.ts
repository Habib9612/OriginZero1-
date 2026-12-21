/**
 * OriginZero Model Intelligence — Retrieval Query Planner.
 */
import type {NormalizedQuery, QueryPlan, RetrievalSearchMode} from './types.ts';

export function buildQueryPlan(input: {
  normalizedQuery: NormalizedQuery;
  requestedMode: RetrievalSearchMode;
  embeddingAvailable: boolean;
  topK: number;
  offset: number;
  exactMatchPriority?: boolean;
  rerank?: boolean;
  hasStructuredFilters?: boolean;
}): QueryPlan {
  const topK = Math.min(100, Math.max(1, Math.trunc(input.topK || 10)));
  const offset = Math.max(0, Math.trunc(input.offset || 0));
  const fetchWindow = Math.min(250, Math.max(30, (topK + offset) * 4));
  const exactMatchPriority = Boolean(
    input.exactMatchPriority ?? input.normalizedQuery.hasExactPhrase
  );

  if (input.requestedMode === 'structured') {
    return {
      requestedMode: 'structured',
      effectiveMode: 'structured',
      useLexical: false,
      useSemantic: false,
      useStructured: true,
      exactMatchPriority,
      useReranker: Boolean(input.rerank),
      topK,
      fetchWindow,
    };
  }

  if (input.requestedMode === 'keyword') {
    return {
      requestedMode: 'keyword',
      effectiveMode: 'keyword',
      useLexical: true,
      useSemantic: false,
      useStructured: Boolean(input.hasStructuredFilters),
      exactMatchPriority,
      useReranker: Boolean(input.rerank),
      topK,
      fetchWindow,
    };
  }

  if (input.requestedMode === 'semantic') {
    if (!input.embeddingAvailable) {
      return {
        requestedMode: 'semantic',
        effectiveMode: 'keyword',
        useLexical: true,
        useSemantic: false,
        useStructured: Boolean(input.hasStructuredFilters),
        exactMatchPriority,
        useReranker: Boolean(input.rerank),
        topK,
        fetchWindow,
        degradedReason:
          'Semantic search is unavailable because no embedding provider is configured. Falling back to lexical BM25 retrieval.',
      };
    }
    return {
      requestedMode: 'semantic',
      effectiveMode: 'semantic',
      useLexical: false,
      useSemantic: true,
      useStructured: false,
      exactMatchPriority,
      useReranker: Boolean(input.rerank),
      topK,
      fetchWindow,
    };
  }

  // Hybrid mode
  return {
    requestedMode: 'hybrid',
    effectiveMode: 'hybrid',
    useLexical: true,
    useSemantic: input.embeddingAvailable,
    useStructured: true,
    exactMatchPriority,
    useReranker: input.rerank !== false,
    topK,
    fetchWindow,
    ...(input.embeddingAvailable
      ? {}
      : {
          degradedReason:
            'No embedding provider is configured; hybrid search is operating with lexical BM25 and structured matching.',
        }),
  };
}
