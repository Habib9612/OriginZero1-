import assert from 'node:assert/strict';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {persistentDb} from '../server/db/persistentDb.ts';

test('MCP Server: Protocol, Authentication, Tools, Tenant Isolation & SSRF Security', async (t) => {
  const {app, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: false,
    skipVite: true,
  });

  const server = app.listen(0);
  const address = server.address() as any;
  const port = address.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
  });

  const keyA = authRegistry.issueTenantApiKey('MCP Tenant A');
  const keyB = authRegistry.issueTenantApiKey('MCP Tenant B');
  const keyRevoked = authRegistry.issueTenantApiKey('MCP Revoked');
  persistentDb.revokeApiKeyById(keyRevoked.keyId);

  await t.test('1. Authentication: Rejects missing, invalid, or revoked API keys', async () => {
    const resNoAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resNoAuth.status, 401);
    const bodyNoAuth = (await resNoAuth.json()) as any;
    assert.equal(bodyNoAuth.code, 'UNAUTHORIZED');

    const resBadKey = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer oz_live_invalidkey1234567890',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resBadKey.status, 401);

    const resRevoked = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyRevoked.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resRevoked.status, 401);
  });

  await t.test('1b. Authentication: Rejects API keys passed via query string', async () => {
    const resQuery = await fetch(`${baseUrl}/mcp?apiKey=${encodeURIComponent(keyA.apiKey)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resQuery.status, 401);
    const body = (await resQuery.json()) as any;
    assert.ok(
      body.code === 'UNAUTHORIZED_QUERY_KEY' || body.code === 'UNAUTHORIZED',
      `unexpected code ${body.code}`
    );
  });

  await t.test('2. Protocol: Streamable HTTP initialization and session management', async () => {
    const resInit = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'init-1',
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: {name: 'claude-desktop', version: '1.0.0'},
        },
      }),
    });

    assert.equal(resInit.status, 200);
    const sessionId = resInit.headers.get('mcp-session-id');
    assert.ok(sessionId, 'Should return Mcp-Session-Id header');

    const initJson = (await resInit.json()) as any;
    assert.equal(initJson.result.serverInfo.name, 'originzero-mcp');
    assert.ok(initJson.result.capabilities.tools);
  });

  await t.test('2b. Session binding: key B cannot continue key A MCP session', async () => {
    const resInit = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'init-bind',
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: {name: 'session-bind-test', version: '1.0.0'},
        },
      }),
    });
    assert.equal(resInit.status, 200);
    const sessionId = resInit.headers.get('mcp-session-id');
    assert.ok(sessionId, 'expected Mcp-Session-Id');
    await resInit.arrayBuffer();

    const resSteal = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyB.apiKey}`,
        'mcp-session-id': sessionId!,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'steal-1',
        method: 'tools/list',
      }),
    });
    assert.ok(
      resSteal.status === 403 || resSteal.status === 404,
      `expected 403/404 got ${resSteal.status}`
    );
  });

  await t.test('3. Tool Discovery: tools/list returns all 6 required tools', async () => {
    const resList = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 'list-1', method: 'tools/list'}),
    });

    assert.equal(resList.status, 200);
    const listJson = (await resList.json()) as any;
    const tools = listJson.result.tools as Array<{name: string}>;
    assert.equal(tools.length, 6);

    const toolNames = new Set(tools.map((t) => t.name));
    assert.ok(toolNames.has('retrieve_url'));
    assert.ok(toolNames.has('extract_content'));
    assert.ok(toolNames.has('extract_structured_data'));
    assert.ok(toolNames.has('check_freshness'));
    assert.ok(toolNames.has('inspect_source'));
    assert.ok(toolNames.has('get_retrieval_trace'));
  });

  await t.test('4. Tools: check_freshness and inspect_source inspect origin without fabricating', async () => {
    const resFresh = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'fresh-1',
        method: 'tools/call',
        params: {name: 'check_freshness', arguments: {url: 'https://example.com/test'}},
      }),
    });

    assert.equal(resFresh.status, 200);
    const freshJson = (await resFresh.json()) as any;
    assert.ok(freshJson.result.content[0].text);
    const parsedData = JSON.parse(freshJson.result.content[0].text);
    assert.equal(parsedData.hostname, 'example.com');

    const resInspect = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'inspect-1',
        method: 'tools/call',
        params: {name: 'inspect_source', arguments: {url: 'https://example.com/test'}},
      }),
    });

    assert.equal(resInspect.status, 200);
    const inspectJson = (await resInspect.json()) as any;
    const inspectData = JSON.parse(inspectJson.result.content[0].text);
    assert.equal(inspectData.mode, 'shadow_recommendation');
    assert.ok(inspectData.note.includes('shadow observation mode'));
  });

  await t.test('5. Tenant Isolation: get_retrieval_trace rejects cross-tenant requests', async () => {
    const reqIdA = `oz_trace_a_${Date.now()}`;
    persistentDb.saveRetrievalHistory({
      requestId: reqIdA,
      traceId: 'trace-tenant-a',
      tenantId: keyA.tenantId,
      projectId: null,
      hostname: 'example.com',
      url: 'https://example.com',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 45,
      qualityScore: 85,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: new Date().toISOString(),
      stepsJson: JSON.stringify([{stage: 'LITE HTTP', outcome: 'hit', durationMs: 45}]),
      decisionJson: JSON.stringify({selectedLayer: 'lite_http', reason: 'Direct HTTP'}),
    });

    const resTraceA = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'trace-a',
        method: 'tools/call',
        params: {name: 'get_retrieval_trace', arguments: {request_id: reqIdA}},
      }),
    });
    assert.equal(resTraceA.status, 200);
    const traceAJson = (await resTraceA.json()) as any;
    assert.ok(traceAJson.result.content[0].text);
    const traceAData = JSON.parse(traceAJson.result.content[0].text);
    assert.equal(traceAData.requestId, reqIdA);

    const resTraceB = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyB.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'trace-b',
        method: 'tools/call',
        params: {name: 'get_retrieval_trace', arguments: {request_id: reqIdA}},
      }),
    });
    assert.equal(resTraceB.status, 200);
    const traceBJson = (await resTraceB.json()) as any;
    assert.equal(traceBJson.result.isError, true);
    assert.ok(traceBJson.result.content[0].text.includes('access denied'));
  });

  await t.test('6. Security: SSRF targets (localhost, 127.0.0.1, 169.254.169.254) are blocked', async () => {
    const maliciousUrls = [
      'http://127.0.0.1:8080/secret',
      'http://localhost:3000/api',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/admin',
    ];

    for (const badUrl of maliciousUrls) {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${keyA.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'ssrf-test',
          method: 'tools/call',
          params: {name: 'retrieve_url', arguments: {url: badUrl}},
        }),
      });

      assert.equal(res.status, 200);
      const resJson = (await res.json()) as any;
      assert.equal(resJson.result.isError, true, `Should reject SSRF target: ${badUrl}`);
      assert.ok(
        resJson.result.content[0].text.toLowerCase().includes('blocked') ||
          resJson.result.content[0].text.toLowerCase().includes('ssrf') ||
          resJson.result.content[0].text.toLowerCase().includes('private'),
        `Error message must indicate blocked/SSRF for ${badUrl}`
      );
    }
  });

  await t.test('7. Dashboard Helper Endpoints: /api/mcp/status and /api/mcp/test', async () => {
    const resStatus = await fetch(`${baseUrl}/api/mcp/status`);
    assert.equal(resStatus.status, 200);
    const statusJson = (await resStatus.json()) as any;
    assert.equal(statusJson.status, 'operational');
    assert.equal(statusJson.toolsCount, 6);

    const resTest = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        toolName: 'check_freshness',
        arguments: {url: 'https://example.com/check'},
      }),
    });
    assert.equal(resTest.status, 200);
    const testJson = (await resTest.json()) as any;
    assert.equal(testJson.ok, true);
    assert.equal(testJson.toolName, 'check_freshness');
    assert.ok(testJson.result.hostname === 'example.com');
  });
});
