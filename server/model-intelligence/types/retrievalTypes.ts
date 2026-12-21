/**
 * OriginZero Model Intelligence — Phase 3 Semantic Intelligence & Retrieval Types.
 */

export type ChunkType =
  | 'document'
  | 'section'
  | 'heading'
  | 'paragraph'
  | 'table'
  | 'code'
  | 'list';

export type ProvenanceClassification =
  | 'SOURCE_EXPLICIT'
  | 'SYSTEM_DERIVED'
  | 'MODEL_INFERRED'
  | 'HUMAN_CONFIRMED';

export type GraphReviewStatus =
  | 'unreviewed'
  | 'pending_review'
  | 'confirmed'
  | 'rejected';

export type RetrievalSearchMode =
  | 'hybrid'
  | 'keyword'
  | 'semantic'
  | 'structured';

export type EmbeddingStatus = 'pending' | 'processing' | 'completed' | 'failed';

export type IndexingJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'failed';

export interface IntelligenceChunk {
  chunkId: string;
  tenantId: string;
  projectId: string | null;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string;
  documentVersion: number;
  parentChunkId: string | null;
  chunkType: ChunkType;
  chunkIndex: number;
  sectionHeading: string | null;
  headingPath: string[];
  contentText: string;
  contentJson: Record<string, unknown>;
  sourceBlockIds: string[];
  pageNumbers: number[];
  crossReferences: string[];
  metadata: Record<string, unknown>;
  contentHash: string;
  sourceConfidence: number;
  isActive: boolean;
  artifactCreatedAt: string;
  createdAt: string;
}

export interface ChunkEmbeddingRecord {
  embeddingId: string;
  tenantId: string;
  chunkId: string;
  contentHash: string;
  provider: string;
  modelName: string;
  modelVersion: string;
  dimensions: number;
  vector: number[];
  tokenCount: number;
  estimatedCostUsd: number;
  status: EmbeddingStatus;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface KnowledgeEntity {
  entityId: string;
  tenantId: string;
  canonicalName: string;
  normalizedName: string;
  entityType: string;
  aliases: string[];
  attributes: Record<string, unknown>;
  confidence: number;
  classification: ProvenanceClassification;
  reviewStatus: GraphReviewStatus;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeEdge {
  edgeId: string;
  tenantId: string;
  sourceEntityId: string;
  targetEntityId: string;
  relationType: string;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string;
  chunkId: string | null;
  blockId: string | null;
  sourceQuote: string;
  confidence: number;
  classification: ProvenanceClassification;
  reviewStatus: GraphReviewStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface StructuredCellMatch {
  rowIndex: number;
  columnName: string;
  value: string | number | boolean | null;
  row: Record<string, unknown>;
}

export interface EvidenceRecord {
  evidenceId: string;
  tenantId: string;
  queryText: string | null;
  retrievalMethod: string;
  rankingScore: number;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string;
  chunkId: string;
  documentVersion: number;
  blockIds: string[];
  pageNumber: number | null;
  sectionHeading: string | null;
  tableRowIndex: number | null;
  tableColumnName: string | null;
  sourceText: string;
  classification: ProvenanceClassification;
  evidenceMetadata: Record<string, unknown>;
  createdAt: string;
}

export interface RetrievalSearchFilters {
  artifactIds?: string[];
  artifactVersionIds?: string[];
  documentTypes?: string[];
  chunkTypes?: ChunkType[];
  projectId?: string;
  versionNumber?: number;
  includeHistoricalVersions?: boolean;
  dateFrom?: string;
  dateTo?: string;
  sectionHeading?: string;
  pageNumber?: number;
  tableColumns?: string[];
  cellFilters?: Array<{
    column: string;
    equals?: string;
    contains?: string;
  }>;
  metadata?: Record<string, string | number | boolean>;
}

export interface RetrievalSearchRequest {
  query: string;
  mode?: RetrievalSearchMode;
  limit?: number;
  offset?: number;
  filters?: RetrievalSearchFilters;
  includeEvidenceChain?: boolean;
}

export interface RetrievalHit {
  evidenceId: string;
  chunkId: string;
  artifactId: string;
  artifactFilename?: string;
  artifactCategory?: string;
  artifactVersionId: string;
  extractionId: string;
  documentVersion: number;
  parentChunkId: string | null;
  chunkType: ChunkType;
  sectionHeading: string | null;
  headingPath: string[];
  pageNumber: number | null;
  pageNumbers: number[];
  sourceBlockIds: string[];
  contentText: string;
  contentJson: Record<string, unknown>;
  matchedTableCells?: StructuredCellMatch[];
  retrievalMethod: string;
  scores: {
    finalScore: number;
    keywordScore?: number;
    semanticScore?: number;
    structuredScore?: number;
    freshnessBoost?: number;
    qualityBoost?: number;
    rrfScore?: number;
  };
  classification: ProvenanceClassification;
  createdAt: string;
}

export interface RetrievalSearchResponse {
  requestId: string;
  query: string;
  modeRequested: RetrievalSearchMode;
  modeUsed: string;
  embeddingAvailable: boolean;
  degradedToKeywordOnly: boolean;
  total: number;
  limit: number;
  offset: number;
  latencyMs: number;
  estimatedCostUsd: number;
  results: RetrievalHit[];
  relatedEntities?: Array<{
    entity: KnowledgeEntity;
    edges: KnowledgeEdge[];
  }>;
}

export interface IndexingJobRecord {
  jobId: string;
  tenantId: string;
  artifactId: string;
  artifactVersionId: string | null;
  extractionId: string | null;
  status: IndexingJobStatus;
  stage: string;
  chunksTotal: number;
  chunksReused: number;
  chunksCreated: number;
  embeddingsQueued: number;
  embeddingsCompleted: number;
  embeddingsReused: number;
  embeddingsFailed: number;
  entitiesExtracted: number;
  edgesExtracted: number;
  retryCount: number;
  estimatedCostUsd: number;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface EvaluationDatasetCase {
  caseId: string;
  query: string;
  mode?: RetrievalSearchMode;
  filters?: RetrievalSearchFilters;
  expectedArtifactIds: string[];
  expectedChunkTypes?: ChunkType[];
  expectedSubstrings: string[];
  expectedTableCell?: {
    column: string;
    valueContains: string;
  };
  expectedPageNumber?: number;
}

export interface EvaluationCaseResult {
  caseId: string;
  query: string;
  precisionAtK: number;
  recallAtK: number;
  reciprocalRank: number;
  ndcgAtK: number;
  documentRetrievalSuccess: boolean;
  answerRetrievalSuccess: boolean;
  evidenceAttributionSuccess: boolean;
  latencyMs: number;
  hitsCount: number;
}

export interface EvaluationReport {
  runId: string;
  k: number;
  totalCases: number;
  metrics: {
    meanPrecisionAtK: number;
    meanRecallAtK: number;
    mrr: number;
    meanNdcgAtK: number;
    documentRetrievalRate: number;
    answerRetrievalRate: number;
    evidenceAttributionAccuracy: number;
    avgSearchLatencyMs: number;
    p95SearchLatencyMs: number;
    indexingLatencyMs: number | 'unavailable';
    embeddingDurationMs: number | 'unavailable';
    costPerIndexedDocumentUsd: number | 'unavailable';
    costPerRetrievalRequestUsd: number;
  };
  cases: EvaluationCaseResult[];
  executedAt: string;
}
