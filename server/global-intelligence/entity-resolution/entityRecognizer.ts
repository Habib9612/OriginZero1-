/**
 * OriginZero GIE-03 — Ontology-Driven Entity Recognizer (Deterministic Tier-1).
 *
 * Extracts unconfirmed entity mentions from acquired/processed text with:
 * - Strict derivation of proposed entity types from GIE-02 `ResolvedOntologyChain`
 * - Multilingual pattern coverage (English, French, Arabic, Korean)
 * - Structured namespace-qualified identifier extraction (DOI, PMID, arXiv, CVE,
 *   LEI, Wikidata QID, SEC CIK, GitHub repo, ISIN)
 * - Exact character offsets, block ID, surrounding context window, script/language
 * - Strict separation: every mention starts as `status = 'unconfirmed'` and is
 *   NEVER automatically treated as a confirmed real-world entity.
 * - Treats all input document text as inert untrusted data.
 */
import crypto from 'node:crypto';
import type {ResolvedOntologyChain} from '../types.ts';
import {detectLanguageHint, detectScript, normalizeEntityName, normalizeExternalIdentifier} from './normalization.ts';
import type {EntityMentionRecord, ExtractedIdentifier} from './types.ts';

export const RECOGNIZER_ALGORITHM_VERSION = 'gie03-deterministic-ner-v1.0.0';

export interface RecognizeMentionsInput {
  tenantScope: string;
  sourceDocumentId: string;
  blockId?: string | null;
  text: string;
  language?: string;
  ontologyChain: ResolvedOntologyChain;
  contextWindowChars?: number;
  maxMentions?: number;
  knownLexicon?: Array<{label: string; typeUriOrKey: string; language?: string}>;
  recognizedAt?: string;
}

interface IdentifierPattern {
  namespace: string;
  regex: RegExp;
  defaultTypeKeys: string[];
  valueGroup?: number;
}

const IDENTIFIER_PATTERNS: IdentifierPattern[] = [
  {
    namespace: 'cve',
    regex: /\b(CVE-\d{4}-\d{4,7})\b/gi,
    defaultTypeKeys: ['VulnerabilityCVE', 'Event'],
  },
  {
    namespace: 'doi',
    regex: /\b(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/gi,
    defaultTypeKeys: ['Document', 'Dataset', 'Concept'],
    valueGroup: 1,
  },
  {
    namespace: 'arxiv',
    regex: /\barXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)\b/gi,
    defaultTypeKeys: ['Document', 'Concept'],
    valueGroup: 1,
  },
  {
    namespace: 'pmid',
    regex: /\bPMID:\s*(\d{5,10})\b/gi,
    defaultTypeKeys: ['Document'],
    valueGroup: 1,
  },
  {
    namespace: 'lei',
    regex: /\bLEI[:\s]+([A-Z0-9]{18}\d{2})\b/g,
    defaultTypeKeys: ['Company', 'Issuer', 'Organization'],
    valueGroup: 1,
  },
  {
    namespace: 'wikidata',
    regex: /\b(?:wikidata[:\s]+|https?:\/\/(?:www\.)?wikidata\.org\/(?:wiki|entity)\/)(Q\d{2,10})\b/gi,
    defaultTypeKeys: ['Organization', 'Entity'],
    valueGroup: 1,
  },
  {
    namespace: 'sec_cik',
    regex: /\bCIK[:\s#]+(\d{1,10})\b/gi,
    defaultTypeKeys: ['Issuer', 'Company', 'Organization'],
    valueGroup: 1,
  },
  {
    namespace: 'isin',
    regex: /\bISIN[:\s]+([A-Z]{2}[A-Z0-9]{9}\d)\b/g,
    defaultTypeKeys: ['Security', 'Asset'],
    valueGroup: 1,
  },
  {
    namespace: 'github_repo',
    regex: /\bhttps?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?=[/\s),.;]|$)/gi,
    defaultTypeKeys: ['OpenSourceRepo', 'SoftwarePackage', 'Product'],
    valueGroup: 1,
  },
];

// Multilingual corporate / institutional suffixes mapped to ontology type keys
const ORG_SUFFIX_REGEX =
  /\b([A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ0-9&'’.-]+(?:\s+(?:[A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ0-9&'’.-]+|of|and|for|the|de|du|la|le|&)){0,6}\s+(?:Inc\.?|Incorporated|Corp\.?|Corporation|Ltd\.?|Limited|LLC|LLP|PLC|GmbH|AG|S\.?A\.?S\.?|S\.?A\.?R\.?L\.?|S\.?A\.?|N\.?V\.?|B\.?V\.?|K\.?K\.?|Holdings|Group|Technologies|Systems|Semiconductor|Pharmaceuticals|Bank|Financial|Motors|Aerospace|University|Institute|Laboratory|Foundation|Ministry|Commission|Agency|Authority|Regulator))/g;

const ARABIC_ORG_REGEX =
  /(?:شركة|مجموعة|مؤسسة|بنك|جامعة|معهد|هيئة|وزارة)\s+[\u0600-\u06FF0-9\s]{2,48}?(?=[،.;:\n!?()]|\s+(?:في|من|على|عن|إلى|التي|الذي|وقد|حيث|و|أو)\b|$)/g;

const KOREAN_ORG_REGEX =
  /(?:주식회사\s*[\uAC00-\uD7AFA-Za-z0-9]{2,20}|[\uAC00-\uD7AFA-Za-z0-9]{2,20}\s*(?:주식회사|\(주\)|㈜|전자|자동차|은행|대학교|연구소|그룹))/g;

const FRENCH_ORG_PREFIX_REGEX =
  /\b((?:Société|Groupe|Compagnie|Banque|Ministère|Institut|Université|Agence)\s+(?:d['’]|de\s+la\s+|de\s+|des\s+|du\s+)?[A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ0-9&'’.-]+(?:\s+[A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ0-9&'’.-]+){0,4})/g;

const FORM_FILING_REGEX = /\b(Form\s+(?:10-K|10-Q|8-K|20-F|S-1|DEF\s+14A))\b/gi;
const REGULATION_REGEX = /\b(GDPR|CCPA|HIPAA|SOX|EU\s+AI\s+Act|DORA|MiFID\s+II|Basel\s+III|RFC\s+\d{3,5}|ISO\/IEC\s+\d{4,6})\b/g;

// Known person title cues (public-figure references only; never private surveillance)
const PERSON_TITLE_REGEX =
  /\b(?:CEO|CFO|CTO|COO|Chair(?:man|woman|person)?|President|Founder|Director|Professor|Dr\.|Prof\.|Mr\.|Ms\.|M\.|Mme)\s+([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'-]+\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'-]+(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'-]+)?)\b/g;

// Acronym in parentheses immediately after a phrase: "International Business Machines (IBM)"
const ACRONYM_DEF_REGEX = /\(([A-Z][A-Z0-9]{1,7})\)/g;

// General capitalized multi-word noun phrase fallback (low confidence, needs resolution)
const CAPITALIZED_SPAN_REGEX =
  /\b([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ0-9]+(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ0-9]+){1,3})\b/g;

const STOP_PHRASES = new Set([
  'the', 'this', 'that', 'these', 'those', 'monday', 'tuesday', 'wednesday', 'thursday',
  'friday', 'saturday', 'sunday', 'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december', 'united nations',
  'chief executive officer', 'new york', 'san francisco', 'section', 'table', 'figure',
]);

function resolveTypeUriFromChain(chain: ResolvedOntologyChain, candidateKeys: string[]): string | null {
  for (const key of candidateKeys) {
    // Direct URI match
    if (chain.typesByUri.has(key)) return key;
    // Match by typeKey
    for (const def of chain.typesByUri.values()) {
      if (def.typeKey.toLowerCase() === key.toLowerCase() && !def.isAbstract) {
        return def.uri;
      }
    }
  }
  // Safe fallback to first non-abstract domain_entity type in chain
  for (const def of chain.typesByUri.values()) {
    if (def.category === 'domain_entity' && !def.isAbstract) {
      return def.uri;
    }
  }
  return null;
}

function classifyOrganizationSubtype(name: string, chain: ResolvedOntologyChain): string {
  const lower = name.toLowerCase();
  if (/(university|institute|laboratory|연구소|대학교|جامعة|معهد|institut|université)/.test(lower)) {
    return resolveTypeUriFromChain(chain, ['ResearchInstitution', 'Organization'])!;
  }
  if (/(ministry|commission|agency|authority|regulator|وزارة|هيئة|ministère|agence)/.test(lower)) {
    return resolveTypeUriFromChain(chain, ['Regulator', 'GovernmentBody', 'Organization'])!;
  }
  if (/(foundation|consortium|ngo|association)/.test(lower)) {
    return resolveTypeUriFromChain(chain, ['NGO', 'Organization'])!;
  }
  if (/(inc|corp|ltd|llc|llp|plc|gmbh|ag|s\.?a|sas|sarl|k\.?k|motors|bank|semiconductor|technologies|holdings|شركة|주식회사|\(주\)|㈜|전자|자동차)/.test(lower)) {
    return resolveTypeUriFromChain(chain, ['Company', 'Issuer', 'Organization'])!;
  }
  return resolveTypeUriFromChain(chain, ['Organization', 'Company'])!;
}

function extractContextWindow(text: string, start: number, end: number, radius: number): string {
  const left = Math.max(0, start - radius);
  const right = Math.min(text.length, end + radius);
  return text.slice(left, right).replace(/\s+/g, ' ').trim();
}

function newMentionId(): string {
  return `gmen_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function extractStructuredIdentifiers(text: string): ExtractedIdentifier[] {
  const results: ExtractedIdentifier[] = [];
  const seen = new Set<string>();
  for (const pat of IDENTIFIER_PATTERNS) {
    pat.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pat.regex.exec(text)) !== null) {
      const rawVal = pat.valueGroup ? m[pat.valueGroup] : m[0];
      if (!rawVal) continue;
      const innerOffset = pat.valueGroup ? m[0].indexOf(rawVal) : 0;
      const start = m.index + Math.max(0, innerOffset);
      const end = start + rawVal.length;
      const norm = normalizeExternalIdentifier(pat.namespace, rawVal);
      const key = `${norm.namespace}:${norm.normalizedValue}:${start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        namespace: norm.namespace,
        rawValue: norm.rawValue,
        normalizedValue: norm.normalizedValue,
        start,
        end,
      });
    }
  }
  return results;
}

export function recognizeEntityMentions(input: RecognizeMentionsInput): EntityMentionRecord[] {
  const rawText = String(input.text ?? '');
  if (!rawText.trim()) return [];
  // Bound text length for safe synchronous processing
  const text = rawText.length > 100_000 ? rawText.slice(0, 100_000) : rawText;
  const maxMentions = Math.min(500, Math.max(1, input.maxMentions ?? 200));
  const ctxRadius = Math.min(400, Math.max(40, input.contextWindowChars ?? 160));
  const now = input.recognizedAt ?? new Date().toISOString();
  const docLang = detectLanguageHint(text, input.language);

  const identifiers = extractStructuredIdentifiers(text);
  const mentions: EntityMentionRecord[] = [];
  const occupiedSpans: Array<{start: number; end: number; key: string}> = [];

  const overlapsExisting = (start: number, end: number): boolean =>
    occupiedSpans.some((s) => start < s.end && end > s.start);

  const pushMention = (params: {
    mentionText: string;
    start: number;
    end: number;
    proposedTypeUri: string | null;
    extractionMethod: string;
    confidence: number;
    language?: string;
    linkedIds?: ExtractedIdentifier[];
  }) => {
    if (mentions.length >= maxMentions) return;
    if (!params.proposedTypeUri) return;
    const cleaned = params.mentionText.trim();
    if (cleaned.length < 2) return;
    const norm = normalizeEntityName(cleaned, params.language ?? docLang);
    if (!norm.normalized || STOP_PHRASES.has(norm.normalized)) return;

    const spanKey = `${params.start}:${params.end}:${norm.normalized}`;
    if (occupiedSpans.some((s) => s.key === spanKey)) return;

    const nearbyIds =
      params.linkedIds ??
      identifiers.filter((id) => id.start >= params.start - 40 && id.end <= params.end + 80);

    mentions.push({
      mentionId: newMentionId(),
      tenantScope: input.tenantScope,
      mentionText: cleaned,
      normalizedMention: norm.normalized,
      proposedTypeUri: params.proposedTypeUri,
      sourceDocumentId: input.sourceDocumentId,
      blockId: input.blockId ?? null,
      charStart: params.start,
      charEnd: params.end,
      contextWindow: extractContextWindow(text, params.start, params.end, ctxRadius),
      language: params.language ?? norm.detectedLanguage,
      script: detectScript(cleaned),
      extractionMethod: params.extractionMethod,
      algorithmVersion: RECOGNIZER_ALGORITHM_VERSION,
      confidence: Number(Math.min(1, Math.max(0.05, params.confidence)).toFixed(4)),
      ontologyId: input.ontologyChain.ontology.ontologyId,
      ontologyVersionId: input.ontologyChain.activeVersion.versionId,
      extractedIdentifiers: nearbyIds,
      resolutionId: null,
      resolvedEntityId: null,
      status: 'unconfirmed',
      recognizedAt: now,
      createdAt: now,
    });
    occupiedSpans.push({start: params.start, end: params.end, key: spanKey});
  };

  // 1. Optional caller-supplied domain lexicon (exact longest-first matching against ontology types)
  if (input.knownLexicon && input.knownLexicon.length > 0) {
    const sorted = [...input.knownLexicon].sort((a, b) => b.label.length - a.label.length);
    const lowerText = text.toLowerCase();
    for (const item of sorted) {
      const target = item.label.trim();
      if (target.length < 2) continue;
      const needle = target.toLowerCase();
      let idx = 0;
      while ((idx = lowerText.indexOf(needle, idx)) !== -1 && mentions.length < maxMentions) {
        const end = idx + target.length;
        const leftChar = idx > 0 ? text[idx - 1] : ' ';
        const rightChar = end < text.length ? text[end] : ' ';
        const isBoundary = !/[\p{L}\p{N}]/u.test(leftChar) && !/[\p{L}\p{N}]/u.test(rightChar);
        if (isBoundary && !overlapsExisting(idx, end)) {
          const typeUri = resolveTypeUriFromChain(input.ontologyChain, [item.typeUriOrKey]);
          pushMention({
            mentionText: text.slice(idx, end),
            start: idx,
            end,
            proposedTypeUri: typeUri,
            extractionMethod: 'lexicon_match',
            confidence: 0.78,
            language: item.language,
          });
        }
        idx = end;
      }
    }
  }

  // 2. Structured identifier mentions (CVE, DOI, arXiv, PMID, LEI, QID, CIK, ISIN, GitHub repo)
  for (const id of identifiers) {
    const patDef = IDENTIFIER_PATTERNS.find((p) => p.namespace === id.namespace);
    const typeUri = resolveTypeUriFromChain(input.ontologyChain, patDef?.defaultTypeKeys ?? ['Entity']);
    pushMention({
      mentionText: id.rawValue,
      start: id.start,
      end: id.end,
      proposedTypeUri: typeUri,
      extractionMethod: `identifier_pattern:${id.namespace}`,
      confidence: 0.92,
      linkedIds: [id],
    });
  }

  // 3. Regulatory filings & formal regulations/standards
  for (const [regex, keys, method, conf] of [
    [FORM_FILING_REGEX, ['Filing', 'Document'], 'pattern:regulatory_filing', 0.86],
    [REGULATION_REGEX, ['ProtocolStandard', 'Regulation'], 'pattern:regulation_or_standard', 0.85],
  ] as const) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      if (overlapsExisting(m.index, m.index + m[0].length)) continue;
      pushMention({
        mentionText: m[0],
        start: m.index,
        end: m.index + m[0].length,
        proposedTypeUri: resolveTypeUriFromChain(input.ontologyChain, [...keys]),
        extractionMethod: method,
        confidence: conf,
      });
    }
  }

  // 4. Multilingual organizations (EN/EU legal suffixes, FR prefixes, AR, KO)
  for (const regex of [ORG_SUFFIX_REGEX, FRENCH_ORG_PREFIX_REGEX, ARABIC_ORG_REGEX, KOREAN_ORG_REGEX]) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const span = (m[1] ?? m[0]).trim();
      const offset = m.index + m[0].indexOf(span);
      const end = offset + span.length;
      if (overlapsExisting(offset, end)) continue;
      pushMention({
        mentionText: span,
        start: offset,
        end,
        proposedTypeUri: classifyOrganizationSubtype(span, input.ontologyChain),
        extractionMethod: 'pattern:organization_multilingual',
        confidence: 0.80,
      });
    }
  }

  // 5. Public-figure person title mentions
  PERSON_TITLE_REGEX.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = PERSON_TITLE_REGEX.exec(text)) !== null) {
    const personName = pm[1].trim();
    const offset = pm.index + pm[0].indexOf(personName);
    const end = offset + personName.length;
    if (overlapsExisting(offset, end)) continue;
    pushMention({
      mentionText: personName,
      start: offset,
      end,
      proposedTypeUri: resolveTypeUriFromChain(input.ontologyChain, ['Person']),
      extractionMethod: 'pattern:person_with_role_title',
      confidence: 0.72,
    });
  }

  // 6. Parenthetical acronyms (e.g., "(IBM)", "(SEC)")
  ACRONYM_DEF_REGEX.lastIndex = 0;
  let am: RegExpExecArray | null;
  while ((am = ACRONYM_DEF_REGEX.exec(text)) !== null) {
    const acr = am[1];
    const offset = am.index + 1;
    const end = offset + acr.length;
    if (overlapsExisting(offset, end)) continue;
    pushMention({
      mentionText: acr,
      start: offset,
      end,
      proposedTypeUri: resolveTypeUriFromChain(input.ontologyChain, ['Organization', 'Technology', 'Concept']),
      extractionMethod: 'pattern:parenthetical_acronym',
      confidence: 0.62,
    });
  }

  // 7. Conservative capitalized multi-word span fallback (unconfirmed, lower confidence)
  CAPITALIZED_SPAN_REGEX.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = CAPITALIZED_SPAN_REGEX.exec(text)) !== null) {
    const span = cm[1].trim();
    const offset = cm.index;
    const end = offset + span.length;
    if (overlapsExisting(offset, end)) continue;
    const norm = normalizeEntityName(span, docLang);
    if (STOP_PHRASES.has(norm.normalized)) continue;
    if (span.split(/\s+/).length < 2) continue;
    pushMention({
      mentionText: span,
      start: offset,
      end,
      proposedTypeUri: resolveTypeUriFromChain(input.ontologyChain, ['Organization', 'Product', 'Technology', 'Location']),
      extractionMethod: 'heuristic:capitalized_span',
      confidence: 0.45,
    });
  }

  // Sort in reading order
  return mentions.sort((a, b) => (a.charStart ?? 0) - (b.charStart ?? 0));
}
