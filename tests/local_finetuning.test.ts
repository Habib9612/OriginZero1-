/**
 * Local LoRA fine-tuning lifecycle test with a mocked python-engine HTTP sidecar.
 * Verifies:
 *  - Feature flags default OFF
 *  - Capability probe proxies real sidecar response
 *  - Submit -> poll (running w/ step & loss) -> succeeded -> auto-registers local_lora model
 *  - Cancel path calls sidecar POST /train/:id/cancel
 *  - LocalLoraModelProvider routes inference through sidecar POST /infer
 *  - X-OriginZero-Python-Token header enforced
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {describe, it} from 'node:test';
import {PythonServiceClient} from '../server/python/pythonClient.ts';
import {FinetuningService} from '../server/model-intelligence/finetuning/finetuningService.ts';
import {FinetuningStore} from '../server/model-intelligence/finetuning/finetuningStore.ts';
import {DatasetStore} from '../server/model-intelligence/datasets/datasetStore.ts';
import {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import {ModelsStore} from '../server/model-intelligence/models/modelsStore.ts';
import {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import {createProviderRegistry} from '../server/model-intelligence/models/providers.ts';
import {isLocalFinetuningEnabled} from '../server/model-intelligence/finetuning/types.ts';

async function startMockSidecar(expectedToken: string) {
  const jobs = new Map<string, any>();
  const pollCount = new Map<string, number>();

  const server = http.createServer(async (req, res) => {
    const token = req.headers['x-originzero-python-token'];
    const url = req.url || '/';

    if (url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({service: 'originzero-python-engine', status: 'ok', engines: ['trafilatura']}));
      return;
    }

    if (token !== expectedToken) {
      res.writeHead(401, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({detail: 'Unauthorized'}));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const body = bodyText ? JSON.parse(bodyText) : {};

    if (req.method === 'GET' && url === '/train/capabilities') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          cuda_available: false,
          gpu_count: 0,
          gpu_name: null,
          vram_bytes: 0,
          vram_gb: 0,
          dependencies_installed: true,
          max_feasible_model_size: '<1B (CPU only — very slow)',
          cpu_only_tiny_models_allowed: true,
          note: 'No CUDA GPU detected (mock).',
          active_job_id: null,
          queue_depth: 0,
        })
      );
      return;
    }

    if (req.method === 'POST' && url === '/train') {
      const state = {
        job_id: body.job_id,
        status: 'queued',
        base_model: body.base_model,
        method: 'lora',
        step: 0,
        total_steps: 4,
        epoch: 0,
        loss: null,
        progress_pct: 0,
        adapter_path: null,
        warning: 'CPU_ONLY_WARNING: mock tiny model',
        error: null,
      };
      jobs.set(body.job_id, state);
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(state));
      return;
    }

    const cancelMatch = url.match(/^\/train\/([^/]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      const id = decodeURIComponent(cancelMatch[1]);
      const st = jobs.get(id);
      if (!st) {
        res.writeHead(404, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({detail: 'Not found'}));
        return;
      }
      st.status = 'cancelled';
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(st));
      return;
    }

    const statusMatch = url.match(/^\/train\/([^/]+)$/);
    if (req.method === 'GET' && statusMatch) {
      const id = decodeURIComponent(statusMatch[1]);
      const st = jobs.get(id);
      if (!st) {
        res.writeHead(404, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({detail: 'Not found'}));
        return;
      }
      const count = (pollCount.get(id) ?? 0) + 1;
      pollCount.set(id, count);
      if (st.status !== 'cancelled') {
        if (count === 1) {
          st.status = 'running';
          st.step = 2;
          st.epoch = 0.5;
          st.loss = 1.42;
          st.progress_pct = 50;
        } else {
          st.status = 'succeeded';
          st.step = 4;
          st.epoch = 1.0;
          st.loss = 0.71;
          st.progress_pct = 100;
          st.adapter_path = `/tmp/originzero-lora-jobs/${id}/adapter`;
        }
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(st));
      return;
    }

    if (req.method === 'POST' && url === '/infer') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(
        JSON.stringify({
          job_id: body.job_id,
          base_model: 'Qwen/Qwen2.5-0.5B-Instruct',
          content: `lora-answer-for:${body.job_id}`,
          input_tokens: 12,
          output_tokens: 6,
        })
      );
      return;
    }

    res.writeHead(404, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({detail: 'Not found'}));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Local LoRA fine-tuning integration', () => {
  it('stays strictly disabled by default unless both flags are true', () => {
    assert.equal(isLocalFinetuningEnabled({}), false);
    assert.equal(isLocalFinetuningEnabled({ORIGINZERO_LOCAL_FINETUNING_ENABLED: 'true'}), false);
    assert.equal(isLocalFinetuningEnabled({PYTHON_SERVICE_ENABLED: 'true'}), false);
    assert.equal(
      isLocalFinetuningEnabled({
        ORIGINZERO_LOCAL_FINETUNING_ENABLED: 'true',
        PYTHON_SERVICE_ENABLED: 'true',
      }),
      true
    );
  });

  it('completes submit -> poll -> register -> infer -> cancel lifecycle with mocked sidecar', async () => {
    const token = 'oz_py_mock_test_token_12345';
    const sidecar = await startMockSidecar(token);
    const db = new DatabaseSync(':memory:');

    try {
      const pyClient = new PythonServiceClient({
        serviceUrl: sidecar.url,
        token,
        enabled: true,
      });

      const datasetStore = new DatasetStore({sqliteDb: db});
      const datasetService = new DatasetService({
        store: datasetStore,
        spacesService: {} as any,
        retrievalStore: {} as any,
      });
      const modelsStore = new ModelsStore({sqlite: db});
      const modelsService = new ModelsService({store: modelsStore});
      const finetuneStore = new FinetuningStore({sqliteDb: db});

      const env: NodeJS.ProcessEnv = {
        ORIGINZERO_LOCAL_FINETUNING_ENABLED: 'true',
        PYTHON_SERVICE_ENABLED: 'true',
      };

      const ft = new FinetuningService({
        store: finetuneStore,
        datasetService,
        modelsService,
        pythonClient: pyClient,
        env,
      });

      // 1. Seed dataset with 2 approved records
      const ds = await datasetStore.createDataset({
        tenantId: 't_lora',
        name: 'LoRA Smoke Dataset',
        description: 'test',
        datasetType: 'qa',
      });
      const ver = await datasetStore.createVersion({
        tenantId: 't_lora',
        datasetId: ds.datasetId,
        versionNumber: 1,
        recordCount: 2,
        manifest: {},
      });
      await datasetStore.saveRecord({
        datasetId: ds.datasetId,
        versionId: ver.versionId,
        tenantId: 't_lora',
        externalId: 'rec_1',
        prompt: 'What is OriginZero?',
        completion: 'OriginZero is an AI infrastructure platform.',
        context: null,
        sourceMetadata: {
          artifactId: 'art_1',
          versionId: 'v1',
          chunkId: 'chk_1',
          spaceId: 'spc_1',
          sourceFilename: 'doc.md',
          contentType: 'text/markdown',
          governanceState: 'INCLUDED',
          isTrainingBlocked: false,
          citationSnippet: 'OriginZero',
          retrievalScore: 1,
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
      await datasetStore.saveRecord({
        datasetId: ds.datasetId,
        versionId: ver.versionId,
        tenantId: 't_lora',
        externalId: 'rec_2',
        prompt: 'How are credentials protected?',
        completion: 'With versioned AES-256-GCM envelopes.',
        context: null,
        sourceMetadata: {
          artifactId: 'art_1',
          versionId: 'v1',
          chunkId: 'chk_2',
          spaceId: 'spc_1',
          sourceFilename: 'doc.md',
          contentType: 'text/markdown',
          governanceState: 'INCLUDED',
          isTrainingBlocked: false,
          citationSnippet: 'AES-256-GCM',
          retrievalScore: 1,
        },
        qualityScores: {
          completeness: 92,
          accuracy: 92,
          evidenceCoverage: 92,
          diversity: 90,
          duplicationPenalty: 0,
          governanceCompliance: 100,
          freshness: 100,
          overallScore: 92,
          explanation: [],
        },
        validationStatus: 'approved',
      });

      // 2. Check capabilities
      const caps = await ft.getLocalCapabilities();
      assert.equal(caps.enabled, true);
      assert.equal(caps.reachable, true);
      assert.equal(caps.cudaAvailable, false);
      assert.equal(caps.maxFeasibleModelSize, '<1B (CPU only — very slow)');

      // 3. Submit job
      const created = await ft.createJob({
        tenantId: 't_lora',
        datasetId: ds.datasetId,
        versionId: ver.versionId,
        provider: 'local_lora',
        baseModel: 'Qwen/Qwen2.5-0.5B-Instruct',
        adapterName: 'smoke-adapter',
      });
      assert.equal(created.provider, 'local_lora');
      assert.equal(created.status, 'queued');

      // 4. First poll -> running with step & loss
      const running = await ft.getJob('t_lora', created.jobId, {sync: true});
      assert.equal(running?.status, 'running');
      assert.equal(running?.metrics.currentStep, 2);
      assert.equal(running?.metrics.trainingLoss, 1.42);

      // 5. Second poll -> succeeded & registered model
      const done = await ft.getJob('t_lora', created.jobId, {sync: true});
      assert.equal(done?.status, 'succeeded');
      assert.ok(done?.registeredModelId);
      assert.ok(done?.metrics.artifactUri?.includes('/adapter'));

      const registeredModel = await modelsStore.getModelConfigById('t_lora', done!.registeredModelId!);
      assert.equal(registeredModel?.provider, 'local_lora');

      // 6. Inference provider path (used by Evaluation Suite)
      const registry = createProviderRegistry({}, {pythonClient: pyClient});
      const adapterProvider = registry.get('local_lora');
      assert.ok(adapterProvider);
      const inferRes = await adapterProvider!.complete({
        modelName: done!.fineTunedModel!,
        messages: [{role: 'user', content: 'Hello'}],
      });
      assert.ok(inferRes.content.includes('lora-answer-for:'));

      // 7. Cancel a queued job
      const jobToCancel = await ft.createJob({
        tenantId: 't_lora',
        datasetId: ds.datasetId,
        versionId: ver.versionId,
        provider: 'local_lora',
        baseModel: 'Qwen/Qwen2.5-0.5B-Instruct',
      });
      const cancelled = await ft.cancelJob('t_lora', jobToCancel.jobId);
      assert.equal(cancelled.status, 'cancelled');
    } finally {
      db.close();
      await sidecar.close();
    }
  });
});
