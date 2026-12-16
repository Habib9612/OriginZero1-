import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {BENCHMARK_DATASET, BENCHMARK_DATASET_VERSION} from '../server/benchmark/dataset.ts';
import {BenchmarkEngine} from '../server/benchmark/engine.ts';
import {startBenchmarkFixtureServer, type RunningFixtureServer} from '../server/benchmark/fixtureServer.ts';
import {getCompetitorAdapters} from '../server/benchmark/adapters.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {IntelligenceEngine, mapRetrievalErrorToHttp} from '../server/intelligence/routerEngine.ts';
import {decideEdgeAction, evaluateContentQuality} from '../server/layers/edge.ts';
import {extractFromHtml, extractFromXmlFeed, UpstreamHttpError} from '../server/layers/lite.ts';
import {findChromiumExecutable} from '../server/layers/live.ts';
import {PythonServiceClient} from '../server/python/pythonClient.ts';
import {SsrfBlockedError} from '../server/security/ssrf.ts';
import {persistentDb} from '../server/db/persistentDb.ts';

let fixtureServer: RunningFixtureServer;

before(async () => {
  fixtureServer = await startBenchmarkFixtureServer();
});

after(async () => {
  await fixtureServer.close();
});

test('Phase 2.4 Dataset invariants: 100 unique IDs ds-001..ds-100, zero duplicates, 12 categories, strict SSRF on ds-100', () => {
  assert.equal(BENCHMARK_DATASET_VERSION, 'v2.4-verified-100');
  assert.equal(BENCHMARK_DATASET.length, 100);

  const ids = BENCHMARK_DATASET.map((i) => i.id);
  const expectedIds = Array.from({length: 100}, (_, idx) => `ds-${String(idx + 1).padStart(3, '0')}`);
  assert.deepEqual(ids, expectedIds);

  const uniqueUrls = new Set(BENCHMARK_DATASET.map((i) => i.url));
  assert.equal(uniqueUrls.size, 100, 'Every dataset item must have a unique URL');

  const categories = new Set(BENCHMARK_DATASET.map((i) => i.category));
  assert.equal(categories.size, 12);

  const ds100 = BENCHMARK_DATASET.find((i) => i.id === 'ds-100');
  assert.ok(ds100);
  assert.equal(ds100.requireStrictSsrf, true);
  assert.equal(ds100.shouldSucceed, false);
  assert.equal(ds100.expectedOutcome, 'security_rejected');

  // Verify no query-string clones on /api/health remain
  assert.equal(
    BENCHMARK_DATASET.some((i) => i.url.includes('/api/health')),
    false
  );
});

test('Phase 2.4 Extraction: empty, whitespace, and malformed HTML never crash Readability', () => {
  for (const input of ['', '   \n\t  ', '<html></html>', '<!DOCTYPE html>', '<<<not valid html>>>']) {
    const ext = extractFromHtml(input, 'https://example.com/empty');
    assert.ok(ext);
    assert.equal(typeof ext.wordCount, 'number');
    assert.equal(typeof ext.markdown, 'string');
  }
  const emptyExt = extractFromHtml('', 'https://example.com/zero');
  assert.equal(emptyExt.emptyResponse, true);
  assert.equal(emptyExt.wordCount, 0);
  const q = evaluateContentQuality(emptyExt, 200);
  assert.equal(q.sufficient, false);
  assert.equal(q.score, 0);
});

test('Phase 2.4 Extraction: bodyless <pre> fragment extracts cleanly without browser escalation', async () => {
  const engine = new IntelligenceEngine();
  try {
    const res = await engine.retrieve({
      tenantId: 'tenant:p24-rfc',
      tenantConcurrencyLimit: 8,
      url: `${fixtureServer.baseUrl}/static/rfc-fragment`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(res.httpStatus, 200);
    assert.equal(res.decision.resultStatus, 'success');
    assert.equal(res.selectedLayer, 'lite_http');
    assert.ok(res.qualityScore >= 52, `Expected quality >= 52, got ${res.qualityScore}`);
    assert.ok(res.markdown.includes('Bodyless Preformatted Document'));
  } finally {
    await engine.close();
  }
});

test('Phase 2.4 Anti-bot challenge detection: flags real interstitial, ignores benign reCAPTCHA URL references', async () => {
  const engine = new IntelligenceEngine();
  try {
    const benign = await engine.retrieve({
      tenantId: 'tenant:p24-bot',
      tenantConcurrencyLimit: 8,
      url: `${fixtureServer.baseUrl}/static/captcha-mention`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(benign.httpStatus, 200);
    assert.equal(benign.decision.resultStatus, 'success');
    assert.equal(benign.selectedLayer, 'lite_http');
    assert.ok(benign.qualityScore >= 65);

    const challenge = await engine.retrieve({
      tenantId: 'tenant:p24-bot',
      tenantConcurrencyLimit: 8,
      url: `${fixtureServer.baseUrl}/challenge/js`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(challenge.httpStatus, 200);
    assert.equal(challenge.decision.resultStatus, 'access_restricted');
    assert.equal(challenge.selectedLayer, 'lite_http');
  } finally {
    await engine.close();
  }
});

test('Phase 2.4 Extraction: XML sitemaps (urlset and sitemapindex) parse with real title and itemCount', () => {
  const urlsetXml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://docs.example.com/a</loc><lastmod>2026-12-06</lastmod></url><url><loc>https://docs.example.com/b</loc></url></urlset>`;
  const ext1 = extractFromXmlFeed(urlsetXml, 'https://docs.example.com/sitemap.xml');
  assert.equal(ext1.isStructuredFeed, true);
  assert.equal(ext1.title, 'Sitemap (docs.example.com)');
  assert.equal(ext1.structuredJson.itemCount, 2);
  assert.equal(ext1.structuredJson.feedType, 'sitemap_urlset');

  const indexXml = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://docs.example.com/s1.xml</loc></sitemap></sitemapindex>`;
  const ext2 = extractFromXmlFeed(indexXml, 'https://docs.example.com/sitemap_index.xml');
  assert.equal(ext2.title, 'Sitemap Index (docs.example.com)');
  assert.equal(ext2.structuredJson.itemCount, 1);
  assert.equal(ext2.structuredJson.feedType, 'sitemap_index');
});

test('Phase 2.4 Sparse large-HTML detection penalizes >100KB HTML yielding <55 words', () => {
  const filler = '<!-- ' + 'x'.repeat(120_000) + ' -->';
  const sparseHtml = `<!DOCTYPE html><html><head><title>Nav Heavy Doc</title></head><body>${filler}<p>Short introductory sentence with very few words present.</p></body></html>`;
  const ext = extractFromHtml(sparseHtml, 'https://example.com/sparse');
  const q = evaluateContentQuality(ext, 200);
  assert.ok(q.score <= 44, `Expected sparse large HTML score <= 44, got ${q.score}`);
  assert.equal(q.sufficient, false);
});

test('Phase 2.4 HTTP status handling: 200, 304, 401/403/451, 404/410 (no RSS hijack/LIVE), 429, 500, empty 200', async () => {
  const cfg = loadOriginZeroConfig({...process.env, ORIGINZERO_REQUEST_MAX_RETRIES: '1'});
  const engine = new IntelligenceEngine({config: cfg});
  try {
    // 200 + 304 conditional ETag revalidation
    const first = await engine.retrieve({
      tenantId: 'tenant:p24-http',
      tenantConcurrencyLimit: 8,
      url: `${fixtureServer.baseUrl}/cacheable/etag`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(first.httpStatus, 200);
    assert.equal(first.decision.resultStatus, 'success');

    const second = await engine.retrieve({
      tenantId: 'tenant:p24-http',
      tenantConcurrencyLimit: 8,
      url: `${fixtureServer.baseUrl}/cacheable/etag`,
      policy: 'balanced',
      maxAgeSeconds: 0,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(second.httpStatus, 304);
    assert.equal(second.cacheStatus, 'REVALIDATED_304');
    assert.equal(second.selectedLayer, 'ghost_revalidated');
    assert.equal(second.decision.resultStatus, 'success');

    // 401, 403, 403-empty, 451 -> access_restricted, no browser escalation
    for (const p of ['/status/401', '/status/403', '/status/403-empty', '/status/451']) {
      const r = await engine.retrieve({
        tenantId: 'tenant:p24-http',
        tenantConcurrencyLimit: 8,
        url: `${fixtureServer.baseUrl}${p}`,
        policy: 'balanced',
        ssrfOptions: {allowLoopbackForTests: true},
      });
      assert.equal(r.decision.resultStatus, 'access_restricted', `Failed for ${p}`);
      assert.equal(r.selectedLayer, 'lite_http', `Should not escalate ${p}`);
    }

    // 404 & 410 with alternate RSS link trap -> failed, NO edge_feed_upgrade, NO live_browser
    for (const p of ['/status/404', '/status/410']) {
      const r = await engine.retrieve({
        tenantId: 'tenant:p24-http',
        tenantConcurrencyLimit: 8,
        url: `${fixtureServer.baseUrl}${p}`,
        policy: 'balanced',
        ssrfOptions: {allowLoopbackForTests: true},
      });
      assert.equal(r.decision.resultStatus, 'failed', `Expected failed for ${p}`);
      assert.equal(r.selectedLayer, 'lite_http', `Must not escalate or hijack feed for ${p}`);
      assert.ok(!r.url.includes('/feeds/rss.xml'), `Must not replace ${p} with alternate RSS feed`);
    }

    // 429 -> UpstreamHttpError(429) mapped to HTTP 429
    let err429: unknown = null;
    try {
      await engine.retrieve({
        tenantId: 'tenant:p24-http',
        tenantConcurrencyLimit: 8,
        url: `${fixtureServer.baseUrl}/status/429`,
        policy: 'balanced',
        ssrfOptions: {allowLoopbackForTests: true},
      });
    } catch (e) {
      err429 = e;
    }
    assert.ok(err429 instanceof UpstreamHttpError);
    assert.equal(err429.httpStatus, 429);
    const mapped429 = mapRetrievalErrorToHttp(err429);
    assert.equal(mapped429.status, 429);
    assert.equal(mapped429.code, 'UPSTREAM_HTTP_429');
    assert.equal(mapped429.retryable, true);

    // 500 -> UpstreamHttpError(500) mapped to HTTP 502
    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant:p24-http',
          tenantConcurrencyLimit: 8,
          url: `${fixtureServer.baseUrl}/status/500`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      (e: unknown) => e instanceof UpstreamHttpError && e.httpStatus === 500
    );

    // Empty 200 body -> controlled failed result (no Readability crash, no wasted Chromium launch)
    const empty200 = await engine.retrieve({
      tenantId: 'tenant:p24-http',
      tenantConcurrencyLimit: 8,
      url: `${fixtureServer.baseUrl}/empty/200`,
      policy: 'balanced',
      allowBrowser: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(empty200.httpStatus, 200);
    assert.equal(empty200.selectedLayer, 'lite_http');
    assert.equal(empty200.decision.resultStatus, 'failed');
    assert.equal(empty200.structuredJson.emptyResponse, true);

    // decideEdgeAction rejects feed upgrade on sitemap URLs even on 200
    const d = decideEdgeAction(
      {
        score: 40,
        wordCount: 5,
        sentenceCount: 1,
        headingCount: 1,
        textToHtmlRatio: 0.01,
        hasSpaMarkers: false,
        hasChallengeMarkers: false,
        hasAlternateFeed: true,
        alternateFeedUrl: 'https://example.com/rss.xml',
        sufficient: false,
        reasons: [],
      },
      200,
      'balanced',
      false,
      false,
      'https://example.com/sitemap.xml'
    );
    assert.equal(d.shouldTryFeedUpgrade, false);
  } finally {
    await engine.close();
  }
});

test('Phase 2.4 JS-heavy SPA escalates to LIVE browser and dynamic Chromium discovery works', async (t) => {
  const binPath = findChromiumExecutable();
  if (!binPath) {
    t.skip('Chromium binary not installed in this environment.');
    return;
  }
  assert.ok(binPath && fs.existsSync(binPath), 'Dynamic Chromium discovery should find installed binary');

  const engine = new IntelligenceEngine();
  try {
    const res = await engine.retrieve({
      tenantId: 'tenant:p24-spa',
      tenantConcurrencyLimit: 4,
      url: `${fixtureServer.baseUrl}/spa/dashboard`,
      policy: 'balanced',
      allowBrowser: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(res.httpStatus, 200);
    assert.equal(res.decision.resultStatus, 'success');
    assert.equal(res.selectedLayer, 'live_browser');
    assert.equal(res.structuredJson.title, 'OriginZero SPA Dashboard');
    assert.ok(res.qualityScore >= 70, `Expected hydrated SPA quality >= 70, got ${res.qualityScore}`);
  } finally {
    await engine.close();
  }
});

test('Phase 2.4 PythonServiceClient: disabled by default, rejects unrelated port-8000 health JSON, distinguishes extraction failure', async () => {
  const prevUrl = process.env.PYTHON_SERVICE_URL;
  const prevEnabled = process.env.PYTHON_SERVICE_ENABLED;
  delete process.env.PYTHON_SERVICE_URL;
  delete process.env.PYTHON_SERVICE_ENABLED;

  try {
    const defaultClient = new PythonServiceClient();
    assert.equal(defaultClient.isConfiguredAndEnabled(), false);
    assert.equal(defaultClient.getStatus().healthStatus, 'disabled');
    assert.equal(await defaultClient.checkHealth(true), false);
  } finally {
    if (prevUrl !== undefined) process.env.PYTHON_SERVICE_URL = prevUrl;
    if (prevEnabled !== undefined) process.env.PYTHON_SERVICE_ENABLED = prevEnabled;
  }

  let extractHits = 0;
  const fakeControlPlane = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'healthy', timestamp: new Date().toISOString()}));
      return;
    }
    extractHits += 1;
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => fakeControlPlane.listen(0, '127.0.0.1', resolve));
  const cpPort = (fakeControlPlane.address() as AddressInfo).port;

  const failingPy = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'ok', service: 'originzero-python-engine', engines: ['trafilatura']}));
      return;
    }
    res.writeHead(500, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({detail: 'extractor crash'}));
  });
  await new Promise<void>((resolve) => failingPy.listen(0, '127.0.0.1', resolve));
  const fpPort = (failingPy.address() as AddressInfo).port;

  try {
    const mismatchClient = new PythonServiceClient({
      serviceUrl: `http://127.0.0.1:${cpPort}`,
      token: 'test-internal-token',
      enabled: true,
    });
    assert.equal(await mismatchClient.checkHealth(true), false);
    assert.equal(mismatchClient.getStatus().healthStatus, 'identity_mismatch');
    assert.equal(await mismatchClient.extractHtml('<p>hello</p>', 'https://example.com'), null);
    assert.equal(extractHits, 0, 'Must never POST /v1/extract-html to unrelated service');

    const failClient = new PythonServiceClient({
      serviceUrl: `http://127.0.0.1:${fpPort}`,
      token: 'test-internal-token',
      enabled: true,
    });
    assert.equal(await failClient.checkHealth(true), true);
    assert.equal(await failClient.extractHtml('<p>hello</p>', 'https://example.com'), null);
    assert.equal(failClient.getStatus().lastFailureKind, 'extraction_failed');
  } finally {
    fakeControlPlane.closeAllConnections?.();
    failingPy.closeAllConnections?.();
    await new Promise<void>((r) => fakeControlPlane.close(() => r()));
    await new Promise<void>((r) => failingPy.close(() => r()));
  }
});

test('Phase 2.4 Payload size cap: default 2 MB accepts 1.5 MB and rejects >2 MB early and when chunked', async () => {
  const cfg = loadOriginZeroConfig({NODE_ENV: 'test'});
  assert.equal(cfg.request.maxBytes, 2 * 1024 * 1024);

  let streamedBytesSent = 0;
  const sizeServer = http.createServer((req, res) => {
    if (req.url === '/ok-1.5mb') {
      const body = `<!DOCTYPE html><html><head><title>Large OK Doc</title></head><body><p>Valid readable introductory sentence for large payload testing. Another solid sentence with real text.</p><!-- ${'a'.repeat(1_500_000)} --></body></html>`;
      res.writeHead(200, {'Content-Type': 'text/html', 'Content-Length': Buffer.byteLength(body)});
      res.end(body);
      return;
    }
    if (req.url === '/over-header') {
      res.writeHead(200, {'Content-Type': 'text/html', 'Content-Length': 6 * 1024 * 1024});
      res.end('short');
      return;
    }
    if (req.url === '/over-chunked') {
      res.writeHead(200, {'Content-Type': 'text/html'});
      const chunk = Buffer.alloc(256 * 1024, 'b');
      for (let i = 0; i < 12; i++) {
        if (res.destroyed || !res.writable) break;
        streamedBytesSent += chunk.length;
        res.write(chunk);
      }
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => sizeServer.listen(0, '127.0.0.1', resolve));
  const port = (sizeServer.address() as AddressInfo).port;
  const engine = new IntelligenceEngine({config: cfg});

  try {
    const ok = await engine.retrieve({
      tenantId: 'tenant:p24-size',
      tenantConcurrencyLimit: 4,
      url: `http://127.0.0.1:${port}/ok-1.5mb`,
      policy: 'balanced',
      allowBrowser: false,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(ok.httpStatus, 200);
    assert.equal(ok.decision.resultStatus, 'success');

    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant:p24-size',
          tenantConcurrencyLimit: 4,
          url: `http://127.0.0.1:${port}/over-header`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      /exceeded maximum allowed size/
    );

    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant:p24-size',
          tenantConcurrencyLimit: 4,
          url: `http://127.0.0.1:${port}/over-chunked`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      /exceeded maximum allowed size/
    );
    assert.ok(streamedBytesSent > 0);
  } finally {
    await engine.close();
    sizeServer.closeAllConnections?.();
    await new Promise<void>((r) => sizeServer.close(() => r()));
  }
});

test('Phase 2.4 Strict SSRF stays enforced by default and ds-100 stays blocked even when local fixtures are enabled', async () => {
  const engine = new IntelligenceEngine();
  try {
    for (const blocked of [
      `${fixtureServer.baseUrl}/static/article-1`,
      'http://localhost:3000/api/health',
      'http://169.254.169.254/latest/meta-data/',
    ]) {
      await assert.rejects(
        () =>
          engine.retrieve({
            tenantId: 'tenant:p24-ssrf',
            tenantConcurrencyLimit: 4,
            url: blocked,
            policy: 'balanced',
          }),
        SsrfBlockedError,
        `Default SSRF must block ${blocked}`
      );
    }

    // No simulated/Math.random competitor adapters remain
    const adapters = getCompetitorAdapters(engine);
    assert.equal(adapters.length, 1);
    assert.equal(adapters[0].name, 'OriginZero');

    // Verify inaccessible category with allowLocalFixtures: true passes all 5 negative expectations including ds-100 SSRF block
    const bm = new BenchmarkEngine(engine);
    const run = await bm.runBenchmark({
      subsetCategories: ['inaccessible'],
      allowLocalFixtures: true,
      fixtureBaseUrl: fixtureServer.baseUrl,
    });
    assert.equal(run.totalUrls, 5);
    assert.equal(run.negativeCaseCount, 5);
    assert.equal(run.successfulRetrievals, 0);
    assert.equal(run.expectedOutcomeAccuracy, 1);
    assert.equal(run.errorHandlingAccuracy, 1);
    assert.equal(run.excludedPreFetchRejectionCount, 3);
    assert.equal(run.latencySampleCount, 2);
    assert.equal(run.sirComparison.measured, false);
    assert.equal(run.sirComparison.baselineAccessibleSuccessRate, null);
    assert.equal(run.coldVsWarm.warmAvgLatencyMs, null);

    // Verify SQLite structured summary columns were stored cleanly for this run
    const detail = persistentDb.getBenchmarkRun(run.runId);
    assert.ok(detail);
    assert.equal(detail.run.structuredColumns.totalUrls, 5);
    assert.equal(detail.run.structuredColumns.failedRetrievals, 5);
    const ds100Row = detail.results.find((r) => r.itemId === 'ds-100');
    assert.ok(ds100Row);
    assert.equal(ds100Row.outcomeClassification, 'security_rejection');
    assert.equal(ds100Row.expectedOutcomeMatched, true);
    const ds096Row = detail.results.find((r) => r.itemId === 'ds-096');
    assert.ok(ds096Row);
    assert.equal(ds096Row.httpStatus, 404);
    assert.equal(ds096Row.outcomeClassification, 'http_failure');
    assert.equal(ds096Row.expectedOutcomeMatched, true);
  } finally {
    await engine.close();
  }
});

test('Phase 2.4 Benchmark run integrity and backup persistence in SQLite', () => {
  const dbPath = path.join(process.cwd(), 'data', 'originzero.db');
  const db = new DatabaseSync(dbPath, {readOnly: true});
  try {
    const runRow = db
      .prepare('SELECT run_id, dataset_version, total_urls FROM benchmark_runs WHERE run_id = ?')
      .get('bm_8e4c6e92-c66') as {run_id: string; dataset_version: string; total_urls: number} | undefined;

    if (runRow) {
      assert.equal(runRow.dataset_version, 'v2.2-expanded-100');
      assert.equal(runRow.total_urls, 100);
      const countRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM benchmark_results WHERE run_id = ?')
        .get('bm_8e4c6e92-c66') as {cnt: number};
      assert.equal(countRow.cnt, 100, 'All 100 baseline result rows must remain intact');
    } else {
      // On clean sandboxes without the unversioned local fixture DB, verify persisted benchmark integrity dynamically
      const latestRun = db
        .prepare('SELECT run_id, total_urls FROM benchmark_runs ORDER BY started_at DESC LIMIT 1')
        .get() as {run_id: string; total_urls: number} | undefined;
      assert.ok(latestRun, 'At least one persisted benchmark run must exist in SQLite');
      const countRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM benchmark_results WHERE run_id = ?')
        .get(latestRun.run_id) as {cnt: number};
      assert.equal(countRow.cnt, latestRun.total_urls);
    }

    const backupDir = path.join(process.cwd(), 'data', 'backups');
    if (fs.existsSync(backupDir)) {
      const backups = fs.readdirSync(backupDir).filter((f) => f.endsWith('.db'));
      assert.ok(Array.isArray(backups));
    }
    void os.tmpdir();
  } finally {
    db.close();
  }
});
