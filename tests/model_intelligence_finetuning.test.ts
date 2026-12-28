/**
 * Tests for Model Intelligence Provider Fine-Tuning integration.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it, before, after} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {CredentialVault} from '../server/model-intelligence/models/credentialVault.ts';
import {ModelsStore, applySqliteModelsSchema} from '../server/model-intelligence/models/modelsStore.ts';
import {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import {DatasetStore} from '../server/model-intelligence/datasets/datasetStore.ts';
import {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import {FinetuningStore, applySqliteFinetuneJobsSchema} from '../server/model-intelligence/finetuning/finetuningStore.ts';
import {FinetuningService} from '../server/model-intelligence/finetuning/finetuningService.ts';
import {FinetuneError} from '../server/model-intelligence/finetuning/types.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';

function applyTrainingStudioSqliteSchema(db: DatabaseSync): void {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'server/db/migrations/010_model_intelligence_training_studio.up.sql'),
    'utf8'
  );
  db.exec(sql);
}

describe('Model Intelligence — Provider Fine-Tuning', () => {
  const testMasterKey = Buffer.alloc(32, 0x42).toString('base64');
  const secretApiKey = 'sk-test-super-secret-finetune-key-987654321';

  let mockServer: http.Server;
  let mockBaseUrl: string;
  let lastUploadAuth = '';
  let lastUploadBody = '';
  let lastCreatePayload: Record<string, any> | null = null;
  let mockJobStatusSequence: Array<{
    status: string;
    fine_tuned_model?: string | null;
    trained_tokens?: number;
    cost?: number;
    error?: {message: string} | null;
  }> = [];
  let mockJobPollIndex = 0;
  let mockCancelCalled = false;
  let mockEchoSecretOnError = false;
  let mockJobCounter = 0;
  const mockJobs = new Map<string, any>();

  before(async () => {
    mockServer = http.createServer(async (req, res) => {
      const urlPath = (req.url ?? '').split('?')[0];
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const bodyStr = Buffer.concat(chunks).toString('utf8');

      res.setHeader('Content-Type', 'application/json');

      if (mockEchoSecretOnError) {
        res.statusCode = 401;
        res.end(JSON.stringify({error: {message: `Invalid API key provided: ${secretApiKey}`}}));
        return;
      }

      if (req.method === 'POST' && urlPath === '/v1/files') {
        lastUploadAuth = String(req.headers.authorization ?? '');
        lastUploadBody = bodyStr;
        res.statusCode = 200;
        res.end(JSON.stringify({id: `file-ft-${++mockJobCounter}`, object: 'file', purpose: 'fine-tune'}));
        return;
      }

      if (req.method === 'POST' && urlPath === '/v1/fine_tuning/jobs') {
        lastCreatePayload = JSON.parse(bodyStr);
        const id = `ftjob-mock-${mockJobCounter}`;
        const job = {
          id,
          object: 'fine_tuning.job',
          model: lastCreatePayload?.model,
          status: 'queued',
          fine_tuned_model: null,
          trained_tokens: null,
        };
        mockJobs.set(id, job);
        res.statusCode = 200;
        res.end(JSON.stringify(job));
        return;
      }

      const cancelMatch = urlPath.match(/^\/v1\/fine_tuning\/jobs\/([^/]+)\/cancel$/);
      if (req.method === 'POST' && cancelMatch) {
        mockCancelCalled = true;
        const jobId = decodeURIComponent(cancelMatch[1]);
        const job = mockJobs.get(jobId) ?? {id: jobId};
        job.status = 'cancelled';
        mockJobs.set(jobId, job);
        res.statusCode = 200;
        res.end(JSON.stringify(job));
        return;
      }

      const getMatch = urlPath.match(/^\/v1\/fine_tuning\/jobs\/([^/]+)$/);
      if (req.method === 'GET' && getMatch) {
        const jobId = decodeURIComponent(getMatch[1]);
        const next = mockJobStatusSequence[Math.min(mockJobPollIndex, mockJobStatusSequence.length - 1)];
        mockJobPollIndex += 1;
        const job = {
          ...(mockJobs.get(jobId) ?? {id: jobId}),
          ...(next ?? {status: 'running'}),
        };
        mockJobs.set(jobId, job);
        res.statusCode = 200;
        res.end(JSON.stringify(job));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({error: {message: 'Not found'}}));
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Mock server failed to bind.');
    mockBaseUrl = `http://127.0.0.1:${addr.port}/v1`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      mockServer.close((err) => (err ? reject(err) : resolve()))
    );
  });

  function createFixture(options: {enabled?: boolean; quotaAllowed?: boolean; quotaReason?: string} = {}) {
    const db = new DatabaseSync(':memory:');
    applySqliteModelsSchema(db);
    applyTrainingStudioSqliteSchema(db);
    applySqliteFinetuneJobsSchema(db);

    const vault = new CredentialVault({
      masterKey: testMasterKey,
    });
    const modelsStore = new ModelsStore({sqlite: db});
    const modelsService = new ModelsService({
      store: modelsStore,
      vault,
      guardOptions: {allowLoopbackForTests: true},
    });
    const datasetStore = new DatasetStore({sqliteDb: db});
    const datasetService = new DatasetService({
      store: datasetStore,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const finetuningStore = new FinetuningStore({sqliteDb: db});

    const meteredEvents: Array<Record<string, unknown>> = [];
    const mockMetering = {
      recordUsageEvent: async (evt: Record<string, unknown>) => {
        meteredEvents.push(evt);
        return {inserted: true, duplicate: false, event: evt};
      },
    };
    const mockQuota = {
      checkQuota: async () => ({
        allowed: options.quotaAllowed ?? true,
        reason: options.quotaReason ?? undefined,
        statusCode: options.quotaAllowed === false ? 402 : undefined,
        code: options.quotaAllowed === false ? 'SPENDING_LIMIT_EXCEEDED' : undefined,
      }),
    };

    const service = new FinetuningService({
      store: finetuningStore,
      datasetService,
      modelsService,
      vault,
      meteringService: mockMetering as any,
      quotaEngine: mockQuota as any,
      guardOptions: {allowLoopbackForTests: true},
      env: {
        ORIGINZERO_FINETUNING_ENABLED: options.enabled ? 'true' : 'false',
      },
    });

    return {db, vault, modelsStore, datasetStore, finetuningStore, service, meteredEvents};
  }

  async function seedDatasetWithRecords(
    datasetStore: DatasetStore,
    tenantId: string,
    approvedCount: number
  ) {
    const ds = await datasetStore.createDataset({
      tenantId,
      name: 'Support QA',
      datasetType: 'qa',
    });
    const ver = await datasetStore.createVersion({
      datasetId: ds.datasetId,
      tenantId,
      versionNumber: 1,
      recordCount: approvedCount + 1,
    });

    for (let i = 0; i < approvedCount; i++) {
      await datasetStore.saveRecord({
        datasetId: ds.datasetId,
        versionId: ver.versionId,
        tenantId,
        externalId: `ext-ok-${i}`,
        prompt: `How do I reset key ${i}?`,
        completion: `Navigate to Settings and click Rotate Key ${i}.`,
        sourceMetadata: {
          sourceFilename: 'docs.md',
          governanceState: 'INCLUDED',
          isTrainingBlocked: false,
        },
        qualityScores: {
          completeness: 95,
          accuracy: 95,
          evidenceCoverage: 95,
          diversity: 90,
          duplicationPenalty: 0,
          governanceCompliance: 100,
          freshness: 100,
          overallScore: 95,
          explanation: [],
        },
        validationStatus: 'approved',
      });
    }

    // Add a rejected record that must be excluded from the fine-tuning upload
    await datasetStore.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId,
      externalId: 'ext-rejected-0',
      prompt: 'DO NOT TRAIN ON THIS',
      completion: 'Should never appear in uploaded JSONL.',
      sourceMetadata: {
        sourceFilename: 'draft.md',
        governanceState: 'INCLUDED',
        isTrainingBlocked: false,
      },
      qualityScores: {
        completeness: 50,
        accuracy: 50,
        evidenceCoverage: 50,
        diversity: 50,
        duplicationPenalty: 0,
        governanceCompliance: 100,
        freshness: 100,
        overallScore: 50,
        explanation: [],
      },
      validationStatus: 'rejected',
    });

    return {ds, ver};
  }

  async function seedOpenAiModel(
    modelsStore: ModelsStore,
    vault: CredentialVault,
    tenantId: string
  ) {
    const encrypted = vault.encrypt({
      tenantId,
      provider: 'openai',
      plaintextSecret: secretApiKey,
    });
    const cred = await modelsStore.createCredential({
      tenantId,
      label: 'Primary OpenAI Key',
      provider: 'openai',
      ...encrypted,
    });
    const model = await modelsStore.createModelConfig({
      tenantId,
      provider: 'openai',
      modelName: 'gpt-4o-mini-2024-07-18',
      displayName: 'GPT-4o Mini',
      endpointUrl: mockBaseUrl,
      credentialId: cred.credentialId,
      isEnabled: true,
    });
    return {cred, model};
  }

  it('registers migration 019_finetune_jobs with matching up/down SQL files', () => {
    const migrations = getDefaultPostgresMigrations();
    const m19 = migrations.find((m) => m.version === 19);
    assert.ok(m19, 'Migration 19 should be registered');
    assert.equal(m19.name, '019_finetune_jobs');
    assert.match(m19.sql, /CREATE TABLE IF NOT EXISTS mi_finetune_jobs/i);
    assert.match(m19.downSql ?? '', /DROP TABLE IF EXISTS mi_finetune_jobs/i);
  });

  it('returns 503 when ORIGINZERO_FINETUNING_ENABLED is disabled', async () => {
    const {service} = createFixture({enabled: false});
    assert.equal(service.isEnabled(), false);

    await assert.rejects(
      () =>
        service.createJob({
          tenantId: 'tenant-a',
          datasetId: 'ds_1',
        }),
      (err: unknown) => {
        assert.ok(err instanceof FinetuneError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'FINETUNING_DISABLED');
        return true;
      }
    );
  });

  it('rejects gracefully when no compatible BYOM key exists or no approved records exist', async () => {
    const {service, datasetStore, modelsStore, vault} = createFixture({enabled: true});
    const {ds, ver} = await seedDatasetWithRecords(datasetStore, 'tenant-a', 0);

    await assert.rejects(
      () => service.createJob({tenantId: 'tenant-a', datasetId: ds.datasetId, versionId: ver.versionId}),
      (err: unknown) => err instanceof FinetuneError && err.code === 'NO_COMPATIBLE_MODEL'
    );

    await seedOpenAiModel(modelsStore, vault, 'tenant-a');
    await assert.rejects(
      () => service.createJob({tenantId: 'tenant-a', datasetId: ds.datasetId, versionId: ver.versionId}),
      (err: unknown) => err instanceof FinetuneError && err.code === 'NO_APPROVED_RECORDS'
    );
  });

  it('enforces workspace quota before calling the provider', async () => {
    const {service, datasetStore, modelsStore, vault} = createFixture({
      enabled: true,
      quotaAllowed: false,
      quotaReason: 'Monthly spending limit reached.',
    });
    const {ds, ver} = await seedDatasetWithRecords(datasetStore, 'tenant-a', 1);
    const {model} = await seedOpenAiModel(modelsStore, vault, 'tenant-a');

    await assert.rejects(
      () =>
        service.createJob({
          tenantId: 'tenant-a',
          datasetId: ds.datasetId,
          versionId: ver.versionId,
          modelId: model.modelId,
        }),
      (err: unknown) => {
        assert.ok(err instanceof FinetuneError);
        assert.equal(err.statusCode, 402);
        assert.equal(err.code, 'SPENDING_LIMIT_EXCEEDED');
        return true;
      }
    );
  });

  it('exports approved chat JSONL, submits job, meters usage, polls to success, registers model once, and isolates tenants', async () => {
    mockEchoSecretOnError = false;
    mockCancelCalled = false;
    mockJobPollIndex = 0;
    mockJobStatusSequence = [
      {status: 'running'},
      {
        status: 'succeeded',
        fine_tuned_model: 'ft:gpt-4o-mini-2024-07-18:oz:support:abc123',
        trained_tokens: 4200,
        cost: 0.34,
      },
    ];

    const {service, datasetStore, modelsStore, vault, meteredEvents} = createFixture({enabled: true});
    const {ds, ver} = await seedDatasetWithRecords(datasetStore, 'tenant-a', 2);
    const {model, cred} = await seedOpenAiModel(modelsStore, vault, 'tenant-a');

    const created = await service.createJob({
      tenantId: 'tenant-a',
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      modelId: model.modelId,
      suffix: 'support',
      hyperparameters: {nEpochs: 3},
      userId: 'user-1',
    });

    assert.equal(created.status, 'queued');
    assert.ok(created.providerJobId?.startsWith('ftjob-mock-'));
    assert.equal(created.metrics.approvedRecords, 2);
    assert.equal(lastUploadAuth, `Bearer ${secretApiKey}`);
    assert.match(lastUploadBody, /name="purpose"\r\n\r\nfine-tune/);
    assert.match(lastUploadBody, /"role":"user"/);
    assert.match(lastUploadBody, /"role":"assistant"/);
    assert.doesNotMatch(lastUploadBody, /DO NOT TRAIN ON THIS/);
    assert.equal(lastCreatePayload?.model, 'gpt-4o-mini-2024-07-18');
    assert.equal(lastCreatePayload?.suffix, 'support');
    assert.deepEqual(lastCreatePayload?.hyperparameters, {n_epochs: 3});

    // Ensure plaintext API key never appears in stored job record or audit trail
    assert.doesNotMatch(JSON.stringify(created), new RegExp(secretApiKey));
    const audit = await modelsStore.listAudit('tenant-a', 20);
    assert.doesNotMatch(JSON.stringify(audit), new RegExp(secretApiKey));

    // Usage metering recorded idempotently
    assert.equal(meteredEvents.length, 1);
    assert.equal(meteredEvents[0].usageCategory, 'fine_tuning');
    assert.equal(meteredEvents[0].idempotencyKey, `ft_job:${created.jobId}`);

    // Tenant isolation: tenant B cannot read or cancel tenant A's job
    const crossRead = await service.getJob('tenant-b', created.jobId);
    assert.equal(crossRead, null);
    await assert.rejects(
      () => service.cancelJob('tenant-b', created.jobId),
      (err: unknown) => err instanceof FinetuneError && err.statusCode === 404
    );

    // Poll 1: queued -> running
    const running = await service.getJob('tenant-a', created.jobId);
    assert.equal(running?.status, 'running');
    assert.equal(running?.registeredModelId, null);

    // Poll 2: running -> succeeded + auto-register in model registry
    const succeeded = await service.getJob('tenant-a', created.jobId);
    assert.equal(succeeded?.status, 'succeeded');
    assert.equal(succeeded?.fineTunedModel, 'ft:gpt-4o-mini-2024-07-18:oz:support:abc123');
    assert.equal(succeeded?.cost, 0.34);
    assert.equal(succeeded?.metrics.trainedTokens, 4200);
    assert.ok(succeeded?.registeredModelId);

    // Poll 3: idempotent (must NOT create duplicate model config)
    const afterRePoll = await service.getJob('tenant-a', created.jobId);
    assert.equal(afterRePoll?.registeredModelId, succeeded?.registeredModelId);

    const models = await modelsStore.listModelConfigs('tenant-a');
    assert.equal(models.length, 2); // base + registered fine-tuned model
    const ftModel = models.find((m) => m.modelId === succeeded?.registeredModelId);
    assert.ok(ftModel);
    assert.equal(ftModel.modelName, 'ft:gpt-4o-mini-2024-07-18:oz:support:abc123');
    assert.equal(ftModel.credentialId, cred.credentialId);
    assert.equal(ftModel.provider, 'openai');
  });

  it('cancels an active fine-tuning job and sanitizes secrets from provider errors', async () => {
    mockEchoSecretOnError = false;
    mockCancelCalled = false;

    const {service, datasetStore, modelsStore, vault} = createFixture({enabled: true});
    const {ds, ver} = await seedDatasetWithRecords(datasetStore, 'tenant-a', 1);
    const {model} = await seedOpenAiModel(modelsStore, vault, 'tenant-a');

    const job = await service.createJob({
      tenantId: 'tenant-a',
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      modelId: model.modelId,
    });

    const cancelled = await service.cancelJob('tenant-a', job.jobId);
    assert.equal(mockCancelCalled, true);
    assert.equal(cancelled.status, 'cancelled');

    // Secret scrubbing on provider errors
    mockEchoSecretOnError = true;
    await assert.rejects(
      () =>
        service.createJob({
          tenantId: 'tenant-a',
          datasetId: ds.datasetId,
          versionId: ver.versionId,
          modelId: model.modelId,
        }),
      (err: unknown) => {
        assert.ok(err instanceof FinetuneError);
        assert.doesNotMatch(err.message, new RegExp(secretApiKey));
        return true;
      }
    );
    mockEchoSecretOnError = false;
  });
});
