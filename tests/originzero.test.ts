import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {after, before} from 'node:test';
import fc from 'fast-check';
import {createOriginZeroApp} from '../server.ts';
import {getSanitizedConfigSummary, loadOriginZeroConfig} from '../server/config/env.ts';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import {evaluateContentQuality} from '../server/layers/edge.ts';
import {GhostCache} from '../server/layers/ghost.ts';
import {extractFromHtml, extractFromXmlFeed} from '../server/layers/lite.ts';
import {OriginCircuitBreaker, withRetry} from '../server/reliability/resilience.ts';
import {
  isPrivateOrRestrictedIp,
  normalizeAndValidateUrlSyntax,
  redactHeaders,
  redactUrl,
  SsrfBlockedError,
} from '../server/security/ssrf.ts';

let mockServer: http.Server;
let mockBaseUrl = '';
let originHits: Record<string, number> = {};
let flakyAttemptCount = 0;

before(async () => {
  mockServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    originHits[urlPath] = (originHits[urlPath] || 0) + 1;

    if (urlPath === '/article') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=120',
        ETag: '"v1-article"',
        'Last-Modified': 'Sat, 06 Dec 2026 00:00:00 GMT',
      });
      res.end(`<!doctype html>
        <html lang="en">
          <head>
            <title>OriginZero Architecture Guide</title>
            <meta name="description" content="How adaptive retrieval cuts browser compute." />
          </head>
          <body>
            <header><nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/login">Sign In</a></nav></header>
            <main>
              <article>
                <h1>Why Adaptive Retrieval Matters</h1>
                <p>AI agents increasingly rely on external web data to answer questions, monitor market changes, and synthesize technical documentation accurately.</p>
                <p>Launching a full headless Chromium browser for static HTML pages wastes memory, CPU, and network bandwidth. By inspecting feeds and direct HTTP responses first, OriginZero avoids unnecessary browser execution across over eighty percent of production web requests.</p>
                <p>Structured content extraction transforms raw markup into clean Markdown and validated JSON payloads while stripping noisy navigation menus, cookie banners, and tracking scripts.</p>
              </article>
            </main>
            <footer>Copyright 2026 Example Corp. Privacy Policy Terms of Service Cookie Settings</footer>
          </body>
        </html>`);
      return;
    }

    if (urlPath === '/revalidate') {
      const inm = req.headers['if-none-match'];
      if (inm === '"etag-rev-1"') {
        res.writeHead(304, {
          ETag: '"etag-rev-1"',
          'Cache-Control': 'public, max-age=60',
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0',
        ETag: '"etag-rev-1"',
        'Last-Modified': 'Sat, 06 Dec 2026 01:00:00 GMT',
      });
      res.end(`<html><head><title>Revalidatable Doc</title></head><body><article><h1>Revalidatable Doc</h1><p>This document supports conditional HTTP validation via ETag and Last-Modified headers so cached clients confirm freshness with zero payload transfer and minimal origin overhead across repeated agent runs.</p><p>Additional technical detail ensures quality checks pass cleanly on the initial fetch.</p></article></body></html>`);
      return;
    }

    if (urlPath === '/no-store') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({hit: originHits[urlPath], secretSafe: true}));
      return;
    }

    if (urlPath === '/feed.xml') {
      res.writeHead(200, {'Content-Type': 'application/rss+xml; charset=utf-8'});
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0">
          <channel>
            <title>OriginZero Engineering Updates</title>
            <description>Release notes and infrastructure benchmarks</description>
            <item>
              <title>Readability and Feed Extraction Launch</title>
              <link>${mockBaseUrl}/article</link>
              <pubDate>Sat, 06 Dec 2026 00:00:00 GMT</pubDate>
              <description>Clean deterministic extraction without headless browser startup.</description>
            </item>
          </channel>
        </rss>`);
      return;
    }

    if (urlPath === '/html-with-feed') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<html><head><title>Updates</title><link rel="alternate" type="application/rss+xml" href="${mockBaseUrl}/feed.xml" /></head><body><p>Latest updates available.</p></body></html>`);
      return;
    }

    if (urlPath === '/spa') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(`<!doctype html>
        <html>
          <head><title>Dynamic SPA App</title></head>
          <body>
            <div id="root"></div>
            <script type="module">
              // Attempt forbidden internal SSRF sub-resource that LIVE route guard must block
              fetch('http://169.254.169.254/latest/meta-data/').catch(() => {});
              const root = document.getElementById('root');
              root.innerHTML = '<article><h1>Hydrated SPA Dashboard</h1><p>This interactive application renders structured financial telemetry, live inventory figures, and engineering documentation exclusively inside the browser DOM after JavaScript execution completes.</p><p>Controlled Playwright rendering recovered complete domain context inside an isolated context while blocking unauthorized internal network calls.</p></article>';
            </script>
          </body>
        </html>`);
      return;
    }

    if (urlPath === '/redirect-ssrf') {
      res.writeHead(302, {Location: 'http://169.254.169.254/latest/meta-data/'});
      res.end();
      return;
    }

    if (urlPath === '/redirect-safe') {
      res.writeHead(302, {Location: `${mockBaseUrl}/article`});
      res.end();
      return;
    }

    if (urlPath === '/flaky') {
      flakyAttemptCount += 1;
      if (flakyAttemptCount <= 2) {
        res.writeHead(503, {'Retry-After': '0'});
        res.end('Service Unavailable');
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({recovered: true, attempts: flakyAttemptCount}));
      return;
    }

    if (urlPath === '/forbidden') {
      res.writeHead(403, {'Content-Type': 'text/html'});
      res.end('<html><body><p>Access denied. Please verify you are human.</p></body></html>');
      return;
    }

    if (urlPath === '/huge') {
      res.writeHead(200, {'Content-Type': 'text/plain'});
      res.end('A'.repeat(2300 * 1024));
      return;
    }

    if (urlPath === '/slow') {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, {'Content-Type': 'text/plain'});
          res.end('Slow response completed');
        }
      }, 2500);
      return;
    }

    res.writeHead(404, {'Content-Type': 'text/plain'});
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    mockServer.listen(0, '127.0.0.1', () => {
      const addr = mockServer.address() as AddressInfo;
      mockBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  mockServer.closeAllConnections?.();
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
});

test('SSRF blocks private IPv4, IPv6, IPv4-mapped IPv6, metadata endpoints, and embedded credentials', () => {
  const blockedIps = [
    '127.0.0.1',
    '10.20.30.40',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.1.1',
    '0.0.0.0',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '2002:7f00:0001::',
  ];
  for (const ip of blockedIps) {
    assert.equal(isPrivateOrRestrictedIp(ip), true, `Expected ${ip} to be blocked`);
  }

  assert.equal(isPrivateOrRestrictedIp('93.184.216.34'), false);
  assert.equal(isPrivateOrRestrictedIp('2606:2800:220:1:248:1893:25c8:1946'), false);

  const blockedUrls = [
    'http://localhost:3000/api/health',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://169.254.169.254/latest/meta-data/',
    'https://user:pass@example.com/secret',
    'file:///etc/passwd',
    'ftp://example.com/file',
    'http://service.internal/admin',
  ];
  for (const badUrl of blockedUrls) {
    assert.throws(() => normalizeAndValidateUrlSyntax(badUrl), SsrfBlockedError);
  }
});

test('Hypothesis/fast-check property test: all RFC1918 and loopback IPv4 ranges are blocked', () => {
  fc.assert(
    fc.property(
      fc.integer({min: 0, max: 255}),
      fc.integer({min: 0, max: 255}),
      fc.integer({min: 0, max: 255}),
      (b, c, d) => {
        assert.equal(isPrivateOrRestrictedIp(`10.${b}.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`127.${b}.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`::ffff:10.${b}.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`192.168.${c}.${d}`), true);
        assert.equal(isPrivateOrRestrictedIp(`169.254.${c}.${d}`), true);
      }
    ),
    {numRuns: 100}
  );
});

test('Secret redaction strips sensitive query params and headers', () => {
  const cleanUrl = redactUrl('https://api.example.com/data?token=topsecret&page=2&api_key=oz_123');
  assert.equal(cleanUrl.includes('topsecret'), false);
  assert.equal(cleanUrl.includes('oz_123'), false);
  assert.equal(cleanUrl.includes('page=2'), true);

  const cleanHeaders = redactHeaders({
    authorization: 'Bearer secret-token',
    cookie: 'session=abc',
    'content-type': 'application/json',
  });
  assert.equal(cleanHeaders.authorization, '[REDACTED]');
  assert.equal(cleanHeaders.cookie, '[REDACTED]');
  assert.equal(cleanHeaders['content-type'], 'application/json');
});

test('LITE Readability and XML feed extraction outperform naive HTML stripping and block XXE', () => {
  const html = `<html><head><title>Test</title></head><body><nav>Home Login Signup</nav><main><article><h1>Main Heading</h1><p>Useful engineering content explaining retrieval pipelines with clear structure and zero boilerplate clutter.</p></article></main></body></html>`;
  const extracted = extractFromHtml(html, 'https://example.com/post');
  assert.ok(extracted.markdown.includes('Useful engineering content'));
  assert.equal(extracted.markdown.includes('Login Signup'), false);

  const xxeXml = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss version="2.0"><channel><title>Feed</title><item><title>&xxe;</title></item></channel></rss>`;
  const feed = extractFromXmlFeed(xxeXml, 'https://example.com/rss');
  assert.equal(feed.markdown.includes('/etc/passwd'), false);
});

test('GHOST cache enforces tenant isolation, TTL, 304 conditional revalidation, and invalidation', async () => {
  const engine = new IntelligenceEngine();
  try {
    originHits = {};
    const first = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/article`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(first.cacheStatus, 'MISS');
    assert.equal(first.selectedLayer, 'lite_http');
    assert.equal(originHits['/article'], 1);

    // Second hit by same tenant -> GHOST HIT
    const second = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/article`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(second.cacheStatus, 'HIT');
    assert.equal(second.selectedLayer, 'ghost_cache');
    assert.equal(originHits['/article'], 1);

    // Different tenant -> isolated MISS!
    const otherTenant = await engine.retrieve({
      tenantId: 'tenant-beta',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/article`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(otherTenant.cacheStatus, 'MISS');
    assert.equal(originHits['/article'], 2);

    // Tenant beta invalidates -> must NOT affect tenant alpha
    await engine.ghost.invalidate('tenant-beta', `${mockBaseUrl}/article`);
    const alphaAgain = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/article`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(alphaAgain.cacheStatus, 'HIT');

    // ETag 304 revalidation (max-age=0 stores with ETag, next request sends If-None-Match -> 304!)
    const rev1 = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/revalidate`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(rev1.httpStatus, 200);

    const rev2 = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/revalidate`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(rev2.cacheStatus, 'REVALIDATED_304');
    assert.equal(rev2.selectedLayer, 'ghost_revalidated');
    assert.equal(rev2.httpStatus, 304);

    // Cache-Control: no-store must never cache
    const ns1 = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/no-store`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    const ns2 = await engine.retrieve({
      tenantId: 'tenant-alpha',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/no-store`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(ns1.cacheStatus, 'MISS');
    assert.equal(ns2.cacheStatus, 'MISS');
    assert.equal(originHits['/no-store'], 2);
  } finally {
    await engine.close();
  }
});

test('EDGE selective feed upgrade & LIVE Playwright Chromium escalation raise quality while blocking internal sub-requests', async () => {
  const engine = new IntelligenceEngine();
  try {
    // HTML page with sparse body + alternate RSS feed -> EDGE upgrades without browser
    const feedUpgraded = await engine.retrieve({
      tenantId: 'tenant-edge',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/html-with-feed`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(feedUpgraded.selectedLayer, 'edge_feed_upgrade');
    assert.equal(feedUpgraded.tierCode, 'tier_1_feed');
    assert.ok(feedUpgraded.qualityScore >= 75);

    // SPA shell under lowest_cost -> browser blocked
    const spaLowestCost = await engine.retrieve({
      tenantId: 'tenant-edge',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/spa`,
      policy: 'lowest_cost',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.notEqual(spaLowestCost.selectedLayer, 'live_browser');

    // SPA shell under balanced -> real Playwright Chromium executes, recovers hydrated content, raises quality!
    const spaLive = await engine.retrieve({
      tenantId: 'tenant-edge',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/spa`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(spaLive.selectedLayer, 'live_browser');
    assert.equal(spaLive.tierCode, 'tier_3_browser');
    assert.ok(spaLive.markdown.includes('Hydrated SPA Dashboard'));
    assert.ok((spaLive.afterEscalationQualityScore ?? 0) >= 60);
    assert.ok((spaLive.afterEscalationQualityScore ?? 0) > (spaLive.beforeEscalationQualityScore ?? 100));

    // HTTP 403 -> respects origin restriction, never escalates or bypasses
    const forbidden = await engine.retrieve({
      tenantId: 'tenant-edge',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/forbidden`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(forbidden.decision.resultStatus, 'access_restricted');
    assert.equal(forbidden.selectedLayer, 'lite_http');
  } finally {
    await engine.close();
  }
});

test('Redirect SSRF is blocked at hop 2, safe redirect succeeds, and payload size cap rejects oversized responses', async () => {
  const engine = new IntelligenceEngine();
  try {
    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant-sec',
          tenantConcurrencyLimit: 5,
          url: `${mockBaseUrl}/redirect-ssrf`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      SsrfBlockedError
    );

    const safe = await engine.retrieve({
      tenantId: 'tenant-sec',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/redirect-safe`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(safe.httpStatus, 200);
    assert.ok(safe.markdown.includes('Adaptive Retrieval'));

    await assert.rejects(
      () =>
        engine.retrieve({
          tenantId: 'tenant-sec',
          tenantConcurrencyLimit: 5,
          url: `${mockBaseUrl}/huge`,
          policy: 'balanced',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      /exceeded maximum allowed size/
    );
  } finally {
    await engine.close();
  }
});

test('Reliability: Tenacity-style retry recovers transient 503, skips permanent errors, opens circuit breaker, and honors cancellation', async () => {
  flakyAttemptCount = 0;
  const engine = new IntelligenceEngine();
  try {
    const recovered = await engine.retrieve({
      tenantId: 'tenant-rel',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/flaky`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(recovered.httpStatus, 200);
    assert.equal(recovered.retryCount, 2);

    // Permanent 404 is not retried
    let attempts = 0;
    await assert.rejects(async () => {
      await withRetry(
        async () => {
          attempts += 1;
          const err = new Error('Not found') as Error & {httpStatus: number};
          err.httpStatus = 404;
          throw err;
        },
        {maxAttempts: 3, baseDelayMs: 10}
      );
    });
    assert.equal(attempts, 1);

    // Circuit breaker trips after threshold failures
    const cb = new OriginCircuitBreaker(2, 10_000);
    cb.recordFailure('bad.example');
    cb.recordFailure('bad.example');
    assert.throws(() => cb.assertAllowed('bad.example'), /circuit breaker open/i);

    // Request cancellation aborts slow fetch quickly
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);
    await assert.rejects(() =>
      engine.retrieve({
        tenantId: 'tenant-rel',
        tenantConcurrencyLimit: 5,
        url: `${mockBaseUrl}/slow`,
        policy: 'balanced',
        signal: ac.signal,
        ssrfOptions: {allowLoopbackForTests: true},
      })
    );
  } finally {
    await engine.close();
  }
});

test('Express API endpoints enforce auth, tenant isolation, cache invalidation, metrics, and concurrent safety', async () => {
  const {app, engine, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const apiUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated cross-origin request rejected with 401
    const unauth = await fetch(`${apiUrl}/api/retrieve`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: 'https://untrusted.example'},
      body: JSON.stringify({url: `${mockBaseUrl}/article`}),
    });
    assert.equal(unauth.status, 401);

    // Issue two isolated tenant keys
    const key1 = authRegistry.issueTenantApiKey('Tenant One');
    const key2 = authRegistry.issueTenantApiKey('Tenant Two');

    // Concurrent requests across tenants
    const [r1, r2, r3] = await Promise.all([
      fetch(`${apiUrl}/api/retrieve`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${key1.apiKey}`},
        body: JSON.stringify({url: `${mockBaseUrl}/article`, policy: 'balanced'}),
      }),
      fetch(`${apiUrl}/api/retrieve`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${key2.apiKey}`},
        body: JSON.stringify({url: `${mockBaseUrl}/feed.xml`, policy: 'balanced'}),
      }),
      fetch(`${apiUrl}/api/retrieve`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${key2.apiKey}`},
        body: JSON.stringify({url: `${mockBaseUrl}/article`, policy: 'balanced'}),
      }),
    ]);

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);

    // Verify Tenant 1 cache stats & invalidation
    const stats1 = (await (
      await fetch(`${apiUrl}/api/cache/stats`, {
        headers: {'X-API-Key': key1.apiKey},
      })
    ).json()) as {tenantEntries: number};
    assert.equal(stats1.tenantEntries, 1);

    const inv1 = (await (
      await fetch(`${apiUrl}/api/cache/invalidate`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-API-Key': key1.apiKey},
        body: JSON.stringify({all: true}),
      })
    ).json()) as {removed: number};
    assert.equal(inv1.removed, 1);

    // Tenant 2 still has its 2 cached entries
    const stats2 = (await (
      await fetch(`${apiUrl}/api/cache/stats`, {
        headers: {'X-API-Key': key2.apiKey},
      })
    ).json()) as {tenantEntries: number};
    assert.equal(stats2.tenantEntries, 2);

    // Metrics endpoint works cleanly
    const metricsRes = await fetch(`${apiUrl}/api/metrics`, {
      headers: {'X-API-Key': key1.apiKey},
    });
    assert.equal(metricsRes.status, 200);
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Environment config generates CSPRNG secrets, distinguishes dev vs prod, and never leaks secrets in sanitized summary', () => {
  const devCfgA = loadOriginZeroConfig({}, ['node', 'server.ts']);
  const devCfgB = loadOriginZeroConfig({}, ['node', 'server.ts']);

  assert.equal(devCfgA.environment, 'development');
  assert.equal(devCfgA.isDevelopment, true);
  assert.equal(devCfgA.isProduction, false);
  assert.equal(devCfgA.auth.sessionSecretSource, 'generated_ephemeral');
  assert.equal(devCfgA.auth.apiSigningSecretSource, 'generated_ephemeral');
  assert.equal(devCfgA.auth.sessionSecret.length, 64);
  assert.equal(devCfgA.auth.apiSigningSecret.length, 64);
  assert.notEqual(devCfgA.auth.sessionSecret, devCfgB.auth.sessionSecret);
  assert.notEqual(devCfgA.auth.apiSigningSecret, devCfgB.auth.apiSigningSecret);

  const prodCfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'prod-session-secret-0123456789abcdef',
      ORIGINZERO_ADMIN_KEY: 'admin-super-secret-value',
      ORIGINZERO_REQUIRE_API_KEY: 'true',
      ORIGINZERO_REQUEST_MAX_BYTES: '131072',
    },
    ['node', 'server.ts']
  );

  assert.equal(prodCfg.environment, 'production');
  assert.equal(prodCfg.isProduction, true);
  assert.equal(prodCfg.auth.sessionSecretSource, 'env');
  assert.equal(prodCfg.auth.requireApiKey, true);
  assert.equal(prodCfg.request.maxBytes, 131072);

  const summaryJson = JSON.stringify(
    getSanitizedConfigSummary(prodCfg, {cacheBackend: 'memory', browserMode: 'disabled'})
  );
  assert.equal(summaryJson.includes('prod-session-secret'), false);
  assert.equal(summaryJson.includes('admin-super-secret'), false);
});

test('Unavailable Valkey and disabled/unreachable browser service degrade gracefully while keeping GHOST and LITE operational', async () => {
  const degradedConfig = loadOriginZeroConfig(
    {
      NODE_ENV: 'development',
      VALKEY_URL: 'redis://127.0.0.1:59998',
      BROWSER_SERVICE_ENABLED: 'false',
      ORIGINZERO_REQUEST_TIMEOUT_MS: '4500',
    },
    ['node', 'server.ts']
  );

  const {app, engine} = await createOriginZeroApp({
    config: degradedConfig,
    allowLoopbackForTests: true,
    skipVite: true,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const apiUrl = `http://127.0.0.1:${port}`;

  try {
    // Health endpoint reports memory cache fallback and disabled browser layer without exposing secrets
    const health = (await (await fetch(`${apiUrl}/api/health`)).json()) as {
      status: string;
      environment: string;
      cacheBackend: string;
      browserMode: string;
      layers: Record<string, string>;
    };
    assert.equal(health.status, 'ok');
    assert.equal(health.environment, 'development');
    assert.equal(health.cacheBackend, 'memory');
    assert.equal(health.browserMode, 'disabled');
    assert.equal(health.layers.ghost, 'operational');
    assert.equal(health.layers.lite, 'operational');
    assert.equal(health.layers.live, 'disabled');

    // Interactive preview session + key provisioning work in development mode
    const sessRes = await fetch(`${apiUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(sessRes.status, 201);
    const sess = (await sessRes.json()) as {token: string; tenantId: string};
    assert.ok(sess.token.startsWith('oz_sess_'));

    const keyRes = await fetch(`${apiUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sess.token}`,
      },
      body: JSON.stringify({label: 'Dev Local Key'}),
    });
    assert.equal(keyRes.status, 201);
    const issuedKey = (await keyRes.json()) as {apiKey: string};
    assert.ok(issuedKey.apiKey.startsWith('oz_live_'));

    // LITE + GHOST work normally when LIVE is disabled
    const art1 = await fetch(`${apiUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issuedKey.apiKey}`,
      },
      body: JSON.stringify({url: `${mockBaseUrl}/article`, policy: 'balanced'}),
    });
    assert.equal(art1.status, 200);
    const body1 = (await art1.json()) as {selectedLayer: string; cacheStatus: string};
    assert.equal(body1.selectedLayer, 'lite_http');
    assert.equal(body1.cacheStatus, 'MISS');

    const art2 = await fetch(`${apiUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issuedKey.apiKey}`,
      },
      body: JSON.stringify({url: `${mockBaseUrl}/article`, policy: 'balanced'}),
    });
    const body2 = (await art2.json()) as {selectedLayer: string; cacheStatus: string};
    assert.equal(body2.selectedLayer, 'ghost_cache');
    assert.equal(body2.cacheStatus, 'HIT');

    // SPA page falls back cleanly without crashing or simulating LIVE browser execution
    const spaRes = await fetch(`${apiUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issuedKey.apiKey}`,
      },
      body: JSON.stringify({url: `${mockBaseUrl}/spa`, policy: 'balanced'}),
    });
    assert.equal(spaRes.status, 200);
    const spaBody = (await spaRes.json()) as {
      selectedLayer: string;
      steps: Array<{stage: string; outcome: string}>;
    };
    assert.equal(spaBody.selectedLayer, 'lite_http');
    assert.ok(spaBody.steps.some((s) => s.stage.includes('Disabled') && s.outcome === 'skipped'));
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Unreachable remote BROWSER_SERVICE_URL fails gracefully without breaking LITE retrieval', async () => {
  const remoteUnreachableConfig = loadOriginZeroConfig(
    {
      NODE_ENV: 'development',
      BROWSER_SERVICE_URL: 'http://127.0.0.1:59997',
      BROWSER_SERVICE_TIMEOUT_MS: '2000',
    },
    ['node', 'server.ts']
  );

  const engine = new IntelligenceEngine({config: remoteUnreachableConfig});
  try {
    const res = await engine.retrieve({
      tenantId: 'tenant-remote-down',
      tenantConcurrencyLimit: 5,
      url: `${mockBaseUrl}/spa`,
      policy: 'balanced',
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(res.httpStatus, 200);
    assert.equal(res.selectedLayer, 'lite_http');
  } finally {
    await engine.close();
  }
});

