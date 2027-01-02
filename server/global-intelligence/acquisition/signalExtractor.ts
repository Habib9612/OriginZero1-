/**
 * OriginZero GIE-07 — Signal Extractor.
 *
 * Extracts candidate entities, relationships, and claims from retrieved web
 * pages (HTML/markdown/RSS) or vault document chunks in strict priority order:
 *   1. Structured data (JSON-LD, OpenGraph, microdata)
 *   2. Feed/metadata fields (RSS/Atom author, category, dates)
 *   3. Deterministic relation patterns on text ("X acquired Y", etc.)
 *   4. Optional LLM-assisted extraction (strictly off unless
 *      ORIGINZERO_GIE_LLM_EXTRACTION=true AND caller provides configured runner)
 *
 * No external network calls occur here. Every signal carries full provenance.
 */
import {normalizeEntityName} from '../entity-resolution/normalization.ts';
import type {ResolvedOntologyChain} from '../types.ts';
import type {
  AcquisitionSourceType,
  RawExtractedSignal,
  SignalExtractionMethod,
  SignalProvenance,
} from './types.ts';

const CORE_NS = 'urn:oz:core:v1#';

export function isLlmExtractionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ORIGINZERO_GIE_LLM_EXTRACTION ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export interface SignalExtractionInput {
  sourceType: AcquisitionSourceType;
  sourceRef: string;
  sourceUrl?: string | null;
  documentId?: string | null;
  retrievalLayer?: string | null;
  html?: string | null;
  text?: string | null;
  feedXml?: string | null;
  ontologyChain?: ResolvedOntologyChain | null;
  extractedAt?: string;
  llmExtractor?: (input: {
    text: string;
    sourceRef: string;
    ontologySummary: string[];
  }) => Promise<RawExtractedSignal[]>;
}

const MAX_SCAN_BYTES = 250_000;

function clip(value: string, maxLen = 280): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function stripTags(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveTypeUri(
  schemaType: string,
  chain?: ResolvedOntologyChain | null
): {uri: string; label: string} {
  const raw = schemaType.trim().replace(/^https?:\/\/schema\.org\//i, '');
  const lower = raw.toLowerCase();

  // Check resolved ontology chain first
  if (chain) {
    for (const t of chain.typesByUri.values()) {
      if (t.typeKey.toLowerCase() === lower || t.label.toLowerCase() === lower) {
        return {uri: t.uri, label: t.label};
      }
    }
  }

  if (/(corporation|company|enterprise|business)/i.test(raw)) {
    return {uri: `${CORE_NS}Company`, label: 'Company'};
  }
  if (/(organization|organisation|publisher|newsmedia|university|institute)/i.test(raw)) {
    return {uri: `${CORE_NS}Organization`, label: 'Organization'};
  }
  if (/(person|author|founder|ceo|executive)/i.test(raw)) {
    return {uri: `${CORE_NS}Person`, label: 'Person'};
  }
  if (/(event|conference|meeting|acquisition)/i.test(raw)) {
    return {uri: `${CORE_NS}Event`, label: 'Event'};
  }
  if (/(article|document|report|webpage|scholarly|dataset|book)/i.test(raw)) {
    return {uri: `${CORE_NS}Document`, label: 'Document'};
  }
  if (/(place|location|postaladdress|city|country)/i.test(raw)) {
    return {uri: `${CORE_NS}Location`, label: 'Location'};
  }
  if (/(product|software|application|tool|service)/i.test(raw)) {
    return {uri: `${CORE_NS}Artifact`, label: 'Product'};
  }
  return {uri: `${CORE_NS}Entity`, label: 'Entity'};
}

function makeProvenance(
  input: SignalExtractionInput,
  method: SignalExtractionMethod,
  evidenceSpan: string,
  extractedAt: string,
  offsets?: {charStart?: number | null; charEnd?: number | null}
): SignalProvenance {
  return {
    sourceType: input.sourceType,
    sourceRef: input.sourceRef,
    sourceUrl: input.sourceUrl ?? (input.sourceType === 'url' ? input.sourceRef : null),
    documentId: input.documentId ?? (input.sourceType === 'document' ? input.sourceRef : null),
    retrievalLayer: input.retrievalLayer ?? null,
    extractionMethod: method,
    extractedAt,
    evidenceSpan: clip(evidenceSpan, 360),
    charStart: offsets?.charStart ?? null,
    charEnd: offsets?.charEnd ?? null,
  };
}

function extractNameFromNode(node: unknown): string | null {
  if (typeof node === 'string' && node.trim()) return node.trim();
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
    if (typeof obj.legalName === 'string' && obj.legalName.trim()) return obj.legalName.trim();
    if (typeof obj.addressLocality === 'string' && obj.addressLocality.trim()) {
      const country = typeof obj.addressCountry === 'string' ? `, ${obj.addressCountry}` : '';
      return `${obj.addressLocality.trim()}${country}`;
    }
  }
  return null;
}

function walkJsonLdNode(
  node: unknown,
  input: SignalExtractionInput,
  extractedAt: string,
  out: RawExtractedSignal[],
  rawSnippet: string
): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      walkJsonLdNode(item, input, extractedAt, out, rawSnippet);
    }
    return;
  }
  if (!node || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj['@graph'])) {
    walkJsonLdNode(obj['@graph'], input, extractedAt, out, rawSnippet);
  }

  const rawType = obj['@type'];
  const typeList = Array.isArray(rawType)
    ? rawType.map((x) => String(x))
    : typeof rawType === 'string'
      ? [rawType]
      : [];
  const primaryType = typeList[0] || '';
  const name = extractNameFromNode(obj);
  const typeMeta = primaryType ? resolveTypeUri(primaryType, input.ontologyChain) : null;

  if (name && typeMeta) {
    const norm = normalizeEntityName(name).normalized || name.toLowerCase();
    const desc = typeof obj.description === 'string' ? clip(obj.description, 220) : rawSnippet;
    out.push({
      signalType: 'entity',
      confidence: 0.92,
      payload: {
        kind: 'entity',
        name: clip(name, 140),
        canonicalName: norm,
        entityTypeUri: typeMeta.uri,
        entityTypeLabel: typeMeta.label,
        context: clip(desc || name, 260),
        provenance: makeProvenance(input, 'structured:jsonld', rawSnippet || name, extractedAt),
      },
    });
  }

  // Extract structured relationships from common JSON-LD properties
  const relMappings: Array<{prop: string; predicateKey: string; defaultObjType: string}> = [
    {prop: 'founder', predicateKey: 'FOUNDED_BY', defaultObjType: 'Person'},
    {prop: 'founders', predicateKey: 'FOUNDED_BY', defaultObjType: 'Person'},
    {prop: 'parentOrganization', predicateKey: 'SUBSIDIARY_OF', defaultObjType: 'Organization'},
    {prop: 'author', predicateKey: 'AUTHORED_BY', defaultObjType: 'Person'},
    {prop: 'publisher', predicateKey: 'PUBLISHED_BY', defaultObjType: 'Organization'},
    {prop: 'location', predicateKey: 'LOCATED_IN', defaultObjType: 'Place'},
    {prop: 'address', predicateKey: 'LOCATED_IN', defaultObjType: 'Place'},
    {prop: 'manufacturer', predicateKey: 'MANUFACTURED_BY', defaultObjType: 'Organization'},
  ];

  if (name && typeMeta) {
    const subjCanon = normalizeEntityName(name).normalized || name.toLowerCase();
    for (const rel of relMappings) {
      const val = obj[rel.prop];
      if (!val) continue;
      const items = Array.isArray(val) ? val : [val];
      for (const target of items) {
        const targetName = extractNameFromNode(target);
        if (!targetName || targetName.toLowerCase() === name.toLowerCase()) continue;
        const targetRawType =
          target && typeof target === 'object' && typeof (target as any)['@type'] === 'string'
            ? String((target as any)['@type'])
            : rel.defaultObjType;
        const targetMeta = resolveTypeUri(targetRawType, input.ontologyChain);
        const objCanon = normalizeEntityName(targetName).normalized || targetName.toLowerCase();
        out.push({
          signalType: 'entity',
          confidence: 0.88,
          payload: {
            kind: 'entity',
            name: clip(targetName, 140),
            canonicalName: objCanon,
            entityTypeUri: targetMeta.uri,
            entityTypeLabel: targetMeta.label,
            context: clip(`${name} ${rel.prop}: ${targetName}`, 260),
            provenance: makeProvenance(
              input,
              'structured:jsonld',
              `${name} ${rel.prop} ${targetName}`,
              extractedAt
            ),
          },
        });
        out.push({
          signalType: 'relationship',
          confidence: 0.9,
          payload: {
            kind: 'relationship',
            subjectName: clip(name, 140),
            subjectCanonical: subjCanon,
            subjectTypeUri: typeMeta.uri,
            predicateKey: rel.predicateKey,
            objectName: clip(targetName, 140),
            objectCanonical: objCanon,
            objectTypeUri: targetMeta.uri,
            provenance: makeProvenance(
              input,
              'structured:jsonld',
              `${name} ${rel.prop}: ${targetName}`,
              extractedAt
            ),
          },
        });
      }
    }

    // Structured factual claims from JSON-LD literal properties
    const claimProps: Array<{prop: string; predicateKey: string}> = [
      {prop: 'foundingDate', predicateKey: 'FOUNDED_DATE'},
      {prop: 'datePublished', predicateKey: 'PUBLISHED_DATE'},
      {prop: 'tickerSymbol', predicateKey: 'TICKER_SYMBOL'},
      {prop: 'leiCode', predicateKey: 'LEI_CODE'},
    ];
    for (const cp of claimProps) {
      const val = obj[cp.prop];
      if (typeof val === 'string' && val.trim()) {
        out.push({
          signalType: 'claim',
          confidence: 0.9,
          payload: {
            kind: 'claim',
            subjectName: clip(name, 140),
            subjectCanonical: subjCanon,
            predicateKey: cp.predicateKey,
            literalValueText: clip(val.trim(), 160),
            statement: clip(`${name} ${cp.prop} is ${val.trim()}`, 260),
            provenance: makeProvenance(
              input,
              'structured:jsonld',
              `${cp.prop}: ${val.trim()}`,
              extractedAt
            ),
          },
        });
      }
    }
  }
}

function extractFromJsonLd(html: string, input: SignalExtractionInput, extractedAt: string): RawExtractedSignal[] {
  const out: RawExtractedSignal[] = [];
  const scriptRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = scriptRe.exec(html)) !== null && count < 20) {
    count++;
    const raw = (match[1] ?? '').trim();
    if (!raw || raw.length > 100_000) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      walkJsonLdNode(parsed, input, extractedAt, out, clip(raw, 280));
    } catch {
      // Ignore malformed JSON-LD blocks cleanly
    }
  }
  return out;
}

function extractFromOpenGraph(html: string, input: SignalExtractionInput, extractedAt: string): RawExtractedSignal[] {
  const out: RawExtractedSignal[] = [];
  const metaRe = /<meta[^>]+(?:property|name)=["'](og:[^"']+|article:[^"']+)["'][^>]*content=["']([^"']+)["'][^>]*>/gi;
  const metaReRev = /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](og:[^"']+|article:[^"']+)["'][^>]*>/gi;
  const props = new Map<string, string>();
  let match: RegExpExecArray | null;
  while ((match = metaRe.exec(html)) !== null) {
    props.set(match[1].toLowerCase(), match[2].trim());
  }
  while ((match = metaReRev.exec(html)) !== null) {
    const key = match[2].toLowerCase();
    if (!props.has(key)) props.set(key, match[1].trim());
  }

  const siteName = props.get('og:site_name');
  if (siteName) {
    const norm = normalizeEntityName(siteName).normalized || siteName.toLowerCase();
    out.push({
      signalType: 'entity',
      confidence: 0.78,
      payload: {
        kind: 'entity',
        name: clip(siteName, 140),
        canonicalName: norm,
        entityTypeUri: `${CORE_NS}Organization`,
        entityTypeLabel: 'Organization',
        context: clip(props.get('og:description') || siteName, 240),
        provenance: makeProvenance(input, 'structured:opengraph', `og:site_name=${siteName}`, extractedAt),
      },
    });
  }

  const title = props.get('og:title');
  const pubTime = props.get('article:published_time');
  if (title && pubTime) {
    const subjNorm = normalizeEntityName(title).normalized || title.toLowerCase();
    out.push({
      signalType: 'claim',
      confidence: 0.76,
      payload: {
        kind: 'claim',
        subjectName: clip(title, 140),
        subjectCanonical: subjNorm,
        predicateKey: 'PUBLISHED_DATE',
        literalValueText: clip(pubTime, 80),
        statement: clip(`"${title}" was published on ${pubTime}`, 260),
        provenance: makeProvenance(
          input,
          'structured:opengraph',
          `article:published_time=${pubTime}`,
          extractedAt
        ),
      },
    });
  }

  const author = props.get('article:author');
  if (author && !/^https?:\/\//i.test(author)) {
    const norm = normalizeEntityName(author).normalized || author.toLowerCase();
    out.push({
      signalType: 'entity',
      confidence: 0.75,
      payload: {
        kind: 'entity',
        name: clip(author, 140),
        canonicalName: norm,
        entityTypeUri: `${CORE_NS}Person`,
        entityTypeLabel: 'Person',
        context: clip(title ? `Author of ${title}` : `Article author: ${author}`, 240),
        provenance: makeProvenance(input, 'structured:opengraph', `article:author=${author}`, extractedAt),
      },
    });
  }

  return out;
}

function extractFromMicrodata(html: string, input: SignalExtractionInput, extractedAt: string): RawExtractedSignal[] {
  const out: RawExtractedSignal[] = [];
  const blockRe = /itemtype=["']https?:\/\/schema\.org\/([A-Za-z]+)["'][^>]*>([\s\S]{0,600})/gi;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = blockRe.exec(html)) !== null && count < 15) {
    const rawType = match[1];
    const body = match[2];
    const nameMatch = /itemprop=["']name["'][^>]*>([^<]{2,120})</i.exec(body);
    if (!nameMatch) continue;
    count++;
    const name = nameMatch[1].trim();
    const typeMeta = resolveTypeUri(rawType, input.ontologyChain);
    const norm = normalizeEntityName(name).normalized || name.toLowerCase();
    out.push({
      signalType: 'entity',
      confidence: 0.8,
      payload: {
        kind: 'entity',
        name: clip(name, 140),
        canonicalName: norm,
        entityTypeUri: typeMeta.uri,
        entityTypeLabel: typeMeta.label,
        context: clip(stripTags(body), 240),
        provenance: makeProvenance(
          input,
          'structured:microdata',
          `schema.org/${rawType}: ${name}`,
          extractedAt
        ),
      },
    });
  }
  return out;
}

function extractFromFeedXml(xml: string, input: SignalExtractionInput, extractedAt: string): RawExtractedSignal[] {
  const out: RawExtractedSignal[] = [];
  const authorRe = /<(?:author|dc:creator)[^>]*>(?:<name>)?([^<]{2,120})(?:<\/name>)?<\/(?:author|dc:creator)>/gi;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = authorRe.exec(xml)) !== null && count < 15) {
    const author = m[1].trim();
    if (!author) continue;
    count++;
    const norm = normalizeEntityName(author).normalized || author.toLowerCase();
    out.push({
      signalType: 'entity',
      confidence: 0.72,
      payload: {
        kind: 'entity',
        name: clip(author, 140),
        canonicalName: norm,
        entityTypeUri: `${CORE_NS}Person`,
        entityTypeLabel: 'Person',
        context: `Feed author in ${input.sourceRef}`,
        provenance: makeProvenance(input, 'feed:rss_atom', m[0], extractedAt),
      },
    });
  }

  const catRe = /<category[^>]*>([^<]{2,80})<\/category>/gi;
  count = 0;
  while ((m = catRe.exec(xml)) !== null && count < 10) {
    const cat = m[1].trim();
    if (!cat) continue;
    count++;
    out.push({
      signalType: 'claim',
      confidence: 0.65,
      payload: {
        kind: 'claim',
        subjectName: clip(input.sourceRef, 120),
        subjectCanonical: normalizeEntityName(input.sourceRef).normalized || input.sourceRef.toLowerCase(),
        predicateKey: 'HAS_CATEGORY',
        literalValueText: clip(cat, 80),
        statement: `Source categorized under ${cat}`,
        provenance: makeProvenance(input, 'feed:rss_atom', m[0], extractedAt),
      },
    });
  }
  return out;
}

function extractHeuristicRelationships(
  plainText: string,
  input: SignalExtractionInput,
  extractedAt: string
): RawExtractedSignal[] {
  const out: RawExtractedSignal[] = [];
  const patterns: Array<{
    regex: RegExp;
    predicateKey: string;
    subjType: string;
    objType: string;
    confidence: number;
  }> = [
    {
      regex: /\b([A-Z][A-Za-z0-9&.\- ]{1,48}?)\s+acquired\s+([A-Z][A-Za-z0-9&.\- ]{1,48}?)(?=[.,;:\n]|$)/g,
      predicateKey: 'ACQUIRED',
      subjType: 'Organization',
      objType: 'Organization',
      confidence: 0.72,
    },
    {
      regex: /\b([A-Z][A-Za-z0-9&.\- ]{1,48}?)\s+(?:is\s+located\s+in|is\s+headquartered\s+in)\s+([A-Z][A-Za-z0-9.,\- ]{1,48}?)(?=[.;:\n]|$)/g,
      predicateKey: 'LOCATED_IN',
      subjType: 'Organization',
      objType: 'Place',
      confidence: 0.7,
    },
    {
      regex: /\b([A-Z][A-Za-z0-9&.\- ]{1,48}?)\s+founded\s+([A-Z][A-Za-z0-9&.\- ]{1,48}?)(?=[.,;:\n]|$)/g,
      predicateKey: 'FOUNDED',
      subjType: 'Person',
      objType: 'Organization',
      confidence: 0.7,
    },
  ];

  for (const pat of patterns) {
    let match: RegExpExecArray | null;
    let count = 0;
    while ((match = pat.regex.exec(plainText)) !== null && count < 12) {
      const subj = (match[1] ?? '').trim();
      const obj = (match[2] ?? '').trim();
      if (!subj || !obj || subj.length < 2 || obj.length < 2 || subj.toLowerCase() === obj.toLowerCase()) {
        continue;
      }
      count++;
      const start = match.index;
      const end = start + match[0].length;
      const ctxStart = Math.max(0, start - 60);
      const ctxEnd = Math.min(plainText.length, end + 60);
      const context = plainText.slice(ctxStart, ctxEnd);
      const subjMeta = resolveTypeUri(pat.subjType, input.ontologyChain);
      const objMeta = resolveTypeUri(pat.objType, input.ontologyChain);
      const subjCanon = normalizeEntityName(subj).normalized || subj.toLowerCase();
      const objCanon = normalizeEntityName(obj).normalized || obj.toLowerCase();

      out.push({
        signalType: 'entity',
        confidence: pat.confidence - 0.04,
        payload: {
          kind: 'entity',
          name: clip(subj, 120),
          canonicalName: subjCanon,
          entityTypeUri: subjMeta.uri,
          entityTypeLabel: subjMeta.label,
          context: clip(context, 260),
          provenance: makeProvenance(input, 'pattern:heuristic', match[0], extractedAt, {
            charStart: start,
            charEnd: start + subj.length,
          }),
        },
      });
      out.push({
        signalType: 'entity',
        confidence: pat.confidence - 0.04,
        payload: {
          kind: 'entity',
          name: clip(obj, 120),
          canonicalName: objCanon,
          entityTypeUri: objMeta.uri,
          entityTypeLabel: objMeta.label,
          context: clip(context, 260),
          provenance: makeProvenance(input, 'pattern:heuristic', match[0], extractedAt, {
            charStart: end - obj.length,
            charEnd: end,
          }),
        },
      });
      out.push({
        signalType: 'relationship',
        confidence: pat.confidence,
        payload: {
          kind: 'relationship',
          subjectName: clip(subj, 120),
          subjectCanonical: subjCanon,
          subjectTypeUri: subjMeta.uri,
          predicateKey: pat.predicateKey,
          objectName: clip(obj, 120),
          objectCanonical: objCanon,
          objectTypeUri: objMeta.uri,
          provenance: makeProvenance(input, 'pattern:heuristic', match[0], extractedAt, {
            charStart: start,
            charEnd: end,
          }),
        },
      });
    }
  }
  return out;
}

export async function extractSignalsFromSource(
  input: SignalExtractionInput,
  env: NodeJS.ProcessEnv = process.env
): Promise<RawExtractedSignal[]> {
  const extractedAt = input.extractedAt ?? new Date().toISOString();
  const signals: RawExtractedSignal[] = [];

  const html = (input.html ?? '').slice(0, MAX_SCAN_BYTES);
  const feedXml = (input.feedXml ?? '').slice(0, MAX_SCAN_BYTES);
  const plainText = (
    input.text && input.text.trim()
      ? input.text
      : html
        ? stripTags(html)
        : ''
  ).slice(0, MAX_SCAN_BYTES);

  // 1. Structured data first (highest precision)
  if (html) {
    signals.push(...extractFromJsonLd(html, input, extractedAt));
    signals.push(...extractFromOpenGraph(html, input, extractedAt));
    signals.push(...extractFromMicrodata(html, input, extractedAt));
  }

  // 2. Feed/metadata fields
  if (feedXml) {
    signals.push(...extractFromFeedXml(feedXml, input, extractedAt));
  } else if (html && /<(rss|feed)[\s>]/i.test(html)) {
    signals.push(...extractFromFeedXml(html, input, extractedAt));
  }

  // 3. Heuristic relation patterns on clean text
  if (plainText) {
    signals.push(...extractHeuristicRelationships(plainText, input, extractedAt));
  }

  // 4. Optional LLM-assisted extraction — strictly opt-in via feature flag
  if (isLlmExtractionEnabled(env) && input.llmExtractor && plainText) {
    const ontologySummary = input.ontologyChain
      ? Array.from(input.ontologyChain.typesByUri.values())
          .slice(0, 30)
          .map((t) => `${t.typeKey} (${t.uri})`)
      : [];
    const llmSignals = await input.llmExtractor({
      text: plainText.slice(0, 12_000),
      sourceRef: input.sourceRef,
      ontologySummary,
    });
    for (const s of llmSignals) {
      signals.push({
        ...s,
        payload: {
          ...s.payload,
          provenance: {
            ...s.payload.provenance,
            extractionMethod: 'llm:assisted',
            sourceType: input.sourceType,
            sourceRef: input.sourceRef,
            extractedAt,
          },
        },
      });
    }
  }

  return signals;
}
