/**
 * OriginZero GIE-03 — Reversible, Multilingual Name & Identifier Normalization.
 *
 * Covers:
 * - English, French, Arabic, Korean, and general Unicode (NFKC/NFD)
 * - Script & lightweight language detection
 * - Arabic diacritic stripping, alef/ya/ta-marbuta folding, & deterministic transliteration key
 * - Korean Hangul syllable decomposition -> Revised Romanization approximation
 * - French diacritic folding & legal suffix normalization (SA, SAS, SARL, EURL, SCA, SNC)
 * - Global corporate legal suffixes (Inc, Corp, Corporation, Ltd, LLC, PLC, GmbH, AG, KK, Co, NV, BV)
 * - Namespace-qualified external identifier normalization (LEI, QID, OpenAlex, SEC CIK, DOI, PMID, arXiv, GitHub, npm, PyPI, MPN, ROR, ISIN, CVE)
 *
 * Always preserves the original raw value and emits an explicit trace of transform steps.
 */
import type {NormalizationStep, NormalizedNameResult} from './types.ts';

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
const CJK_RE = /[\u4E00-\u9FFF\u3040-\u30FF]/;
const CYRILLIC_RE = /[\u0400-\u04FF]/;
const LATIN_ACCENT_FR_RE = /[àâçéèêëîïôùûüÿœæ]/i;

const LEGAL_SUFFIX_TOKENS = new Set([
  // English / International
  'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited',
  'llc', 'llp', 'lp', 'plc', 'holdings', 'holding', 'group',
  // French / European
  'sa', 'sas', 'sasu', 'sarl', 'eurl', 'sca', 'snc', 'societe', 'anonyme',
  'gmbh', 'ag', 'kg', 'se', 'nv', 'bv', 'spa', 'srl', 'ab', 'oy', 'as', 'a/s', 'sl',
  // Asia
  'kk', 'kabushiki', 'kaisha', 'pte', 'bhd', 'sdn', 'tbk',
  // Arabic legal forms (normalized Latin & Arabic transliterated/native)
  'ش م م', 'ش م ع', 'ذ م م',
]);

const ARABIC_LEGAL_PHRASES = [
  'شركة مساهمة عامة',
  'شركة مساهمة',
  'ذات مسؤولية محدودة',
  'شركة ذات مسؤولية محدودة',
  'شركة',
  'مجموعة',
  'مؤسسة',
  'القابضة',
];

const FRENCH_STOP_PREFIXES = ['societe ', 'compagnie ', 'etablissements ', 'groupe '];

const ARABIC_TRANSLIT_MAP: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'a', 'ٱ': 'a',
  'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh',
  'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh',
  'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh',
  'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ه': 'h', 'ة': 'a', 'و': 'w', 'ؤ': 'w', 'ي': 'y', 'ى': 'a', 'ئ': 'y', 'ء': '',
};

const HANGUL_INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];
const HANGUL_MEDIALS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];
const HANGUL_FINALS = [
  '', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'p', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 'h',
];

const KOREAN_LEGAL_TOKENS = ['주식회사', '(주)', '㈜', '유한회사', '법인'];

const ACRONYM_STOPWORDS = new Set(['of', 'the', 'and', 'for', 'in', 'de', 'du', 'la', 'le', 'et', 'des', 'von', 'der', 'die', 'al', 'el']);

export function detectScript(text: string): string {
  if (ARABIC_RE.test(text)) return 'Arab';
  if (HANGUL_RE.test(text)) return 'Hang';
  if (CJK_RE.test(text)) return 'Hani';
  if (CYRILLIC_RE.test(text)) return 'Cyrl';
  return 'Latn';
}

export function detectLanguageHint(text: string, explicitLang?: string): string {
  if (explicitLang && explicitLang.trim() && explicitLang.trim().toLowerCase() !== 'und') {
    return explicitLang.trim().toLowerCase().slice(0, 12);
  }
  const script = detectScript(text);
  if (script === 'Arab') return 'ar';
  if (script === 'Hang') return 'ko';
  if (script === 'Hani') return 'zh';
  if (script === 'Cyrl') return 'ru';
  if (LATIN_ACCENT_FR_RE.test(text) || /\b(société|groupe|compagnie|s\.?a\.?s\.?|s\.?a\.?r\.?l\.?|d'|l')\b/i.test(text)) {
    return 'fr';
  }
  return 'en';
}

export function transliterateArabic(text: string): string {
  const cleaned = text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // harakat + tatweel
    .trim();
  let out = '';
  for (const ch of cleaned) {
    if (ch in ARABIC_TRANSLIT_MAP) {
      out += ARABIC_TRANSLIT_MAP[ch];
    } else if (/[a-zA-Z0-9\s]/.test(ch)) {
      out += ch.toLowerCase();
    } else {
      out += ' ';
    }
  }
  // Collapse doubled vowels from alef/ya and normalize whitespace
  return out
    .replace(/\b(al|el)\s+/g, 'al')
    .replace(/([a-z])\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function romanizeHangul(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const sIndex = code - 0xac00;
      const initial = Math.floor(sIndex / (21 * 28));
      const medial = Math.floor((sIndex % (21 * 28)) / 28);
      const final = sIndex % 28;
      out += HANGUL_INITIALS[initial] + HANGUL_MEDIALS[medial] + HANGUL_FINALS[final];
    } else if (/[a-zA-Z0-9\s]/.test(ch)) {
      out += ch.toLowerCase();
    } else {
      out += ' ';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function stripDiacritics(input: string): string {
  // Preserves Arabic letters while removing harakat; folds Latin accents (é -> e, ç -> c)
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/œ/gi, 'oe')
    .replace(/æ/gi, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFC');
}

function normalizeArabicOrthography(input: string): string {
  return input
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة(?=\s|$|[^\p{L}\p{N}])/gu, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

function computeAcronym(tokens: string[]): string | null {
  const significant = tokens.filter((t) => t.length > 0 && !ACRONYM_STOPWORDS.has(t));
  if (significant.length < 2 || significant.length > 7) return null;
  if (!significant.every((t) => /^[a-z0-9]/i.test(t))) return null;
  const acr = significant.map((t) => t[0]).join('');
  return acr.length >= 2 ? acr.toLowerCase() : null;
}

export function normalizeEntityName(raw: string, explicitLang?: string): NormalizedNameResult {
  const original = String(raw ?? '');
  const steps: NormalizationStep[] = [];
  const pushStep = (rule: string, before: string, after: string) => {
    if (before !== after) {
      steps.push({rule, before, after});
    }
  };

  let cur = original.normalize('NFKC');
  pushStep('unicode_nfkc', original, cur);

  const detectedScript = detectScript(cur);
  const detectedLanguage = detectLanguageHint(cur, explicitLang);

  // Strip Korean corporate prefixes/markers before punctuation folding
  if (detectedScript === 'Hang') {
    const before = cur;
    for (const marker of KOREAN_LEGAL_TOKENS) {
      cur = cur.split(marker).join(' ');
    }
    pushStep('korean_legal_marker_strip', before, cur);
  }

  // Strip dotted abbreviations like U.S.A. -> USA, S.A.S. -> SAS
  {
    const before = cur;
    cur = cur.replace(/\b([A-Za-z])\.(?=[A-Za-z]\.)/g, '$1').replace(/\.([A-Za-z])\b/g, '$1');
    pushStep('dotted_abbreviation_compact', before, cur);
  }

  // Case fold + strip diacritics/harakat
  {
    const before = cur;
    cur = stripDiacritics(cur.toLowerCase());
    pushStep('case_and_diacritic_fold', before, cur);
  }

  if (detectedScript === 'Arab') {
    const before = cur;
    cur = normalizeArabicOrthography(cur);
    pushStep('arabic_orthography_fold', before, cur);
  }

  // Expand & and normalize punctuation to spaces while keeping digits/letters/Unicode word chars
  {
    const before = cur;
    cur = cur
      .replace(/&/g, ' and ')
      .replace(/[\u2018\u2019'`]/g, ' ')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    pushStep('punctuation_and_whitespace', before, cur);
  }

  const strictNormalized = cur;
  const removedSuffixes: string[] = [];

  if (detectedScript === 'Arab') {
    let arCur = cur;
    for (const phrase of ARABIC_LEGAL_PHRASES) {
      const normPhrase = normalizeArabicOrthography(stripDiacritics(phrase));
      if (arCur.startsWith(`${normPhrase} `)) {
        removedSuffixes.push(phrase);
        arCur = arCur.slice(normPhrase.length).trim();
      } else if (arCur.endsWith(` ${normPhrase}`)) {
        removedSuffixes.push(phrase);
        arCur = arCur.slice(0, -normPhrase.length).trim();
      }
    }
    if (arCur.length > 0 && arCur !== cur) {
      pushStep('arabic_legal_strip', cur, arCur);
      cur = arCur;
    }
  }

  // Remove French leading legal prefixes only if a meaningful core remains
  if (detectedLanguage === 'fr') {
    for (const pref of FRENCH_STOP_PREFIXES) {
      if (cur.startsWith(pref) && cur.length > pref.length + 2) {
        const before = cur;
        cur = cur.slice(pref.length).trim();
        removedSuffixes.push(pref.trim());
        pushStep('french_legal_prefix_strip', before, cur);
      }
    }
  }

  // Strip trailing corporate legal suffixes iteratively (never strip if it empties the name)
  const rawTokens = cur.split(' ').filter(Boolean);
  const coreTokens = [...rawTokens];
  while (coreTokens.length > 1) {
    const last = coreTokens[coreTokens.length - 1];
    if (LEGAL_SUFFIX_TOKENS.has(last)) {
      removedSuffixes.push(coreTokens.pop()!);
    } else if (
      coreTokens.length >= 3 &&
      coreTokens[coreTokens.length - 2] === 'co' &&
      last === 'ltd'
    ) {
      removedSuffixes.push(coreTokens.pop()!, coreTokens.pop()!);
    } else {
      break;
    }
  }
  const normalized = coreTokens.join(' ').trim() || strictNormalized;
  pushStep('legal_suffix_strip', cur, normalized);

  let transliteration: string | null = null;
  if (detectedScript === 'Arab') {
    transliteration = transliterateArabic(normalized);
  } else if (detectedScript === 'Hang') {
    transliteration = romanizeHangul(normalized);
  }

  const acronym = detectedScript === 'Latn' ? computeAcronym(coreTokens) : null;

  return {
    original,
    normalized,
    strictNormalized,
    coreTokens,
    removedSuffixes,
    acronym,
    detectedScript,
    detectedLanguage,
    transliteration,
    steps,
  };
}

/**
 * Namespace-qualified external identifier normalization.
 * Never strips namespace: callers must always store/compare `(namespace, normalizedValue)`.
 */
export function normalizeExternalIdentifier(
  namespace: string,
  rawValue: string
): {namespace: string; rawValue: string; normalizedValue: string} {
  const ns = String(namespace ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_');
  const raw = String(rawValue ?? '').trim();

  let val = raw.normalize('NFKC').trim();
  switch (ns) {
    case 'lei':
      val = val.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      break;
    case 'wikidata':
    case 'qid':
      val = val.replace(/^https?:\/\/(www\.)?wikidata\.org\/(wiki|entity)\//i, '').toUpperCase();
      break;
    case 'openalex':
      val = val.replace(/^https?:\/\/(api\.)?openalex\.org\//i, '').toUpperCase();
      break;
    case 'ror':
      val = val.replace(/^https?:\/\/ror\.org\//i, '').toLowerCase();
      break;
    case 'sec_cik':
    case 'cik': {
      const digits = val.replace(/\D/g, '');
      val = digits ? digits.padStart(10, '0') : val.toUpperCase();
      break;
    }
    case 'doi':
      val = val.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').toLowerCase();
      break;
    case 'pmid':
      val = val.replace(/^pmid:\s*/i, '').replace(/\D/g, '');
      break;
    case 'arxiv':
      val = val.replace(/^arxiv:\s*/i, '').replace(/v\d+$/i, '').toLowerCase();
      break;
    case 'github_repo':
    case 'github':
      val = val
        .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
        .replace(/\/+$/, '')
        .replace(/\.git$/i, '')
        .toLowerCase();
      break;
    case 'npm':
    case 'pypi':
    case 'package':
      val = val.toLowerCase().replace(/\s+/g, '');
      break;
    case 'isin':
    case 'cve':
      val = val.toUpperCase().replace(/\s+/g, '');
      break;
    case 'mpn':
    case 'gtin':
    case 'ean':
    case 'upc':
      val = val.toUpperCase().replace(/[\s\-_]+/g, '');
      break;
    default:
      val = val.toLowerCase().replace(/\s+/g, ' ');
      break;
  }

  return {namespace: ns, rawValue: raw, normalizedValue: val};
}

/**
 * Generates compact, normalized transliteration comparison key so minor vowel
 * differences in Arabic transliteration (e.g. "al-jazeera" / "aljazeera" /
 * "mohammed" / "muhammad") can still be surfaced as candidate matches WITHOUT
 * ever auto-merging.
 */
export function buildTransliterationSkeleton(text: string): string {
  return stripDiacritics(text.toLowerCase())
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(al|el)\s+/g, 'al')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/[aeiou]/g, '')
    .replace(/\s+/g, '')
    .trim();
}
