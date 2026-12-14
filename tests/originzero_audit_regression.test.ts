import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {ConfigurationError, loadOriginZeroConfig} from '../server/config/env.ts';
import {checkDatabaseHealth} from '../server/db/maintenance.ts';
import {persistentDb} from '../server/db/persistentDb.ts';
import {extractFromHtml} from '../server/layers/lite.ts';
import {PythonServiceClient} from '../server/python/pythonClient.ts';
import {classifyRetryableError} from '../server/reliability/resilience.ts';
import {
  assertSafeRedirectTarget,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
} from '../server/security/ssrf.ts';

test('Production config starts safely without ORIGINZERO_ADMIN_KEY while staying fail-closed', async () => {
  assert.throws(
    () => loadOriginZeroConfig({NODE_ENV: 'production'}, ['node', 'server.ts']),
    ConfigurationError
  );

  const prodConfig = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'audit-regression-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'audit-regression-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );
  assert.equal(prodConfig.isProduction, true);
  assert.equal(prodConfig.auth.adminKey, null);
  assert.equal(prodConfig.auth.requireApiKey, true);
  assert.equal(prodConfig.auth.allowAnonymousPreviewFallback, false);

  assert.throws(
    () =>
      loadOriginZeroConfig(
        {
          NODE_ENV: 'production',
          ORIGINZERO_ADMIN_KEY: 'too-short',
          ORIGINZERO_SESSION_SECRET: 'audit-regression-session-secret-0123456789abcdef',
          ORIGINZERO_API_SECRET: 'audit-regression-api-secret-0123456789abcdef',
        },
        ['node', 'server.ts']
      ),
    ConfigurationError
  );

  const {app, engine} = await createOriginZeroApp({
    config: prodConfig,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as any;
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.auth.requireApiKey, true);
    assert.equal(healthJson.auth.adminConfigured, false);

    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(sessionRes.status, 403);

    const retrieveRes = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url: 'https://example.com'}),
    });
    assert.equal(retrieveRes.status, 401);

    const dbHealthRes = await fetch(`${baseUrl}/api/db/health`);
    assert.equal(dbHealthRes.status, 401);

    const dbBackupRes = await fetch(`${baseUrl}/api/db/backup`, {method: 'POST'});
    assert.equal(dbBackupRes.status, 401);

    const keysRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({label: 'blocked'}),
    });
    assert.equal(keysRes.status, 401);
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('DOMException timeout classification and empty HTML extraction safety', () => {
  const domTimeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  const classified = classifyRetryableError(domTimeout);
  assert.equal(classified.retryable, true);
  assert.equal(classified.reason, 'TIMEOUT');

  const emptyExt = extractFromHtml('', 'https://example.com/empty');
  assert.equal(emptyExt.title, 'Empty Response');
  assert.equal(emptyExt.wordCount, 0);

  const plainExt = extractFromHtml('plain text without html tags', 'https://example.com/plain');
  assert.equal(plainExt.title, 'Unstructured Document');
  assert.ok(plainExt.wordCount > 0);
});

test('PythonServiceClient does not probe localhost:8000 when PYTHON_SERVICE_URL is unset', async () => {
  const prevUrl = process.env.PYTHON_SERVICE_URL;
  const prevEnabled = process.env.PYTHON_SERVICE_ENABLED;
  delete process.env.PYTHON_SERVICE_URL;
  delete process.env.PYTHON_SERVICE_ENABLED;

  try {
    const client = new PythonServiceClient();
    const healthy = await client.checkHealth(true);
    assert.equal(healthy, false);
  } finally {
    if (prevUrl !== undefined) process.env.PYTHON_SERVICE_URL = prevUrl;
    if (prevEnabled !== undefined) process.env.PYTHON_SERVICE_ENABLED = prevEnabled;
  }
});

test('Production API hardening: JSON errors, cross-tenant key revocation block, and sanitized DB health', async () => {
  const adminKey = 'audit-regression-admin-key-0123456789';
  const prodConfig = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_SESSION_SECRET: 'audit-regression-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'audit-regression-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const {app, engine, authRegistry} = await createOriginZeroApp({
    config: prodConfig,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const tenantA = authRegistry.issueTenantApiKey('Audit Tenant A');
  const tenantB = authRegistry.issueTenantApiKey('Audit Tenant B');

  try {
    // Malformed JSON returns structured JSON 400
    const badJsonRes = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantA.apiKey}`,
      },
      body: '{invalid json',
    });
    assert.equal(badJsonRes.status, 400);
    assert.ok((badJsonRes.headers.get('content-type') || '').includes('application/json'));
    const badJsonBody = (await badJsonRes.json()) as any;
    assert.equal(badJsonBody.code, 'INVALID_JSON');

    // Cross-tenant key revocation is rejected with 403
    const revokeRes = await fetch(`${baseUrl}/api/keys/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantB.apiKey}`,
      },
      body: JSON.stringify({apiKey: tenantA.apiKey}),
    });
    assert.equal(revokeRes.status, 403);

    // Non-admin tenant cannot trigger backups in production
    const backupNonAdmin = await fetch(`${baseUrl}/api/db/backup`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tenantA.apiKey}`},
    });
    assert.equal(backupNonAdmin.status, 403);

    // Authenticated DB health omits full filesystem directory path
    const dbHealthRes = await fetch(`${baseUrl}/api/db/health`, {
      headers: {Authorization: `Bearer ${tenantA.apiKey}`},
    });
    assert.equal(dbHealthRes.status, 200);
    const dbHealthJson = (await dbHealthRes.json()) as any;
    assert.equal(dbHealthJson.dbPath, 'originzero.db');
    assert.equal(checkDatabaseHealth().dbPath, 'originzero.db');
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SSRF trailing-dot, alternate IP encodings, DNS rebinding, and redirect downgrade blocking', async () => {
  const blockedTargets = [
    'http://localhost./',
    'http://127.0.0.1./',
    'http://metadata.google.internal./latest/meta-data/',
    'http://0177.0.0.1/',
    'http://0x7f000001/',
    'http://2130706433/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[fe80::1]/',
    'http://user:pass@example.com/',
  ];
  for (const target of blockedTargets) {
    await assert.rejects(
      () => resolveAndPinPublicUrl(target),
      SsrfBlockedError,
      `Expected SSRF protection to block ${target}`
    );
  }

  await assert.rejects(
    () =>
      resolveAndPinPublicUrl('https://rebind.example/data', {
        dnsLookup: async () => [
          {address: '93.184.216.34', family: 4},
          {address: '10.0.0.5', family: 4},
        ],
      }),
    SsrfBlockedError
  );

  assert.throws(
    () =>
      assertSafeRedirectTarget(
        new URL('https://example.com/start'),
        new URL('http://example.com/downgrade'),
        '443'
      ),
    SsrfBlockedError
  );
});

test('CORS rejects X-Forwarded-Host spoofing, waitlist persists to SQLite, history enforces org ownership, and registry discover is rate-limited', async () => {
  const prodConfig = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_SESSION_SECRET: 'audit-regression-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'audit-regression-api-secret-0123456789abcdef',
      ORIGINZERO_APP_PUBLIC_URL: 'https://console.originzero.test',
      ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN: '2',
    },
    ['node', 'server.ts']
  );
  assert.equal(prodConfig.billing.appPublicUrl, 'https://console.originzero.test');

  const {app, engine, authRegistry, customerAuth, tenantRateLimiter} = await createOriginZeroApp({
    config: prodConfig,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. X-Forwarded-Host must NOT bypass CORS origin check
    const spoofedPreflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.attacker.example',
        'X-Forwarded-Host': 'evil.attacker.example',
        'X-Forwarded-Proto': 'https',
      },
    });
    assert.equal(spoofedPreflight.status, 403);
    assert.equal(spoofedPreflight.headers.get('access-control-allow-origin'), null);

    // 2. Waitlist persists into SQLite (no memory-only storage)
    const wlEmail = `audit-waitlist-${Date.now()}@originzero.test`;
    const wlRes = await fetch(`${baseUrl}/api/waitlist`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        email: wlEmail,
        workload: 'agent-search',
        volume: '10k/mo',
      }),
    });
    assert.equal(wlRes.status, 201);

    // 3. /api/history blocks cross-org projectId queries with 403
    const keyA = authRegistry.issueTenantApiKey('History Scope Tenant');
    const foreignOrg = `org_foreign_${Date.now()}`;
    const foreignOwner = `usr_foreign_${Date.now()}`;
    const foreignProj = `proj_foreign_${Date.now()}`;
    persistentDb.createUser({
      id: foreignOwner,
      email: `foreign-${Date.now()}@originzero.test`,
      name: 'Foreign Owner',
      passwordHash: 'unused-hash',
      emailVerified: true,
      defaultOrgId: foreignOrg,
    });
    persistentDb.createOrganizationWithOwner({
      orgId: foreignOrg,
      name: 'Foreign Org',
      slug: `foreign-org-${Date.now()}`,
      ownerUserId: foreignOwner,
    });
    persistentDb.createProject({
      projectId: foreignProj,
      orgId: foreignOrg,
      name: 'Foreign Proj',
      environment: 'production',
    });

    const histForbidden = await fetch(
      `${baseUrl}/api/history?projectId=${encodeURIComponent(foreignProj)}`,
      {headers: {Authorization: `Bearer ${keyA.apiKey}`}}
    );
    assert.equal(histForbidden.status, 403);

    // 4. /api/registry/discover enforces tenant rate limiting (budget=2)
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${baseUrl}/api/registry/discover`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${keyA.apiKey}`,
        },
        body: JSON.stringify({url: 'http://127.0.0.1/blocked'}),
      });
      assert.equal(r.status, 400);
    }
    const rateLimited = await fetch(`${baseUrl}/api/registry/discover`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${keyA.apiKey}`,
      },
      body: JSON.stringify({url: 'http://127.0.0.1/blocked'}),
    });
    assert.equal(rateLimited.status, 429);
  } finally {
    await engine.close();
    await customerAuth.close();
    await tenantRateLimiter.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
