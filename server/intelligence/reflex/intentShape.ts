/**
 * OriginZero Phase 6 — Intent-Shape Extraction (`server/intelligence/reflex/intentShape.ts`).
 *
 * Normalizes requests into a generalized intent shape for reflex cache lookup and storage.
 * Pure function, deterministic, zero LLM calls.
 */
import crypto from 'node:crypto';
import {normalizeAndValidateUrlSyntax} from '../../security/ssrf.ts';
import type {PolicyMode} from '../../types.ts';

export type ContentCategory = 'docs' | 'news' | 'pricing' | 'product' | 'article' | 'other';

export interface IntentShape {
  domain: string;
  pathPattern: string;
  contentType: ContentCategory;
  requestedMode: PolicyMode | 'auto';
  freshnessClass: 'realtime' | 'standard' | 'stale_tolerant';
  intentHash: string;
}

const ID_NUMBER_REGEX = /\/\b\d+\b/g;
const UUID_REGEX = /\/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const SLUG_HEX_REGEX = /\/\b[0-9a-f]{10,40}\b/gi;
const DATE_REGEX = /\/\b\d{4}[-/]\d{2}[-/]\d{2}\b/g;

export function generalizePathPattern(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  let generalized = pathname
    .replace(UUID_REGEX, '/{id}')
    .replace(DATE_REGEX, '/{date}')
    .replace(SLUG_HEX_REGEX, '/{id}')
    .replace(ID_NUMBER_REGEX, '/{id}');

  // Generalize long trailing slugs or hex identifiers
  const segments = generalized.split('/').map((seg) => {
    if (!seg) return seg;
    if (seg.length >= 24 && /^[0-9a-z-_]+$/i.test(seg) && !/[a-z]{4,}/.test(seg)) {
      return '{slug}';
    }
    return seg;
  });

  return segments.join('/') || '/';
}

export function classifyContentType(urlStr: string, jsonLdType?: string | null): ContentCategory {
  const lower = urlStr.toLowerCase();
  const ld = (jsonLdType || '').toLowerCase();

  if (ld.includes('product') || lower.includes('/product') || lower.includes('/item')) {
    return 'product';
  }
  if (lower.includes('/pricing') || lower.includes('/plans') || lower.includes('/cost') || lower.includes('/checkout')) {
    return 'pricing';
  }
  if (lower.includes('/docs') || lower.includes('/documentation') || lower.includes('/api') || lower.includes('/guide')) {
    return 'docs';
  }
  if (lower.includes('/news') || lower.includes('/blog') || lower.includes('/press') || lower.includes('/announcement')) {
    return 'news';
  }
  if (lower.includes('/article') || lower.includes('/post') || lower.includes('/story')) {
    return 'article';
  }
  return 'other';
}

export function extractIntentShape(
  rawUrl: string,
  options: {
    policy?: PolicyMode;
    maxAgeSeconds?: number;
    jsonLdType?: string | null;
  } = {}
): IntentShape {
  const validated = normalizeAndValidateUrlSyntax(rawUrl);
  const domain = validated.hostname.toLowerCase();
  const pathPattern = generalizePathPattern(validated.pathname);
  const contentType = classifyContentType(validated.toString(), options.jsonLdType);
  const requestedMode = options.policy ?? 'balanced';

  let freshnessClass: IntentShape['freshnessClass'] = 'standard';
  if (options.policy === 'max_freshness') {
    freshnessClass = 'realtime';
  } else if (typeof options.maxAgeSeconds === 'number' && options.maxAgeSeconds >= 86400) {
    freshnessClass = 'stale_tolerant';
  }

  const rawKey = JSON.stringify({
    domain,
    pathPattern,
    contentType,
    requestedMode,
    freshnessClass,
  });

  const intentHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');

  return {
    domain,
    pathPattern,
    contentType,
    requestedMode,
    freshnessClass,
    intentHash,
  };
}
