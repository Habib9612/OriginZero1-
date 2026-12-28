/**
 * Integration tests for OriginZero Model Studio OSS capabilities:
 *  1. LiteLLM proxy routing + real cost capture (header + _hidden_params fallback)
 *  2. LLaMA-Factory submit / poll / cancel / register lifecycle + alpaca/sharegpt payload + errorHint
 *  3. Deterministic SHA-256 train/val split ratio + zero leakage across shuffled input
 *  4. Comparison eval delta + regression flags + auto-trigger via onJobSucceeded hook
 *  5. Synthetic dataset generation calls Python sidecar with token auth & lands pending_review
 *  6. All new flags OFF by default -> 503 disabled codes & zero behavior change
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
import {splitRecords} from '../server/model-intelligence/datasets/datasetExporter.ts';
import type {DatasetRecordRecord} from '../server/model-intelligence/datasets/types.ts';
import {
  FinetuningStore,
  applySqliteFinetuneJobsSchema,
} from '../server/model-intelligence/finetuning/finetuningStore.ts';
import {FinetuningService} from '../server/model-intelligence/finetuning/finetuningService.ts';
import {FinetuneError} from '../server/model-intelligence/finetuning/types.ts';
import {EvaluationStore} from '../server/model-intelligence/evaluation/evaluationStore.ts';
import {EvaluationService} from '../server/model-intelligence/evaluation/evaluationService.ts';
import {EvaluationError} from '../server/model-intelligence/evaluation/types.ts';
import {DatasetError} from '../server/model-intelligence/datasets/types.ts';

function applyTrainingStudioSqliteSchema(db: DatabaseSync): void {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'server/db/migrations/010_model_intelligence_training_studio.up.sql'),
    'utf8'
  );
  db.exec(sql);
}

function makeRecordFixture(id: string, prompt = `Prompt ${id}`, completion = `Completion ${id}`): DatasetRecordRecord {
  return {
    recordId: id,
    datasetId: 'ds_test',
    versionId: 'ver_test',
    tenantId: 'tenant_a',
    externalId: `ext_${id}`,
    prompt,
    completion,
    context: `Context for ${id}`,
    sourceMetadata: {
      artifactId: 'art_1',
      artifactVersionId: 'artv_1',
      spaceId: 'sp_1',
      blockIds: [],
      chunkIds: [],
      governanceState: 'INCLUDED',
      isRedacted: false,
      isTrainingBlocked: false,
      sourceFilename: 'doc.md',
    },
    qualityScores: {
      completeness: 90,
      accuracy: 90,
      evidenceCoverage: 90,
      diversity: 90,
      duplicationPenalty: 0,
      governanceCompliance: 100,
      freshness: 100,
      overallScore: 92,
      explanation: [],
    },
    validationStatus: 'approved',
    generationSource: 'space',
    reviewNotes: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

async function seedApprovedDataset(datasetStore: DatasetStore, tenantId: string, count: number) {
  const ds = await datasetStore.createDataset({
    tenantId,
    name: 'OSS Eval & Train Dataset',
    datasetType: 'qa',
  });
  const ver = await datasetStore.createVersion({
    datasetId: ds.datasetId,
    tenantId,
    versionNumber: 1,
    recordCount: count,
  });

  for (let i = 0; i < count; i += 1) {
    await datasetStore.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId,
      externalId: `oss-ext-${i}`,
      prompt: `Explain security control ${i} for OriginZero deployments?`,
      completion: `OriginZero enforces tenant isolation and encrypted credentials for control ${i}.`,
      context: `Security documentation section ${i}.`,
      sourceMetadata: {
        artifactId: `art_${i}`,
        artifactVersionId: `artv_${i}`,
        spaceId: 'sp_sec',
        blockIds: [],
        chunkIds: [],
        governanceState: 'INCLUDED',
        isRedacted: false,
        isTrainingBlocked: false,
        sourceFilename: 'security.md',
      },
      qualityScores: {
        completeness: 94,
        accuracy: 95,
        evidenceCoverage: 92,
        diversity: 90,
        duplicationPenalty: 0,
        governanceCompliance: 100,
        freshness: 100,
        overallScore: 94,
        explanation: [],
      },
      validationStatus: 'approved',
    });
  }

  return {dataset: ds, version: ver};
}

describe('Model Studio OSS Integrations', () => {
  const testMasterKey = Buffer.alloc(32, 0x55).toString('base64');
  const pythonToken = 'oz-test-synth-token-123456';

  let mockServer: http.Server;
  let mockOrigin: string;
  let litellmMode: 'header' | 'hidden_params' | 'none' = 'header';
  let lfUploadBody = '';
  let lfCreatePayload: Record<string, any> | null = null;
  let lfPollSequence: Array<Record<string, any>> = [];
  let lfPollIdx = 0;
  let lfCancelHit = false;
  let synthReceivedToken = '';
  let synthReceivedBody: Record<string, any> | null = null;
  let completionBehavior: 'base_good_tuned_bad' | 'base_bad_tuned_good' = 'base_bad_tuned_good';
  let jobCounter = 0;

  before(async () => {
    mockServer = http.createServer(async (req, res) => {
      const urlPath = (req.url ?? '').split('?')[0];
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const rawBody = Buffer.concat(chunks).toString('utf8');

      res.setHeader('Content-Type', 'application/json');

      // ── LiteLLM & LLaMA-Factory chat completions ──
      if (req.method === 'POST' && urlPath === '/litellm/v1/chat/completions') {
        const parsed = rawBody ? JSON.parse(rawBody) : {};
        const model = String(parsed.model ?? 'gpt-4o-mini');
        const content =
          model.includes('tuned')
            ? completionBehavior === 'base_bad_tuned_good'
              ? 'OriginZero enforces tenant isolation and encrypted credentials for control.'
              : 'unrelated wrong reply'
            : model.includes('base')
              ? completionBehavior === 'base_bad_tuned_good'
                ? 'unrelated wrong reply'
                : 'OriginZero enforces tenant isolation and encrypted credentials for control.'
              : 'LiteLLM routed completion OK';

        const payload: Record<string, any> = {
          id: 'chatcmpl-litellm-1',
          model,
          choices: [{message: {role: 'assistant', content}, finish_reason: 'stop'}],
          usage: {prompt_tokens: 120, completion_tokens: 40, total_tokens: 160},
        };

        if (litellmMode === 'header') {
          res.setHeader('x-litellm-response-cost', '0.00425');
        } else if (litellmMode === 'hidden_params') {
          payload._hidden_params = {response_cost: 0.00775};
        }

        res.statusCode = 200;
        res.end(JSON.stringify(payload));
        return;
      }

      // ── LLaMA-Factory file upload ──
      if (req.method === 'POST' && urlPath === '/lf/v1/files') {
        lfUploadBody = rawBody;
        res.statusCode = 200;
        res.end(JSON.stringify({id: `lf-file-${++jobCounter}`, object: 'file', purpose: 'fine-tune'}));
        return;
      }

      // ── LLaMA-Factory job create ──
      if (req.method === 'POST' && urlPath === '/lf/v1/fine_tuning/jobs') {
        lfCreatePayload = JSON.parse(rawBody);
        const id = `lf-job-${jobCounter}`;
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            id,
            object: 'fine_tuning.job',
            model: lfCreatePayload?.model,
            status: 'queued',
            fine_tuned_model: null,
          })
        );
        return;
      }

      // ── LLaMA-Factory cancel ──
      const cancelMatch = urlPath.match(/^\/lf\/v1\/fine_tuning\/jobs\/([^/]+)\/cancel$/);
      if (req.method === 'POST' && cancelMatch) {
        lfCancelHit = true;
        res.statusCode = 200;
        res.end(JSON.stringify({id: decodeURIComponent(cancelMatch[1]), status: 'cancelled'}));
        return;
      }

      // ── LLaMA-Factory poll ──
      const getMatch = urlPath.match(/^\/lf\/v1\/fine_tuning\/jobs\/([^/]+)$/);
      if (req.method === 'GET' && getMatch) {
        const next = lfPollSequence[Math.min(lfPollIdx, Math.max(0, lfPollSequence.length - 1))] ?? {
          status: 'running',
        };
        lfPollIdx += 1;
        res.statusCode = 200;
        res.end(JSON.stringify({id: decodeURIComponent(getMatch[1]), ...next}));
        return;
      }

      // ── Python sidecar synthesizer ──
      if (req.method === 'POST' && urlPath === '/v1/synthesize-dataset') {
        synthReceivedToken = String(req.headers['x-originzero-python-token'] ?? '');
        if (synthReceivedToken !== pythonToken) {
          res.statusCode = 401;
          res.end(JSON.stringify({detail: 'Unauthorized'}));
          return;
        }
        synthReceivedBody = JSON.parse(rawBody);
        const count = Number(synthReceivedBody?.count ?? 2);
        const records = Array.from({length: count}, (_, i) => ({
          prompt: `Synthetic prompt ${i + 1}`,
          completion: `Synthetic completion ${i + 1} grounded in approved source.`,
          context: 'Grounded seed context',
          metadata: {mode: synthReceivedBody?.mode},
        }));
        res.statusCode = 200;
        res.end(JSON.stringify({engine: 'distilabel-local-deterministic', egress_enabled: false, records}));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({error: {message: `Unhandled route: ${req.method} ${urlPath}`}}));
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Mock server failed to bind.');
    mockOrigin = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      mockServer.close((err) => (err ? reject(err) : resolve()))
    );
  });

  function createFixture(envOverrides: NodeJS.ProcessEnv = {}) {
    const db = new DatabaseSync(':memory:');
    applySqliteModelsSchema(db);
    applyTrainingStudioSqliteSchema(db);
    applySqliteFinetuneJobsSchema(db);

    const env: NodeJS.ProcessEnv = {
      ...envOverrides,
    };

    const vault = new CredentialVault({masterKey: testMasterKey});
    const modelsStore = new ModelsStore({sqlite: db});
    const modelsService = new ModelsService({
      store: modelsStore,
      vault,
      guardOptions: {
        allowLoopbackForTests: true,
      },
    });
    const datasetStore = new DatasetStore({sqliteDb: db});
    const datasetService = new DatasetService({
      store: datasetStore,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const evalStore = new EvaluationStore({sqliteDb: db});
    const evalService = new EvaluationService({
      store: evalStore,
      datasetStore,
      modelsService,
      env,
    });
    const finetuningStore = new FinetuningStore({sqliteDb: db});
    const finetuningService = new FinetuningService({
      store: finetuningStore,
      datasetService,
      modelsService,
      vault,
      guardOptions: {allowLoopbackForTests: true},
      env,
    });

    return {
      db,
      modelsStore,
      modelsService,
      datasetStore,
      datasetService,
      evalStore,
      evalService,
      finetuningStore,
      finetuningService,
    };
  }

  it('1. routes litellm completions and captures real cost from header and _hidden_params', async () => {
    const prevEnabled = process.env.LITELLM_ENABLED;
    const prevUrl = process.env.LITELLM_PROXY_URL;
    const prevKey = process.env.LITELLM_MASTER_KEY;
    process.env.LITELLM_ENABLED = 'true';
    process.env.LITELLM_PROXY_URL = `${mockOrigin}/litellm`;
    process.env.LITELLM_MASTER_KEY = 'sk-litellm-test';
    try {
      const fx = createFixture({
        LITELLM_ENABLED: 'true',
        LITELLM_PROXY_URL: `${mockOrigin}/litellm`,
        LITELLM_MASTER_KEY: 'sk-litellm-test',
      });

      const model = await fx.modelsService.createModel({
        tenantId: 'tenant_litellm',
        provider: 'litellm',
        modelName: 'gpt-4o-mini',
        displayName: 'LiteLLM GPT-4o Mini',
        endpointUrl: `${mockOrigin}/litellm/v1`,
      });

      litellmMode = 'header';
      const r1 = await fx.modelsService.complete({
        tenantId: 'tenant_litellm',
        modelId: model.modelId,
        messages: [{role: 'user', content: 'ping'}],
      });
      assert.equal(r1.response.content, 'LiteLLM routed completion OK');
      assert.equal(r1.response.actualCostUsd, 0.00425);
      assert.equal(r1.response.costSource, 'litellm');

      await fx.modelsStore.recordUsage({
        tenantId: 'tenant_litellm',
        projectId: null,
        workspaceId: null,
        conversationId: null,
        requestId: 'req_litellm_1',
        modelId: model.modelId,
        provider: 'litellm',
        modelName: model.modelName,
        actorType: 'user',
        actorId: 'usr_1',
        inputTokens: r1.response.usage?.inputTokens ?? 0,
        outputTokens: r1.response.usage?.outputTokens ?? 0,
        retrievalLatencyMs: 0,
        inferenceLatencyMs: r1.response.latencyMs,
        totalLatencyMs: r1.response.latencyMs,
        retrievalResultCount: 0,
        estimatedCostUsd: r1.response.estimatedCostUsd ?? 0,
        actualCostUsd: r1.response.actualCostUsd ?? null,
        costSource: r1.response.costSource ?? null,
        errorCode: null,
      });

      litellmMode = 'hidden_params';
      const r2 = await fx.modelsService.complete({
        tenantId: 'tenant_litellm',
        modelId: model.modelId,
        messages: [{role: 'user', content: 'ping 2'}],
      });
      assert.equal(r2.response.actualCostUsd, 0.00775);
      assert.equal(r2.response.costSource, 'litellm');

      await fx.modelsStore.recordUsage({
        tenantId: 'tenant_litellm',
        projectId: null,
        workspaceId: null,
        conversationId: null,
        requestId: 'req_litellm_2',
        modelId: model.modelId,
        provider: 'litellm',
        modelName: model.modelName,
        actorType: 'user',
        actorId: 'usr_1',
        inputTokens: r2.response.usage?.inputTokens ?? 0,
        outputTokens: r2.response.usage?.outputTokens ?? 0,
        retrievalLatencyMs: 0,
        inferenceLatencyMs: r2.response.latencyMs,
        totalLatencyMs: r2.response.latencyMs,
        retrievalResultCount: 0,
        estimatedCostUsd: r2.response.estimatedCostUsd ?? 0,
        actualCostUsd: r2.response.actualCostUsd ?? null,
        costSource: r2.response.costSource ?? null,
        errorCode: null,
      });

      const summary = await fx.modelsStore.getUsageSummary('tenant_litellm');
      assert.ok(Math.abs((summary.totalActualCostUsd ?? 0) - 0.012) < 1e-6);
      assert.equal(summary.byProvider[0]?.provider, 'litellm');
      assert.ok(Math.abs((summary.byProvider[0]?.actualCostUsd ?? 0) - 0.012) < 1e-6);
      assert.ok(Array.isArray(summary.byModel) && summary.byModel.length === 1);
    } finally {
      if (prevEnabled === undefined) delete process.env.LITELLM_ENABLED;
      else process.env.LITELLM_ENABLED = prevEnabled;
      if (prevUrl === undefined) delete process.env.LITELLM_PROXY_URL;
      else process.env.LITELLM_PROXY_URL = prevUrl;
      if (prevKey === undefined) delete process.env.LITELLM_MASTER_KEY;
      else process.env.LITELLM_MASTER_KEY = prevKey;
    }
  });

  it('2. runs LLaMA-Factory submit / poll / cancel / register lifecycle with alpaca export and errorHint', async () => {
    const fx = createFixture({
      ORIGINZERO_FINETUNING_ENABLED: 'true',
      LLAMAFACTORY_ENABLED: 'true',
      LLAMAFACTORY_API_URL: `${mockOrigin}/lf`,
      LLAMAFACTORY_API_TOKEN: 'lf-secret-token',
    });

    const {dataset, version} = await seedApprovedDataset(fx.datasetStore, 'tenant_lf', 10);

    // Run preflight (valSplitRatio represents the train partition fraction, default 0.9)
    const preflight = await fx.finetuningService.runPreflight('tenant_lf', {
      provider: 'llamafactory',
      baseModel: 'Qwen/Qwen2.5-7B-Instruct',
      datasetId: dataset.datasetId,
      versionId: version.versionId,
      valSplitRatio: 0.8,
    });
    assert.equal(preflight.canSubmit, true);
    assert.equal(preflight.approvedRecordCount, 10);
    assert.equal(preflight.trainCount, 8);
    assert.equal(preflight.valCount, 2);

    // Submit with alpaca format
    lfUploadBody = '';
    lfCreatePayload = null;
    lfPollIdx = 0;
    lfPollSequence = [
      {status: 'running', trained_tokens: 512},
      {
        status: 'succeeded',
        fine_tuned_model: 'adapter:qwen-oz-v1',
        trained_tokens: 2048,
      },
    ];

    const created = await fx.finetuningService.createJob({
      tenantId: 'tenant_lf',
      userId: 'usr_1',
      provider: 'llamafactory',
      baseModel: 'Qwen/Qwen2.5-7B-Instruct',
      datasetId: dataset.datasetId,
      versionId: version.versionId,
      datasetFormat: 'alpaca',
      adapterName: 'oz-qwen-lora-v1',
      valSplitRatio: 0.8,
    });
    assert.equal(created.provider, 'llamafactory');
    assert.equal(created.adapterName, 'oz-qwen-lora-v1');
    assert.equal(created.valSplitRatio, 0.8);
    assert.ok(lfUploadBody.includes('"instruction"'), 'expected alpaca JSON instruction field');
    assert.ok(lfUploadBody.includes('"output"'), 'expected alpaca JSON output field');
    assert.equal((lfCreatePayload as Record<string, any> | null)?.model, 'Qwen/Qwen2.5-7B-Instruct');

    // Poll until succeeded and auto-registered
    const running = await fx.finetuningService.getJob('tenant_lf', created.jobId, {sync: true, userId: 'usr_1'});
    assert.equal(running?.status, 'running');

    const succeeded = await fx.finetuningService.getJob('tenant_lf', created.jobId, {sync: true, userId: 'usr_1'});
    assert.equal(succeeded?.status, 'succeeded');
    assert.ok(succeeded?.registeredModelId, 'expected fine-tuned model to be auto-registered');

    const registered = await fx.modelsService.getModel('tenant_lf', succeeded!.registeredModelId!);
    assert.equal(registered?.provider, 'llamafactory');
    assert.equal(registered?.modelName, 'adapter:qwen-oz-v1');

    // Test failure errorHint derivation
    lfPollIdx = 0;
    lfPollSequence = [{status: 'failed', error: {message: 'CUDA out of memory while allocating tensor'}}];
    const failJob = await fx.finetuningService.createJob({
      tenantId: 'tenant_lf',
      userId: 'usr_1',
      provider: 'llamafactory',
      baseModel: 'Qwen/Qwen2.5-7B-Instruct',
      datasetId: dataset.datasetId,
      versionId: version.versionId,
      datasetFormat: 'sharegpt',
    });
    assert.ok(lfUploadBody.includes('"conversations"'), 'expected sharegpt JSON conversations field');
    const failed = await fx.finetuningService.getJob('tenant_lf', failJob.jobId, {sync: true, userId: 'usr_1'});
    assert.equal(failed?.status, 'failed');
    assert.ok(failed?.errorHint && /gpu|memory|oom|batch/i.test(failed.errorHint));

    // Test cancellation
    lfCancelHit = false;
    lfPollIdx = 0;
    lfPollSequence = [{status: 'running'}];
    const cancelJob = await fx.finetuningService.createJob({
      tenantId: 'tenant_lf',
      userId: 'usr_1',
      provider: 'llamafactory',
      baseModel: 'Qwen/Qwen2.5-7B-Instruct',
      datasetId: dataset.datasetId,
      versionId: version.versionId,
    });
    const cancelled = await fx.finetuningService.cancelJob('tenant_lf', cancelJob.jobId, 'usr_1');
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(lfCancelHit, true);
  });

  it('3. splits datasets deterministically by SHA-256 with requested ratio and zero leakage', () => {
    const records = Array.from({length: 50}, (_, i) => makeRecordFixture(`rec_${i.toString().padStart(3, '0')}`));
    const reversed = [...records].reverse();

    const p1 = splitRecords(records, 'all', 0.8);
    const p2 = splitRecords(reversed, 'all', 0.8);

    assert.equal(p1.train.length, 40);
    assert.equal(p1.val.length, 10);

    const trainIds1 = p1.train.map((r) => r.recordId);
    const trainIds2 = p2.train.map((r) => r.recordId);
    const valIds1 = p1.val.map((r) => r.recordId);
    const valIds2 = p2.val.map((r) => r.recordId);

    assert.deepEqual(trainIds1, trainIds2);
    assert.deepEqual(valIds1, valIds2);

    const trainSet = new Set(trainIds1);
    const overlap = valIds1.filter((id) => trainSet.has(id));
    assert.equal(overlap.length, 0, 'train and val partitions must have zero leakage');
  });

  it('4. compares models, flags regressions beyond threshold, and auto-triggers on fine-tune success', async () => {
    const prevEnabled = process.env.LITELLM_ENABLED;
    const prevUrl = process.env.LITELLM_PROXY_URL;
    const prevLfEnabled = process.env.LLAMAFACTORY_ENABLED;
    const prevLfUrl = process.env.LLAMAFACTORY_API_URL;
    process.env.LITELLM_ENABLED = 'true';
    process.env.LITELLM_PROXY_URL = `${mockOrigin}/litellm`;
    process.env.LLAMAFACTORY_ENABLED = 'true';
    process.env.LLAMAFACTORY_API_URL = `${mockOrigin}/lf`;
    try {
      const env: NodeJS.ProcessEnv = {
        ORIGINZERO_FINETUNING_ENABLED: 'true',
        LITELLM_ENABLED: 'true',
        LITELLM_PROXY_URL: `${mockOrigin}/litellm`,
        COMPARISON_EVAL_ENABLED: 'true',
        EVAL_REGRESSION_THRESHOLD_PCT: '5',
      };
      const fx = createFixture(env);
      const {dataset, version} = await seedApprovedDataset(fx.datasetStore, 'tenant_eval', 10);

      const baseModel = await fx.modelsService.createModel({
        tenantId: 'tenant_eval',
        provider: 'litellm',
        modelName: 'base-eval-model',
        displayName: 'Base Eval',
        endpointUrl: `${mockOrigin}/litellm/v1`,
      });
      const tunedModel = await fx.modelsService.createModel({
        tenantId: 'tenant_eval',
        provider: 'litellm',
        modelName: 'tuned-eval-model',
        displayName: 'Tuned Eval',
        endpointUrl: `${mockOrigin}/litellm/v1`,
      });

      // Case A: tuned model improves over base
      completionBehavior = 'base_bad_tuned_good';
      const improvedRun = await fx.evalService.compareModels({
        tenantId: 'tenant_eval',
        datasetId: dataset.datasetId,
        versionId: version.versionId,
        baseModelId: baseModel.modelId,
        tunedModelId: tunedModel.modelId,
        split: 'val',
        splitRatio: 0.8,
      });
      assert.equal(improvedRun.runType, 'compare');
      assert.equal(improvedRun.regressionDetected, false);
      assert.equal(improvedRun.comparisonReport?.overallStatus, 'improved');
      assert.ok((improvedRun.comparisonReport?.metrics.find((m) => m.key === 'passRatePct')?.delta ?? 0) > 0);

      // Case B: tuned model regresses -> regressionDetected = true + recommendation created
      completionBehavior = 'base_good_tuned_bad';
      const regressedRun = await fx.evalService.compareModels({
        tenantId: 'tenant_eval',
        datasetId: dataset.datasetId,
        versionId: version.versionId,
        baseModelId: baseModel.modelId,
        tunedModelId: tunedModel.modelId,
        split: 'val',
        splitRatio: 0.8,
      });
      assert.equal(regressedRun.regressionDetected, true);
      assert.equal(regressedRun.comparisonReport?.overallStatus, 'regressed');
      assert.ok((regressedRun.comparisonReport?.regressedMetrics.length ?? 0) > 0);

      const recs = await fx.evalStore.listRecommendations('tenant_eval');
      assert.ok(recs.some((r) => /regression/i.test(r.title)));

      // Case C: auto-trigger via onJobSucceeded hook wired into FinetuningService
      const ftEnv: NodeJS.ProcessEnv = {
        ...env,
        LLAMAFACTORY_ENABLED: 'true',
        LLAMAFACTORY_API_URL: `${mockOrigin}/lf`,
      };
      const hookFx = createFixture(ftEnv);
      const seeded = await seedApprovedDataset(hookFx.datasetStore, 'tenant_hook', 10);
      await hookFx.modelsService.createModel({
        tenantId: 'tenant_hook',
        provider: 'litellm',
        modelName: 'Qwen/Qwen2.5-7B-Instruct',
        displayName: 'Hook Base Model',
        endpointUrl: `${mockOrigin}/litellm/v1`,
      });

      let hookCalled = false;
      const hookedFinetune = new FinetuningService({
        store: hookFx.finetuningStore,
        datasetService: hookFx.datasetService,
        modelsService: hookFx.modelsService,
        env: ftEnv,
        guardOptions: {allowLoopbackForTests: true},
        onJobSucceeded: async (job, userId) => {
          hookCalled = true;
          const models = await hookFx.modelsService.listModels(job.tenantId);
          const bm = models.find((m) => m.modelName === job.baseModel);
          if (!bm || !job.registeredModelId) return;
          const run = await hookFx.evalService.compareModels({
            tenantId: job.tenantId,
            datasetId: job.datasetId,
            versionId: job.versionId,
            baseModelId: bm.modelId,
            tunedModelId: job.registeredModelId,
            split: 'val',
            userId,
          });
          return {runId: run.runId};
        },
      });

      lfPollIdx = 0;
      lfPollSequence = [{status: 'succeeded', fine_tuned_model: 'tuned-hook-model', trained_tokens: 1024}];
      const job = await hookedFinetune.createJob({
        tenantId: 'tenant_hook',
        userId: 'usr_hook',
        provider: 'llamafactory',
        baseModel: 'Qwen/Qwen2.5-7B-Instruct',
        datasetId: seeded.dataset.datasetId,
        versionId: seeded.version.versionId,
      });
      const synced = await hookedFinetune.getJob('tenant_hook', job.jobId, {sync: true, userId: 'usr_hook'});
      assert.equal(hookCalled, true);
      assert.ok(synced?.comparisonEvalRunId, 'expected auto-triggered comparisonEvalRunId on job');
    } finally {
      if (prevEnabled === undefined) delete process.env.LITELLM_ENABLED;
      else process.env.LITELLM_ENABLED = prevEnabled;
      if (prevUrl === undefined) delete process.env.LITELLM_PROXY_URL;
      else process.env.LITELLM_PROXY_URL = prevUrl;
      if (prevLfEnabled === undefined) delete process.env.LLAMAFACTORY_ENABLED;
      else process.env.LLAMAFACTORY_ENABLED = prevLfEnabled;
      if (prevLfUrl === undefined) delete process.env.LLAMAFACTORY_API_URL;
      else process.env.LLAMAFACTORY_API_URL = prevLfUrl;
    }
  });

  it('5. sends X-OriginZero-Python-Token for synthetic generation and keeps all records pending_review', async () => {
    const prevFlag = process.env.SYNTHETIC_DATA_ENABLED;
    process.env.SYNTHETIC_DATA_ENABLED = 'true';
    try {
      const fx = createFixture();
      const {dataset} = await seedApprovedDataset(fx.datasetStore, 'tenant_syn', 2);

      synthReceivedToken = '';
      synthReceivedBody = null;
      const result = await fx.datasetService.generateSyntheticRecords({
        tenantId: 'tenant_syn',
        datasetId: dataset.datasetId,
        mode: 'instruction_augmentation',
        count: 3,
        pythonServiceUrl: mockOrigin,
        pythonServiceToken: pythonToken,
        userId: 'usr_syn',
      });

      assert.equal(synthReceivedToken, pythonToken);
      assert.equal((synthReceivedBody as Record<string, any> | null)?.mode, 'instruction_augmentation');
      assert.equal(result.records.length, 3);
      for (const rec of result.records) {
        assert.equal(rec.generationSource, 'synthetic');
        assert.equal(rec.validationStatus, 'pending_review');
      }

      const listed = await fx.datasetStore.listRecords('tenant_syn', dataset.datasetId, undefined, {
        generationSource: 'synthetic',
      });
      assert.equal(listed.length, 3);
      assert.ok(listed.every((r) => r.validationStatus === 'pending_review'));
    } finally {
      if (prevFlag === undefined) delete process.env.SYNTHETIC_DATA_ENABLED;
      else process.env.SYNTHETIC_DATA_ENABLED = prevFlag;
    }
  });

  it('6. keeps all new features OFF by default and fails closed with 503 disabled codes', async () => {
    const prevSynth = process.env.SYNTHETIC_DATA_ENABLED;
    delete process.env.SYNTHETIC_DATA_ENABLED;
    try {
      const fx = createFixture({}); // empty env => all flags off
      const {dataset, version} = await seedApprovedDataset(fx.datasetStore, 'tenant_off', 5);

      const caps = fx.finetuningService.getProviderCapabilities();
      assert.equal(caps.litellm, false);
      assert.equal(caps.llamafactory, false);
      assert.equal(fx.evalService.isComparisonEnabled(), false);

      await assert.rejects(
        () =>
          fx.modelsService.createModel({
            tenantId: 'tenant_off',
            provider: 'litellm',
            modelName: 'gpt-4o-mini',
            endpointUrl: `${mockOrigin}/litellm/v1`,
          }),
        (err: any) => err?.code === 'LITELLM_DISABLED' && err?.statusCode === 503
      );

      await assert.rejects(
        () =>
          fx.finetuningService.createJob({
            tenantId: 'tenant_off',
            userId: 'usr_1',
            provider: 'llamafactory',
            baseModel: 'Qwen/Qwen2.5-7B-Instruct',
            datasetId: dataset.datasetId,
            versionId: version.versionId,
          }),
        (err: unknown) => err instanceof FinetuneError && err.statusCode === 503
      );

      await assert.rejects(
        () =>
          fx.evalService.compareModels({
            tenantId: 'tenant_off',
            datasetId: dataset.datasetId,
            versionId: version.versionId,
            baseModelId: 'm1',
            tunedModelId: 'm2',
          }),
        (err: unknown) => err instanceof EvaluationError && err.code === 'COMPARISON_EVAL_DISABLED' && err.statusCode === 503
      );

      await assert.rejects(
        () =>
          fx.datasetService.generateSyntheticRecords({
            tenantId: 'tenant_off',
            datasetId: dataset.datasetId,
            mode: 'claim_backed_qa',
            count: 2,
          }),
        (err: unknown) => err instanceof DatasetError && err.code === 'SYNTHETIC_DATA_DISABLED' && err.statusCode === 503
      );
    } finally {
      if (prevSynth !== undefined) process.env.SYNTHETIC_DATA_ENABLED = prevSynth;
    }
  });
});
