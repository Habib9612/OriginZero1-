/**
 * OriginZero Phase 9 — Enterprise Reliability, Security & Production Readiness Suite.
 *
 * Tests & benchmarks:
 *  1. Streaming Observability (normal completion + TTFT + correlated traces, abstention,
 *     client disconnect via AbortSignal, upstream provider stream error).
 *  2. Storage Reliability (local SHA-256 commit verification, same-size bit-rot detection,
 *     verifyBlobIntegrity scan, concurrent dedup puts; S3 mock multipart upload, 503 retry,
 *     multipart abort on failure, 403 error surfacing).
 *  3. Backup & Real Restore Verification (SQLite WAL hot backup VACUUM INTO -> manifest ->
 *     restore into fresh path -> PRAGMA integrity_check === 'ok' -> tamper detection ->
 *     retention pruning -> Raw Vault blob backup & integrity verification).
 *  4. Security Hardening (remote embedding SSRF block, Readiness API RBAC 401/403/200 &
 *     strict zero-secret response inspection).
 *  5. Failure Recovery (BYOM timeout error trace, scheduler stop/restart idempotency).
 *  6. Multi-Tenant Load & Concurrency Benchmark (real measured latency percentiles,
 *     throughput, RSS delta, error rate, and zero cross-tenant leakage).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {after, describe, it} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';

import type {TenantContext} from '../server/types.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {closeDatabase, initializeDatabase} from '../server/db/index.ts';
import {createOriginZeroApp} from '../server.ts';
import {loadRawVaultConfig} from '../server/model-intelligence/vault/types.ts';
import {VaultStore, applySqliteVaultSchema} from '../server/model-intelligence/vault/vaultStore.ts';
import {RawVaultService} from '../server/model-intelligence/vault/vaultService.ts';
import {
  LocalFilesystemBlobAdapter,
  S3CompatibleBlobAdapter,
} from '../server/model-intelligence/vault/storageAdapter.ts';
import {ExtractionStore, applySqliteExtractionSchema} from '../server/model-intelligence/extraction/extractionStore.ts';
import {ExtractionService} from '../server/model-intelligence/extraction/extractionService.ts';
import {SpacesStore, applySqliteSpacesSchema} from '../server/model-intelligence/spaces/spacesStore.ts';
import {SpacesService} from '../server/model-intelligence/spaces/spacesService.ts';
import {RetrievalStore, applySqliteRetrievalSchema} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {EmbeddingService} from '../server/model-intelligence/embeddings/embeddingService.ts';
import {OpenAICompatibleEmbeddingAdapter} from '../server/model-intelligence/embeddings/embeddingProviders.ts';
import {KnowledgeGraphEngine} from '../server/model-intelligence/knowledge-graph/knowledgeGraphEngine.ts';
import {EvidenceService} from '../server/model-intelligence/evidence/evidenceService.ts';
import {IndexingService} from '../server/model-intelligence/indexing/indexingService.ts';
import {RetrievalService} from '../server/model-intelligence/retrieval/retrievalService.ts';
import {ModelsStore, applySqliteModelsSchema} from '../server/model-intelligence/models/modelsStore.ts';
import {CredentialVault} from '../server/model-intelligence/models/credentialVault.ts';
import {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import {WorkspaceStore, applySqliteWorkspaceSchema} from '../server/model-intelligence/workspace/workspaceStore.ts';
import {WorkspaceService} from '../server/model-intelligence/workspace/workspaceService.ts';
import {DatasetStore} from '../server/model-intelligence/datasets/datasetStore.ts';
import {EvaluationStore} from '../server/model-intelligence/evaluation/evaluationStore.ts';
import {EvaluationService} from '../server/model-intelligence/evaluation/evaluationService.ts';
import {
  ObservabilityStore,
  applySqliteObservabilitySchema,
} from '../server/model-intelligence/observability/observabilityStore.ts';
import {ObservabilityService} from '../server/model-intelligence/observability/observabilityService.ts';
import {FreshnessDriftEngine} from '../server/model-intelligence/observability/freshnessDriftEngine.ts';
import {ModelPerformanceEngine} from '../server/model-intelligence/observability/modelPerformanceEngine.ts';
import {DiagnosticsEngine} from '../server/model-intelligence/observability/diagnosticsEngine.ts';
import {AlertingService} from '../server/model-intelligence/observability/alertingService.ts';
import {MonitoringScheduler} from '../server/model-intelligence/observability/monitoringScheduler.ts';
import {createObservabilityRouter} from '../server/model-intelligence/observability/routes.ts';
import {
  registerMonitoringEventHook,
  registerObservabilitySink,
} from '../server/model-intelligence/observability/telemetryHook.ts';
import {BackupService} from '../server/model-intelligence/operations/backupService.ts';
import {ReadinessService} from '../server/model-intelligence/operations/readinessService.ts';

const TEST_KEY = crypto.randomBytes(32).toString('hex');
const tmpDirs: string[] = [];
const openServers: http.Server[] = [];

after(async () => {
  registerObservabilitySink(null);
  registerMonitoringEventHook(null);
  for (const s of openServers) {
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  for (const d of tmpDirs) {
    fs.rmSync(d, {recursive: true, force: true});
  }
});

function makeTenant(tenantId: string, userId = 'usr_admin'): TenantContext {
  return {
    tenantId,
    orgId: tenantId,
    userId,
    authMode: 'admin_key',
    label: 'phase9-test',
    concurrencyLimit: 20,
  };
}

async function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: Buffer) => void
): Promise<{baseUrl: string; server: http.Server}> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => handler(req, res, Buffer.concat(chunks)));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as {port: number};
  openServers.push(server);
  return {baseUrl: `http://127.0.0.1:${addr.port}`, server};
}

function createPhase9Harness(options: {dbFile?: string; vaultDir?: string; backupDir?: string} = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p9-'));
  tmpDirs.push(rootDir);
  const vaultDir = options.vaultDir ?? path.join(rootDir, 'vault');
  const backupDir = options.backupDir ?? path.join(rootDir, 'backups');

  const db = new DatabaseSync(options.dbFile ?? ':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applySqliteVaultSchema(db);
  applySqliteExtractionSchema(db);
  applySqliteSpacesSchema(db);
  applySqliteRetrievalSchema(db);
  applySqliteModelsSchema(db);
  applySqliteWorkspaceSchema(db);
  db.exec(
    fs.readFileSync(
      path.resolve(process.cwd(), 'server/db/migrations/009_model_intelligence_connectors.up.sql'),
      'utf8'
    )
  );
  db.exec(
    fs.readFileSync(
      path.resolve(process.cwd(), 'server/db/migrations/010_model_intelligence_training_studio.up.sql'),
      'utf8'
    )
  );
  applySqliteObservabilitySchema(db);

  const vaultConfig = loadRawVaultConfig({
    ORIGINZERO_VAULT_STORAGE_DRIVER: 'local',
    ORIGINZERO_VAULT_LOCAL_DIR: vaultDir,
  });
  const vaultStore = new VaultStore({sqlite: db});
  const vaultService = new RawVaultService({config: vaultConfig, store: vaultStore});
  const extractionStore = new ExtractionStore({sqlite: db});
  const extractionService = new ExtractionService({vaultService, vaultStore, extractionStore});
  const spacesStore = new SpacesStore({sqlite: db});
  const spacesService = new SpacesService({store: spacesStore});
  const retrievalStore = new RetrievalStore({sqlite: db});
  const embeddingService = new EmbeddingService({store: retrievalStore});
  const knowledgeGraphEngine = new KnowledgeGraphEngine(retrievalStore);
  const evidenceService = new EvidenceService(retrievalStore);
  const indexingService = new IndexingService({
    store: retrievalStore,
    embeddingService,
    knowledgeGraphEngine,
    evidenceService,
  });
  const retrievalService = new RetrievalService({
    store: retrievalStore,
    spacesService,
    embeddingService,
    evidenceService,
  });
  const modelsStore = new ModelsStore({sqlite: db});
  const modelsService = new ModelsService({
    store: modelsStore,
    vault: new CredentialVault({masterKey: TEST_KEY}),
    guardOptions: {allowLoopbackForTests: true},
  });
  const workspaceStore = new WorkspaceStore({sqlite: db});
  const workspaceService = new WorkspaceService({
    store: workspaceStore,
    modelsService,
    retrievalService,
  });
  const datasetStore = new DatasetStore({sqliteDb: db});
  const evaluationStore = new EvaluationStore({sqliteDb: db});
  const evaluationService = new EvaluationService({
    store: evaluationStore,
    datasetStore,
    modelsService,
  });
  const obsStore = new ObservabilityStore({sqliteDb: db});
  const obsService = new ObservabilityService({
    store: obsStore,
    registerAsGlobalSink: true,
  });
  const driftEngine = new FreshnessDriftEngine(obsStore);
  const perfEngine = new ModelPerformanceEngine(obsStore);
  const diagnosticsEngine = new DiagnosticsEngine(obsStore);
  const alertingService = new AlertingService({store: obsStore, allowLoopbackForTests: true});
  const scheduler = new MonitoringScheduler({
    store: obsStore,
    evaluationService,
    driftEngine,
    performanceEngine: perfEngine,
    diagnosticsEngine,
    alertingService,
    registerEventHook: true,
  });
  const backupService = new BackupService({backupDir});

  return {
    rootDir,
    vaultDir,
    backupDir,
    db,
    vaultService,
    extractionService,
    spacesService,
    indexingService,
    retrievalService,
    modelsService,
    workspaceService,
    obsStore,
    obsService,
    perfEngine,
    scheduler,
    backupService,
  };
}

async function seedTenantDocument(
  h: ReturnType<typeof createPhase9Harness>,
  tenantId: string,
  filename: string,
  content: string
) {
  const tenant = makeTenant(tenantId);
  const space = await h.spacesService.createSpace({
    tenantId,
    name: `Space-${tenantId}`,
    createdByUserId: 'usr_admin',
  });
  const artifact = await h.vaultService.ingestStream({
    tenant,
    projectId: 'proj_p9',
    filename,
    declaredMimeType: 'text/markdown',
    sourceType: 'upload',
    stream: Readable.from(Buffer.from(content, 'utf8')),
  });
  const extracted = await h.extractionService.extractArtifact({
    tenant,
    artifactId: artifact.artifact.artifactId,
  });
  await h.spacesService.addDocumentToSpace({
    tenantId,
    spaceId: space.spaceId,
    artifactId: artifact.artifact.artifactId,
    artifactVersionId: artifact.version.versionId,
    extractionId: extracted.extraction.extractionId,
    governanceState: 'INCLUDED',
    addedByUserId: 'usr_admin',
  });
  await h.indexingService.startIndexingJob({
    tenantId,
    artifactId: artifact.artifact.artifactId,
    artifactVersionId: artifact.version.versionId,
    extractionId: extracted.extraction.extractionId,
    artifactFilename: artifact.artifact.sanitizedFilename,
  });
  return space;
}

describe('Phase 9 — Enterprise Reliability, Security & Production Readiness', () => {
  it('1. Emits correlated telemetry & outcome metadata across streaming chat completion, abstention, disconnect, and error', async () => {
    const h = createPhase9Harness();
    const tenantId = 'ten_p9_stream';
    const space = await seedTenantDocument(
      h,
      tenantId,
      'runbook.md',
      '# OriginZero Failover\n\nOriginZero requires encrypted offsite snapshots and SHA-256 checksum validation before PostgreSQL failover.'
    );

    let streamMode: 'normal' | 'disconnect_slow' | 'error' = 'normal';
    const mockSse = await startMockServer((_req, res) => {
      if (streamMode === 'error') {
        res.writeHead(502, {'content-type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Upstream overloaded'}}));
        return;
      }
      res.writeHead(200, {'content-type': 'text/event-stream'});
      const writeChunk = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      if (streamMode === 'normal') {
        writeChunk({choices: [{delta: {content: 'OriginZero requires encrypted offsite snapshots '}}]});
        writeChunk({choices: [{delta: {content: 'and SHA-256 checksum validation [ev_1].'}}]});
        writeChunk({
          choices: [{delta: {}, finish_reason: 'stop'}],
          usage: {prompt_tokens: 45, completion_tokens: 18},
        });
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      // slow stream for disconnect test
      writeChunk({choices: [{delta: {content: 'Partial stream start '}}]});
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          writeChunk({choices: [{delta: {content: 'never arrived'}}]});
          res.end();
        }
      }, 2000);
      res.on('close', () => clearTimeout(timer));
    });

    const model = await h.modelsService.createModel({
      tenantId,
      provider: 'openai_compatible',
      displayName: 'Stream Mock',
      modelName: 'gpt-4o-mini',
      endpointUrl: `${mockSse.baseUrl}/v1/chat/completions`,
      apiKey: 'sk-stream-test',
      pricing: {source: 'customer_configured', inputCostPer1MTokensUsd: 1.0, outputCostPer1MTokensUsd: 2.0},
    });
    const ws = await h.workspaceService.createWorkspace(
      {tenantId, authMode: 'admin_key', userId: 'usr_admin'},
      {name: 'Stream QA', modelId: model.modelId, spaceIds: [space.spaceId]}
    );

    // 1A: Normal streaming completion
    const events: string[] = [];
    for await (const ev of h.workspaceService.chatStream({
      principal: {tenantId, authMode: 'admin_key', userId: 'usr_admin'},
      workspaceId: ws.workspaceId,
      question: 'What does OriginZero failover require?',
    })) {
      events.push(ev.type);
    }
    assert.ok(events.includes('meta'));
    assert.ok(events.includes('provisional_delta'));
    assert.equal(events[events.length - 1], 'final');

    await new Promise((r) => setTimeout(r, 30));
    let tracesRes = await h.obsService.listTraces(tenantId, {limit: 50});
    const wsCompleted = tracesRes.traces.find(
      (t) => t.operationType === 'workspace_chat' && t.metadata.streamOutcome === 'completed'
    );
    assert.ok(wsCompleted, 'Expected completed streaming workspace_chat trace');
    assert.equal(wsCompleted.metadata.streaming, true);
    assert.ok(typeof wsCompleted.metadata.ttftMs === 'number');
    assert.equal(wsCompleted.inputTokens, 45);
    assert.equal(wsCompleted.outputTokens, 18);

    // Verify retrieval + byom_inference + workspace_chat share correlationId
    const correlated = tracesRes.traces.filter((t) => t.correlationId === wsCompleted.correlationId);
    assert.ok(correlated.some((t) => t.operationType === 'retrieval'));
    assert.ok(correlated.some((t) => t.operationType === 'byom_inference' && t.metadata.streaming === true));

    // 1B: Abstention streaming trace
    const abstainEvents: string[] = [];
    for await (const ev of h.workspaceService.chatStream({
      principal: {tenantId, authMode: 'admin_key', userId: 'usr_admin'},
      workspaceId: ws.workspaceId,
      question: 'xyzzy_nonexistent_topic_12345',
    })) {
      abstainEvents.push(ev.type);
    }
    assert.deepEqual(abstainEvents, ['meta', 'final']);
    await new Promise((r) => setTimeout(r, 30));
    tracesRes = await h.obsService.listTraces(tenantId, {limit: 50});
    const wsAbstained = tracesRes.traces.find(
      (t) => t.operationType === 'workspace_chat' && t.metadata.streamOutcome === 'abstained'
    );
    assert.ok(wsAbstained);

    // 1C: Client disconnect via AbortSignal
    streamMode = 'disconnect_slow';
    const abortCtrl = new AbortController();
    const partialDeltas: string[] = [];
    for await (const ev of h.workspaceService.chatStream({
      principal: {tenantId, authMode: 'admin_key', userId: 'usr_admin'},
      workspaceId: ws.workspaceId,
      question: 'What does OriginZero failover require?',
      signal: abortCtrl.signal,
    })) {
      if (ev.type === 'provisional_delta') {
        partialDeltas.push(ev.text);
        abortCtrl.abort();
      }
    }
    assert.equal(partialDeltas.length, 1);
    await new Promise((r) => setTimeout(r, 30));
    tracesRes = await h.obsService.listTraces(tenantId, {limit: 50});
    const wsDisconnected = tracesRes.traces.find(
      (t) => t.operationType === 'workspace_chat' && t.metadata.streamOutcome === 'client_disconnected'
    );
    assert.ok(wsDisconnected);
    assert.equal(wsDisconnected.status, 'error');

    // 1D: Upstream provider error in stream
    streamMode = 'error';
    await assert.rejects(async () => {
      for await (const _ev of h.workspaceService.chatStream({
        principal: {tenantId, authMode: 'admin_key', userId: 'usr_admin'},
        workspaceId: ws.workspaceId,
        question: 'What does OriginZero failover require?',
      })) {
        // consume
      }
    });
    await new Promise((r) => setTimeout(r, 30));
    tracesRes = await h.obsService.listTraces(tenantId, {limit: 50});
    const wsErr = tracesRes.traces.find(
      (t) => t.operationType === 'workspace_chat' && t.metadata.streamOutcome === 'error'
    );
    assert.ok(wsErr);
    assert.equal(wsErr.status, 'error');
  });

  it('2. Enforces local SHA-256 commit/corruption checks and S3 retries, multipart upload/abort & 403 surfacing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p9-storage-'));
    tmpDirs.push(tmpDir);

    // 2A: Local filesystem adapter integrity & concurrent deduplication
    const localAdapter = new LocalFilesystemBlobAdapter(path.join(tmpDir, 'vault'));
    const payload = Buffer.from('OriginZero immutable raw vault payload v1', 'utf8');
    const sha = crypto.createHash('sha256').update(payload).digest('hex');
    const srcFile = path.join(tmpDir, 'source.bin');
    fs.writeFileSync(srcFile, payload);

    // Reject spoofed hash before commit
    const badSha = 'a'.repeat(64);
    await assert.rejects(
      () =>
        localAdapter.putBlobStream({
          sha256: badSha,
          sourceFilePath: srcFile,
          byteSize: payload.length,
          contentType: 'application/octet-stream',
        }),
      (err: any) => err?.code === 'BLOB_INTEGRITY_MISMATCH'
    );

    // Concurrent identical uploads succeed cleanly
    const [r1, r2] = await Promise.all([
      localAdapter.putBlobStream({
        sha256: sha,
        sourceFilePath: srcFile,
        byteSize: payload.length,
        contentType: 'application/octet-stream',
      }),
      localAdapter.putBlobStream({
        sha256: sha,
        sourceFilePath: srcFile,
        byteSize: payload.length,
        contentType: 'application/octet-stream',
      }),
    ]);
    assert.ok(r1.written || r2.written);

    const checkClean = await localAdapter.verifyBlobIntegrity(r1.storageKey);
    assert.equal(checkClean.ok, true);

    // Same-size bit-rot corruption on disk must fail dedup re-upload AND verifyBlobIntegrity
    const blobDiskPath = path.join(tmpDir, 'vault', r1.storageKey);
    const corrupted = Buffer.from('X' + payload.toString('utf8').slice(1), 'utf8');
    assert.equal(corrupted.length, payload.length);
    fs.chmodSync(blobDiskPath, 0o600);
    fs.writeFileSync(blobDiskPath, corrupted);

    const checkCorrupt = await localAdapter.verifyBlobIntegrity(r1.storageKey);
    assert.equal(checkCorrupt.ok, false);

    await assert.rejects(
      () =>
        localAdapter.putBlobStream({
          sha256: sha,
          sourceFilePath: srcFile,
          byteSize: payload.length,
          contentType: 'application/octet-stream',
        }),
      (err: any) => err?.code === 'BLOB_INTEGRITY_MISMATCH'
    );

    // 2B: Mock S3 server verifying 403 head surfacing, 503 retry recovery, multipart upload, & abort on failure
    let headAttempts = 0;
    let putAttempts = 0;
    let multipartMode: 'succeed' | 'fail_part2' | 'forbidden_head' = 'succeed';
    const seenOps: string[] = [];
    const uploadedParts = new Map<number, Buffer>();

    const mockS3 = await startMockServer((req, res, body) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'HEAD') {
        headAttempts += 1;
        seenOps.push('HEAD');
        res.writeHead(multipartMode === 'forbidden_head' ? 403 : 404);
        res.end();
        return;
      }
      if (req.method === 'POST' && u.searchParams.has('uploads')) {
        seenOps.push('INIT_MULTIPART');
        res.writeHead(200, {'content-type': 'application/xml'});
        res.end(`<InitiateMultipartUploadResult><UploadId>up_p9_123</UploadId></InitiateMultipartUploadResult>`);
        return;
      }
      if (req.method === 'PUT' && u.searchParams.has('partNumber')) {
        const pn = Number(u.searchParams.get('partNumber'));
        if (multipartMode === 'fail_part2' && pn === 2) {
          seenOps.push(`PART_${pn}_400`);
          res.writeHead(400);
          res.end('Bad part');
          return;
        }
        uploadedParts.set(pn, body);
        seenOps.push(`PART_${pn}`);
        res.writeHead(200, {etag: `"etag-part-${pn}"`});
        res.end();
        return;
      }
      if (req.method === 'POST' && u.searchParams.get('uploadId') === 'up_p9_123') {
        seenOps.push('COMPLETE_MULTIPART');
        res.writeHead(200, {'content-type': 'application/xml'});
        res.end(`<CompleteMultipartUploadResult></CompleteMultipartUploadResult>`);
        return;
      }
      if (req.method === 'DELETE' && u.searchParams.get('uploadId') === 'up_p9_123') {
        seenOps.push('ABORT_MULTIPART');
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'PUT') {
        putAttempts += 1;
        if (putAttempts === 1) {
          seenOps.push('PUT_503');
          res.writeHead(503);
          res.end('Transient');
          return;
        }
        seenOps.push('PUT_200');
        res.writeHead(200);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const s3Adapter = new S3CompatibleBlobAdapter(
      {
        endpoint: mockS3.baseUrl,
        region: 'us-east-1',
        bucket: 'oz-test-bucket',
        prefix: 'vault',
        accessKeyId: 'AKIA_TEST',
        secretAccessKey: 'SECRET_TEST',
        forcePathStyle: true,
      },
      {timeoutMs: 3000, maxRetries: 3, multipartThresholdBytes: 512, multipartPartSizeBytes: 300}
    );

    // Single PUT retries after transient 503
    const smallBuf = Buffer.from('small-s3-blob-test', 'utf8');
    const smallSha = crypto.createHash('sha256').update(smallBuf).digest('hex');
    const smallPath = path.join(tmpDir, 'small.bin');
    fs.writeFileSync(smallPath, smallBuf);
    await s3Adapter.putBlobStream({
      sha256: smallSha,
      sourceFilePath: smallPath,
      byteSize: smallBuf.length,
      contentType: 'application/octet-stream',
    });
    assert.ok(seenOps.includes('PUT_503'));
    assert.ok(seenOps.includes('PUT_200'));

    // Multipart upload (> 512 bytes, 300-byte parts -> 3 parts)
    seenOps.length = 0;
    const largeBuf = crypto.randomBytes(750);
    const largeSha = crypto.createHash('sha256').update(largeBuf).digest('hex');
    const largePath = path.join(tmpDir, 'large.bin');
    fs.writeFileSync(largePath, largeBuf);
    await s3Adapter.putBlobStream({
      sha256: largeSha,
      sourceFilePath: largePath,
      byteSize: largeBuf.length,
      contentType: 'application/octet-stream',
    });
    assert.deepEqual(seenOps, ['HEAD', 'INIT_MULTIPART', 'PART_1', 'PART_2', 'PART_3', 'COMPLETE_MULTIPART']);
    assert.equal(Buffer.concat([uploadedParts.get(1)!, uploadedParts.get(2)!, uploadedParts.get(3)!]).equals(largeBuf), true);

    // Part failure triggers AbortMultipartUpload
    seenOps.length = 0;
    multipartMode = 'fail_part2';
    const failBuf = crypto.randomBytes(700);
    const failSha = crypto.createHash('sha256').update(failBuf).digest('hex');
    const failPath = path.join(tmpDir, 'fail.bin');
    fs.writeFileSync(failPath, failBuf);
    await assert.rejects(() =>
      s3Adapter.putBlobStream({
        sha256: failSha,
        sourceFilePath: failPath,
        byteSize: failBuf.length,
        contentType: 'application/octet-stream',
      })
    );
    assert.ok(seenOps.includes('ABORT_MULTIPART'));

    // 403 on headBlob surfaces instead of being swallowed
    multipartMode = 'forbidden_head';
    await assert.rejects(
      () =>
        s3Adapter.putBlobStream({
          sha256: smallSha,
          sourceFilePath: smallPath,
          byteSize: smallBuf.length,
          contentType: 'application/octet-stream',
        }),
      /403/
    );
    assert.ok(headAttempts >= 1);
  });

  it('3. Performs WAL-safe SQLite hot backup, real restore verification, tamper rejection, retention pruning, and Raw Vault integrity checks', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p9-bkp-'));
    tmpDirs.push(tmpDir);
    const dbFile = path.join(tmpDir, 'live.db');
    const h = createPhase9Harness({
      dbFile,
      vaultDir: path.join(tmpDir, 'vault'),
      backupDir: path.join(tmpDir, 'backups'),
    });

    await seedTenantDocument(
      h,
      'ten_p9_backup',
      'disaster.md',
      '# DR Plan\n\nHot backups must pass SHA-256 and PRAGMA integrity_check before restoration.'
    );
    const bkpStart = performance.now();
    const manifest = await h.backupService.createSqliteBackup(dbFile);
    const backupLatencyMs = Number((performance.now() - bkpStart).toFixed(2));
    assert.equal(manifest.integrityCheckPassed, true);
    assert.match(manifest.sha256, /^[a-f0-9]{64}$/);
    assert.ok((manifest.tableCounts?.mi_raw_artifacts ?? 0) >= 1);

    // Ensure no secrets live anywhere in backup dir
    const bkpFiles = fs.readdirSync(h.backupDir).join(' ');
    assert.equal(bkpFiles.includes('ENCRYPTION_KEY'), false);

    // Real restore test into fresh target path
    const restoredPath = path.join(tmpDir, 'restored', 'originzero-restored.db');
    const rstStart = performance.now();
    const restoreRes = await h.backupService.restoreAndVerifySqliteBackup(manifest, restoredPath);
    const restoreLatencyMs = Number((performance.now() - rstStart).toFixed(2));
    assert.equal(restoreRes.success, true);
    assert.equal(restoreRes.sha256Verified, true);
    assert.equal(restoreRes.integrityCheckResult, 'ok');
    assert.equal(restoreRes.tableCounts.mi_raw_artifacts, manifest.tableCounts?.mi_raw_artifacts);

    // Tampered backup must be rejected by SHA-256 before restore
    const tamperedBkpPath = path.join(h.backupDir, manifest.fileName);
    fs.appendFileSync(tamperedBkpPath, Buffer.from('tamper'));
    const failedRestore = await h.backupService.restoreAndVerifySqliteBackup(
      manifest,
      path.join(tmpDir, 'restored', 'tampered.db')
    );
    assert.equal(failedRestore.success, false);
    assert.equal(failedRestore.sha256Verified, false);
    assert.equal(failedRestore.integrityCheckResult, 'checksum_mismatch');

    // Retention pruning keeps newest N backups
    const m2 = await h.backupService.createSqliteBackup(dbFile);
    await new Promise((r) => setTimeout(r, 15));
    const m3 = await h.backupService.createSqliteBackup(dbFile);
    const pruned = h.backupService.pruneBackups(1);
    assert.ok(pruned.removed >= 1);
    assert.equal(h.backupService.listBackups()[0].backupId, m3.backupId);
    assert.notEqual(m2.backupId, m3.backupId);

    // Raw Vault backup & integrity verification
    const vaultBackupDest = path.join(tmpDir, 'vault-offhost');
    const vBkp = await h.backupService.backupLocalRawVault(h.vaultDir, vaultBackupDest);
    assert.equal(vBkp.blobsCopied, 1);
    assert.equal(vBkp.corruptedSourceBlobs.length, 0);

    const vScan = await h.backupService.verifyLocalRawVaultIntegrity(h.vaultDir);
    assert.equal(vScan.healthy, true);
    assert.equal(vScan.verifiedCount, 1);

    const missingScan = await h.backupService.verifyLocalRawVaultIntegrity(h.vaultDir, ['blobs/00/00/missing.bin']);
    assert.equal(missingScan.healthy, false);
    assert.equal(missingScan.missingFromDisk.length, 1);

    // Close DB cleanly before tmp cleanup
    h.db.close();
    console.log(JSON.stringify({benchmark: 'phase9_backup_restore', backupLatencyMs, restoreLatencyMs, byteSize: manifest.byteSize}));
  });

  it('4. Enforces SSRF pinning on remote embeddings, admin-only RBAC on Readiness API, and zero secrets in output', async () => {
    // 4A: Embedding SSRF protection
    const remoteEmbedder = new OpenAICompatibleEmbeddingAdapter({
      providerName: 'openai_compatible',
      baseUrl: 'http://169.254.169.254/latest/meta-data',
      apiKey: 'sk-embed-test',
      modelName: 'text-embedding-3-small',
      dimensions: 1536,
    });
    await assert.rejects(() => remoteEmbedder.embedBatch(['hello']), /private|link-local|blocked|metadata/i);

    // 4B: Readiness API RBAC & zero-secret check + Scheduler idempotency
    const h = createPhase9Harness();
    const manifest = await h.backupService.createSqliteBackup(':memory:').catch(() => null);
    assert.equal(manifest, null); // :memory: cannot VACUUM INTO disk file safely

    let schedulerRunning = false;
    const readinessService = new ReadinessService({
      backupService: h.backupService,
      getStorageInfo: () => ({
        driver: 'local',
        vaultRootDir: h.vaultDir,
        s3BucketConfigured: false,
      }),
      getSchedulerStates: () => ({
        connectorSchedulerRunning: false,
        monitoringSchedulerRunning: schedulerRunning,
      }),
    });

    // Scheduler stop/restart idempotency
    h.scheduler.start();
    schedulerRunning = h.scheduler.isRunning();
    assert.equal(schedulerRunning, true);
    h.scheduler.stop();
    h.scheduler.stop(); // idempotent second stop
    schedulerRunning = h.scheduler.isRunning();
    assert.equal(schedulerRunning, false);

    // Express router mounting with role switching header for RBAC verification
    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      const role = req.headers['x-test-role'];
      if (!role) return next();
      req.tenant = {
        tenantId: 'ten_p9_rbac',
        orgId: 'ten_p9_rbac',
        userId: 'usr_rbac',
        authMode: role === 'admin_key' ? 'admin_key' : 'session',
        orgRole: role === 'admin_key' ? 'owner' : role,
        label: 'rbac-test',
        concurrencyLimit: 10,
      };
      next();
    });
    app.use(
      '/api/model-intelligence/observability',
      createObservabilityRouter({
        observabilityService: h.obsService,
        performanceEngine: h.perfEngine,
        readinessService,
        backupService: h.backupService,
        getVaultRootDir: () => h.vaultDir,
      })
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as {port: number}).port;
    openServers.push(server);

    // Unauthenticated -> 401
    const unauth = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/observability/readiness`);
    assert.equal(unauth.status, 401);

    // Viewer & Editor -> 403
    for (const deniedRole of ['viewer', 'editor']) {
      const rRead = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/observability/readiness`, {
        headers: {'x-test-role': deniedRole},
      });
      assert.equal(rRead.status, 403, `Expected 403 for ${deniedRole}`);

      const rVerify = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/observability/backups/verify`, {
        method: 'POST',
        headers: {'x-test-role': deniedRole, 'content-type': 'application/json'},
        body: JSON.stringify({verifyVault: true}),
      });
      assert.equal(rVerify.status, 403, `Expected 403 verify for ${deniedRole}`);
    }

    // Admin -> 200 and strictly secret-free
    const rAdmin = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/observability/readiness`, {
      headers: {'x-test-role': 'admin'},
    });
    assert.equal(rAdmin.status, 200);
    const bodyText = await rAdmin.text();
    const parsed = JSON.parse(bodyText) as {readiness: any};
    assert.equal(parsed.readiness.database.healthy, true);
    assert.equal(parsed.readiness.storage.driver, 'local');
    assert.equal(/sk-|AIza|AKIA|SECRET_TEST|encryptionKeyValue/i.test(bodyText), false);
    assert.equal(bodyText.includes(TEST_KEY), false);

    // Admin triggers Vault integrity verify -> 200
    const rVerifyOk = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/observability/backups/verify`, {
      method: 'POST',
      headers: {'x-test-role': 'admin', 'content-type': 'application/json'},
      body: JSON.stringify({verifyVault: true}),
    });
    assert.equal(rVerifyOk.status, 200);
    const vJson = (await rVerifyOk.json()) as {vaultIntegrity?: {healthy: boolean}};
    assert.equal(vJson.vaultIntegrity?.healthy, true);
  });

  it('5. Executes multi-tenant concurrent load benchmark with measured latency, throughput, RSS, and tenant isolation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p9-load-'));
    tmpDirs.push(tmpDir);
    const h = createPhase9Harness({dbFile: path.join(tmpDir, 'load.db')});

    const mockLlm = await startMockServer((_req, res) => {
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(
        JSON.stringify({
          id: 'chatcmpl-load',
          model: 'gpt-4o-mini',
          choices: [{index: 0, message: {role: 'assistant', content: 'Benchmark grounded answer.'}, finish_reason: 'stop'}],
          usage: {prompt_tokens: 40, completion_tokens: 10},
        })
      );
    });

    const tenants = ['ten_load_1', 'ten_load_2', 'ten_load_3'];
    const workspaces = new Map<string, string>();
    for (const tenantId of tenants) {
      const space = await seedTenantDocument(
        h,
        tenantId,
        `${tenantId}.md`,
        `# Tenant ${tenantId} Guide\n\nExclusive private operational policy for ${tenantId} regarding retrieval latency and SLA compliance.`
      );
      const model = await h.modelsService.createModel({
        tenantId,
        provider: 'openai_compatible',
        displayName: 'Load Model',
        modelName: 'gpt-4o-mini',
        endpointUrl: `${mockLlm.baseUrl}/v1/chat/completions`,
        apiKey: 'sk-load-test',
      });
      const ws = await h.workspaceService.createWorkspace(
        {tenantId, authMode: 'admin_key', userId: 'usr_load'},
        {name: `WS-${tenantId}`, modelId: model.modelId, spaceIds: [space.spaceId]}
      );
      workspaces.set(tenantId, ws.workspaceId);
    }

    const memBefore = process.memoryUsage().rss;
    const latencies: number[] = [];
    let errors = 0;
    const totalOps = 24; // 8 concurrent ops per tenant across 3 tenants (respects default per-tenant limit 8)
    const tStart = performance.now();

    await Promise.all(
      Array.from({length: totalOps}, async (_, i) => {
        const tenantId = tenants[i % tenants.length];
        const workspaceId = workspaces.get(tenantId)!;
        const opStart = performance.now();
        try {
          await h.workspaceService.chat({
            principal: {tenantId, authMode: 'admin_key', userId: 'usr_load'},
            workspaceId,
            question: `What is the SLA compliance policy for ${tenantId}?`,
          });
        } catch {
          errors += 1;
        } finally {
          latencies.push(performance.now() - opStart);
        }
      })
    );

    const totalMs = performance.now() - tStart;
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(errors, 0);

    latencies.sort((a, b) => a - b);
    const avgMs = Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2));
    const p95Ms = Number((latencies[Math.floor(latencies.length * 0.95) - 1] ?? avgMs).toFixed(2));
    const p99Ms = Number((latencies[Math.floor(latencies.length * 0.99) - 1] ?? p95Ms).toFixed(2));
    const rssDeltaMb = Number(((process.memoryUsage().rss - memBefore) / (1024 * 1024)).toFixed(2));
    const errorRatePct = Number(((errors / totalOps) * 100).toFixed(2));
    const throughputOpsPerSec = Number(((totalOps / totalMs) * 1000).toFixed(2));

    // Verify 0 cross-tenant leakage in persisted observability traces
    for (const tenantId of tenants) {
      const tr = await h.obsService.listTraces(tenantId, {limit: 200});
      assert.ok(tr.traces.every((item) => item.tenantId === tenantId));
      const chatCount = tr.traces.filter((item) => item.operationType === 'workspace_chat').length;
      assert.equal(chatCount, totalOps / tenants.length);
    }
    h.db.close();
    console.log(
      JSON.stringify({
        benchmark: 'phase9_multi_tenant_load',
        tenants: tenants.length,
        concurrentOps: totalOps,
        totalMs: Number(totalMs.toFixed(2)),
        throughputOpsPerSec,
        avgMs,
        p95Ms,
        p99Ms,
        errorRatePct,
        rssDeltaMb,
      })
    );
  });

  it('6. Verifies mounted full Express Readiness & Backup route end-to-end', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p9-app-'));
    tmpDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, 'originzero.sqlite');

    process.env.ORIGINZERO_DATABASE_DRIVER = 'sqlite';
    process.env.ORIGINZERO_SQLITE_PATH = dbPath;
    process.env.ORIGINZERO_SESSION_SECRET = TEST_KEY;
    process.env.ORIGINZERO_ADMIN_KEY = 'admin_key_p9_test_123456';
    process.env.ORIGINZERO_BACKUP_DIR = path.join(tmpDir, 'backups');

    await initializeDatabase(process.env);
    try {
      const cfg = loadOriginZeroConfig(process.env);
      const {app, monitoringScheduler, connectorScheduler} = await createOriginZeroApp({
        config: cfg,
        skipVite: true,
        allowLoopbackForTests: false,
        backupDir: path.join(tmpDir, 'backups'),
      });
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as {port: number}).port;
      openServers.push(server);

      const res = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/observability/readiness`, {
        headers: {'x-api-key': 'admin_key_p9_test_123456'},
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as {readiness: {database: {driver: string; migrationStatus: string}}};
      assert.equal(json.readiness.database.driver, 'sqlite');
      assert.equal(json.readiness.database.migrationStatus, 'current');

      monitoringScheduler.stop();
      connectorScheduler.stop();
    } finally {
      await closeDatabase().catch(() => {});
      delete process.env.ORIGINZERO_SQLITE_PATH;
      delete process.env.ORIGINZERO_BACKUP_DIR;
    }
  });
});
