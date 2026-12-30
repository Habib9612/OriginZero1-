import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {discoverLocalModelServers} from '../server/model-intelligence/models/discovery.ts';
import {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import {
  CustomHttpProvider,
  validateCustomHttpConfig,
} from '../server/model-intelligence/models/providers.ts';
import {createModelsRouter} from '../server/model-intelligence/models/routes.ts';
import {createOriginZeroApp} from '../server.ts';

test('Phase 9 Plug-and-Play: discovery flag/cache, custom_http auth modes, and invoke_model MCP contracts', async (t) => {
  await t.test('1. /discover requires ORIGINZERO_MODEL_DISCOVERY=true & loopback opt-in and caches 30s per tenant', async () => {
    const prevDisc = process.env.ORIGINZERO_MODEL_DISCOVERY;
    const prevLocal = process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS;

    let probeCalls = 0;
    const fakeService = new ModelsService();
    const router = createModelsRouter(fakeService, {
      discoveryCacheTtlMs: 30_000,
      discoverFn: async (opts) => {
        // Defer to real flag gating check
        if (
          process.env.ORIGINZERO_MODEL_DISCOVERY !== 'true' ||
          process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS !== 'true'
        ) {
          return discoverLocalModelServers(opts);
        }
        probeCalls += 1;
        return {
          discoveryEnabled: true,
          servers: [
            {
              slug: 'ollama',
              providerId: 'ollama',
              displayName: 'Ollama',
              endpointUrl: 'http://127.0.0.1:11434',
              reachable: true,
              models: [{id: 'llama3.1'}],
              suggestedAuth: 'none',
            },
          ],
          found: [
            {
              provider: 'ollama',
              displayName: 'Ollama',
              endpoint: 'http://127.0.0.1:11434',
              models: ['llama3.1'],
            },
          ],
          notFound: ['lmstudio', 'vllm', 'llamacpp', 'llamafactory'],
        };
      },
    });

    const app = express();
    app.use((req, _res, next) => {
      const tenantHeader = String(req.headers['x-test-tenant'] || 'tenant_a');
      (req as any).tenant = {tenantId: tenantHeader, orgId: tenantHeader, userId: 'u1'};
      next();
    });
    app.use('/api/model-intelligence/models', router);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as {port: number}).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Flag off by default -> local_discovery_disabled
      delete process.env.ORIGINZERO_MODEL_DISCOVERY;
      process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = 'true';
      const offRes = await fetch(`${baseUrl}/api/model-intelligence/models/discover`, {
        headers: {'x-test-tenant': 'tenant_a'},
      });
      assert.equal(offRes.status, 200);
      const offBody = (await offRes.json()) as any;
      assert.equal(offBody.discoveryEnabled, false);
      assert.equal(offBody.reason, 'local_discovery_disabled');
      assert.ok(typeof offBody.hint === 'string' && offBody.hint.length > 10);
      assert.equal(probeCalls, 0);

      // Hosted mode (ORIGINZERO_MODEL_DISCOVERY=true, loopback=false) -> still disabled
      process.env.ORIGINZERO_MODEL_DISCOVERY = 'true';
      process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = 'false';
      const hostedRes = await fetch(`${baseUrl}/api/model-intelligence/models/discover`, {
        headers: {'x-test-tenant': 'tenant_a'},
      });
      const hostedBody = (await hostedRes.json()) as any;
      assert.equal(hostedBody.discoveryEnabled, false);
      assert.equal(hostedBody.reason, 'local_discovery_disabled');
      assert.equal(probeCalls, 0);

      // Both enabled -> probes once and caches 30s per tenant
      process.env.ORIGINZERO_MODEL_DISCOVERY = 'true';
      process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = 'true';
      const r1 = await fetch(`${baseUrl}/api/model-intelligence/models/discover`, {
        headers: {'x-test-tenant': 'tenant_a'},
      });
      const b1 = (await r1.json()) as any;
      assert.equal(b1.discoveryEnabled, true);
      assert.equal(b1.found.length, 1);
      assert.equal(b1.found[0].provider, 'ollama');
      assert.deepEqual(b1.found[0].models, ['llama3.1']);
      assert.ok(b1.notFound.includes('lmstudio'));
      assert.equal(probeCalls, 1);

      // Second request from tenant_a hits 30s cache (no extra probe)
      const r2 = await fetch(`${baseUrl}/api/model-intelligence/models/discover`, {
        headers: {'x-test-tenant': 'tenant_a'},
      });
      assert.equal(r2.status, 200);
      assert.equal(probeCalls, 1);

      // Request from tenant_b probes independently
      const r3 = await fetch(`${baseUrl}/api/model-intelligence/models/discover`, {
        headers: {'x-test-tenant': 'tenant_b'},
      });
      assert.equal(r3.status, 200);
      assert.equal(probeCalls, 2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevDisc === undefined) delete process.env.ORIGINZERO_MODEL_DISCOVERY;
      else process.env.ORIGINZERO_MODEL_DISCOVERY = prevDisc;
      if (prevLocal === undefined) delete process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS;
      else process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = prevLocal;
    }
  });

  await t.test('2. custom_http supports authType none | bearer | custom_header and extracts reported usage', async () => {
    assert.equal(
      validateCustomHttpConfig({
        requestTemplate: '{"prompt": "{{prompt}}"}',
        responsePath: 'text',
        authType: 'custom_header',
        authHeaderName: '',
      }).valid,
      false
    );
    assert.equal(
      validateCustomHttpConfig({
        requestTemplate: '{"prompt": "{{prompt}}"}',
        responsePath: 'text',
        authType: 'custom_header',
        authHeaderName: 'Host',
      }).valid,
      false
    );
    assert.equal(
      validateCustomHttpConfig({
        requestTemplate: '{"prompt": "{{prompt}}"}',
        responsePath: 'text',
        authType: 'custom_header',
        authHeaderName: 'X-Model-Token',
      }).valid,
      true
    );

    const seenHeaders: Array<{authorization?: string; customToken?: string}> = [];
    const srv = http.createServer((req, res) => {
      seenHeaders.push({
        authorization: req.headers.authorization,
        customToken: req.headers['x-model-token'] as string | undefined,
      });
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(
        JSON.stringify({
          choices: [{message: {content: 'custom-ok'}}],
          usage: {prompt_tokens: 11, completion_tokens: 7},
        })
      );
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as {port: number}).port;
    const url = `http://127.0.0.1:${port}/infer`;

    try {
      const provider = new CustomHttpProvider({allowLocalEndpoints: true});
      const resCustomHeader = await provider.complete({
        modelName: 'shim-1',
        endpointUrl: url,
        apiKey: 'tok_custom_999',
        messages: [{role: 'user', content: 'hi'}],
        customHttp: {
          requestTemplate: '{"prompt": "{{prompt}}"}',
          responsePath: 'choices.0.message.content',
          authType: 'custom_header',
          authHeaderName: 'X-Model-Token',
        },
      });
      assert.equal(resCustomHeader.content, 'custom-ok');
      assert.deepEqual(resCustomHeader.usage, {inputTokens: 11, outputTokens: 7});
      assert.equal(seenHeaders[0]?.customToken, 'tok_custom_999');
      assert.equal(seenHeaders[0]?.authorization, undefined);

      await provider.complete({
        modelName: 'shim-1',
        endpointUrl: url,
        apiKey: 'ignored_secret',
        messages: [{role: 'user', content: 'hi'}],
        customHttp: {
          requestTemplate: '{"prompt": "{{prompt}}"}',
          responsePath: 'choices.0.message.content',
          authType: 'none',
        },
      });
      assert.equal(seenHeaders[1]?.authorization, undefined);
      assert.equal(seenHeaders[1]?.customToken, undefined);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  await t.test('3. MCP invoke_model returns model/usage, writes audit log, and maps error codes', async (t) => {
    const mockSrv = http.createServer((_req, res) => {
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(
        JSON.stringify({
          output: {text: 'shim-answer'},
          usage: {input_tokens: 4, output_tokens: 9},
        })
      );
    });
    await new Promise<void>((resolve) => mockSrv.listen(0, '127.0.0.1', resolve));
    const port = (mockSrv.address() as {port: number}).port;

    const {app, authRegistry} = await createOriginZeroApp({
      allowLoopbackForTests: true,
      skipVite: true,
    });
    const appServer = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => appServer.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${(appServer.address() as {port: number}).port}`;

    t.after(async () => {
      await new Promise<void>((resolve) => appServer.close(() => resolve()));
      await new Promise<void>((resolve) => mockSrv.close(() => resolve()));
    });

    const key = authRegistry.issueTenantApiKey('Phase9 MCP Key');
    const callInvoke = async (args: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'p9-inv',
          method: 'tools/call',
          params: {name: 'invoke_model', arguments: args},
        }),
      });
      const json = (await res.json()) as {result: {isError?: boolean; content: Array<{text: string}>}};
      return {isError: Boolean(json.result?.isError), payload: JSON.parse(json.result.content[0].text)};
    };

    // Missing model -> MODEL_NOT_FOUND
    const notFound = await callInvoke({modelId: 'mdl_missing_99', prompt: 'hi'});
    assert.equal(notFound.isError, true);
    assert.equal(notFound.payload.code, 'MODEL_NOT_FOUND');

    // Create + test model
    const createRes = await fetch(`${baseUrl}/api/model-intelligence/models`, {
      method: 'POST',
      headers: {authorization: `Bearer ${key.apiKey}`, 'content-type': 'application/json'},
      body: JSON.stringify({
        provider: 'custom_http',
        modelName: 'my-shim-v1',
        displayName: 'My Shim',
        endpointUrl: `http://127.0.0.1:${port}/predict`,
        customHttp: {
          requestTemplate: '{"prompt": "{{prompt}}"}',
          responsePath: 'output.text',
          authType: 'none',
          method: 'POST',
        },
      }),
    });
    const created = (await createRes.json()) as {model: {modelId: string}};
    const modelId = created.model.modelId;

    await fetch(`${baseUrl}/api/model-intelligence/models/${modelId}/test`, {
      method: 'POST',
      headers: {authorization: `Bearer ${key.apiKey}`},
    });

    // Happy path includes model + usage + audit log
    const okInvoke = await callInvoke({modelId, prompt: 'test prompt'});
    assert.equal(okInvoke.isError, false);
    assert.equal(okInvoke.payload.text, 'shim-answer');
    assert.equal(okInvoke.payload.model, 'my-shim-v1');
    assert.equal(okInvoke.payload.provider, 'custom_http');
    assert.deepEqual(okInvoke.payload.usage, {inputTokens: 4, outputTokens: 9});

    // Audit trail recorded without prompt text
    const {getDatabase} = await import('../server/db/index.ts');
    const sqlite = (getDatabase() as unknown as {db: {prepare: (sql: string) => {all: (...args: unknown[]) => unknown[]}}}).db;
    const auditRows = sqlite
      .prepare(`SELECT action, outcome, metadata_json FROM mi_model_audit WHERE tenant_id = ? AND resource_id = ? AND action = 'mcp_invoke_model'`)
      .all(key.tenantId, modelId) as Array<{action: string; outcome: string; metadata_json: string}>;
    assert.ok(auditRows.length >= 1);
    assert.equal(auditRows[0]?.outcome, 'ALLOWED');
    assert.equal(auditRows[0]?.metadata_json.includes('test prompt'), false);

    // Disabled model -> PROVIDER_DISABLED
    await fetch(`${baseUrl}/api/model-intelligence/models/${modelId}`, {
      method: 'PATCH',
      headers: {authorization: `Bearer ${key.apiKey}`, 'content-type': 'application/json'},
      body: JSON.stringify({isEnabled: false}),
    });
    const disabledInvoke = await callInvoke({modelId, prompt: 'after disable'});
    assert.equal(disabledInvoke.isError, true);
    assert.equal(disabledInvoke.payload.code, 'PROVIDER_DISABLED');

    // Re-enable and close upstream server -> ENDPOINT_UNREACHABLE
    await fetch(`${baseUrl}/api/model-intelligence/models/${modelId}`, {
      method: 'PATCH',
      headers: {authorization: `Bearer ${key.apiKey}`, 'content-type': 'application/json'},
      body: JSON.stringify({isEnabled: true}),
    });
    await new Promise<void>((resolve) => mockSrv.close(() => resolve()));
    const unreachableInvoke = await callInvoke({modelId, prompt: 'after close'});
    assert.equal(unreachableInvoke.isError, true);
    assert.equal(unreachableInvoke.payload.code, 'ENDPOINT_UNREACHABLE');
  });
});
