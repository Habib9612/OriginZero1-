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
  assertSafeRedirectTarget,
  createPinnedDispatcher,
  getEffectivePort,
  normalizeAndValidateUrlSyntax,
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
  extractionFallback?: 'none' | 'body_text';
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
  rawHtml?: string;
  extraction?: LiteExtraction;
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

function safeHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return '';
  }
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
  const rawHtmlBytes = Buffer.byteLength(xmlText || '', 'utf8');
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
      rawHtmlBytes,
      emptyResponse: false,
      extractionFallback: 'none',
    };
  }

  const host = safeHostname(finalUrl);

  // Support XML Sitemap Index (<sitemapindex>)
  const sitemapIndex = parsed.sitemapindex as Record<string, unknown> | undefined;
  if (sitemapIndex) {
    const rawSitemaps = sitemapIndex.sitemap ?? [];
    const smList = Array.isArray(rawSitemaps) ? rawSitemaps : rawSitemaps ? [rawSitemaps] : [];
    const items = smList.slice(0, 50).map((rawSm) => {
      const sm = rawSm as Record<string, unknown>;
      return {
        loc: extractFeedText(sm.loc),
        lastmod: extractFeedText(sm.lastmod) || null,
      };
    });
    const title = host ? `Sitemap Index (${host})` : 'Sitemap Index';
    const mdLines = [`# ${title}`];
    for (const sm of items) {
      if (sm.loc) {
        mdLines.push(`- ${sm.loc}${sm.lastmod ? ` — ${sm.lastmod}` : ''}`);
      }
    }
    const markdown = mdLines.join('\n\n');
    return {
      title,
      description: `XML sitemap index referencing ${smList.length} child sitemaps.`,
      author: null,
      canonicalUrl: finalUrl,
      language: null,
      markdown,
      structuredJson: {
        url: finalUrl,
        title,
        selectedMethod: 'lite_feed',
        feedType: 'sitemap_index',
        itemCount: smList.length,
        items,
      },
      wordCount: Math.max(items.length, countWords(markdown)),
      sentenceCount: Math.max(1, items.length),
      headingCount: 1,
      textToHtmlRatio: 1,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: true,
      rawHtmlBytes,
      emptyResponse: false,
      extractionFallback: 'none',
    };
  }

  // Support XML Sitemap Urlset (<urlset>)
  const urlset = parsed.urlset as Record<string, unknown> | undefined;
  if (urlset) {
    const rawUrls = urlset.url ?? [];
    const urlList = Array.isArray(rawUrls) ? rawUrls : rawUrls ? [rawUrls] : [];
    const items = urlList.slice(0, 50).map((rawEntry) => {
      const entry = rawEntry as Record<string, unknown>;
      return {
        loc: extractFeedText(entry.loc),
        lastmod: extractFeedText(entry.lastmod) || null,
        changefreq: extractFeedText(entry.changefreq) || null,
        priority: extractFeedText(entry.priority) || null,
      };
    });
    const title = host ? `Sitemap (${host})` : 'Sitemap';
    const mdLines = [`# ${title}`];
    for (const entry of items) {
      if (entry.loc) {
        mdLines.push(`- ${entry.loc}${entry.lastmod ? ` — ${entry.lastmod}` : ''}`);
      }
    }
    const markdown = mdLines.join('\n\n');
    return {
      title,
      description: `XML sitemap listing ${urlList.length} URLs.`,
      author: null,
      canonicalUrl: finalUrl,
      language: null,
      markdown,
      structuredJson: {
        url: finalUrl,
        title,
        selectedMethod: 'lite_feed',
        feedType: 'sitemap_urlset',
        itemCount: urlList.length,
        items,
      },
      wordCount: Math.max(items.length, countWords(markdown)),
      sentenceCount: Math.max(1, items.length),
      headingCount: 1,
      textToHtmlRatio: 1,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: true,
      rawHtmlBytes,
      emptyResponse: false,
      extractionFallback: 'none',
    };
  }

  const rssChannel = (parsed.rss as Record<string, unknown> | undefined)?.channel as
    | Record<string, unknown>
    | undefined;
  const atomFeed = parsed.feed as Record<string, unknown> | undefined;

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
    rawHtmlBytes,
    emptyResponse: false,
    extractionFallback: 'none',
  };
}

export function extractFromJsonPayload(jsonText: string, finalUrl: string): LiteExtraction {
  const rawHtmlBytes = Buffer.byteLength(jsonText || '', 'utf8');
  let parsed: unknown = null;
  let pretty = jsonText.slice(0, 2000);
  try {
    parsed = JSON.parse(jsonText);
    pretty = JSON.stringify(parsed, null, 2).slice(0, 2000);
  } catch {
    // Keep bounded raw string if invalid JSON
  }

  const hostname = safeHostname(finalUrl) || 'json';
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
      payloadBytes: rawHtmlBytes,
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
    rawHtmlBytes,
    emptyResponse: false,
    extractionFallback: 'none',
  };
}

function derivePreformattedTitle(rawText: string): string | null {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 8)) {
    const primary = line.split(/\s{3,}/)[0]?.trim();
    if (primary && primary.length >= 4 && primary.length <= 120) {
      return primary;
    }
  }
  return null;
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
      title: 'Empty Response',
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
    extractionFallback: 'none',
  };
}

export function extractFromHtml(html: string, finalUrl: string): LiteExtraction {
  const safeInput = typeof html === 'string' ? html : '';
  const rawHtmlBytes = Buffer.byteLength(safeInput, 'utf8');
  const trimmedHtml = safeInput.trim();
  if (!trimmedHtml) {
    return buildEmptyHtmlExtraction(finalUrl, rawHtmlBytes);
  }

  // Normalize valid bodyless fragments (such as legacy <pre> RFC specs) safely before Readability
  const hasHtmlTags = /<[a-z!][^>]*>/i.test(trimmedHtml);
  const hasHtmlOrBody = /<(?:html|body)\b/i.test(trimmedHtml);
  const normalizedHtml = hasHtmlOrBody
    ? trimmedHtml
    : `<!DOCTYPE html><html><head><meta charset="utf-8" /></head><body>${trimmedHtml}</body></html>`;

  let document: Document | null = null;
  try {
    const parsed = parseHTML(normalizedHtml);
    document = (parsed?.document as unknown as Document) ?? null;
  } catch {
    document = null;
  }

  if (!document || !document.documentElement) {
    const plain = trimmedHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
    const wc = countWords(plain);
    const isEmpty = wc === 0;
    return {
      title: isEmpty ? 'Empty Response' : 'Unstructured Document',
      description: '',
      author: null,
      canonicalUrl: null,
      language: null,
      markdown: isEmpty ? '' : plain,
      structuredJson: {
        url: finalUrl,
        title: isEmpty ? 'Empty Response' : 'Unstructured Document',
        wordCount: wc,
        estimatedTokens: Math.round(wc * 1.35),
        textToHtmlRatio: isEmpty ? 0 : 1,
        jsonLdDetected: false,
        rssFeedDetected: false,
        alternateFeedUrl: null,
        ...(isEmpty ? {emptyResponse: true} : {}),
      },
      wordCount: wc,
      sentenceCount: countSentences(plain),
      headingCount: 0,
      textToHtmlRatio: isEmpty ? 0 : 1,
      hasSpaMarkers: false,
      hasChallengeMarkers:
        /\b(checking your browser before accessing|please verify you are human|verify you are human)\b/i.test(
          plain
        ),
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: false,
      rawHtmlBytes,
      emptyResponse: isEmpty,
      extractionFallback: 'none',
    };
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
  const jsonLdItems: unknown[] = [];
  for (const node of jsonLdNodes) {
    if (!node.textContent || jsonLdItems.length >= 10) continue;
    try {
      const parsed = JSON.parse(node.textContent);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object' && jsonLdItems.length < 10) {
            jsonLdItems.push(item);
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        jsonLdItems.push(parsed);
      }
    } catch {
      // Ignore malformed JSON-LD script blocks
    }
  }
  const jsonLdSample: unknown = jsonLdItems[0] ?? null;

  const metaTags: Record<string, string> = {};
  for (const meta of Array.from(document.querySelectorAll('meta'))) {
    const key = (meta.getAttribute('property') || meta.getAttribute('name') || '').trim();
    const val = (meta.getAttribute('content') || '').trim();
    if (!key || !val) continue;
    if (/^(og:|twitter:|article:|description$|author$|keywords$|robots$)/i.test(key)) {
      if (!(key in metaTags) && Object.keys(metaTags).length < 40) {
        metaTags[key] = val.slice(0, 500);
      }
    }
  }

  // Detect client-side hydration / anti-bot challenge markers BEFORE Readability mutates DOM.
  // Strip script/style/template content from visible-text inspection so benign references to
  // reCAPTCHA scripts or privacy links never cause false-positive access_restricted failures.
  const bodyHtml = document.body?.innerHTML || '';
  const visibleBodyText = bodyHtml
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const visibleWordCount = countWords(visibleBodyText);

  const rootEl = document.querySelector('#root, #app, #__next');
  const rootTextLen = (rootEl?.textContent || '').trim().length;
  const hasSpaMarkers =
    (Boolean(rootEl) && rootTextLen < 40) ||
    /please enable javascript|you need to enable javascript/i.test(visibleBodyText || safeInput);

  const hasChallengeTitle =
    /^(just a moment\.\.\.?|attention required!|checking your browser|access denied|ddos-guard)/i.test(
      htmlTitle
    );
  const hasChallengeDom = Boolean(
    document.querySelector(
      '#cf-challenge-running, .cf-browser-verification, #challenge-form, #challenge-running, #challenge-stage, .cf-captcha-container'
    )
  );
  const hasChallengeCopy =
    /\b(checking your browser before accessing|please verify you are human|verify you are human|complete the security check to access|please enable javascript and cookies to continue)\b/i.test(
      visibleBodyText
    );
  const hasIsolatedCaptchaWidget =
    visibleWordCount < 60 &&
    Boolean(document.querySelector('.g-recaptcha, .h-captcha, [data-sitekey]'));

  const hasChallengeMarkers =
    hasChallengeTitle || hasChallengeDom || hasChallengeCopy || hasIsolatedCaptchaWidget;

  // Capture raw <pre> text and hyperlinks before SVG removal/Readability mutation
  const preTextRaw =
    !htmlTitle && document.querySelector('pre')
      ? (document.querySelector('pre')?.textContent || '').trim()
      : '';

  const discoveredLinks: Array<{text: string; href: string}> = [];
  const seenHrefs = new Set<string>();
  for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
    if (discoveredLinks.length >= 50) break;
    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(rawHref)) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, finalUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      const href = resolved.toString();
      if (seenHrefs.has(href)) continue;
      seenHrefs.add(href);
      const anchorText = (anchor.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      discoveredLinks.push({text: anchorText || resolved.hostname, href});
    } catch {
      // Ignore malformed hrefs
    }
  }

  document.querySelectorAll('svg').forEach((el) => el.remove());

  let article: ReturnType<Readability['parse']> = null;
  try {
    const reader = new Readability(document as unknown as Document);
    article = reader.parse();
  } catch {
    article = null;
  }

  let title = (article?.title || htmlTitle || '').trim();
  if (!title && preTextRaw) {
    title = derivePreformattedTitle(preTextRaw) || '';
  }
  const byline = article?.byline?.trim() || null;
  const excerpt = (article?.excerpt || metaDescription || '').trim();

  let bodyMarkdown = '';
  if (article?.content) {
    try {
      bodyMarkdown = turndown.turndown(article.content).trim();
    } catch {
      bodyMarkdown = '';
    }
  }

  let extractionFallback: 'none' | 'body_text' = 'none';

  // Fallback for structured utility pages or bodyless <pre> specs where Readability yields sparse text
  if (countWords(bodyMarkdown) < 12) {
    const mainOrBody = document.querySelector('main, article') ?? document.body ?? document.documentElement;
    const rawCandidate = (mainOrBody?.textContent || '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const compactCandidate = preTextRaw
      ? preTextRaw.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
      : rawCandidate;
    if (compactCandidate && countWords(compactCandidate) > countWords(bodyMarkdown)) {
      bodyMarkdown = compactCandidate.slice(0, 4000);
      extractionFallback = 'body_text';
    }
  }

  const boundedBody = bodyMarkdown.slice(0, 6000).trim();
  const plainWords = countWords(boundedBody);

  if (plainWords === 0 && !hasSpaMarkers && !hasChallengeMarkers) {
    return buildEmptyHtmlExtraction(finalUrl, rawHtmlBytes);
  }

  if (!title) {
    title = hasHtmlTags ? 'Untitled Page' : 'Unstructured Document';
  }

  const markdown =
    plainWords === 0
      ? `# ${title}${excerpt ? `\n\n> ${excerpt}` : ''}`.trim()
      : `# ${title}\n\n${excerpt ? `> ${excerpt}\n\n` : ''}${boundedBody}`.trim();

  const headingCount = (boundedBody.match(/^#{1,4}\s+/gm) || []).length + 1;
  const sentenceCount = countSentences(boundedBody);
  const textBytes = Buffer.byteLength(boundedBody, 'utf8');
  const htmlBytes = Math.max(1, rawHtmlBytes);
  const textToHtmlRatio = Number((textBytes / htmlBytes).toFixed(3));
  const emptyResponse = plainWords === 0 && !hasSpaMarkers;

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
      ...(jsonLdItems.length > 0 ? {jsonLd: jsonLdItems} : {}),
      ...(Object.keys(metaTags).length > 0 ? {metadata: metaTags} : {}),
      links: discoveredLinks,
      rssFeedDetected: Boolean(alternateFeedUrl),
      alternateFeedUrl,
      ...(emptyResponse ? {emptyResponse: true} : {}),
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
    rawHtmlBytes,
    emptyResponse,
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

  const initialValidated = normalizeAndValidateUrlSyntax(rawUrl, options.ssrfOptions);
  const initialEffectivePort = getEffectivePort(initialValidated);
  let currentUrl = initialValidated.toString();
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
        await response.body.dump().catch(() => {});
        if (!location) {
          throw new Error(`HTTP ${status} redirect missing Location header.`);
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, pinned.url);
        } catch {
          throw new SsrfBlockedError('Redirect Location header is not a valid URL.');
        }
        normalizeAndValidateUrlSyntax(nextUrl.toString(), options.ssrfOptions);
        assertSafeRedirectTarget(pinned.url, nextUrl, initialEffectivePort);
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
        contentType.includes('rss') ||
        contentType.includes('atom') ||
        contentType.includes('xml');

      const extraction = isJson
        ? extractFromJsonPayload(text, pinned.url.toString())
        : isXmlFeed
          ? extractFromXmlFeed(text, pinned.url.toString())
          : extractFromHtml(text, pinned.url.toString());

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
        ...(options.retainRawHtml && !isJson && !isXmlFeed ? {rawHtml: text} : {}),
        extraction,
      };
    } finally {
      await dispatcher.close().catch(() => {});
    }
  }

  throw new Error(`Exceeded maximum redirect depth (${maxRedirects}).`);
}
