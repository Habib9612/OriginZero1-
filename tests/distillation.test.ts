import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';
import {DatasetStore} from '../server/model-intelligence/datasets/datasetStore.ts';
import {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import {EvaluationStore} from '../server/model-intelligence/evaluation/evaluationStore.ts';
import {EvaluationService} from '../server/model-intelligence/evaluation/evaluationService.ts';
import {DistillationStore} from '../server/model-intelligence/distillation/store.ts';
import {
  DistillationService,
  type TeacherInvokeResult,
} from '../server/model-intelligence/distillation/service.ts';
import {createDistillationRouter} from '../server/model-intelligence/distillation/routes.ts';
import {DistillationError} from '../server/model-intelligence/distillation/types.ts';
import {TEMPLATE_VERSION} from '../server/model-intelligence/distillation/templates.ts';

function createTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const file of [
    '010_model_intelligence_training_studio.up.sql',
    '026_distillation_jobs.up.sql',
  ]) {
    const sql = fs.readFileSync(path.resolve('server/db/migrations', file), 'utf8');
    db.exec(sql);
  }
  return db;
}

function createFakeModelsService(models: Array<{modelId: string; tenantId: string; provider: string; modelName: string}>) {
  return {
    getModel: async (tenantId: string, modelId: string) =>
      models.find((m) => m.tenantId === tenantId && m.modelId === modelId) ?? null,
    complete: async () => {
      throw new Error('Real provider invocation forbidden in unit tests');
    },
  } as any;
}

async function seedSourceDataset(datasetStore: DatasetStore, tenantId: string) {
  const ds = await datasetStore.createDataset({
    tenantId,
    name: 'Source Verified Dataset',
    datasetType: 'qa',
  });
  const ver = await datasetStore.createVersion({
    datasetId: ds.datasetId,
    tenantId,
    versionNumber: 1,
    recordCount: 2,
    manifest: {},
  });
  const rec1 = await datasetStore.saveRecord({
    datasetId: ds.datasetId,
    versionId: ver.versionId,
    tenantId,
    externalId: 'src_1',
    prompt: 'What layers exist?',
    completion: 'GHOST, LITE, EDGE, LIVE.',
    context: 'OriginZero routes web requests through GHOST, LITE, EDGE, and LIVE tiers.',
    sourceUrl: 'https://docs.example.com/tiers',
    sourceMetadata: {
      artifactId: 'art_1',
      artifactVersionId: 'artv_1',
      spaceId: 'spc_1',
      blockIds: [],
      chunkIds: [],
      governanceState: 'INCLUDED',
      isRedacted: false,
      isTrainingBlocked: false,
      sourceFilename: 'tiers.md',
      sourceUrl: 'https://docs.example.com/tiers',
    },
    qualityScores: {
      completeness: 100,
      accuracy: 100,
      evidenceCoverage: 100,
      diversity: 90,
      duplicationPenalty: 0,
      governanceCompliance: 100,
      freshness: 100,
      overallScore: 98,
      explanation: ['seed'],
    },
    validationStatus: 'approved',
  });
  // Add a blocked record to prove governance filtering skips it
  await datasetStore.saveRecord({
    datasetId: ds.datasetId,
    versionId: ver.versionId,
    tenantId,
    externalId: 'src_blocked',
    prompt: 'Secret question?',
    completion: 'Do not distill.',
    context: 'TRAINING_BLOCKED confidential text.',
    sourceMetadata: {
      artifactId: 'art_blocked',
      artifactVersionId: 'artv_blocked',
      spaceId: 'spc_1',
      blockIds: [],
      chunkIds: [],
      governanceState: 'EXCLUDED',
      isRedacted: false,
      isTrainingBlocked: true,
      sourceFilename: 'secret.md',
    },
    qualityScores: {
      completeness: 100,
      accuracy: 100,
      evidenceCoverage: 100,
      diversity: 80,
      duplicationPenalty: 0,
      governanceCompliance: 0,
      freshness: 100,
      overallScore: 50,
      explanation: ['blocked'],
    },
    validationStatus: 'approved',
  });
  return {dataset: ds, version: ver, record: rec1};
}

test('Distillation Bridge: lifecycle, validation, dedup, pending governance, cancel, concurrency, cost, lineage & flag-off', async (t) => {
  await t.test('1. Flag OFF: service throws and router returns 404', async () => {
    const db = createTestDb();
    const datasetStore = new DatasetStore({sqliteDb: db});
    const datasetService = new DatasetService({
      store: datasetStore,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const service = new DistillationService({
      store: new DistillationStore({sqliteDb: db}),
      datasetService,
      modelsService: createFakeModelsService([]),
      env: {ORIGINZERO_DISTILLATION_ENABLED: 'false'},
    });

    await assert.rejects(
      () => service.listJobs('tenant_a'),
      (err: unknown) => err instanceof DistillationError && err.statusCode === 404 && err.code === 'DISTILLATION_DISABLED'
    );

    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      req.tenant = {tenantId: 'tenant_a'};
      next();
    });
    app.use('/api/model-intelligence/distillation', createDistillationRouter(service));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as {port: number}).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/model-intelligence/distillation/jobs`);
      assert.equal(res.status, 404);
      const body = await res.json();
      assert.equal(body.code, 'DISTILLATION_DISABLED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  await t.test('2. Generate -> Validate -> Dataset: quality rejection, dedup, pending_review, provenance, cost & lineage staleness', async () => {
    const db = createTestDb();
    const datasetStore = new DatasetStore({sqliteDb: db});
    const datasetService = new DatasetService({
      store: datasetStore,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const {dataset: sourceDs, record: sourceRec} = await seedSourceDataset(datasetStore, 'tenant_a');

    // Sequence of 4 mock teacher outputs:
    //  0: valid unique ($0.02 via LiteLLM actualCostUsd)
    //  1: exact duplicate of #0 (token-count fallback: 1000 tokens => 0.2 cents)
    //  2: low quality (empty prompt -> fails quality threshold 65)
    //  3: valid unique ($0.01 via LiteLLM actualCostUsd)
    const scripted: TeacherInvokeResult[] = [
      {
        content: JSON.stringify({
          prompt: 'Which four routing tiers does OriginZero use?',
          completion: 'OriginZero uses GHOST, LITE, EDGE, and LIVE tiers.',
        }),
        actualCostUsd: 0.02,
      },
      {
        content: JSON.stringify({
          prompt: 'Which four routing tiers does OriginZero use?',
          completion: 'OriginZero uses GHOST, LITE, EDGE, and LIVE tiers.',
        }),
        inputTokens: 600,
        outputTokens: 400,
      },
      {
        content: '',
        inputTokens: 100,
        outputTokens: 0,
      },
      {
        content: JSON.stringify({
          prompt: 'Explain the purpose of the routing architecture.',
          completion: 'It routes web requests through GHOST, LITE, EDGE, and LIVE tiers.',
        }),
        actualCostUsd: 0.01,
      },
    ];

    const service = new DistillationService({
      store: new DistillationStore({sqliteDb: db}),
      datasetService,
      modelsService: createFakeModelsService([
        {modelId: 'mdl_teacher', tenantId: 'tenant_a', provider: 'ollama', modelName: 'llama3.2'},
      ]),
      env: {
        ORIGINZERO_DISTILLATION_ENABLED: 'true',
        ORIGINZERO_DISTILLATION_BATCH_CONCURRENCY: '2',
      },
      invokeTeacher: async ({index, source}) => {
        // Blocked record must never reach teacher
        assert.notEqual(source.isTrainingBlocked, true);
        assert.equal(source.sourceRecordId, sourceRec.recordId);
        return scripted[index] ?? scripted[0];
      },
    });

    const created = await service.createJob({
      tenantId: 'tenant_a',
      teacherModelId: 'mdl_teacher',
      sourceDatasetId: sourceDs.datasetId,
      taskType: 'instruction',
      targetRecordCount: 4,
      qualityThreshold: 75,
      studentName: 'acme-student',
      autoTrain: false,
      autoEval: false,
    });
    assert.equal(created.teacherType, 'local');
    assert.equal(created.templateVersion, TEMPLATE_VERSION);

    await service.waitForJob(created.jobId);
    const done = await service.getJob('tenant_a', created.jobId);
    assert.ok(done);
    assert.equal(done.status, 'dataset_ready');
    assert.equal(done.generatedCount, 4);
    assert.equal(done.acceptedCount, 2);
    assert.equal(done.duplicateCount, 1);
    assert.equal(done.rejectedCount, 1);
    assert.ok(done.datasetId);
    // 2.0 + 0.2 + 0.02 + 1.0 = 3.22 cents
    assert.equal(done.teacherCostCents, 3.22);

    // Every generated record MUST be pending_review with provenance fields
    const records = await datasetStore.listRecords('tenant_a', done.datasetId!, done.datasetVersionId!);
    assert.equal(records.length, 2);
    for (const r of records) {
      assert.equal(r.validationStatus, 'pending_review');
      const meta = r.sourceMetadata as unknown as Record<string, unknown>;
      assert.equal(meta.teacherModelId, 'mdl_teacher');
      assert.equal(meta.distillationJobId, done.jobId);
      assert.equal(meta.templateVersion, TEMPLATE_VERSION);
      assert.ok(Array.isArray(meta.sourceRecordIds));
    }

    // Honest empty comparison when evals have not run
    const emptyCmp = await service.getComparison('tenant_a', created.jobId);
    assert.equal(emptyCmp.available, false);

    // Phase 5 lineage hook: mark source URL stale -> informational message appears
    await datasetStore.markRecordsStaleBySourceUrl({
      tenantId: 'tenant_a',
      sourceUrl: 'https://docs.example.com/tiers',
      staleDeltaId: 'delta_99',
    });
    const staleJob = await service.getJob('tenant_a', created.jobId);
    assert.equal(staleJob?.staleSourceCount, 2);
    assert.equal(staleJob?.staleMessage, '2 source records changed since this dataset was generated');
  });

  await t.test('3. Concurrency cap queues 3rd job and cancel flow marks job cancelled', async () => {
    const db = createTestDb();
    const datasetStore = new DatasetStore({sqliteDb: db});
    const datasetService = new DatasetService({
      store: datasetStore,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const {dataset: sourceDs} = await seedSourceDataset(datasetStore, 'tenant_c');

    let inFlight = 0;
    let peakInFlight = 0;
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const service = new DistillationService({
      store: new DistillationStore({sqliteDb: db}),
      datasetService,
      modelsService: createFakeModelsService([
        {modelId: 'mdl_t', tenantId: 'tenant_c', provider: 'openai_compatible', modelName: 'vllm-7b'},
      ]),
      env: {
        ORIGINZERO_DISTILLATION_ENABLED: 'true',
        ORIGINZERO_DISTILLATION_MAX_CONCURRENT: '2',
        ORIGINZERO_DISTILLATION_BATCH_CONCURRENCY: '1',
      },
      invokeTeacher: async ({signal, index}) => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        try {
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => reject(new Error('Aborted'));
            if (signal.aborted) return reject(new Error('Aborted'));
            signal.addEventListener('abort', onAbort, {once: true});
            gate.then(() => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            });
          });
          return {
            content: JSON.stringify({
              prompt: `Question ${index} about routing tiers?`,
              completion: `Answer ${index}: GHOST, LITE, EDGE, LIVE.`,
            }),
            estimatedCostUsd: 0.001,
          };
        } finally {
          inFlight -= 1;
        }
      },
    });

    const j1 = await service.createJob({
      tenantId: 'tenant_c',
      teacherModelId: 'mdl_t',
      sourceDatasetId: sourceDs.datasetId,
      taskType: 'qa',
      targetRecordCount: 1,
    });
    const j2 = await service.createJob({
      tenantId: 'tenant_c',
      teacherModelId: 'mdl_t',
      sourceDatasetId: sourceDs.datasetId,
      taskType: 'qa',
      targetRecordCount: 1,
    });
    const j3 = await service.createJob({
      tenantId: 'tenant_c',
      teacherModelId: 'mdl_t',
      sourceDatasetId: sourceDs.datasetId,
      taskType: 'qa',
      targetRecordCount: 1,
    });

    assert.equal(j1.teacherType, 'open_weight');
    // Allow microtasks to start j1 and j2
    await new Promise((r) => setTimeout(r, 30));
    const midJ3 = await service.getJob('tenant_c', j3.jobId);
    assert.equal(midJ3?.status, 'queued');
    assert.ok(peakInFlight <= 2);

    // Cancel j2 while running
    const cancelled = await service.cancelJob('tenant_c', j2.jobId);
    assert.equal(cancelled.status, 'cancelled');

    releaseFirst();
    await Promise.all([service.waitForJob(j1.jobId), service.waitForJob(j2.jobId), service.waitForJob(j3.jobId)]);

    const finalJ1 = await service.getJob('tenant_c', j1.jobId);
    const finalJ2 = await service.getJob('tenant_c', j2.jobId);
    const finalJ3 = await service.getJob('tenant_c', j3.jobId);
    assert.equal(finalJ1?.status, 'dataset_ready');
    assert.equal(finalJ2?.status, 'cancelled');
    assert.equal(finalJ3?.status, 'dataset_ready');
    assert.ok(peakInFlight <= 2);
  });

  await t.test('4. Comparison report computes retention % from real eval runs', async () => {
    const db = createTestDb();
    const datasetStore = new DatasetStore({sqliteDb: db});
    const evalStore = new EvaluationStore({sqliteDb: db});
    const datasetService = new DatasetService({
      store: datasetStore,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const evaluationService = new EvaluationService({
      store: evalStore,
      datasetStore,
      modelsService: createFakeModelsService([]),
    });
    const {dataset, version} = await seedSourceDataset(datasetStore, 'tenant_e');

    const teacherRun = await evalStore.createRun({
      tenantId: 'tenant_e',
      name: 'Teacher eval',
      datasetId: dataset.datasetId,
      datasetVersionId: version.versionId,
      modelId: 'mdl_teacher',
      provider: 'openai',
      modelName: 'gpt-4o',
    });
    await evalStore.updateRunCompleted(
      'tenant_e',
      teacherRun.runId,
      {
        totalEvaluated: 10,
        passedCount: 9,
        failedCount: 1,
        passRatePct: 90,
        avgAnswerCorrectness: 88,
        avgFaithfulness: 92,
        avgContextRelevance: 90,
        avgCitationAccuracy: 85,
      },
      0.08,
      2000,
      450
    );

    const studentRun = await evalStore.createRun({
      tenantId: 'tenant_e',
      name: 'Student eval',
      datasetId: dataset.datasetId,
      datasetVersionId: version.versionId,
      modelId: 'mdl_student',
      provider: 'llamafactory',
      modelName: 'llama-3.1-8b-lora',
    });
    await evalStore.updateRunCompleted(
      'tenant_e',
      studentRun.runId,
      {
        totalEvaluated: 10,
        passedCount: 8,
        failedCount: 2,
        passRatePct: 80,
        avgAnswerCorrectness: 80,
        avgFaithfulness: 84,
        avgContextRelevance: 86,
        avgCitationAccuracy: 80,
      },
      0.002,
      1900,
      110
    );

    const store = new DistillationStore({sqliteDb: db});
    const service = new DistillationService({
      store,
      datasetService,
      evaluationService,
      modelsService: createFakeModelsService([]),
      env: {ORIGINZERO_DISTILLATION_ENABLED: 'true'},
    });
    await store.createJob({
      jobId: 'dst_cmp_1',
      tenantId: 'tenant_e',
      teacherModelId: 'mdl_teacher',
      teacherType: 'provider_api',
      studentName: 'student-1',
      sourceDatasetId: dataset.datasetId,
      taskType: 'instruction',
      targetRecordCount: 10,
      qualityThreshold: 60,
      templateVersion: TEMPLATE_VERSION,
      autoTrain: true,
      autoEval: true,
      status: 'completed',
    });
    await store.updateJob('tenant_e', 'dst_cmp_1', {
      studentModelId: 'mdl_student',
      evalRunId: studentRun.runId,
      teacherEvalRunId: teacherRun.runId,
    });

    const cmp = await service.getComparison('tenant_e', 'dst_cmp_1');
    assert.equal(cmp.available, true);
    assert.equal(cmp.metrics.length, 5);
    assert.ok(cmp.overallRetentionPct && cmp.overallRetentionPct > 85 && cmp.overallRetentionPct < 100);
    assert.match(cmp.summaryLine ?? '', /Student retains \d+\.\d+% of teacher quality/);
  });
});
