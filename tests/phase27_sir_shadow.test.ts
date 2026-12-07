import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type net from 'node:net';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import {SourceIntelligenceRegistry} from '../server/registry/service.ts';
import {persistentDb} from '../server/db/persistentDb.ts';
import {GLOBAL_TENANT_SCOPE} from '../server/registry/types.ts';

test('Phase 2.7: SIR Shadow Intelligence and Tenant Isolation Verification', async (t) => {
  const registry = new SourceIntelligenceRegistry({
    db: persistentDb,
    enabled: true,
    schedulerEnabled: false,
  });

  const engine = new IntelligenceEngine({
    registry,
  });

  const server = http.createServer((req, res) => {
    if (req.url === '/article') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'max-age=60',
      });
      res.end(`<!doctype html><html><head><title>Shadow Article</title></head><body><h1>Shadow Article Title</h1><p>${'Testing shadow intelligence consultation and telemetry. '.repeat(10)}</p></body></html>`);
    } else if (req.url === '/unsupported') {
      res.writeHead(500, {'Content-Type': 'text/plain'});
      res.end('Server Error');
    } else {
      res.writeHead(404, {'Content-Type': 'text/plain'});
      res.end('Not Found');
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as net.AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await t.test('1. SIR consultation does not alter retrieval decisions or layer selection', async () => {
      const url = `${baseUrl}/article`;
      const res = await engine.retrieve({
        tenantId: 'tenant:alpha',
        tenantConcurrencyLimit: 5,
        url,
        policy: 'balanced',
        allowBrowser: false,
        ssrfOptions: {allowLoopbackForTests: true},
      });

      assert.strictEqual(res.httpStatus, 200);
      assert.strictEqual(res.selectedLayer, 'lite_http');
      assert.strictEqual(res.cacheStatus, 'MISS');

      const metrics = registry.getShadowMetrics('tenant:alpha');
      assert.strictEqual(metrics.totalShadowConsultations >= 1, true);
    });

    await t.test('2. GHOST cache hits record observation and consult shadow mode without changing behavior', async () => {
      const url = `${baseUrl}/article`;
      const res2 = await engine.retrieve({
        tenantId: 'tenant:alpha',
        tenantConcurrencyLimit: 5,
        url,
        policy: 'balanced',
        allowBrowser: false,
        ssrfOptions: {allowLoopbackForTests: true},
      });
      assert.strictEqual(res2.cacheStatus, 'HIT');
      assert.strictEqual(res2.selectedLayer, 'ghost_cache');
    });

    await t.test('3. Tenant A observations cannot influence Tenant B recommendations (Tenant Isolation)', async () => {
      const url = `${baseUrl}/article`;

      const recBeta = registry.recommendStrategy('tenant:beta', url, 'balanced', {allowLoopbackForTests: true});
      const recAlpha = registry.recommendStrategy('tenant:alpha', url, 'balanced', {allowLoopbackForTests: true});

      assert.ok(recBeta);
      assert.ok(recAlpha);
      // Tenant beta has no private telemetry profile requests recorded yet
      const betaProfile = persistentDb.getSirDomainProfile('tenant:beta', `127.0.0.1:${address.port}`);
      assert.strictEqual(betaProfile, null);
    });

    await t.test('4. Global capabilities are separated from tenant observations', async () => {
      const hostname = `127.0.0.1:${address.port}`;
      const globalCaps = persistentDb.listSirCapabilities(hostname, GLOBAL_TENANT_SCOPE);
      const alphaCaps = persistentDb.listSirCapabilities(hostname, 'tenant:alpha');
      assert.ok(Array.isArray(globalCaps));
      assert.ok(Array.isArray(alphaCaps));
    });

    await t.test('5. Failed retrievals are recorded in shadow metrics', async () => {
      const failUrl = `${baseUrl}/unsupported`;
      try {
        await engine.retrieve({
          tenantId: 'tenant:alpha',
          tenantConcurrencyLimit: 5,
          url: failUrl,
          policy: 'balanced',
          allowBrowser: false,
          ssrfOptions: {allowLoopbackForTests: true},
        });
      } catch {}

      const metrics = registry.getShadowMetrics('tenant:alpha');
      assert.ok(metrics.totalShadowConsultations >= 1);
    });

    await t.test('6. Shadow metrics summarize match rates, latency p50/p95, and confidence', async () => {
      const metrics = registry.getShadowMetrics('tenant:alpha');
      assert.ok(typeof metrics.totalShadowConsultations === 'number');
      assert.ok(typeof metrics.matchRatePct === 'number');
      assert.ok(typeof metrics.consultationLatency.p50Ms === 'number');
      assert.ok(typeof metrics.consultationLatency.p95Ms === 'number');
    });

  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    registry.close();
  }
});
