/**
 * OriginZero Model Intelligence — Keyword Retriever (SQLite FTS5 BM25 / PostgreSQL GIN tsvector).
 */
import type {RetrievalSearchFilters} from '../types/retrievalTypes.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';

export function matchesPostFilters(item: ChunkWithArtifactInfo, filters?: RetrievalSearchFilters): boolean {
  if (!filters) return true;
  const ch = item.chunk;

  if (typeof filters.pageNumber === 'number') {
    if (!ch.pageNumbers.includes(filters.pageNumber)) return false;
  }

  if (filters.sectionHeading && filters.sectionHeading.trim()) {
    const target = filters.sectionHeading.trim().toLowerCase();
    const headingMatch =
      (ch.sectionHeading || '').toLowerCase().includes(target) ||
      ch.headingPath.some((h) => h.toLowerCase().includes(target));
    if (!headingMatch) return false;
  }

  if (filters.metadata && Object.keys(filters.metadata).length > 0) {
    for (const [k, v] of Object.entries(filters.metadata)) {
      const actual = item.artifactMetadata[k] ?? ch.metadata[k];
      if (actual !== v && String(actual ?? '') !== String(v)) {
        return false;
      }
    }
  }

  return true;
}

export class KeywordRetriever {
  private readonly store: RetrievalStore;

  constructor(store: RetrievalStore) {
    this.store = store;
  }

  async search(input: {
    tenantId: string;
    query: string;
    filters?: RetrievalSearchFilters;
    limit: number;
  }): Promise<ChunkWithArtifactInfo[]> {
    if (!input.query.trim()) {
      const candidates = await this.store.listCandidateChunksWithArtifacts({
        tenantId: input.tenantId,
        filters: input.filters,
        limit: input.limit * 2,
      });
      return candidates
        .filter((c) => matchesPostFilters(c, input.filters))
        .slice(0, input.limit)
        .map((c) => ({...c, score: 0.5}));
    }

    const rawHits = await this.store.searchKeyword({
      tenantId: input.tenantId,
      query: input.query,
      filters: input.filters,
      limit: Math.max(input.limit * 3, 30),
    });

    const filtered = rawHits.filter((h) => matchesPostFilters(h, input.filters));
    const maxScore = filtered.reduce((m, h) => Math.max(m, h.score), 0.0001);

    return filtered.slice(0, input.limit).map((h) => ({
      ...h,
      score: Number((h.score / maxScore).toFixed(6)),
    }));
  }
}
