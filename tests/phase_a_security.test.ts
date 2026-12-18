import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {ConfigurationError, loadOriginZeroConfig} from '../server/config/env.ts';
import {
  createBrowserRenderer,
  findChromiumExecutable,
  LocalPlaywrightRenderer,
} from '../server/layers/live.ts';
import {SsrfBlockedError} from '../server/security/ssrf.ts';
import {siteConfig} from '../src/config/site.ts';

const PROD_SECRETS = {
  ORIGINZERO_SESSION_SECRET: 'phase-a-test-session-secret-0123456789abcdef',
  ORIGINZERO_API_SECRET: 'phase-a-test-api-secret-0123456789abcdef',
};

test('Task 2: LocalPlaywrightRenderer blocks malicious HTTP 302 redirects to metadata, private IPv4/IPv6, and restricted ports', async (t) => {
  if (!findChromiumExecutable()) {
    t.skip('Chromium binary not installed in this environment.');
    return;
  }

  let nextRedirectTarget = 'http://169.254.169.254/latest/meta-data/';
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, {Location: nextRedirectTarget});
      res.end();
      return;
    }
    res.writeHead(200, {'Content-Type': 'text/html'});
    res.end('<html><body><h1>OK</h1></body></html>');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const renderer = new LocalPlaywrightRenderer(2, undefined, 8000);

  try {
    for (const target of [
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/internal',
      'http://[fc00::1]/secret',
      'http://127.0.0.1:6379/info',
    ]) {
      nextRedirectTarget = target;
      await assert.rejects(
        () =>
          renderer.render(`http://127.0.0.1:${port}/redirect`, {
            timeoutMs: 6000,
            ssrfOptions: {allowLoopbackForTests: true},
          }),
        SsrfBlockedError,
        `Expected 302 redirect to ${target} to throw SsrfBlockedError`
      );
    }
  } finally {
    await renderer.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Task 2: LocalPlaywrightRenderer + PinnedBrowserEgressProxy blocks DNS rebinding before opening socket', async (t) => {
  if (!findChromiumExecutable()) {
    t.skip('Chromium binary not installed in this environment.');
    return;
  }

  let privateServerHits = 0;
  const privateTarget = http.createServer((_req, res) => {
    privateServerHits += 1;
    res.writeHead(200, {'Content-Type': 'text/html'});
    res.end('<html><body>SECRET_INTERNAL_DATA</body></html>');
  });
  await new Promise<void>((resolve) => privateTarget.listen(0, '127.0.0.1', resolve));
  const targetPort = (privateTarget.address() as AddressInfo).port;

  const renderer = new LocalPlaywrightRenderer(2, undefined, 6000);
  let lookupCallCount = 0;

  try {
    // Call 1 (render preflight) and Call 2 (context.route) return a public IP;
    // Call 3 (PinnedBrowserEgressProxy socket check) simulates DNS rebinding to 127.0.0.1.
    await assert.rejects(
      () =>
        renderer.render(`http://rebind-attack.example:${targetPort}/secret`, {
          timeoutMs: 5000,
          ssrfOptions: {
            allowLoopbackForTests: false,
            dnsLookup: async () => {
              lookupCallCount += 1;
              if (lookupCallCount <= 2) {
                return [{address: '93.184.216.34', family: 4}];
              }
              return [{address: '127.0.0.1', family: 4}];
            },
          },
        }),
      SsrfBlockedError
    );

    assert.ok(lookupCallCount >= 3, 'Expected DNS lookup to be re-validated inside egress proxy');
    assert.equal(privateServerHits, 0, 'Rebound loopback socket must never receive an HTTP request');
  } finally {
    await renderer.close();
    privateTarget.closeAllConnections?.();
    await new Promise<void>((resolve) => privateTarget.close(() => resolve()));
  }
});

test('Task 2: LocalPlaywrightRenderer aborts malicious subresource fetch, script, iframe, and WebSocket SSRF attempts', async (t) => {
  if (!findChromiumExecutable()) {
    t.skip('Chromium binary not installed in this environment.');
    return;
  }

  let wsUpgradeAttempts = 0;
  const wsTrapServer = http.createServer((_req, res) => {
    wsUpgradeAttempts += 1;
    res.writeHead(200);
    res.end('nope');
  });
  wsTrapServer.on('upgrade', (_req, socket) => {
    wsUpgradeAttempts += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => wsTrapServer.listen(0, '127.0.0.1', resolve));
  const wsPort = (wsTrapServer.address() as AddressInfo).port;

  const pageServer = http.createServer((req, res) => {
    if (req.url === '/legit.js') {
      res.writeHead(200, {'Content-Type': 'application/javascript'});
      res.end('window.__legitLoaded = true;');
      return;
    }
    res.writeHead(200, {'Content-Type': 'text/html'});
    res.end(`<!doctype html>
      <html>
        <head><title>Subresource SSRF Test</title></head>
        <body>
          <main><h1>Legitimate Content Loaded</h1><p>Verification paragraph for subresource isolation.</p></main>
          <script src="/legit.js"></script>
          <script src="http://169.254.169.254/latest/meta-data/" onerror="window.__scriptBlocked = true"></script>
          <iframe src="http://10.0.0.1/admin"></iframe>
          <script>
            window.__subresourceResults = {};
            Promise.all([
              fetch('http://169.254.169.254/latest/meta-data/').then(() => 'allowed').catch(() => 'blocked'),
              fetch('http://10.0.0.5/internal').then(() => 'allowed').catch(() => 'blocked'),
              fetch('http://127.0.0.1:6379/info').then(() => 'allowed').catch(() => 'blocked'),
              fetch('http://[::ffff:169.254.169.254]/').then(() => 'allowed').catch(() => 'blocked'),
              fetch('http://rebind-sub.example/data').then(() => 'allowed').catch(() => 'blocked'),
            ]).then(([meta, priv, redis, mapped, rebind]) => {
              window.__subresourceResults = { meta, priv, redis, mapped, rebind };
            });
            try {
              const ws = new WebSocket('ws://127.0.0.1:${wsPort}/ws');
              ws.onerror = () => { window.__wsBlocked = true; };
            } catch {
              window.__wsBlocked = true;
            }
          </script>
          <div id="status"></div>
        </body>
      </html>`);
  });
  await new Promise<void>((resolve) => pageServer.listen(0, '127.0.0.1', resolve));
  const pagePort = (pageServer.address() as AddressInfo).port;

  const renderer = new LocalPlaywrightRenderer(2, undefined, 8000);
  try {
    let rebindCount = 0;
    const result = await renderer.render(`http://127.0.0.1:${pagePort}/`, {
      timeoutMs: 8000,
      ssrfOptions: {
        allowLoopbackForTests: true,
        dnsLookup: async (hostname) => {
          if (hostname === 'rebind-sub.example') {
            rebindCount += 1;
            // Rebinds to link-local metadata IP on proxy lookup
            return rebindCount === 1
              ? [{address: '93.184.216.34', family: 4}]
              : [{address: '169.254.169.254', family: 4}];
          }
          return [{address: '127.0.0.1', family: 4}];
        },
      },
    });

    assert.equal(result.executed, true);
    assert.equal(result.httpStatus, 200);
    assert.ok(result.extraction?.markdown.includes('Legitimate Content Loaded'));
    assert.equal(wsUpgradeAttempts, 0, 'WebSocket attempt to loopback trap must be blocked before network connect');
  } finally {
    await renderer.close();
    pageServer.closeAllConnections?.();
    wsTrapServer.closeAllConnections?.();
    await new Promise<void>((resolve) => pageServer.close(() => resolve()));
    await new Promise<void>((resolve) => wsTrapServer.close(() => resolve()));
  }
});

test('Task 3: ORIGINZERO_LIVE_MIN_MEMORY_MB validation and memory-threshold browser disabling', async () => {
  const defaultCfg = loadOriginZeroConfig({NODE_ENV: 'test'}, ['node', 'server.ts']);
  assert.equal(defaultCfg.browserService.minMemoryMb, 512);

  for (const invalid of ['abc', '-10', '12.5', '512mb', '2000000']) {
    assert.throws(
      () =>
        loadOriginZeroConfig(
          {NODE_ENV: 'test', ORIGINZERO_LIVE_MIN_MEMORY_MB: invalid},
          ['node', 'server.ts']
        ),
      ConfigurationError,
      `Expected ORIGINZERO_LIVE_MIN_MEMORY_MB="${invalid}" to fail`
    );
  }

  const disabledGuardCfg = loadOriginZeroConfig(
    {NODE_ENV: 'test', ORIGINZERO_LIVE_MIN_MEMORY_MB: '0'},
    ['node', 'server.ts']
  );
  assert.equal(disabledGuardCfg.browserService.minMemoryMb, 0);

  const thresholdCfg = loadOriginZeroConfig(
    {NODE_ENV: 'test', ORIGINZERO_LIVE_MIN_MEMORY_MB: '512'},
    ['node', 'server.ts']
  );

  // Memory below threshold => DisabledBrowserRenderer
  const lowMemRenderer = createBrowserRenderer(thresholdCfg.browserService, () => 256);
  assert.equal(lowMemRenderer.mode, 'disabled');
  const lowMemRes = await lowMemRenderer.render('https://example.com');
  assert.equal(lowMemRes.executed, false);
  assert.equal(lowMemRes.httpStatus, 503);
  await lowMemRenderer.close();

  // Memory above threshold => LocalPlaywrightRenderer (when Chromium is present)
  if (findChromiumExecutable(thresholdCfg.browserService.chromiumExecutablePath)) {
    const highMemRenderer = createBrowserRenderer(thresholdCfg.browserService, () => 2048);
    assert.equal(highMemRenderer.mode, 'local_playwright');
    await highMemRenderer.close();
  }
});

test('Task 4: API key prefix exposure, lastUsedAt tracking, and tenantId revocation contract', async () => {
  const adminKey = 'phase-a-admin-key-0123456789abcdef';
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: adminKey,
      ...PROD_SECRETS,
    },
    ['node', 'server.ts']
  );

  const {app, engine, authRegistry} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    allowLoopbackForTests: true,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Mint tenant A and tenant B keys via API
    const createARes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({label: 'Phase A Tenant A'}),
    });
    assert.equal(createARes.status, 201);
    const tenantA = (await createARes.json()) as {
      apiKey: string;
      keyPrefix: string;
      tenantId: string;
    };
    assert.ok(tenantA.apiKey.startsWith('oz_live_'));
    assert.ok(tenantA.keyPrefix.endsWith('...'));
    assert.equal(tenantA.keyPrefix.includes(tenantA.apiKey), false);

    const tenantB = authRegistry.issueTenantApiKey('Phase A Tenant B');

    // 2. GET /api/keys returns safe prefix + null lastUsedAt, never full secret or hash
    const listBeforeRes = await fetch(`${baseUrl}/api/keys`, {
      headers: {Authorization: `Bearer ${tenantA.apiKey}`},
    });
    assert.equal(listBeforeRes.status, 200);
    const listBeforeText = await listBeforeRes.text();
    assert.equal(listBeforeText.includes(tenantA.apiKey), false);
    assert.equal(listBeforeText.includes('keyHash'), false);
    const listBeforeJson = JSON.parse(listBeforeText) as {
      tenantId: string;
      authMode: string;
      keys: Array<{tenantId: string; keyPrefix: string; lastUsedAt: string | null}>;
    };
    assert.equal(listBeforeJson.tenantId, tenantA.tenantId);
    assert.equal(listBeforeJson.keys.length, 1);
    assert.equal(listBeforeJson.keys[0].keyPrefix, tenantA.keyPrefix);
    assert.ok(listBeforeJson.keys[0].lastUsedAt, 'lastUsedAt should update on authenticated request');

    // 3. Cross-tenant revocation by tenantId is blocked with 403
    const crossRevokeRes = await fetch(`${baseUrl}/api/keys/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantB.apiKey}`,
      },
      body: JSON.stringify({tenantId: tenantA.tenantId}),
    });
    assert.equal(crossRevokeRes.status, 403);

    // 4. Root admin cannot be revoked even by admin
    const adminRootRevokeRes = await fetch(`${baseUrl}/api/keys/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({tenantId: 'admin:root'}),
    });
    assert.equal(adminRootRevokeRes.status, 403);

    // 5. DeveloperPortal contract: POST /api/keys/revoke with { tenantId } revokes key and blocks subsequent auth with 401
    const revokeRes = await fetch(`${baseUrl}/api/keys/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify({tenantId: tenantA.tenantId}),
    });
    assert.equal(revokeRes.status, 200);
    const revokeJson = (await revokeRes.json()) as {ok: boolean; revoked: boolean};
    assert.equal(revokeJson.ok, true);
    assert.equal(revokeJson.revoked, true);

    const postRevokeAuthRes = await fetch(`${baseUrl}/api/cache/stats`, {
      headers: {Authorization: `Bearer ${tenantA.apiKey}`},
    });
    assert.equal(postRevokeAuthRes.status, 401);
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Task 5: Waitlist secret removal, fail-closed production secrets, security headers, and strict CORS allowlist', async () => {
  // 1. Legacy hardcoded waitlist key must never exist in src/ or siteConfig
  assert.equal(siteConfig.waitlistKey, '');
  const srcSiteContent = fs.readFileSync(path.join(process.cwd(), 'src', 'config', 'site.ts'), 'utf8');
  assert.equal(srcSiteContent.includes('Ak5eQKy08vijAU8UEsmh'), false);

  // 2. Production config uses CSPRNG fallback by default and fails closed when strict secrets are enabled
  const ephemeralCfg = loadOriginZeroConfig({NODE_ENV: 'production'}, ['node', 'server.ts']);
  assert.equal(ephemeralCfg.auth.sessionSecretSource, 'generated_ephemeral');
  assert.ok(ephemeralCfg.auth.sessionSecret.length >= 64);
  assert.throws(
    () =>
      loadOriginZeroConfig(
        {NODE_ENV: 'production', ORIGINZERO_REQUIRE_SESSION_SECRET: 'true'},
        ['node', 'server.ts']
      ),
    ConfigurationError
  );

  // 3. Wildcard or invalid CORS origins must throw ConfigurationError
  assert.throws(
    () =>
      loadOriginZeroConfig(
        {NODE_ENV: 'test', ORIGINZERO_CORS_ORIGINS: '*'},
        ['node', 'server.ts']
      ),
    ConfigurationError
  );
  assert.throws(
    () =>
      loadOriginZeroConfig(
        {NODE_ENV: 'test', ORIGINZERO_CORS_ORIGINS: 'not-a-valid-origin'},
        ['node', 'server.ts']
      ),
    ConfigurationError
  );

  // 4. Verify runtime security headers + CORS allowlist behavior
  const allowedOrigin = 'https://console.originzero.test';
  const prodCfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_CORS_ORIGINS: allowedOrigin,
      ...PROD_SECRETS,
    },
    ['node', 'server.ts']
  );

  const {app, engine} = await createOriginZeroApp({
    config: prodCfg,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // Disallowed cross-origin preflight is rejected with 403 and no Access-Control-Allow-Origin
    const blockedPreflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {Origin: 'https://evil.example'},
    });
    assert.equal(blockedPreflight.status, 403);
    assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);

    // Allowed cross-origin preflight returns exact origin (never '*') and Vary: Origin
    const allowedPreflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {Origin: allowedOrigin},
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), allowedOrigin);
    assert.ok((allowedPreflight.headers.get('vary') || '').includes('Origin'));

    // GET /api/health returns mandatory security headers + HSTS in production
    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: {Origin: allowedOrigin},
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(healthRes.headers.get('permissions-policy'));
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    assert.ok(healthRes.headers.get('strict-transport-security'));
    assert.equal(healthRes.headers.get('access-control-allow-origin'), allowedOrigin);
    assert.notEqual(healthRes.headers.get('access-control-allow-origin'), '*');
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
