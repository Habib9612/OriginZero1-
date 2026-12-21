/**
 * OriginZero Model Intelligence — Phase 4 Governed Hybrid Retrieval Types.
 *
 * Re-exports existing retrieval types from `../types/retrievalTypes.ts` and
 * defines the governed search, chunking strategy, ranking explanation, cache,
 * and evidence lineage contracts.
 */
export type {
  ChunkEmbeddingRecord,
  ChunkType,
  EmbeddingStatus,
  EvidenceRecord,
  IntelligenceChunk,
  ProvenanceClassification,
  RetrievalSearchFilters,
  RetrievalSearchMode,
  StructuredCellMatch,
} from '../types/retrievalTypes.ts';
import type {
  ChunkType,
  RetrievalSearchFilters,
  RetrievalSearchMode,
  StructuredCellMatch,
} from '../types/retrievalTypes.ts';
import type {EmbeddingProviderAdapter} from '../embeddings/types.ts';

export type EmbeddingProvider = EmbeddingProviderAdapter;

export type ChunkingStrategy =
  | 'fixed_size'
  | 'recursive_structural'
  | 'heading_aware'
  | 'table_aware'
  | 'page_aware';

export interface StrategyChunkingOptions {
  strategy?: ChunkingStrategy;
  maxChunkChars?: number;
  overlapChars?: number;
  maxTableRowsPerChunk?: number;
  fileCategory?: string;
  fileExtension?: string;
}

export interface NormalizedQuery {
  original: string;
  normalized: string;
  tokens: string[];
  exactPhrases: string[];
  prefixTokens: string[];
  hasExactPhrase: boolean;
  ftsQuery: string;
}

export interface Bm25Parameters {
  k1?: number;
  b?: number;
  titleWeight?: number;
  headingWeight?: number;
  contentWeight?: number;
  tableWeight?: number;
}

export interface Bm25Explanation {
  score: number;
  k1: number;
  b: number;
  docLength: number;
  avgDocLength: number;
  lengthNorm: number;
  matchedTerms: Array<{
    term: string;
    tf: number;
    df: number;
    idf: number;
    contribution: number;
    fields: string[];
  }>;
  exactPhraseMatched: boolean;
}

export interface RrfConfig {
  k?: number;
  lexicalWeight?: number;
  semanticWeight?: number;
  structuredWeight?: number;
  exactMatchBoost?: number;
}

export interface QueryPlan {
  requestedMode: RetrievalSearchMode;
  effectiveMode: RetrievalSearchMode;
  useLexical: boolean;
  useSemantic: boolean;
  useStructured: boolean;
  exactMatchPriority: boolean;
  useReranker: boolean;
  topK: number;
  fetchWindow: number;
  degradedReason?: string;
}

export interface AuthorizedDocumentScope {
  spaceId: string;
  spaceName: string;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string | null;
  governanceState: 'INCLUDED';
  isRedacted: boolean;
  isTrainingBlocked: boolean;
}

export interface GovernedRetrievalRequest {
  tenantId: string;
  projectId?: string | null;
  userId?: string | null;
  apiKeyId?: string | null;
  orgRole?: string | null;
  authMode?: 'api_key' | 'admin_key' | 'preview_session' | 'customer_session';
  query: string;
  spaceIds?: string[];
  mode?: RetrievalSearchMode;
  topK?: number;
  offset?: number;
  filters?: RetrievalSearchFilters & {
    documentIds?: string[];
  };
  minScore?: number;
  exactMatchPriority?: boolean;
  rerank?: boolean;
  bm25?: Bm25Parameters;
  rrf?: RrfConfig;
  bypassCache?: boolean;
  timeoutMs?: number;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface GovernedEvidenceRef {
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
}

export interface GovernedRetrievalResultItem {
  chunkId: string;
  document: string;
  fileCategory: string;
  fileExtension: string;
  chunkType: ChunkType;
  sectionHeading: string | null;
  headingPath: string[];
  page: number | null;
  pageNumbers: number[];
  text: string;
  matchedCells: StructuredCellMatch[];
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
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
    bm25?: Bm25Explanation;
    exactPhraseMatched: boolean;
    headingMatched: boolean;
    rerankSignals?: Record<string, number>;
  };
  evidence: GovernedEvidenceRef;
}

export interface RetrievalTelemetry {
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
}

export interface GovernedRetrievalResponse {
  retrievalId: string;
  query: string;
  normalizedQuery: string;
  modeRequested: RetrievalSearchMode;
  modeUsed: string;
  results: GovernedRetrievalResultItem[];
  total: number;
  telemetry: RetrievalTelemetry;
  warnings: string[];
}

export interface RetrievalRunRecord {
  retrievalId: string;
  tenantId: string;
  projectId: string | null;
  actorType: 'user' | 'api_key' | 'system';
  actorId: string;
  spaceIds: string[];
  queryText: string;
  queryNormalized: string;
  modeRequested: RetrievalSearchMode;
  modeUsed: string;
  topK: number;
  candidateCount: number;
  resultCount: number;
  cacheHit: boolean;
  rerankerUsed: string | null;
  embeddingAvailable: boolean;
  degradedToLexical: boolean;
  latencyMs: number;
  embeddingLatencyMs: number;
  rerankingLatencyMs: number;
  evidenceIds: string[];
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
  errorCode: string | null;
  createdAt: string;
}

export interface RetrievalCapabilities {
  modes: RetrievalSearchMode[];
  chunkingStrategies: ChunkingStrategy[];
  lexicalEngine: {
    driver: 'sqlite_fts5' | 'postgres_tsvector';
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
    storageBackend: 'sqlite_in_process_scan' | 'postgres_vector_ready';
    notes: string;
  };
  reranking: {
    defaultReranker: string;
    externalApiRequired: boolean;
  };
  governanceBoundary: 'authorizeKnowledgeAccess';
  cache: {
    enabled: boolean;
    ttlMs: number;
    maxEntries: number;
  };
}
