/**
 * OriginZero Model Intelligence — Hybrid Retrieval & Reciprocal Rank Fusion Engine.
 *
 * Combines:
 *  - Keyword relevance (BM25 / PostgreSQL FTS)
 *  - Semantic similarity (when embeddings are available)
 *  - Structured table/column/field matching
 *  - Document structure boosts (headings, tables, lists)
 *  - Freshness & extraction confidence boosts
 *  - Pluggable RerankerAdapter interface
 */
import type {
  ChunkType,
  RetrievalHit,
  RetrievalSearchFilters,
  RetrievalSearchMode,
  StructuredCellMatch,
} from '../types/retrievalTypes.ts';
import type {KeywordRetriever} from './keywordRetriever.ts';
import type {SemanticRetriever} from './semanticRetriever.ts';
import type {StructuredChunkHit, StructuredRetriever} from './structuredRetriever.ts';
import type {ChunkWithArtifactInfo} from './retrievalStore.ts';

export interface RerankerAdapter {
  readonly rerankerName: string;
  rerank(query: string, candidates: RetrievalHit[]): Promise<RetrievalHit[]>;
}

export interface HybridWeights {
  rrfK?: number;
  keywordWeight?: number;
  semanticWeight?: number;
  structuredWeight?: number;
  freshnessWeight?: number;
  qualityWeight?: number;
}

const STRUCTURE_BOOST: Record<ChunkType, number> = {
  table: 1.15,
  section: 1.05,
  heading: 1.05,
  code: 1.04,
  paragraph: 1.0,
  list: 1.02,
  document: 0.9,
};

function computeFreshnessBoost(artifactCreatedAt: string): number {
  const ts = Date.parse(artifactCreatedAt);
  if (!Number.isFinite(ts)) return 0.5;
  const ageDays = Math.max(0, (Date.now() - ts) / 86_400_000);
  // Smooth decay: 1.0 for today, ~0.85 at 30 days, ~0.5 at 180 days
  return Number((1 / (1 + ageDays / 180)).toFixed(4));
}

export class HybridRetriever {
  private readonly keywordRetriever: KeywordRetriever;
  private readonly semanticRetriever: SemanticRetriever;
  private readonly structuredRetriever: StructuredRetriever;
  private reranker: RerankerAdapter | null = null;

  constructor(opts: {
    keywordRetriever: KeywordRetriever;
    semanticRetriever: SemanticRetriever;
    structuredRetriever: StructuredRetriever;
    reranker?: RerankerAdapter;
  }) {
    this.keywordRetriever = opts.keywordRetriever;
    this.semanticRetriever = opts.semanticRetriever;
    this.structuredRetriever = opts.structuredRetriever;
    this.reranker = opts.reranker ?? null;
  }

  setReranker(reranker: RerankerAdapter | null): void {
    this.reranker = reranker;
  }

  async search(input: {
    tenantId: string;
    query: string;
    mode: RetrievalSearchMode;
    filters?: RetrievalSearchFilters;
    limit: number;
    offset: number;
    weights?: HybridWeights;
  }): Promise<{
    hits: Array<{
      candidate: ChunkWithArtifactInfo;
      matchedCells: StructuredCellMatch[];
      retrievalMethod: string;
      scores: RetrievalHit['scores'];
    }>;
    total: number;
    modeUsed: string;
    embeddingAvailable: boolean;
    degradedToKeywordOnly: boolean;
    estimatedCostUsd: number;
  }> {
    const fetchWindow = Math.min(200, Math.max(30, (input.limit + input.offset) * 3));
    const weights = {
      rrfK: input.weights?.rrfK ?? 60,
      keywordWeight: input.weights?.keywordWeight ?? 1.0,
      semanticWeight: input.weights?.semanticWeight ?? 1.15,
      structuredWeight: input.weights?.structuredWeight ?? 1.25,
      freshnessWeight: input.weights?.freshnessWeight ?? 0.08,
      qualityWeight: input.weights?.qualityWeight ?? 0.08,
    };

    if (input.mode === 'structured') {
      const structHits = await this.structuredRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: input.filters,
        limit: fetchWindow,
      });
      const mapped = structHits.map((h) => ({
        candidate: h,
        matchedCells: h.matchedCells,
        retrievalMethod: h.matchedCells.length > 0 ? 'structured_table' : 'structured_filter',
        scores: {
          finalScore: h.score,
          structuredScore: h.score,
          freshnessBoost: computeFreshnessBoost(h.chunk.artifactCreatedAt),
          qualityBoost: h.chunk.sourceConfidence,
        },
      }));
      return {
        hits: mapped.slice(input.offset, input.offset + input.limit),
        total: mapped.length,
        modeUsed: 'structured',
        embeddingAvailable: false,
        degradedToKeywordOnly: false,
        estimatedCostUsd: 0,
      };
    }

    if (input.mode === 'keyword') {
      const kwHits = await this.keywordRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: input.filters,
        limit: fetchWindow,
      });
      const mapped = kwHits.map((h) => {
        const fresh = computeFreshnessBoost(h.chunk.artifactCreatedAt);
        const finalScore = Number(
          (
            h.score * STRUCTURE_BOOST[h.chunk.chunkType] +
            fresh * weights.freshnessWeight +
            h.chunk.sourceConfidence * weights.qualityWeight
          ).toFixed(6)
        );
        return {
          candidate: h,
          matchedCells: [] as StructuredCellMatch[],
          retrievalMethod: 'keyword_bm25',
          scores: {
            finalScore,
            keywordScore: h.score,
            freshnessBoost: fresh,
            qualityBoost: h.chunk.sourceConfidence,
          },
        };
      });
      mapped.sort((a, b) => b.scores.finalScore - a.scores.finalScore);
      return {
        hits: mapped.slice(input.offset, input.offset + input.limit),
        total: mapped.length,
        modeUsed: 'keyword',
        embeddingAvailable: false,
        degradedToKeywordOnly: false,
        estimatedCostUsd: 0,
      };
    }

    if (input.mode === 'semantic') {
      const semOutcome = await this.semanticRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: input.filters,
        limit: fetchWindow,
      });

      if (!semOutcome.available) {
        // Transparent keyword-only fallback
        const kwFallback = await this.keywordRetriever.search({
          tenantId: input.tenantId,
          query: input.query,
          filters: input.filters,
          limit: fetchWindow,
        });
        const mapped = kwFallback.map((h) => ({
          candidate: h,
          matchedCells: [] as StructuredCellMatch[],
          retrievalMethod: 'keyword_fallback',
          scores: {
            finalScore: h.score,
            keywordScore: h.score,
          },
        }));
        return {
          hits: mapped.slice(input.offset, input.offset + input.limit),
          total: mapped.length,
          modeUsed: 'keyword_fallback',
          embeddingAvailable: false,
          degradedToKeywordOnly: true,
          estimatedCostUsd: 0,
        };
      }

      const mapped = semOutcome.results.map((h) => ({
        candidate: h,
        matchedCells: [] as StructuredCellMatch[],
        retrievalMethod: 'semantic_vector',
        scores: {
          finalScore: h.score,
          semanticScore: h.score,
          freshnessBoost: computeFreshnessBoost(h.chunk.artifactCreatedAt),
          qualityBoost: h.chunk.sourceConfidence,
        },
      }));
      return {
        hits: mapped.slice(input.offset, input.offset + input.limit),
        total: mapped.length,
        modeUsed: 'semantic',
        embeddingAvailable: true,
        degradedToKeywordOnly: false,
        estimatedCostUsd: semOutcome.estimatedCostUsd,
      };
    }

    // Hybrid mode: Keyword + Semantic + Structured + Reciprocal Rank Fusion
    const [kwHits, semOutcome, structHits] = await Promise.all([
      this.keywordRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: input.filters,
        limit: fetchWindow,
      }),
      this.semanticRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: input.filters,
        limit: fetchWindow,
      }),
      this.structuredRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: input.filters,
        limit: fetchWindow,
      }),
    ]);

    const pool = new Map<
      string,
      {
        candidate: ChunkWithArtifactInfo;
        matchedCells: StructuredCellMatch[];
        keywordRank?: number;
        keywordScore?: number;
        semanticRank?: number;
        semanticScore?: number;
        structuredRank?: number;
        structuredScore?: number;
      }
    >();

    kwHits.forEach((h, i) => {
      pool.set(h.chunk.chunkId, {
        candidate: h,
        matchedCells: [],
        keywordRank: i + 1,
        keywordScore: h.score,
      });
    });

    semOutcome.results.forEach((h, i) => {
      const existing = pool.get(h.chunk.chunkId);
      if (existing) {
        existing.semanticRank = i + 1;
        existing.semanticScore = h.score;
      } else {
        pool.set(h.chunk.chunkId, {
          candidate: h,
          matchedCells: [],
          semanticRank: i + 1,
          semanticScore: h.score,
        });
      }
    });

    structHits.forEach((h: StructuredChunkHit, i) => {
      const existing = pool.get(h.chunk.chunkId);
      if (existing) {
        existing.structuredRank = i + 1;
        existing.structuredScore = h.score;
        existing.matchedCells = h.matchedCells;
      } else {
        pool.set(h.chunk.chunkId, {
          candidate: h,
          matchedCells: h.matchedCells,
          structuredRank: i + 1,
          structuredScore: h.score,
        });
      }
    });

    const fused = Array.from(pool.values()).map((entry) => {
      let rrf = 0;
      const methods: string[] = [];
      if (entry.keywordRank !== undefined) {
        rrf += weights.keywordWeight * (1 / (weights.rrfK + entry.keywordRank));
        methods.push('keyword');
      }
      if (entry.semanticRank !== undefined) {
        rrf += weights.semanticWeight * (1 / (weights.rrfK + entry.semanticRank));
        methods.push('semantic');
      }
      if (entry.structuredRank !== undefined) {
        rrf += weights.structuredWeight * (1 / (weights.rrfK + entry.structuredRank));
        methods.push('structured');
      }

      const fresh = computeFreshnessBoost(entry.candidate.chunk.artifactCreatedAt);
      const structureMult = STRUCTURE_BOOST[entry.candidate.chunk.chunkType] ?? 1.0;
      const quality = entry.candidate.chunk.sourceConfidence;

      const finalScore = Number(
        (
          rrf * 30 * structureMult +
          fresh * weights.freshnessWeight +
          quality * weights.qualityWeight
        ).toFixed(6)
      );

      return {
        candidate: entry.candidate,
        matchedCells: entry.matchedCells,
        retrievalMethod: methods.length > 1 ? `hybrid(${methods.join('+')})` : methods[0] || 'hybrid',
        scores: {
          finalScore,
          keywordScore: entry.keywordScore,
          semanticScore: entry.semanticScore,
          structuredScore: entry.structuredScore,
          freshnessBoost: fresh,
          qualityBoost: quality,
          rrfScore: Number(rrf.toFixed(6)),
        },
      };
    });

    fused.sort((a, b) => b.scores.finalScore - a.scores.finalScore);

    return {
      hits: fused.slice(input.offset, input.offset + input.limit),
      total: fused.length,
      modeUsed: semOutcome.available ? 'hybrid(keyword+semantic+structured)' : 'hybrid_keyword_fallback',
      embeddingAvailable: semOutcome.available,
      degradedToKeywordOnly: !semOutcome.available,
      estimatedCostUsd: semOutcome.estimatedCostUsd,
    };
  }

  async applyOptionalReranker(query: string, hits: RetrievalHit[]): Promise<RetrievalHit[]> {
    if (!this.reranker || hits.length === 0) return hits;
    return this.reranker.rerank(query, hits);
  }
}
