/**
 * OriginZero Async Ingestion Queue (BullMQ) Integration Tests:
 * 1) ORIGINZERO_ASYNC_INGEST=false -> existing sync upload path returns 201 with no jobId
 * 2) ORIGINZERO_ASYNC_INGEST=true -> upload returns 202 with jobId and enqueues oz-ingestion payload
 * 3) Worker processes job -> extracts + indexes artifact and transitions ingestion_jobs to completed
 * 4) Cross-tenant GET /api/model-intelligence/ingestion/jobs/:jobId -> 403 Forbidden
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express, {type NextFunction, type Request, type Response} from 'express';
import {initializeDatabase, closeDatabase} from '../server/db/index.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {RawVaultService} from '../server/model-intelligence/vault/vaultService.ts';
import {createRawVaultRouter} from '../server/model-intelligence/vault/routes.ts';
import {LocalFilesystemBlobAdapter} from '../server/model-intelligence/vault/storageAdapter.ts';
import {loadRawVaultConfig, type RawVaultConfig} from '../server/model-intelligence/vault/types.ts';
import {ExtractionService} from '../server/model-intelligence/extraction/extractionService.ts';
import {RetrievalStore} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {EmbeddingService} from '../server/model-intelligence/embeddings/embeddingService.ts';
import {KnowledgeGraphEngine} from '../server/model-intelligence/knowledge-graph/knowledgeGraphEngine.ts';
import {EvidenceService} from '../server/model-intelligence/evidence/evidenceService.ts';
import {IndexingService} from '../server/model-intelligence/indexing/indexingService.ts';
import {IngestionJobStore} from '../server/model-intelligence/ingestion/jobStore.ts';
import {
  DEFAULT_INGESTION_JOB_OPTIONS,
  IngestionQueueService,
  createIngestionJobsRouter,
  type IngestionJobPayload,
  type IngestionQueueLike,
} from '../server/model-intelligence/ingestion/queue.ts';
import type {TenantContext} from '../server/types.ts';

function setupVaultHarness(tmpDir: string, asyncEnabled: boolean) {
  const vaultConfig: RawVaultConfig = {
    ...loadRawVaultConfig({}),
    localRootDir: path.join(tmpDir, 'vault'),
    spoolDir: path.join(tmpDir, 'vault', '.spool'),
  };
  const storage = new LocalFilesystemBlobAdapter(vaultConfig.localRootDir);
  const vaultService = new RawVaultService({config: vaultConfig, storage});
  const extractionService = new ExtractionService({vaultService});
  const retrievalStore = new RetrievalStore();
  const embeddingService = new EmbeddingService({store: retrievalStore});
  const knowledgeGraphEngine = new KnowledgeGraphEngine(retrievalStore);
  const evidenceService = new EvidenceService(retrievalStore);
  const indexingService = new IndexingService({
    store: retrievalStore,
    embeddingService,
    knowledgeGraphEngine,
    evidenceService,
  });

  const enqueuedJobs: Array<{name: string; data: IngestionJobPayload; opts: unknown}> = [];
  const queueOverride: IngestionQueueLike | undefined = asyncEnabled
    ? {
        async add(name, data, opts) {
          enqueuedJobs.push({name, data, opts});
          return {id: opts?.jobId ?? 'ing_test'};
        },
        async close() {},
      }
    : undefined;

  const jobStore = new IngestionJobStore();
  const ingestionQueue = new IngestionQueueService({
    jobStore,
    extractionService,
    indexingService,
    enabled: asyncEnabled,
    redisUrl: asyncEnabled ? 'redis://127.0.0.1:6379' : null,
    queueOverride,
  });

  const app = express();
  app.use(express.json());

  const tenants: Record<string, TenantContext> = {
    'tok-a': {
      tenantId: 'org_async_alpha',
      orgId: 'org_async_alpha',
      userId: 'usr_a',
      label: 'Alpha',
      concurrencyLimit: 4,
      authMode: 'customer_session',
    },
    'tok-b': {
      tenantId: 'org_async_beta',
      orgId: 'org_async_beta',
      userId: 'usr_b',
      label: 'Beta',
      concurrencyLimit: 4,
      authMode: 'customer_session',
    },
  };

  const auth = (req: Request & {tenant?: TenantContext}, res: Response, next: NextFunction) => {
    const header = req.header('authorization') || '';
    const tok = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!tenants[tok]) {
      return res.status(401).json({error: 'Unauthorized'});
    }
    req.tenant = tenants[tok];
    return next();
  };

  app.use('/api/model-intelligence/vault', auth, createRawVaultRouter(vaultService, {ingestionQueue}));
  app.use('/api/model-intelligence/ingestion', auth, createIngestionJobsRouter(jobStore));

  return {app, ingestionQueue, enqueuedJobs, jobStore, extractionService};
}

async function withHttpServer(app: express.Express, fn: (url: string) => Promise<void>) {
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(url);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('Migration 017_ingestion_jobs is registered and additive', () => {
  const migrations = getDefaultPostgresMigrations();
  const m17 = migrations.find((m) => m.version === 17);
  assert.ok(m17);
  assert.strictEqual(m17.name, '017_ingestion_jobs');
  assert.ok(m17.sql.includes('CREATE TABLE IF NOT EXISTS ingestion_jobs'));
  assert.ok(m17.downSql?.includes('DROP TABLE IF EXISTS ingestion_jobs'));
});

test('Async Ingestion Queue: sync fallback (201), async enqueue (202), worker completion, and 403 tenant isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-async-ingest-'));
  const dbPath = path.join(tmpDir, 'test.db');
  await initializeDatabase({...process.env, ORIGINZERO_DATABASE_PATH: dbPath, ORIGINZERO_DATABASE_DRIVER: 'sqlite'});

  try {
    // 1) Flag OFF -> synchronous path unchanged (201, no jobId)
    {
      const {app} = setupVaultHarness(path.join(tmpDir, 'sync'), false);
      await withHttpServer(app, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/model-intelligence/vault/upload?filename=sync.txt`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok-a',
            'Content-Type': 'application/octet-stream',
            'X-File-Name': 'sync.txt',
          },
          body: 'Synchronous document body for regression check.',
        });
        assert.strictEqual(res.status, 201);
        const body = (await res.json()) as {artifact: {artifactId: string}; jobId?: string};
        assert.ok(body.artifact.artifactId);
        assert.strictEqual(body.jobId, undefined);
      });
    }

    // 2) Flag ON -> returns 202 with jobId, enqueues oz-ingestion job, worker completes, cross-tenant gets 403
    {
      const {app, ingestionQueue, enqueuedJobs, extractionService} = setupVaultHarness(
        path.join(tmpDir, 'async'),
        true
      );
      await withHttpServer(app, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/model-intelligence/vault/upload?filename=async_doc.txt`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer tok-a',
            'Content-Type': 'application/octet-stream',
            'X-File-Name': 'async_doc.txt',
          },
          body: 'OriginZero async ingestion worker processes this text cleanly into blocks and chunks.',
        });
        assert.strictEqual(res.status, 202);
        const uploadBody = (await res.json()) as {
          artifact: {artifactId: string};
          version: {storageKey: string};
          jobId: string;
          status: string;
        };
        assert.ok(uploadBody.jobId);
        assert.strictEqual(uploadBody.status, 'queued');
        assert.strictEqual(enqueuedJobs.length, 1);
        assert.deepStrictEqual(enqueuedJobs[0].data, {
          tenantId: 'org_async_alpha',
          fileId: uploadBody.artifact.artifactId,
          vaultObjectKey: uploadBody.version.storageKey,
        });
        assert.deepStrictEqual(
          (enqueuedJobs[0].opts as typeof DEFAULT_INGESTION_JOB_OPTIONS).backoff,
          {type: 'exponential', delay: 1000}
        );

        // Tenant A polls queued status -> 200 queued
        const statusQueued = await fetch(
          `${baseUrl}/api/model-intelligence/ingestion/jobs/${uploadBody.jobId}`,
          {headers: {Authorization: 'Bearer tok-a'}}
        );
        assert.strictEqual(statusQueued.status, 200);
        const qBody = (await statusQueued.json()) as {status: string};
        assert.strictEqual(qBody.status, 'queued');

        // Cross-tenant (Tenant B) attempts to inspect Tenant A's job -> 403
        const crossTenant = await fetch(
          `${baseUrl}/api/model-intelligence/ingestion/jobs/${uploadBody.jobId}`,
          {headers: {Authorization: 'Bearer tok-b'}}
        );
        assert.strictEqual(crossTenant.status, 403);

        // Run worker job processor -> extracts + indexes + sets completed
        const finalRecord = await ingestionQueue.processJob({
          jobId: uploadBody.jobId,
          payload: enqueuedJobs[0].data,
          attemptsMade: 0,
        });
        assert.strictEqual(finalRecord.status, 'completed');
        assert.strictEqual(finalRecord.attempts, 1);

        // Verify extraction actually persisted
        const extractions = await extractionService.listExtractions(
          'org_async_alpha',
          uploadBody.artifact.artifactId
        );
        assert.strictEqual(extractions.length, 1);
        assert.strictEqual(extractions[0].status, 'extracted');

        // Polling status endpoint now returns completed
        const statusDone = await fetch(
          `${baseUrl}/api/model-intelligence/ingestion/jobs/${uploadBody.jobId}`,
          {headers: {Authorization: 'Bearer tok-a'}}
        );
        assert.strictEqual(statusDone.status, 200);
        const doneBody = (await statusDone.json()) as {status: string; error: string | null};
        assert.strictEqual(doneBody.status, 'completed');
        assert.strictEqual(doneBody.error, null);
      });
    }
  } finally {
    await closeDatabase().catch(() => {});
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
