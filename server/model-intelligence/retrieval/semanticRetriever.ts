/**
 * OriginZero Model Intelligence — Semantic Vector Retriever.
 *
 * Uses configured real embeddings (OpenAI-compatible, local HTTP, or custom adapters).
 * Never invents embeddings or fakes semantic matches when embeddings are unconfigured
 * or the provider fails.
 */
import {logStructured} from '../../observability/telemetry.ts';
import type {EmbeddingService} from '../embeddings/embeddingService.ts';
import type {RetrievalSearchFilters} from '../types/retrievalTypes.ts';
import {matchesPostFilters} from './keywordRetriever.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';
import type {VectorStoreAdapter, VectorStoreMode} from './vectorStore.ts';

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0 || !Number.isFinite(denom)) return 0;
  return dot / denom;
}

export interface SemanticSearchOutcome {
  available: boolean;
  results: ChunkWithArtifactInfo[];
  estimatedCostUsd: number;
  errorMessage?: string;
}

export class SemanticRetriever {
  private readonly store: RetrievalStore;
  private readonly embeddingService: EmbeddingService;
  private readonly vectorStore: VectorStoreAdapter | null;
  private readonly vectorStoreMode: VectorStoreMode;

  constructor(
    store: RetrievalStore,
    embeddingService: EmbeddingService,
    options: {
      vectorStore?: VectorStoreAdapter | null;
      vectorStoreMode?: VectorStoreMode;
    } = {}
  ) {
    this.store = store;
    this.embeddingService = embeddingService;
    this.vectorStore = options.vectorStore ?? null;
    this.vectorStoreMode = options.vectorStoreMode ?? 'legacy';
  }

  private matchesFilters(wrapped: ChunkWithArtifactInfo, filters: RetrievalSearchFilters): boolean {
    const ch = wrapped.chunk;
    if (filters.versionNumber && ch.documentVersion !== filters.versionNumber) return false;
    if (filters.projectId && ch.projectId !== filters.projectId) return false;
    if (filters.artifactIds?.length && !filters.artifactIds.includes(ch.artifactId)) return false;
    if (
      filters.documentTypes?.length &&
      !filters.documentTypes.includes(wrapped.artifactFileExtension) &&
      !filters.documentTypes.includes(wrapped.artifactCategory)
    ) {
      return false;
    }
    if (filters.chunkTypes?.length && !filters.chunkTypes.includes(ch.chunkType)) return false;
    if (filters.dateFrom && ch.artifactCreatedAt < filters.dateFrom) return false;
    if (filters.dateTo && ch.artifactCreatedAt > filters.dateTo) return false;
    return matchesPostFilters(wrapped, filters);
  }

  async search(input: {
    tenantId: string;
    query: string;
    filters?: RetrievalSearchFilters;
    limit: number;
  }): Promise<SemanticSearchOutcome> {
    if (!this.embeddingService.isAvailable() || !input.query.trim()) {
      return {available: false, results: [], estimatedCostUsd: 0};
    }

    const info = this.embeddingService.getProviderInfo();
    const filters = input.filters ?? {};
    const includeHistorical = Boolean(
      filters.includeHistoricalVersions || filters.versionNumber
    );

    let queryEmb: {vector: number[]; tokens: number; costUsd: number} | null = null;
    try {
      queryEmb = await this.embeddingService.embedQueryText(input.query);
    } catch (err) {
      return {
        available: false,
        results: [],
        estimatedCostUsd: 0,
        errorMessage: err instanceof Error ? err.message : 'Semantic query embedding failed',
      };
    }

    if (!queryEmb || queryEmb.vector.length === 0) {
      return {available: false, results: [], estimatedCostUsd: 0};
    }

    // Opt-in pgvector search path with strict tenant scoping and automatic legacy fallback.
    if (
      this.vectorStoreMode === 'pgvector' &&
      this.vectorStore &&
      this.vectorStore.isAvailable()
    ) {
      try {
        const candidateLimit = Math.max(input.limit, Math.min(200, input.limit * 4));
        const hits = await this.vectorStore.search(
          input.tenantId,
          queryEmb.vector,
          candidateLimit
        );
        if (hits.length === 0) {
          return {
            available: true,
            results: [],
            estimatedCostUsd: queryEmb.costUsd,
          };
        }
        const hydrated = await this.store.getChunksWithArtifactsByIds(
          input.tenantId,
          hits.map((h) => h.chunkId),
          includeHistorical
        );
        const byId = new Map(hydrated.map((row) => [row.chunk.chunkId, row]));
        const scored: ChunkWithArtifactInfo[] = [];
        for (const hit of hits) {
          if (hit.score <= 0) continue;
          const row = byId.get(hit.chunkId);
          if (!row) continue;
          if (!this.matchesFilters(row, filters)) continue;
          scored.push({
            ...row,
            score: Number(hit.score.toFixed(6)),
          });
        }
        scored.sort((a, b) => b.score - a.score);
        return {
          available: true,
          results: scored.slice(0, input.limit),
          estimatedCostUsd: queryEmb.costUsd,
        };
      } catch (err) {
        logStructured('warn', 'mi_pgvector_search_fallback', {
          tenantId: input.tenantId,
          error: err instanceof Error ? err.message : 'pgvector search failed',
          fallback: 'legacy',
        });
      }
    }

    const candidates = await this.store.listCompletedEmbeddingsForModel(
      input.tenantId,
      info.modelName,
      info.modelVersion,
      includeHistorical
    );

    if (candidates.length === 0) {
      return {
        available: false,
        results: [],
        estimatedCostUsd: queryEmb.costUsd,
      };
    }

    const scored: ChunkWithArtifactInfo[] = [];

    for (const row of candidates) {
      const wrapped: ChunkWithArtifactInfo = {
        chunk: row.chunk,
        artifactFilename: row.artifactFilename,
        artifactCategory: row.artifactCategory,
        artifactFileExtension: row.artifactFileExtension,
        artifactMetadata: row.artifactMetadata,
        score: 0,
      };
      if (!this.matchesFilters(wrapped, filters)) continue;

      const sim = cosineSimilarity(queryEmb.vector, row.embedding.vector);
      if (sim <= 0) continue;

      scored.push({
        ...wrapped,
        score: Number(sim.toFixed(6)),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return {
      available: true,
      results: scored.slice(0, input.limit),
      estimatedCostUsd: queryEmb.costUsd,
    };
  }
}
