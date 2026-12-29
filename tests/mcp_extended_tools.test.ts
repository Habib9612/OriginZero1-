import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {createOriginZeroMcpServer} from '../server/mcp/mcpServer.ts';
import {AuthRegistry} from '../server/security/auth.ts';
import type {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import type {WatchService} from '../server/fact-stream/watchService.ts';
import type {RetrievalService} from '../server/model-intelligence/retrieval/retrievalService.ts';
import type {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import type {EvaluationService} from '../server/model-intelligence/evaluation/evaluationService.ts';
import type {FinetuningService} from '../server/model-intelligence/finetuning/finetuningService.ts';
import type {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import type {CommercialStore} from '../server/model-intelligence/commercial/commercialStore.ts';

function createMockEngine(): IntelligenceEngine {
  return {
    browserRenderer: {mode: 'disabled'},
    fetchWithPolicy: async () => {
      throw new Error('Not used');
    },
  } as unknown as IntelligenceEngine;
}

async function callTool(baseUrl: string, apiKey: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: `call-${name}`,
      method: 'tools/call',
      params: {name, arguments: args},
    }),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as {
    result?: {isError?: boolean; content?: Array<{text?: string}>};
    error?: {code: number; message: string};
  };
}

test('MCP extended tools: flag OFF hides tools; flag ON reuses existing services, enforces pending_review & error shapes', async (t) => {
  const prevFlag = process.env.ORIGINZERO_MCP_EXTENDED_TOOLS;
  const authRegistry = new AuthRegistry();
  const key = authRegistry.issueTenantApiKey('Extended Tools Test Key');

  const calls: Record<string, unknown[]> = {
    createWatch: [],
    listDeltasForWatch: [],
    listDeltasForTenant: [],
    verifyDelta: [],
    search: [],
    createDataset: [],
    generateFromSpace: [],
    saveRecord: [],
    runEvaluation: [],
    createJob: [],
  };

  const mockWatchService = {
    createWatch: async (input: unknown) => {
      calls.createWatch.push(input);
      return {
        watch: {watchId: 'wtc_mock_1', status: 'active', target: {nextCheckAt: '2026-12-30T00:00:00Z'}},
      };
    },
    listDeltasForWatch: async (tenantId: string, watchId: string, opts: unknown) => {
      calls.listDeltasForWatch.push({tenantId, watchId, opts});
      return [{deltaId: 'dlt_1', certificateHmac: 'hmac_abc', factText: 'Price changed'}];
    },
    listWatches: async () => [{watchId: 'wtc_mock_1', status: 'active'}],
    verifyDelta: (d: unknown) => {
      calls.verifyDelta.push(d);
      return true;
    },
    store: {
      listDeltasForTenant: async (tenantId: string, opts: unknown) => {
        calls.listDeltasForTenant.push({tenantId, opts});
        return [];
      },
    },
  } as unknown as WatchService;

  const mockRetrievalService = {
    search: async (input: unknown) => {
      calls.search.push(input);
      return {
        retrievalId: 'ret_mock_1',
        total: 1,
        results: [
          {
            chunkId: 'chk_1',
            document: {title: 'Architecture'},
            retrieval: {score: 0.92},
            text: 'GHOST -> LITE -> EDGE -> LIVE',
            evidence: {url: 'https://example.com'},
            isTrainingBlocked: false,
          },
        ],
      };
    },
  } as unknown as RetrievalService;

  const mockDatasetService = {
    createDataset: async (input: unknown) => {
      calls.createDataset.push(input);
      return {datasetId: 'ds_mock_1'};
    },
    listDatasets: async () => [{datasetId: 'ds_mock_1'}],
    getStalenessSummary: async () => ({staleRecords: 1}),
    generator: {
      generateFromSpace: async (input: unknown) => {
        calls.generateFromSpace.push(input);
        return [
          {
            externalId: 'ext_1',
            prompt: 'Q1',
            completion: 'A1',
            context: 'ctx1',
            sourceMetadata: {governanceState: 'INCLUDED', isTrainingBlocked: false},
            qualityScores: {overallScore: 90},
          },
          {
            externalId: 'ext_blocked',
            prompt: 'Q2',
            completion: 'A2',
            context: 'ctx2',
            sourceMetadata: {governanceState: 'INCLUDED', isTrainingBlocked: true},
            qualityScores: {overallScore: 90},
          },
        ];
      },
    },
    store: {
      createVersion: async () => ({versionId: 'ver_mock_1'}),
      saveRecord: async (rec: unknown) => {
        calls.saveRecord.push(rec);
      },
      updateDatasetStatus: async () => {},
      listVersions: async () => [{versionId: 'ver_mock_1'}],
    },
  } as unknown as DatasetService;

  const mockEvalService = {
    runEvaluation: async (input: unknown) => {
      calls.runEvaluation.push(input);
      return {runId: 'evl_mock_1', status: 'completed'};
    },
  } as unknown as EvaluationService;

  const mockFinetuneService = {
    createJob: async (input: unknown) => {
      calls.createJob.push(input);
      return {jobId: 'ft_mock_1', status: 'queued'};
    },
  } as unknown as FinetuningService;

  const mockModelsService = {
    listModels: async () => [
      {modelId: 'mdl_local_1', provider: 'ollama'},
      {modelId: 'mdl_cloud_1', provider: 'openai'},
    ],
    getModel: async (_tenantId: string, modelId: string) =>
      modelId === 'mdl_local_1' ? {modelId, provider: 'ollama'} : {modelId, provider: 'openai'},
  } as unknown as ModelsService;

  const mockCommercialStore = {
    getOrCreateSubscription: async () => ({planCode: 'FREE'}),
    getPlan: async () => ({planCode: 'FREE', maxWatches: 5, includedRequests: 10000}),
  } as unknown as CommercialStore;

  const startServer = async (extendedFlag: string) => {
    process.env.ORIGINZERO_MCP_EXTENDED_TOOLS = extendedFlag;
    const mcp = createOriginZeroMcpServer({
      engine: createMockEngine(),
      authRegistry,
      watchService: mockWatchService,
      retrievalService: mockRetrievalService,
      datasetService: mockDatasetService,
      evaluationService: mockEvalService,
      finetuningService: mockFinetuneService,
      modelsService: mockModelsService,
      commercialStore: mockCommercialStore,
    });
    const app = express();
    app.use('/mcp', express.json(), mcp.router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as {port: number}).port;
    return {server, baseUrl: `http://127.0.0.1:${port}`};
  };

  t.after(() => {
    if (prevFlag === undefined) delete process.env.ORIGINZERO_MCP_EXTENDED_TOOLS;
    else process.env.ORIGINZERO_MCP_EXTENDED_TOOLS = prevFlag;
  });

  // 1. Flag OFF: none of the 7 extended tools are registered
  const off = await startServer('false');
  try {
    const resList = await fetch(`${off.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 'list-off', method: 'tools/list'}),
    });
    const listOff = (await resList.json()) as {result: {tools: Array<{name: string}>}};
    const offNames = new Set(listOff.result.tools.map((tool) => tool.name));
    assert.equal(offNames.has('watch_topic'), false);
    assert.equal(offNames.has('get_platform_status'), false);
    assert.equal(offNames.has('generate_dataset'), false);
  } finally {
    await new Promise<void>((resolve) => off.server.close(() => resolve()));
  }

  // 2. Flag ON: all 7 tools reuse services and obey governance & error format
  const on = await startServer('true');
  try {
    // watch_topic validation error returns { error, code }
    const badWatch = await callTool(on.baseUrl, key.apiKey, 'watch_topic', {topic: 'AI news'});
    assert.equal(badWatch.result?.isError, true);
    const badWatchErr = JSON.parse(badWatch.result?.content?.[0]?.text ?? '{}') as {error?: string; code?: string};
    assert.ok(badWatchErr.error);
    assert.equal(badWatchErr.code, 'VALIDATION_ERROR');

    // watch_topic happy path
    const watchRes = await callTool(on.baseUrl, key.apiKey, 'watch_topic', {
      topic: 'AI news',
      sources: ['https://example.com/news'],
      cadence: 'hourly',
    });
    assert.notEqual(watchRes.result?.isError, true);
    assert.equal(calls.createWatch.length, 1);
    assert.equal(JSON.parse(watchRes.result?.content?.[0]?.text ?? '{}').watchId, 'wtc_mock_1');

    // get_fact_deltas verifies HMAC certificate via watchService.verifyDelta
    const deltasRes = await callTool(on.baseUrl, key.apiKey, 'get_fact_deltas', {watchId: 'wtc_mock_1'});
    assert.notEqual(deltasRes.result?.isError, true);
    assert.equal(calls.listDeltasForWatch.length, 1);
    assert.equal(calls.verifyDelta.length, 1);
    const deltasPayload = JSON.parse(deltasRes.result?.content?.[0]?.text ?? '{}') as {
      deltas: Array<{provenanceCertificate: {verified: boolean}}>;
    };
    assert.equal(deltasPayload.deltas[0].provenanceCertificate.verified, true);

    // query_knowledge_space reuses RetrievalService
    const queryRes = await callTool(on.baseUrl, key.apiKey, 'query_knowledge_space', {
      spaceId: 'spc_1',
      query: 'routing tiers',
      topK: 5,
    });
    assert.notEqual(queryRes.result?.isError, true);
    assert.equal(calls.search.length, 1);
    assert.equal(JSON.parse(queryRes.result?.content?.[0]?.text ?? '{}').results.length, 1);

    // generate_dataset strictly saves pending_review and filters out training-blocked chunks
    const dsRes = await callTool(on.baseUrl, key.apiKey, 'generate_dataset', {
      spaceId: 'spc_1',
      format: 'instruction',
      maxRecords: 10,
    });
    assert.notEqual(dsRes.result?.isError, true);
    const dsPayload = JSON.parse(dsRes.result?.content?.[0]?.text ?? '{}') as {
      datasetId: string;
      recordCount: number;
      validationStatus: string;
    };
    assert.equal(dsPayload.validationStatus, 'pending_review');
    assert.equal(dsPayload.recordCount, 1);
    assert.equal(calls.saveRecord.length, 1);
    assert.equal((calls.saveRecord[0] as {validationStatus: string}).validationStatus, 'pending_review');

    // run_evaluation reuses EvaluationService
    const evalRes = await callTool(on.baseUrl, key.apiKey, 'run_evaluation', {
      modelId: 'mdl_local_1',
    });
    assert.notEqual(evalRes.result?.isError, true);
    assert.equal(calls.runEvaluation.length, 1);
    assert.equal(JSON.parse(evalRes.result?.content?.[0]?.text ?? '{}').evalRunId, 'evl_mock_1');

    // submit_finetune reuses FinetuningService
    const ftRes = await callTool(on.baseUrl, key.apiKey, 'submit_finetune', {
      modelId: 'mdl_local_1',
      datasetId: 'ds_mock_1',
      method: 'lora',
    });
    assert.notEqual(ftRes.result?.isError, true);
    assert.equal(calls.createJob.length, 1);
    assert.equal(JSON.parse(ftRes.result?.content?.[0]?.text ?? '{}').jobId, 'ft_mock_1');

    // get_platform_status reports quotas, watches, datasets, models & flags using includedRequests
    const statusRes = await callTool(on.baseUrl, key.apiKey, 'get_platform_status', {});
    assert.notEqual(statusRes.result?.isError, true);
    const statusPayload = JSON.parse(statusRes.result?.content?.[0]?.text ?? '{}') as {
      planCode: string;
      quotas: {maxWatches: number; monthlyRequestLimit: number};
      models: {connected: number; local: number};
      datasets: {count: number; staleCount: number};
      features: {mcpExtendedTools: boolean};
    };
    assert.equal(statusPayload.planCode, 'FREE');
    assert.equal(statusPayload.quotas.maxWatches, 5);
    assert.equal(statusPayload.quotas.monthlyRequestLimit, 10000);
    assert.equal(statusPayload.models.connected, 2);
    assert.equal(statusPayload.models.local, 1);
    assert.equal(statusPayload.datasets.staleCount, 1);
    assert.equal(statusPayload.features.mcpExtendedTools, true);
  } finally {
    await new Promise<void>((resolve) => on.server.close(() => resolve()));
  }
});
