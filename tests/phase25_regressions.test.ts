import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {GhostCache} from '../server/layers/ghost.ts';
import {findChromiumExecutable, LocalPlaywrightRenderer} from '../server/layers/live.ts';
import {createOriginZeroApp} from '../server.ts';

const ADMIN_KEY = 'oz_admin_phase25_test_secret_key_012345';
let appServer: http.Server;
let appBaseUrl = '';
let closeOriginZeroApp: (() => Promise<void>) | null = null;
let fixtureServer: http.Server;
let fixtureBaseUrl = '';
const createdBackups: string[] = [];

before(async () => {
  // Small local fixture server for legacy /api/benchmark and Playwright tests
  fixtureServer = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/article') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(`<!doctype html>
        <html><head><title>Phase 2.5 Test Article</title></head>
        <body><article><h1>Phase 2.5 Test Article</h1>
        <p>${'Verified measured retrieval content without simulated benchmarks. '.repeat(20)}</p>
        </article></body></html>`);
      return;
    }
    if (reqPath === '/forbidden') {
      res.writeHead(403, {'Content-Type': 'text/html; charset=utf-8'});
      res.end('<html><head><title>Access Denied</title></head><body>Forbidden</body></html>');
      return;
    }
    if (reqPath === '/spa-heavy') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html>
        <html><head><title>Heavy SPA</title></head>
        <body><div id="root"></div>
        <script>
          document.getElementById('root').innerHTML = '<h1>Hydrated SPA</h1><p>${'Loaded cleanly. '.repeat(25)}</p>';
          fetch('/chunk-1').then(() => fetch('/chunk-2')).catch(() => {});
        </script></body></html>`);
      return;
    }
    if (reqPath === '/chunk-1' || reqPath === '/chunk-2') {
      const payload = 'X'.repeat(96 * 1024);
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'Content-Length': String(Buffer.byteLength(payload)),
      });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => {
    fixtureServer.listen(0, '127.0.0.1', () => {
      const port = (fixtureServer.address() as AddressInfo).port;
      fixtureBaseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });

  const cfg = loadOriginZeroConfig({
    ...process.env,
    NODE_ENV: 'test',
    ORIGINZERO_ADMIN_KEY: ADMIN_KEY,
    ORIGINZERO_REQUIRE_API_KEY: 'false',
    ORIGINZERO_SESSION_SECRET: 'phase25-session-secret-0123456789abcdef',
    ORIGINZERO_API_SECRET: 'phase25-api-secret-0123456789abcdef', // gitleaks:allow
    BROWSER_SERVICE_ENABLED: 'false',
  });

  const created = await createOriginZeroApp({
    config: cfg,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  closeOriginZeroApp = () => created.engine.close();
  appServer = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => appServer.once('listening', () => resolve()));
  const port = (appServer.address() as AddressInfo).port;
  appBaseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  for (const file of createdBackups) {
    try {
      fs.unlinkSync(file);
    } catch {}
  }
  await closeOriginZeroApp?.();
  appServer.closeAllConnections?.();
  await new Promise<void>((resolve) => appServer.close(() => resolve()));
  fixtureServer.closeAllConnections?.();
  await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
});

test('P0.3: /api/db/health and /api/db/backup reject unauthenticated callers', async () => {
  const healthUnauth = await fetch(`${appBaseUrl}/api/db/health`);
  assert.equal(healthUnauth.status, 401);

  const backupUnauth = await fetch(`${appBaseUrl}/api/db/backup`, {method: 'POST'});
  assert.equal(backupUnauth.status, 401);
});

test('P0.3: /api/db/health masks host path for non-admin and /api/db/backup requires admin when admin key configured', async () => {
  const issueRes = await fetch(`${appBaseUrl}/api/keys`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({label: 'p25-tenant-check'}),
  });
  assert.equal(issueRes.status, 201);
  const tenantKey = ((await issueRes.json()) as {apiKey: string}).apiKey;

  const tenantHealth = await fetch(`${appBaseUrl}/api/db/health`, {
    headers: {Authorization: `Bearer ${tenantKey}`},
  });
  assert.equal(tenantHealth.status, 200);
  const thJson = (await tenantHealth.json()) as {status: string; dbPath: string; sizeBytes: number};
  assert.equal(thJson.status, 'healthy');
  assert.equal(thJson.dbPath, 'originzero.db');

  const tenantBackup = await fetch(`${appBaseUrl}/api/db/backup`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${tenantKey}`},
  });
  assert.equal(tenantBackup.status, 403);

  const adminBackup = await fetch(`${appBaseUrl}/api/db/backup`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${ADMIN_KEY}`},
  });
  assert.equal(adminBackup.status, 200);
  const abJson = (await adminBackup.json()) as {success: boolean; backupPath: string; sizeBytes: number};
  assert.equal(abJson.success, true);
  assert.ok(abJson.sizeBytes > 0);
  if (abJson.backupPath && abJson.backupPath.includes('originzero-backup-')) {
    createdBackups.push(abJson.backupPath);
  }

  // Clean up test tenant key via admin
  const cleanup = await fetch(`${appBaseUrl}/api/keys/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({apiKey: tenantKey}),
  });
  assert.equal(cleanup.status, 200);
});

test('P0.3: /api/keys/revoke blocks cross-tenant revocation and allows self/admin revocation', async () => {
  const mint = async (label: string) => {
    const r = await fetch(`${appBaseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ADMIN_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label}),
    });
    assert.equal(r.status, 201);
    return ((await r.json()) as {apiKey: string}).apiKey;
  };

  const keyA = await mint('p25-tenant-a');
  const keyB = await mint('p25-tenant-b');

  // Unauthenticated revoke rejected
  const unauth = await fetch(`${appBaseUrl}/api/keys/revoke`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({apiKey: keyA}),
  });
  assert.equal(unauth.status, 401);

  // Tenant A cannot revoke Tenant B's key
  const cross = await fetch(`${appBaseUrl}/api/keys/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${keyA}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({apiKey: keyB}),
  });
  assert.equal(cross.status, 403);

  // Tenant B's key must still work
  const stillValid = await fetch(`${appBaseUrl}/api/db/health`, {
    headers: {Authorization: `Bearer ${keyB}`},
  });
  assert.equal(stillValid.status, 200);

  // Tenant A CAN revoke its own key
  const selfRevoke = await fetch(`${appBaseUrl}/api/keys/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${keyA}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({apiKey: keyA}),
  });
  assert.equal(selfRevoke.status, 200);
  const selfJson = (await selfRevoke.json()) as {ok: boolean; revoked: boolean};
  assert.equal(selfJson.revoked, true);

  // Revoked key A is now rejected
  const afterRevoke = await fetch(`${appBaseUrl}/api/db/health`, {
    headers: {Authorization: `Bearer ${keyA}`},
  });
  assert.equal(afterRevoke.status, 401);

  // Admin can revoke Tenant B's key
  const adminRevoke = await fetch(`${appBaseUrl}/api/keys/revoke`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({apiKey: keyB}),
  });
  assert.equal(adminRevoke.status, 200);
  assert.equal(((await adminRevoke.json()) as {revoked: boolean}).revoked, true);
});

test('P0.4: GhostCache.revalidate304 preserves max-age=0 and evicts no-store/private', async () => {
  const ghost = new GhostCache({defaultTtlSeconds: 300, valkeyUrl: null});
  const url = 'https://example.com/revalidate-test';

  await ghost.store({
    tenantId: 'tenant:t1',
    url,
    httpStatus: 200,
    contentType: 'text/html',
    etag: '"v1"',
    cacheControl: 'public, max-age=0',
    contentHash: 'abc',
    markdown: '# Hello',
    structuredJson: {title: 'Hello'},
    title: 'Hello',
    qualityScore: 80,
    selectedTier: 'Direct HTTP + Readability',
    selectedLayer: 'lite_http',
    tierCode: 'tier_2_http',
    steps: [],
  });

  // Revalidate with explicit max-age=0: MUST NOT coerce to 300s default!
  const refreshedZero = await ghost.revalidate304('tenant:t1', url, {
    etag: '"v1"',
    cacheControl: 'public, max-age=0',
  });
  assert.notEqual(refreshedZero, null);
  assert.equal(refreshedZero?.maxAgeSeconds, 0);
  assert.equal(refreshedZero?.expiresAt, refreshedZero?.cachedAt);

  // Lookup should immediately require revalidation (not return fresh hit)
  const afterZero = await ghost.lookup('tenant:t1', url, 'balanced');
  assert.equal(afterZero.kind, 'stale_revalidate');

  // Revalidate with absent max-age: SHOULD inherit defaultTtlSeconds (300)
  const refreshedDefault = await ghost.revalidate304('tenant:t1', url, {
    etag: '"v2"',
    cacheControl: 'public',
  });
  assert.equal(refreshedDefault?.maxAgeSeconds, 300);

  // Revalidate with no-store: SHOULD evict and return null
  const evicted = await ghost.revalidate304('tenant:t1', url, {
    cacheControl: 'no-store',
  });
  assert.equal(evicted, null);
  const afterEvict = await ghost.lookup('tenant:t1', url, 'balanced');
  assert.equal(afterEvict.kind, 'miss');

  await ghost.close();
});

test('P0.4: legacy POST /api/benchmark returns only real measured execution without fabricated rows', async () => {
  const okRes = await fetch(`${appBaseUrl}/api/benchmark`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({url: `${fixtureBaseUrl}/article`}),
  });
  assert.equal(okRes.status, 200);
  const okData = (await okRes.json()) as {
    url: string;
    measured: boolean;
    sampleCount: number;
    results: Array<{
      engine: string;
      success: boolean;
      p50LatencyMs: number;
      p95LatencyMs: number;
      browserFallbackFreq: string;
      resultStatus: string;
    }>;
  };
  assert.equal(okData.measured, true);
  assert.equal(okData.sampleCount, 1);
  assert.equal(okData.results.length, 1);
  assert.equal(okData.results[0].engine, 'OriginZero Auto (Hybrid)');
  assert.equal(okData.results[0].success, true);
  assert.equal(okData.results[0].p50LatencyMs, okData.results[0].p95LatencyMs);
  assert.equal(okData.results[0].browserFallbackFreq, '0%');

  // HTTP 403 must report success: false (not unconditional true)
  const forbiddenRes = await fetch(`${appBaseUrl}/api/benchmark`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({url: `${fixtureBaseUrl}/forbidden`}),
  });
  assert.equal(forbiddenRes.status, 200);
  const fData = (await forbiddenRes.json()) as {
    results: Array<{success: boolean; httpStatus: number; resultStatus: string}>;
  };
  assert.equal(fData.results[0].success, false);
  assert.equal(fData.results[0].httpStatus, 403);
  assert.equal(fData.results[0].resultStatus, 'access_restricted');
});

test('P0.5: LocalPlaywrightRenderer recycles browser after maxRendersPerBrowser and recovers from crash', async (t) => {
  const execPath = findChromiumExecutable();
  if (!execPath) {
    t.skip('No local Chromium executable available in this environment');
    return;
  }

  const renderer = new LocalPlaywrightRenderer(1, execPath, 8000, {
    maxRendersPerBrowser: 2,
    maxTotalBytesPerRender: 64 * 1024,
  });

  try {
    const r1 = await renderer.render(`${fixtureBaseUrl}/spa-heavy`, {
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(r1.executed, true);
    assert.ok(r1.extraction?.markdown.includes('Hydrated SPA'));
    assert.equal(renderer.getPoolStats().totalLaunches, 1);
    assert.equal(renderer.getPoolStats().totalRecycles, 0);
    assert.equal(renderer.getPoolStats().rendersSinceLaunch, 1);

    // 2nd render hits maxRendersPerBrowser=2 and triggers automatic clean recycle
    const r2 = await renderer.render(`${fixtureBaseUrl}/article`, {
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(r2.executed, true);
    assert.equal(renderer.getPoolStats().totalRecycles, 1);
    assert.equal(renderer.getPoolStats().connected, false);

    // 3rd render transparently relaunches Chromium
    const r3 = await renderer.render(`${fixtureBaseUrl}/article`, {
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(r3.executed, true);
    assert.equal(renderer.getPoolStats().totalLaunches, 2);

    // Simulate unexpected browser crash via direct close of underlying handle
    const active = (renderer as unknown as {activeBrowser: {close: () => Promise<void>} | null}).activeBrowser;
    assert.notEqual(active, null);
    await active!.close();
    assert.equal(renderer.getPoolStats().connected, false);
    assert.ok(renderer.getPoolStats().totalDisconnectRecoveries >= 1);

    // Next render recovers cleanly by launching a fresh browser
    const r4 = await renderer.render(`${fixtureBaseUrl}/article`, {
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.equal(r4.executed, true);
    assert.equal(renderer.getPoolStats().totalLaunches, 3);
  } finally {
    await renderer.close();
  }
});

test('P0.1/P0.3 static audit: docker-compose has no hardcoded secret and python-engine has zero httpx egress imports', () => {
  const compose = fs.readFileSync(path.join(process.cwd(), 'docker-compose.yml'), 'utf8');
  assert.equal(compose.includes('oz_internal_secret_token_12345'), false);
  assert.ok(compose.includes('internal: true'));
  assert.equal(compose.includes('"6379:6379"'), false);
  assert.equal(compose.includes('"8000:8000"'), false);

  const pyExtractors = fs.readFileSync(path.join(process.cwd(), 'python-engine', 'extractors.py'), 'utf8');
  assert.equal(/\bimport\s+httpx\b/.test(pyExtractors), false);
  assert.equal(pyExtractors.includes('extract_with_crawl4ai'), false);
  assert.equal(pyExtractors.includes('extract_with_scrapling'), false);

  const pySecurity = fs.readFileSync(path.join(process.cwd(), 'python-engine', 'security.py'), 'utf8');
  assert.equal(pySecurity.includes('dev-unsecured'), false);
  assert.ok(pySecurity.includes('hmac.compare_digest'));
});
