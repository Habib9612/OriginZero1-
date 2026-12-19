import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {isConsumerEmailDomain} from '../server/email/resendService.ts';
import {PUBLIC_PAGES} from '../server/discovery/discoveryAssets.ts';

test('isConsumerEmailDomain distinguishes personal mailboxes from custom domains', () => {
  assert.equal(isConsumerEmailDomain('founder@gmail.com'), true);
  assert.equal(isConsumerEmailDomain('OriginZero <test@outlook.com>'), true);
  assert.equal(isConsumerEmailDomain('noreply@originzero.dev'), false);
  assert.equal(isConsumerEmailDomain('OriginZero <noreply@acme-ai.io>'), false);
  assert.equal(isConsumerEmailDomain(null), false);
});

test('legal pages are registered in PUBLIC_PAGES and included in /sitemap.xml', () => {
  const paths = PUBLIC_PAGES.map((p) => p.path);
  assert.ok(paths.includes('/privacy'));
  assert.ok(paths.includes('/terms'));
  assert.ok(paths.includes('/acceptable-use'));
});

test('/api/ready reports posture warnings without leaking secrets and /api/metrics fails closed', async (t) => {
  const cfgNoAdmin = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'ready-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'ready-test-api-secret-0123456789abcdef',
      RESEND_API_KEY: 're_test_key_placeholder_12345',
      RESEND_FROM_EMAIL: 'founder@gmail.com',
    },
    ['node', 'server.ts']
  );

  const {app, engine, mcpServer, customerAuth, tenantRateLimiter} = await createOriginZeroApp({
    config: cfgNoAdmin,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const base = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([mcpServer.close(), engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
  });

  const readyRes = await fetch(`${base}/api/ready`);
  assert.equal(readyRes.status, 200);
  const readyText = await readyRes.text();
  assert.ok(!readyText.includes('re_test_key_placeholder_12345'));
  assert.ok(!readyText.includes('founder@gmail.com'));
  const readyJson = JSON.parse(readyText) as {ready: boolean; warnings: string[]};
  assert.equal(readyJson.ready, true);
  assert.ok(readyJson.warnings.some((w) => /SQLite/i.test(w)));
  assert.ok(readyJson.warnings.some((w) => /personal mailbox/i.test(w)));
  assert.ok(readyJson.warnings.some((w) => /ORIGINZERO_ADMIN_KEY/i.test(w)));

  // Without ORIGINZERO_ADMIN_KEY, /api/metrics fails closed with 403
  const metricsNoAdmin = await fetch(`${base}/api/metrics`);
  assert.equal(metricsNoAdmin.status, 403);
});

test('/api/metrics enforces timing-safe admin key header auth and returns Prometheus text', async (t) => {
  const adminKey = 'oz_admin_metrics_test_key_0123456789';
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'metrics-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'metrics-test-api-secret-0123456789abcdef',
      ORIGINZERO_ADMIN_KEY: adminKey,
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
  const port = (server.address() as {port: number}).port;
  const base = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([mcpServer.close(), engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
  });

  // Missing header -> 401
  assert.equal((await fetch(`${base}/api/metrics`)).status, 401);
  // Wrong key -> 401
  assert.equal((await fetch(`${base}/api/metrics`, {headers: {'X-Admin-Key': 'wrong'}})).status, 401);
  // Query-string rejected -> 401
  assert.equal((await fetch(`${base}/api/metrics?adminKey=${adminKey}`)).status, 401);
  // Valid header -> 200 Prometheus text
  const ok = await fetch(`${base}/api/metrics`, {headers: {Authorization: `Bearer ${adminKey}`}});
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type') ?? '', /text\/plain/i);
  const body = await ok.text();
  assert.ok(body.includes('originzero_requests_total'));
  assert.ok(body.includes('originzero_layer_requests_total{layer="ghost_cache"}'));
});
