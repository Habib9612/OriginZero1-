/**
 * OriginZero Model Intelligence — Governed Lexical Search Channel.
 *
 * Queries SQLite FTS5 / PostgreSQL tsvector STRICTLY pre-filtered to authorized
 * non-redacted `artifactVersionIds`, merges in-memory BM25 matching over redacted
 * block chunks for `REDACTED` documents (never touching raw chunks), and
 * produces explainable Okapi BM25 scores scoped solely to the authorized candidate set.
 */
import {matchesPostFilters} from './keywordRetriever.ts';
import {scoreDocumentsBm25, type Bm25Document} from './bm25Search.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';
import type {
  Bm25Explanation,
  Bm25Parameters,
  NormalizedQuery,
  RetrievalSearchFilters,
} from './types.ts';

export interface LexicalSearchCandidate extends ChunkWithArtifactInfo {
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
  bm25Explanation: Bm25Explanation;
  exactPhraseMatched: boolean;
}

export class LexicalSearchEngine {
  private readonly store: RetrievalStore;

  constructor(store: RetrievalStore) {
    this.store = store;
  }

  async search(input: {
    tenantId: string;
    query: NormalizedQuery;
    authorizedVersionToScope: Map<
      string,
      {spaceId: string; isTrainingBlocked: boolean}
    >;
    redactedChunks: Array<{
      candidate: ChunkWithArtifactInfo;
      spaceId: string;
      isTrainingBlocked: boolean;
    }>;
    filters?: RetrievalSearchFilters;
    bm25?: Bm25Parameters;
    limit: number;
  }): Promise<LexicalSearchCandidate[]> {
    const allowedVersionIds = Array.from(input.authorizedVersionToScope.keys());
    const pool: Array<{
      candidate: ChunkWithArtifactInfo;
      spaceId: string;
      governanceRepresentation: 'included' | 'redacted';
      isTrainingBlocked: boolean;
    }> = [];

    // 1. Fetch non-redacted authorized chunks directly from DB with strict versionId pre-filter
    if (allowedVersionIds.length > 0) {
      const fetchLimit = Math.min(250, Math.max(input.limit * 4, 40));
      const queryText = input.query.original || '';

      const rawHits = queryText
        ? await this.store.searchKeyword({
            tenantId: input.tenantId,
            query: queryText,
            filters: {
              ...input.filters,
              artifactVersionIds: allowedVersionIds,
            },
            limit: fetchLimit,
          })
        : await this.store.listCandidateChunksWithArtifacts({
            tenantId: input.tenantId,
            filters: {
              ...input.filters,
              artifactVersionIds: allowedVersionIds,
            },
            limit: fetchLimit,
          });

      for (const hit of rawHits) {
        const scope = input.authorizedVersionToScope.get(hit.chunk.artifactVersionId);
        if (!scope) continue; // Defensive fail-closed guard
        if (!matchesPostFilters(hit, input.filters)) continue;
        pool.push({
          candidate: hit,
          spaceId: scope.spaceId,
          governanceRepresentation: 'included',
          isTrainingBlocked: scope.isTrainingBlocked,
        });
      }
    }

    // 2. Include authorized REDACTED chunks (already built solely from redacted blocks)
    for (const rItem of input.redactedChunks) {
      const ch = rItem.candidate.chunk;
      if (input.filters?.chunkTypes?.length && !input.filters.chunkTypes.includes(ch.chunkType)) {
        continue;
      }
      if (
        input.filters?.documentTypes?.length &&
        !input.filters.documentTypes.includes(rItem.candidate.artifactFileExtension) &&
        !input.filters.documentTypes.includes(rItem.candidate.artifactCategory)
      ) {
        continue;
      }
      if (input.filters?.artifactIds?.length && !input.filters.artifactIds.includes(ch.artifactId)) {
        continue;
      }
      if (input.filters?.versionNumber && ch.documentVersion !== input.filters.versionNumber) {
        continue;
      }
      if (!matchesPostFilters(rItem.candidate, input.filters)) continue;

      pool.push({
        candidate: rItem.candidate,
        spaceId: rItem.spaceId,
        governanceRepresentation: 'redacted',
        isTrainingBlocked: rItem.isTrainingBlocked,
      });
    }

    if (pool.length === 0) return [];

    // 3. Score strictly within this authorized candidate pool using configurable explainable BM25
    const bm25Docs: Bm25Document[] = pool.map((entry) => {
      const ch = entry.candidate.chunk;
      const isTable = ch.chunkType === 'table';
      return {
        id: ch.chunkId,
        title: entry.candidate.artifactFilename,
        heading: `${ch.sectionHeading ?? ''} ${ch.headingPath.join(' ')}`.trim(),
        content: ch.contentText,
        tableText: isTable ? ch.contentText : '',
      };
    });

    const bm25Scores = scoreDocumentsBm25(input.query, bm25Docs, input.bm25);
    const hasTerms =
      input.query.tokens.length > 0 ||
      input.query.prefixTokens.length > 0 ||
      input.query.exactPhrases.length > 0;

    const scored: LexicalSearchCandidate[] = [];
    for (const entry of pool) {
      const expl = bm25Scores.get(entry.candidate.chunk.chunkId);
      if (!expl) continue;
      if (hasTerms && expl.score <= 0 && !expl.exactPhraseMatched) continue;

      scored.push({
        ...entry.candidate,
        score: hasTerms ? expl.score : 0.5,
        spaceId: entry.spaceId,
        governanceRepresentation: entry.governanceRepresentation,
        isTrainingBlocked: entry.isTrainingBlocked,
        bm25Explanation: expl,
        exactPhraseMatched: expl.exactPhraseMatched,
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.chunk.chunkId.localeCompare(b.chunk.chunkId);
    });

    return scored.slice(0, input.limit);
  }
}
