import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net, {type AddressInfo} from 'node:net';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test, {after, before} from 'node:test';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {evaluateContentQuality} from '../server/layers/edge.ts';
import {
  NativeReadabilityAdapter,
  selectBetterExtraction,
  shouldAttemptExtractionRescue,
  TrafilaturaRescueAdapter,
  type HtmlExtractorAdapter,
} from '../server/layers/extractorAdapter.ts';
import {extractFromHtml} from '../server/layers/lite.ts';
import {DisabledBrowserRenderer} from '../server/layers/live.ts';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import {PythonServiceClient} from '../server/python/pythonClient.ts';
import {SsrfBlockedError} from '../server/security/ssrf.ts';

const PY_TOKEN = crypto.randomBytes(18).toString('hex');
let pyProc: ChildProcess | null = null;
let pyPort = 0;
let pyBaseUrl = '';
let pyAvailable = false;

let originServer: http.Server;
let originBaseUrl = '';

const HIGH_QUALITY_HTML = `<!doctype html><html lang="en"><head>
  <title>High Quality Native Article</title>
  <meta name="description" content="Substantive editorial content extracted cleanly by native Readability.">
  <meta name="author" content="Jane Doe">
</head><body><article>
  <h1>High Quality Native Article</h1>
  <h2>Overview</h2>
  <p>${'Native Readability and Turndown handle well-structured editorial documents cleanly with high text density and zero secondary overhead. '.repeat(20)}</p>
</article></body></html>`;

const NAV_LINKS = Array.from({length: 75}, (_, i) => `<a href="/nav-${i}">MENU_NOISE_${i}</a>`).join(' | ');
const BORDERLINE_NAV_HEAVY_HTML = `<!doctype html><html lang="en"><head>
  <title>Advisory 2026-99</title>
</head><body>
  <header><nav>${NAV_LINKS}</nav></header>
  <div class="sidebar">${NAV_LINKS}</div>
  <div class="notice-body">
    <h1>Advisory 2026-99</h1>
    <p>Operators should rotate internal service tokens quarterly and enforce constant-time comparison across microservices.</p>
    <p>All outbound retrieval requests remain pinned inside the Node layer so downstream parsers never touch the public internet.</p>
    <p>Verified deployments confirm zero bypass paths and intact tenant caching partitions across restarts.</p>
  </div>
  <footer><p>COOKIE_BANNER_FOOTER Privacy Terms Sitemap All Rights Reserved 2026.</p></footer>
</body></html>`;

const EMPTY_HTML = '';
const HUGE_HTML = `<!doctype html><html><head><title>Huge</title></head><body><p>${'A'.repeat(2_200_000)}</p></body></html>`;

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

async function waitForHealth(url: string, timeoutMs = 15000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

before(async () => {
  originServer = http.createServer((req, res) => {
    const p = (req.url || '/').split('?')[0];
    if (p === '/high-quality') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60'});
      res.end(HIGH_QUALITY_HTML);
      return;
    }
    if (p === '/borderline') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(BORDERLINE_NAV_HEAVY_HTML);
      return;
    }
    if (p === '/empty') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(EMPTY_HTML);
      return;
    }
    if (p === '/forbidden') {
      res.writeHead(403, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<html><head><title>Access Denied</title></head><body>Forbidden</body></html>');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  await new Promise<void>((resolve) => {
    originServer.listen(0, '127.0.0.1', () => {
      originBaseUrl = `http://127.0.0.1:${(originServer.address() as AddressInfo).port}`;
      resolve();
    });
  });

  // Launch REAL isolated Python FastAPI/Uvicorn service from ./venv when available
  const venvPy = path.resolve(process.cwd(), 'venv/bin/python');
  if (fs.existsSync(venvPy)) {
    pyPort = await getFreePort();
    pyBaseUrl = `http://127.0.0.1:${pyPort}`;
    pyProc = spawn(
      venvPy,
      ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(pyPort), '--log-level', 'error'],
      {
        cwd: path.resolve(process.cwd(), 'python-engine'),
        env: {
          ...process.env,
          PYTHON_SERVICE_TOKEN: PY_TOKEN,
          PYTHON_ALLOW_LOOPBACK_URLS: 'true',
          PYTHON_MAX_HTML_BYTES: String(2 * 1024 * 1024),
        },
        stdio: 'ignore',
      }
    );
    pyAvailable = await waitForHealth(pyBaseUrl);
  }
});

after(async () => {
  originServer.closeAllConnections?.();
  await new Promise<void>((resolve) => originServer.close(() => resolve()));
  if (pyProc) {
    pyProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 150));
    if (!pyProc.killed) pyProc.kill('SIGKILL');
  }
});

function makeConfig() {
  return loadOriginZeroConfig({
    ...process.env,
    NODE_ENV: 'test',
    BROWSER_SERVICE_ENABLED: 'false',
    PYTHON_SERVICE_ENABLED: 'false',
  });
}

test('1. Native extraction succeeds without Python enabled', async () => {
  const engine = new IntelligenceEngine({
    config: makeConfig(),
    browserRenderer: new DisabledBrowserRenderer(),
  });
  try {
    assert.equal(engine.extractionRescue.isAvailable(), false);
    const res = await engine.retrieve({
      tenantId: 'tenant:p26-native',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/high-quality`,
      policy: 'balanced',
      allowBrowser: false,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(res.decision.resultStatus, 'success');
    assert.equal(res.selectedLayer, 'lite_http');
    assert.ok(res.qualityScore >= 75);
    assert.ok(res.markdown.includes('High Quality Native Article'));
    // Public API contract must not leak Python implementation fields
    assert.equal('pythonEngine' in res.structuredJson, false);
  } finally {
    await engine.close();
  }
});

test('2. High-quality native extraction does NOT invoke secondary rescue adapter', async () => {
  let rescueCalls = 0;
  const spyAdapter: HtmlExtractorAdapter = {
    name: 'spy',
    isAvailable: () => true,
    async extract() {
      rescueCalls += 1;
      return {ok: false, extractionMethod: 'secondary_extractor', durationMs: 1};
    },
  };
  const engine = new IntelligenceEngine({
    config: makeConfig(),
    browserRenderer: new DisabledBrowserRenderer(),
    extractionRescue: spyAdapter,
  });
  try {
    const res = await engine.retrieve({
      tenantId: 'tenant:p26-skip-high',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/high-quality`,
      policy: 'balanced',
      allowBrowser: false,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(res.decision.resultStatus, 'success');
    assert.equal(rescueCalls, 0, 'Secondary extractor must not be invoked on high-quality native extraction');
  } finally {
    await engine.close();
  }
});

test('3 & 4. REAL live Node->Python Uvicorn/Trafilatura rescues borderline nav-heavy HTML without leaking internal details', async (t) => {
  if (!pyAvailable) {
    t.skip('Live ./venv Python service not available');
    return;
  }

  const client = new PythonServiceClient({
    serviceUrl: pyBaseUrl,
    token: PY_TOKEN,
    enabled: true,
  });
  const rescue = new TrafilaturaRescueAdapter(client, {timeoutMs: 4000, maxConcurrency: 2});

  const engine = new IntelligenceEngine({
    config: makeConfig(),
    browserRenderer: new DisabledBrowserRenderer(),
    extractionRescue: rescue,
  });
  try {
    const res = await engine.retrieve({
      tenantId: 'tenant:p26-live-py',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/borderline`,
      policy: 'balanced',
      allowBrowser: false,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(res.decision.resultStatus, 'success');
    assert.equal(res.selectedLayer, 'lite_http');
    const rescueStep = res.steps.find((s) => s.stage === 'EDGE Secondary Extraction Rescue');
    assert.ok(rescueStep, 'Expected secondary extraction rescue trace step to execute on borderline HTML');
    assert.ok(res.markdown.includes('rotate internal service tokens'));
    // Public API contract must remain clean & not expose Python internals or tokens
    const serialized = JSON.stringify(res);
    assert.equal(serialized.includes(PY_TOKEN), false);
    assert.equal(serialized.includes(pyBaseUrl), false);
    assert.equal('pythonEngine' in res.structuredJson, false);
    assert.equal('rawHtml' in res, false);
    assert.equal('extractionFallback' in res.structuredJson, false);
  } finally {
    await engine.close();
  }
});

test('5. Trafilatura returning empty content does not create false success or overwrite native content', async () => {
  const nativeExt = extractFromHtml(BORDERLINE_NAV_HEAVY_HTML, 'https://example.com/advisory');
  const nativeQ = evaluateContentQuality(nativeExt, 200);
  const emptyCandidate = extractFromHtml('', 'https://example.com/advisory');

  const cmp = selectBetterExtraction({
    native: nativeExt,
    nativeQuality: nativeQ,
    candidate: emptyCandidate,
    httpStatus: 200,
  });
  assert.equal(cmp.selected, 'native');
  assert.equal(cmp.extraction.markdown, nativeExt.markdown);

  if (pyAvailable) {
    const client = new PythonServiceClient({serviceUrl: pyBaseUrl, token: PY_TOKEN, enabled: true});
    const rescue = new TrafilaturaRescueAdapter(client, {timeoutMs: 3000});
    const out = await rescue.extract({
      html: '<html><body>   </body></html>',
      finalUrl: 'https://example.com/empty',
      contentType: 'text/html',
    });
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, 'empty_output');
  }
});

test('6, 7 & 8. Python timeout, auth failure, and unreachable service all preserve native extraction gracefully', async () => {
  // Slow mock server to trigger deterministic timeout
  const slowServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'ok', service: 'originzero-python-engine', engines: ['trafilatura']}));
      return;
    }
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end('{}');
      }
    }, 1500);
  });
  await new Promise<void>((r) => slowServer.listen(0, '127.0.0.1', r));
  const slowPort = (slowServer.address() as AddressInfo).port;

  try {
    // 6. Timeout
    const timeoutClient = new PythonServiceClient({
      serviceUrl: `http://127.0.0.1:${slowPort}`,
      token: 'tok',
      enabled: true,
    });
    const timeoutEngine = new IntelligenceEngine({
      config: makeConfig(),
      browserRenderer: new DisabledBrowserRenderer(),
      extractionRescue: new TrafilaturaRescueAdapter(timeoutClient, {timeoutMs: 300}),
    });
    const resTimeout = await timeoutEngine.retrieve({
      tenantId: 'tenant:p26-timeout',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/borderline`,
      policy: 'balanced',
      allowBrowser: false,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(resTimeout.decision.resultStatus, 'success');
    assert.ok(resTimeout.markdown.includes('Advisory 2026-99'));
    await timeoutEngine.close();

    // 7. Auth failure against REAL Python Uvicorn server
    if (pyAvailable) {
      const badAuthClient = new PythonServiceClient({
        serviceUrl: pyBaseUrl,
        token: 'wrong-secret-token',
        enabled: true,
      });
      const authEngine = new IntelligenceEngine({
        config: makeConfig(),
        browserRenderer: new DisabledBrowserRenderer(),
        extractionRescue: new TrafilaturaRescueAdapter(badAuthClient, {timeoutMs: 2000}),
      });
      const resAuth = await authEngine.retrieve({
        tenantId: 'tenant:p26-badauth',
        tenantConcurrencyLimit: 4,
        url: `${originBaseUrl}/borderline`,
        policy: 'balanced',
        allowBrowser: false,
        ssrfOptions: {allowLoopbackForTests: true},
      });
      assert.equal(resAuth.decision.resultStatus, 'success');
      assert.ok(resAuth.markdown.includes('Advisory 2026-99'));
      await authEngine.close();
    }

    // 8. Unreachable service
    const deadClient = new PythonServiceClient({
      serviceUrl: 'http://127.0.0.1:59994',
      token: 'tok',
      enabled: true,
    });
    const deadEngine = new IntelligenceEngine({
      config: makeConfig(),
      browserRenderer: new DisabledBrowserRenderer(),
      extractionRescue: new TrafilaturaRescueAdapter(deadClient, {timeoutMs: 500}),
    });
    const resDead = await deadEngine.retrieve({
      tenantId: 'tenant:p26-dead',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/borderline`,
      policy: 'balanced',
      allowBrowser: false,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(resDead.decision.resultStatus, 'success');
    assert.ok(resDead.markdown.includes('Advisory 2026-99'));
    await deadEngine.close();
  } finally {
    slowServer.closeAllConnections?.();
    await new Promise<void>((r) => slowServer.close(() => r()));
  }
});

test('9. HTML above permitted 2 MB size limit is rejected by adapters and live Python service', async () => {
  const native = new NativeReadabilityAdapter(2 * 1024 * 1024);
  const natBig = await native.extract({html: HUGE_HTML, finalUrl: 'https://example.com/big', contentType: 'text/html'});
  assert.equal(natBig.ok, false);
  assert.equal(natBig.errorCode, 'payload_too_large');

  if (pyAvailable) {
    const client = new PythonServiceClient({serviceUrl: pyBaseUrl, token: PY_TOKEN, enabled: true});
    const rescue = new TrafilaturaRescueAdapter(client, {maxBytes: 2 * 1024 * 1024});
    const out = await rescue.extract({html: HUGE_HTML, finalUrl: 'https://example.com/big', contentType: 'text/html'});
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, 'payload_too_large');

    // Also verify server-side HTTP 413 enforcement directly
    const directRes = await fetch(`${pyBaseUrl}/v1/extract-html`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OriginZero-Python-Token': PY_TOKEN,
      },
      body: JSON.stringify({url: 'https://example.com/big', html: HUGE_HTML}),
    });
    assert.equal(directRes.status, 413);
  }
});

test('10 & 11. Python cannot fetch arbitrary URLs (HTTP 410) and production code has zero outbound HTTP client imports', async () => {
  const extractorsSrc = fs.readFileSync(path.join(process.cwd(), 'python-engine', 'extractors.py'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(process.cwd(), 'python-engine', 'main.py'), 'utf8');
  for (const mod of ['httpx', 'requests', 'urllib', 'aiohttp', 'socket']) {
    assert.equal(new RegExp(`\\b(import|from)\\s+${mod}\\b`).test(extractorsSrc), false, `extractors.py must not import ${mod}`);
    assert.equal(new RegExp(`\\b(import|from)\\s+${mod}\\b`).test(mainSrc), false, `main.py must not import ${mod}`);
  }
  assert.equal(extractorsSrc.includes('fetch_url'), false, 'must not call trafilatura.fetch_url');

  if (pyAvailable) {
    const health = await (await fetch(`${pyBaseUrl}/health`)).json() as {egress_enabled: boolean; mode: string};
    assert.equal(health.egress_enabled, false);
    assert.equal(health.mode, 'pure_html_extraction');

    const res = await fetch(`${pyBaseUrl}/v1/extract`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OriginZero-Python-Token': PY_TOKEN,
      },
      body: JSON.stringify({url: 'https://example.com'}),
    });
    assert.equal(res.status, 410);
  }
});

test('12, 13 & 14. Tenant isolation, SSRF protection, HTTP 403 respect, and GHOST caching remain intact', async () => {
  const engine = new IntelligenceEngine({
    config: makeConfig(),
    browserRenderer: new DisabledBrowserRenderer(),
  });
  try {
    // SSRF strictly blocked when allowLoopbackForTests is not passed
    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant:p26-ssrf',
          tenantConcurrencyLimit: 4,
          url: 'http://169.254.169.254/latest/meta-data/',
          policy: 'balanced',
        }),
      SsrfBlockedError
    );

    // Tenant A populates GHOST cache
    const a1 = await engine.retrieve({
      tenantId: 'tenant:p26-iso-a',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/high-quality`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(a1.cacheStatus, 'MISS');

    const a2 = await engine.retrieve({
      tenantId: 'tenant:p26-iso-a',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/high-quality`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(a2.cacheStatus, 'HIT');
    assert.equal(a2.selectedLayer, 'ghost_cache');

    // Tenant B MUST NOT receive Tenant A's cached entry
    const b1 = await engine.retrieve({
      tenantId: 'tenant:p26-iso-b',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/high-quality`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(b1.cacheStatus, 'MISS');

    // HTTP 403 respected as access_restricted (rescue ineligible)
    const forb = await engine.retrieve({
      tenantId: 'tenant:p26-403',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/forbidden`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(forb.httpStatus, 403);
    assert.equal(forb.decision.resultStatus, 'access_restricted');

    // Empty 200 stays failed and never triggers rescue
    const emptyRes = await engine.retrieve({
      tenantId: 'tenant:p26-empty',
      tenantConcurrencyLimit: 4,
      url: `${originBaseUrl}/empty`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(emptyRes.decision.resultStatus, 'failed');
    const emptyElig = shouldAttemptExtractionRescue({
      extraction: extractFromHtml('', 'https://example.com/empty'),
      quality: evaluateContentQuality(extractFromHtml('', 'https://example.com/empty'), 200),
      httpStatus: 200,
      contentType: 'text/html',
      rawHtmlBytes: 0,
      policy: 'balanced',
    });
    assert.equal(emptyElig.shouldRescue, false);
  } finally {
    await engine.close();
  }
});

test('15. Bounded concurrency cap on TrafilaturaRescueAdapter fails fast without unbounded queueing', async () => {
  let releaseServer!: () => void;
  const gate = new Promise<void>((r) => {
    releaseServer = r;
  });
  const blockServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'ok', service: 'originzero-python-engine', engines: ['trafilatura']}));
      return;
    }
    void gate.then(() => {
      if (!res.writableEnded) {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({status: 'error', engine: 'trafilatura', metadata: {error: 'empty_html'}}));
      }
    });
  });
  await new Promise<void>((r) => blockServer.listen(0, '127.0.0.1', r));
  const port = (blockServer.address() as AddressInfo).port;

  try {
    const client = new PythonServiceClient({serviceUrl: `http://127.0.0.1:${port}`, token: 't', enabled: true});
    await client.checkHealth(true);
    const rescue = new TrafilaturaRescueAdapter(client, {maxConcurrency: 1, timeoutMs: 3000});

    const p1 = rescue.extract({html: '<p>first document</p>', finalUrl: 'https://example.com/1', contentType: 'text/html'});
    const p2 = await rescue.extract({html: '<p>second document</p>', finalUrl: 'https://example.com/2', contentType: 'text/html'});
    assert.equal(p2.ok, false);
    assert.equal(p2.errorCode, 'concurrency_limit');

    releaseServer();
    await p1;
    assert.equal(rescue.getActiveCount(), 0);
  } finally {
    releaseServer();
    blockServer.closeAllConnections?.();
    await new Promise<void>((r) => blockServer.close(() => r()));
  }
});

test('16. Persisted benchmark runs and result rows remain consistent in SQLite', () => {
  const db = new DatabaseSync(path.join(process.cwd(), 'data', 'originzero.db'), {readOnly: true});
  try {
    for (const runId of ['bm_8e4c6e92-c66', 'bm_aa843b84-384', 'bm_90f9da23-ee5']) {
      const row = db.prepare('SELECT run_id, total_urls FROM benchmark_runs WHERE run_id = ?').get(runId) as
        | {run_id: string; total_urls: number}
        | undefined;
      if (row) {
        assert.equal(row.total_urls, 100);
      }
    }

    const orphanCount = db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM benchmark_results r LEFT JOIN benchmark_runs b ON r.run_id = b.run_id WHERE b.run_id IS NULL'
      )
      .get() as {cnt: number};
    assert.equal(orphanCount.cnt, 0, 'benchmark_results must not have orphaned rows');
  } finally {
    db.close();
  }
});
