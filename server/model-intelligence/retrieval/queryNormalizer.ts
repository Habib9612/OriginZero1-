/**
 * OriginZero Model Intelligence — Query Normalizer & Safe FTS5 Query Builder.
 */
import type {NormalizedQuery} from './types.ts';

const MAX_QUERY_LENGTH = 512;
const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from',
  'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to',
  'was', 'were', 'with',
]);

function escapeFtsTerm(term: string): string {
  return term.replace(/[^a-zA-Z0-9_]/g, '').trim();
}

export function normalizeQuery(rawQuery: string): NormalizedQuery {
  const original = String(rawQuery ?? '').trim().slice(0, MAX_QUERY_LENGTH);
  if (!original) {
    return {
      original: '',
      normalized: '',
      tokens: [],
      exactPhrases: [],
      prefixTokens: [],
      hasExactPhrase: false,
      ftsQuery: '',
    };
  }

  // Extract quoted exact phrases before lowercasing/stripping quotes
  const exactPhrases: string[] = [];
  const phraseRegex = /"([^"]{2,120})"/g;
  let match: RegExpExecArray | null;
  while ((match = phraseRegex.exec(original)) !== null) {
    const cleaned = match[1].replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 2) {
      exactPhrases.push(cleaned);
    }
    if (exactPhrases.length >= 5) break;
  }

  const normalized = original
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  // Detect prefix wildcard tokens like `contrac*`
  const rawParts = normalized.replace(/"/g, ' ').split(/\s+/).filter(Boolean);
  const prefixTokens: string[] = [];
  const tokenSet = new Set<string>();

  for (const part of rawParts) {
    const isPrefix = part.endsWith('*') && part.length >= 3;
    const cleaned = part.replace(/[^a-z0-9_.-]/g, '').replace(/^[.-]+|[.-]+$/g, '');
    if (cleaned.length < 2) continue;

    if (isPrefix) {
      const safePrefix = escapeFtsTerm(cleaned);
      if (safePrefix.length >= 2 && !prefixTokens.includes(safePrefix)) {
        prefixTokens.push(safePrefix);
      }
    }

    if (!STOPWORDS.has(cleaned) || rawParts.length <= 2) {
      tokenSet.add(cleaned);
    }
  }

  // Ensure stopword-only queries still produce tokens
  if (tokenSet.size === 0) {
    for (const part of rawParts) {
      const cleaned = part.replace(/[^a-z0-9_.-]/g, '');
      if (cleaned.length >= 2) tokenSet.add(cleaned);
    }
  }

  const tokens = Array.from(tokenSet).slice(0, 16);

  // Build safe FTS5 MATCH query expression
  const ftsParts: string[] = [];
  for (const phrase of exactPhrases) {
    const safeWords = phrase
      .split(/\s+/)
      .map(escapeFtsTerm)
      .filter((w) => w.length >= 1);
    if (safeWords.length > 0) {
      ftsParts.push(`"${safeWords.join(' ')}"`);
    }
  }
  for (const p of prefixTokens) {
    ftsParts.push(`${p}*`);
  }
  for (const tok of tokens) {
    const safe = escapeFtsTerm(tok);
    if (safe.length >= 2 && !prefixTokens.includes(safe)) {
      ftsParts.push(`"${safe}"`);
    }
  }

  return {
    original,
    normalized,
    tokens,
    exactPhrases,
    prefixTokens,
    hasExactPhrase: exactPhrases.length > 0,
    ftsQuery: ftsParts.slice(0, 16).join(' OR '),
  };
}
