/**
 * OriginZero GIE-03 — Lexical Similarity & Indexed Blocking Key Generation.
 *
 * Pure TypeScript, MIT-safe clean-room implementations of RapidFuzz-style
 * similarity metrics (Jaro-Winkler, normalized Levenshtein, token sort,
 * token set, and character trigram Jaccard) plus bounded blocking keys.
 */
import {buildTransliterationSkeleton, normalizeEntityName} from './normalization.ts';
import type {BlockKind} from './types.ts';

export function jaroWinklerSimilarity(a: string, b: string): number {
  if (a === b) return a.length === 0 ? 1 : 1;
  if (!a.length || !b.length) return 0;

  const maxDist = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatch = new Uint8Array(a.length);
  const bMatch = new Uint8Array(b.length);
  let matches = 0;

  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - maxDist);
    const end = Math.min(i + maxDist + 1, b.length);
    for (let j = start; j < end; j++) {
      if (bMatch[j]) continue;
      if (a[i] !== b[j]) continue;
      aMatch[i] = 1;
      bMatch[j] = 1;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;

  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatch[i]) continue;
    while (!bMatch[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const jaro =
    (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;

  let prefix = 0;
  const maxPrefix = Math.min(4, a.length, b.length);
  for (let i = 0; i < maxPrefix; i++) {
    if (a[i] === b[i]) prefix++;
    else break;
  }
  return Math.min(1, jaro + prefix * 0.1 * (1 - jaro));
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  // Guard pathological lengths
  const s = a.length > 160 ? a.slice(0, 160) : a;
  const t = b.length > 160 ? b.slice(0, 160) : b;

  let prev = new Uint16Array(t.length + 1);
  let curr = new Uint16Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;

  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    const ch = s.charCodeAt(i - 1);
    for (let j = 1; j <= t.length; j++) {
      const cost = ch === t.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[t.length];
}

export function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return Math.max(0, 1 - levenshteinDistance(a, b) / maxLen);
}

export function tokenSortRatio(a: string, b: string): number {
  const sa = a.split(/\s+/).filter(Boolean).sort().join(' ');
  const sb = b.split(/\s+/).filter(Boolean).sort().join(' ');
  return levenshteinRatio(sa, sb);
}

export function tokenSetRatio(a: string, b: string): number {
  const ta = new Set(a.split(/\s+/).filter(Boolean));
  const tb = new Set(b.split(/\s+/).filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;

  const intersection: string[] = [];
  const diffA: string[] = [];
  const diffB: string[] = [];
  for (const tok of ta) {
    if (tb.has(tok)) intersection.push(tok);
    else diffA.push(tok);
  }
  for (const tok of tb) {
    if (!ta.has(tok)) diffB.push(tok);
  }
  intersection.sort();
  diffA.sort();
  diffB.sort();

  const interStr = intersection.join(' ');
  const combA = [interStr, ...diffA].filter(Boolean).join(' ');
  const combB = [interStr, ...diffB].filter(Boolean).join(' ');

  if (!interStr) {
    return levenshteinRatio(combA, combB);
  }
  return Math.max(
    levenshteinRatio(interStr, combA),
    levenshteinRatio(interStr, combB),
    levenshteinRatio(combA, combB)
  );
}

export function charTrigrams(text: string): Set<string> {
  const padded = ` ${text.replace(/\s+/g, ' ').trim()} `;
  const set = new Set<string>();
  if (padded.length < 3) {
    if (padded.trim()) set.add(padded.trim());
    return set;
  }
  for (let i = 0; i <= padded.length - 3; i++) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

export function trigramJaccard(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ga = charTrigrams(a);
  const gb = charTrigrams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) {
    if (gb.has(g)) inter++;
  }
  const union = ga.size + gb.size - inter;
  return union === 0 ? 0 : inter / union;
}

export interface LexicalScoreBundle {
  combined: number;
  jaroWinkler: number;
  levenshteinRatio: number;
  tokenSortRatio: number;
  tokenSetRatio: number;
  trigramJaccard: number;
}

export function computeLexicalScores(a: string, b: string): LexicalScoreBundle {
  if (!a || !b) {
    return {
      combined: 0,
      jaroWinkler: 0,
      levenshteinRatio: 0,
      tokenSortRatio: 0,
      tokenSetRatio: 0,
      trigramJaccard: 0,
    };
  }
  if (a === b) {
    return {
      combined: 1,
      jaroWinkler: 1,
      levenshteinRatio: 1,
      tokenSortRatio: 1,
      tokenSetRatio: 1,
      trigramJaccard: 1,
    };
  }
  const jw = jaroWinklerSimilarity(a, b);
  const lev = levenshteinRatio(a, b);
  const tSort = tokenSortRatio(a, b);
  const tSet = tokenSetRatio(a, b);
  const tri = trigramJaccard(a, b);

  // Conservative blend emphasizing exact character agreement & token order/coverage
  const combined = Number(
    Math.min(1, 0.30 * jw + 0.25 * lev + 0.20 * tSort + 0.10 * tSet + 0.15 * tri).toFixed(4)
  );
  return {
    combined,
    jaroWinkler: Number(jw.toFixed(4)),
    levenshteinRatio: Number(lev.toFixed(4)),
    tokenSortRatio: Number(tSort.toFixed(4)),
    tokenSetRatio: Number(tSet.toFixed(4)),
    trigramJaccard: Number(tri.toFixed(4)),
  };
}

export interface BlockingKeyEntry {
  blockKind: BlockKind;
  blockKey: string;
}

/**
 * Generates bounded, indexed blocking keys for efficient candidate retrieval
 * without scanning the entire entity table.
 */
export function generateBlockingKeys(
  rawText: string,
  options: {maxKeys?: number; explicitLang?: string} = {}
): BlockingKeyEntry[] {
  const maxKeys = options.maxKeys ?? 24;
  const norm = normalizeEntityName(rawText, options.explicitLang);
  const keys = new Map<string, BlockingKeyEntry>();
  const add = (blockKind: BlockKind, rawKey: string) => {
    const blockKey = rawKey.trim().toLowerCase();
    if (!blockKey || blockKey.length < 2 || keys.size >= maxKeys) return;
    keys.set(`${blockKind}:${blockKey}`, {blockKind, blockKey});
  };

  const compact = norm.normalized.replace(/\s+/g, '');
  if (compact.length >= 2) {
    add('prefix', compact.slice(0, 3));
    if (compact.length >= 5) {
      add('prefix', compact.slice(0, 5));
    }
  }

  // Significant tokens (prevents ultra-generic single-letter blocking explosions)
  for (const tok of norm.coreTokens) {
    if (tok.length >= 2) {
      add('token', tok);
    }
  }

  if (norm.acronym && norm.acronym.length >= 2) {
    add('acronym', norm.acronym);
  }
  if (compact.length >= 2 && compact.length <= 6 && !norm.normalized.includes(' ')) {
    add('acronym', compact);
  }

  // Transliteration skeleton (cross-script EN/AR/KO candidate surfacing)
  if (norm.transliteration) {
    const tCompact = norm.transliteration.replace(/\s+/g, '');
    if (tCompact.length >= 3) {
      add('translit', tCompact.slice(0, 6));
      const skel = buildTransliterationSkeleton(norm.transliteration);
      if (skel.length >= 3) add('translit', skel.slice(0, 8));
    }
    for (const tok of norm.transliteration.split(/\s+/).filter((t) => t.length >= 3)) {
      add('token', tok);
    }
  } else if (norm.detectedScript === 'Latn' && norm.normalized.length >= 3) {
    const skel = buildTransliterationSkeleton(norm.normalized);
    if (skel.length >= 3) add('translit', skel.slice(0, 8));
  }

  // Up to 8 character trigrams for typo resilience
  const tris = Array.from(charTrigrams(norm.normalized))
    .map((g) => g.trim())
    .filter((g) => g.length === 3);
  for (const tri of tris.slice(0, 8)) {
    add('trigram', tri);
  }

  return Array.from(keys.values());
}
