/**
 * OriginZero Model Intelligence — Hybrid Reciprocal Rank Fusion (RRF) Ranking Service.
 */
import type {RrfConfig} from './types.ts';

export interface RankedChannelItem<T> {
  id: string;
  item: T;
  score: number;
  exactPhraseMatched?: boolean;
}

export interface FusedRankResult<T> {
  id: string;
  item: T;
  lexicalRank: number | null;
  lexicalScore: number | null;
  semanticRank: number | null;
  semanticScore: number | null;
  structuredRank: number | null;
  structuredScore: number | null;
  hybridRank: number;
  rrfScore: number;
  finalScore: number;
  methods: string[];
  exactPhraseMatched: boolean;
}

export function fuseWithRrf<T>(input: {
  lexical: RankedChannelItem<T>[];
  semantic: RankedChannelItem<T>[];
  structured: RankedChannelItem<T>[];
  config?: RrfConfig;
  exactMatchPriority?: boolean;
}): FusedRankResult<T>[] {
  const k = Math.max(1, input.config?.k ?? 60);
  const wLex = input.config?.lexicalWeight ?? 1.0;
  const wSem = input.config?.semanticWeight ?? 1.15;
  const wStruct = input.config?.structuredWeight ?? 1.1;
  const exactBoost = input.exactMatchPriority ? (input.config?.exactMatchBoost ?? 0.35) : 0;

  const pool = new Map<
    string,
    {
      id: string;
      item: T;
      lexicalRank: number | null;
      lexicalScore: number | null;
      semanticRank: number | null;
      semanticScore: number | null;
      structuredRank: number | null;
      structuredScore: number | null;
      exactPhraseMatched: boolean;
    }
  >();

  const ensure = (entry: RankedChannelItem<T>) => {
    let existing = pool.get(entry.id);
    if (!existing) {
      existing = {
        id: entry.id,
        item: entry.item,
        lexicalRank: null,
        lexicalScore: null,
        semanticRank: null,
        semanticScore: null,
        structuredRank: null,
        structuredScore: null,
        exactPhraseMatched: false,
      };
      pool.set(entry.id, existing);
    }
    if (entry.exactPhraseMatched) {
      existing.exactPhraseMatched = true;
    }
    return existing;
  };

  input.lexical.forEach((entry, i) => {
    const row = ensure(entry);
    row.lexicalRank = i + 1;
    row.lexicalScore = entry.score;
  });

  input.semantic.forEach((entry, i) => {
    const row = ensure(entry);
    row.semanticRank = i + 1;
    row.semanticScore = entry.score;
  });

  input.structured.forEach((entry, i) => {
    const row = ensure(entry);
    row.structuredRank = i + 1;
    row.structuredScore = entry.score;
  });

  const fused = Array.from(pool.values()).map((row) => {
    let rrf = 0;
    const methods: string[] = [];

    if (row.lexicalRank !== null) {
      rrf += wLex * (1 / (k + row.lexicalRank));
      methods.push('lexical');
    }
    if (row.semanticRank !== null) {
      rrf += wSem * (1 / (k + row.semanticRank));
      methods.push('semantic');
    }
    if (row.structuredRank !== null) {
      rrf += wStruct * (1 / (k + row.structuredRank));
      methods.push('structured');
    }

    const boost = row.exactPhraseMatched && exactBoost > 0 ? 1 + exactBoost : 1;
    const finalScore = Number((rrf * 30 * boost).toFixed(6));

    return {
      ...row,
      hybridRank: 0,
      rrfScore: Number(rrf.toFixed(6)),
      finalScore,
      methods,
    };
  });

  fused.sort((a, b) => {
    if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
    return a.id.localeCompare(b.id);
  });

  fused.forEach((row, idx) => {
    row.hybridRank = idx + 1;
  });

  return fused;
}
