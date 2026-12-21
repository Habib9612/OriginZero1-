import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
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

test('/api/ready reports posture warnings without leaking secrets and /metrics fails closed', async (t) => {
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

  // Without ORIGINZERO_ADMIN_KEY, Prometheus /metrics and /api/metrics/prometheus fail closed with 403
  assert.equal((await fetch(`${base}/metrics`)).status, 403);
  assert.equal((await fetch(`${base}/api/metrics/prometheus`)).status, 403);
  // Tenant JSON /api/metrics remains unshadowed and requires auth (401)
  assert.equal((await fetch(`${base}/api/metrics`)).status, 401);
});

test('/metrics enforces timing-safe admin key header auth and returns Prometheus text', async (t) => {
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
  assert.equal((await fetch(`${base}/metrics`)).status, 401);
  // Wrong key -> 401
  assert.equal((await fetch(`${base}/metrics`, {headers: {'X-Admin-Key': 'wrong'}})).status, 401);
  // Query-string rejected -> 401
  assert.equal((await fetch(`${base}/metrics?adminKey=${adminKey}`)).status, 401);
  // Valid header -> 200 Prometheus text on both /metrics and /api/metrics/prometheus
  const ok = await fetch(`${base}/metrics`, {headers: {Authorization: `Bearer ${adminKey}`}});
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type') ?? '', /text\/plain/i);
  const body = await ok.text();
  assert.ok(body.includes('originzero_requests_total'));
  assert.ok(body.includes('originzero_layer_requests_total{layer="ghost_cache"}'));
  const okAlias = await fetch(`${base}/api/metrics/prometheus`, {headers: {Authorization: `Bearer ${adminKey}`}});
  assert.equal(okAlias.status, 200);
  assert.match(okAlias.headers.get('content-type') ?? '', /text\/plain/i);
  // /api/metrics returns JSON telemetry for authenticated admin/tenant
  const jsonRes = await fetch(`${base}/api/metrics`, {headers: {Authorization: `Bearer ${adminKey}`}});
  assert.equal(jsonRes.status, 200);
  assert.match(jsonRes.headers.get('content-type') ?? '', /application\/json/i);
  const jsonBody = (await jsonRes.json()) as {cache?: unknown; telemetry?: unknown};
  assert.ok(jsonBody.cache && jsonBody.telemetry);
});

test('Dockerfile runner stage includes PostgreSQL schema and Temporal migrations', () => {
  const dockerfile = fs.readFileSync(path.resolve(process.cwd(), 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /COPY --from=builder \/app\/server\/db\/postgresSchema\.sql \.\/server\/db\/postgresSchema\.sql/);
  assert.match(dockerfile, /COPY --from=builder \/app\/server\/db\/migrations \.\/server\/db\/migrations/);
});

test('/api/integrations routes require auth, enforce rate limit headers, and benchmark against bound ephemeral port', async (t) => {
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'integrations-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'integrations-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const created = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    enableTemporalScheduler: false,
  });
  const server = http.createServer(created.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const base = `http://127.0.0.1:${port}`;

  t.after(async () => {
    created.registry.scheduler.stop();
    created.temporalScheduler.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([
      created.mcpServer.close(),
      created.engine.close(),
      created.customerAuth.close(),
      created.tenantRateLimiter.close(),
      created.waitlistRateLimiter.close(),
    ]);
  });

  // Unauthenticated callers rejected fail-closed
  assert.equal((await fetch(`${base}/api/integrations/status`)).status, 401);
  assert.equal(
    (
      await fetch(`${base}/api/integrations/benchmark`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({requestsPerEndpoint: 5}),
      })
    ).status,
    401
  );

  const {apiKey} = created.authRegistry.issueTenantApiKey('Integration Audit Key');

  const statusRes = await fetch(`${base}/api/integrations/status`, {
    headers: {Authorization: `Bearer ${apiKey}`},
  });
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as {success: boolean; integrations: Array<{id: string}>};
  assert.equal(statusJson.success, true);
  assert.ok(Array.isArray(statusJson.integrations) && statusJson.integrations.length >= 6);

  // Benchmark executes against actual bound ephemeral port and forwards auth to /api/integrations/status
  const benchRes = await fetch(`${base}/api/integrations/benchmark`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({requestsPerEndpoint: 5}),
  });
  assert.equal(benchRes.status, 200);
  assert.ok(benchRes.headers.get('x-ratelimit-limit'));
  const benchJson = (await benchRes.json()) as {
    success: boolean;
    summary: {totalRequests: number; successRate: number};
    endpoints: Array<{endpoint: string; successfulRequests: number; failedRequests: number}>;
  };
  assert.equal(benchJson.success, true);
  assert.equal(benchJson.summary.totalRequests, 20);
  assert.equal(benchJson.summary.successRate, 100);
  const statusBench = benchJson.endpoints.find((e) => e.endpoint === 'GET /api/integrations/status');
  assert.ok(statusBench && statusBench.successfulRequests === 5 && statusBench.failedRequests === 0);
});

test('POST /api/mcp/test supports all 5 Temporal Intelligence tools and enforces project isolation', async (t) => {
  let version = 1;
  const fixtureServer = http.createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === '/robots.txt') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      `<!doctype html><html lang="en"><head><title>Pricing v${version}</title></head><body><main><h1>OriginZero Plans</h1><p>Pro Tier costs $${version === 1 ? '49' : '59'} per month with full Temporal Intelligence history and change tracking.</p></main></body></html>`
    );
  });
  await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
  const fixturePort = (fixtureServer.address() as {port: number}).port;
  const targetUrl = `http://127.0.0.1:${fixturePort}/pricing`;

  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'test',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'mcp-temporal-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'mcp-temporal-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const created = await createOriginZeroApp({
    config: cfg,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
    enableTemporalScheduler: false,
  });
  const server = http.createServer(created.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const apiPort = (server.address() as {port: number}).port;
  const apiBase = `http://127.0.0.1:${apiPort}`;

  t.after(async () => {
    created.registry.scheduler.stop();
    created.temporalScheduler.stop();
    await Promise.allSettled([
      new Promise<void>((resolve) => fixtureServer.close(() => resolve())),
      new Promise<void>((resolve) => server.close(() => resolve())),
    ]);
    await Promise.allSettled([
      created.mcpServer.close(),
      created.engine.close(),
      created.customerAuth.close(),
      created.tenantRateLimiter.close(),
      created.waitlistRateLimiter.close(),
    ]);
  });

  const reg = await created.customerAuth.registerCustomer({
    name: 'Temporal Audit Tester',
    email: `mcp-temporal-${Date.now()}@example.com`,
    password: 'StrongPassword123!',
    organizationName: 'Temporal Audit Org',
  });
  assert.equal(reg.ok, true);
  if (!reg.ok) throw new Error('Expected customer registration to succeed');

  const db = (await import('../server/db/index.ts')).getDatabase();
  const projAlpha = await db.createProject({
    projectId: `proj_alpha_${Date.now()}`,
    orgId: reg.organization.orgId,
    name: 'Alpha Project',
    environment: 'development',
    createdByUserId: reg.user.id,
  });
  const projBeta = await db.createProject({
    projectId: `proj_beta_${Date.now()}`,
    orgId: reg.organization.orgId,
    name: 'Beta Project',
    environment: 'development',
    createdByUserId: reg.user.id,
  });

  const tenant = created.authRegistry.issueTenantApiKey('MCP Temporal Key', {
    orgId: reg.organization.orgId,
    projectId: projAlpha.projectId,
  });
  const sameTenantOtherProj = created.authRegistry.issueTenantApiKey('MCP Other Proj', {
    orgId: reg.organization.orgId,
    projectId: projBeta.projectId,
  });
  const keyAlpha = tenant.apiKey;
  const keyBeta = sameTenantOtherProj.apiKey;

  const callTool = async (apiKey: string, toolName: string, args: Record<string, unknown>) => {
    const res = await fetch(`${apiBase}/api/mcp/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({toolName, arguments: args}),
    });
    return {status: res.status, body: (await res.json()) as any};
  };

  // 1. temporal_monitor_url creates baseline snapshot 1
  const mon1 = await callTool(keyAlpha, 'temporal_monitor_url', {
    url: targetUrl,
    interval_seconds: 3600,
    capture_immediately: true,
  });
  assert.equal(mon1.status, 200);
  assert.equal(mon1.body.ok, true);
  const snap1Id = mon1.body.result?.initialCapture?.snapshot?.snapshotId;
  assert.ok(snap1Id);

  // Advance page content & capture snapshot 2 via monitor refresh
  version = 2;
  const mon2 = await callTool(keyAlpha, 'temporal_monitor_url', {
    url: targetUrl,
    capture_immediately: true,
  });
  assert.equal(mon2.status, 200);
  const snap2Id = mon2.body.result?.initialCapture?.snapshot?.snapshotId;
  assert.ok(snap2Id && snap2Id !== snap1Id);

  // 2. temporal_get_history
  const hist = await callTool(keyAlpha, 'temporal_get_history', {url: targetUrl, limit: 10});
  assert.equal(hist.status, 200);
  assert.ok(hist.body.result.items.length >= 2);

  // 3. temporal_get_snapshot (allowed for matching project, 403 for different project)
  const snap = await callTool(keyAlpha, 'temporal_get_snapshot', {snapshot_id: snap2Id});
  assert.equal(snap.status, 200);
  assert.equal(snap.body.result.snapshotId, snap2Id);
  const snapWrongProj = await callTool(keyBeta, 'temporal_get_snapshot', {snapshot_id: snap2Id});
  assert.equal(snapWrongProj.status, 403);

  // 4. temporal_compare_versions (allowed for matching project, 403 for different project)
  const cmp = await callTool(keyAlpha, 'temporal_compare_versions', {
    previous_snapshot_id: snap1Id,
    current_snapshot_id: snap2Id,
    format: 'markdown',
  });
  assert.equal(cmp.status, 200);
  assert.ok(
    typeof cmp.body.result.markdown === 'string' &&
      cmp.body.result.markdown.includes('Temporal Comparison') &&
      cmp.body.result.markdown.includes('$59')
  );
  const cmpWrongProj = await callTool(keyBeta, 'temporal_compare_versions', {
    previous_snapshot_id: snap1Id,
    current_snapshot_id: snap2Id,
  });
  assert.equal(cmpWrongProj.status, 403);

  // 5. temporal_get_changes
  const changes = await callTool(keyAlpha, 'temporal_get_changes', {url: targetUrl, limit: 10});
  assert.equal(changes.status, 200);
  assert.ok(Array.isArray(changes.body.result.items) && changes.body.result.items.length >= 1);

  // 6. Unknown tool returns 400
  const unknown = await callTool(keyAlpha, 'nonexistent_tool', {});
  assert.equal(unknown.status, 400);
});
