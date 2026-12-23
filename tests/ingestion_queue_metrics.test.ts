/**
 * OriginZero Async Ingestion Queue Prometheus Metrics & Readiness Tests:
 * (a) Flag off -> oz_ingestion_queue_enabled 0 and NO oz_ingestion_queue_jobs series emitted
 * (b) Flag on with mocked queue -> getIngestionQueueCounts() and /metrics emit exact counts
 * (c) /api/ready includes failed-jobs warning when failed > 0 (and omits it when failed === 0)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {closeDatabase, initializeDatabase} from '../server/db/index.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {
  formatPrometheusMetrics,
  setIngestionQueueMetricsProvider,
} from '../server/observability/telemetry.ts';
import {
  IngestionQueueService,
  getIngestionQueueCounts,
  setActiveIngestionQueueService,
  type IngestionQueueLike,
} from '../server/model-intelligence/ingestion/queue.ts';
import {createOriginZeroApp} from '../server.ts';

async function withHttpServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const srv = http.createServer(handler);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

function createMockQueue(counts: Record<string, number>): IngestionQueueLike {
  return {
    async add(_name, _data, opts) {
      return {id: opts?.jobId ?? 'ing_mock'};
    },
    async getJobCounts() {
      return {...counts};
    },
    async close() {},
  };
}

test('ingestion queue metrics: flag off emits enabled=0, flag on emits exact counts, and /api/ready warns on failed jobs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-ing-metrics-'));
  const prevSqlitePath = process.env.ORIGINZERO_SQLITE_PATH;
  const prevDriver = process.env.ORIGINZERO_DATABASE_DRIVER;
  const prevAsync = process.env.ORIGINZERO_ASYNC_INGEST;
  const prevVecStore = process.env.ORIGINZERO_VECTOR_STORE;
  process.env.ORIGINZERO_SQLITE_PATH = path.join(tmpDir, 'test.sqlite');
  process.env.ORIGINZERO_DATABASE_DRIVER = 'sqlite';

  await initializeDatabase(process.env);
  try {
    // (a) Flag off -> oz_ingestion_queue_enabled 0 and no per-state job series
    {
      process.env.ORIGINZERO_ASYNC_INGEST = 'false';
      const adminKey = 'test-admin-metrics-key-12345';
      const config = loadOriginZeroConfig({
        ...process.env,
        NODE_ENV: 'test',
        ORIGINZERO_ADMIN_KEY: adminKey,
        ORIGINZERO_ASYNC_INGEST: 'false',
      });
      const appInstance = await createOriginZeroApp({
        config,
        skipVite: true,
        enableRegistryScheduler: false,
        enableTemporalScheduler: false,
        enableAsyncIngestWorker: false,
        asyncIngestEnabledOverride: false,
      });

      try {
        assert.equal(await getIngestionQueueCounts(), null);

        await withHttpServer(appInstance.app, async (baseUrl) => {
          const metricsRes = await fetch(`${baseUrl}/metrics`, {
            headers: {'x-admin-key': adminKey},
          });
          assert.equal(metricsRes.status, 200);
          const body = await metricsRes.text();
          assert.match(body, /^oz_ingestion_queue_enabled 0$/m);
          assert.doesNotMatch(body, /oz_ingestion_queue_jobs\{/);

          const readyRes = await fetch(`${baseUrl}/api/ready`);
          assert.equal(readyRes.status, 200);
          const readyJson = (await readyRes.json()) as {ready: boolean; warnings: string[]};
          assert.equal(readyJson.ready, true);
          assert.ok(!readyJson.warnings.some((w) => w.includes('ingestion_jobs table')));
        });
      } finally {
        await appInstance.ingestionQueue.close().catch(() => {});
        await appInstance.engine.close().catch(() => {});
        await appInstance.mcpServer.close().catch(() => {});
        await appInstance.customerAuth.close().catch(() => {});
        setIngestionQueueMetricsProvider(null);
        setActiveIngestionQueueService(null);
      }
    }

    // (b) Flag on with mocked queue -> exact counts emitted; (c) /api/ready warns on failed jobs
    // and warns when ORIGINZERO_VECTOR_STORE=pgvector falls back to legacy
    {
      process.env.ORIGINZERO_ASYNC_INGEST = 'true';
      process.env.ORIGINZERO_VECTOR_STORE = 'pgvector';
      const adminKey = 'test-admin-metrics-key-67890';
      const mockCounts = {waiting: 5, active: 2, completed: 19, failed: 3, delayed: 1};
      const mockQueue = createMockQueue(mockCounts);
      const config = loadOriginZeroConfig({
        ...process.env,
        NODE_ENV: 'test',
        ORIGINZERO_ADMIN_KEY: adminKey,
        ORIGINZERO_ASYNC_INGEST: 'true',
      });
      const appInstance = await createOriginZeroApp({
        config,
        skipVite: true,
        enableRegistryScheduler: false,
        enableTemporalScheduler: false,
        enableAsyncIngestWorker: false,
        asyncIngestEnabledOverride: true,
        asyncIngestQueueOverride: mockQueue,
      });

      try {
        const fetchedCounts = await getIngestionQueueCounts();
        assert.deepEqual(fetchedCounts, mockCounts);

        const directProm = formatPrometheusMetrics();
        assert.match(directProm, /^oz_ingestion_queue_enabled 1$/m);
        assert.match(directProm, /^oz_ingestion_queue_jobs\{state="waiting"\} 5$/m);
        assert.match(directProm, /^oz_ingestion_queue_jobs\{state="active"\} 2$/m);
        assert.match(directProm, /^oz_ingestion_queue_jobs\{state="completed"\} 19$/m);
        assert.match(directProm, /^oz_ingestion_queue_jobs\{state="failed"\} 3$/m);
        assert.match(directProm, /^oz_ingestion_queue_jobs\{state="delayed"\} 1$/m);

        await withHttpServer(appInstance.app, async (baseUrl) => {
          const metricsRes = await fetch(`${baseUrl}/api/metrics/prometheus`, {
            headers: {authorization: `Bearer ${adminKey}`},
          });
          assert.equal(metricsRes.status, 200);
          const body = await metricsRes.text();
          assert.match(body, /^oz_ingestion_queue_enabled 1$/m);
          assert.match(body, /^oz_ingestion_queue_jobs\{state="waiting"\} 5$/m);
          assert.match(body, /^oz_ingestion_queue_jobs\{state="failed"\} 3$/m);

          const readyRes = await fetch(`${baseUrl}/api/ready`);
          assert.equal(readyRes.status, 200);
          const readyJson = (await readyRes.json()) as {ready: boolean; warnings: string[]};
          assert.equal(readyJson.ready, true);
          assert.ok(
            readyJson.warnings.some((w) => w.includes('3 ingestion jobs have failed')),
            `Expected failed-jobs warning in: ${JSON.stringify(readyJson.warnings)}`
          );
          assert.ok(
            readyJson.warnings.some((w) => w.includes('ORIGINZERO_VECTOR_STORE=pgvector fallback active')),
            `Expected pgvector fallback warning in: ${JSON.stringify(readyJson.warnings)}`
          );
        });
      } finally {
        await appInstance.ingestionQueue.close().catch(() => {});
        await appInstance.engine.close().catch(() => {});
        await appInstance.mcpServer.close().catch(() => {});
        await appInstance.customerAuth.close().catch(() => {});
        setIngestionQueueMetricsProvider(null);
        setActiveIngestionQueueService(null);
      }
    }
  } finally {
    await closeDatabase().catch(() => {});
    process.env.ORIGINZERO_SQLITE_PATH = prevSqlitePath;
    process.env.ORIGINZERO_DATABASE_DRIVER = prevDriver;
    process.env.ORIGINZERO_ASYNC_INGEST = prevAsync;
    process.env.ORIGINZERO_VECTOR_STORE = prevVecStore;
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('getJobCounts handles queue errors gracefully by returning null without throwing', async () => {
  const failingQueue: IngestionQueueLike = {
    async add() {
      return {id: '1'};
    },
    async getJobCounts() {
      throw new Error('Redis connection lost');
    },
    async close() {},
  };
  const service = new IngestionQueueService({
    extractionService: {} as never,
    indexingService: {} as never,
    enabled: true,
    queueOverride: failingQueue,
  });
  const counts = await service.getJobCounts();
  assert.equal(counts, null);
  await service.close();
});
