import assert from 'node:assert/strict';
import test from 'node:test';
import {TenantRateLimiter} from '../server/security/rateLimiter.ts';
import {isResendConfigured} from '../server/email/resendService.ts';
import {estimateRetrievalCost} from '../server/billing/costUnits.ts';

test('TenantRateLimiter enforces per-minute budget', () => {
  const limiter = new TenantRateLimiter(3);
  assert.equal(limiter.check('t1').allowed, true);
  assert.equal(limiter.check('t1').allowed, true);
  assert.equal(limiter.check('t1').allowed, true);
  const blocked = limiter.check('t1');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(limiter.check('t2').allowed, true);
});

test('Resend is fail-closed when unconfigured', () => {
  assert.equal(isResendConfigured({}), false);
  assert.equal(isResendConfigured({RESEND_API_KEY: 'x'}), false);
  assert.equal(isResendConfigured({RESEND_API_KEY: 'x', RESEND_FROM_EMAIL: 'a@b.com'}), true);
});

test('cost units remain deterministic for billing ledger', () => {
  assert.equal(estimateRetrievalCost('lite_http', false).costUnits, 1);
  assert.equal(estimateRetrievalCost('live_browser', true).costUnits, 0);
});

test('production runtime secret bootstrap allows CSPRNG fallback when unset and fails closed on strict or weak secrets', async () => {
  const {bootstrapRuntimeSecrets} = await import('../server/config/secretsManager.ts');
  const {loadOriginZeroConfig, ConfigurationError} = await import('../server/config/env.ts');
  const keys = [
    'NODE_ENV',
    'ORIGINZERO_SESSION_SECRET',
    'ORIGINZERO_API_SECRET',
    'ORIGINZERO_REQUIRE_SESSION_SECRET',
    'INFISICAL_CLIENT_ID',
    'INFISICAL_CLIENT_SECRET',
    'INFISICAL_PROJECT_ID',
  ] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    process.env.NODE_ENV = 'production';

    // Default Cloud Run boot without env secrets succeeds via in-memory CSPRNG fallback
    const fallbackBoot = await bootstrapRuntimeSecrets();
    assert.equal(fallbackBoot.source, 'env');
    assert.equal(process.env.ORIGINZERO_SESSION_SECRET, undefined);
    const fallbackCfg = loadOriginZeroConfig({NODE_ENV: 'production'}, ['node', 'server.ts']);
    assert.equal(fallbackCfg.auth.sessionSecretSource, 'generated_ephemeral');
    assert.ok(fallbackCfg.auth.sessionSecret.length >= 64);

    // Explicit strict mode fails closed when ORIGINZERO_SESSION_SECRET is missing
    process.env.ORIGINZERO_REQUIRE_SESSION_SECRET = 'true';
    await assert.rejects(() => bootstrapRuntimeSecrets(), ConfigurationError);
    assert.throws(
      () => loadOriginZeroConfig({NODE_ENV: 'production', ORIGINZERO_REQUIRE_SESSION_SECRET: 'true'}, ['node', 'server.ts']),
      ConfigurationError
    );

    // Short secret fails closed even when strict flag is off
    delete process.env.ORIGINZERO_REQUIRE_SESSION_SECRET;
    process.env.ORIGINZERO_SESSION_SECRET = 'too-short';
    await assert.rejects(() => bootstrapRuntimeSecrets(), ConfigurationError);

    process.env.ORIGINZERO_SESSION_SECRET = 'prod-boot-session-secret-0123456789abcdef';
    const ok = await bootstrapRuntimeSecrets();
    assert.equal(ok.source, 'env');
    assert.equal(process.env.ORIGINZERO_API_SECRET, undefined);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('LIVE disabled renderers expose a machine-readable reason code', async () => {
  const {loadOriginZeroConfig} = await import('../server/config/env.ts');
  const {createBrowserRenderer} = await import('../server/layers/live.ts');
  const off = loadOriginZeroConfig({NODE_ENV: 'test', ORIGINZERO_LIVE_ENABLED: 'false'}, ['node', 'server.ts']);
  const offRenderer = createBrowserRenderer(off.browserService);
  assert.equal(offRenderer.mode, 'disabled');
  assert.equal(offRenderer.disabledReasonCode, 'disabled_by_config');

  const lowMem = loadOriginZeroConfig(
    {NODE_ENV: 'test', ORIGINZERO_LIVE_MIN_MEMORY_MB: '512', PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: process.execPath},
    ['node', 'server.ts']
  );
  const lowMemRenderer = createBrowserRenderer(lowMem.browserService, () => 256);
  assert.equal(lowMemRenderer.mode, 'disabled');
  assert.equal(lowMemRenderer.disabledReasonCode, 'insufficient_memory');
});

test('/api/health reports liveDisabledReason only when LIVE is disabled', async () => {
  const http = await import('node:http');
  const {loadOriginZeroConfig} = await import('../server/config/env.ts');
  const {createOriginZeroApp} = await import('../server.ts');
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'health-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'health-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );
  const {app, engine, mcpServer, customerAuth, tenantRateLimiter} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as {status: string; browserMode: string; liveDisabledReason?: string; layers: {live: string}};
    assert.equal(json.status, 'ok');
    assert.equal(json.browserMode, 'disabled');
    assert.equal(json.layers.live, 'disabled');
    assert.equal(json.liveDisabledReason, 'disabled_by_config');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([mcpServer.close(), engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
  }
});

test('production API surface: Bearer and X-API-Key auth, preview auth forced off, admin routes fail closed', async () => {
  const http = await import('node:http');
  const {loadOriginZeroConfig} = await import('../server/config/env.ts');
  const {createOriginZeroApp} = await import('../server.ts');
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ALLOW_PREVIEW_AUTH: 'true',
      ORIGINZERO_REQUIRE_API_KEY: 'false',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'surface-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'surface-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );
  assert.equal(cfg.auth.allowPreviewAuth, false);
  assert.equal(cfg.auth.requireApiKey, true);

  const {app, engine, mcpServer, customerAuth, tenantRateLimiter, authRegistry} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const issued = authRegistry.issueTenantApiKey('Surface Test Tenant');

    assert.equal((await fetch(`${base}/api/history`)).status, 401);
    assert.equal(
      (await fetch(`${base}/api/history`, {headers: {Authorization: 'Bearer oz_live_invalid_key_value'}})).status,
      401
    );
    assert.equal((await fetch(`${base}/api/history`, {headers: {Authorization: `Bearer ${issued.apiKey}`}})).status, 200);
    assert.equal((await fetch(`${base}/api/history`, {headers: {'X-API-Key': issued.apiKey}})).status, 200);

    const preview = await fetch(`${base}/api/auth/session`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: '{}',
    });
    assert.equal(preview.status, 403);
    assert.equal(((await preview.json()) as {code: string}).code, 'PREVIEW_AUTH_DISABLED');

    const backup = await fetch(`${base}/api/db/backup`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${issued.apiKey}`},
    });
    assert.equal(backup.status, 403);

    const health = (await (await fetch(`${base}/api/health`)).json()) as {auth: {adminConfigured: boolean}};
    assert.equal(health.auth.adminConfigured, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([mcpServer.close(), engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
  }
});

test('SQLite backup is a consistent snapshot that includes WAL-resident rows', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {DatabaseSync} = await import('node:sqlite');
  const {createDatabaseBackup} = await import('../server/db/maintenance.ts');
  const {persistentDb} = await import('../server/db/persistentDb.ts');
  const email = `backup-wal-${Date.now()}@originzero.test`;
  persistentDb.saveWaitlist({email, workload: 'backup-test', volume: '1', submittedAt: new Date().toISOString()});
  const result = createDatabaseBackup();
  assert.equal(result.success, true);
  const fullPath = path.join(process.cwd(), 'data', 'backups', result.backupPath);
  try {
    const copy = new DatabaseSync(fullPath, {readOnly: true});
    try {
      assert.equal((copy.prepare('PRAGMA integrity_check').get() as {integrity_check: string}).integrity_check, 'ok');
      const row = copy.prepare('SELECT email FROM waitlist_submissions WHERE email = ?').get(email) as {email: string} | undefined;
      assert.equal(row?.email, email);
    } finally {
      copy.close();
    }
  } finally {
    fs.rmSync(fullPath, {force: true});
  }
});
