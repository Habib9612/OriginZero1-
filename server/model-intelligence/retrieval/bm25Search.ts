/**
 * OriginZero Model Intelligence — Native Explainable BM25 Ranking Engine.
 *
 * Computes configurable Okapi BM25 scores over candidate chunk text, titles,
 * headings, and table structures without external search services or tenant data leakage.
 */
import type {Bm25Explanation, Bm25Parameters, NormalizedQuery} from './types.ts';

export interface Bm25Document {
  id: string;
  title?: string;
  heading?: string;
  content: string;
  tableText?: string;
}

const DEFAULT_K1 = 1.2;
const DEFAULT_B = 0.75;
const DEFAULT_TITLE_WEIGHT = 2.0;
const DEFAULT_HEADING_WEIGHT = 1.8;
const DEFAULT_CONTENT_WEIGHT = 1.0;
const DEFAULT_TABLE_WEIGHT = 1.3;

export function tokenizeForBm25(text: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
}

function countTermFreqs(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const tok of tokens) {
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
  }
  return tf;
}

export function scoreDocumentsBm25(
  query: NormalizedQuery,
  docs: Bm25Document[],
  params: Bm25Parameters = {}
): Map<string, Bm25Explanation> {
  const result = new Map<string, Bm25Explanation>();
  if (docs.length === 0) return result;

  const k1 = params.k1 ?? DEFAULT_K1;
  const b = params.b ?? DEFAULT_B;
  const wTitle = params.titleWeight ?? DEFAULT_TITLE_WEIGHT;
  const wHeading = params.headingWeight ?? DEFAULT_HEADING_WEIGHT;
  const wContent = params.contentWeight ?? DEFAULT_CONTENT_WEIGHT;
  const wTable = params.tableWeight ?? DEFAULT_TABLE_WEIGHT;

  const queryTerms = Array.from(
    new Set(
      [...query.tokens, ...query.prefixTokens]
        .map((t) => t.toLowerCase().replace(/[^a-z0-9_]+/g, ''))
        .filter((t) => t.length >= 2)
    )
  );

  // Precompute per-document field token counts & frequencies (strictly within caller's authorized docs)
  const docStats = docs.map((doc) => {
    const titleTokens = tokenizeForBm25(doc.title ?? '');
    const headingTokens = tokenizeForBm25(doc.heading ?? '');
    const contentTokens = tokenizeForBm25(doc.content);
    const tableTokens = tokenizeForBm25(doc.tableText ?? '');

    const titleTf = countTermFreqs(titleTokens);
    const headingTf = countTermFreqs(headingTokens);
    const contentTf = countTermFreqs(contentTokens);
    const tableTf = countTermFreqs(tableTokens);

    const docLength =
      titleTokens.length * wTitle +
      headingTokens.length * wHeading +
      contentTokens.length * wContent +
      tableTokens.length * wTable;

    const combinedLower = `${doc.title ?? ''} ${doc.heading ?? ''} ${doc.content} ${doc.tableText ?? ''}`.toLowerCase();

    return {
      id: doc.id,
      docLength: Math.max(1, docLength),
      titleTf,
      headingTf,
      contentTf,
      tableTf,
      combinedLower,
    };
  });

  const N = docStats.length;
  const avgDocLength = Math.max(
    1,
    docStats.reduce((sum, d) => sum + d.docLength, 0) / N
  );

  // Compute document frequency (DF) strictly inside this authorized candidate set
  const dfMap = new Map<string, number>();
  for (const term of queryTerms) {
    let df = 0;
    const isPrefix = query.prefixTokens.includes(term);
    for (const d of docStats) {
      const hasTerm = isPrefix
        ? d.combinedLower.includes(term)
        : d.titleTf.has(term) || d.headingTf.has(term) || d.contentTf.has(term) || d.tableTf.has(term);
      if (hasTerm) df++;
    }
    dfMap.set(term, df);
  }

  for (const d of docStats) {
    const lengthNorm = 1 - b + b * (d.docLength / avgDocLength);
    let totalScore = 0;
    const matchedTerms: Bm25Explanation['matchedTerms'] = [];

    for (const term of queryTerms) {
      const isPrefix = query.prefixTokens.includes(term);
      const fields: string[] = [];
      let weightedTf = 0;

      const tCount = isPrefix ? (d.titleTf.size > 0 ? countPrefixMatches(d.titleTf, term) : 0) : d.titleTf.get(term) ?? 0;
      const hCount = isPrefix ? countPrefixMatches(d.headingTf, term) : d.headingTf.get(term) ?? 0;
      const cCount = isPrefix ? countPrefixMatches(d.contentTf, term) : d.contentTf.get(term) ?? 0;
      const tbCount = isPrefix ? countPrefixMatches(d.tableTf, term) : d.tableTf.get(term) ?? 0;

      if (tCount > 0) {
        weightedTf += tCount * wTitle;
        fields.push('title');
      }
      if (hCount > 0) {
        weightedTf += hCount * wHeading;
        fields.push('heading');
      }
      if (cCount > 0) {
        weightedTf += cCount * wContent;
        fields.push('content');
      }
      if (tbCount > 0) {
        weightedTf += tbCount * wTable;
        fields.push('table');
      }

      if (weightedTf <= 0) continue;

      const df = dfMap.get(term) ?? 0;
      // Robertson-Sparck Jones IDF with +0.5 smoothing so terms appearing in all candidates still score positively
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const tfNorm = (weightedTf * (k1 + 1)) / (weightedTf + k1 * lengthNorm);
      const contribution = idf * tfNorm;
      totalScore += contribution;

      matchedTerms.push({
        term,
        tf: Number(weightedTf.toFixed(2)),
        df,
        idf: Number(idf.toFixed(4)),
        contribution: Number(contribution.toFixed(4)),
        fields,
      });
    }

    const exactPhraseMatched =
      query.exactPhrases.length > 0 &&
      query.exactPhrases.some((phrase) => d.combinedLower.includes(phrase.toLowerCase()));
    if (exactPhraseMatched) {
      totalScore *= 1.35;
    }

    result.set(d.id, {
      score: Number(totalScore.toFixed(6)),
      k1,
      b,
      docLength: Math.round(d.docLength),
      avgDocLength: Math.round(avgDocLength),
      lengthNorm: Number(lengthNorm.toFixed(4)),
      matchedTerms,
      exactPhraseMatched,
    });
  }

  return result;
}

function countPrefixMatches(tf: Map<string, number>, prefix: string): number {
  let sum = 0;
  for (const [token, count] of tf.entries()) {
    if (token.startsWith(prefix)) sum += count;
  }
  return sum;
}
