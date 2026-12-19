/**
 * Automated External MCP Client Smoke Test.
 * Simulates external AI agents (Claude Desktop, Cursor, Goose) executing
 * real JSON-RPC 2.0 MCP requests against the OriginZero server over HTTP.
 * Validates all 6 tools, schemas, resources, prompts, and real retrieval execution.
 */

import http from 'node:http';
import {createOriginZeroApp} from '../server.ts';

interface JsonRpcResponse<T = any> {
  jsonrpc: string;
  id: number | string;
  result?: T;
  error?: {
    code: number;
    message: string;
    data?: any;
  };
}

function assertToolOk(name: string, res: JsonRpcResponse): any {
  if (res.error) {
    throw new Error(`${name} JSON-RPC error: ${res.error.message}`);
  }
  if (res.result?.isError) {
    const errMsg = res.result?.content?.[0]?.text || 'Unknown tool error';
    throw new Error(`${name} returned isError=true: ${errMsg}`);
  }
  const text = res.result?.content?.[0]?.text;
  if (!text) {
    throw new Error(`${name} returned empty content payload`);
  }
  return JSON.parse(text);
}

async function runMcpSmokeTest() {
  console.log('[MCP Smoke] Starting local fixture server & OriginZero instance...');

  // Local test fixture with HTML + JSON-LD + metadata for end-to-end tool verification
  const fixtureServer = http.createServer((_req, res) => {
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
    res.end(`<!doctype html>
<html lang="en">
<head>
  <title>OriginZero Smoke Fixture</title>
  <meta name="description" content="Factual fixture page for MCP retrieval and structured data tests." />
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"TechArticle","headline":"MCP Smoke Article"}</script>
</head>
<body>
  <article>
    <h1>OriginZero Smoke Article</h1>
    <p>This controlled fixture verifies retrieve_url, extract_content, extract_structured_data, and get_retrieval_trace end-to-end.</p>
    <p>Multi-layer retrieval checks GHOST cache, LITE direct HTTP, EDGE evaluation, and optional LIVE browser fallback.</p>
    <a href="https://example.org/docs">Example Docs Link</a>
  </article>
</body>
</html>`);
  });

  await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
  const fixturePort = (fixtureServer.address() as {port: number}).port;
  const fixtureUrl = `http://127.0.0.1:${fixturePort}/article`;

  const {app, authRegistry, mcpServer} = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
  });

  const server = app.listen(0);
  const address = server.address() as {port: number};
  const port = address.port;
  const baseUrl = `http://127.0.0.1:${port}/mcp`;

  const apiKey = authRegistry.issueTenantApiKey('MCP Client Automated Smoke Tester');
  console.log(`[MCP Smoke] Issued test API key for tenant: ${apiKey.tenantId}`);

  let sessionId = '';
  let nextId = 1;

  async function sendMcpRequest(method: string, params: any = {}): Promise<JsonRpcResponse> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${apiKey.apiKey}`,
    };
    if (sessionId) {
      headers['mcp-session-id'] = sessionId;
    }

    const res = await fetch(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: nextId++,
        method,
        params,
      }),
    });

    const newSession = res.headers.get('mcp-session-id');
    if (newSession) {
      sessionId = newSession;
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`MCP HTTP ${res.status}: ${errText}`);
    }

    return (await res.json()) as JsonRpcResponse;
  }

  try {
    // 1. Unauthenticated check (must return 401)
    const unauthRes = await fetch(baseUrl, {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream'},
      body: JSON.stringify({jsonrpc: '2.0', id: 0, method: 'tools/list'}),
    });
    if (unauthRes.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated MCP request, got ${unauthRes.status}`);
    }
    console.log('[MCP Smoke] Unauthenticated request properly rejected (401).');

    // 2. Initialize
    const initRes = await sendMcpRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: {name: 'OriginZero-Smoke-Agent', version: '1.0.0'},
    });
    if (initRes.error) {
      throw new Error(`Initialize failed: ${initRes.error.message}`);
    }
    console.log(`[MCP Smoke] Handshake OK. Server: ${initRes.result?.serverInfo?.name} (${initRes.result?.protocolVersion})`);

    // 3. Tools list & schema validation
    const listRes = await sendMcpRequest('tools/list', {});
    const tools: Array<{name: string; description?: string; inputSchema?: {type?: string; properties?: Record<string, unknown>; required?: string[]}}> = listRes.result?.tools || [];
    const expectedTools = [
      'retrieve_url',
      'extract_content',
      'extract_structured_data',
      'check_freshness',
      'inspect_source',
      'get_retrieval_trace',
    ];
    for (const name of expectedTools) {
      const found = tools.find((t) => t.name === name);
      if (!found) throw new Error(`Missing expected MCP tool: ${name}`);
      if (!found.description || found.description.length < 20) {
        throw new Error(`Tool ${name} has insufficient description`);
      }
      if (found.inputSchema?.type !== 'object' || !found.inputSchema?.properties) {
        throw new Error(`Tool ${name} missing valid JSON Schema inputSchema`);
      }
    }
    console.log(`[MCP Smoke] Discovered & validated schemas for all ${tools.length} MCP tools.`);

    // 4. Resources & Prompts list
    const resourcesRes = await sendMcpRequest('resources/list', {});
    if ((resourcesRes.result?.resources || []).length < 2) {
      throw new Error('Expected at least 2 MCP resources');
    }
    const promptsRes = await sendMcpRequest('prompts/list', {});
    if ((promptsRes.result?.prompts || []).length < 1) {
      throw new Error('Expected at least 1 MCP prompt');
    }
    console.log('[MCP Smoke] Resources & Prompts verified.');

    // 5. Invoke all 6 tools end-to-end
    const retrieved = assertToolOk(
      'retrieve_url',
      await sendMcpRequest('tools/call', {
        name: 'retrieve_url',
        arguments: {url: fixtureUrl, mode: 'lite', include_metadata: true},
      })
    );
    if (!retrieved.requestId || !String(retrieved.markdown || '').includes('OriginZero Smoke Article')) {
      throw new Error('retrieve_url did not return expected fixture markdown & requestId');
    }
    console.log(`[MCP Smoke] retrieve_url OK (requestId=${retrieved.requestId}, layer=${retrieved.selectedLayer}).`);

    const extracted = assertToolOk(
      'extract_content',
      await sendMcpRequest('tools/call', {
        name: 'extract_content',
        arguments: {url: fixtureUrl, include_links: true, include_metadata: true},
      })
    );
    if (!String(extracted.content || '').includes('OriginZero Smoke Article')) {
      throw new Error('extract_content missing article content');
    }
    console.log('[MCP Smoke] extract_content OK.');

    const structured = assertToolOk(
      'extract_structured_data',
      await sendMcpRequest('tools/call', {
        name: 'extract_structured_data',
        arguments: {url: fixtureUrl, format: 'jsonld'},
      })
    );
    if (structured.format !== 'jsonld') {
      throw new Error('extract_structured_data did not return format=jsonld');
    }
    console.log(`[MCP Smoke] extract_structured_data OK (jsonLdDetected=${structured.jsonLdDetected}).`);

    const freshness = assertToolOk(
      'check_freshness',
      await sendMcpRequest('tools/call', {
        name: 'check_freshness',
        arguments: {url: fixtureUrl},
      })
    );
    if (!freshness.hostname) {
      throw new Error('check_freshness missing hostname');
    }
    console.log('[MCP Smoke] check_freshness OK.');

    // Fixed: pass `url` matching MCP schema (previously incorrectly sent `domain`)
    const inspected = assertToolOk(
      'inspect_source',
      await sendMcpRequest('tools/call', {
        name: 'inspect_source',
        arguments: {url: fixtureUrl},
      })
    );
    if (inspected.mode !== 'shadow_recommendation') {
      throw new Error('inspect_source missing shadow_recommendation mode');
    }
    console.log('[MCP Smoke] inspect_source OK.');

    const trace = assertToolOk(
      'get_retrieval_trace',
      await sendMcpRequest('tools/call', {
        name: 'get_retrieval_trace',
        arguments: {request_id: retrieved.requestId},
      })
    );
    if (trace.requestId !== retrieved.requestId) {
      throw new Error('get_retrieval_trace returned mismatched requestId');
    }
    console.log('[MCP Smoke] get_retrieval_trace OK.');

    console.log('[MCP Smoke] ALL 6 MCP TOOLS, SCHEMAS, RESOURCES & PROMPTS PASSED.');
  } finally {
    await mcpServer.close();
    server.close();
    fixtureServer.close();
  }
}

runMcpSmokeTest().catch((err) => {
  console.error('[MCP Smoke] FAILED:', err);
  process.exit(1);
});
