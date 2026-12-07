import crypto from 'node:crypto';
import {XMLParser} from 'fast-xml-parser';
import {parseHTML} from 'linkedom';
import {request} from 'undici';
import {PayloadTooLargeError, RequestCancelledError} from '../reliability/resilience.ts';
import {
  assertSafeRedirectTarget,
  createPinnedDispatcher,
  getEffectivePort,
  isSameOrigin,
  normalizeAndValidateUrlSyntax,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
  type SsrfValidationOptions,
} from '../security/ssrf.ts';
import {normalizePathPattern, sanitizeUrlForRegistry} from './pathMatcher.ts';
import {
  GLOBAL_TENANT_SCOPE,
  type CapabilityRecord,
  type CapabilityStatus,
  type CapabilityType,
  type DiscoveryEvidenceRecord,
  type DiscoveryMethod,
} from './types.ts';

const PROBE_MAX_BYTES = 256 * 1024;
const PROBE_TIMEOUT_MS = 3500;
const PROBE_MAX_REDIRECTS = 3;
const PROBE_USER_AGENT = 'OriginZero-RegistryDiscovery/2.0 (+https://originzero.dev)';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: false,
  trimValues: true,
});

export interface ProbeResponse {
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  etag?: string;
  lastModified?: string;
  cacheControl?: string;
  body: string;
}

export interface DiscoveryOutput {
  hostname: string;
  crawlDelaySec: number | null;
  capabilities: CapabilityRecord[];
  evidence: DiscoveryEvidenceRecord[];
  capabilityScopes: Map<string, string>;
  evidenceScopes: Map<string, string>;
}

export function buildCapabilityId(
  hostname: string,
  pathPattern: string,
  capabilityType: CapabilityType,
  targetUrl: string,
  tenantScope = GLOBAL_TENANT_SCOPE
): string {
  const key =
    tenantScope === GLOBAL_TENANT_SCOPE
      ? `${hostname}|${pathPattern}|${capabilityType}|${targetUrl}`
      : `${tenantScope}|${hostname}|${pathPattern}|${capabilityType}|${targetUrl}`;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 20);
  return `cap_${hash}`;
}

export function buildEvidenceId(
  capabilityId: string,
  discoveryMethod: DiscoveryMethod,
  sourceUrl: string,
  observedAt: string,
  tenantScope = GLOBAL_TENANT_SCOPE
): string {
  const key =
    tenantScope === GLOBAL_TENANT_SCOPE
      ? `${capabilityId}|${discoveryMethod}|${sourceUrl}|${observedAt}`
      : `${tenantScope}|${capabilityId}|${discoveryMethod}|${sourceUrl}|${observedAt}`;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 20);
  return `ev_${hash}`;
}

function normalizeHeader(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

async function readBoundedBody(
  body: AsyncIterable<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    if (signal?.aborted) {
      throw new RequestCancelledError();
    }
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

export async function fetchProbePinned(
  rawUrl: string,
  options: {
    timeoutMs?: number;
    maxBytes?: number;
    signal?: AbortSignal;
    ssrfOptions?: SsrfValidationOptions;
  } = {}
): Promise<ProbeResponse> {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? PROBE_MAX_BYTES;
  const initialValidated = normalizeAndValidateUrlSyntax(rawUrl, options.ssrfOptions);
  const initialEffectivePort = getEffectivePort(initialValidated);
  let currentUrl = initialValidated.toString();

  for (let hop = 0; hop <= PROBE_MAX_REDIRECTS; hop++) {
    if (options.signal?.aborted) {
      throw new RequestCancelledError();
    }

    const pinned = await resolveAndPinPublicUrl(currentUrl, options.ssrfOptions);
    const dispatcher = createPinnedDispatcher(pinned);

    try {
      const combinedSignal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);

      const res = await request(pinned.url.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': PROBE_USER_AGENT,
          Accept:
            'text/plain,text/markdown,text/html,application/xml,text/xml,application/rss+xml,application/atom+xml,application/json,*/*;q=0.5',
        },
        dispatcher,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        signal: combinedSignal,
      });

      const status = res.statusCode;
      const contentType = (normalizeHeader(res.headers['content-type']) || '').toLowerCase();
      const etag = normalizeHeader(res.headers.etag);
      const lastModified = normalizeHeader(res.headers['last-modified']);
      const cacheControl = normalizeHeader(res.headers['cache-control']);

      if (status >= 300 && status < 400) {
        const location = normalizeHeader(res.headers.location);
        await res.body.dump().catch(() => {});
        if (!location) {
          throw new Error(`HTTP ${status} redirect missing Location header.`);
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, pinned.url);
        } catch {
          throw new SsrfBlockedError('Redirect Location header is not a valid URL.');
        }
        // Validate syntax, DNS/private IP rules, AND origin/port/protocol transition safety
        normalizeAndValidateUrlSyntax(nextUrl.toString(), options.ssrfOptions);
        assertSafeRedirectTarget(pinned.url, nextUrl, initialEffectivePort);
        currentUrl = nextUrl.toString();
        continue;
      }

      const contentLength = Number(normalizeHeader(res.headers['content-length']) || '0');
      if (contentLength > maxBytes) {
        await res.body.dump().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }

      const body = await readBoundedBody(res.body, maxBytes, options.signal);
      return {
        finalUrl: pinned.url.toString(),
        httpStatus: status,
        contentType,
        etag,
        lastModified,
        cacheControl,
        body,
      };
    } finally {
      await dispatcher.close().catch(() => {});
    }
  }

  throw new Error(`Exceeded maximum probe redirect depth (${PROBE_MAX_REDIRECTS}).`);
}

function parseRobotsTxt(robotsText: string, origin: string): {
  sitemaps: string[];
  crawlDelaySec: number | null;
  disallowCount: number;
  allowCount: number;
} {
  const sitemaps: string[] = [];
  let crawlDelaySec: number | null = null;
  let disallowCount = 0;
  let allowCount = 0;

  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (key === 'sitemap') {
      try {
        const resolved = new URL(val, origin).toString();
        if (!sitemaps.includes(resolved)) sitemaps.push(resolved);
      } catch {}
    } else if (key === 'crawl-delay') {
      const num = Number(val);
      if (Number.isFinite(num) && num >= 0) {
        crawlDelaySec = Math.min(30, Math.max(1, Math.round(num)));
      }
    } else if (key === 'disallow') {
      disallowCount += 1;
    } else if (key === 'allow') {
      allowCount += 1;
    }
  }

  return {sitemaps, crawlDelaySec, disallowCount, allowCount};
}

function parseSitemapXml(
  xmlText: string,
  originUrl: URL,
  ssrfOptions?: SsrfValidationOptions
): {
  valid: boolean;
  kind: 'urlset' | 'sitemapindex' | 'unknown';
  entryCount: number;
  hasLastmod: boolean;
  changeFreqs: string[];
  topPrefixes: string[];
} {
  try {
    const sanitized = xmlText.replace(/<!DOCTYPE[\s\S]*?(?:\[[\s\S]*?\])?>/gi, '');
    const parsed = xmlParser.parse(sanitized) as Record<string, unknown>;
    const urlset = parsed.urlset as Record<string, unknown> | undefined;
    const sitemapindex = parsed.sitemapindex as Record<string, unknown> | undefined;

    if (urlset) {
      const rawUrls = urlset.url ?? [];
      const list = Array.isArray(rawUrls) ? rawUrls : rawUrls ? [rawUrls] : [];
      const changeFreqs = new Set<string>();
      const prefixCounts = new Map<string, number>();
      let hasLastmod = false;

      for (const item of list.slice(0, 100)) {
        const entry = item as Record<string, unknown>;
        if (entry.lastmod) hasLastmod = true;
        if (typeof entry.changefreq === 'string') {
          changeFreqs.add(entry.changefreq.trim().toLowerCase());
        }
        if (typeof entry.loc === 'string') {
          try {
            const locUrl = normalizeAndValidateUrlSyntax(entry.loc, ssrfOptions);
            if (!isSameOrigin(locUrl, originUrl)) continue;
            const seg = locUrl.pathname.split('/').filter(Boolean)[0];
            if (seg) {
              const prefix = `/${seg}`;
              prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
            }
          } catch {}
        }
      }

      const topPrefixes = Array.from(prefixCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([p]) => p);

      return {
        valid: list.length > 0 || Boolean(urlset),
        kind: 'urlset',
        entryCount: list.length,
        hasLastmod,
        changeFreqs: Array.from(changeFreqs),
        topPrefixes,
      };
    }

    if (sitemapindex) {
      const rawMaps = sitemapindex.sitemap ?? [];
      const list = Array.isArray(rawMaps) ? rawMaps : rawMaps ? [rawMaps] : [];
      return {
        valid: true,
        kind: 'sitemapindex',
        entryCount: list.length,
        hasLastmod: list.some((m) => Boolean((m as Record<string, unknown>).lastmod)),
        changeFreqs: [],
        topPrefixes: [],
      };
    }

    return {valid: false, kind: 'unknown', entryCount: 0, hasLastmod: false, changeFreqs: [], topPrefixes: []};
  } catch {
    return {valid: false, kind: 'unknown', entryCount: 0, hasLastmod: false, changeFreqs: [], topPrefixes: []};
  }
}

function validateFeedBody(body: string, contentType: string): {valid: boolean; format: 'rss' | 'atom' | 'feed_json' | null; itemCount: number} {
  const lowerCt = contentType.toLowerCase();
  const trimmed = body.trim();
  if (!trimmed) return {valid: false, format: null, itemCount: 0};

  if (lowerCt.includes('json') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (Array.isArray(parsed.items)) {
        return {valid: true, format: 'feed_json', itemCount: parsed.items.length};
      }
      return {valid: false, format: null, itemCount: 0};
    } catch {
      return {valid: false, format: null, itemCount: 0};
    }
  }

  try {
    const sanitized = trimmed.replace(/<!DOCTYPE[\s\S]*?(?:\[[\s\S]*?\])?>/gi, '');
    const parsed = xmlParser.parse(sanitized) as Record<string, unknown>;
    const rssChannel = (parsed.rss as Record<string, unknown> | undefined)?.channel as
      | Record<string, unknown>
      | undefined;
    const atomFeed = parsed.feed as Record<string, unknown> | undefined;

    if (rssChannel) {
      const items = rssChannel.item ?? [];
      const list = Array.isArray(items) ? items : items ? [items] : [];
      return {valid: true, format: 'rss', itemCount: list.length};
    }
    if (atomFeed) {
      const entries = atomFeed.entry ?? [];
      const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
      return {valid: true, format: 'atom', itemCount: list.length};
    }
    return {valid: false, format: null, itemCount: 0};
  } catch {
    return {valid: false, format: null, itemCount: 0};
  }
}

function sanitizeHttpUrlForRecord(
  rawUrl: string,
  baseUrl?: URL
): string | null {
  try {
    const parsed = baseUrl ? new URL(rawUrl.trim(), baseUrl) : new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return sanitizeUrlForRegistry(parsed.toString());
  } catch {
    return null;
  }
}

export async function runDomainCapabilityDiscovery(
  rawUrl: string,
  options: {
    tenantScope?: string;
    ssrfOptions?: SsrfValidationOptions;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<DiscoveryOutput> {
  // Validate initial entry URL syntax & SSRF constraints upfront
  const validated = normalizeAndValidateUrlSyntax(rawUrl, options.ssrfOptions);
  // Also validate DNS resolution before launching probes
  await resolveAndPinPublicUrl(validated.toString(), options.ssrfOptions);

  const callerScope = options.tenantScope?.trim() || GLOBAL_TENANT_SCOPE;
  const hostname = validated.hostname.toLowerCase();
  const origin = `${validated.protocol}//${validated.host}`;
  const originUrl = new URL(`${origin}/`);
  const nowIso = new Date().toISOString();

  const capabilitiesMap = new Map<string, CapabilityRecord>();
  const evidenceList: DiscoveryEvidenceRecord[] = [];
  const capabilityScopes = new Map<string, string>();
  const evidenceScopes = new Map<string, string>();
  let crawlDelaySec: number | null = null;

  const recordCapability = (params: {
    scope: string;
    pathPattern: string;
    capabilityType: CapabilityType;
    targetUrl: string;
    allowBlockedTargetUrl?: boolean;
    status: CapabilityStatus;
    httpStatus: number | null;
    contentType: string | null;
    metadata?: Record<string, unknown>;
    failureReason?: string | null;
    discoveryMethod: DiscoveryMethod;
    sourceUrl: string;
    matchedSignal: string;
  }) => {
    let safeTarget: string | null = null;
    try {
      const validatedTarget = normalizeAndValidateUrlSyntax(params.targetUrl, options.ssrfOptions);
      safeTarget = sanitizeUrlForRegistry(validatedTarget.toString());
    } catch {
      if (params.allowBlockedTargetUrl) {
        safeTarget = sanitizeHttpUrlForRecord(params.targetUrl, originUrl) ?? '[blocked-invalid-url]';
      } else {
        return;
      }
    }

    let safeSource: string | null = null;
    try {
      const validatedSource = normalizeAndValidateUrlSyntax(params.sourceUrl, options.ssrfOptions);
      safeSource = sanitizeUrlForRegistry(validatedSource.toString());
    } catch {
      safeSource = sanitizeHttpUrlForRecord(params.sourceUrl, originUrl) ?? '[blocked-invalid-url]';
    }

    const capabilityId = buildCapabilityId(
      hostname,
      params.pathPattern,
      params.capabilityType,
      safeTarget,
      params.scope
    );

    const existing = capabilitiesMap.get(capabilityId);
    const rec: CapabilityRecord = {
      capabilityId,
      hostname,
      pathPattern: params.pathPattern,
      capabilityType: params.capabilityType,
      targetUrl: safeTarget,
      status: params.status,
      httpStatus: params.httpStatus,
      contentType: params.contentType,
      metadata: params.metadata ?? existing?.metadata ?? {},
      failureReason: params.failureReason ?? null,
      firstDiscoveredAt: existing?.firstDiscoveredAt ?? nowIso,
      lastVerifiedAt:
        params.status === 'verified' ? nowIso : existing?.lastVerifiedAt ?? null,
      lastCheckedAt: nowIso,
    };
    capabilitiesMap.set(capabilityId, rec);
    capabilityScopes.set(capabilityId, params.scope);

    const evidenceId = buildEvidenceId(
      capabilityId,
      params.discoveryMethod,
      safeSource,
      nowIso,
      params.scope
    );
    evidenceList.push({
      evidenceId,
      capabilityId,
      hostname,
      discoveryMethod: params.discoveryMethod,
      sourceUrl: safeSource,
      matchedSignal: params.matchedSignal,
      httpStatus: params.httpStatus,
      observedAt: nowIso,
    });
    evidenceScopes.set(evidenceId, params.scope);
  };

  const discoveredSitemaps: string[] = [];

  // 1. Probe /robots.txt (global origin-root capability)
  const robotsUrl = `${origin}/robots.txt`;
  try {
    const robotsRes = await fetchProbePinned(robotsUrl, {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      ssrfOptions: options.ssrfOptions,
    });
    const looksText =
      robotsRes.httpStatus === 200 &&
      !robotsRes.contentType.includes('text/html') &&
      /user-agent|sitemap|disallow|allow/i.test(robotsRes.body);

    if (looksText) {
      const parsedRobots = parseRobotsTxt(robotsRes.body, origin);
      crawlDelaySec = parsedRobots.crawlDelaySec;
      for (const sm of parsedRobots.sitemaps) {
        if (!discoveredSitemaps.includes(sm)) discoveredSitemaps.push(sm);
      }

      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'robots',
        targetUrl: robotsRes.finalUrl,
        status: 'verified',
        httpStatus: robotsRes.httpStatus,
        contentType: robotsRes.contentType || 'text/plain',
        metadata: {
          crawlDelaySec: parsedRobots.crawlDelaySec,
          sitemapCount: parsedRobots.sitemaps.length,
          disallowCount: parsedRobots.disallowCount,
          allowCount: parsedRobots.allowCount,
        },
        discoveryMethod: 'well_known_probe',
        sourceUrl: robotsUrl,
        matchedSignal: 'HTTP 200 robots.txt directive file',
      });
    } else {
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'robots',
        targetUrl: robotsUrl,
        status: 'failed',
        httpStatus: robotsRes.httpStatus,
        contentType: robotsRes.contentType || null,
        failureReason: `HTTP ${robotsRes.httpStatus} or non-robots content`,
        discoveryMethod: 'well_known_probe',
        sourceUrl: robotsUrl,
        matchedSignal: `Probe returned HTTP ${robotsRes.httpStatus}`,
      });
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    recordCapability({
      scope: GLOBAL_TENANT_SCOPE,
      pathPattern: '*',
      capabilityType: 'robots',
      targetUrl: robotsUrl,
      status: 'failed',
      httpStatus: null,
      contentType: null,
      failureReason: err instanceof Error ? err.message : 'robots.txt probe failed',
      discoveryMethod: 'well_known_probe',
      sourceUrl: robotsUrl,
      matchedSignal: 'Probe failed',
    });
  }

  // 2. Probe /llms.txt (global origin-root capability)
  const llmsUrl = `${origin}/llms.txt`;
  try {
    const llmsRes = await fetchProbePinned(llmsUrl, {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      ssrfOptions: options.ssrfOptions,
    });
    const isLlmsValid =
      llmsRes.httpStatus === 200 &&
      !llmsRes.contentType.includes('text/html') &&
      llmsRes.body.trim().length >= 20;

    if (isLlmsValid) {
      const linkMatches = llmsRes.body.match(/https?:\/\/[^\s)]+/g) || [];
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'llms_txt',
        targetUrl: llmsRes.finalUrl,
        status: 'verified',
        httpStatus: llmsRes.httpStatus,
        contentType: llmsRes.contentType || 'text/markdown',
        metadata: {
          bytes: Buffer.byteLength(llmsRes.body, 'utf8'),
          referencedLinksCount: linkMatches.length,
        },
        discoveryMethod: 'well_known_probe',
        sourceUrl: llmsUrl,
        matchedSignal: 'HTTP 200 llms.txt specification file',
      });
    } else {
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'llms_txt',
        targetUrl: llmsUrl,
        status: 'failed',
        httpStatus: llmsRes.httpStatus,
        contentType: llmsRes.contentType || null,
        failureReason: `HTTP ${llmsRes.httpStatus} or HTML fallback`,
        discoveryMethod: 'well_known_probe',
        sourceUrl: llmsUrl,
        matchedSignal: `Probe returned HTTP ${llmsRes.httpStatus}`,
      });
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    recordCapability({
      scope: GLOBAL_TENANT_SCOPE,
      pathPattern: '*',
      capabilityType: 'llms_txt',
      targetUrl: llmsUrl,
      status: 'failed',
      httpStatus: null,
      contentType: null,
      failureReason: err instanceof Error ? err.message : 'llms.txt probe failed',
      discoveryMethod: 'well_known_probe',
      sourceUrl: llmsUrl,
      matchedSignal: 'Probe failed',
    });
  }

  // 3. Evaluate discovered sitemaps (from robots.txt or default /sitemap.xml)
  const sitemapTargets = discoveredSitemaps.length > 0 ? discoveredSitemaps.slice(0, 2) : [`${origin}/sitemap.xml`];
  for (const smUrl of sitemapTargets) {
    let smParsedUrl: URL;
    try {
      smParsedUrl = normalizeAndValidateUrlSyntax(smUrl, options.ssrfOptions);
    } catch (err) {
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'sitemap',
        targetUrl: smUrl,
        allowBlockedTargetUrl: true,
        status: 'failed',
        httpStatus: null,
        contentType: null,
        failureReason: err instanceof Error ? err.message : 'Blocked sitemap URL',
        discoveryMethod: discoveredSitemaps.includes(smUrl) ? 'robots_directive' : 'well_known_probe',
        sourceUrl: discoveredSitemaps.includes(smUrl) ? robotsUrl : smUrl,
        matchedSignal: 'SSRF policy rejected untrusted sitemap URL',
      });
      continue;
    }

    // Never auto-probe cross-origin (different protocol, hostname, or effective port) targets
    if (!isSameOrigin(smParsedUrl, originUrl)) {
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'sitemap',
        targetUrl: smParsedUrl.toString(),
        status: 'discovered',
        httpStatus: null,
        contentType: null,
        metadata: {
          crossOriginDeferred: true,
          crossHostDeferred: smParsedUrl.hostname.toLowerCase() !== hostname,
        },
        discoveryMethod: 'robots_directive',
        sourceUrl: robotsUrl,
        matchedSignal: `robots.txt Sitemap directive (${smParsedUrl.origin})`,
      });
      continue;
    }

    try {
      const smRes = await fetchProbePinned(smParsedUrl.toString(), {
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        ssrfOptions: options.ssrfOptions,
      });
      const parsedSm =
        smRes.httpStatus === 200
          ? parseSitemapXml(smRes.body, originUrl, options.ssrfOptions)
          : null;
      if (smRes.httpStatus === 200 && parsedSm?.valid) {
        recordCapability({
          scope: GLOBAL_TENANT_SCOPE,
          pathPattern: '*',
          capabilityType: 'sitemap',
          targetUrl: smRes.finalUrl,
          status: 'verified',
          httpStatus: smRes.httpStatus,
          contentType: smRes.contentType || 'application/xml',
          metadata: {
            kind: parsedSm.kind,
            entryCount: parsedSm.entryCount,
            hasLastmod: parsedSm.hasLastmod,
            changeFreqs: parsedSm.changeFreqs,
            topPrefixes: parsedSm.topPrefixes,
          },
          discoveryMethod: discoveredSitemaps.includes(smUrl) ? 'robots_directive' : 'well_known_probe',
          sourceUrl: discoveredSitemaps.includes(smUrl) ? robotsUrl : smUrl,
          matchedSignal: `Verified XML ${parsedSm.kind} (${parsedSm.entryCount} entries)`,
        });
      } else {
        recordCapability({
          scope: GLOBAL_TENANT_SCOPE,
          pathPattern: '*',
          capabilityType: 'sitemap',
          targetUrl: smParsedUrl.toString(),
          status: 'failed',
          httpStatus: smRes.httpStatus,
          contentType: smRes.contentType || null,
          failureReason: `HTTP ${smRes.httpStatus} or invalid sitemap XML`,
          discoveryMethod: discoveredSitemaps.includes(smUrl) ? 'robots_directive' : 'well_known_probe',
          sourceUrl: discoveredSitemaps.includes(smUrl) ? robotsUrl : smUrl,
          matchedSignal: `Probe returned HTTP ${smRes.httpStatus}`,
        });
      }
    } catch (err) {
      if (err instanceof SsrfBlockedError) throw err;
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'sitemap',
        targetUrl: smParsedUrl.toString(),
        status: 'failed',
        httpStatus: null,
        contentType: null,
        failureReason: err instanceof Error ? err.message : 'Sitemap probe failed',
        discoveryMethod: discoveredSitemaps.includes(smUrl) ? 'robots_directive' : 'well_known_probe',
        sourceUrl: discoveredSitemaps.includes(smUrl) ? robotsUrl : smUrl,
        matchedSignal: 'Sitemap probe failed',
      });
    }
  }

  // 4. Probe /.well-known/openapi.json (global origin-root capability)
  const openapiUrl = `${origin}/.well-known/openapi.json`;
  try {
    const oaRes = await fetchProbePinned(openapiUrl, {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      ssrfOptions: options.ssrfOptions,
    });
    let isOpenApi = false;
    let specVersion: string | null = null;
    if (oaRes.httpStatus === 200 && oaRes.contentType.includes('json')) {
      try {
        const parsed = JSON.parse(oaRes.body) as Record<string, unknown>;
        if (typeof parsed.openapi === 'string' || typeof parsed.swagger === 'string') {
          isOpenApi = true;
          specVersion = String(parsed.openapi ?? parsed.swagger);
        }
      } catch {}
    }

    if (isOpenApi) {
      recordCapability({
        scope: GLOBAL_TENANT_SCOPE,
        pathPattern: '*',
        capabilityType: 'openapi',
        targetUrl: oaRes.finalUrl,
        status: 'verified',
        httpStatus: oaRes.httpStatus,
        contentType: oaRes.contentType || 'application/json',
        metadata: {specVersion},
        discoveryMethod: 'well_known_probe',
        sourceUrl: openapiUrl,
        matchedSignal: `OpenAPI ${specVersion} specification verified`,
      });
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    // OpenAPI well-known is opportunistic; do not clutter failed list unless SSRF-blocked or present
  }

  // 5. Inspect target page HTML for alternate feeds, JSON-LD, OpenGraph, and canonical URL
  // Page-derived capabilities and evidence belong strictly to callerScope to prevent cross-tenant path leakage.
  const pageUrl = validated.toString();
  const pagePattern = normalizePathPattern(pageUrl);
  try {
    const pageRes = await fetchProbePinned(pageUrl, {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      ssrfOptions: options.ssrfOptions,
    });

    if (pageRes.httpStatus < 400 && pageRes.contentType.includes('html')) {
      const {document} = parseHTML(pageRes.body);
      const finalPageUrl = new URL(pageRes.finalUrl);

      // Canonical link
      const canonicalHref = document.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim();
      if (canonicalHref) {
        try {
          const resolvedCanonical = normalizeAndValidateUrlSyntax(
            new URL(canonicalHref, finalPageUrl).toString(),
            options.ssrfOptions
          );
          recordCapability({
            scope: callerScope,
            pathPattern: pagePattern,
            capabilityType: 'canonical',
            targetUrl: resolvedCanonical.toString(),
            status: 'verified',
            httpStatus: pageRes.httpStatus,
            contentType: 'text/html',
            discoveryMethod: 'html_link_rel',
            sourceUrl: pageRes.finalUrl,
            matchedSignal: 'link[rel="canonical"]',
          });
        } catch {}
      }

      // OpenGraph metadata
      const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
      const ogType = document.querySelector('meta[property="og:type"]')?.getAttribute('content')?.trim();
      const ogDesc = document.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim();
      if (ogTitle || ogType || ogDesc) {
        recordCapability({
          scope: callerScope,
          pathPattern: pagePattern,
          capabilityType: 'opengraph',
          targetUrl: sanitizeUrlForRegistry(pageRes.finalUrl),
          status: 'verified',
          httpStatus: pageRes.httpStatus,
          contentType: 'text/html',
          metadata: {ogTitle: ogTitle ?? null, ogType: ogType ?? null},
          discoveryMethod: 'html_link_rel',
          sourceUrl: pageRes.finalUrl,
          matchedSignal: 'meta[property^="og:"] tags present',
        });
      }

      // JSON-LD structured data
      const jsonLdNodes = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
      if (jsonLdNodes.length > 0) {
        const types: string[] = [];
        let parsedAny = false;
        for (const node of jsonLdNodes.slice(0, 5)) {
          try {
            const parsed = JSON.parse(node.textContent || '{}') as Record<string, unknown>;
            parsedAny = true;
            if (typeof parsed['@type'] === 'string') types.push(parsed['@type']);
          } catch {}
        }
        recordCapability({
          scope: callerScope,
          pathPattern: pagePattern,
          capabilityType: 'json_ld',
          targetUrl: sanitizeUrlForRegistry(pageRes.finalUrl),
          status: parsedAny ? 'verified' : 'failed',
          httpStatus: pageRes.httpStatus,
          contentType: 'application/ld+json',
          metadata: {types, blockCount: jsonLdNodes.length},
          failureReason: parsedAny ? null : 'Malformed JSON-LD script block',
          discoveryMethod: 'html_link_rel',
          sourceUrl: pageRes.finalUrl,
          matchedSignal: `script[type="application/ld+json"] (${types.join(', ') || 'object'})`,
        });
      }

      // Alternate RSS / Atom / JSON Feed links
      const feedSelectors: Array<{selector: string; capType: CapabilityType}> = [
        {selector: 'link[rel="alternate"][type="application/rss+xml"]', capType: 'rss'},
        {selector: 'link[rel="alternate"][type="application/atom+xml"]', capType: 'atom'},
        {selector: 'link[rel="alternate"][type="application/feed+json"]', capType: 'feed_json'},
      ];

      let verifiedFeedCount = 0;
      for (const {selector, capType} of feedSelectors) {
        const el = document.querySelector(selector);
        const href = el?.getAttribute('href')?.trim();
        if (!href) continue;

        let feedUrlObj: URL;
        try {
          feedUrlObj = normalizeAndValidateUrlSyntax(
            new URL(href, finalPageUrl).toString(),
            options.ssrfOptions
          );
        } catch (err) {
          recordCapability({
            scope: callerScope,
            pathPattern: '*',
            capabilityType: capType,
            targetUrl: href,
            allowBlockedTargetUrl: true,
            status: 'failed',
            httpStatus: null,
            contentType: null,
            failureReason: err instanceof Error ? err.message : 'Blocked feed URL',
            discoveryMethod: 'html_link_rel',
            sourceUrl: pageRes.finalUrl,
            matchedSignal: selector,
          });
          continue;
        }

        // Verify at most 1 same-origin advertised feed immediately; defer cross-origin feeds without fetching
        if (isSameOrigin(feedUrlObj, finalPageUrl) && verifiedFeedCount < 1) {
          verifiedFeedCount += 1;
          try {
            const feedRes = await fetchProbePinned(feedUrlObj.toString(), {
              timeoutMs: options.timeoutMs,
              signal: options.signal,
              ssrfOptions: options.ssrfOptions,
            });
            const check = feedRes.httpStatus === 200 ? validateFeedBody(feedRes.body, feedRes.contentType) : null;
            if (feedRes.httpStatus === 200 && check?.valid) {
              recordCapability({
                scope: callerScope,
                pathPattern: '*',
                capabilityType: check.format ?? capType,
                targetUrl: feedRes.finalUrl,
                status: 'verified',
                httpStatus: feedRes.httpStatus,
                contentType: feedRes.contentType || null,
                metadata: {itemCount: check.itemCount},
                discoveryMethod: 'html_link_rel',
                sourceUrl: pageRes.finalUrl,
                matchedSignal: `${selector} -> verified (${check.itemCount} items)`,
              });
            } else {
              recordCapability({
                scope: callerScope,
                pathPattern: '*',
                capabilityType: capType,
                targetUrl: feedUrlObj.toString(),
                status: 'failed',
                httpStatus: feedRes.httpStatus,
                contentType: feedRes.contentType || null,
                failureReason: `HTTP ${feedRes.httpStatus} or invalid feed payload`,
                discoveryMethod: 'html_link_rel',
                sourceUrl: pageRes.finalUrl,
                matchedSignal: selector,
              });
            }
          } catch (err) {
            if (err instanceof SsrfBlockedError) throw err;
            recordCapability({
              scope: callerScope,
              pathPattern: '*',
              capabilityType: capType,
              targetUrl: feedUrlObj.toString(),
              status: 'failed',
              httpStatus: null,
              contentType: null,
              failureReason: err instanceof Error ? err.message : 'Feed verification failed',
              discoveryMethod: 'html_link_rel',
              sourceUrl: pageRes.finalUrl,
              matchedSignal: selector,
            });
          }
        } else {
          recordCapability({
            scope: callerScope,
            pathPattern: '*',
            capabilityType: capType,
            targetUrl: feedUrlObj.toString(),
            status: 'discovered',
            httpStatus: null,
            contentType: null,
            metadata: !isSameOrigin(feedUrlObj, finalPageUrl) ? {crossOriginDeferred: true} : {},
            discoveryMethod: 'html_link_rel',
            sourceUrl: pageRes.finalUrl,
            matchedSignal: selector,
          });
        }
      }
    } else if (pageRes.httpStatus < 400) {
      // Check if the URL itself is a direct syndication feed
      const directCheck = validateFeedBody(pageRes.body, pageRes.contentType);
      if (directCheck.valid && directCheck.format) {
        recordCapability({
          scope: callerScope,
          pathPattern: pagePattern,
          capabilityType: directCheck.format,
          targetUrl: pageRes.finalUrl,
          status: 'verified',
          httpStatus: pageRes.httpStatus,
          contentType: pageRes.contentType || null,
          metadata: {itemCount: directCheck.itemCount},
          discoveryMethod: 'well_known_probe',
          sourceUrl: pageRes.finalUrl,
          matchedSignal: `Direct ${directCheck.format} endpoint (${directCheck.itemCount} items)`,
        });
      }
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
  }

  return {
    hostname,
    crawlDelaySec,
    capabilities: Array.from(capabilitiesMap.values()),
    evidence: evidenceList,
    capabilityScopes,
    evidenceScopes,
  };
}
