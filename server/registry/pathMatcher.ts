const UUID_SEGMENT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NUMERIC_SEGMENT_RE = /^\d+$/;
const HEX_HASH_RE = /^[0-9a-f]{16,}$/i;
const DATE_SEGMENT_RE = /^\d{4}-\d{2}(?:-\d{2})?$/;

function normalizeSegment(segment: string, index: number, total: number): string {
  if (!segment) return '';
  if (UUID_SEGMENT_RE.test(segment)) return ':uuid';
  if (NUMERIC_SEGMENT_RE.test(segment)) return ':id';
  if (DATE_SEGMENT_RE.test(segment)) return ':date';
  if (HEX_HASH_RE.test(segment)) return ':hash';

  const isLeaf = index === total - 1;
  // Generalize article/product slugs on deeper paths (e.g. /blog/my-post-title -> /blog/:slug)
  if (isLeaf && total >= 2 && (segment.includes('-') || segment.length > 28)) {
    // Keep well-known machine-readable filenames literal
    if (
      /^(robots\.txt|llms\.txt|llms-full\.txt|sitemap\.xml|sitemap_index\.xml|openapi\.json|swagger\.json|feed\.xml|rss\.xml|atom\.xml|feed\.json)$/i.test(
        segment
      )
    ) {
      return segment.toLowerCase();
    }
    return ':slug';
  }

  return segment;
}

/**
 * Normalizes a URL path into a deterministic, query-free path pattern.
 * Strips query parameters, hash fragments, and trailing slashes (except root '/').
 */
export function normalizePathPattern(rawUrlOrPath: string): string {
  let pathname = '/';
  try {
    const parsed = rawUrlOrPath.startsWith('http://') || rawUrlOrPath.startsWith('https://')
      ? new URL(rawUrlOrPath)
      : new URL(rawUrlOrPath, 'https://placeholder.originzero');
    pathname = parsed.pathname || '/';
  } catch {
    pathname = rawUrlOrPath.split(/[?#]/)[0] || '/';
  }

  const trimmed = pathname.replace(/\/+$/, '') || '/';
  if (trimmed === '/') return '/';

  const rawSegments = trimmed.split('/').filter(Boolean).slice(0, 8);
  const normalizedSegments = rawSegments.map((seg, idx) =>
    normalizeSegment(seg, idx, rawSegments.length)
  );

  return `/${normalizedSegments.join('/')}`;
}

/**
 * Strips query parameters, credentials, and fragments for safe persistence of source URLs.
 */
export function sanitizeUrlForRegistry(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  parsed.username = '';
  parsed.password = '';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function scorePatternMatch(candidatePattern: string, targetPattern: string): number {
  if (candidatePattern === targetPattern) return 1000 + candidatePattern.length;
  if (candidatePattern === '*') return 1;

  const candSegs = candidatePattern.split('/').filter(Boolean);
  const targSegs = targetPattern.split('/').filter(Boolean);

  if (candSegs.length === 0 && targSegs.length === 0) return 1000;

  // Wildcard prefix match e.g. /docs/*
  if (candSegs[candSegs.length - 1] === '*') {
    const prefixSegs = candSegs.slice(0, -1);
    if (targSegs.length < prefixSegs.length) return -1;
    let score = 100;
    for (let i = 0; i < prefixSegs.length; i++) {
      if (prefixSegs[i] === targSegs[i]) {
        score += 20;
      } else if (prefixSegs[i].startsWith(':')) {
        score += 5;
      } else {
        return -1;
      }
    }
    return score;
  }

  if (candSegs.length !== targSegs.length) return -1;

  let score = 200;
  for (let i = 0; i < candSegs.length; i++) {
    if (candSegs[i] === targSegs[i]) {
      score += 30;
    } else if (candSegs[i].startsWith(':')) {
      score += 10;
    } else {
      return -1;
    }
  }
  return score;
}

/**
 * Finds the most specific matching pattern from a set of stored path patterns.
 */
export function findBestMatchingPattern<T extends {pathPattern: string}>(
  records: T[],
  targetUrlOrPath: string
): {record: T | null; targetPattern: string} {
  const targetPattern = normalizePathPattern(targetUrlOrPath);
  let best: T | null = null;
  let bestScore = -1;

  for (const rec of records) {
    const score = scorePatternMatch(rec.pathPattern, targetPattern);
    if (score > bestScore) {
      bestScore = score;
      best = rec;
    }
  }

  return {record: best, targetPattern};
}

/**
 * Strips URLs (reducing to origin/*), query strings, credentials, and private IPs from error messages
 * so that shared domain scheduler errors never leak private paths, secrets, or internal IPs.
 */
export function sanitizeRegistryErrorMessage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let sanitized = raw;

  // 1. Redact credentials / bearer tokens
  sanitized = sanitized.replace(/(bearer\s+)[a-zA-Z0-9_\-\.]+/gi, '$1[redacted]');
  sanitized = sanitized.replace(/([?&;](?:token|key|secret|password|auth|sig|signature)=)[^&\s"'<>]+/gi, '$1[redacted]');

  // 2. Redact full URLs to protocol://hostname/* (no private paths or queries)
  sanitized = sanitized.replace(/https?:\/\/[^\s"'<>]+/gi, (matched) => {
    try {
      const u = new URL(matched);
      return `${u.protocol}//${u.host}/*`;
    } catch {
      return '[url-redacted]';
    }
  });

  // 3. Redact private IP addresses (IPv4 loopback, private ranges, IPv6 loopback)
  sanitized = sanitized.replace(/\b127\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '[redacted-ip]');
  sanitized = sanitized.replace(/\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '[redacted-ip]');
  sanitized = sanitized.replace(/\b172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/g, '[redacted-ip]');
  sanitized = sanitized.replace(/\b192\.168\.\d{1,3}\.\d{1,3}\b/g, '[redacted-ip]');
  sanitized = sanitized.replace(/\b169\.254\.\d{1,3}\.\d{1,3}\b/g, '[redacted-ip]');
  sanitized = sanitized.replace(/::1|fe80::[0-9a-f:]+/gi, '[redacted-ip]');

  sanitized = sanitized.trim();
  return sanitized.slice(0, 240) || null;
}
