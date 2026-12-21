/**
 * OriginZero Model Intelligence — Semantic Vector Retriever.
 *
 * Uses configured real embeddings (OpenAI-compatible, local HTTP, or custom adapters).
 * Never invents embeddings or fakes semantic matches when embeddings are unconfigured
 * or the provider fails.
 */
import type {EmbeddingService} from '../embeddings/embeddingService.ts';
import type {RetrievalSearchFilters} from '../types/retrievalTypes.ts';
import {matchesPostFilters} from './keywordRetriever.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';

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

  constructor(store: RetrievalStore, embeddingService: EmbeddingService) {
    this.store = store;
    this.embeddingService = embeddingService;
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
    const includeHistorical = Boolean(
      input.filters?.includeHistoricalVersions || input.filters?.versionNumber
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

    const filters = input.filters ?? {};
    const scored: ChunkWithArtifactInfo[] = [];

    for (const row of candidates) {
      const ch = row.chunk;
      if (filters.versionNumber && ch.documentVersion !== filters.versionNumber) continue;
      if (filters.projectId && ch.projectId !== filters.projectId) continue;
      if (filters.artifactIds?.length && !filters.artifactIds.includes(ch.artifactId)) continue;
      if (
        filters.documentTypes?.length &&
        !filters.documentTypes.includes(row.artifactFileExtension) &&
        !filters.documentTypes.includes(row.artifactCategory)
      ) {
        continue;
      }
      if (filters.chunkTypes?.length && !filters.chunkTypes.includes(ch.chunkType)) continue;
      if (filters.dateFrom && ch.artifactCreatedAt < filters.dateFrom) continue;
      if (filters.dateTo && ch.artifactCreatedAt > filters.dateTo) continue;

      const wrapped: ChunkWithArtifactInfo = {
        chunk: ch,
        artifactFilename: row.artifactFilename,
        artifactCategory: row.artifactCategory,
        artifactFileExtension: row.artifactFileExtension,
        artifactMetadata: row.artifactMetadata,
        score: 0,
      };
      if (!matchesPostFilters(wrapped, filters)) continue;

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
