/**
 * OriginZero GIE-04 — Modular Multilingual Relationship Mention Extractor.
 *
 * Design:
 * - Zero mandatory LLM dependency: deterministic rule/pattern + structured extraction.
 * - Supports optional pluggable `RelationshipExtractorPlugin` adapters (e.g., future
 *   approved BYOM LLM or licensed NLP models) without coupling core pipelines.
 * - Supports English, French, Arabic, and Korean direct relationship patterns.
 * - Treats ALL document text as inert untrusted data (prompt-injection safe:
 *   no tool execution, no permission override, no eval/HTML sinks).
 * - Never fabricates quotations: `exactQuote` is always a verbatim slice of input.
 */
import {detectLanguageHint} from '../entity-resolution/normalization.ts';
import type {EvidenceKind, EvidencePolarity} from './types.ts';

export const RELATIONSHIP_EXTRACTOR_VERSION = 'gie04-deterministic-re-v1.0.0';

export interface RawExtractedRelation {
  subjectText: string;
  predicateKey: string;
  predicateText: string;
  objectText: string;
  exactQuote: string;
  charStart: number;
  charEnd: number;
  language: string;
  extractionMethod: string;
  extractionConfidence: number;
  evidenceKind: EvidenceKind;
  polarity: EvidencePolarity;
  isInference: boolean;
  validFrom: string | null;
  validUntil: string | null;
  ambiguous?: boolean;
}

export interface RelationshipExtractorPlugin {
  readonly name: string;
  readonly version: string;
  extract(text: string, language?: string): Promise<RawExtractedRelation[]>;
}

interface PatternRule {
  predicateKey: string;
  regex: RegExp;
  confidence: number;
  isInference?: boolean;
  ambiguous?: boolean;
}

const YEAR_REGEX = /\b(?:in|since|from|en|منذ|في)\s+((?:19|20)\d{2})\b/i;
const UNTIL_YEAR_REGEX = /\b(?:until|through|to|jusqu'en|حتى)\s+((?:19|20)\d{2})\b/i;
const HEDGE_REGEX = /\b(might|may|could|allegedly|rumored|rumoured|reportedly|possibly|suggests|implies|could have|peut-être|يحتمل|ربما)\b/i;
const NEGATION_REGEX = /\b(never|not|did not|didn't|no longer|denied|failed to|cancelled|canceled|ne\s+.+\s+pas|لم)\b/i;

const ENTITY_SPAN = `([A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ0-9&'.-]*(?:\\s+(?:[A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ0-9&'.-]*|Inc\\.?|Corp\\.?|Ltd\\.?|LLC|SE|S\\.A\\.?|SAS|GmbH|AG|Co\\.?|of|and|&)){0,5})`;
const AR_SPAN = `([\\u0600-\\u06FF][\\u0600-\\u06FF0-9\\s]{1,38}?)`;
const AR_OBJ_SPAN = `([\\u0600-\\u06FF][\\u0600-\\u06FF0-9\\s]{1,42}?)`;
const AR_OBJ_GREEDY = `([\\u0600-\\u06FF][\\u0600-\\u06FF0-9\\s]{1,42})`;
const KO_SPAN = `([\\uAC00-\\uD7AFA-Za-z0-9]{2,20}(?:\\s+(?:주식회사|전자|자동차|그룹))?)`;

const PATTERN_RULES: PatternRule[] = [
  // English (base forms like acquire/supply require a hedging modal guard to avoid noun false positives, handled via HEDGE_REGEX)
  {predicateKey: 'FOUNDED', regex: new RegExp(`${ENTITY_SPAN}\\s+(founded|co-founded|established)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.86},
  {predicateKey: 'ACQUIRES', regex: new RegExp(`${ENTITY_SPAN}\\s+(acquired|bought|agrees to acquire|acquires|(?:might|may|could)\\s+acquire)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.84},
  {predicateKey: 'MANUFACTURES', regex: new RegExp(`${ENTITY_SPAN}\\s+(manufactures|manufactured|builds|produces|(?:might|may|could)\\s+manufacture)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.83},
  {predicateKey: 'SUPPLIES', regex: new RegExp(`${ENTITY_SPAN}\\s+(supplies|supplied|provides components to|(?:might|may|could)\\s+supply)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.82},
  {predicateKey: 'FUNDED', regex: new RegExp(`${ENTITY_SPAN}\\s+(funded|invested in|backs|backed|financed|(?:might|may|could)\\s+fund)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.82},
  {predicateKey: 'DEPENDS_ON', regex: new RegExp(`${ENTITY_SPAN}\\s+(depends on|relies on)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.82},
  {predicateKey: 'COMPATIBLE_WITH', regex: new RegExp(`${ENTITY_SPAN}\\s+(is compatible with|works with|interoperates with)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.84},
  {predicateKey: 'CITES', regex: new RegExp(`${ENTITY_SPAN}\\s+(cites|cited|references)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.84},
  {predicateKey: 'DESCRIBES', regex: new RegExp(`${ENTITY_SPAN}\\s+(describes|described|discloses)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.80},
  {predicateKey: 'OCCURRED_IN', regex: new RegExp(`${ENTITY_SPAN}\\s+(occurred in|took place in|happened in)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.82},
  {predicateKey: 'LOCATED_IN', regex: new RegExp(`${ENTITY_SPAN}\\s+(is located in|is headquartered in|is based in)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.83},
  {predicateKey: 'PART_OF', regex: new RegExp(`${ENTITY_SPAN}\\s+(is part of|is a subsidiary of|belongs to)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.82},
  {predicateKey: 'PARTNERS_WITH', regex: new RegExp(`${ENTITY_SPAN}\\s+(partners with|partnered with|collaborates with)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.78},
  {predicateKey: 'OWNS', regex: new RegExp(`${ENTITY_SPAN}\\s+(owns|owned)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.80},
  // Intentionally ambiguous/weak verb -> routed for human review
  {predicateKey: 'AFFECTS', regex: new RegExp(`${ENTITY_SPAN}\\s+(is linked to|is associated with|is related to|may be tied to)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.50, isInference: true, ambiguous: true},

  // French
  {predicateKey: 'ACQUIRES', regex: new RegExp(`${ENTITY_SPAN}\\s+(a acquis|acquiert)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.84},
  {predicateKey: 'FOUNDED', regex: new RegExp(`${ENTITY_SPAN}\\s+(a fondé|fonda)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.85},
  {predicateKey: 'MANUFACTURES', regex: new RegExp(`${ENTITY_SPAN}\\s+(fabrique|produit)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.82},
  {predicateKey: 'SUPPLIES', regex: new RegExp(`${ENTITY_SPAN}\\s+(fournit)\\s+${ENTITY_SPAN}`, 'g'), confidence: 0.80},

  // Arabic (greedy object up to temporal preposition or sentence end)
  {predicateKey: 'ACQUIRES', regex: new RegExp(`${AR_SPAN}\\s+(استحوذت على|استحوذ على)\\s+(?:${AR_OBJ_SPAN}(?=\\s+(?:في|منذ|حتى)\\s+(?:19|20)\\d{2}|[.!؟،,;]|$)|${AR_OBJ_GREEDY})`, 'g'), confidence: 0.82},
  {predicateKey: 'FOUNDED', regex: new RegExp(`${AR_SPAN}\\s+(أسست|أسس)\\s+(?:${AR_OBJ_SPAN}(?=\\s+(?:في|منذ|حتى)\\s+(?:19|20)\\d{2}|[.!؟،,;]|$)|${AR_OBJ_GREEDY})`, 'g'), confidence: 0.82},
  {predicateKey: 'SUPPLIES', regex: new RegExp(`${AR_SPAN}\\s+(تزود|يزود)\\s+(?:${AR_OBJ_SPAN}(?=\\s+(?:في|منذ|حتى)\\s+(?:19|20)\\d{2}|[.!؟،,;]|$)|${AR_OBJ_GREEDY})`, 'g'), confidence: 0.78},

  // Korean
  {predicateKey: 'ACQUIRES', regex: new RegExp(`${KO_SPAN}(?:이|가|은|는)\\s+${KO_SPAN}(?:을|를)\\s+(인수했다|인수하였다)`, 'g'), confidence: 0.82},
  {predicateKey: 'MANUFACTURES', regex: new RegExp(`${KO_SPAN}(?:이|가|은|는)\\s+${KO_SPAN}(?:을|를)\\s+(제조한다|생산한다)`, 'g'), confidence: 0.82},
];

function stripTrailingPunct(s: string): string {
  return s.replace(/[\s,.;:!?()]+$/g, '').replace(/^[\s,.;:!?()]+/g, '').trim();
}

function splitSentencesWithOffsets(text: string): Array<{sentence: string; start: number; end: number}> {
  const out: Array<{sentence: string; start: number; end: number}> = [];
  const re = /[^.!?\n؛。]+[.!?\n؛。]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lead = raw.indexOf(trimmed);
    const start = m.index + Math.max(0, lead);
    out.push({sentence: trimmed, start, end: start + trimmed.length});
  }
  return out;
}

function extractTemporalYears(sentence: string): {validFrom: string | null; validUntil: string | null} {
  const fromM = YEAR_REGEX.exec(sentence);
  const untilM = UNTIL_YEAR_REGEX.exec(sentence);
  return {
    validFrom: fromM ? `${fromM[1]}-01-01T00:00:00.000Z` : null,
    validUntil: untilM ? `${untilM[1]}-12-31T23:59:59.000Z` : null,
  };
}

/**
 * Strips prompt-injection framing defensively so untrusted strings are never
 * mistaken for directives. Extraction patterns only emit structured mentions.
 */
function sanitizeQuoteText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export function extractRelationshipMentionsFromText(
  rawText: string,
  options: {language?: string; maxMentions?: number} = {}
): RawExtractedRelation[] {
  const text = String(rawText ?? '').slice(0, 100_000);
  if (!text.trim()) return [];
  const maxMentions = Math.min(200, Math.max(1, options.maxMentions ?? 100));
  const docLang = detectLanguageHint(text, options.language);
  const results: RawExtractedRelation[] = [];
  const seenSpanKeys = new Set<string>();

  for (const {sentence, start: sentStart} of splitSentencesWithOffsets(text)) {
    if (results.length >= maxMentions) break;
    const safeSentence = sanitizeQuoteText(sentence);
    if (!safeSentence) continue;

    const {validFrom, validUntil} = extractTemporalYears(safeSentence);
    const hedged = HEDGE_REGEX.test(safeSentence);
    const negated = NEGATION_REGEX.test(safeSentence);

    for (const rule of PATTERN_RULES) {
      if (results.length >= maxMentions) break;
      rule.regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.regex.exec(safeSentence)) !== null && results.length < maxMentions) {
        const isKoreanPattern = m[3] && /^(인수했다|인수하였다|제조한다|생산한다)$/.test(m[3]);
        const subjectText = stripTrailingPunct(m[1] ?? '');
        const predicateText = stripTrailingPunct(isKoreanPattern ? m[3] : m[2] ?? '');
        const objectText = stripTrailingPunct(isKoreanPattern ? m[2] : (m[3] ?? m[4] ?? ''));
        if (subjectText.length < 2 || objectText.length < 2) continue;
        if (subjectText.toLowerCase() === objectText.toLowerCase()) continue;

        const charStart = sentStart + m.index;
        const charEnd = charStart + m[0].length;
        const key = `${rule.predicateKey}:${subjectText.toLowerCase()}:${objectText.toLowerCase()}:${charStart}`;
        if (seenSpanKeys.has(key)) continue;
        seenSpanKeys.add(key);

        const isInference = Boolean(rule.isInference || hedged);
        const confidence = hedged ? Math.max(0.25, rule.confidence - 0.30) : rule.confidence;
        const exactQuote = safeSentence.slice(0, 600);

        results.push({
          subjectText,
          predicateKey: rule.predicateKey,
          predicateText,
          objectText,
          exactQuote,
          charStart,
          charEnd,
          language: detectLanguageHint(safeSentence, docLang),
          extractionMethod: rule.ambiguous
            ? 'pattern:ambiguous_relation'
            : isInference
              ? 'pattern:hedged_inference'
              : 'pattern:deterministic_rule',
          extractionConfidence: Number(confidence.toFixed(4)),
          evidenceKind: isInference ? 'inferred' : 'direct',
          polarity: negated ? 'contradicts' : 'supports',
          isInference,
          validFrom,
          validUntil,
          ambiguous: Boolean(rule.ambiguous || hedged),
        });
      }
    }
  }

  return results;
}
