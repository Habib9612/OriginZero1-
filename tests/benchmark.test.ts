import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test, {after, before} from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {BENCHMARK_DATASET} from '../server/benchmark/dataset.ts';
import {BenchmarkEngine} from '../server/benchmark/engine.ts';

test('Benchmark Dataset & Engine Phase 2 Verification', async () => {
  assert.equal(BENCHMARK_DATASET.length, 100);
  const categories = Array.from(new Set(BENCHMARK_DATASET.map((i) => i.category)));
  assert.ok(categories.length >= 10);

  const {app, engine, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const adminKey = 'benchmark-test-admin-key-0123456789';
  const apiKeyData = authRegistry.issueTenantApiKey('Benchmark Admin');

  try {
    // Test dataset endpoint
    const dsRes = await fetch(`${baseUrl}/api/benchmarks/dataset`, {
      headers: {Authorization: `Bearer ${apiKeyData.apiKey}`},
    });
    assert.equal(dsRes.status, 200);
    const dsJson = await dsRes.json() as any;
    assert.equal(dsJson.totalItems, 100);

    // Test running benchmark engine on a subset (controlled fixtures)
    const benchmarkEngine = new BenchmarkEngine(engine);
    const runRecord = await benchmarkEngine.runBenchmark({
      includeCompetitors: false,
      subsetCategories: ['static_html', 'controlled_fixture' as any],
    });

    assert.ok(runRecord.runId);
    assert.equal(runRecord.totalUrls, 10);
    assert.ok(runRecord.accessibleSuccessRate >= 0);
    assert.ok(runRecord.p95LatencyMs >= 0);
    assert.ok(runRecord.qualityMetrics.avgQualityScore >= 0);

    // Test API /api/benchmarks/run
    const runRes = await fetch(`${baseUrl}/api/benchmarks/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKeyData.apiKey}`,
      },
      body: JSON.stringify({subsetCategories: ['static_html']}),
    });
    assert.equal(runRes.status, 201);
    const runJson = await runRes.json() as any;
    assert.ok(runJson.runId);

    // Test API /api/benchmarks/history
    const histRes = await fetch(`${baseUrl}/api/benchmarks/history`, {
      headers: {Authorization: `Bearer ${apiKeyData.apiKey}`},
    });
    assert.equal(histRes.status, 200);
    const histJson = await histRes.json() as any;
    assert.ok(histJson.runs.length >= 1);

    // Test API /api/benchmarks/run/:runId
    const detailRes = await fetch(`${baseUrl}/api/benchmarks/run/${encodeURIComponent(runJson.runId)}`, {
      headers: {Authorization: `Bearer ${apiKeyData.apiKey}`},
    });
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json() as any;
    assert.equal(detailJson.run.runId, runJson.runId);
    assert.ok(detailJson.results.length >= 1);
  } finally {
    await engine.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
