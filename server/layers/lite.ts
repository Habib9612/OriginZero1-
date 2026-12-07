import {Readability} from '@mozilla/readability';
import {XMLParser} from 'fast-xml-parser';
import {parseHTML} from 'linkedom';
import TurndownService from 'turndown';
import {request} from 'undici';
import {loadOriginZeroConfig} from '../config/env.ts';
import {
  PayloadTooLargeError,
  RequestCancelledError,
  isRetryableHttpStatus,
} from '../reliability/resilience.ts';
import {
  createPinnedDispatcher,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
  type SsrfValidationOptions,
} from '../security/ssrf.ts';

export interface LiteExtraction {
  title: string;
  description: string;
  author: string | null;
  canonicalUrl: string | null;
  language: string | null;
  markdown: string;
  structuredJson: Record<string, unknown>;
  wordCount: number;
  sentenceCount: number;
  headingCount: number;
  textToHtmlRatio: number;
  hasSpaMarkers: boolean;
  hasChallengeMarkers: boolean;
  hasJsonLd: boolean;
  alternateFeedUrl: string | null;
  isStructuredFeed: boolean;
  rawHtmlBytes?: number;
  emptyResponse?: boolean;
  /** Internal hint indicating whether Readability succeeded or fell back to plain DOM text (never serialized in public API). */
  extractionFallback?: 'none' | 'main_text' | 'body_text';
}

export interface LiteFetchOptions {
  ifNoneMatch?: string;
  ifModifiedSince?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  signal?: AbortSignal;
  ssrfOptions?: SsrfValidationOptions;
  /** When true, retains the already-fetched HTML string on 2xx HTML results for immediate offline rescue, then cleared by the caller. */
  retainRawHtml?: boolean;
}

export interface LiteHttpResult {
  notModified: boolean;
  finalUrl: string;
  redirectChain: string[];
  httpStatus: number;
  contentType: string;
  cacheControl: string;
  etag?: string;
  lastModified?: string;
  durationMs: number;
  rawBytes: number;
  extraction?: LiteExtraction;
  rawHtml?: string;
}

export class UpstreamHttpError extends Error {
  readonly httpStatus: number;
  readonly retryAfterMs?: number;
  constructor(status: number, retryAfterMs?: number) {
    super(`Upstream origin returned HTTP ${status}`);
    this.name = 'UpstreamHttpError';
    this.httpStatus = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: false, // Block XML entity expansion (XXE / billion laughs)
  trimValues: true,
});

function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
  });
  td.remove(['script', 'style', 'noscript', 'iframe', 'template']);
  return td;
}

const turndown = createTurndown();

function parseRetryAfter(headerValue: string | string[] | undefined): number | undefined {
  if (!headerValue) return undefined;
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const sec = Number(raw);
  if (!Number.isNaN(sec) && sec >= 0) {
    return Math.min(5000, sec * 1000);
  }
  return undefined;
}

async function readStreamWithCap(
  body: AsyncIterable<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal
): Promise<{text: string; byteLength: number}> {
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

  const merged = Buffer.concat(chunks, total);
  return {
    text: merged.toString('utf8'),
    byteLength: total,
  };
}

function normalizeHeader(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function countSentences(text: string): number {
  const matches = text.match(/[^.!?]+[.!?]+(\s|$)/g);
  return matches ? matches.length : text.trim().length > 40 ? 1 : 0;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function resolveAlternateFeedUrl(doc: Document, baseUrl: string): string | null {
  const selectors = [
    'link[rel="alternate"][type="application/rss+xml"]',
    'link[rel="alternate"][type="application/atom+xml"]',
    'link[rel="alternate"][type="application/feed+json"]',
  ];
  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    const href = el?.getAttribute('href')?.trim();
    if (href) {
      try {
        const resolved = new URL(href, baseUrl);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          return resolved.toString();
        }
      } catch {
        // Ignore invalid alternate URL
      }
    }
  }
  return null;
}

function extractFeedText(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return String(val);
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj['#text'] === 'string') return obj['#text'].trim();
    if (typeof obj['@_href'] === 'string') return obj['@_href'].trim();
  }
  return '';
}

function stripTagsQuick(htmlOrText: string): string {
  return htmlOrText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractFromXmlFeed(xmlText: string, finalUrl: string): LiteExtraction {
  const sanitizedXml = xmlText.replace(/<!DOCTYPE[\s\S]*?(?:\[[\s\S]*?\])?>/gi, '');
  let parsed: Record<string, unknown> = {};
  try {
    parsed = xmlParser.parse(sanitizedXml) as Record<string, unknown>;
  } catch {
    return {
      title: 'XML Feed Payload',
      description: '',
      author: null,
      canonicalUrl: finalUrl,
      language: null,
      markdown: '# XML Payload\n\nMalformed or unsupported XML document.',
      structuredJson: {url: finalUrl, selectedMethod: 'lite_feed', error: 'xml_parse_failed'},
      wordCount: 5,
      sentenceCount: 1,
      headingCount: 1,
      textToHtmlRatio: 1,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: true,
    };
  }

  const rssChannel = (parsed.rss as Record<string, unknown> | undefined)?.channel as
    | Record<string, unknown>
    | undefined;
  const atomFeed = parsed.feed as Record<string, unknown> | undefined;
  const urlset = parsed.urlset as Record<string, unknown> | undefined;
  const sitemapIndex = parsed.sitemapindex as Record<string, unknown> | undefined;

  if (urlset || sitemapIndex) {
    let hostname = 'origin';
    try {
      hostname = new URL(finalUrl).hostname;
    } catch {
      // Keep default hostname
    }
    const isIndex = Boolean(sitemapIndex);
    const rawEntries = isIndex ? sitemapIndex?.sitemap ?? [] : urlset?.url ?? [];
    const entryList = Array.isArray(rawEntries) ? rawEntries : rawEntries ? [rawEntries] : [];
    const title = isIndex ? `Sitemap Index (${hostname})` : `Sitemap (${hostname})`;
    const description = isIndex
      ? `XML sitemap index listing ${entryList.length} child sitemap(s).`
      : `XML sitemap listing ${entryList.length} canonical URL(s).`;

    const items = entryList.slice(0, 25).map((rawEntry) => {
      const entry = rawEntry as Record<string, unknown>;
      const loc = extractFeedText(entry.loc);
      const lastmod = extractFeedText(entry.lastmod) || null;
      const changefreq = extractFeedText(entry.changefreq);
      const priority = extractFeedText(entry.priority);
      const summaryParts = [
        changefreq ? `changefreq: ${changefreq}` : '',
        priority ? `priority: ${priority}` : '',
      ].filter(Boolean);
      return {
        title: loc || 'Untitled URL',
        link: loc,
        publishedAt: lastmod,
        summary: summaryParts.join(', '),
      };
    });

    const mdLines = [`# ${title}`, `> ${description}`];
    for (const item of items) {
      const linkPart = item.link ? `[${item.link}](${item.link})` : item.title;
      const datePart = item.publishedAt ? ` — lastmod ${item.publishedAt}` : '';
      const metaPart = item.summary ? ` (${item.summary})` : '';
      mdLines.push(`- ${linkPart}${datePart}${metaPart}`);
    }
    const markdown = mdLines.join('\n\n');

    return {
      title,
      description,
      author: null,
      canonicalUrl: finalUrl,
      language: null,
      markdown,
      structuredJson: {
        url: finalUrl,
        title,
        description,
        selectedMethod: 'lite_feed',
        feedType: isIndex ? 'sitemap_index' : 'sitemap_urlset',
        itemCount: entryList.length,
        items,
      },
      wordCount: countWords(markdown),
      sentenceCount: Math.max(1, items.length),
      headingCount: 1,
      textToHtmlRatio: 1,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: true,
    };
  }

  const title =
    extractFeedText(rssChannel?.title) ||
    extractFeedText(atomFeed?.title) ||
    'Structured Syndication Feed';
  const description =
    extractFeedText(rssChannel?.description) ||
    extractFeedText(atomFeed?.subtitle) ||
    '';

  const rawItems = rssChannel?.item ?? atomFeed?.entry ?? [];
  const itemList = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];

  const items = itemList.slice(0, 15).map((rawItem) => {
    const item = rawItem as Record<string, unknown>;
    const itemTitle = extractFeedText(item.title) || 'Untitled entry';
    const itemLink =
      extractFeedText(item.link) ||
      (Array.isArray(item.link) ? extractFeedText(item.link[0]) : '');
    const pubDate =
      extractFeedText(item.pubDate) ||
      extractFeedText(item.updated) ||
      extractFeedText(item.published) ||
      null;
    const summaryRaw =
      extractFeedText(item.description) ||
      extractFeedText(item.summary) ||
      extractFeedText(item.content);
    const summary = stripTagsQuick(summaryRaw).slice(0, 260);
    return {title: itemTitle, link: itemLink, publishedAt: pubDate, summary};
  });

  const mdLines = [`# ${title}`];
  if (description) mdLines.push(`> ${stripTagsQuick(description)}`);
  for (const item of items) {
    const linkPart = item.link ? ` ([link](${item.link}))` : '';
    const datePart = item.publishedAt ? ` — ${item.publishedAt}` : '';
    mdLines.push(`- **${item.title}**${linkPart}${datePart}${item.summary ? `\n  ${item.summary}` : ''}`);
  }
  const markdown = mdLines.join('\n\n');

  return {
    title,
    description: stripTagsQuick(description),
    author: null,
    canonicalUrl: finalUrl,
    language: null,
    markdown,
    structuredJson: {
      url: finalUrl,
      title,
      description: stripTagsQuick(description) || null,
      selectedMethod: 'lite_feed',
      itemCount: itemList.length,
      items,
    },
    wordCount: countWords(markdown),
    sentenceCount: Math.max(1, items.length),
    headingCount: 1,
    textToHtmlRatio: 1,
    hasSpaMarkers: false,
    hasChallengeMarkers: false,
    hasJsonLd: false,
    alternateFeedUrl: null,
    isStructuredFeed: true,
  };
}

export function extractFromJsonPayload(jsonText: string, finalUrl: string): LiteExtraction {
  let parsed: unknown = null;
  let pretty = jsonText.slice(0, 2000);
  try {
    parsed = JSON.parse(jsonText);
    pretty = JSON.stringify(parsed, null, 2).slice(0, 2000);
  } catch {
    // Keep bounded raw string if invalid JSON
  }

  const hostname = new URL(finalUrl).hostname;
  const markdown = `# Structured JSON Payload\n\nSource: \`${hostname}\`\n\n\`\`\`json\n${pretty}\n\`\`\``;
  const itemCount = Array.isArray(parsed) ? parsed.length : undefined;

  return {
    title: `JSON Endpoint (${hostname})`,
    description: '',
    author: null,
    canonicalUrl: finalUrl,
    language: null,
    markdown,
    structuredJson: {
      url: finalUrl,
      selectedMethod: 'lite_feed',
      requiresBrowser: false,
      payloadBytes: Buffer.byteLength(jsonText, 'utf8'),
      ...(itemCount !== undefined ? {itemCount} : {}),
      sample: Array.isArray(parsed) ? parsed.slice(0, 12) : parsed ?? jsonText.slice(0, 400),
    },
    wordCount: countWords(pretty),
    sentenceCount: 1,
    headingCount: 1,
    textToHtmlRatio: 1,
    hasSpaMarkers: false,
    hasChallengeMarkers: false,
    hasJsonLd: false,
    alternateFeedUrl: null,
    isStructuredFeed: true,
  };
}

function extractVisibleTextQuick(rawBodyHtml: string): string {
  return rawBodyHtml
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectAntiBotChallenge(
  document: Document,
  htmlTitle: string,
  visibleBodyText: string,
  rawHtml: string
): boolean {
  const visibleWords = countWords(visibleBodyText);

  // Explicit challenge interstitial DOM widgets / forms
  const challengeNode = document.querySelector(
    '#cf-challenge-running, .cf-browser-verification, #challenge-form[action*="cdn-cgi/l/chk_"], form[action*="__cf_chl"], #px-captcha, iframe[src*="/cdn-cgi/challenge-platform/"]'
  );
  if (challengeNode && visibleWords < 220) {
    return true;
  }

  // Known interstitial page titles
  if (
    /^(just a moment\.{0,3}|attention required!.*cloudflare|access denied|ddos-guard|verify you are human|are you a robot\??|security check|bot verification|one more step|please wait\.{0,3})$/i.test(
      htmlTitle.trim()
    ) &&
    visibleWords < 220
  ) {
    return true;
  }

  // Active Cloudflare challenge-platform loader script only on sparse interstitial pages
  if (/\/cdn-cgi\/challenge-platform\/h\//i.test(rawHtml) && visibleWords < 140) {
    return true;
  }

  // Visible human-readable challenge copy (never match URLs/scripts/JS variable names containing "captcha")
  if (
    visibleWords < 180 &&
    /\b(verify you are human|checking your browser before accessing|please complete the security check|please solve the captcha|complete the captcha below|enable javascript and cookies to continue|pardon our interruption|unusual traffic from your computer network|attention required!\s*\|\s*cloudflare)\b/i.test(
      visibleBodyText
    )
  ) {
    return true;
  }

  return false;
}

function buildEmptyHtmlExtraction(finalUrl: string, rawHtmlBytes: number): LiteExtraction {
  return {
    title: 'Empty Response',
    description: '',
    author: null,
    canonicalUrl: null,
    language: null,
    markdown: '',
    structuredJson: {
      url: finalUrl,
      title: '',
      description: null,
      author: null,
      canonicalUrl: null,
      language: null,
      wordCount: 0,
      estimatedTokens: 0,
      textToHtmlRatio: 0,
      jsonLdDetected: false,
      rssFeedDetected: false,
      alternateFeedUrl: null,
      emptyResponse: true,
    },
    wordCount: 0,
    sentenceCount: 0,
    headingCount: 0,
    textToHtmlRatio: 0,
    hasSpaMarkers: false,
    hasChallengeMarkers: false,
    hasJsonLd: false,
    alternateFeedUrl: null,
    isStructuredFeed: false,
    rawHtmlBytes,
    emptyResponse: true,
  };
}

export function extractFromHtml(html: string, finalUrl: string): LiteExtraction {
  const htmlBytes = Buffer.byteLength(html || '', 'utf8');
  const trimmedHtml = (html || '').trim();
  if (!trimmedHtml) {
    return buildEmptyHtmlExtraction(finalUrl, htmlBytes);
  }

  // Normalize bodyless HTML fragments (e.g. RFC pages starting directly with <pre>) so linkedom + Readability have a valid documentElement and body.
  const hasHtmlTag = /<html[\s>]/i.test(trimmedHtml);
  const hasBodyTag = /<body[\s>]/i.test(trimmedHtml);
  const hasHeadTag = /<head[\s>]/i.test(trimmedHtml);
  let parseTarget = trimmedHtml;
  if (!hasHtmlTag && !hasBodyTag && !hasHeadTag) {
    parseTarget = `<!DOCTYPE html><html><body>${trimmedHtml}</body></html>`;
  } else if (!hasHtmlTag) {
    parseTarget = `<!DOCTYPE html><html>${trimmedHtml}</html>`;
  }

  let document: Document;
  try {
    const parsed = parseHTML(parseTarget);
    if (!parsed?.document?.documentElement) {
      return buildEmptyHtmlExtraction(finalUrl, htmlBytes);
    }
    document = parsed.document as unknown as Document;
  } catch {
    return buildEmptyHtmlExtraction(finalUrl, htmlBytes);
  }

  const htmlTitle = document.querySelector('title')?.textContent?.trim() || '';
  const metaDescription =
    document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
    document.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
    '';
  const canonicalUrl =
    document.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() || null;
  const language = document.documentElement?.getAttribute('lang')?.trim() || null;
  const alternateFeedUrl = resolveAlternateFeedUrl(document, finalUrl);

  const jsonLdNodes = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
  const hasJsonLd = jsonLdNodes.length > 0;
  let jsonLdSample: unknown = null;
  if (jsonLdNodes[0]?.textContent) {
    try {
      jsonLdSample = JSON.parse(jsonLdNodes[0].textContent);
    } catch {
      jsonLdSample = null;
    }
  }

  // Snapshot body/main HTML before Readability mutates DOM
  const bodyEl = document.body || document.documentElement;
  const bodyHtml = bodyEl?.innerHTML || '';
  const visibleBodyText = extractVisibleTextQuick(bodyHtml);
  const mainEl = document.querySelector('main, [role="main"], article');
  const mainVisibleText = mainEl ? extractVisibleTextQuick(mainEl.innerHTML || '') : '';
  const firstH1Text = document.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() || '';
  const rootEl = document.querySelector('#root, #app, #__next');
  const rootTextLen = (rootEl?.textContent || '').trim().length;
  const hasSpaMarkers =
    (Boolean(rootEl) && rootTextLen < 40) ||
    (/please enable javascript|you need to enable javascript/i.test(visibleBodyText) &&
      countWords(visibleBodyText) < 60);

  const hasChallengeMarkers = detectAntiBotChallenge(document, htmlTitle, visibleBodyText, html);

  document.querySelectorAll('svg').forEach((el) => el.remove());

  // Pass parsed document to Mozilla Readability with strict guard against malformed DOM trees
  let article: ReturnType<Readability['parse']> = null;
  if (document.documentElement) {
    try {
      const reader = new Readability(document);
      article = reader.parse();
    } catch {
      article = null;
    }
  }

  let title = (article?.title || htmlTitle || firstH1Text || '').trim();
  if (!title) {
    const firstNonEmptyLine = visibleBodyText.slice(0, 120).trim();
    title =
      !hasBodyTag && !hasHtmlTag && firstNonEmptyLine.length >= 6
        ? firstNonEmptyLine.slice(0, 80)
        : 'Untitled Page';
  }
  const byline = article?.byline?.trim() || null;
  const excerpt = (article?.excerpt || metaDescription || '').trim();

  let bodyMarkdown = '';
  if (article?.content) {
    try {
      bodyMarkdown = turndown.turndown(article.content).trim();
    } catch {
      bodyMarkdown = extractVisibleTextQuick(article.content);
    }
  }

  // Fallback for documentation landing pages where Readability grabs only a small hero blurb while <main> has substantive text
  let extractionFallback: 'none' | 'main_text' | 'body_text' = 'none';
  const readabilityWords = countWords(bodyMarkdown);
  if (readabilityWords < 60 && mainVisibleText && countWords(mainVisibleText) > readabilityWords + 25) {
    bodyMarkdown = mainVisibleText.slice(0, 6000);
    extractionFallback = 'main_text';
  }

  // Fallback for structured utility pages or bodyless <pre> fragments where Readability returns minimal/null article
  if (countWords(bodyMarkdown) < 12) {
    if (visibleBodyText) {
      bodyMarkdown = visibleBodyText.slice(0, 4000);
      extractionFallback = 'body_text';
    }
  }

  // If still completely empty with no scripts/SPA shell (e.g. <html></html>), return controlled empty extraction
  const hasScriptTag = /<script[\s>]/i.test(html);
  if (!bodyMarkdown.trim() && (!title || title === 'Untitled Page') && !hasSpaMarkers && !hasScriptTag) {
    return buildEmptyHtmlExtraction(finalUrl, htmlBytes);
  }

  // Bound rendered Markdown size for clean LLM context window display
  const boundedBody = bodyMarkdown.slice(0, 6000);
  const markdown = `# ${title}\n\n${excerpt ? `> ${excerpt}\n\n` : ''}${boundedBody}`.trim();

  const headingCount = (boundedBody.match(/^#{1,4}\s+/gm) || []).length + 1;
  const plainWords = countWords(boundedBody || visibleBodyText);
  const sentenceCount = countSentences(boundedBody);
  const textBytes = Buffer.byteLength(boundedBody, 'utf8');
  const safeHtmlBytes = Math.max(1, htmlBytes);
  const textToHtmlRatio = Number((textBytes / safeHtmlBytes).toFixed(4));

  return {
    title,
    description: excerpt,
    author: byline,
    canonicalUrl,
    language,
    markdown,
    structuredJson: {
      url: finalUrl,
      title,
      description: excerpt || null,
      author: byline,
      canonicalUrl,
      language,
      wordCount: plainWords,
      estimatedTokens: Math.round(plainWords * 1.35),
      textToHtmlRatio,
      jsonLdDetected: hasJsonLd,
      ...(jsonLdSample ? {jsonLdType: (jsonLdSample as Record<string, unknown>)['@type'] ?? null} : {}),
      rssFeedDetected: Boolean(alternateFeedUrl),
      alternateFeedUrl,
    },
    wordCount: plainWords,
    sentenceCount,
    headingCount,
    textToHtmlRatio,
    hasSpaMarkers,
    hasChallengeMarkers,
    hasJsonLd,
    alternateFeedUrl,
    isStructuredFeed: false,
    rawHtmlBytes: htmlBytes,
    emptyResponse: plainWords === 0 && !hasSpaMarkers && !/<script[\s>]/i.test(html),
    extractionFallback,
  };
}

export async function executeLiteHttp(
  rawUrl: string,
  options: LiteFetchOptions = {}
): Promise<LiteHttpResult> {
  const startTime = performance.now();
  const requestDefaults = loadOriginZeroConfig().request;
  const timeoutMs = options.timeoutMs ?? requestDefaults.timeoutMs;
  const maxBytes = options.maxBytes ?? requestDefaults.maxBytes;
  const maxRedirects = options.maxRedirects ?? requestDefaults.maxRedirects;
  const userAgent = options.userAgent ?? requestDefaults.userAgent;

  let currentUrl = rawUrl;
  const redirectChain: string[] = [];

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (options.signal?.aborted) {
      throw new RequestCancelledError();
    }

    const pinned = await resolveAndPinPublicUrl(currentUrl, options.ssrfOptions);
    const dispatcher = createPinnedDispatcher(pinned);

    try {
      const headers: Record<string, string> = {
        'User-Agent': userAgent,
        Accept:
          'text/html,application/xhtml+xml,application/json,application/rss+xml,application/atom+xml;q=0.9,*/*;q=0.8',
      };
      if (hop === 0 && options.ifNoneMatch) {
        headers['If-None-Match'] = options.ifNoneMatch;
      }
      if (hop === 0 && options.ifModifiedSince) {
        headers['If-Modified-Since'] = options.ifModifiedSince;
      }

      const combinedSignal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);

      const response = await request(pinned.url.toString(), {
        method: 'GET',
        headers,
        dispatcher,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        signal: combinedSignal,
      });

      const status = response.statusCode;
      const contentType = (normalizeHeader(response.headers['content-type']) || 'text/html').toLowerCase();
      const cacheControl = normalizeHeader(response.headers['cache-control']) || 'none';
      const etag = normalizeHeader(response.headers.etag);
      const lastModified = normalizeHeader(response.headers['last-modified']);

      if (status === 304) {
        await response.body.dump().catch(() => {});
        return {
          notModified: true,
          finalUrl: pinned.url.toString(),
          redirectChain,
          httpStatus: 304,
          contentType,
          cacheControl,
          etag,
          lastModified,
          durationMs: Math.max(1, Math.round(performance.now() - startTime)),
          rawBytes: 0,
        };
      }

      if (status >= 300 && status < 400) {
        const location = normalizeHeader(response.headers.location);
        // Consume/cancel body before redirecting
        await response.body.dump().catch(() => {});
        if (!location) {
          throw new Error(`HTTP ${status} redirect missing Location header.`);
        }
        const nextUrl = new URL(location, pinned.url);
        if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
          throw new SsrfBlockedError(`Redirect to unsupported protocol ${nextUrl.protocol} blocked.`);
        }
        redirectChain.push(pinned.url.toString());
        currentUrl = nextUrl.toString();
        continue;
      }

      if (isRetryableHttpStatus(status)) {
        await response.body.dump().catch(() => {});
        throw new UpstreamHttpError(status, parseRetryAfter(response.headers['retry-after']));
      }

      const contentLengthHeader = Number(normalizeHeader(response.headers['content-length']) || '0');
      if (contentLengthHeader > maxBytes) {
        await response.body.dump().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }

      const {text, byteLength} = await readStreamWithCap(response.body, maxBytes, options.signal);
      const durationMs = Math.max(1, Math.round(performance.now() - startTime));

      if (status >= 400) {
        return {
          notModified: false,
          finalUrl: pinned.url.toString(),
          redirectChain,
          httpStatus: status,
          contentType,
          cacheControl,
          etag,
          lastModified,
          durationMs,
          rawBytes: byteLength,
          extraction: extractFromHtml(text, pinned.url.toString()),
        };
      }

      const isJson = contentType.includes('application/json') || contentType.includes('+json');
      const isXmlFeed =
        !contentType.includes('xhtml') &&
        (contentType.includes('rss') ||
          contentType.includes('atom') ||
          contentType.includes('xml'));

      const extraction = isJson
        ? extractFromJsonPayload(text, pinned.url.toString())
        : isXmlFeed
          ? extractFromXmlFeed(text, pinned.url.toString())
          : extractFromHtml(text, pinned.url.toString());

      const isHtml = !isJson && !isXmlFeed;
      return {
        notModified: false,
        finalUrl: pinned.url.toString(),
        redirectChain,
        httpStatus: status,
        contentType,
        cacheControl,
        etag,
        lastModified,
        durationMs,
        rawBytes: byteLength,
        extraction,
        ...(options.retainRawHtml && isHtml ? {rawHtml: text} : {}),
      };
    } finally {
      await dispatcher.close().catch(() => {});
    }
  }

  throw new Error(`Exceeded maximum redirect depth (${maxRedirects}).`);
}
