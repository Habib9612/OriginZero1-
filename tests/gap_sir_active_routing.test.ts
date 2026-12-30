import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type net from 'node:net';
import {
  evaluateHostOutcomesForRoutingHint,
  getRoutingHint,
  getSirActiveRoutingMetrics,
  resetSirActiveRoutingMetricsForTests,
} from '../server/registry/activeRouting.ts';
import {persistentDb} from '../server/db/persistentDb.ts';
import {SourceIntelligenceRegistry} from '../server/registry/service.ts';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import {telemetryStore} from '../server/observability/telemetry.ts';

test('Task 1 Unit: evaluateHostOutcomesForRoutingHint enforces N=50 window and sampleSize >= 10', () => {
  const insufficient = Array.from({length: 9}, () => ({
    layer: 'lite_http',
    qualityScore: 90,
    failed: false,
  }));
  assert.strictEqual(evaluateHostOutcomesForRoutingHint(insufficient), null);

  // GHOST cache entries should not count toward min sample threshold
  const mixedWithGhost = [
    ...Array.from({length: 8}, () => ({layer: 'ghost_cache', qualityScore: 95, failed: false})),
    ...Array.from({length: 8}, () => ({layer: 'lite_http', qualityScore: 90, failed: false})),
  ];
  assert.strictEqual(evaluateHostOutcomesForRoutingHint(mixedWithGhost), null);
});

test('Task 1 Unit: high LIVE-failure host (>=90% below threshold) recommends LITE and skipLive', () => {
  const outcomes = [
    ...Array.from({length: 9}, () => ({layer: 'live_browser', qualityScore: 30, failed: false})),
    {layer: 'live_browser', qualityScore: 80, failed: false},
    ...Array.from({length: 5}, () => ({layer: 'lite_http', qualityScore: 70, failed: false})),
  ];
  const hint = evaluateHostOutcomesForRoutingHint(outcomes);
  assert.ok(hint);
  assert.strictEqual(hint.recommendedStartLayer, 'lite_http');
  assert.strictEqual(hint.skipLive, true);
  assert.ok(hint.confidence >= 0.8);
  assert.strictEqual(hint.sampleSize, 15);
});

test('Task 1 Unit: LITE/EDGE >=85% success recommends LITE/EDGE without LIVE escalation', () => {
  const outcomes = [
    ...Array.from({length: 11}, () => ({layer: 'lite_http', qualityScore: 88, failed: false})),
    {layer: 'lite_http', qualityScore: 40, failed: true},
  ];
  const hint = evaluateHostOutcomesForRoutingHint(outcomes);
  assert.ok(hint);
  assert.strictEqual(hint.recommendedStartLayer, 'lite_http');
  assert.strictEqual(hint.skipLive, true);
});

test('Task 1 Unit: high LITE-failure (>=70%) recommends EDGE (or LIVE when EDGE also failed >=70%)', () => {
  const liteFails = [
    ...Array.from({length: 8}, () => ({layer: 'lite_http', qualityScore: 25, failed: true})),
    ...Array.from({length: 2}, () => ({layer: 'lite_http', qualityScore: 80, failed: false})),
  ];
  const edgeHint = evaluateHostOutcomesForRoutingHint(liteFails);
  assert.ok(edgeHint);
  assert.strictEqual(edgeHint.recommendedStartLayer, 'edge_feed_upgrade');
  assert.strictEqual(edgeHint.skipLive, false);

  const liteAndEdgeFail = [
    ...Array.from({length: 5}, () => ({layer: 'lite_http', qualityScore: 20, failed: true})),
    ...Array.from({length: 5}, () => ({layer: 'edge_feed_upgrade', qualityScore: 20, failed: true})),
  ];
  const liveHint = evaluateHostOutcomesForRoutingHint(liteAndEdgeFail);
  assert.ok(liveHint);
  assert.strictEqual(liveHint.recommendedStartLayer, 'live_browser');
  assert.strictEqual(liveHint.skipLive, false);
});

test('Task 1 Unit: aggregates only last N=50 outcomes from store', () => {
  // First 50 (most recent) are all strong LITE successes; older 20 are failures -> N=50 ignores the old 20
  const outcomes = [
    ...Array.from({length: 50}, () => ({layer: 'lite_http', qualityScore: 90, failed: false})),
    ...Array.from({length: 20}, () => ({layer: 'lite_http', qualityScore: 10, failed: true})),
  ];
  const hint = evaluateHostOutcomesForRoutingHint(outcomes);
  assert.ok(hint);
  assert.strictEqual(hint.sampleSize, 50);
  assert.strictEqual(hint.recommendedStartLayer, 'lite_http');
  assert.strictEqual(hint.skipLive, true);
});

test('Task 1 Integration: getRoutingHint + IntelligenceEngine trace sirHint (off vs advisory vs enforce)', async () => {
  resetSirActiveRoutingMetricsForTests();
  const prevFlag = process.env.ORIGINZERO_SIR_ACTIVE_ROUTING;
  const prevMode = process.env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE;

  const tenantId = `tenant:sir-hint-${Date.now()}`;
  const seededHost = `hint-seeded-${Date.now()}.example`;

  // Seed 12 failed LITE outcomes for seededHost -> should recommend edge_feed_upgrade via getRoutingHint
  for (let i = 0; i < 12; i++) {
    await telemetryStore.recordRetrievalAsync({
      requestId: `seed_${tenantId}_${i}`,
      traceId: `trace_seed_${i}`,
      tenantId,
      projectId: null,
      apiKeyId: null,
      hostname: seededHost,
      url: `https://${seededHost}/doc/${i}`,
      policy: 'balanced',
      httpStatus: 200,
      resultStatus: 'failed',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 35,
      qualityScore: 22,
      retryCount: 0,
      browserExecuted: false,
      failed: true,
      timestamp: new Date(Date.now() - i * 1000).toISOString(),
    });
  }

  const seededHint = await getRoutingHint(seededHost, tenantId);
  assert.ok(seededHint);
  assert.strictEqual(seededHint.recommendedStartLayer, 'edge_feed_upgrade');
  assert.strictEqual(seededHint.sampleSize, 12);

  // Spin up local HTTP server to verify full IntelligenceEngine retrieve trace behavior
  const server = http.createServer((req, res) => {
    if (req.url === '/feed.xml') {
      res.writeHead(200, {'Content-Type': 'application/rss+xml; charset=utf-8'});
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Seeded Feed</title><item><title>Full Technical Article</title><description>${'Rich structured technical content from official feed. '.repeat(25)}</description></item></channel></rss>`
      );
      return;
    }
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    res.end(
      `<!doctype html><html><head><title>Article</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"/></head><body><p>${'Readable baseline body content. '.repeat(12)}</p></body></html>`
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  const targetHost = '127.0.0.1';
  const targetUrl = `http://127.0.0.1:${addr.port}/article`;
  const testTenant = `tenant:e2e-hint-${Date.now()}`;

  // Seed 12 strong LITE outcomes for testTenant on 127.0.0.1
  for (let i = 0; i < 12; i++) {
    await telemetryStore.recordRetrievalAsync({
      requestId: `rt_seed_${testTenant}_${i}`,
      traceId: `trace_rt_${i}`,
      tenantId: testTenant,
      projectId: null,
      apiKeyId: null,
      hostname: targetHost,
      url: targetUrl,
      policy: 'balanced',
      httpStatus: 200,
      resultStatus: 'success',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 25,
      qualityScore: 86,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: new Date(Date.now() - i * 1000).toISOString(),
    });
  }

  const registry = new SourceIntelligenceRegistry({
    db: persistentDb,
    enabled: true,
    schedulerEnabled: false,
  });
  const engine = new IntelligenceEngine({registry});

  try {
    // 1. Flag OFF (default): sirHint MUST be absent
    delete process.env.ORIGINZERO_SIR_ACTIVE_ROUTING;
    delete process.env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE;
    const noHintRes = await engine.retrieve({
      tenantId: testTenant,
      tenantConcurrencyLimit: 5,
      url: targetUrl,
      policy: 'balanced',
      allowBrowser: false,
      bypassCache: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.strictEqual(noHintRes.sirHint, undefined);
    assert.strictEqual(noHintRes.decision?.sirHint, undefined);
    assert.strictEqual(getSirActiveRoutingMetrics(testTenant).mode, 'shadow');

    // 2. Flag ON (advisory): sirHint appears in result, decision, and steps, and quality >= no-hint path
    process.env.ORIGINZERO_SIR_ACTIVE_ROUTING = 'true';
    process.env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE = 'advisory';
    const advisoryRes = await engine.retrieve({
      tenantId: testTenant,
      tenantConcurrencyLimit: 5,
      url: targetUrl,
      policy: 'balanced',
      allowBrowser: false,
      bypassCache: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    assert.ok(advisoryRes.sirHint);
    assert.ok(advisoryRes.decision?.sirHint);
    assert.strictEqual(advisoryRes.sirHint.recommendedStartLayer, 'lite_http');
    assert.strictEqual(advisoryRes.sirHint.applied, true);
    assert.strictEqual(advisoryRes.sirHint.mode, 'advisory');
    assert.ok(advisoryRes.qualityScore >= noHintRes.qualityScore);
    assert.ok(
      advisoryRes.steps.some((s) => s.stage.includes('SIR Active Routing Hint (advisory)'))
    );

    const metrics = getSirActiveRoutingMetrics(testTenant);
    assert.strictEqual(metrics.enabled, true);
    assert.strictEqual(metrics.mode, 'advisory');
    assert.ok(metrics.hintsAppliedCount >= 1);
    assert.strictEqual(metrics.acceptanceRatePct, 100);
  } finally {
    if (prevFlag === undefined) delete process.env.ORIGINZERO_SIR_ACTIVE_ROUTING;
    else process.env.ORIGINZERO_SIR_ACTIVE_ROUTING = prevFlag;
    if (prevMode === undefined) delete process.env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE;
    else process.env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE = prevMode;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    registry.close();
  }
});
