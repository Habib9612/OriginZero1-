import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {
  formatNoProviderModeError,
  getNoProviderModeDegradedFeatures,
  isFrontierModelProvider,
  isLocalModelProvider,
  isNoProviderMode,
} from '../server/model-intelligence/noProviderMode.ts';
import {createOriginZeroMcpServer} from '../server/mcp/mcpServer.ts';
import {AuthRegistry} from '../server/security/auth.ts';
import type {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import type {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import type {FinetuningService} from '../server/model-intelligence/finetuning/finetuningService.ts';

test('noProviderMode helpers classify providers and degraded features accurately', () => {
  assert.equal(isNoProviderMode({ORIGINZERO_NO_PROVIDER_MODE: 'true'}), true);
  assert.equal(isNoProviderMode({ORIGINZERO_NO_PROVIDER_MODE: 'false'}), false);
  assert.equal(isNoProviderMode({}), false);

  for (const p of ['ollama', 'llamafactory', 'openai_compatible', 'custom_http']) {
    assert.equal(isLocalModelProvider(p), true, `${p} must be classified as local/self-hosted`);
    assert.equal(isFrontierModelProvider(p), false, `${p} must not be classified as frontier`);
  }
  for (const p of ['openai', 'anthropic', 'gemini', 'litellm']) {
    assert.equal(isFrontierModelProvider(p), true, `${p} must be classified as frontier`);
    assert.equal(isLocalModelProvider(p), false, `${p} must not be classified as local`);
  }

  assert.deepEqual(getNoProviderModeDegradedFeatures({}), []);
  const degraded = getNoProviderModeDegradedFeatures({ORIGINZERO_NO_PROVIDER_MODE: 'true'});
  assert.ok(degraded.length >= 3);
  assert.ok(degraded.some((line) => line.includes('frontier_model_invocation')));

  const errObj = formatNoProviderModeError('invoke_model on provider "openai"');
  assert.equal(errObj.error, 'NO_PROVIDER_MODE');
  assert.equal(errObj.code, 'NO_PROVIDER_MODE');
  assert.match(errObj.message, /Sovereign Mode/);
});

test('ORIGINZERO_NO_PROVIDER_MODE=true rejects frontier providers and allows local providers via MCP', async (t) => {
  const prevNoProvider = process.env.ORIGINZERO_NO_PROVIDER_MODE;
  const prevExtended = process.env.ORIGINZERO_MCP_EXTENDED_TOOLS;
  process.env.ORIGINZERO_NO_PROVIDER_MODE = 'true';
  process.env.ORIGINZERO_MCP_EXTENDED_TOOLS = 'true';

  const authRegistry = new AuthRegistry();
  const key = authRegistry.issueTenantApiKey('Sovereign Mode Test Key');

  const models = new Map([
    [
      'mdl_frontier_1',
      {
        modelId: 'mdl_frontier_1',
        provider: 'openai',
        modelName: 'gpt-4o',
        status: 'active',
        lastTestStatus: 'ok',
        endpointUrl: null,
        maxTokens: 2048,
      },
    ],
    [
      'mdl_local_1',
      {
        modelId: 'mdl_local_1',
        displayName: 'Local Qwen',
        provider: 'ollama',
        modelName: 'qwen2.5:7b',
        status: 'active',
        lastTestStatus: 'ok',
        endpointUrl: 'http://127.0.0.1:11434',
        maxTokens: 2048,
      },
    ],
  ]);

  const mockModelsService = {
    listModels: async () => Array.from(models.values()),
    getModel: async (_tenantId: string, modelId: string) => models.get(modelId) ?? null,
    complete: async (input: {modelId: string; messages: Array<{content: string}>}) => ({
      response: {
        content: `local-reply:${input.messages[0]?.content ?? ''}`,
        latencyMs: 12,
        provider: 'ollama',
      },
    }),
    getDecryptedSecret: async () => null,
  } as unknown as ModelsService;

  let finetuneCalls = 0;
  const mockFinetuneService = {
    createJob: async () => {
      finetuneCalls += 1;
      return {jobId: 'ft_local_1', status: 'queued'};
    },
  } as unknown as FinetuningService;

  const mockEngine = {
    browserRenderer: {mode: 'disabled'},
  } as unknown as IntelligenceEngine;

  const mcp = createOriginZeroMcpServer({
    engine: mockEngine,
    authRegistry,
    modelsService: mockModelsService,
    finetuningService: mockFinetuneService,
  });

  const app = express();
  app.use('/mcp', express.json(), mcp.router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as {port: number}).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevNoProvider === undefined) delete process.env.ORIGINZERO_NO_PROVIDER_MODE;
    else process.env.ORIGINZERO_NO_PROVIDER_MODE = prevNoProvider;
    if (prevExtended === undefined) delete process.env.ORIGINZERO_MCP_EXTENDED_TOOLS;
    else process.env.ORIGINZERO_MCP_EXTENDED_TOOLS = prevExtended;
  });

  const rpc = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: name, method: 'tools/call', params: {name, arguments: args}}),
    });
    assert.equal(res.status, 200);
    return (await res.json()) as {result: {isError?: boolean; content: Array<{text: string}>}};
  };

  // 1. invoke_model rejects frontier provider with NO_PROVIDER_MODE
  const frontierRes = await rpc('invoke_model', {modelId: 'mdl_frontier_1', prompt: 'hi'});
  assert.equal(frontierRes.result.isError, true);
  const frontierErr = JSON.parse(frontierRes.result.content[0].text) as {error: string; code: string};
  assert.equal(frontierErr.error, 'NO_PROVIDER_MODE');
  assert.equal(frontierErr.code, 'NO_PROVIDER_MODE');

  // 2. invoke_model allows local provider
  const localRes = await rpc('invoke_model', {modelId: 'mdl_local_1', prompt: 'ping'});
  assert.notEqual(localRes.result.isError, true);
  assert.equal(JSON.parse(localRes.result.content[0].text).text, 'local-reply:ping');

  // 3. submit_finetune rejects frontier provider and allows local provider
  const ftFrontier = await rpc('submit_finetune', {modelId: 'mdl_frontier_1', datasetId: 'ds_1'});
  assert.equal(ftFrontier.result.isError, true);
  assert.equal(JSON.parse(ftFrontier.result.content[0].text).code, 'NO_PROVIDER_MODE');
  assert.equal(finetuneCalls, 0);

  const ftLocal = await rpc('submit_finetune', {modelId: 'mdl_local_1', datasetId: 'ds_1'});
  assert.notEqual(ftLocal.result.isError, true);
  assert.equal(finetuneCalls, 1);

  // 4. get_platform_status exposes noProviderMode: true
  const statusRes = await rpc('get_platform_status', {});
  assert.notEqual(statusRes.result.isError, true);
  const statusPayload = JSON.parse(statusRes.result.content[0].text) as {
    features: {noProviderMode: boolean; mcpExtendedTools: boolean};
    models: {connected: number; local: number};
  };
  assert.equal(statusPayload.features.noProviderMode, true);
  assert.equal(statusPayload.features.mcpExtendedTools, true);
  assert.equal(statusPayload.models.connected, 2);
  assert.equal(statusPayload.models.local, 1);
});
