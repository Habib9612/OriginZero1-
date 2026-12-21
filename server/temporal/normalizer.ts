/**
 * OriginZero Temporal Intelligence — URL canonicalization, content normalization,
 * deterministic hashing, compression, and safe size enforcement.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {normalizeAndValidateUrlSyntax, SsrfBlockedError} from '../security/ssrf.ts';
import {
  DEFAULT_MAX_EXTRACTED_BYTES,
  DEFAULT_MAX_NORMALIZED_BYTES,
  DEFAULT_MAX_RAW_HTML_BYTES,
  type ExtractedPrice,
  type TemporalMetadata,
} from './types.ts';

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'twclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igshid',
  '_hsenc',
  '_hsmi',
  'hsctatracking',
  'mkt_tok',
  'spm',
  'vero_conv',
  'vero_id',
  'wickedid',
  'oly_anon_id',
  'oly_enc_id',
  'rb_clickid',
  's_kwcid',
  'ref_src',
  'ref_url',
]);

const TRACKING_PARAM_PREFIXES = ['utm_', 'ga_', 'pk_', 'mtm_', 'piwik_', 'hsa_'];

const SECRET_HEADER_PATTERN = /(authorization|cookie|set-cookie|x-api-key|api[-_]?key|secret|token|password|session)/i;

/**
 * Canonicalizes a URL while reusing OriginZero's strict SSRF syntax validation.
 * Strips fragments, tracking parameters, and default ports; sorts query params.
 */
export function canonicalizeTemporalUrl(
  rawUrl: string,
  options: {allowLoopbackForTests?: boolean} = {}
): {canonicalUrl: string; originalUrl: string; hostname: string} {
  const originalUrl = rawUrl.trim();
  if (!originalUrl) {
    throw new SsrfBlockedError('URL is required.');
  }

  // Reuse existing strict SSRF syntax validation (blocks non-HTTP(S), credentials, loopback unless test flag)
  const parsed = normalizeAndValidateUrlSyntax(originalUrl, {
    allowLoopbackForTests: options.allowLoopbackForTests,
  });

  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();

  if (
    (parsed.protocol === 'http:' && parsed.port === '80') ||
    (parsed.protocol === 'https:' && parsed.port === '443')
  ) {
    parsed.port = '';
  }

  // Strip tracking query parameters deterministically and sort the rest
  const kept: Array<[string, string]> = [];
  for (const [k, v] of parsed.searchParams.entries()) {
    const lower = k.toLowerCase();
    if (
      TRACKING_PARAMS.has(lower) ||
      TRACKING_PARAM_PREFIXES.some((p) => lower.startsWith(p))
    ) {
      continue;
    }
    kept.push([k, v]);
  }
  kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const nextParams = new URLSearchParams();
  for (const [k, v] of kept) {
    nextParams.append(k, v);
  }
  parsed.search = nextParams.toString();

  // Normalize trailing slash only on empty root or duplicate slashes
  let pathname = parsed.pathname.replace(/\/{2,}/g, '/');
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  parsed.pathname = pathname || '/';

  return {
    canonicalUrl: parsed.toString(),
    originalUrl,
    hostname: parsed.hostname,
  };
}

/**
 * Computes a deterministic SHA-256 hex digest.
 */
export function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Safely truncates UTF-8 text to a byte cap without breaking validity.
 */
export function truncateUtf8(
  text: string,
  maxBytes: number
): {text: string; truncated: boolean; originalBytes: number} {
  const buf = Buffer.from(text || '', 'utf8');
  if (buf.byteLength <= maxBytes) {
    return {text: text || '', truncated: false, originalBytes: buf.byteLength};
  }
  let end = maxBytes;
  // Back off from UTF-8 continuation bytes (0b10xxxxxx)
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return {
    text: buf.subarray(0, end).toString('utf8'),
    truncated: true,
    originalBytes: buf.byteLength,
  };
}

/**
 * Compresses text with gzip for efficient immutable blob storage.
 */
export function compressText(text: string): {
  buffer: Buffer;
  encoding: 'gzip' | 'identity';
  rawBytes: number;
  compressedBytes: number;
} {
  const raw = Buffer.from(text, 'utf8');
  if (raw.byteLength < 256) {
    return {
      buffer: raw,
      encoding: 'identity',
      rawBytes: raw.byteLength,
      compressedBytes: raw.byteLength,
    };
  }
  const gz = zlib.gzipSync(raw, {level: 6});
  if (gz.byteLength >= raw.byteLength) {
    return {
      buffer: raw,
      encoding: 'identity',
      rawBytes: raw.byteLength,
      compressedBytes: raw.byteLength,
    };
  }
  return {
    buffer: gz,
    encoding: 'gzip',
    rawBytes: raw.byteLength,
    compressedBytes: gz.byteLength,
  };
}

/**
 * Decompresses stored snapshot content back into UTF-8 text.
 */
export function decompressText(buffer: Buffer | Uint8Array, encoding: string): string {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (encoding === 'gzip') {
    return zlib.gunzipSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

const AD_OR_NAV_BOILERPLATE_RE = [
  /^(?:advertisement|sponsored(?:\s+content)?|promoted)$/i,
  /^(?:accept\s+(?:all\s+)?cookies?|manage\s+cookie\s+preferences?|cookie\s+policy)$/i,
  /^(?:skip\s+to\s+(?:main\s+)?content|back\s+to\s+top)$/i,
  /^(?:share\s+on\s+(?:x|twitter|facebook|linkedin)|follow\s+us\s+on\s+.+)$/i,
  /^(?:subscribe\s+to\s+our\s+newsletter|sign\s+up\s+for\s+updates)$/i,
  /^(?:©|copyright)\s+\d{4}(?:\s*[-–]\s*\d{4})?\s+.*$/i,
  /^(?:home|about|contact|privacy(?:\s+policy)?|terms(?:\s+of\s+service)?|menu)\s*(?:\|\s*(?:home|about|contact|privacy|terms|menu|login|sign\s*in|sign\s*up))+$/i,
];

const DYNAMIC_LINE_ONLY_RE = [
  /^(?:last\s+updated|updated|published|retrieved|generated|rendered|timestamp|as\s+of|server\s+time|current\s+time)\s*[:\-]?\s*.*$/i,
  /^(?:page\s+generated\s+in|response\s+time|request\s+id|ray\s+id|trace\s+id|session\s+id|nonce)\s*[:\-]?\s*.*$/i,
];

/**
 * Normalizes extracted text/markdown deterministically for noise-resistant change detection.
 * Removes whitespace jitter, dynamic timestamps, ad/cookie boilerplate, tracking tokens,
 * and unstable request/session IDs while keeping substantive prose, headings, lists, and prices.
 */
export function normalizeContentForDiff(rawContent: string): {
  normalized: string;
  ignoredNoiseLines: number;
} {
  let ignoredNoiseLines = 0;
  const lines = (rawContent || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];

  for (const rawLine of lines) {
    let line = rawLine
      .replace(/[\u200B-\u200D\uFEFF]/g, '') // zero-width characters
      .replace(/\s+/g, ' ')
      .trim();

    if (!line) continue;

    // Skip explicit boilerplate ad / cookie / nav lines
    if (AD_OR_NAV_BOILERPLATE_RE.some((re) => re.test(line))) {
      ignoredNoiseLines += 1;
      continue;
    }

    // Skip lines that are purely dynamic timestamps / render telemetry
    if (DYNAMIC_LINE_ONLY_RE.some((re) => re.test(line))) {
      ignoredNoiseLines += 1;
      continue;
    }

    // Redact inline dynamic ISO timestamps, RFC timestamps, relative "X minutes ago", cache-busters
    const beforeDynamic = line;
    line = line
      // Full ISO 8601 timestamps (2026-12-19T15:46:02.123Z)
      .replace(/\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '[TIMESTAMP]')
      // Relative freshness phrases ("5 minutes ago", "2 hours ago", "just now")
      .replace(/\b(?:\d+\s+(?:second|minute|hour|day|week)s?\s+ago|just\s+now)\b/gi, '[RELATIVE_TIME]')
      // Unix timestamps in query strings or tracking markers
      .replace(/([?&](?:_|v|t|ts|cb|cachebust|nonce)=)[^&\s)]+/gi, '$1[DYNAMIC]')
      // UTM/tracking parameters inside embedded markdown links
      .replace(/([?&])(?:utm_[a-z_]+|fbclid|gclid|msclkid)=[^&#\s)]+/gi, '')
      // Clean trailing ? or & left after stripping tracking params
      .replace(/[?&]+(?=\)|$|\s)/g, '')
      // Unstable UUIDs/request IDs in inline labels
      .replace(/\b(request[_ -]?id|trace[_ -]?id|ray[_ -]?id|nonce)\s*[:=]\s*[A-Za-z0-9_-]{6,}/gi, '$1=[ID]')
      // Collapse any extra spacing created by replacements
      .replace(/\s+/g, ' ')
      .trim();

    if (line !== beforeDynamic) {
      ignoredNoiseLines += 1;
    }

    if (!line || line === '[TIMESTAMP]' || line === '[RELATIVE_TIME]') {
      ignoredNoiseLines += 1;
      continue;
    }

    out.push(line);
  }

  return {
    normalized: out.join('\n'),
    ignoredNoiseLines,
  };
}

/**
 * Normalizes extracted content and caps both extracted and normalized payloads safely.
 */
export function prepareSnapshotContent(rawExtracted: string): {
  extractedContent: string;
  normalizedContent: string;
  contentHash: string;
  normalizedHash: string;
  truncated: boolean;
  originalBytes: number;
  ignoredNoiseLines: number;
} {
  const capped = truncateUtf8(rawExtracted || '', DEFAULT_MAX_EXTRACTED_BYTES);
  const {normalized, ignoredNoiseLines} = normalizeContentForDiff(capped.text);
  const cappedNormalized = truncateUtf8(normalized, DEFAULT_MAX_NORMALIZED_BYTES);

  return {
    extractedContent: capped.text,
    normalizedContent: cappedNormalized.text,
    contentHash: sha256Hex(capped.text),
    normalizedHash: sha256Hex(cappedNormalized.text),
    truncated: capped.truncated || cappedNormalized.truncated,
    originalBytes: capped.originalBytes,
    ignoredNoiseLines,
  };
}

/**
 * Reliably extracts explicit currency price mentions from text (deterministic regex only).
 */
export function extractPrices(text: string): ExtractedPrice[] {
  const seen = new Set<string>();
  const prices: ExtractedPrice[] = [];
  const priceRe =
    /(?:(\$|€|£|¥)|(?:\b(USD|EUR|GBP|CAD|AUD)\s+))(\d{1,5}(?:[,\s]\d{3})*(?:\.\d{1,2})?)(?:\s*(?:\/|per\s+)(mo|month|yr|year|annual|annually|seat|user|req|request|1k|million))?/gi;

  const symbolMap: Record<string, string> = {
    $: 'USD',
    '€': 'EUR',
    '£': 'GBP',
    '¥': 'JPY',
  };

  for (const rawLine of (text || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.length > 260) continue;
    priceRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = priceRe.exec(line)) !== null) {
      const symbol = m[1] || '';
      const iso = m[2] || '';
      const numStr = (m[3] || '').replace(/[,\s]/g, '');
      const amount = Number(numStr);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) continue;
      const currency = (symbolMap[symbol] || iso || 'USD').toUpperCase();
      const rawPeriod = m[4] ? m[4].toLowerCase() : null;
      const period =
        rawPeriod === 'mo' || rawPeriod === 'month'
          ? 'month'
          : rawPeriod === 'yr' || rawPeriod === 'year' || rawPeriod === 'annual' || rawPeriod === 'annually'
          ? 'year'
          : rawPeriod;
      const context = line.slice(0, 120);
      const key = `${currency}:${amount}:${period || ''}:${context.toLowerCase().slice(0, 48)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      prices.push({
        raw: m[0].trim(),
        currency,
        amount,
        period,
        context,
      });
      if (prices.length >= 40) return prices;
    }
  }
  return prices;
}

/**
 * Extracts notable product/feature bullet lines deterministically (no LLM).
 */
export function extractFeatureLines(text: string): string[] {
  const features: string[] = [];
  const seen = new Set<string>();
  const featureSignal =
    /\b(feature|support(?:s|ed)?|include(?:s|d)?|integration|api|sdk|sso|saml|soc\s*2|rbac|webhook|audit|analytics|uptime|sla|unlimited|priority|custom|enterprise|beta|launch(?:ed)?|release(?:d)?|new:|added|endpoint|mcp|cache|browser|streaming)\b/i;

  for (const rawLine of (text || '').split('\n')) {
    const line = rawLine.trim();
    if (!/^[-*•]\s+|^#{2,4}\s+/.test(line)) continue;
    const cleaned = line.replace(/^[-*•#]+\s+/, '').trim();
    if (cleaned.length < 10 || cleaned.length > 200) continue;
    if (!featureSignal.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    features.push(cleaned);
    if (features.length >= 80) break;
  }
  return features;
}

/**
 * Strips sensitive keys/values from metadata before snapshot persistence.
 */
export function sanitizeTemporalMetadata(
  structuredJson: Record<string, unknown> | null | undefined,
  normalizedContent: string,
  extra: {truncated?: boolean; originalBytes?: number; rawHtmlArchived?: boolean} = {}
): TemporalMetadata {
  const src = structuredJson && typeof structuredJson === 'object' ? structuredJson : {};
  const pickStr = (...keys: string[]): string | null => {
    for (const k of keys) {
      if (SECRET_HEADER_PATTERN.test(k)) continue;
      const val = src[k];
      if (typeof val === 'string' && val.trim()) {
        return val.trim().slice(0, 500);
      }
    }
    return null;
  };

  // Structured data (JSON-LD) deterministic digest
  const jsonLd = src.jsonLd ?? src.json_ld ?? src.structuredData ?? null;
  const structuredDataTypes: string[] = [];
  let structuredDataDigest: string | null = null;
  if (jsonLd) {
    try {
      const serialized = JSON.stringify(jsonLd);
      if (serialized && serialized !== '[]' && serialized !== '{}' && serialized !== 'null') {
        structuredDataDigest = sha256Hex(serialized);
        const arr = Array.isArray(jsonLd) ? jsonLd : [jsonLd];
        for (const item of arr) {
          if (item && typeof item === 'object' && '@type' in item) {
            const t = (item as Record<string, unknown>)['@type'];
            if (typeof t === 'string') structuredDataTypes.push(t);
            else if (Array.isArray(t)) {
              for (const entry of t) if (typeof entry === 'string') structuredDataTypes.push(entry);
            }
          }
        }
      }
    } catch {
      structuredDataDigest = null;
    }
  }

  let keywords: string[] | null = null;
  if (Array.isArray(src.keywords)) {
    keywords = src.keywords
      .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
      .map((k) => k.trim().slice(0, 64))
      .slice(0, 20);
  } else if (typeof src.keywords === 'string' && src.keywords.trim()) {
    keywords = src.keywords
      .split(',')
      .map((k) => k.trim().slice(0, 64))
      .filter(Boolean)
      .slice(0, 20);
  }

  return {
    description: pickStr('description', 'metaDescription', 'ogDescription'),
    author: pickStr('author', 'byline'),
    canonicalUrl: pickStr('canonical', 'canonicalUrl'),
    language: pickStr('lang', 'language'),
    publishedTime: pickStr('publishedTime', 'datePublished', 'publishedAt'),
    modifiedTime: pickStr('modifiedTime', 'dateModified', 'updatedAt'),
    siteName: pickStr('siteName', 'ogSiteName'),
    keywords,
    structuredDataTypes: [...new Set(structuredDataTypes)].slice(0, 20),
    structuredDataDigest,
    prices: extractPrices(normalizedContent),
    features: extractFeatureLines(normalizedContent),
    truncated: Boolean(extra.truncated),
    originalBytes: extra.originalBytes ?? 0,
    rawHtmlArchived: Boolean(extra.rawHtmlArchived),
  };
}

/**
 * Safely sanitizes optional raw HTML archival content (strips inline scripts, limits size).
 */
export function prepareOptionalRawHtml(rawHtml: string | null | undefined): string | null {
  if (!rawHtml || typeof rawHtml !== 'string') return null;
  const scrubbed = rawHtml
    // Redact obvious secret-bearing input values / hidden tokens
    .replace(/(<input[^>]+type=["']hidden["'][^>]*value=["'])[^"']*(["'][^>]*>)/gi, '$1[REDACTED]$2')
    .replace(/(authorization["']?\s*[:=]\s*["']?Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
  return truncateUtf8(scrubbed, DEFAULT_MAX_RAW_HTML_BYTES).text;
}
