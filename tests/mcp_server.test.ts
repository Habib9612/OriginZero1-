import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {persistentDb} from '../server/db/persistentDb.ts';

test('MCP Server: Protocol, Authentication, Session Binding, Project Isolation, SSRF & Residual Authz', async (t) => {
  const {app, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: false, // Strict SSRF checks
    skipVite: true,
  });

  const server = app.listen(0);
  const address = server.address() as {port: number};
  const port = address.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    server.close();
  });

  // Provision Org with Project A and Project B + two keys in same tenant
  const suffix = crypto.randomUUID().slice(0, 8);
  const ownerUserId = `usr_mcp_${suffix}`;
  const orgId = `org_mcp_${suffix}`;
  const projAId = `proj_mcp_a_${suffix}`;
  const projBId = `proj_mcp_b_${suffix}`;
  persistentDb.createUser({
    id: ownerUserId,
    email: `mcp-owner-${suffix}@originzero.test`,
    name: 'MCP Test Owner',
    passwordHash: 'test-hash-not-used',
    emailVerified: true,
    defaultOrgId: orgId,
  });
  persistentDb.createOrganizationWithOwner({
    orgId,
    name: `MCP Org ${suffix}`,
    slug: `mcp-org-${suffix}`,
    ownerUserId,
  });
  persistentDb.createProject({
    projectId: projAId,
    orgId,
    name: 'Project Alpha',
    environment: 'production',
  });
  persistentDb.createProject({
    projectId: projBId,
    orgId,
    name: 'Project Beta',
    environment: 'production',
  });

  const keyA = authRegistry.issueTenantApiKey('MCP Tenant A - Key 1', {
    orgId,
    projectId: projAId,
  });
  const keyA2 = authRegistry.issueTenantApiKey('MCP Tenant A - Key 2', {
    orgId,
    projectId: projAId,
  });
  const keyProjB = authRegistry.issueTenantApiKey('MCP Tenant A - Project B', {
    orgId,
    projectId: projBId,
  });

  // Provision Tenant B (completely separate org/tenant)
  const keyB = authRegistry.issueTenantApiKey('MCP Tenant B');

  // Provision Revoked Key
  const keyRevoked = authRegistry.issueTenantApiKey('MCP Revoked');
  persistentDb.revokeApiKeyById(keyRevoked.keyId);

  await t.test('1. Authentication: Rejects missing, invalid, revoked, key_ IDs, and query-string keys; accepts headers & updates lastUsedAt', async () => {
    // Missing key
    const resNoAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resNoAuth.status, 401);
    const bodyNoAuth = (await resNoAuth.json()) as {code: string};
    assert.equal(bodyNoAuth.code, 'UNAUTHORIZED');

    // Invalid key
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

    // Key ID passed as Bearer token must never authenticate
    const resKeyIdBypass = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.keyId}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resKeyIdBypass.status, 401);

    // Revoked key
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

    // Query-string API keys (?apiKey= and ?key=) MUST be rejected even with valid key
    const resQueryApiKey = await fetch(`${baseUrl}/mcp?apiKey=${encodeURIComponent(keyA.apiKey)}`, {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resQueryApiKey.status, 401);

    const resQueryKeyWithHeader = await fetch(`${baseUrl}/mcp?key=${encodeURIComponent(keyA.apiKey)}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resQueryKeyWithHeader.status, 401);

    const resGetQueryApiKey = await fetch(`${baseUrl}/mcp?apiKey=${encodeURIComponent(keyA.apiKey)}`, {
      method: 'GET',
      headers: {accept: 'text/event-stream'},
    });
    assert.equal(resGetQueryApiKey.status, 401);

    // X-API-Key header accepted and updates lastUsedAt
    assert.equal(persistentDb.getApiKeyById(keyA2.keyId)?.lastUsedAt ?? null, null);
    const resXApiKey = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'x-api-key': keyA2.apiKey,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal(resXApiKey.status, 200);
    assert.ok(persistentDb.getApiKeyById(keyA2.keyId)?.lastUsedAt, 'lastUsedAt should be updated on MCP auth');
  });

  await t.test('2. Protocol & Session Binding: Sessions are bound to owning tenant & API key', async () => {
    // Initialize stateful session with keyA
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

    const initJson = (await resInit.json()) as {
      result: {serverInfo: {name: string}; capabilities: {tools: unknown}};
    };
    assert.equal(initJson.result.serverInfo.name, 'originzero-mcp');
    assert.ok(initJson.result.capabilities.tools);

    // Cross-tenant session reuse (POST /mcp) -> 403
    const resCrossTenantPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyB.apiKey}`,
        'mcp-session-id': sessionId,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 'hijack-1', method: 'tools/list'}),
    });
    assert.equal(resCrossTenantPost.status, 403);

    // Cross-tenant session reuse (GET /mcp) -> 403
    const resCrossTenantGet = await fetch(`${baseUrl}/mcp`, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${keyB.apiKey}`,
        'mcp-session-id': sessionId,
        accept: 'text/event-stream',
      },
    });
    assert.equal(resCrossTenantGet.status, 403);

    // Same tenant, different API key session reuse -> 403
    const resOtherKeyPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA2.apiKey}`,
        'mcp-session-id': sessionId,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 'hijack-2', method: 'tools/list'}),
    });
    assert.equal(resOtherKeyPost.status, 403);

    // Cross-tenant DELETE /mcp -> 403
    const resCrossTenantDel = await fetch(`${baseUrl}/mcp`, {
      method: 'DELETE',
      headers: {
        authorization: `Bearer ${keyB.apiKey}`,
        'mcp-session-id': sessionId,
      },
    });
    assert.equal(resCrossTenantDel.status, 403);

    // Same tenant, different API key DELETE /mcp -> 403
    const resOtherKeyDel = await fetch(`${baseUrl}/mcp`, {
      method: 'DELETE',
      headers: {
        authorization: `Bearer ${keyA2.apiKey}`,
        'mcp-session-id': sessionId,
      },
    });
    assert.equal(resOtherKeyDel.status, 403);

    // Owning keyA can call on bound session -> 200
    const resOwnerCall = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'mcp-session-id': sessionId,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 'owner-call', method: 'tools/list'}),
    });
    assert.equal(resOwnerCall.status, 200);

    // Owning keyA can close bound session -> 200
    const resOwnerDel = await fetch(`${baseUrl}/mcp`, {
      method: 'DELETE',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'mcp-session-id': sessionId,
      },
    });
    assert.equal(resOwnerDel.status, 200);

    // Subsequent use after close -> 404
    const resAfterClose = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'mcp-session-id': sessionId,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 'after-close', method: 'tools/list'}),
    });
    assert.equal(resAfterClose.status, 404);
  });

  await t.test('3. Tool Discovery: tools/list returns all 6 tools with aligned schemas', async () => {
    const resList = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'list-1',
        method: 'tools/list',
      }),
    });

    assert.equal(resList.status, 200);
    const listJson = (await resList.json()) as {
      result: {
        tools: Array<{
          name: string;
          inputSchema: {properties?: Record<string, {enum?: string[]}>};
        }>;
      };
    };
    const tools = listJson.result.tools;
    assert.equal(tools.length, 20);

    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    assert.ok(byName.has('retrieve_url'));
    assert.ok(byName.has('browse_url'));
    assert.ok(byName.has('invoke_model'));
    assert.ok(byName.has('create_distillation_job'));
    assert.ok(byName.has('extract_content'));
    assert.ok(byName.has('extract_structured_data'));
    assert.ok(byName.has('check_freshness'));
    assert.ok(byName.has('inspect_source'));
    assert.ok(byName.has('get_retrieval_trace'));
    assert.ok(byName.has('mi_list_knowledge_spaces'));
    assert.ok(byName.has('mi_search_knowledge'));
    assert.ok(byName.has('mi_get_evidence'));
    assert.ok(byName.has('mi_list_workspaces'));
    assert.ok(byName.has('mi_get_workspace'));
    assert.ok(byName.has('mi_ask'));

    // Phase 11 extended tools must be absent when ORIGINZERO_MCP_EXTENDED_TOOLS is unset/false
    for (const extTool of [
      'watch_topic',
      'get_fact_deltas',
      'query_knowledge_space',
      'generate_dataset',
      'run_evaluation',
      'submit_finetune',
      'get_platform_status',
    ]) {
      assert.equal(byName.has(extTool), false, `Extended tool ${extTool} must be hidden when flag is OFF`);
    }

    assert.deepEqual(byName.get('retrieve_url')?.inputSchema.properties?.mode?.enum, ['auto', 'lite', 'live']);
    assert.deepEqual(byName.get('retrieve_url')?.inputSchema.properties?.freshness?.enum, ['1h', '1d', '7d', 'auto']);
    assert.ok(byName.get('extract_content')?.inputSchema.properties?.include_links);
    assert.ok(byName.get('extract_content')?.inputSchema.properties?.include_metadata);
    assert.deepEqual(byName.get('extract_structured_data')?.inputSchema.properties?.format?.enum, [
      'auto',
      'jsonld',
      'metadata',
    ]);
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
        params: {
          name: 'check_freshness',
          arguments: {url: 'https://example.com/test'},
        },
      }),
    });

    assert.equal(resFresh.status, 200);
    const freshJson = (await resFresh.json()) as {result: {content: Array<{text: string}>}};
    assert.ok(freshJson.result.content[0].text);
    const parsedData = JSON.parse(freshJson.result.content[0].text) as {hostname: string};
    assert.equal(parsedData.hostname, 'example.com');

    // Inspect Source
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
        params: {
          name: 'inspect_source',
          arguments: {url: 'https://example.com/test'},
        },
      }),
    });

    assert.equal(resInspect.status, 200);
    const inspectJson = (await resInspect.json()) as {result: {content: Array<{text: string}>}};
    const inspectData = JSON.parse(inspectJson.result.content[0].text) as {mode: string; note: string};
    assert.equal(inspectData.mode, 'shadow_recommendation');
    assert.ok(inspectData.note.includes('shadow observation mode'));
  });

  await t.test('5. Tenant & Project Isolation: get_retrieval_trace enforces tenantId and projectId scope', async () => {
    const reqIdProjA = `oz_trace_pa_${Date.now()}`;
    const reqIdProjB = `oz_trace_pb_${Date.now()}`;
    const reqIdUnscoped = `oz_trace_un_${Date.now()}`;

    persistentDb.saveRetrievalHistory({
      requestId: reqIdProjA,
      traceId: 'trace-proj-a',
      tenantId: orgId,
      projectId: projAId,
      hostname: 'example.com',
      url: 'https://example.com/a',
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

    persistentDb.saveRetrievalHistory({
      requestId: reqIdProjB,
      traceId: 'trace-proj-b',
      tenantId: orgId,
      projectId: projBId,
      hostname: 'example.com',
      url: 'https://example.com/b',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 52,
      qualityScore: 88,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: new Date().toISOString(),
      stepsJson: JSON.stringify([{stage: 'LITE HTTP', outcome: 'hit', durationMs: 52}]),
      decisionJson: JSON.stringify({selectedLayer: 'lite_http', reason: 'Direct HTTP'}),
    });

    persistentDb.saveRetrievalHistory({
      requestId: reqIdUnscoped,
      traceId: 'trace-unscoped',
      tenantId: orgId,
      projectId: null,
      hostname: 'example.com',
      url: 'https://example.com/unscoped',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 30,
      qualityScore: 80,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: new Date().toISOString(),
      stepsJson: JSON.stringify([]),
      decisionJson: JSON.stringify({selectedLayer: 'lite_http'}),
    });

    // Key scoped to Project A accesses Project A trace: OK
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
        params: {
          name: 'get_retrieval_trace',
          arguments: {request_id: reqIdProjA},
        },
      }),
    });
    assert.equal(resTraceA.status, 200);
    const traceAJson = (await resTraceA.json()) as {result: {content: Array<{text: string}>}};
    const traceAData = JSON.parse(traceAJson.result.content[0].text) as {requestId: string; projectId: string};
    assert.equal(traceAData.requestId, reqIdProjA);
    assert.equal(traceAData.projectId, projAId);

    // Key scoped to Project A MUST be denied Project B's trace (same org!)
    const resTraceProjB = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'trace-cross-proj',
        method: 'tools/call',
        params: {
          name: 'get_retrieval_trace',
          arguments: {request_id: reqIdProjB},
        },
      }),
    });
    assert.equal(resTraceProjB.status, 200);
    const traceProjBJson = (await resTraceProjB.json()) as {
      result: {isError: boolean; content: Array<{text: string}>};
    };
    assert.equal(traceProjBJson.result.isError, true);
    assert.ok(traceProjBJson.result.content[0].text.includes('access denied'));

    // Key scoped to Project A MUST also be denied unscoped (projectId=null) trace
    const resTraceUnscoped = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'trace-unscoped',
        method: 'tools/call',
        params: {
          name: 'get_retrieval_trace',
          arguments: {request_id: reqIdUnscoped},
        },
      }),
    });
    assert.equal(resTraceUnscoped.status, 200);
    const traceUnscopedJson = (await resTraceUnscoped.json()) as {result: {isError: boolean}};
    assert.equal(traceUnscopedJson.result.isError, true);

    // Tenant B attempts to access Tenant A's trace: Denied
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
        params: {
          name: 'get_retrieval_trace',
          arguments: {request_id: reqIdProjA},
        },
      }),
    });
    assert.equal(resTraceB.status, 200);
    const traceBJson = (await resTraceB.json()) as {
      result: {isError: boolean; content: Array<{text: string}>};
    };
    assert.equal(traceBJson.result.isError, true);
    assert.ok(traceBJson.result.content[0].text.includes('access denied'));

    // Verify keyProjB can access reqIdProjB
    const resTraceOwnProjB = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyProjB.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'trace-own-b',
        method: 'tools/call',
        params: {
          name: 'get_retrieval_trace',
          arguments: {request_id: reqIdProjB},
        },
      }),
    });
    assert.equal(resTraceOwnProjB.status, 200);
    const traceOwnProjBJson = (await resTraceOwnProjB.json()) as {result: {content: Array<{text: string}>}};
    assert.equal(JSON.parse(traceOwnProjBJson.result.content[0].text).requestId, reqIdProjB);
  });

  await t.test('6. Security: SSRF targets and non-HTTP(S) URLs are blocked', async () => {
    const maliciousUrls = [
      'http://127.0.0.1:8080/secret',
      'http://localhost:3000/api',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/admin',
      'file:///etc/passwd',
      'ftp://example.com/archive.tar.gz',
      'javascript:alert(1)',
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
          params: {
            name: 'retrieve_url',
            arguments: {url: badUrl},
          },
        }),
      });

      assert.equal(res.status, 200);
      const resJson = (await res.json()) as {
        result: {isError: boolean; content: Array<{text: string}>};
      };
      assert.equal(resJson.result.isError, true, `Should reject target: ${badUrl}`);
      const errText = resJson.result.content[0].text.toLowerCase();
      assert.ok(
        errText.includes('blocked') ||
          errText.includes('ssrf') ||
          errText.includes('private') ||
          errText.includes('invalid url'),
        `Error message must indicate blocked/SSRF/invalid URL for ${badUrl}, got: ${errText}`
      );
    }
  });

  await t.test('7. Dashboard MCP & Residual HTTP API Authorization Boundaries', async () => {
    // Status endpoint exposes operational metadata only (no secrets)
    const resStatus = await fetch(`${baseUrl}/api/mcp/status`);
    assert.equal(resStatus.status, 200);
    const statusText = await resStatus.text();
    assert.equal(statusText.includes('oz_live_'), false);
    assert.equal(statusText.includes('sessionSecret'), false);
    const statusJson = JSON.parse(statusText) as {
      status: string;
      toolsCount: number;
      activeSessions: number;
    };
    assert.equal(statusJson.status, 'operational');
    assert.equal(statusJson.toolsCount, 11);
    assert.equal(statusJson.activeSessions, 0);

    // /api/mcp/test rejects unauthenticated requests
    const resUnauthTest = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({toolName: 'check_freshness', arguments: {url: 'https://example.com'}}),
    });
    assert.equal(resUnauthTest.status, 401);

    // /api/mcp/test rejects preview_session tokens (403)
    const preview = authRegistry.issuePreviewSessionToken();
    const resPreviewTest = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${preview.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({toolName: 'check_freshness', arguments: {url: 'https://example.com'}}),
    });
    assert.equal(resPreviewTest.status, 403);

    // /api/mcp/test accepts valid API key for allowed scope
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
    const testJson = (await resTest.json()) as {
      ok: boolean;
      toolName: string;
      result: {hostname: string};
    };
    assert.equal(testJson.ok, true);
    assert.equal(testJson.toolName, 'check_freshness');
    assert.equal(testJson.result.hostname, 'example.com');

    // /api/mcp/test rejects projectId override for project-scoped API key (403)
    const resOverrideProj = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        toolName: 'check_freshness',
        projectId: projBId,
        arguments: {url: 'https://example.com/check'},
      }),
    });
    assert.equal(resOverrideProj.status, 403);

    // /api/mcp/test get_retrieval_trace allows own project trace and denies other project trace
    const traceTestReqId = `oz_trace_api_test_${Date.now()}`;
    const otherProjTraceId = `oz_trace_api_other_${Date.now()}`;
    persistentDb.saveRetrievalHistory({
      requestId: traceTestReqId,
      traceId: 'trace-api-a',
      tenantId: orgId,
      projectId: projAId,
      hostname: 'example.com',
      url: 'https://example.com/api-a',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 25,
      qualityScore: 90,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: new Date().toISOString(),
      stepsJson: JSON.stringify([]),
      decisionJson: JSON.stringify({selectedLayer: 'lite_http'}),
    });
    persistentDb.saveRetrievalHistory({
      requestId: otherProjTraceId,
      traceId: 'trace-api-b',
      tenantId: orgId,
      projectId: projBId,
      hostname: 'example.com',
      url: 'https://example.com/api-b',
      layer: 'lite_http',
      cacheStatus: 'MISS',
      latencyMs: 25,
      qualityScore: 90,
      retryCount: 0,
      browserExecuted: false,
      failed: false,
      timestamp: new Date().toISOString(),
      stepsJson: JSON.stringify([]),
      decisionJson: JSON.stringify({selectedLayer: 'lite_http'}),
    });

    const resOwnTraceApi = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        toolName: 'get_retrieval_trace',
        arguments: {request_id: traceTestReqId},
      }),
    });
    assert.equal(resOwnTraceApi.status, 200);

    const resOtherTraceApi = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        toolName: 'get_retrieval_trace',
        arguments: {request_id: otherProjTraceId},
      }),
    });
    assert.equal(resOtherTraceApi.status, 404);

    // /api/mcp/test rejects non-HTTP(S) URL (400)
    const resBadProto = await fetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        toolName: 'retrieve_url',
        arguments: {url: 'file:///etc/passwd'},
      }),
    });
    assert.equal(resBadProto.status, 400);

    // /api/overview with api_key must NOT expose billing/settings/control-plane fields
    const resOverview = await fetch(`${baseUrl}/api/overview`, {
      headers: {authorization: `Bearer ${keyA.apiKey}`},
    });
    assert.equal(resOverview.status, 200);
    const overviewJson = (await resOverview.json()) as Record<string, unknown> & {
      kpis: Record<string, unknown>;
    };
    assert.equal(overviewJson.orgId, undefined);
    assert.equal(overviewJson.onboarding, undefined);
    assert.equal(overviewJson.kpis.monthlyRequestLimit, undefined);
    assert.equal(overviewJson.kpis.monthlyCreditLimit, undefined);
    assert.equal(overviewJson.kpis.activeProjects, undefined);
    assert.equal(overviewJson.kpis.activeApiKeys, undefined);

    // api_key cannot access control-plane routes (/api/settings, /api/billing/summary, /api/feedback)
    const resSettings = await fetch(`${baseUrl}/api/settings`, {
      headers: {authorization: `Bearer ${keyA.apiKey}`},
    });
    assert.equal(resSettings.status, 403);

    const resBilling = await fetch(`${baseUrl}/api/billing/summary`, {
      headers: {authorization: `Bearer ${keyA.apiKey}`},
    });
    assert.equal(resBilling.status, 403);

    const resFeedback = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${keyA.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({category: 'bug', message: 'Automated key feedback test'}),
    });
    assert.equal(resFeedback.status, 403);
  });
});

test('MCP Extraction: Links, JSON-LD, Metadata Formats & Freshness End-to-End', async (t) => {
  const http = await import('node:http');
  const fixtureHtml = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>OriginZero Fixture Document</title>
    <meta name="description" content="Structured fixture description" />
    <meta property="og:title" content="OriginZero OG Title" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="canonical" href="https://example.org/fixture" />
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Article","headline":"OriginZero Fixture Article"}
    </script>
  </head>
  <body>
    <main>
      <article>
        <h1>OriginZero Fixture Document</h1>
        <p>This is a deterministic article used to validate MCP extraction links, JSON-LD, and metadata formats.</p>
        <p>Read the <a href="/docs/guide">Developer Guide</a> or visit <a href="https://docs.originzero.test/reference">API Reference</a>.</p>
      </article>
    </main>
  </body>
</html>`;

  const fixtureServer = http.createServer((_req, res) => {
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    res.end(fixtureHtml);
  });
  await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', () => resolve()));
  const fixtureAddr = fixtureServer.address() as {port: number};
  const fixtureUrl = `http://127.0.0.1:${fixtureAddr.port}/article`;

  const {app, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
  });
  const server = app.listen(0);
  const address = server.address() as {port: number};
  const baseUrl = `http://127.0.0.1:${address.port}`;

  t.after(() => {
    server.close();
    fixtureServer.close();
  });

  const key = authRegistry.issueTenantApiKey('MCP Extraction Test Key');

  // 1. extract_content with include_links: true via MCP Streamable HTTP
  const resLinks = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'ext-links-1',
      method: 'tools/call',
      params: {
        name: 'extract_content',
        arguments: {url: fixtureUrl, include_links: true, include_metadata: true},
      },
    }),
  });
  assert.equal(resLinks.status, 200);
  const linksRpc = (await resLinks.json()) as {
    result: {isError?: boolean; content: Array<{text: string}>};
  };
  assert.ok(!linksRpc.result.isError);
  const linksPayload = JSON.parse(linksRpc.result.content[0].text) as {
    title: string;
    links?: Array<{text: string; href: string}>;
    metadata?: Record<string, unknown>;
  };
  assert.ok(Array.isArray(linksPayload.links) && linksPayload.links.length >= 2);
  assert.ok(linksPayload.links.some((l) => l.href.endsWith('/docs/guide')));
  assert.ok(linksPayload.links.some((l) => l.href === 'https://docs.originzero.test/reference'));

  // 2. extract_structured_data with format: 'jsonld' and 'metadata' via /api/mcp/test
  const resJsonLd = await fetch(`${baseUrl}/api/mcp/test`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      toolName: 'extract_structured_data',
      arguments: {url: fixtureUrl, format: 'jsonld'},
    }),
  });
  assert.equal(resJsonLd.status, 200);
  const jsonLdBody = (await resJsonLd.json()) as {
    ok: boolean;
    result: {format: string; jsonLdDetected: boolean; jsonLdType: string; jsonLd: Array<Record<string, unknown>>};
  };
  assert.equal(jsonLdBody.ok, true);
  assert.equal(jsonLdBody.result.format, 'jsonld');
  assert.equal(jsonLdBody.result.jsonLdDetected, true);
  assert.equal(jsonLdBody.result.jsonLdType, 'Article');
  assert.equal(jsonLdBody.result.jsonLd.length, 1);

  const resMeta = await fetch(`${baseUrl}/api/mcp/test`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      toolName: 'extract_structured_data',
      arguments: {url: fixtureUrl, format: 'metadata'},
    }),
  });
  assert.equal(resMeta.status, 200);
  const metaBody = (await resMeta.json()) as {
    ok: boolean;
    result: {format: string; metadata: Record<string, unknown>};
  };
  assert.equal(metaBody.ok, true);
  assert.equal(metaBody.result.format, 'metadata');
  assert.equal(metaBody.result.metadata['og:title'], 'OriginZero OG Title');
  assert.equal(metaBody.result.metadata['twitter:card'], 'summary_large_image');
  assert.equal(metaBody.result.metadata.canonicalUrl, 'https://example.org/fixture');

  // 3. /api/mcp/status activeSessions increments when stateful session opens and decrements on close
  const resInitSession = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'init-status',
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: {name: 'status-check', version: '1.0.0'},
      },
    }),
  });
  assert.equal(resInitSession.status, 200);
  const sid = resInitSession.headers.get('mcp-session-id');
  assert.ok(sid);

  const statusActive = (await (await fetch(`${baseUrl}/api/mcp/status`)).json()) as {
    activeSessions: number;
  };
  assert.equal(statusActive.activeSessions, 1);

  const resCloseSession = await fetch(`${baseUrl}/mcp`, {
    method: 'DELETE',
    headers: {
      authorization: `Bearer ${key.apiKey}`,
      'mcp-session-id': sid,
    },
  });
  assert.equal(resCloseSession.status, 200);

  const statusClosed = (await (await fetch(`${baseUrl}/api/mcp/status`)).json()) as {
    activeSessions: number;
  };
  assert.equal(statusClosed.activeSessions, 0);
});

test('MCP invoke_model: custom_http happy path, untested/unknown errors, tenant isolation & /discover flag-OFF', async (t) => {
  const http = await import('node:http');
  const prevLocal = process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS;
  process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = 'false';

  const mockModelServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString();
    });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      res.writeHead(200, {'content-type': 'application/json'});
      res.end(JSON.stringify({output: {text: `model-reply:${body.input ?? ''}`}}));
    });
  });
  await new Promise<void>((resolve) => mockModelServer.listen(0, '127.0.0.1', resolve));
  const modelPort = (mockModelServer.address() as {port: number}).port;
  const modelUrl = `http://127.0.0.1:${modelPort}/generate`;

  const {app, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as {port: number}).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockModelServer.close(() => resolve()));
    if (prevLocal === undefined) delete process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS;
    else process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS = prevLocal;
  });

  const keyA = authRegistry.issueTenantApiKey('Invoke Tenant A');
  const keyB = authRegistry.issueTenantApiKey('Invoke Tenant B');

  const callMcpInvoke = async (apiKey: string, args: Record<string, unknown>) => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'inv-1',
        method: 'tools/call',
        params: {name: 'invoke_model', arguments: args},
      }),
    });
    assert.equal(res.status, 200);
    return (await res.json()) as {
      result?: {isError?: boolean; content?: Array<{text?: string}>};
    };
  };

  // 1. Discovery short-circuits when ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=false
  const discOffRes = await fetch(`${baseUrl}/api/model-intelligence/models/discover`, {
    headers: {authorization: `Bearer ${keyA.apiKey}`},
  });
  assert.equal(discOffRes.status, 200);
  const discOff = (await discOffRes.json()) as {servers: unknown[]; discoveryEnabled: boolean};
  assert.equal(discOff.discoveryEnabled, false);
  assert.deepEqual(discOff.servers, []);

  // 2. Register a custom_http model for Tenant A
  const createRes = await fetch(`${baseUrl}/api/model-intelligence/models`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${keyA.apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      provider: 'custom_http',
      modelName: 'local-custom-1',
      displayName: 'Local Custom Model',
      endpointUrl: modelUrl,
      customHttp: {
        requestTemplate: '{"input": "{{prompt}}"}',
        responsePath: 'output.text',
        method: 'POST',
      },
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as {model: {modelId: string}};
  const modelId = created.model.modelId;

  // 3. Before passing test-connection, invoke_model rejects
  const untested = await callMcpInvoke(keyA.apiKey, {modelId, prompt: 'hello'});
  assert.equal(untested.result?.isError, true);
  assert.match(untested.result?.content?.[0]?.text ?? '', /test-connection|passed/i);

  // 4. Pass test-connection
  const testRes = await fetch(`${baseUrl}/api/model-intelligence/models/${modelId}/test`, {
    method: 'POST',
    headers: {authorization: `Bearer ${keyA.apiKey}`},
  });
  assert.equal(testRes.status, 200);
  const testBody = (await testRes.json()) as {ok: boolean; latencyMs: number; preview?: string};
  assert.equal(testBody.ok, true);
  assert.equal(testBody.preview, 'model-reply:ping');

  // 5. Happy path: Tenant A invokes model via MCP
  const happy = await callMcpInvoke(keyA.apiKey, {modelId, prompt: 'hello world'});
  assert.notEqual(happy.result?.isError, true);
  const happyPayload = JSON.parse(happy.result?.content?.[0]?.text ?? '{}') as {
    text: string;
    modelId: string;
    latencyMs: number;
    provider: string;
  };
  assert.equal(happyPayload.text, 'model-reply:hello world');
  assert.equal(happyPayload.modelId, modelId);
  assert.equal(happyPayload.provider, 'custom_http');
  assert.ok(typeof happyPayload.latencyMs === 'number');

  // 6. Unknown modelId returns error
  const unknown = await callMcpInvoke(keyA.apiKey, {modelId: 'mdl_does_not_exist', prompt: 'hi'});
  assert.equal(unknown.result?.isError, true);
  assert.match(unknown.result?.content?.[0]?.text ?? '', /not found|access denied/i);

  // 7. Tenant isolation: Tenant B cannot invoke or read Tenant A's modelId
  const crossTenant = await callMcpInvoke(keyB.apiKey, {modelId, prompt: 'steal'});
  assert.equal(crossTenant.result?.isError, true);
  assert.match(crossTenant.result?.content?.[0]?.text ?? '', /not found|access denied/i);
});

test('MCP Server: Extended tools flag ON registers 27 tools including all 7 Phase 11 tools', async (t) => {
  const prev = process.env.ORIGINZERO_MCP_EXTENDED_TOOLS;
  process.env.ORIGINZERO_MCP_EXTENDED_TOOLS = 'true';
  const {app, authRegistry} = await createOriginZeroApp({
    allowLoopbackForTests: false,
    skipVite: true,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as {port: number}).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prev === undefined) delete process.env.ORIGINZERO_MCP_EXTENDED_TOOLS;
    else process.env.ORIGINZERO_MCP_EXTENDED_TOOLS = prev;
  });

  const key = authRegistry.issueTenantApiKey('MCP Extended List Key');
  const resList = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({jsonrpc: '2.0', id: 'list-ext', method: 'tools/list'}),
  });
  assert.equal(resList.status, 200);
  const listJson = (await resList.json()) as {
    result: {tools: Array<{name: string}>};
  };
  const names = new Set(listJson.result.tools.map((tool) => tool.name));
  assert.equal(names.size, 27);
  for (const toolName of [
    'watch_topic',
    'get_fact_deltas',
    'query_knowledge_space',
    'generate_dataset',
    'run_evaluation',
    'invoke_model',
    'submit_finetune',
    'get_platform_status',
  ]) {
    assert.ok(names.has(toolName), `Expected ${toolName} to be registered when ORIGINZERO_MCP_EXTENDED_TOOLS=true`);
  }
});
