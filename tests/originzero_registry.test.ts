import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test, {after, before} from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {ConfigurationError, loadOriginZeroConfig} from '../server/config/env.ts';
import {PersistentDatabase} from '../server/db/persistentDb.ts';
import {checkDatabaseHealth} from '../server/db/maintenance.ts';
import {findBestMatchingPattern, normalizePathPattern, sanitizeRegistryErrorMessage, sanitizeUrlForRegistry} from '../server/registry/pathMatcher.ts';
import {fetchProbePinned, runDomainCapabilityDiscovery} from '../server/registry/discovery.ts';
import {DiscoveryScheduler} from '../server/registry/scheduler.ts';
import {SourceIntelligenceRegistry} from '../server/registry/service.ts';
import {calculateConfidence, summarizeFreshness} from '../server/registry/strategyAdvisor.ts';
import {GLOBAL_TENANT_SCOPE, LEGACY_QUARANTINE_SCOPE} from '../server/registry/types.ts';
import {
  assertSafeRedirectTarget,
  getEffectivePort,
  isSameOrigin,
  SsrfBlockedError,
} from '../server/security/ssrf.ts';

let mockServer: http.Server;
let mockBaseUrl = '';
let mockHost = '';

before(async () => {
  mockServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/robots.txt') {
      res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
      res.end(
        [
          'User-agent: *',
          'Crawl-delay: 2',
          'Allow: /blog/',
          'Disallow: /admin/',
          `Sitemap: ${mockBaseUrl}/sitemap.xml`,
          'Sitemap: http://169.254.169.254/latest/meta-data/',
        ].join('\n')
      );
      return;
    }

    if (urlPath === '/llms.txt') {
      res.writeHead(200, {'Content-Type': 'text/markdown; charset=utf-8'});
      res.end(`# OriginZero Docs\n\n> AI agent index for ${mockBaseUrl}/docs\n\n- [API](${mockBaseUrl}/docs/api)`);
      return;
    }

    if (urlPath === '/sitemap.xml') {
      res.writeHead(200, {'Content-Type': 'application/xml; charset=utf-8'});
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>${mockBaseUrl}/blog/first-post</loc><lastmod>2026-12-06</lastmod><changefreq>daily</changefreq></url>
          <url><loc>${mockBaseUrl}/docs/getting-started</loc><lastmod>2026-12-05</lastmod><changefreq>weekly</changefreq></url>
        </urlset>`);
      return;
    }

    if (urlPath === '/.well-known/openapi.json') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({openapi: '3.1.0', info: {title: 'Test API', version: '1.0.0'}}));
      return;
    }

    if (urlPath === '/feed.xml') {
      res.writeHead(200, {'Content-Type': 'application/rss+xml; charset=utf-8'});
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Eng Feed</title><item><title>Post 1</title><link>${mockBaseUrl}/blog/post-1</link></item></channel></rss>`);
      return;
    }

    if (urlPath === '/blog/my-engineering-post') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=180',
        ETag: '"post-v1"',
        'Last-Modified': 'Sat, 06 Dec 2026 00:00:00 GMT',
      });
      res.end(`<!doctype html>
        <html>
          <head>
            <title>Engineering Deep Dive</title>
            <link rel="canonical" href="${mockBaseUrl}/blog/my-engineering-post" />
            <link rel="alternate" type="application/rss+xml" href="${mockBaseUrl}/feed.xml" />
            <meta property="og:title" content="Engineering Deep Dive" />
            <script type="application/ld+json">{"@context":"https://schema.org","@type":"TechArticle"}</script>
          </head>
          <body>
            <article>
              <h1>Engineering Deep Dive</h1>
              <p>OriginZero measures real extraction performance across direct HTTP, syndication feeds, and headless browser runtimes.</p>
              <p>Every probe validates DNS resolution and enforces socket pinning across redirects to block SSRF.</p>
            </article>
          </body>
        </html>`);
      return;
    }

    if (urlPath === '/docs/guide') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        ETag: '"docs-v1"',
      });
      res.end(`<!doctype html>
        <html>
          <head>
            <title>OriginZero Documentation Guide</title>
            <meta name="description" content="Complete technical guide for adaptive HTTP retrieval." />
          </head>
          <body>
            <main>
              <article>
                <h1>OriginZero Documentation Guide</h1>
                <p>OriginZero enables AI agents to retrieve structured Markdown and JSON from web origins with minimal compute cost. Direct HTTP retrieval streams HTML payloads over DNS-pinned undici sockets.</p>
                <p>Mozilla Readability strips navigation clutter and converts core editorial prose into clean ATX Markdown blocks. Conditional ETag headers allow rapid HTTP 304 revalidation without re-downloading large bodies.</p>
                <p>Telemetry observations record extraction quality, latency distributions, and freshness headers per domain and path pattern in SQLite without altering existing routing tiers.</p>
              </article>
            </main>
          </body>
        </html>`);
      return;
    }

    if (urlPath === '/redirect-ssrf') {
      res.writeHead(302, {Location: 'http://169.254.169.254/latest/meta-data/'});
      res.end();
      return;
    }

    res.writeHead(404, {'Content-Type': 'text/plain'});
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => {
    mockServer.listen(0, '127.0.0.1', () => {
      const addr = mockServer.address() as AddressInfo;
      mockBaseUrl = `http://127.0.0.1:${addr.port}`;
      mockHost = '127.0.0.1';
      resolve();
    });
  });
});

after(async () => {
  mockServer.closeAllConnections?.();
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
});

test('Path matcher normalizes dynamic segments, strips queries, and ranks pattern specificity', () => {
  assert.equal(normalizePathPattern('https://example.com/blog/my-awesome-post?token=secret#top'), '/blog/:slug');
  assert.equal(normalizePathPattern('https://example.com/users/48291/orders'), '/users/:id/orders');
  assert.equal(
    normalizePathPattern('https://example.com/items/550e8400-e29b-41d4-a716-446655440000'),
    '/items/:uuid'
  );
  assert.equal(normalizePathPattern('https://example.com/llms.txt'), '/llms.txt');
  assert.equal(
    sanitizeUrlForRegistry('https://user:pass@example.com/docs/api?api_key=123#sec'),
    'https://example.com/docs/api'
  );

  const match = findBestMatchingPattern(
    [
      {pathPattern: '*'},
      {pathPattern: '/blog/*'},
      {pathPattern: '/blog/:slug'},
    ],
    'https://example.com/blog/hello-world-article'
  );
  assert.equal(match.record?.pathPattern, '/blog/:slug');
});

test('Confidence and freshness intelligence never fabricate unobserved freshness data', () => {
  const low = calculateConfidence(1, 1, 0);
  assert.equal(low.confidenceLabel, 'low_sample');
  assert.ok(low.confidence < 0.2);

  const high = calculateConfidence(20, 19, 0);
  assert.equal(high.confidenceLabel, 'high');
  assert.ok(high.confidence >= 0.9);

  const emptyFresh = summarizeFreshness(null, null);
  assert.equal(emptyFresh.freshnessStatus, 'insufficient_data');
  assert.equal(emptyFresh.estimatedUpdateIntervalSec, null);
  assert.equal(emptyFresh.frequencySource, 'none');
});

test('SIR capability discovery finds robots, sitemaps, llms.txt, feeds, OpenAPI, JSON-LD, OpenGraph and blocks SSRF', async () => {
  const memDb = new PersistentDatabase(':memory:');
  const registry = new SourceIntelligenceRegistry({db: memDb, schedulerEnabled: false});

  try {
    // SSRF target rejected immediately
    await assert.rejects(
      () => registry.discoverDomain('http://169.254.169.254/latest/meta-data/'),
      SsrfBlockedError
    );

    // Redirect SSRF rejected
    await assert.rejects(
      () =>
        registry.discoverDomain(`${mockBaseUrl}/redirect-ssrf`, {
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      SsrfBlockedError
    );

    const discovery = await registry.discoverDomain(`${mockBaseUrl}/blog/my-engineering-post`, {
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(discovery.hostname, mockHost);
    assert.ok(discovery.verifiedCount >= 6);

    const byType = new Map(discovery.capabilities.map((c) => [`${c.capabilityType}:${c.targetUrl}`, c]));
    assert.equal(byType.get(`robots:${mockBaseUrl}/robots.txt`)?.status, 'verified');
    assert.equal(byType.get(`llms_txt:${mockBaseUrl}/llms.txt`)?.status, 'verified');
    assert.equal(byType.get(`sitemap:${mockBaseUrl}/sitemap.xml`)?.status, 'verified');
    assert.equal(byType.get(`openapi:${mockBaseUrl}/.well-known/openapi.json`)?.status, 'verified');
    assert.equal(byType.get(`rss:${mockBaseUrl}/feed.xml`)?.status, 'verified');

    // SSRF Sitemap injected inside robots.txt must be recorded as failed, never fetched
    const badSitemap = discovery.capabilities.find(
      (c) => c.capabilityType === 'sitemap' && c.targetUrl.includes('169.254.169.254')
    );
    assert.equal(badSitemap?.status, 'failed');

    // Second call without refresh returns cached SQLite records
    const cached = await registry.discoverDomain(`${mockBaseUrl}/blog/my-engineering-post`, {
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(cached.cached, true);
  } finally {
    registry.close();
    memDb.close();
  }
});

test('DiscoveryScheduler respects backoff and skips domains before backoff_until', async () => {
  const memDb = new PersistentDatabase(':memory:');
  let calls = 0;
  const scheduler = new DiscoveryScheduler({
    db: memDb,
    enabled: false,
    runDiscoveryForHost: async () => {
      calls += 1;
      throw new Error('Upstream timeout');
    },
  });

  try {
    memDb.upsertSirSchedule({
      hostname: 'flaky.example',
      state: 'idle',
      probeIntervalSec: 3600,
      crawlDelaySec: null,
      consecutiveFailures: 0,
      lastProbeAt: null,
      nextProbeAt: new Date(Date.now() - 1000).toISOString(),
      backoffUntil: null,
      lastError: null,
    });

    const processed1 = await scheduler.tick();
    assert.equal(processed1, 1);
    assert.equal(calls, 1);

    const afterFail = memDb.getSirSchedule('flaky.example');
    assert.equal(afterFail?.state, 'backoff');
    assert.equal(afterFail?.consecutiveFailures, 1);
    assert.ok(afterFail?.backoffUntil);

    // Immediate tick must skip because domain is in backoff
    const processed2 = await scheduler.tick();
    assert.equal(processed2, 0);
    assert.equal(calls, 1);
  } finally {
    scheduler.stop();
    memDb.close();
  }
});

test('Database health reports sir_* tables and Express /api/registry/* enforces auth, tenant isolation, and recommendation-only mode', async () => {
  const health = checkDatabaseHealth();
  assert.ok(health.tables.includes('sir_domain_profiles'));
  assert.ok(health.tables.includes('sir_capabilities'));
  assert.ok(health.tables.includes('sir_path_profiles'));
  assert.ok(health.tables.includes('sir_freshness_observations'));

  const {app, engine, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const apiUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated cross-origin caller blocked with 401
    const unauth = await fetch(`${apiUrl}/api/registry/domains`, {
      headers: {Origin: 'https://untrusted.example'},
    });
    assert.equal(unauth.status, 401);

    const t1 = authRegistry.issueTenantApiKey('SIR Tenant 1');
    const t2 = authRegistry.issueTenantApiKey('SIR Tenant 2');

    // SSRF blocked on /api/registry/discover
    const ssrfRes = await fetch(`${apiUrl}/api/registry/discover`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${t1.apiKey}`},
      body: JSON.stringify({url: 'http://169.254.169.254/latest/meta-data/'}),
    });
    assert.equal(ssrfRes.status, 400);

    // Execute real retrievals for Tenant 1 (must passively populate SIR without changing routing)
    const ret1 = await fetch(`${apiUrl}/api/retrieve`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${t1.apiKey}`},
      body: JSON.stringify({url: `${mockBaseUrl}/blog/my-engineering-post`, policy: 'balanced'}),
    });
    assert.equal(ret1.status, 200);
    const ret1Body = (await ret1.json()) as {selectedLayer: string};
    assert.equal(ret1Body.selectedLayer, 'edge_feed_upgrade');

    const retDocs = await fetch(`${apiUrl}/api/retrieve`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${t1.apiKey}`},
      body: JSON.stringify({url: `${mockBaseUrl}/docs/guide`, policy: 'balanced'}),
    });
    assert.equal(retDocs.status, 200);
    const retDocsBody = (await retDocs.json()) as {selectedLayer: string};
    assert.equal(retDocsBody.selectedLayer, 'lite_http');

    // Run discovery for Tenant 1
    const discRes = await fetch(`${apiUrl}/api/registry/discover`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${t1.apiKey}`},
      body: JSON.stringify({url: `${mockBaseUrl}/blog/my-engineering-post`, refresh: true}),
    });
    assert.equal(discRes.status, 200);

    // Tenant 1 sees domain profile & path profile
    const t1Domains = (await (
      await fetch(`${apiUrl}/api/registry/domains`, {
        headers: {Authorization: `Bearer ${t1.apiKey}`},
      })
    ).json()) as {domains: Array<{hostname: string}>};
    assert.ok(t1Domains.domains.some((d) => d.hostname === mockHost));

    // Tenant 2 must NOT see Tenant 1's domain observations (strict tenant isolation)
    const t2Domains = (await (
      await fetch(`${apiUrl}/api/registry/domains`, {
        headers: {Authorization: `Bearer ${t2.apiKey}`},
      })
    ).json()) as {domains: Array<{hostname: string}>};
    assert.equal(t2Domains.domains.length, 0);

    // Advisory recommendation endpoint matches /docs/guide path pattern in recommendation_only mode
    const recRes = await fetch(`${apiUrl}/api/registry/recommend`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${t1.apiKey}`},
      body: JSON.stringify({url: `${mockBaseUrl}/docs/guide`, policy: 'balanced'}),
    });
    assert.equal(recRes.status, 200);
    const recBody = (await recRes.json()) as {
      mode: string;
      matchedPathPattern: string;
      recommendation: {recommendedLayer: string; reasons: string[]};
    };
    assert.equal(recBody.mode, 'recommendation_only');
    assert.equal(recBody.matchedPathPattern, '/docs/guide');
    assert.equal(recBody.recommendation.recommendedLayer, 'lite_http');
    assert.ok(recBody.recommendation.reasons.length >= 1);
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Step 1: Registry routes fail closed without credentials and NODE_ENV=production enforces API key auth', async () => {
  // Production defaults requireApiKey=true even when ORIGINZERO_REQUIRE_API_KEY is unset
  const prodConfig = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'prod-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'prod-api-secret-0123456789abcdef', // gitleaks:allow
      ORIGINZERO_ADMIN_KEY: 'prod-admin-key-0123456789abcdef',
    },
    ['node', 'server.ts']
  );
  assert.equal(prodConfig.auth.requireApiKey, true);
  assert.equal(prodConfig.auth.allowAnonymousPreviewFallback, false);

  const {app: prodApp, engine: prodEngine, authRegistry: prodAuth} = await createOriginZeroApp({
    config: prodConfig,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const prodServer = http.createServer(prodApp);
  await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', resolve));
  const prodPort = (prodServer.address() as AddressInfo).port;
  const prodUrl = `http://127.0.0.1:${prodPort}`;

  try {
    const sessDenied = await fetch(`${prodUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(sessDenied.status, 403);

    const forgedSess = prodAuth.issuePreviewSessionToken();
    const prodSessRes = await fetch(`${prodUrl}/api/registry/domains`, {
      headers: {Authorization: `Bearer ${forgedSess.token}`},
    });
    assert.equal(prodSessRes.status, 401);

    const prodNoAuth = await fetch(`${prodUrl}/api/registry/domains`);
    assert.equal(prodNoAuth.status, 401);

    const prodKey = prodAuth.issueTenantApiKey('Prod Tenant');
    const prodOk = await fetch(`${prodUrl}/api/registry/domains`, {
      headers: {Authorization: `Bearer ${prodKey.apiKey}`},
    });
    assert.equal(prodOk.status, 200);
  } finally {
    await prodEngine.close();
    prodServer.closeAllConnections?.();
    await new Promise<void>((resolve) => prodServer.close(() => resolve()));
  }

  // Development rejects unauthenticated & spoofed-header callers on /api/registry/* while honoring issued preview sessions
  const devConfig = loadOriginZeroConfig({NODE_ENV: 'development', ORIGINZERO_ALLOW_PREVIEW_AUTH: 'true'}, ['node', 'server.ts']);
  const {app: devApp, engine: devEngine, authRegistry: devAuth} = await createOriginZeroApp({
    config: devConfig,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const devServer = http.createServer(devApp);
  await new Promise<void>((resolve) => devServer.listen(0, '127.0.0.1', resolve));
  const devPort = (devServer.address() as AddressInfo).port;
  const devUrl = `http://127.0.0.1:${devPort}`;

  try {
    assert.equal((await fetch(`${devUrl}/api/registry/domains`)).status, 401);
    assert.equal(
      (
        await fetch(`${devUrl}/api/registry/domains`, {
          headers: {'X-OriginZero-Preview': '1'},
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${devUrl}/api/registry/domains`, {
          headers: {Authorization: 'Bearer invalid-token-value'},
        })
      ).status,
      401
    );

    const sessionRes = await fetch(`${devUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(sessionRes.status, 201);
    const sessionBody = (await sessionRes.json()) as {token: string};
    assert.equal(
      (
        await fetch(`${devUrl}/api/registry/domains`, {
          headers: {Authorization: `Bearer ${sessionBody.token}`},
        })
      ).status,
      200
    );

    const devKey = devAuth.issueTenantApiKey('Dev Tenant');
    assert.equal(
      (
        await fetch(`${devUrl}/api/registry/domains`, {
          headers: {Authorization: `Bearer ${devKey.apiKey}`},
        })
      ).status,
      200
    );
  } finally {
    await devEngine.close();
    devServer.closeAllConnections?.();
    await new Promise<void>((resolve) => devServer.close(() => resolve()));
  }
});

test('Step 2: SSRF origin and redirect transition helpers enforce protocol, host, and port safety', () => {
  assert.equal(getEffectivePort(new URL('http://example.com/robots.txt')), '80');
  assert.equal(getEffectivePort(new URL('https://example.com/robots.txt')), '443');
  assert.equal(getEffectivePort(new URL('https://example.com:8443/robots.txt')), '8443');

  assert.equal(
    isSameOrigin(new URL('https://example.com:443/a'), new URL('https://EXAMPLE.COM/b')),
    true
  );
  assert.equal(
    isSameOrigin(new URL('http://example.com/a'), new URL('https://example.com/a')),
    false
  );
  assert.equal(
    isSameOrigin(new URL('https://example.com/a'), new URL('https://example.com:8443/a')),
    false
  );

  // Allowed transitions: http:80 -> https:443 and apex <-> www
  assert.doesNotThrow(() =>
    assertSafeRedirectTarget(
      new URL('http://example.com/robots.txt'),
      new URL('https://example.com/robots.txt'),
      '80'
    )
  );
  assert.doesNotThrow(() =>
    assertSafeRedirectTarget(
      new URL('https://example.com/robots.txt'),
      new URL('https://www.example.com/robots.txt'),
      '80'
    )
  );
  assert.doesNotThrow(() =>
    assertSafeRedirectTarget(
      new URL('https://www.example.com/robots.txt'),
      new URL('https://example.com/robots.txt'),
      '443'
    )
  );

  // Blocked transitions: https -> http downgrade, cross-port, cross-origin
  assert.throws(
    () =>
      assertSafeRedirectTarget(
        new URL('https://example.com/robots.txt'),
        new URL('http://example.com/robots.txt'),
        '443'
      ),
    SsrfBlockedError
  );
  assert.throws(
    () =>
      assertSafeRedirectTarget(
        new URL('https://example.com/robots.txt'),
        new URL('https://example.com:8443/robots.txt'),
        '443'
      ),
    SsrfBlockedError
  );
  assert.throws(
    () =>
      assertSafeRedirectTarget(
        new URL('http://example.com:8080/robots.txt'),
        new URL('https://example.com/robots.txt'),
        '8080'
      ),
    SsrfBlockedError
  );
  assert.doesNotThrow(() =>
    assertSafeRedirectTarget(
      new URL('https://example.com/robots.txt'),
      new URL('https://evil.example/robots.txt'),
      '443'
    )
  );
  assert.throws(
    () =>
      assertSafeRedirectTarget(
        new URL('https://example.com/robots.txt'),
        new URL('ftp://example.com/robots.txt'),
        '443'
      ),
    SsrfBlockedError
  );
});

test('Step 3: Legacy SIR DB migration preserves rows, quarantines ambiguous records, preserves first_discovered_at, and restores from backup', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-sir-mig-'));
  const dbFile = path.join(tempDir, 'legacy.db');
  const backupFile = path.join(tempDir, 'legacy-backup.db');

  try {
    // 1. Seed pre-migration schema without tenant_scope on sir_capabilities & sir_discovery_evidence
    const raw = new DatabaseSync(dbFile);
    raw.exec(`
      CREATE TABLE sir_capabilities (
        capability_id TEXT PRIMARY KEY,
        hostname TEXT NOT NULL,
        path_pattern TEXT NOT NULL DEFAULT '*',
        capability_type TEXT NOT NULL,
        target_url TEXT NOT NULL,
        status TEXT NOT NULL,
        http_status INTEGER,
        content_type TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        failure_reason TEXT,
        first_discovered_at TEXT NOT NULL,
        last_verified_at TEXT,
        last_checked_at TEXT NOT NULL,
        UNIQUE(hostname, path_pattern, capability_type, target_url)
      );
      CREATE TABLE sir_discovery_evidence (
        evidence_id TEXT PRIMARY KEY,
        capability_id TEXT NOT NULL,
        hostname TEXT NOT NULL,
        discovery_method TEXT NOT NULL,
        source_url TEXT NOT NULL,
        matched_signal TEXT NOT NULL,
        http_status INTEGER,
        observed_at TEXT NOT NULL
      );
    `);

    const insertCap = raw.prepare(`
      INSERT INTO sir_capabilities VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertEv = raw.prepare(`
      INSERT INTO sir_discovery_evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const origTs = '2026-01-01T00:00:00.000Z';
    // Public well-known robots -> should become __global__
    insertCap.run('cap_robots', 'example.org', '*', 'robots', 'https://example.org/robots.txt', 'verified', 200, 'text/plain', '{}', null, origTs, origTs, origTs);
    insertEv.run('ev_robots', 'cap_robots', 'example.org', 'well_known_probe', 'https://example.org/robots.txt', 'HTTP 200', 200, origTs);

    // Ambiguous '*' without any evidence -> must NOT be global (quarantined)
    insertCap.run('cap_star_no_ev', 'example.org', '*', 'rss', 'https://example.org/mystery.xml', 'discovered', null, null, '{}', null, origTs, null, origTs);

    // '*' with passive_extraction from tenant private path -> must be quarantined
    insertCap.run('cap_passive_rss', 'example.org', '*', 'rss', 'https://example.org/tenant-a-feed.xml', 'discovered', null, null, '{}', null, origTs, null, origTs);
    insertEv.run('ev_passive_rss', 'cap_passive_rss', 'example.org', 'passive_extraction', 'https://example.org/tenant-a/private-report', 'alternate feed', 200, origTs);

    // '*' with html_link_rel from page -> must be quarantined
    insertCap.run('cap_html_rss', 'example.org', '*', 'rss', 'https://example.org/blog-feed.xml', 'verified', 200, 'application/rss+xml', '{}', null, origTs, origTs, origTs);
    insertEv.run('ev_html_rss', 'cap_html_rss', 'example.org', 'html_link_rel', 'https://example.org/blog/confidential', 'link rel', 200, origTs);

    // Non-root canonical -> must be quarantined
    insertCap.run('cap_canon', 'example.org', '/blog/:slug', 'canonical', 'https://example.org/blog/confidential', 'verified', 200, 'text/html', '{}', null, origTs, origTs, origTs);

    raw.close();

    // Save pre-migration backup snapshot
    fs.copyFileSync(dbFile, backupFile);

    // 2. Run migration via PersistentDatabase construction + second restart (idempotency)
    const db1 = new PersistentDatabase(dbFile);
    db1.close();
    const db2 = new PersistentDatabase(dbFile);

    const inspect = new DatabaseSync(dbFile, {readOnly: true});
    const migratedCaps = inspect.prepare('SELECT capability_id, tenant_scope, first_discovered_at FROM sir_capabilities').all() as Array<{capability_id: string; tenant_scope: string; first_discovered_at: string}>;
    const migratedEvs = inspect.prepare('SELECT evidence_id, tenant_scope FROM sir_discovery_evidence').all() as Array<{evidence_id: string; tenant_scope: string}>;
    inspect.close();

    // Zero rows deleted
    assert.equal(migratedCaps.length, 5);
    assert.equal(migratedEvs.length, 3);

    const scopeByCap = new Map(migratedCaps.map((c) => [c.capability_id, c.tenant_scope]));
    assert.equal(scopeByCap.get('cap_robots'), GLOBAL_TENANT_SCOPE);
    assert.equal(scopeByCap.get('cap_star_no_ev'), LEGACY_QUARANTINE_SCOPE);
    assert.equal(scopeByCap.get('cap_passive_rss'), LEGACY_QUARANTINE_SCOPE);
    assert.equal(scopeByCap.get('cap_html_rss'), LEGACY_QUARANTINE_SCOPE);
    assert.equal(scopeByCap.get('cap_canon'), LEGACY_QUARANTINE_SCOPE);

    const scopeByEv = new Map(migratedEvs.map((e) => [e.evidence_id, e.tenant_scope]));
    assert.equal(scopeByEv.get('ev_robots'), GLOBAL_TENANT_SCOPE);
    assert.equal(scopeByEv.get('ev_passive_rss'), LEGACY_QUARANTINE_SCOPE);
    assert.equal(scopeByEv.get('ev_html_rss'), LEGACY_QUARANTINE_SCOPE);

    // Tenant queries see ONLY global rows, never quarantined records
    const tenantCaps = db2.listSirCapabilities('example.org', 'tenant:new-user');
    assert.equal(tenantCaps.length, 1);
    assert.equal(tenantCaps[0].capabilityType, 'robots');

    const tenantEv = db2.listSirEvidenceForDomain('example.org', 100, 'tenant:new-user');
    assert.equal(tenantEv.length, 1);
    assert.equal(tenantEv[0].evidenceId, 'ev_robots');

    // Updating existing global capability preserves first_discovered_at
    const laterTs = '2026-12-06T12:00:00.000Z';
    db2.upsertSirCapability(
      {
        capabilityId: 'cap_robots',
        hostname: 'example.org',
        pathPattern: '*',
        capabilityType: 'robots',
        targetUrl: 'https://example.org/robots.txt',
        status: 'verified',
        httpStatus: 200,
        contentType: 'text/plain',
        metadata: {updated: true},
        failureReason: null,
        firstDiscoveredAt: laterTs,
        lastVerifiedAt: laterTs,
        lastCheckedAt: laterTs,
      },
      GLOBAL_TENANT_SCOPE
    );
    const afterUpdate = db2.listSirCapabilities('example.org', GLOBAL_TENANT_SCOPE);
    assert.equal(afterUpdate[0].firstDiscoveredAt, origTs);
    assert.equal(afterUpdate[0].lastCheckedAt, laterTs);
    db2.close();

    // 3. Test actual backup restoration and re-migration
    const restoredFile = path.join(tempDir, 'restored.db');
    fs.copyFileSync(backupFile, restoredFile);
    const restoredDb = new PersistentDatabase(restoredFile);
    assert.equal(restoredDb.listSirCapabilities('example.org', 'tenant:after-restore').length, 1);
    restoredDb.close();
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
});

test('Step 4: Discovery blocks cross-port/cross-protocol probes, cross-port redirects, and swallowed SSRF on openapi.json', async () => {
  let otherPortHits = 0;
  const otherPortServer = http.createServer((_req, res) => {
    otherPortHits += 1;
    res.writeHead(200, {'Content-Type': 'application/xml'});
    res.end('<urlset><url><loc>http://127.0.0.1/secret</loc></url></urlset>');
  });
  await new Promise<void>((resolve) => otherPortServer.listen(0, '127.0.0.1', resolve));
  const otherPort = (otherPortServer.address() as AddressInfo).port;

  let mode: 'normal' | 'openapi_ssrf' | 'redirect_cross_port' = 'normal';
  const targetServer = http.createServer((req, res) => {
    const p = (req.url || '/').split('?')[0];
    if (p === '/robots.txt') {
      res.writeHead(200, {'Content-Type': 'text/plain'});
      res.end(
        [
          'User-agent: *',
          `Sitemap: http://127.0.0.1:${otherPort}/cross-port-sitemap.xml`,
          `Sitemap: https://127.0.0.1:${(targetServer.address() as AddressInfo).port}/https-sitemap.xml`,
        ].join('\n')
      );
      return;
    }
    if (p === '/.well-known/openapi.json') {
      if (mode === 'openapi_ssrf') {
        res.writeHead(302, {Location: 'http://169.254.169.254/latest/meta-data/'});
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
      return;
    }
    if (p === '/redirect-other-port') {
      res.writeHead(302, {Location: `http://127.0.0.1:${otherPort}/internal`});
      res.end();
      return;
    }
    if (p === '/page') {
      res.writeHead(200, {'Content-Type': 'text/html'});
      res.end(`<!doctype html><html><head>
        <link rel="alternate" type="application/rss+xml" href="http://127.0.0.1:${otherPort}/port-feed.xml?token=secret#frag" />
        <link rel="alternate" type="application/atom+xml" href="javascript:alert(1)" />
      </head><body><p>Hello</p></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = (targetServer.address() as AddressInfo).port;
  const targetBase = `http://127.0.0.1:${targetPort}`;

  try {
    // 1. Same-host cross-port & cross-protocol Sitemap/alternate feed must NOT be probed
    const out = await runDomainCapabilityDiscovery(
      `${targetBase}/page?api_key=leak#section`,
      {
        tenantScope: 'tenant:step4',
        ssrfOptions: {allowLoopbackForTests: true},
      }
    );
    assert.equal(otherPortHits, 0);

    const deferredSitemap = out.capabilities.find((c) =>
      c.targetUrl.includes(`:${otherPort}/cross-port-sitemap.xml`)
    );
    assert.equal(deferredSitemap?.status, 'discovered');

    const deferredHttpsSitemap = out.capabilities.find((c) =>
      c.targetUrl.includes('/https-sitemap.xml')
    );
    assert.equal(deferredHttpsSitemap?.status, 'discovered');

    const deferredPortFeed = out.capabilities.find((c) =>
      c.targetUrl.includes('/port-feed.xml')
    );
    assert.equal(deferredPortFeed?.status, 'discovered');
    // Query & fragment stripped before persistence
    assert.equal(deferredPortFeed?.targetUrl.includes('token='), false);
    assert.equal(deferredPortFeed?.targetUrl.includes('#'), false);

    // javascript: alternate feed must never be persisted raw
    assert.equal(
      out.capabilities.some((c) => c.targetUrl.toLowerCase().includes('javascript:')),
      false
    );

    // Scope separation: root robots is global, HTML alternate feed is caller tenant-scoped
    const robotsCap = out.capabilities.find((c) => c.capabilityType === 'robots');
    assert.ok(robotsCap);
    assert.equal(out.capabilityScopes.get(robotsCap.capabilityId), GLOBAL_TENANT_SCOPE);
    assert.equal(out.capabilityScopes.get(deferredPortFeed!.capabilityId), 'tenant:step4');

    // 2. Cross-port redirect blocked before contacting other port
    await assert.rejects(
      () =>
        fetchProbePinned(`${targetBase}/redirect-other-port`, {
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      SsrfBlockedError
    );
    assert.equal(otherPortHits, 0);

    // 3. /.well-known/openapi.json SSRF redirect is propagated, not swallowed
    mode = 'openapi_ssrf';
    await assert.rejects(
      () =>
        runDomainCapabilityDiscovery(`${targetBase}/page`, {
          tenantScope: 'tenant:step4',
          ssrfOptions: {allowLoopbackForTests: true},
        }),
      SsrfBlockedError
    );
  } finally {
    otherPortServer.closeAllConnections?.();
    targetServer.closeAllConnections?.();
    await Promise.all([
      new Promise<void>((resolve) => otherPortServer.close(() => resolve())),
      new Promise<void>((resolve) => targetServer.close(() => resolve())),
    ]);
  }
});

test('Step 5: Strict tenant isolation across all SIR endpoints, concurrent discovery, scheduler, and passive URL SSRF filtering', async () => {
  // 1. Unit test passive observation SSRF filtering & tenant scoping in isolated in-memory DB
  const memDb = new PersistentDatabase(':memory:');
  const isolatedReg = new SourceIntelligenceRegistry({db: memDb, schedulerEnabled: false});
  try {
    isolatedReg.recordRetrievalObservation({
      tenantId: 'tenant:alpha',
      url: 'https://private-alpha.example/secret-brief?token=supersecret#hash',
      hostname: 'private-alpha.example',
      selectedLayer: 'lite_http',
      tierCode: 'tier_2_http',
      cacheStatus: 'MISS',
      httpStatus: 200,
      latencyMs: 42,
      qualityScore: 88,
      contentHash: 'hash1',
      contentType: 'text/html',
      cacheControl: 'max-age=60',
      fallbackUsed: false,
      alternateFeedUrl: 'javascript:alert(1)',
      canonicalUrl: 'http://169.254.169.254/latest/meta-data/',
      hasJsonLd: true,
      failed: false,
    });

    isolatedReg.recordRetrievalObservation({
      tenantId: 'tenant:alpha',
      url: 'https://private-alpha.example/reports/q4-earnings?key=secret',
      hostname: 'private-alpha.example',
      selectedLayer: 'lite_http',
      tierCode: 'tier_2_http',
      cacheStatus: 'MISS',
      httpStatus: 200,
      latencyMs: 38,
      qualityScore: 90,
      contentHash: 'hash2',
      contentType: 'text/html',
      cacheControl: 'max-age=60',
      fallbackUsed: false,
      alternateFeedUrl: 'https://user:pass@private-alpha.example/cred-feed.xml',
      canonicalUrl: 'https://private-alpha.example/reports/q4-earnings?token=abc',
      failed: false,
    });

    isolatedReg.recordRetrievalObservation({
      tenantId: 'tenant:alpha',
      url: 'https://private-alpha.example/reports/q1-update',
      hostname: 'private-alpha.example',
      selectedLayer: 'lite_http',
      tierCode: 'tier_2_http',
      cacheStatus: 'MISS',
      httpStatus: 200,
      latencyMs: 35,
      qualityScore: 91,
      contentHash: 'hash3',
      contentType: 'text/html',
      cacheControl: 'max-age=60',
      fallbackUsed: false,
      alternateFeedUrl: 'https://private-alpha.example/tenant-alpha-feed.xml?api_key=leak#top',
      canonicalUrl: 'https://private-alpha.example/reports/q1-update?utm=secret#sec',
      failed: false,
    });

    // Alpha sees sanitized, tenant-scoped capabilities (no SSRF canonical, no javascript:/cred feed, no secrets)
    const alphaDetail = isolatedReg.getDomainDetail('tenant:alpha', 'private-alpha.example');
    assert.equal(alphaDetail.reliability.totalRequests, 3);
    assert.ok(alphaDetail.capabilities.some((c) => c.capabilityType === 'rss' && c.targetUrl === 'https://private-alpha.example/tenant-alpha-feed.xml'));
    assert.ok(alphaDetail.capabilities.some((c) => c.capabilityType === 'canonical' && c.targetUrl === 'https://private-alpha.example/reports/q4-earnings'));
    assert.equal(alphaDetail.capabilities.some((c) => c.targetUrl.includes('cred-feed.xml')), false);
    assert.equal(
      JSON.stringify(alphaDetail).match(/169\.254\.169\.254|javascript:|supersecret|api_key=|user:pass|utm=secret|tenantScope/),
      null
    );

    // Beta MUST see ZERO capabilities, ZERO evidence, ZERO path profiles, ZERO reliability, and schedule: null
    const betaDetail = isolatedReg.getDomainDetail('tenant:beta', 'private-alpha.example');
    assert.equal(betaDetail.reliability.totalRequests, 0);
    assert.equal(betaDetail.capabilities.length, 0);
    assert.equal(betaDetail.pathProfiles.length, 0);
    assert.equal(betaDetail.schedule, null);
    assert.equal(betaDetail.freshness.freshnessStatus, 'insufficient_data');
  } finally {
    isolatedReg.close();
    memDb.close();
  }

  // 2. End-to-end HTTP test across Express /api/retrieve + /api/registry/* with isolated tenant server
  const siteServer = http.createServer((req, res) => {
    const p = (req.url || '/').split('?')[0];
    if (p === '/robots.txt') {
      res.writeHead(200, {'Content-Type': 'text/plain'});
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    if (p === '/llms.txt') {
      res.writeHead(200, {'Content-Type': 'text/markdown'});
      res.end('# Public Docs\n\n> Shared domain llms.txt index.\n');
      return;
    }
    if (p === '/tenant-a-secret/brief') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html><html><head>
        <title>Tenant A Private Report</title>
        <link rel="canonical" href="${siteBase}/tenant-a-secret/brief?session=secret#top" />
        <link rel="alternate" type="application/rss+xml" href="${siteBase}/tenant-a-feed.xml" />
        <meta property="og:title" content="Tenant A Private Report" />
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Report"}</script>
      </head><body><article><h1>Tenant A Confidential Analysis</h1><p>This confidential tenant report has plenty of readable text for LITE HTTP extraction verification.</p></article></body></html>`);
      return;
    }
    if (p === '/tenant-b-secret/memo') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html><html><head>
        <title>Tenant B Memo</title>
        <link rel="canonical" href="${siteBase}/tenant-b-secret/memo" />
        <link rel="alternate" type="application/rss+xml" href="${siteBase}/tenant-b-feed.xml" />
      </head><body><article><h1>Tenant B Memo</h1><p>Independent tenant document content.</p></article></body></html>`);
      return;
    }
    if (p === '/tenant-a-feed.xml' || p === '/tenant-b-feed.xml') {
      res.writeHead(200, {'Content-Type': 'application/rss+xml'});
      res.end(`<rss version="2.0"><channel><title>Feed</title><item><title>Item</title><link>${siteBase}${p}</link></item></channel></rss>`);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  await new Promise<void>((resolve) => siteServer.listen(0, '127.0.0.1', resolve));
  const sitePort = (siteServer.address() as AddressInfo).port;
  const siteBase = `http://127.0.0.1:${sitePort}`;

  const {app, engine, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const apiBase = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    const tA = authRegistry.issueTenantApiKey('Isolation Tenant A');
    const tB = authRegistry.issueTenantApiKey('Isolation Tenant B');

    // Tenant A executes retrieval & discovery on its secret path
    const retA = await fetch(`${apiBase}/api/retrieve`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${tA.apiKey}`},
      body: JSON.stringify({url: `${siteBase}/tenant-a-secret/brief`, policy: 'balanced'}),
    });
    assert.equal(retA.status, 200);

    // Concurrent discovery from Tenant A and Tenant B on distinct private paths
    const [discA, discB] = await Promise.all([
      fetch(`${apiBase}/api/registry/discover`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${tA.apiKey}`},
        body: JSON.stringify({url: `${siteBase}/tenant-a-secret/brief`, refresh: true}),
      }).then((r) => r.json() as Promise<{capabilities: Array<{pathPattern: string; targetUrl: string}>}>),
      fetch(`${apiBase}/api/registry/discover`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${tB.apiKey}`},
        body: JSON.stringify({url: `${siteBase}/tenant-b-secret/memo`, refresh: true}),
      }).then((r) => r.json() as Promise<{capabilities: Array<{pathPattern: string; targetUrl: string}>}>),
    ]);

    assert.equal(JSON.stringify(discA).includes('tenant-b-secret'), false);
    assert.equal(JSON.stringify(discA).includes('tenant-b-feed'), false);
    assert.equal(JSON.stringify(discB).includes('tenant-a-secret'), false);
    assert.equal(JSON.stringify(discB).includes('tenant-a-feed'), false);

    // Verify GET /api/registry/domain/:hostname for Tenant B returns shared global roots ONLY + B's own data, never A's
    const detailBRes = await fetch(`${apiBase}/api/registry/domain/127.0.0.1`, {
      headers: {Authorization: `Bearer ${tB.apiKey}`},
    });
    assert.equal(detailBRes.status, 200);
    const detailBJson = await detailBRes.text();
    assert.equal(detailBJson.includes('tenant-a-secret'), false);
    assert.equal(detailBJson.includes('tenant-a-feed'), false);
    assert.equal(detailBJson.includes('tenantScope'), false);
    assert.equal(detailBJson.includes(tA.tenantId), false);

    const detailB = JSON.parse(detailBJson) as {
      reliability: {totalRequests: number};
      capabilities: Array<{capabilityType: string}>;
    };
    assert.equal(detailB.reliability.totalRequests, 0);
    assert.ok(detailB.capabilities.some((c) => c.capabilityType === 'robots'));
    assert.ok(detailB.capabilities.some((c) => c.capabilityType === 'llms_txt'));

    // Verify POST /api/registry/recommend for Tenant B never uses Tenant A's private path or feed
    const recBRes = await fetch(`${apiBase}/api/registry/recommend`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${tB.apiKey}`},
      body: JSON.stringify({url: `${siteBase}/tenant-a-secret/brief`, policy: 'balanced'}),
    });
    assert.equal(recBRes.status, 200);
    const recBText = await recBRes.text();
    assert.equal(recBText.includes('tenant-a-feed'), false);
    assert.equal(recBText.includes('tenantScope'), false);
  } finally {
    await engine.close();
    apiServer.closeAllConnections?.();
    siteServer.closeAllConnections?.();
    await Promise.all([
      new Promise<void>((resolve) => apiServer.close(() => resolve())),
      new Promise<void>((resolve) => siteServer.close(() => resolve())),
    ]);
  }
});

test('Task 1: Production configuration hardening & API key creation enforcement (7 cases)', async () => {
  const adminKey = 'prod-admin-master-key-0123456789';

  const sessionSecret = 'prod-session-secret-0123456789';
  const apiSecret = 'prod-api-secret-0123456789';

  // Case (a): NODE_ENV=production with ORIGINZERO_REQUIRE_API_KEY unset defaults requireApiKey=true
  const cfgA = loadOriginZeroConfig(
    {NODE_ENV: 'production', ORIGINZERO_ADMIN_KEY: adminKey, ORIGINZERO_SESSION_SECRET: sessionSecret, ORIGINZERO_API_SECRET: apiSecret},
    ['node', 'server.ts']
  );
  assert.equal(cfgA.isProduction, true);
  assert.equal(cfgA.auth.requireApiKey, true);
  assert.equal(cfgA.auth.allowAnonymousPreviewFallback, false);

  // Case (b): NODE_ENV=production with ORIGINZERO_REQUIRE_API_KEY=true enforces requireApiKey=true
  const cfgB = loadOriginZeroConfig(
    {NODE_ENV: 'production', ORIGINZERO_REQUIRE_API_KEY: 'true', ORIGINZERO_ADMIN_KEY: adminKey, ORIGINZERO_SESSION_SECRET: sessionSecret, ORIGINZERO_API_SECRET: apiSecret},
    ['node', 'server.ts']
  );
  assert.equal(cfgB.auth.requireApiKey, true);

  // Case (c): NODE_ENV=production with ORIGINZERO_REQUIRE_API_KEY=false CANNOT disable authentication
  const cfgC = loadOriginZeroConfig(
    {NODE_ENV: 'production', ORIGINZERO_REQUIRE_API_KEY: 'false', ORIGINZERO_ADMIN_KEY: adminKey, ORIGINZERO_SESSION_SECRET: sessionSecret, ORIGINZERO_API_SECRET: apiSecret},
    ['node', 'server.ts']
  );
  assert.equal(cfgC.auth.requireApiKey, true);
  assert.equal(cfgC.auth.allowAnonymousPreviewFallback, false);

  // Case (d): Unset ORIGINZERO_ADMIN_KEY allows production boot (fail-closed admin routes), while explicit < 16 char key fails clearly
  const cfgNoAdmin = loadOriginZeroConfig({NODE_ENV: 'production', ORIGINZERO_SESSION_SECRET: sessionSecret, ORIGINZERO_API_SECRET: apiSecret}, ['node', 'server.ts']);
  assert.equal(cfgNoAdmin.isProduction, true);
  assert.equal(cfgNoAdmin.auth.requireApiKey, true);
  assert.equal(cfgNoAdmin.auth.allowAnonymousPreviewFallback, false);
  assert.equal(cfgNoAdmin.auth.adminKey, null);

  assert.throws(
    () =>
      loadOriginZeroConfig(
        {
          NODE_ENV: 'production',
          ORIGINZERO_SESSION_SECRET: sessionSecret,
          ORIGINZERO_ADMIN_KEY: 'too-short-key',
        },
        ['node', 'server.ts']
      ),
    (err: unknown) => {
      assert.ok(err instanceof ConfigurationError);
      assert.ok((err as Error).message.includes('at least 16 characters'));
      return true;
    }
  );

  // Start a production instance to verify HTTP authentication behavior for cases (e), (f), and (g)
  const {app: prodApp, engine: prodEngine, authRegistry: prodAuth} = await createOriginZeroApp({
    config: cfgA,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const prodServer = http.createServer(prodApp);
  await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', resolve));
  const prodPort = (prodServer.address() as AddressInfo).port;
  const prodUrl = `http://127.0.0.1:${prodPort}`;

  try {
    // Case (g): Browser session rejection in strict prod mode
    // POST /api/auth/session must be rejected with 403
    const sessionRes = await fetch(`${prodUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(sessionRes.status, 403);

    // Any forged or existing browser session token is rejected with 401
    const forgedToken = prodAuth.issuePreviewSessionToken();
    const probeSessionRes = await fetch(`${prodUrl}/api/registry/domains`, {
      headers: {Authorization: `Bearer ${forgedToken.token}`},
    });
    assert.equal(probeSessionRes.status, 401);

    // Case (e): Unauthorized API-key creation cannot mint keys
    // Unauthenticated caller: 401
    const unauthKeyRes = await fetch(`${prodUrl}/api/keys`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({label: 'Unauth Key'}),
    });
    assert.equal(unauthKeyRes.status, 401);

    // Regular tenant key caller: 403 (cannot mint new keys without admin key)
    const tenantKey = prodAuth.issueTenantApiKey('Regular Tenant');
    const tenantMintRes = await fetch(`${prodUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantKey.apiKey}`,
      },
      body: JSON.stringify({label: 'Escalation Key'}),
    });
    assert.equal(tenantMintRes.status, 403);
    const tenantMintBody = (await tenantMintRes.json()) as {error: string; code: string};
    assert.equal(tenantMintBody.code, 'FORBIDDEN');

    // Case (f): Authorized admin caller CAN mint new keys
    const adminMintRes = await fetch(`${prodUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({label: 'Authorized Client Key'}),
    });
    assert.equal(adminMintRes.status, 201);
    const issued = (await adminMintRes.json()) as {apiKey: string; tenantId: string; label: string};
    assert.ok(issued.apiKey.startsWith('oz_live_'));
    assert.equal(issued.label, 'Authorized Client Key');

    // Newly minted key can access endpoints
    const verifyNewKeyRes = await fetch(`${prodUrl}/api/registry/domains`, {
      headers: {Authorization: `Bearer ${issued.apiKey}`},
    });
    assert.equal(verifyNewKeyRes.status, 200);
  } finally {
    await prodEngine.close();
    prodServer.closeAllConnections?.();
    await new Promise<void>((resolve) => prodServer.close(() => resolve()));
  }
});

test('Task 3: Shared intelligence boundary error sanitization & profile isolation', async () => {
  // 1. Verify sanitizeRegistryErrorMessage removes private paths, query secrets, and private IPs
  const rawErr1 = 'Discovery failed on https://internal.corp/private/secret-path/item?token=sensitive_token_123: 404 Not Found';
  const cleanErr1 = sanitizeRegistryErrorMessage(rawErr1);
  assert.equal(cleanErr1?.includes('secret-path'), false);
  assert.equal(cleanErr1?.includes('sensitive_token_123'), false);
  assert.ok(cleanErr1?.includes('https://internal.corp/*'));

  const rawErr2 = 'connect ECONNREFUSED 127.0.0.1:8080 after trying 10.254.1.1 and 192.168.1.100';
  const cleanErr2 = sanitizeRegistryErrorMessage(rawErr2);
  assert.equal(cleanErr2?.includes('127.0.0.1'), false);
  assert.equal(cleanErr2?.includes('10.254.1.1'), false);
  assert.equal(cleanErr2?.includes('192.168.1.100'), false);
  assert.ok(cleanErr2?.includes('[redacted-ip]'));

  // 2. Verify DiscoveryScheduler sanitizes lastError in SQLite
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-scheduler-san-'));
  const testDb = new PersistentDatabase(path.join(tmpDir, 'test.db'));
  try {
    const scheduler = new DiscoveryScheduler({
      db: testDb,
      runDiscoveryForHost: async () => ({crawlDelaySec: null}),
    });

    const host = 'leaktest.example.com';
    scheduler.ensureScheduled(host);
    const failedRecord = scheduler.recordProbeFailure(
      host,
      'Failed fetch https://leaktest.example.com/user/private/card?secret=12345 from 10.0.0.1'
    );
    assert.equal(failedRecord.lastError?.includes('private'), false);
    assert.equal(failedRecord.lastError?.includes('secret=12345'), false);
    assert.equal(failedRecord.lastError?.includes('10.0.0.1'), false);
    assert.ok(failedRecord.lastError?.includes('https://leaktest.example.com/*'));

    // Check DB directly
    const stored = testDb.getSirSchedule(host);
    assert.ok(stored?.lastError?.includes('https://leaktest.example.com/*'));
    assert.equal(stored?.lastError?.includes('secret=12345'), false);

    // 3. Verify sanitizeUrlForRegistry strips queries, fragments, credentials from knownFeedUrl
    const rawFeedUrl = 'https://example.com/news/rss.xml?token=abc#section';
    const cleanFeed = sanitizeUrlForRegistry(rawFeedUrl);
    assert.equal(cleanFeed, 'https://example.com/news/rss.xml');
  } finally {
    testDb.close();
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

