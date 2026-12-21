/**
 * OriginZero Model Intelligence — Governed Semantic Vector Search Channel.
 *
 * Strictly enforces:
 *  - Model name, model version, and vector dimension compatibility (never mixes spaces)
 *  - Pre-filtering to authorized non-redacted `artifactVersionIds` (EXCLUDED never searched;
 *    REDACTED docs are not matched against raw embeddings)
 *  - Graceful lexical-only fallback when unconfigured or provider errors occur
 */
import type {EmbeddingService} from '../embeddings/embeddingService.ts';
import {matchesPostFilters} from './keywordRetriever.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';
import {cosineSimilarity} from './semanticRetriever.ts';
import type {RetrievalSearchFilters} from './types.ts';

export interface VectorSearchCandidate extends ChunkWithArtifactInfo {
  spaceId: string;
  governanceRepresentation: 'included';
  isTrainingBlocked: boolean;
  modelName: string;
  modelVersion: string;
  dimensions: number;
}

export interface VectorSearchOutcome {
  available: boolean;
  results: VectorSearchCandidate[];
  embeddingLatencyMs: number;
  estimatedCostUsd: number;
  degradedReason?: string;
}

export class VectorSearchEngine {
  private readonly store: RetrievalStore;
  private readonly embeddingService: EmbeddingService;

  constructor(store: RetrievalStore, embeddingService: EmbeddingService) {
    this.store = store;
    this.embeddingService = embeddingService;
  }

  getCapabilities(): {
    available: boolean;
    provider: string;
    modelName: string;
    modelVersion: string;
    dimensions: number;
    storageBackend: 'sqlite_in_process_scan' | 'postgres_vector_ready';
    notes: string;
  } {
    const info = this.embeddingService.getProviderInfo();
    const backend = this.store.resolveBackend();
    const isPg = backend.driver === 'postgres';
    return {
      available: info.available,
      provider: info.provider,
      modelName: info.modelName,
      modelVersion: info.modelVersion,
      dimensions: info.dimensions,
      storageBackend: isPg ? 'postgres_vector_ready' : 'sqlite_in_process_scan',
      notes: info.available
        ? isPg
          ? 'Embedding provider active. Vector similarity is scoped to exact model name/version/dimension.'
          : 'Embedding provider active using SQLite in-process cosine scan (suitable for dev/small corpora; use PostgreSQL + pgvector for large-scale production).'
        : 'No embedding provider configured. System operates cleanly in lexical BM25 and structured retrieval mode without fabricating vectors.',
    };
  }

  async search(input: {
    tenantId: string;
    query: string;
    authorizedVersionToScope: Map<string, {spaceId: string; isTrainingBlocked: boolean}>;
    filters?: RetrievalSearchFilters;
    limit: number;
    signal?: AbortSignal;
  }): Promise<VectorSearchOutcome> {
    if (!this.embeddingService.isAvailable()) {
      return {
        available: false,
        results: [],
        embeddingLatencyMs: 0,
        estimatedCostUsd: 0,
        degradedReason: 'Embedding provider is not configured.',
      };
    }

    if (!input.query.trim() || input.authorizedVersionToScope.size === 0) {
      return {
        available: true,
        results: [],
        embeddingLatencyMs: 0,
        estimatedCostUsd: 0,
      };
    }

    const info = this.embeddingService.getProviderInfo();
    const start = performance.now();
    let queryEmb: {vector: number[]; tokens: number; costUsd: number} | null = null;
    try {
      queryEmb = await this.embeddingService.embedQueryText(input.query, input.signal);
    } catch (err) {
      return {
        available: false,
        results: [],
        embeddingLatencyMs: Math.round(performance.now() - start),
        estimatedCostUsd: 0,
        degradedReason:
          err instanceof Error ? err.message : 'Semantic query embedding request failed.',
      };
    }
    const embeddingLatencyMs = Math.round(performance.now() - start);

    if (!queryEmb || queryEmb.vector.length === 0) {
      return {
        available: false,
        results: [],
        embeddingLatencyMs,
        estimatedCostUsd: 0,
        degradedReason: 'Embedding provider returned an empty vector.',
      };
    }

    const includeHistorical = Boolean(
      input.filters?.includeHistoricalVersions || input.filters?.versionNumber
    );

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
        embeddingLatencyMs,
        estimatedCostUsd: queryEmb.costUsd,
        degradedReason:
          'No completed embeddings exist for the active embedding model and version.',
      };
    }

    const filters = input.filters ?? {};
    const scored: VectorSearchCandidate[] = [];

    for (const row of candidates) {
      const ch = row.chunk;
      // Strict authorization pre-filter (EXCLUDED and REDACTED versions are NOT in this map)
      const scope = input.authorizedVersionToScope.get(ch.artifactVersionId);
      if (!scope) continue;

      // Strict dimension and model/version isolation
      if (row.embedding.dimensions !== queryEmb.vector.length) continue;
      if (row.embedding.vector.length !== queryEmb.vector.length) continue;
      if (row.embedding.modelName !== info.modelName) continue;
      if (row.embedding.modelVersion !== info.modelVersion) continue;

      if (filters.versionNumber && ch.documentVersion !== filters.versionNumber) continue;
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
      if (!Number.isFinite(sim) || sim <= 0) continue;

      scored.push({
        ...wrapped,
        score: Number(sim.toFixed(6)),
        spaceId: scope.spaceId,
        governanceRepresentation: 'included',
        isTrainingBlocked: scope.isTrainingBlocked,
        modelName: row.embedding.modelName,
        modelVersion: row.embedding.modelVersion,
        dimensions: row.embedding.dimensions,
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.chunk.chunkId.localeCompare(b.chunk.chunkId);
    });

    return {
      available: true,
      results: scored.slice(0, input.limit),
      embeddingLatencyMs,
      estimatedCostUsd: queryEmb.costUsd,
    };
  }
}
