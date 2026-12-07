/**
 * Phase 2.6 Controlled A/B Extraction Benchmark
 *
 * Compares identical HTML inputs across:
 *   A. Native Readability + Turndown (Node.js linkedom)
 *   B. Live Trafilatura 2.4.0 via authenticated pure-HTML POST /v1/extract-html (./venv Uvicorn)
 *   C. Hybrid (Native default + Trafilatura rescue adapter when borderline)
 *
 * Rules: Zero Math.random(), zero mocks, zero fabricated data.
 * Does NOT overwrite or mutate Phase 2.4 / Phase 2.5 SQLite benchmark history.
 */
import crypto from 'node:crypto';
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {evaluateContentQuality} from '../server/layers/edge.ts';
import {
  NativeReadabilityAdapter,
  selectBetterExtraction,
  shouldAttemptExtractionRescue,
  TrafilaturaRescueAdapter,
} from '../server/layers/extractorAdapter.ts';
import {executeLiteHttp} from '../server/layers/lite.ts';
import {PythonServiceClient} from '../server/python/pythonClient.ts';

interface ControlledCase {
  id: string;
  category:
    | 'news'
    | 'blog'
    | 'documentation'
    | 'product'
    | 'long_form_editorial'
    | 'nav_heavy'
    | 'low_content'
    | 'malformed_html'
    | 'empty_html'
    | 'js_rendered_snapshot';
  url: string;
  expectExtractable: boolean;
  expectedTitle?: string;
  expectedAuthor?: string;
  expectedHasDescription?: boolean;
  expectedMustInclude?: string[];
  boilerplateTokens?: string[];
  expectedWordCount?: number;
  html: string;
}

function buildSentenceBlock(topic: string, count: number): string {
  const sentences = [
    `${topic} relies on deterministic execution paths that separate network egress from downstream parsing.`,
    `Engineers measure latency across fiftieth and ninety-fifth percentiles before promoting configuration changes.`,
    `Strict byte ceilings protect memory stability when origins serve unexpectedly large compressed responses.`,
    `Structured headings, canonical URLs, and author metadata remain essential for reliable citation pipelines.`,
    `When primary extraction detects boilerplate bloat, secondary offline parsing can isolate editorial prose cleanly.`,
    `Automated regression suites verify tenant boundaries and access-control classifications on every release.`,
  ];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(sentences[i % sentences.length]);
  }
  return out.join(' ');
}

function makeNavMenu(items: number): string {
  const links: string[] = [];
  for (let i = 1; i <= items; i++) {
    links.push(`<a href="/cat-${i}">NAV_TOKEN_${i} MenuSection${i}</a>`);
  }
  return `<header><nav aria-label="Primary">${links.join(' | ')}</nav></header>`;
}

function makeFooter(): string {
  return `<footer><p>FOOTER_BOILERPLATE_COOKIE Privacy Policy Terms of Service Sitemap Subscribe Newsletter Follow Us 2026 All Rights Reserved.</p></footer>`;
}

const CONTROLLED_CASES: ControlledCase[] = [
  // 1. News articles
  {
    id: 'ext-news-01',
    category: 'news',
    url: 'https://fixture.originzero.test/news/grid-storage',
    expectExtractable: true,
    expectedTitle: 'Grid-Scale Battery Storage Reaches Record Winter Capacity',
    expectedAuthor: 'Elena Vance',
    expectedHasDescription: true,
    expectedMustInclude: ['deterministic execution', 'megawatt'],
    expectedWordCount: 155,
    html: `<!doctype html><html lang="en"><head>
      <title>Grid-Scale Battery Storage Reaches Record Winter Capacity</title>
      <meta name="description" content="Regional utilities brought 4.2 gigawatts of battery reserves online ahead of peak winter demand.">
      <meta name="author" content="Elena Vance">
      <meta property="article:published_time" content="2026-11-12">
    </head><body>${makeNavMenu(12)}
      <article>
        <h1>Grid-Scale Battery Storage Reaches Record Winter Capacity</h1>
        <p class="byline">By Elena Vance · November 12, 2026</p>
        <p>Utilities across three regional interconnects added 4,200 megawatt hours of storage this quarter. ${buildSentenceBlock('Energy storage dispatch', 6)}</p>
        <h2>Operational Reliability</h2>
        <p>${buildSentenceBlock('Substation telemetry', 4)}</p>
      </article>${makeFooter()}</body></html>`,
  },
  {
    id: 'ext-news-02',
    category: 'news',
    url: 'https://fixture.originzero.test/news/port-rail-link',
    expectExtractable: true,
    expectedTitle: 'Automated Freight Rail Corridor Opens Linking Coastal Port',
    expectedAuthor: 'Marcus Thorne',
    expectedHasDescription: true,
    expectedMustInclude: ['intermodal', 'transit times'],
    expectedWordCount: 135,
    html: `<!doctype html><html lang="en"><head>
      <title>Automated Freight Rail Corridor Opens Linking Coastal Port | Daily Wire</title>
      <meta name="description" content="New electric intermodal rail cuts inland container transit times by thirty percent.">
      <meta name="author" content="Marcus Thorne">
    </head><body>${makeNavMenu(10)}
      <div class="story-wrapper">
        <h1>Automated Freight Rail Corridor Opens Linking Coastal Port</h1>
        <p>An electric intermodal rail line officially began revenue service Monday, lowering container transit times by thirty percent. ${buildSentenceBlock('Freight scheduling', 5)}</p>
        <p>${buildSentenceBlock('Port electrification', 3)}</p>
      </div>${makeFooter()}</body></html>`,
  },
  // 2. Blog posts
  {
    id: 'ext-blog-01',
    category: 'blog',
    url: 'https://fixture.originzero.test/blog/dns-pinning',
    expectExtractable: true,
    expectedTitle: 'Why We Pin Resolved DNS Inside Undici Dispatchers',
    expectedAuthor: 'Priya Nair',
    expectedHasDescription: true,
    expectedMustInclude: ['rebinding', 'dispatcher'],
    expectedWordCount: 145,
    html: `<!doctype html><html lang="en"><head>
      <title>Why We Pin Resolved DNS Inside Undici Dispatchers</title>
      <meta name="description" content="Eliminating time-of-check to time-of-use gaps during outbound HTTP fetches.">
      <meta name="author" content="Priya Nair">
    </head><body>${makeNavMenu(6)}
      <main><article>
        <h1>Why We Pin Resolved DNS Inside Undici Dispatchers</h1>
        <p>Validating a hostname before opening a socket fails against DNS rebinding unless the dispatcher connects to the exact pinned address. ${buildSentenceBlock('Connection pinning', 5)}</p>
        <h2>Redirect Re-validation</h2>
        <p>${buildSentenceBlock('Redirect verification', 4)}</p>
      </article></main>${makeFooter()}</body></html>`,
  },
  {
    id: 'ext-blog-02',
    category: 'blog',
    url: 'https://fixture.originzero.test/blog/sqlite-wal',
    expectExtractable: true,
    expectedTitle: 'Tuning Embedded SQLite for High-Read Telemetry Ledgers',
    expectedAuthor: 'David Kim',
    expectedHasDescription: true,
    expectedMustInclude: ['WAL mode', 'snapshots'],
    expectedWordCount: 130,
    html: `<!doctype html><html lang="en"><head>
      <title>Tuning Embedded SQLite for High-Read Telemetry Ledgers</title>
      <meta name="description" content="Practical pragma settings and backup hygiene for single-node SQLite deployments.">
      <meta name="author" content="David Kim">
    </head><body><div id="post">
      <h1>Tuning Embedded SQLite for High-Read Telemetry Ledgers</h1>
      <p>Enabling WAL mode lets concurrent readers query benchmark snapshots without stalling writer commits. ${buildSentenceBlock('SQLite persistence', 6)}</p>
    </div></body></html>`,
  },
  // 3. Documentation pages
  {
    id: 'ext-docs-01',
    category: 'documentation',
    url: 'https://fixture.originzero.test/docs/retrieve-api',
    expectExtractable: true,
    expectedTitle: 'Retrieve API Reference',
    expectedHasDescription: true,
    expectedMustInclude: ['balanced', 'lowest_cost'],
    expectedWordCount: 120,
    html: `<!doctype html><html lang="en"><head>
      <title>Retrieve API Reference</title>
      <meta name="description" content="Unified retrieval endpoint supporting tiered caching and conditional revalidation.">
    </head><body>${makeNavMenu(18)}
      <aside class="sidebar"><a href="/docs/a">Intro</a><a href="/docs/b">Auth</a><a href="/docs/c">Caching</a><a href="/docs/d">Policies</a></aside>
      <main>
        <h1>Retrieve API Reference</h1>
        <p>Send a POST request to retrieve normalized Markdown using <code>balanced</code> or <code>lowest_cost</code> policy modes.</p>
        <table><thead><tr><th>Field</th><th>Type</th><th>Description</th></tr></thead>
        <tbody><tr><td>url</td><td>string</td><td>Public HTTP or HTTPS target URL.</td></tr>
        <tr><td>policy</td><td>string</td><td>Routing mode controlling freshness and escalation.</td></tr></tbody></table>
        <p>${buildSentenceBlock('Policy evaluation', 4)}</p>
      </main>${makeFooter()}</body></html>`,
  },
  {
    id: 'ext-docs-02',
    category: 'documentation',
    url: 'https://fixture.originzero.test/docs/cache-headers',
    expectExtractable: true,
    expectedTitle: 'HTTP Conditional Caching Guide',
    expectedHasDescription: true,
    expectedMustInclude: ['ETag', 'max-age=0'],
    expectedWordCount: 110,
    html: `<!doctype html><html lang="en"><head>
      <title>HTTP Conditional Caching Guide</title>
      <meta name="description" content="How conditional ETag and max-age=0 directives behave during 304 revalidation.">
    </head><body>${makeNavMenu(15)}
      <div class="doc-content">
        <h1>HTTP Conditional Caching Guide</h1>
        <p>When an origin responds with HTTP 304 and an ETag plus max-age=0, cached entries remain stored for conditional checks without serving stale hits as fresh.</p>
        <p>${buildSentenceBlock('Conditional caching', 5)}</p>
      </div></body></html>`,
  },
  // 4. Product pages (often tricky for Readability because of cards/specs!)
  {
    id: 'ext-prod-01',
    category: 'product',
    url: 'https://fixture.originzero.test/products/oscilloscope-m4',
    expectExtractable: true,
    expectedTitle: 'PrecisionBench M4 Digital Oscilloscope',
    expectedHasDescription: true,
    expectedMustInclude: ['500 MHz', '12-bit'],
    expectedWordCount: 95,
    html: `<!doctype html><html lang="en"><head>
      <title>PrecisionBench M4 Digital Oscilloscope</title>
      <meta name="description" content="Four-channel 500 MHz mixed-domain oscilloscope with 12-bit vertical resolution.">
    </head><body>${makeNavMenu(20)}
      <section class="pdp">
        <h1>PrecisionBench M4 Digital Oscilloscope</h1>
        <div class="price">$1,890.00 · In Stock</div>
        <div class="summary"><p>The PrecisionBench M4 delivers 500 MHz analog bandwidth and true 12-bit vertical resolution for low-noise power rail debugging and embedded bus decoding.</p></div>
        <table><tr><th>Bandwidth</th><td>500 MHz</td></tr><tr><th>Sample Rate</th><td>4 GSa/s</td></tr><tr><th>Memory Depth</th><td>250 Mpts</td></tr><tr><th>Channels</th><td>4 analog + 16 digital</td></tr></table>
        <div class="details"><p>Includes four passive probes, factory calibration certificate, USB-C instrument interface, and fanless acoustic operation under twenty-eight decibels.</p></div>
      </section>${makeFooter()}</body></html>`,
  },
  {
    id: 'ext-prod-02',
    category: 'product',
    url: 'https://fixture.originzero.test/products/thermal-sensor',
    expectExtractable: true,
    expectedTitle: 'AeroSense TS-200 Industrial Thermal Node',
    expectedHasDescription: true,
    expectedMustInclude: ['IP67', 'Modbus'],
    expectedWordCount: 85,
    html: `<!doctype html><html lang="en"><head>
      <title>AeroSense TS-200 Industrial Thermal Node</title>
      <meta name="description" content="Weatherproof IP67 industrial temperature telemetry sensor supporting Modbus RTU.">
    </head><body>${makeNavMenu(16)}
      <div class="card">
        <span class="badge">Industrial IoT</span>
        <h1>AeroSense TS-200 Industrial Thermal Node</h1>
        <div class="spec-grid">
          <div class="spec"><span>Enclosure:</span> IP67 anodized aluminum rated from -40C to +85C.</div>
          <div class="spec"><span>Protocol:</span> Isolated RS-485 Modbus RTU and optional LoRaWAN uplink.</div>
          <div class="spec"><span>Accuracy:</span> Calibrated platinum RTD probe accurate within 0.05 degrees Celsius across full range.</div>
          <div class="spec"><span>Power:</span> Dual 24V DC terminal or five-year field-replaceable lithium cell.</div>
        </div>
      </div>${makeFooter()}</body></html>`,
  },
  // 5. Long-form editorial
  {
    id: 'ext-long-01',
    category: 'long_form_editorial',
    url: 'https://fixture.originzero.test/essays/web-architecture',
    expectExtractable: true,
    expectedTitle: 'The Quiet Return of Semantic Web Protocols',
    expectedAuthor: 'Clara Lindqvist',
    expectedHasDescription: true,
    expectedMustInclude: ['syndication', 'structured'],
    expectedWordCount: 420,
    html: `<!doctype html><html lang="en"><head>
      <title>The Quiet Return of Semantic Web Protocols</title>
      <meta name="description" content="How syndication feeds, JSON-LD, and conditional HTTP cut retrieval compute by an order of magnitude.">
      <meta name="author" content="Clara Lindqvist">
    </head><body>${makeNavMenu(8)}
      <article>
        <h1>The Quiet Return of Semantic Web Protocols</h1>
        <p>For a decade, web scrapers treated headless browsers as the default hammer for every URL. Yet native syndication feeds and structured markup remained quietly available across millions of origins.</p>
        <h2>Part I: Bandwidth and Compute Waste</h2>
        <p>${buildSentenceBlock('Browser execution overhead', 12)}</p>
        <h2>Part II: Declarative Discovery</h2>
        <p>${buildSentenceBlock('Origin capability discovery', 12)}</p>
        <h2>Part III: Measuring Honest Trade-offs</h2>
        <p>${buildSentenceBlock('Empirical benchmark rigor', 6)}</p>
      </article>${makeFooter()}</body></html>`,
  },
  {
    id: 'ext-long-02',
    category: 'long_form_editorial',
    url: 'https://fixture.originzero.test/essays/maritime-cables',
    expectExtractable: true,
    expectedTitle: 'Mapping Subsea Fiber Repair Fleets in the North Atlantic',
    expectedAuthor: 'Henrik Solberg',
    expectedHasDescription: true,
    expectedMustInclude: ['repeater', 'cableship'],
    expectedWordCount: 380,
    html: `<!doctype html><html lang="en"><head>
      <title>Mapping Subsea Fiber Repair Fleets in the North Atlantic</title>
      <meta name="description" content="Inside the logistics of locating and splicing deep-ocean optical repeaters.">
      <meta name="author" content="Henrik Solberg">
    </head><body><article>
      <h1>Mapping Subsea Fiber Repair Fleets in the North Atlantic</h1>
      <p>When a deep-sea fault interrupts an optical repeater four kilometers below the surface, a dedicated cableship departs standby port within twenty-four hours.</p>
      <p>${buildSentenceBlock('Optical time-domain reflectometry', 14)}</p>
      <p>${buildSentenceBlock('Maritime splicing crews', 13)}</p>
    </article></body></html>`,
  },
  // 6. Navigation-heavy layouts (high boilerplate, nested divs where Readability often degrades!)
  {
    id: 'ext-nav-01',
    category: 'nav_heavy',
    url: 'https://fixture.originzero.test/portal/advisory-42',
    expectExtractable: true,
    expectedTitle: 'Security Advisory 2026-42: TLS Certificate Validation',
    expectedHasDescription: true,
    expectedMustInclude: ['certificate chain', 'patched release'],
    boilerplateTokens: ['NAV_TOKEN_1', 'NAV_TOKEN_45', 'FOOTER_BOILERPLATE_COOKIE'],
    expectedWordCount: 75,
    html: `<!doctype html><html lang="en"><head>
      <title>Security Advisory 2026-42: TLS Certificate Validation</title>
      <meta name="description" content="Upgrade transport libraries to patch certificate chain handling.">
    </head><body>
      ${makeNavMenu(65)}
      <div class="mega-promo"><a href="/a">Buy Now</a> <a href="/b">Trending</a> <a href="/c">Alerts</a></div>
      <div class="sidebar-left">${makeNavMenu(30)}</div>
      <div class="content-box">
        <h1>Security Advisory 2026-42: TLS Certificate Validation</h1>
        <p>Operators should upgrade to the patched release immediately to address improper certificate chain verification in specific mutual-TLS configurations.</p>
        <p>The issue only impacts services exposing direct server listeners. Outbound clients and browser builds remain unaffected after applying the lockfile override.</p>
        <p>Verification requires running the automated dependency audit and confirming zero remaining high-severity findings.</p>
      </div>
      <div class="related-links">${makeNavMenu(25)}</div>
      ${makeFooter()}
    </body></html>`,
  },
  {
    id: 'ext-nav-02',
    category: 'nav_heavy',
    url: 'https://fixture.originzero.test/portal/release-note',
    expectExtractable: true,
    expectedTitle: 'Release Note v2.6: Offline HTML Rescue',
    expectedMustInclude: ['borderline', 'Trafilatura'],
    boilerplateTokens: ['NAV_TOKEN_1', 'NAV_TOKEN_40', 'FOOTER_BOILERPLATE_COOKIE'],
    expectedWordCount: 68,
    html: `<!doctype html><html lang="en"><head>
      <title>Release Note v2.6: Offline HTML Rescue</title>
    </head><body>
      ${makeNavMenu(80)}
      <div class="wrapper"><div class="inner">
        <h2>Release Note v2.6: Offline HTML Rescue</h2>
        <div><span>Published 2026-12-06</span></div>
        <div class="body-copy">
          <p>This update adds an optional offline Trafilatura rescue adapter for borderline pages where primary extraction yields low density or flat text.</p>
          <p>High-scoring native extractions skip the secondary stage completely so average latency remains unaffected for ordinary documents.</p>
        </div>
      </div></div>
      <div class="promo-strip">${makeNavMenu(40)}</div>
      ${makeFooter()}
    </body></html>`,
  },
  // 7. Little or no extractable content
  {
    id: 'ext-low-01',
    category: 'low_content',
    url: 'https://fixture.originzero.test/stub/coming-soon',
    expectExtractable: false,
    expectedTitle: 'Coming Soon',
    html: `<!doctype html><html><head><title>Coming Soon</title></head><body><div class="splash"><img src="/logo.png" alt="Logo"><p>Coming soon.</p></div></body></html>`,
  },
  {
    id: 'ext-low-02',
    category: 'low_content',
    url: 'https://fixture.originzero.test/stub/icons-only',
    expectExtractable: false,
    expectedTitle: 'Status Indicator',
    html: `<!doctype html><html><head><title>Status Indicator</title></head><body><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg><button aria-label="Menu"></button></body></html>`,
  },
  // 8. Malformed HTML
  {
    id: 'ext-mal-01',
    category: 'malformed_html',
    url: 'https://fixture.originzero.test/legacy/broken-tags',
    expectExtractable: true,
    expectedTitle: 'Legacy Firmware Changelog',
    expectedMustInclude: ['watchdog timer', 'CRC32'],
    expectedWordCount: 72,
    html: `<html><head><title>Legacy Firmware Changelog</title><body><div class="outer"><p><b>Revision 4.18 fixes a race condition in the hardware watchdog timer during brownout recovery.<p>Flash memory sectors now validate CRC32 checksums prior to mounting configuration blocks.<div><p>${buildSentenceBlock('Firmware integrity', 3)}</div>`,
  },
  {
    id: 'ext-mal-02',
    category: 'malformed_html',
    url: 'https://fixture.originzero.test/legacy/stray-markup',
    expectExtractable: true,
    expectedTitle: 'Archived Memo 1999',
    expectedMustInclude: ['packet scheduler', 'congestion'],
    expectedWordCount: 60,
    html: `<!DOCTYPE><<title>Archived Memo 1999</title><main><h1>Archived Memo 1999<p>The packet scheduler prioritizes interactive control frames ahead of bulk transfers whenever link congestion exceeds eighty percent.<p>Field measurements showed queueing delay dropped by half under sustained bursts.</main></html`,
  },
  // 9. Empty HTML
  {
    id: 'ext-empty-01',
    category: 'empty_html',
    url: 'https://fixture.originzero.test/empty/zero',
    expectExtractable: false,
    html: '',
  },
  {
    id: 'ext-empty-02',
    category: 'empty_html',
    url: 'https://fixture.originzero.test/empty/whitespace',
    expectExtractable: false,
    html: '<!doctype html><html><head></head><body>   \n\t  </body></html>',
  },
  // 10. JS-rendered HTML snapshots (post-hydration DOM capture)
  {
    id: 'ext-js-01',
    category: 'js_rendered_snapshot',
    url: 'https://fixture.originzero.test/app/metrics-report',
    expectExtractable: true,
    expectedTitle: 'Quarterly Retrieval Compute Report',
    expectedHasDescription: true,
    expectedMustInclude: ['browser avoidance', '88.6%'],
    expectedWordCount: 115,
    html: `<!doctype html><html lang="en"><head>
      <title>Quarterly Retrieval Compute Report</title>
      <meta name="description" content="Hydrated SPA summary of cache hit ratios and browser avoidance savings.">
    </head><body><div id="__next" data-hydrated="true"><div class="app-shell">
      <nav>Dashboard | Reports | Keys | Settings</nav>
      <section role="main">
        <h1>Quarterly Retrieval Compute Report</h1>
        <p>Across the audited workload, browser avoidance reached 88.6% by resolving syndication feeds and semantic HTML without spinning up Chromium contexts.</p>
        <p>${buildSentenceBlock('Hydrated analytics view', 5)}</p>
      </section>
    </div></div><script id="__NEXT_DATA__" type="application/json">{"page":"/metrics","buildId":"123"}</script></body></html>`,
  },
  {
    id: 'ext-js-02',
    category: 'js_rendered_snapshot',
    url: 'https://fixture.originzero.test/app/changelog',
    expectExtractable: true,
    expectedTitle: 'Console Changelog December 2026',
    expectedMustInclude: ['key revocation', 'recycling'],
    expectedWordCount: 95,
    html: `<!doctype html><html lang="en"><head><title>Console Changelog December 2026</title></head>
    <body><div id="root"><div class="layout">
      <h1>Console Changelog December 2026</h1>
      <div class="entry"><h2>Security Hardening</h2><p>Enforced tenant-owned API key revocation, admin-gated snapshot backups, and fail-closed internal extraction authentication.</p></div>
      <div class="entry"><h2>Browser Stability</h2><p>Added automatic browser process recycling, disconnect recovery listeners, and cumulative per-render byte limits across subresources.</p></div>
      <div class="entry"><h2>Cache Accuracy</h2><p>${buildSentenceBlock('Revalidation freshness', 3)}</p></div>
    </div></div></body></html>`,
  },
];

const PUBLIC_LIVE_URLS: Array<{id: string; category: string; url: string; expectedTitleHint: string}> = [
  {id: 'pub-01', category: 'reference', url: 'https://example.com/', expectedTitleHint: 'Example Domain'},
  {id: 'pub-02', category: 'encyclopedia', url: 'https://en.wikipedia.org/wiki/Web_crawler', expectedTitleHint: 'Web crawler'},
  {id: 'pub-03', category: 'encyclopedia', url: 'https://en.wikipedia.org/wiki/HTTP', expectedTitleHint: 'HTTP'},
  {id: 'pub-04', category: 'documentation', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/304', expectedTitleHint: '304'},
  {id: 'pub-05', category: 'documentation', url: 'https://www.ietf.org/rfc/rfc9110.txt', expectedTitleHint: ''},
  {id: 'pub-06', category: 'news', url: 'https://news.ycombinator.com/', expectedTitleHint: 'Hacker News'},
  {id: 'pub-07', category: 'blog', url: 'https://blog.cloudflare.com/', expectedTitleHint: 'Cloudflare'},
  {id: 'pub-08', category: 'documentation', url: 'https://nodejs.org/en/about', expectedTitleHint: 'Node.js'},
  {id: 'pub-09', category: 'docs_spec', url: 'https://www.python.org/about/', expectedTitleHint: 'Python'},
  {id: 'pub-10', category: 'repository', url: 'https://httpbin.org/html', expectedTitleHint: 'Herman Melville'},
];

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2));
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function waitForHealth(url: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Python uvicorn did not become healthy within ${timeoutMs}ms`);
}

function readProcessRssMb(pid: number | undefined): number | null {
  if (!pid) return null;
  try {
    const statusTxt = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = statusTxt.match(/^VmRSS:\s+(\d+)\s+kB/m);
    return m ? Number((Number(m[1]) / 1024).toFixed(1)) : null;
  } catch {
    return null;
  }
}

async function main() {
  const benchmarkId = `extbm_${crypto.randomUUID().slice(0, 12)}`;
  const token = crypto.randomBytes(24).toString('hex');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const venvPython = path.resolve(process.cwd(), 'venv/bin/python');

  const pyProc: ChildProcess = spawn(
    venvPython,
    ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'error'],
    {
      cwd: path.resolve(process.cwd(), 'python-engine'),
      env: {
        ...process.env,
        PYTHON_SERVICE_TOKEN: token,
        PYTHON_MAX_HTML_BYTES: String(2 * 1024 * 1024),
      },
      stdio: 'ignore',
    }
  );

  try {
    await waitForHealth(baseUrl);
    const rssBeforeMb = readProcessRssMb(pyProc.pid);
    const nodeHeapBeforeMb = Number((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1));

    const pyClient = new PythonServiceClient({
      serviceUrl: baseUrl,
      token,
      enabled: true,
      maxHtmlBytes: 2 * 1024 * 1024,
    });
    const healthy = await pyClient.checkHealth(true);
    if (!healthy) throw new Error('PythonServiceClient health check failed');

    const nativeAdapter = new NativeReadabilityAdapter();
    const trafAdapter = new TrafilaturaRescueAdapter(pyClient, {timeoutMs: 5000, maxConcurrency: 4});

    // Warm up one trivial call so one-time lxml/regex init isn't mixed unfairly into p95? No — report real observed times including cold start separately!
    const controlledResults: Array<Record<string, unknown>> = [];
    const natTimes: number[] = [];
    const trafTimes: number[] = [];
    const hybTimes: number[] = [];
    let hybRescueInvoked = 0;
    let hybRescueSelected = 0;

    for (const c of CONTROLLED_CASES) {
      const htmlBytes = Buffer.byteLength(c.html, 'utf8');

      // A. Native Readability
      const t0 = performance.now();
      const natOut = await nativeAdapter.extract({html: c.html, finalUrl: c.url, contentType: 'text/html'});
      const natMs = Number((performance.now() - t0).toFixed(2));
      const natExt = natOut.extraction!;
      const natQ = evaluateContentQuality(natExt, 200);
      natTimes.push(natMs);

      // B. Trafilatura (always run on identical HTML for A/B comparison)
      const t1 = performance.now();
      const trafOut = await trafAdapter.extract({
        html: c.html,
        finalUrl: c.url,
        contentType: 'text/html',
        baseline: natExt,
      });
      const trafMs = Number((performance.now() - t1).toFixed(2));
      const trafExt = trafOut.ok && trafOut.extraction ? trafOut.extraction : null;
      const trafQ = trafExt ? evaluateContentQuality(trafExt, 200) : null;
      trafTimes.push(trafMs);

      // C. Hybrid (real Phase 2.6 rescue gating)
      const elig = shouldAttemptExtractionRescue({
        extraction: natExt,
        quality: natQ,
        httpStatus: 200,
        contentType: 'text/html',
        rawHtmlBytes: htmlBytes,
        policy: 'balanced',
      });
      let hybSelected: 'native' | 'trafilatura' = 'native';
      let hybExt = natExt;
      let hybQ = natQ;
      let hybMs = natMs;
      if (elig.shouldRescue) {
        hybRescueInvoked += 1;
        hybMs = Number((natMs + trafMs).toFixed(2));
        if (trafExt) {
          const cmp = selectBetterExtraction({
            native: natExt,
            nativeQuality: natQ,
            candidate: trafExt,
            httpStatus: 200,
          });
          if (cmp.selected === 'candidate') {
            hybSelected = 'trafilatura';
            hybExt = cmp.extraction;
            hybQ = cmp.quality;
            hybRescueSelected += 1;
          }
        }
      }
      hybTimes.push(hybMs);

      const titleMatch = (got: string | undefined) => {
        if (!c.expectedTitle) return null;
        if (!got) return false;
        return got.toLowerCase().includes(c.expectedTitle.toLowerCase());
      };
      const mustHit = (md: string | undefined) => {
        if (!c.expectedMustInclude?.length) return null;
        const low = (md || '').toLowerCase();
        return c.expectedMustInclude.every((k) => low.includes(k.toLowerCase()));
      };
      const leakedBoilerplate = (md: string | undefined) => {
        if (!c.boilerplateTokens?.length) return 0;
        const txt = md || '';
        return c.boilerplateTokens.filter((tok) => txt.includes(tok)).length;
      };
      const wordAcc = (got: number) => {
        if (!c.expectedWordCount) return null;
        const diff = Math.abs(got - c.expectedWordCount);
        return Number(Math.max(0, 1 - diff / c.expectedWordCount).toFixed(3));
      };
      const metaOk = (ext: typeof natExt | null) => {
        if (!c.expectExtractable) return null;
        if (!ext) return false;
        const authorOk = c.expectedAuthor
          ? Boolean(ext.author && ext.author.toLowerCase().includes(c.expectedAuthor.toLowerCase()))
          : true;
        const descOk = c.expectedHasDescription ? ext.description.length > 10 : true;
        return authorOk && descOk;
      };

      controlledResults.push({
        id: c.id,
        category: c.category,
        expectExtractable: c.expectExtractable,
        htmlBytes,
        native: {
          ok: natOut.ok,
          fallback: natExt.extractionFallback,
          score: natQ.score,
          sufficient: natQ.sufficient,
          words: natExt.wordCount,
          ms: natMs,
          titleMatch: titleMatch(natExt.title),
          metaOk: metaOk(natExt),
          mustHit: mustHit(natExt.markdown),
          boilerplateLeaks: leakedBoilerplate(natExt.markdown),
          wordAcc: wordAcc(natExt.wordCount),
        },
        trafilatura: {
          ok: trafOut.ok,
          errorCode: trafOut.errorCode || null,
          score: trafQ?.score ?? 0,
          sufficient: trafQ?.sufficient ?? false,
          words: trafExt?.wordCount ?? 0,
          ms: trafMs,
          titleMatch: titleMatch(trafExt?.title),
          metaOk: metaOk(trafExt),
          mustHit: mustHit(trafExt?.markdown),
          boilerplateLeaks: leakedBoilerplate(trafExt?.markdown),
          wordAcc: wordAcc(trafExt?.wordCount ?? 0),
          publishedDate: trafOut.publishedDate ?? null,
        },
        hybrid: {
          rescueTriggered: elig.shouldRescue,
          rescueReason: elig.reason,
          selected: hybSelected,
          score: hybQ.score,
          sufficient: hybQ.sufficient,
          words: hybExt.wordCount,
          ms: hybMs,
          titleMatch: titleMatch(hybExt.title),
          metaOk: metaOk(hybExt),
          mustHit: mustHit(hybExt.markdown),
          boilerplateLeaks: leakedBoilerplate(hybExt.markdown),
          wordAcc: wordAcc(hybExt.wordCount),
        },
      });
    }

    const extractable = controlledResults.filter((r) => r.expectExtractable);
    const nonExtractable = controlledResults.filter((r) => !r.expectExtractable);

    const summarizeEngine = (key: 'native' | 'trafilatura' | 'hybrid', times: number[]) => {
      const okCount = extractable.filter((r) => {
        const e = r[key] as Record<string, unknown>;
        return key === 'hybrid' ? (e.words as number) > 0 : Boolean(e.ok);
      }).length;
      const suffCount = extractable.filter((r) => Boolean((r[key] as Record<string, unknown>).sufficient)).length;
      const falsePosEmpty = nonExtractable.filter((r) => Boolean((r[key] as Record<string, unknown>).sufficient)).length;
      const scores = extractable.map((r) => (r[key] as Record<string, number>).score);
      const tChecks = extractable.filter((r) => (r[key] as Record<string, unknown>).titleMatch !== null);
      const tPass = tChecks.filter((r) => (r[key] as Record<string, unknown>).titleMatch === true).length;
      const mChecks = extractable.filter((r) => (r[key] as Record<string, unknown>).metaOk !== null);
      const mPass = mChecks.filter((r) => (r[key] as Record<string, unknown>).metaOk === true).length;
      const kChecks = extractable.filter((r) => (r[key] as Record<string, unknown>).mustHit !== null);
      const kPass = kChecks.filter((r) => (r[key] as Record<string, unknown>).mustHit === true).length;
      const leaks = extractable.reduce((s, r) => s + ((r[key] as Record<string, number>).boilerplateLeaks || 0), 0);
      const wChecks = extractable
        .map((r) => (r[key] as Record<string, number | null>).wordAcc)
        .filter((x): x is number => typeof x === 'number');
      return {
        extractableSamples: extractable.length,
        extractionSuccessCount: okCount,
        extractionSuccessRatePct: Number(((okCount / extractable.length) * 100).toFixed(1)),
        failureRatePct: Number((((extractable.length - okCount) / extractable.length) * 100).toFixed(1)),
        edgeSufficientCount: suffCount,
        nonExtractableFalsePositives: falsePosEmpty,
        avgQualityScore: avg(scores),
        titleAccuracyPct: Number(((tPass / Math.max(1, tChecks.length)) * 100).toFixed(1)),
        metadataAccuracyPct: Number(((mPass / Math.max(1, mChecks.length)) * 100).toFixed(1)),
        keyContentAccuracyPct: Number(((kPass / Math.max(1, kChecks.length)) * 100).toFixed(1)),
        avgWordCountAccuracy: wChecks.length ? avg(wChecks) : null,
        totalBoilerplateTokenLeaks: leaks,
        avgMs: avg(times),
        p50Ms: percentile(times, 50),
        p95Ms: percentile(times, 95),
      };
    };

    // Real Public-Live URLs (fetched ONCE via Node executeLiteHttp, identical HTML passed to both engines)
    const publicAccessible: Array<Record<string, unknown>> = [];
    const publicInaccessible: Array<Record<string, unknown>> = [];
    const pubNatTimes: number[] = [];
    const pubTrafTimes: number[] = [];
    let pubRescueTriggered = 0;
    let pubRescueSelected = 0;

    for (const p of PUBLIC_LIVE_URLS) {
      try {
        const fetched = await executeLiteHttp(p.url, {
          timeoutMs: 6500,
          maxBytes: 2 * 1024 * 1024,
          retainRawHtml: true,
        });
        if (fetched.httpStatus >= 400 || !fetched.rawHtml || !fetched.contentType.includes('html')) {
          publicInaccessible.push({
            id: p.id,
            url: p.url,
            httpStatus: fetched.httpStatus,
            contentType: fetched.contentType,
            reason:
              fetched.httpStatus >= 400
                ? `HTTP ${fetched.httpStatus}`
                : `Non-HTML content (${fetched.contentType.split(';')[0]})`,
          });
          continue;
        }
        const html = fetched.rawHtml;
        const htmlBytes = Buffer.byteLength(html, 'utf8');

        const t0 = performance.now();
        const natOut = await nativeAdapter.extract({html, finalUrl: fetched.finalUrl, contentType: fetched.contentType});
        const natMs = Number((performance.now() - t0).toFixed(2));
        const natExt = natOut.extraction!;
        const natQ = evaluateContentQuality(natExt, fetched.httpStatus);
        pubNatTimes.push(natMs);

        const t1 = performance.now();
        const trafOut = await trafAdapter.extract({
          html,
          finalUrl: fetched.finalUrl,
          contentType: fetched.contentType,
          baseline: natExt,
        });
        const trafMs = Number((performance.now() - t1).toFixed(2));
        const trafExt = trafOut.ok && trafOut.extraction ? trafOut.extraction : null;
        const trafQ = trafExt ? evaluateContentQuality(trafExt, fetched.httpStatus) : null;
        pubTrafTimes.push(trafMs);

        const elig = shouldAttemptExtractionRescue({
          extraction: natExt,
          quality: natQ,
          httpStatus: fetched.httpStatus,
          contentType: fetched.contentType,
          rawHtmlBytes: htmlBytes,
          policy: 'balanced',
        });
        let hybSelected = 'native';
        if (elig.shouldRescue) {
          pubRescueTriggered += 1;
          if (trafExt) {
            const cmp = selectBetterExtraction({
              native: natExt,
              nativeQuality: natQ,
              candidate: trafExt,
              httpStatus: fetched.httpStatus,
            });
            if (cmp.selected === 'candidate') {
              hybSelected = 'trafilatura';
              pubRescueSelected += 1;
            }
          }
        }

        publicAccessible.push({
          id: p.id,
          category: p.category,
          url: fetched.finalUrl,
          htmlBytes,
          native: {
            score: natQ.score,
            sufficient: natQ.sufficient,
            words: natExt.wordCount,
            fallback: natExt.extractionFallback,
            titleOk: p.expectedTitleHint
              ? natExt.title.toLowerCase().includes(p.expectedTitleHint.toLowerCase())
              : true,
            ms: natMs,
          },
          trafilatura: {
            ok: trafOut.ok,
            score: trafQ?.score ?? 0,
            sufficient: trafQ?.sufficient ?? false,
            words: trafExt?.wordCount ?? 0,
            titleOk: p.expectedTitleHint
              ? Boolean(trafExt?.title.toLowerCase().includes(p.expectedTitleHint.toLowerCase()))
              : true,
            ms: trafMs,
          },
          rescueTriggered: elig.shouldRescue,
          rescueReason: elig.reason,
          hybridSelected: hybSelected,
        });
      } catch (err) {
        publicInaccessible.push({
          id: p.id,
          url: p.url,
          reason: err instanceof Error ? err.message : 'Fetch error',
        });
      }
    }

    const rssAfterMb = readProcessRssMb(pyProc.pid);
    const nodeHeapAfterMb = Number((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1));

    const summary = {
      benchmarkId,
      timestamp: new Date().toISOString(),
      pythonService: {
        mode: 'live_local_uvicorn',
        endpoint: '/v1/extract-html',
        engines: pyClient.getStatus().availableEngines,
        rssBeforeMb,
        rssAfterMb,
      },
      nodeMemory: {
        heapBeforeMb: nodeHeapBeforeMb,
        heapAfterMb: nodeHeapAfterMb,
      },
      controlledCorpus: {
        totalSamples: CONTROLLED_CASES.length,
        extractableSamples: extractable.length,
        nonExtractableSamples: nonExtractable.length,
        categories: 10,
        native: summarizeEngine('native', natTimes),
        trafilatura: summarizeEngine('trafilatura', trafTimes),
        hybrid: {
          ...summarizeEngine('hybrid', hybTimes),
          rescueInvokedCount: hybRescueInvoked,
          rescueSelectedCount: hybRescueSelected,
        },
        cases: controlledResults,
      },
      publicLiveCorpus: {
        attemptedUrls: PUBLIC_LIVE_URLS.length,
        accessibleHtmlCount: publicAccessible.length,
        inaccessibleOrNonHtmlCount: publicInaccessible.length,
        nativeAvgScore: avg(publicAccessible.map((r) => (r.native as {score: number}).score)),
        trafilaturaAvgScore: avg(publicAccessible.map((r) => (r.trafilatura as {score: number}).score)),
        nativeAvgMs: avg(pubNatTimes),
        nativeP50Ms: percentile(pubNatTimes, 50),
        nativeP95Ms: percentile(pubNatTimes, 95),
        trafilaturaAvgMs: avg(pubTrafTimes),
        trafilaturaP50Ms: percentile(pubTrafTimes, 50),
        trafilaturaP95Ms: percentile(pubTrafTimes, 95),
        rescueTriggeredCount: pubRescueTriggered,
        rescueSelectedCount: pubRescueSelected,
        accessible: publicAccessible,
        inaccessible: publicInaccessible,
      },
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    pyProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    if (!pyProc.killed) pyProc.kill('SIGKILL');
  }
}

void main().catch((err) => {
  console.error('Extraction benchmark failed:', err);
  process.exit(1);
});
