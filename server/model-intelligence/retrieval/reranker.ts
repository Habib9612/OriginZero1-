/**
 * OriginZero Model Intelligence — Pluggable Reranker & Native Deterministic Reranker.
 *
 * Requires no external reranking API. Evaluates exact phrase matches, heading
 * relevance, metadata relevance, structural chunk type, and recency.
 */
import type {ChunkType, NormalizedQuery} from './types.ts';

export interface RerankCandidate<T> {
  id: string;
  baseScore: number;
  text: string;
  document: string;
  sectionHeading: string | null;
  headingPath: string[];
  chunkType: ChunkType;
  metadata: Record<string, unknown>;
  artifactCreatedAt: string;
  exactPhraseMatched?: boolean;
  payload: T;
}

export interface RerankResult<T> {
  id: string;
  score: number;
  signals: Record<string, number>;
  headingMatched: boolean;
  exactPhraseMatched: boolean;
  payload: T;
}

export interface RetrievalReranker {
  readonly name: string;
  rerank<T>(query: NormalizedQuery, candidates: RerankCandidate<T>[]): Promise<RerankResult<T>[]>;
}

const STRUCTURAL_SIGNAL: Record<ChunkType, number> = {
  table: 0.14,
  section: 0.1,
  heading: 0.1,
  code: 0.08,
  list: 0.05,
  paragraph: 0.04,
  document: 0.0,
};

export class DeterministicReranker implements RetrievalReranker {
  readonly name = 'deterministic_native_v1';

  async rerank<T>(
    query: NormalizedQuery,
    candidates: RerankCandidate<T>[]
  ): Promise<RerankResult<T>[]> {
    const queryLower = query.normalized.replace(/"/g, '').trim();
    const tokens = query.tokens;

    const scored = candidates.map((c) => {
      const textLower = c.text.toLowerCase();
      const headingText = `${c.sectionHeading ?? ''} ${c.headingPath.join(' ')}`.toLowerCase();
      const metaText = Object.values(c.metadata ?? {})
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .join(' ')
        .toLowerCase();
      const docLower = c.document.toLowerCase();

      // Exact phrase relevance
      let exactPhraseBoost = 0;
      let exactPhraseMatched = Boolean(c.exactPhraseMatched);
      if (query.exactPhrases.length > 0) {
        const matchedPhrases = query.exactPhrases.filter((p) =>
          textLower.includes(p.toLowerCase()) || headingText.includes(p.toLowerCase())
        ).length;
        if (matchedPhrases > 0) {
          exactPhraseMatched = true;
          exactPhraseBoost = 0.25 * (matchedPhrases / query.exactPhrases.length);
        }
      } else if (queryLower.length >= 6 && textLower.includes(queryLower)) {
        exactPhraseMatched = true;
        exactPhraseBoost = 0.18;
      }

      // Heading relevance
      const headingMatches =
        tokens.length > 0 ? tokens.filter((t) => headingText.includes(t)).length : 0;
      const headingMatched = headingMatches > 0;
      const headingBoost =
        tokens.length > 0 ? 0.16 * (headingMatches / tokens.length) : 0;

      // Metadata & filename relevance
      const metaMatches =
        tokens.length > 0
          ? tokens.filter((t) => metaText.includes(t) || docLower.includes(t)).length
          : 0;
      const metadataBoost =
        tokens.length > 0 ? 0.08 * (metaMatches / tokens.length) : 0;

      // Structural relevance
      const structuralBoost = STRUCTURAL_SIGNAL[c.chunkType] ?? 0;

      // Smooth recency signal
      let recencyBoost = 0;
      const ts = Date.parse(c.artifactCreatedAt);
      if (Number.isFinite(ts)) {
        const ageDays = Math.max(0, (Date.now() - ts) / 86_400_000);
        recencyBoost = 0.06 * (1 / (1 + ageDays / 180));
      }

      const finalScore = Number(
        (
          c.baseScore +
          exactPhraseBoost +
          headingBoost +
          metadataBoost +
          structuralBoost +
          recencyBoost
        ).toFixed(6)
      );

      return {
        id: c.id,
        score: finalScore,
        headingMatched,
        exactPhraseMatched,
        signals: {
          baseScore: Number(c.baseScore.toFixed(6)),
          exactPhraseBoost: Number(exactPhraseBoost.toFixed(4)),
          headingBoost: Number(headingBoost.toFixed(4)),
          metadataBoost: Number(metadataBoost.toFixed(4)),
          structuralBoost: Number(structuralBoost.toFixed(4)),
          recencyBoost: Number(recencyBoost.toFixed(4)),
        },
        payload: c.payload,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored;
  }
}
