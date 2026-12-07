import http from 'node:http';
import type {AddressInfo} from 'node:net';

export interface RunningFixtureServer {
  baseUrl: string;
  port: number;
  close(): Promise<void>;
  getRequestCount(): number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderArticleHtml(opts: {
  title: string;
  description: string;
  canonicalPath: string;
  baseUrl: string;
  heading: string;
  author?: string;
  extraHead?: string;
  paragraphs: string[];
  extraBody?: string;
}): string {
  const bodyParagraphs = opts.paragraphs.map((p) => `<p>${p}</p>`).join('\n      ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(opts.description)}" />
  ${opts.author ? `<meta name="author" content="${escapeHtml(opts.author)}" />` : ''}
  <link rel="canonical" href="${opts.baseUrl}${opts.canonicalPath}" />
  ${opts.extraHead || ''}
</head>
<body>
  <header><nav><a href="${opts.baseUrl}/static/article-1">Home</a> | <a href="${opts.baseUrl}/pages/1">Catalog</a></nav></header>
  <main>
    <article>
      <h1>${escapeHtml(opts.heading)}</h1>
      ${opts.author ? `<p class="byline">By ${escapeHtml(opts.author)}</p>` : ''}
      ${bodyParagraphs}
      ${opts.extraBody || ''}
    </article>
  </main>
  <footer><p>OriginZero Controlled Benchmark Fixture Server</p></footer>
</body>
</html>`;
}

function renderSpaHtml(viewSlug: string, baseUrl: string): string {
  const label = viewSlug
    .split(/[-_]/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ');
  const fullTitle = `OriginZero SPA ${label}`;
  const paragraphs = [
    `This ${label.toLowerCase()} interface is rendered strictly on the client using JavaScript DOM hydration. No substantive text is included inside the initial HTML response, verifying that OriginZero EDGE detects the empty application shell and escalates to the isolated LIVE headless Chromium tier.`,
    `Adaptive tiered retrieval saves compute by routing static HTML documents, JSON APIs, RSS feeds, and XML sitemaps through lightweight parsers while reserving browser execution strictly for client-hydrated web applications like this ${label.toLowerCase()} workspace.`,
    `Once Chromium finishes executing the hydration script, Mozilla Readability and Turndown extract the structured article heading, section metadata, key operational metrics, and full paragraph prose cleanly into bounded Markdown suitable for downstream retrieval pipelines.`,
    `Verification token for view ${viewSlug}: hydration completed deterministically against ${baseUrl}/spa/${viewSlug} with zero external network dependencies or fabricated data.`,
  ];

  // Safe JSON serialization embedded inside inline script
  const payload = JSON.stringify({fullTitle, label, viewSlug, paragraphs}).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Loading App...</title>
  <meta name="description" content="Client-side rendered SPA shell for ${escapeHtml(label)}." />
  <link rel="canonical" href="${baseUrl}/spa/${escapeHtml(viewSlug)}" />
</head>
<body>
  <div id="root"></div>
  <noscript>Please enable JavaScript to view the ${escapeHtml(label)} application.</noscript>
  <script>
    (function () {
      var data = ${payload};
      document.title = data.fullTitle;
      var root = document.getElementById('root');
      if (!root) return;
      var main = document.createElement('main');
      var article = document.createElement('article');
      var h1 = document.createElement('h1');
      h1.textContent = data.fullTitle;
      article.appendChild(h1);
      var sub = document.createElement('h2');
      sub.textContent = 'Hydrated ' + data.label + ' Telemetry & Architecture';
      article.appendChild(sub);
      for (var i = 0; i < data.paragraphs.length; i++) {
        var p = document.createElement('p');
        p.textContent = data.paragraphs[i];
        article.appendChild(p);
      }
      main.appendChild(article);
      root.appendChild(main);
    })();
  </script>
</body>
</html>`;
}

const JSONLD_DEFINITIONS: Record<
  string,
  {title: string; schemaType: string; summary: string; extra: Record<string, unknown>}
> = {
  article: {
    title: 'OriginZero JSON-LD Article Fixture',
    schemaType: 'TechArticle',
    summary: 'Technical article demonstrating deterministic TechArticle JSON-LD metadata extraction.',
    extra: {headline: 'Deterministic Web Retrieval for AI Agents', datePublished: '2026-11-15'},
  },
  product: {
    title: 'OriginZero JSON-LD Product Fixture',
    schemaType: 'Product',
    summary: 'Product specification sheet with structured schema.org Product and Offer metadata.',
    extra: {name: 'OriginZero Edge Node', sku: 'OZ-NODE-02', brand: {'@type': 'Brand', name: 'OriginZero'}},
  },
  organization: {
    title: 'OriginZero JSON-LD Organization Fixture',
    schemaType: 'Organization',
    summary: 'Organization profile describing infrastructure capabilities and verifiable contact links.',
    extra: {name: 'OriginZero Systems', foundingDate: '2025-01-01'},
  },
  faq: {
    title: 'OriginZero JSON-LD FAQPage Fixture',
    schemaType: 'FAQPage',
    summary: 'Frequently asked questions encoded with schema.org FAQPage structured Q&A pairs.',
    extra: {
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How does tiered routing reduce cost?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Static HTML and native feeds bypass headless browser execution via LITE and GHOST.',
          },
        },
      ],
    },
  },
  howto: {
    title: 'OriginZero JSON-LD HowTo Fixture',
    schemaType: 'HowTo',
    summary: 'Step-by-step guide illustrating conditional HTTP caching with ETag headers.',
    extra: {name: 'Configure Conditional ETag Revalidation', step: [{name: 'Store ETag'}, {name: 'Send If-None-Match'}]},
  },
  dataset: {
    title: 'OriginZero JSON-LD Dataset Fixture',
    schemaType: 'Dataset',
    summary: 'Controlled benchmark corpus metadata encoded as a schema.org Dataset resource.',
    extra: {name: 'OriginZero Benchmark Corpus v2.4', version: '2.4', license: 'https://opensource.org/licenses/MIT'},
  },
  software: {
    title: 'OriginZero JSON-LD SoftwareApplication Fixture',
    schemaType: 'SoftwareApplication',
    summary: 'Runtime documentation for the OriginZero Core v2 retrieval router service.',
    extra: {name: 'OriginZero Core', applicationCategory: 'DeveloperApplication', operatingSystem: 'Linux'},
  },
  event: {
    title: 'OriginZero JSON-LD Event Fixture',
    schemaType: 'Event',
    summary: 'Engineering reliability summit schedule represented with structured Event metadata.',
    extra: {name: 'Systems Retrieval Review 2026', startDate: '2026-12-10T10:00:00Z'},
  },
  breadcrumb: {
    title: 'OriginZero JSON-LD BreadcrumbList Fixture',
    schemaType: 'BreadcrumbList',
    summary: 'Hierarchical documentation trail encoded via schema.org BreadcrumbList items.',
    extra: {
      itemListElement: [
        {'@type': 'ListItem', position: 1, name: 'Docs'},
        {'@type': 'ListItem', position: 2, name: 'Architecture'},
        {'@type': 'ListItem', position: 3, name: 'Tiered Engine'},
      ],
    },
  },
};

function renderSitemapXml(baseUrl: string, kind: string): string {
  if (kind === 'index') {
    const children = ['main', 'docs', 'blog', 'api', 'guides'];
    const entries = children
      .map(
        (c) => `  <sitemap>
    <loc>${baseUrl}/sitemaps/${c}.xml</loc>
    <lastmod>2026-12-06T00:00:00Z</lastmod>
  </sitemap>`
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</sitemapindex>`;
  }

  const paths = [
    `/static/article-1`,
    `/static/article-2`,
    `/pages/1`,
    `/pages/2`,
    `/jsonld/article`,
    `/jsonld/dataset`,
  ];
  const urls = paths
    .map(
      (p, i) => `  <url>
    <loc>${baseUrl}${p}?section=${encodeURIComponent(kind)}&amp;idx=${i + 1}</loc>
    <lastmod>2026-12-06</lastmod>
    <changefreq>${kind === 'blog' ? 'daily' : 'weekly'}</changefreq>
    <priority>${(0.9 - i * 0.1).toFixed(1)}</priority>
  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;
}

/**
 * Starts a self-contained, test-only HTTP fixture server bound strictly to 127.0.0.1
 * on an ephemeral port. Provides predictable responses for every benchmark category
 * (static HTML, bodyless RFC fragment, JS-heavy SPA, RSS, Atom, sitemaps, JSON-LD,
 * pagination, redirects, volatile no-store pages, conditional 304 ETag, 401/403/404/410/429/500,
 * empty bodies, anti-bot interstitial, and harmless captcha-mention articles).
 */
export async function startBenchmarkFixtureServer(): Promise<RunningFixtureServer> {
  let volatileCounter = 0;
  let totalRequests = 0;
  let baseUrl = '';

  const server = http.createServer((req, res) => {
    totalRequests += 1;
    const rawUrl = req.url || '/';
    const urlPath = rawUrl.split('?')[0];

    // Static HTML endpoints
    if (urlPath === '/static/article-1') {
      const html = renderArticleHtml({
        title: 'OriginZero Static Retrieval Guide',
        description: 'Deterministic guide covering GHOST cache, LITE HTTP extraction, EDGE quality evaluation, and LIVE fallback.',
        canonicalPath: '/static/article-1',
        baseUrl,
        heading: 'OriginZero Static Retrieval Guide',
        author: 'OriginZero Systems Team',
        paragraphs: [
          'Modern web retrieval platforms must balance extraction fidelity, end-to-end latency, origin politeness, and infrastructure cost. Spinning up a full headless browser for every static HTML page wastes significant memory and CPU cycles without improving document quality.',
          'OriginZero organizes retrieval into four progressive tiers governed by an explainable routing engine. GHOST serves fresh tenant-scoped extractions and validates stale entries with conditional HTTP ETag and Last-Modified headers so unchanged origins reply with lightweight 304 Not Modified responses.',
          'LITE streams bounded HTTP responses with pinned DNS resolution to block SSRF and DNS rebinding attacks. Native JSON payloads, RSS feeds, Atom feeds, and XML sitemaps bypass HTML DOM parsing altogether. Standard HTML documents are parsed once with Mozilla Readability and converted to clean Markdown.',
          'EDGE evaluates extracted word volume, sentence structure, heading signals, signal-to-HTML ratio, hydration shells, and visible anti-bot challenges before recommending LIVE browser rendering or alternate feed upgrades. Error responses never escalate blindly.',
        ],
      });
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=120'});
      res.end(html);
      return;
    }

    if (urlPath === '/static/article-2') {
      const html = renderArticleHtml({
        title: 'OriginZero Redirect Destination Article',
        description: 'Canonical destination article reached via HTTP 301 and 302 redirect fixture routes.',
        canonicalPath: '/static/article-2',
        baseUrl,
        heading: 'OriginZero Redirect Destination Article',
        author: 'OriginZero Engineering',
        paragraphs: [
          'Every HTTP redirect hop must be re-validated for protocol safety, DNS pinning, and private-network SSRF restrictions before the client follows the Location header. Blindly permitting arbitrary redirect targets allows attackers to pivot from public URLs into cloud metadata endpoints or internal loopback services.',
          'When a redirect points to a safe, authorized destination such as this article, OriginZero tracks the full redirect chain, respects the configured maximum hop depth, drains the intermediate response body cleanly, and extracts the final canonical representation.',
          'Separating transport validation from semantic content parsing ensures deterministic error classification. Redirect loops, missing Location headers, and disallowed schemes fail quickly without invoking expensive headless browsers.',
        ],
      });
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=120'});
      res.end(html);
      return;
    }

    if (urlPath === '/static/rfc-fragment') {
      // Deliberately bodyless HTML fragment starting directly with <pre> (mirrors rfc-editor.org/rfc/rfc1.html)
      const fragment = `<pre>RFC-Style Bodyless Fragment                                  OriginZero Note 1
Category: Informational                                      December 2026

                  Controlled Bodyless Preformatted Document

Status of This Memo

   This document intentionally omits explicit html, head, and body tags to
   verify that OriginZero extractFromHtml normalizes valid bodyless HTML
   fragments safely before invoking Mozilla Readability.

1. Introduction

   Legacy technical specifications on the public web, including early IETF
   Request for Comments publications, frequently serve raw preformatted
   blocks wrapped only in a single pre element with text/html content type.

2. Requirements

   Parsers must preserve readable prose, compute accurate word counts and
   sentence structure, derive a meaningful title, and satisfy the EDGE
   quality threshold inside LITE without escalating to a headless browser.
</pre>`;
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300'});
      res.end(fragment);
      return;
    }

    if (urlPath === '/static/captcha-mention') {
      // Harmless article mentioning reCAPTCHA links in scripts/footer — must NOT trigger access_restricted
      const html = renderArticleHtml({
        title: 'OriginZero Form Security Reference',
        description: 'Technical documentation discussing standard form validation and reCAPTCHA disclosure links.',
        canonicalPath: '/static/captcha-mention',
        baseUrl,
        heading: 'OriginZero Form Security Reference',
        extraHead: `<script>window.__cfg = { captchaProvider: "https://www.google.com/recaptcha/api.js" };</script>`,
        paragraphs: [
          'Public developer portals and blogs routinely include privacy disclosures linking to Google reCAPTCHA documentation or newsletter signup scripts. Those incidental references appear inside script tags, footer anchors, and JSON configuration blocks on completely accessible pages.',
          'Anti-bot challenge detection must inspect visible interstitial copy, challenge-specific page titles, and explicit challenge DOM widgets rather than matching the bare substring captcha anywhere in raw HTML. Otherwise accessible sites such as GitHub, Stripe Docs, and major newspapers get misclassified as restricted.',
          'This controlled article contains ample readable documentation text alongside a harmless footer link so regression tests confirm it passes EDGE cleanly with zero false positives.',
        ],
        extraBody: `<p>Protected by standard spam policy (<a href="https://policies.google.com/privacy?ref=recaptcha">reCAPTCHA terms</a>).</p>`,
      });
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(html);
      return;
    }

    // JS-heavy SPA endpoints (/spa/:view)
    const spaMatch = /^\/spa\/([a-z0-9_-]+)$/.exec(urlPath);
    if (spaMatch) {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache'});
      res.end(renderSpaHtml(spaMatch[1], baseUrl));
      return;
    }

    // RSS 2.0 & Atom feeds
    if (urlPath === '/feeds/rss.xml') {
      const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>OriginZero Engineering RSS Feed</title>
    <link>${baseUrl}/static/article-1</link>
    <description>Controlled RSS 2.0 syndication feed for deterministic retrieval testing.</description>
    <item>
      <title>Phase 2.4 Benchmark Integrity Release</title>
      <link>${baseUrl}/static/article-1</link>
      <pubDate>Sun, 06 Dec 2026 12:00:00 GMT</pubDate>
      <description>Removed fabricated metrics and added isolated local fixture coverage across twelve web categories.</description>
    </item>
    <item>
      <title>HTTP Status Classification Hardening</title>
      <link>${baseUrl}/static/article-2</link>
      <pubDate>Sat, 05 Dec 2026 09:30:00 GMT</pubDate>
      <description>Prevented 404 and 410 responses from escalating to Chromium or upgrading into unrelated RSS feeds.</description>
    </item>
    <item>
      <title>Safe Empty and Bodyless HTML Extraction</title>
      <link>${baseUrl}/static/rfc-fragment</link>
      <pubDate>Fri, 04 Dec 2026 15:45:00 GMT</pubDate>
      <description>Normalized bodyless preformatted documents and guarded Readability against empty HTTP responses.</description>
    </item>
  </channel>
</rss>`;
      res.writeHead(200, {'Content-Type': 'application/rss+xml; charset=utf-8'});
      res.end(rss);
      return;
    }

    if (urlPath === '/feeds/atom.xml') {
      const atom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>OriginZero Releases Atom Feed</title>
  <subtitle>Controlled Atom 1.0 feed for deterministic benchmark validation.</subtitle>
  <updated>2026-12-06T12:00:00Z</updated>
  <id>${baseUrl}/feeds/atom.xml</id>
  <entry>
    <title>v2.4.0 Core Router Update</title>
    <link href="${baseUrl}/static/article-1" />
    <id>urn:originzero:release:2.4.0</id>
    <updated>2026-12-06T12:00:00Z</updated>
    <summary>Added strict HTTP 401/403/404/410/429/5xx classification and dynamic Playwright Chromium discovery.</summary>
  </entry>
  <entry>
    <title>v2.4.0 Payload Cap Tuning</title>
    <link href="${baseUrl}/static/article-2" />
    <id>urn:originzero:release:2.4.0-cap</id>
    <updated>2026-12-05T16:00:00Z</updated>
    <summary>Raised default streaming HTTP body limit to 2 MB with a strict 5 MB upper clamp and early Content-Length rejection.</summary>
  </entry>
</feed>`;
      res.writeHead(200, {'Content-Type': 'application/atom+xml; charset=utf-8'});
      res.end(atom);
      return;
    }

    // Sitemap XML endpoints (/sitemaps/:kind.xml)
    const sitemapMatch = /^\/sitemaps\/([a-z0-9_-]+)\.xml$/.exec(urlPath);
    if (sitemapMatch) {
      res.writeHead(200, {'Content-Type': 'application/xml; charset=utf-8'});
      res.end(renderSitemapXml(baseUrl, sitemapMatch[1]));
      return;
    }

    // JSON-LD endpoints (/jsonld/:type)
    const jsonldMatch = /^\/jsonld\/([a-z0-9_-]+)$/.exec(urlPath);
    if (jsonldMatch && JSONLD_DEFINITIONS[jsonldMatch[1]]) {
      const key = jsonldMatch[1];
      const def = JSONLD_DEFINITIONS[key];
      const schemaObj = {
        '@context': 'https://schema.org',
        '@type': def.schemaType,
        url: `${baseUrl}/jsonld/${key}`,
        description: def.summary,
        ...def.extra,
      };
      const html = renderArticleHtml({
        title: def.title,
        description: def.summary,
        canonicalPath: `/jsonld/${key}`,
        baseUrl,
        heading: def.title,
        author: 'OriginZero Metadata Team',
        extraHead: `<script type="application/ld+json">${JSON.stringify(schemaObj).replace(/</g, '\\u003c')}</script>`,
        paragraphs: [
          def.summary,
          `Structured JSON-LD annotations expose machine-readable entity types directly in the document head. During LITE extraction, OriginZero parses the first application/ld+json block safely inside a try/catch guard, records jsonLdDetected and jsonLdType (${def.schemaType}), and preserves the surrounding readable prose.`,
          `Combining semantic schema.org detection with Readability text extraction lets downstream agents verify both document identity and contextual detail without relying on fragile CSS selectors or full browser rendering.`,
        ],
      });
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(html);
      return;
    }

    // Paginated catalog endpoints (/pages/:num)
    const pageMatch = /^\/pages\/(\d+)$/.exec(urlPath);
    if (pageMatch) {
      const pageNum = Math.max(1, Number(pageMatch[1]));
      const prevLink = pageNum > 1 ? `<link rel="prev" href="${baseUrl}/pages/${pageNum - 1}" />` : '';
      const nextLink = pageNum < 10 ? `<link rel="next" href="${baseUrl}/pages/${pageNum + 1}" />` : '';
      const startItem = (pageNum - 1) * 5 + 1;
      const itemsHtml = Array.from({length: 5}, (_, idx) => {
        const n = startItem + idx;
        return `<li><strong>Entry #${n} — Retrieval Record ${pageNum}.${idx + 1}</strong>: Deterministic catalog summary covering latency metrics, cache validation, and content hashing for index slot ${n}.</li>`;
      }).join('\n        ');
      const html = renderArticleHtml({
        title: `OriginZero Catalog Page ${pageNum}`,
        description: `Paginated archive page ${pageNum} containing items ${startItem} through ${startItem + 4}.`,
        canonicalPath: `/pages/${pageNum}`,
        baseUrl,
        heading: `OriginZero Catalog Page ${pageNum}`,
        extraHead: `${prevLink}\n  ${nextLink}`,
        paragraphs: [
          `This is page ${pageNum} of the controlled pagination sequence. Each page emits distinct canonical URLs, rel="prev" and rel="next" link headers in the document head, and unique entry payloads so cache keys and content hashes never collide across paginated slices.`,
          `Displaying catalog items ${startItem} through ${startItem + 4} out of 50 total deterministic entries generated for Phase 2.4 benchmark verification.`,
        ],
        extraBody: `<ul>\n        ${itemsHtml}\n      </ul>`,
      });
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(html);
      return;
    }

    // Redirect endpoints
    if (urlPath === '/redirect/301') {
      res.writeHead(301, {Location: `${baseUrl}/static/article-1`});
      res.end();
      return;
    }
    if (urlPath === '/redirect/302') {
      res.writeHead(302, {Location: `${baseUrl}/static/article-2`});
      res.end();
      return;
    }
    if (urlPath === '/redirect/chain-2') {
      res.writeHead(302, {Location: `${baseUrl}/redirect/302`});
      res.end();
      return;
    }
    if (urlPath === '/redirect/relative') {
      res.writeHead(302, {Location: '../static/article-1'});
      res.end();
      return;
    }

    // Volatile / frequently changing content (/volatile/:id)
    const volatileMatch = /^\/volatile\/([a-z0-9_-]+)$/.exec(urlPath);
    if (volatileMatch) {
      volatileCounter += 1;
      const vid = volatileMatch[1];
      const nowIso = new Date().toISOString();
      const html = renderArticleHtml({
        title: `OriginZero Volatile Feed ${vid}`,
        description: `Frequently changing no-store snapshot ${volatileCounter} for stream ${vid}.`,
        canonicalPath: `/volatile/${vid}`,
        baseUrl,
        heading: `OriginZero Volatile Feed ${vid} (Revision ${volatileCounter})`,
        paragraphs: [
          `Live stream ${vid} generated monotonic revision ${volatileCounter} at ${nowIso}. The origin explicitly advertises Cache-Control: no-store, no-cache, must-revalidate to reflect high-frequency operational data that changes on every observation.`,
          `Freshness-aware retrieval systems inspect response cache headers and SHA-256 content hashes to track mutation cadence accurately without caching prohibited no-store payloads across independent requests.`,
          `Current measured observation counter is ${volatileCounter} across ${totalRequests} total fixture server requests processed during this isolated benchmark run.`,
        ],
      });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      });
      res.end(html);
      return;
    }

    // Conditional ETag / 304 fixture
    if (urlPath === '/cacheable/etag') {
      const etag = '"oz-fixture-etag-v1"';
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, {ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate'});
        res.end();
        return;
      }
      const html = renderArticleHtml({
        title: 'OriginZero ETag Cacheable Article',
        description: 'Conditional HTTP 304 validation fixture with strong ETag header.',
        canonicalPath: '/cacheable/etag',
        baseUrl,
        heading: 'OriginZero ETag Cacheable Article',
        paragraphs: [
          'This endpoint attaches a deterministic ETag header and returns HTTP 304 Not Modified whenever the client submits a matching If-None-Match conditional request header.',
          'GHOST conditional revalidation preserves freshness while avoiding repeated response body transfers, parsing overhead, and browser launches whenever the upstream document remains unchanged.',
          'All assertions run deterministically against the isolated loopback fixture server without touching external third-party caches or CDNs.',
        ],
      });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        ETag: etag,
        'Cache-Control': 'public, max-age=0, must-revalidate',
      });
      res.end(html);
      return;
    }

    // Anti-bot challenge interstitial (HTTP 200)
    if (urlPath === '/challenge/js') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!DOCTYPE html>
<html lang="en">
<head><title>Just a moment...</title></head>
<body>
  <div id="cf-challenge-running" class="cf-browser-verification">
    <h1>Checking your browser before accessing origin</h1>
    <p>Please verify you are human and enable JavaScript and cookies to continue.</p>
  </div>
</body>
</html>`);
      return;
    }

    // Explicit HTTP error & restriction fixtures
    if (urlPath === '/status/403') {
      res.writeHead(403, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<!DOCTYPE html><html><head><title>403 Forbidden</title></head><body><h1>Access Denied</h1><p>You do not have permission to view this restricted resource.</p></body></html>');
      return;
    }
    if (urlPath === '/status/403-empty') {
      res.writeHead(403, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('');
      return;
    }
    if (urlPath === '/status/401') {
      res.writeHead(401, {'Content-Type': 'text/html; charset=utf-8', 'WWW-Authenticate': 'Bearer realm="fixture"'});
      res.end('<!DOCTYPE html><html><head><title>401 Unauthorized</title></head><body><h1>Unauthorized</h1><p>Valid authentication credentials are required to access this endpoint.</p></body></html>');
      return;
    }
    if (urlPath === '/status/401-empty') {
      res.writeHead(401, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('');
      return;
    }
    if (urlPath === '/status/451') {
      res.writeHead(451, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<!DOCTYPE html><html><head><title>451 Unavailable For Legal Reasons</title></head><body><h1>Unavailable For Legal Reasons</h1></body></html>');
      return;
    }
    if (urlPath === '/status/404') {
      // Includes an alternate RSS link TRAP to verify OriginZero NEVER replaces a 404 resource with an unrelated RSS feed!
      res.writeHead(404, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!DOCTYPE html><html><head><title>404 Not Found</title><link rel="alternate" type="application/rss+xml" href="${baseUrl}/feeds/rss.xml" /></head><body><h1>404 Not Found</h1><p>The requested page or sitemap does not exist on this server.</p></body></html>`);
      return;
    }
    if (urlPath === '/status/410') {
      res.writeHead(410, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!DOCTYPE html><html><head><title>410 Gone</title><link rel="alternate" type="application/rss+xml" href="${baseUrl}/feeds/rss.xml" /></head><body><h1>410 Gone</h1><p>This resource has been permanently removed.</p></body></html>`);
      return;
    }
    if (urlPath === '/status/429') {
      res.writeHead(429, {'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '0'});
      res.end('<!DOCTYPE html><html><head><title>429 Too Many Requests</title></head><body><h1>Rate Limit Exceeded</h1></body></html>');
      return;
    }
    if (urlPath === '/status/500') {
      res.writeHead(500, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<!DOCTYPE html><html><head><title>500 Internal Server Error</title></head><body><h1>Upstream Server Error</h1></body></html>');
      return;
    }
    if (urlPath === '/empty/200') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('');
      return;
    }

    res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
    res.end('Fixture endpoint not found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl,
    port,
    getRequestCount: () => totalRequests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
