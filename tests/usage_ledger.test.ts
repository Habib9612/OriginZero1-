import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {estimateRetrievalCost} from '../server/billing/costUnits.ts';
import {PersistentDatabase} from '../server/db/persistentDb.ts';

test('estimateRetrievalCost maps layers and zeros failed requests', () => {
  assert.equal(estimateRetrievalCost('ghost_cache', false).costUnits, 0.05);
  assert.equal(estimateRetrievalCost('lite_http', false).estimatedCostPer1k, '$0.28');
  assert.equal(estimateRetrievalCost('live_browser', false).costUnits, 25);
  assert.equal(estimateRetrievalCost('live_browser', true).costUnits, 0);
  assert.equal(estimateRetrievalCost('live_browser', true).estimatedCostPer1k, '$0.00');
});

test('saveRetrievalHistory writes cost fields and aggregates usage once per request_id', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-usage-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new PersistentDatabase(dbPath);
  try {
    const base = {
      requestId: 'oz_req_1',
      traceId: 'tr_1',
      tenantId: 'tenant:alpha',
      hostname: 'example.com',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 42,
      qualityScore: 80,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: '2026-12-07T12:00:00.000Z',
      costUnits: 1.0,
      estimatedCostPer1k: '$0.28',
    };

    db.saveRetrievalHistory(base);
    db.saveRetrievalHistory({...base, latencyMs: 50});

    const usage = db.getUsageStatistics('tenant:alpha', '2026-12-07');
    assert.equal(usage.length, 1);
    assert.equal(usage[0].requestsCount, 1);
    assert.equal(usage[0].cacheHitsCount, 0);
    assert.equal(usage[0].costUnitsSum, 1.0);
    assert.equal(usage[0].failedCount, 0);

    db.saveRetrievalHistory({
      ...base,
      requestId: 'oz_req_2',
      layer: 'ghost_cache',
      cacheStatus: 'HIT',
      costUnits: 0.05,
      estimatedCostPer1k: '$0.12',
    });

    const usage2 = db.getUsageStatistics('tenant:alpha', '2026-12-07');
    assert.equal(usage2[0].requestsCount, 2);
    assert.equal(usage2[0].cacheHitsCount, 1);
    assert.ok(Math.abs(usage2[0].costUnitsSum - 1.05) < 1e-9);

    db.saveRetrievalHistory({
      ...base,
      requestId: 'oz_req_fail',
      failed: true,
      costUnits: 0,
      estimatedCostPer1k: '$0.00',
    });
    const usage3 = db.getUsageStatistics('tenant:alpha', '2026-12-07');
    assert.equal(usage3[0].failedCount, 1);
    assert.equal(usage3[0].requestsCount, 3);
  } finally {
    db.close();
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
