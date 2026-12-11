import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {ConfigurationError, loadOriginZeroConfig} from '../server/config/env.ts';
import {checkDatabaseHealth} from '../server/db/maintenance.ts';
import {extractFromHtml} from '../server/layers/lite.ts';
import {PythonServiceClient} from '../server/python/pythonClient.ts';
import {classifyRetryableError} from '../server/reliability/resilience.ts';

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
