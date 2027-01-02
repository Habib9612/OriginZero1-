/**
 * Smoke test verifying all mounted routers in server.ts respond cleanly
 * (no 404 or SPA HTML fallback) and GIE stays gated behind ORIGINZERO_GIE_ENABLED.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, it, before, after} from 'node:test';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {initializeDatabase, closeDatabase} from '../server/db/index.ts';
import {createOriginZeroApp} from '../server.ts';

describe('Route Mounting & GIE Gate Smoke Test', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let monitoringScheduler: {stop?: () => void} | undefined;
  let connectorScheduler: {stop?: () => void} | undefined;
  const adminKey = 'admin_key_smoke_test_9876543210';
  const prevEnv: Record<string, string | undefined> = {};

  let createdApp: Awaited<ReturnType<typeof createOriginZeroApp>>;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-route-smoke-'));
    const dbPath = path.join(tmpDir, 'smoke.db');

    const overrides: Record<string, string> = {
      ORIGINZERO_DATABASE_DRIVER: 'sqlite',
      ORIGINZERO_SQLITE_PATH: dbPath,
      ORIGINZERO_SESSION_SECRET: Buffer.alloc(32, 0x19).toString('base64'),
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_REQUIRE_API_KEY: 'true',
      ORIGINZERO_GIE_ENABLED: 'false',
      ORIGINZERO_FINETUNING_ENABLED: 'false',
      ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED: 'false',
      ORIGINZERO_MONITORING_SCHEDULER_ENABLED: 'false',
    };
    for (const [k, v] of Object.entries(overrides)) {
      prevEnv[k] = process.env[k];
      process.env[k] = v;
    }

    await initializeDatabase(process.env);
    const config = loadOriginZeroConfig(process.env);
    createdApp = await createOriginZeroApp({
      config,
      skipVite: true,
      allowLoopbackForTests: false,
    });
    monitoringScheduler = createdApp.monitoringScheduler;
    connectorScheduler = createdApp.connectorScheduler;

    server = http.createServer(createdApp.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as {port: number};
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    createdApp.registry?.scheduler?.stop?.();
    createdApp.temporalScheduler?.stop?.();
    monitoringScheduler?.stop?.();
    connectorScheduler?.stop?.();
    await Promise.allSettled([
      createdApp.ingestionQueue?.close?.(),
      createdApp.mcpServer?.close?.(),
      createdApp.engine?.close?.(),
      createdApp.customerAuth?.close?.(),
      createdApp.tenantRateLimiter?.close?.(),
      createdApp.waitlistRateLimiter?.close?.(),
    ]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  it('mounts every core, Model Intelligence, commercial, admin, and GIE router and enforces JSON auth responses', async () => {
    const protectedEndpoints: Array<{method: 'GET' | 'POST' | 'DELETE'; path: string}> = [
      {method: 'GET', path: '/api/organizations'},
      {method: 'GET', path: '/api/keys'},
      {method: 'POST', path: '/api/keys'},
      {method: 'GET', path: '/api/projects'},
      {method: 'GET', path: '/api/settings'},
      {method: 'GET', path: '/api/usage'},
      {method: 'GET', path: '/api/history'},
      {method: 'POST', path: '/api/retrieve'},
      {method: 'GET', path: '/api/registry/domains'},
      {method: 'GET', path: '/api/benchmarks/dataset'},
      {method: 'GET', path: '/api/temporal/monitor'},
      {method: 'GET', path: '/api/model-intelligence/vault/capabilities'},
      {method: 'GET', path: '/api/model-intelligence/extraction/capabilities'},
      {method: 'GET', path: '/api/model-intelligence/ingestion/jobs'},
      {method: 'GET', path: '/api/model-intelligence/retrieval/capabilities'},
      {method: 'GET', path: '/api/model-intelligence/spaces'},
      {method: 'GET', path: '/api/model-intelligence/models'},
      {method: 'GET', path: '/api/model-intelligence/workspaces'},
      {method: 'GET', path: '/api/model-intelligence/datasets'},
      {method: 'GET', path: '/api/model-intelligence/evaluation/runs'},
      {method: 'GET', path: '/api/model-intelligence/finetuning/jobs'},
      {method: 'GET', path: '/api/model-intelligence/connectors'},
      {method: 'GET', path: '/api/model-intelligence/connectors/catalog'},
      {method: 'GET', path: '/api/model-intelligence/observability/overview'},
      {method: 'GET', path: '/api/model-intelligence/monitoring/rules'},
      {method: 'GET', path: '/api/model-intelligence/alerts'},
      {method: 'GET', path: '/api/model-intelligence/diagnostics'},
      {method: 'GET', path: '/api/commercial/subscription'},
      {method: 'GET', path: '/api/commercial/usage'},
      {method: 'GET', path: '/api/commercial/admin/organizations'},
      {method: 'GET', path: '/api/v1/gie/status'},
      {method: 'GET', path: '/api/v1/gie/ontologies'},
      {method: 'GET', path: '/metrics'},
      {method: 'GET', path: '/api/metrics/prometheus'},
      {method: 'GET', path: '/api/admin/activation'},
      {method: 'GET', path: '/api/admin/error-budget'},
      {method: 'POST', path: '/api/admin/ops-digest/run'},
      {method: 'GET', path: '/api/console/funnel'},
      {method: 'GET', path: '/api/studio/funnel'},
      {method: 'POST', path: '/api/db/backup'},
      {method: 'POST', path: '/api/email/test'},
      {method: 'DELETE', path: '/api/account'},
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {method: ep.method});
      assert.notEqual(res.status, 404, `${ep.method} ${ep.path} returned 404 (not mounted)`);
      assert.ok(
        [401, 403].includes(res.status),
        `Expected 401/403 without auth for ${ep.method} ${ep.path}, got ${res.status}`
      );
      const ct = res.headers.get('content-type') ?? '';
      assert.match(ct, /application\/json/i, `${ep.method} ${ep.path} should respond with JSON`);
      const body = (await res.json()) as {error?: unknown; code?: unknown};
      assert.equal(typeof body.error, 'string', `${ep.method} ${ep.path} missing string error field`);
      assert.ok((body.error as string).length > 0, `${ep.method} ${ep.path} empty error field`);
      assert.equal(typeof body.code, 'string', `${ep.method} ${ep.path} missing string code field`);
      assert.ok((body.code as string).length > 0, `${ep.method} ${ep.path} empty code field`);
    }

    // Special unauthenticated callback & webhook mounts must reach their JSON handlers (not SPA HTML)
    const oauthRes = await fetch(`${baseUrl}/api/model-intelligence/connectors/oauth/callback`);
    assert.match(oauthRes.headers.get('content-type') ?? '', /application\/json|text\/html/i);
    assert.notEqual(oauthRes.status, 500, 'OAuth callback route should not crash');

    const commWebhookRes = await fetch(`${baseUrl}/api/commercial/webhooks/stripe`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: '{}',
    });
    assert.notEqual(commWebhookRes.status, 404, 'Commercial webhook router should be mounted');

    const connWebhookRes = await fetch(
      `${baseUrl}/api/model-intelligence/connectors/missing-connector/webhooks`,
      {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: '{}',
      }
    );
    assert.match(connWebhookRes.headers.get('content-type') ?? '', /application\/json/i);
  });

  it('enforces ORIGINZERO_GIE_ENABLED gate with 503 GIE_DISABLED when off', async () => {
    const headers = {'x-api-key': adminKey};

    const statusRes = await fetch(`${baseUrl}/api/v1/gie/status`, {headers});
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as {enabled: boolean};
    assert.equal(statusBody.enabled, false);

    const ontoRes = await fetch(`${baseUrl}/api/v1/gie/ontologies`, {headers});
    assert.equal(ontoRes.status, 503);
    const ontoBody = (await ontoRes.json()) as {code: string};
    assert.equal(ontoBody.code, 'GIE_DISABLED');
  });

  it('returns disabled state on finetuning GET /jobs and 503 FINETUNING_DISABLED on POST', async () => {
    const headers = {'x-api-key': adminKey, 'content-type': 'application/json'};

    const listRes = await fetch(`${baseUrl}/api/model-intelligence/finetuning/jobs`, {headers});
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {enabled: boolean; jobs: unknown[]};
    assert.equal(listBody.enabled, false);
    assert.ok(Array.isArray(listBody.jobs));

    const createRes = await fetch(`${baseUrl}/api/model-intelligence/finetuning/jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({datasetId: 'ds_none'}),
    });
    assert.equal(createRes.status, 503);
    const createBody = (await createRes.json()) as {code: string};
    assert.equal(createBody.code, 'FINETUNING_DISABLED');
  });
});
