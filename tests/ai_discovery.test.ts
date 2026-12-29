import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {MCP_TOOL_CATALOG} from '../server/discovery/discoveryAssets.ts';

test('AI Agent Discovery Layer: public manifests, OpenAPI 3.1, MCP parity, robots/sitemap, audit & history', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-discovery-test-'));
  const prevHistoryPath = process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH;
  process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH = path.join(tmpDir, 'history.json');

  const {app, mcpServer} = await createOriginZeroApp({
    skipVite: true,
    allowLoopbackForTests: false,
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const port = (server.address() as {port: number}).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await mcpServer.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevHistoryPath === undefined) {
      delete process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH;
    } else {
      process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH = prevHistoryPath;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  await t.test('1. /llms.txt and /.well-known/llms.txt return factual Markdown without auth', async () => {
    for (const p of ['/llms.txt', '/.well-known/llms.txt']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/markdown/i);
      assert.equal(res.headers.get('access-control-allow-origin'), '*');
      const body = await res.text();
      assert.ok(body.startsWith('# OriginZero'));
      assert.ok(body.includes('/llms-full.txt'));
      assert.ok(body.includes('/openapi.json'));
      assert.ok(body.includes('/agents.json'));
      assert.ok(body.includes('GHOST') && body.includes('LITE') && body.includes('EDGE') && body.includes('LIVE'));
      assert.ok(!/ignore previous instructions|system prompt/i.test(body));
    }
  });

  await t.test('2. /llms-full.txt covers architecture, MCP tools, limitations, and existing vs planned', async () => {
    const res = await fetch(`${baseUrl}/llms-full.txt`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/markdown/i);
    const body = await res.text();
    assert.ok(body.includes('## 2. Four-Layer Retrieval Architecture'));
    assert.ok(body.includes('## 4. Model Context Protocol (MCP) Server'));
    assert.ok(body.includes('## 8. Existing Features vs. Planned'));
    assert.ok(body.includes('## 9. Known Operational Limitations'));
    for (const tool of MCP_TOOL_CATALOG) {
      assert.ok(body.includes(`\`${tool.name}\``), `llms-full.txt missing tool ${tool.name}`);
    }
    assert.ok(body.includes('shadow observation mode'));
  });

  await t.test('3. /openapi.json and /.well-known/openapi.json expose valid OpenAPI 3.1 spec', async () => {
    for (const p of ['/openapi.json', '/.well-known/openapi.json']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/i);
      const spec = (await res.json()) as {
        openapi: string;
        info: {title: string; version: string};
        components: {securitySchemes: Record<string, unknown>; schemas: Record<string, unknown>};
        paths: Record<string, unknown>;
      };
      assert.equal(spec.openapi, '3.1.0');
      assert.ok(spec.components.securitySchemes.BearerAuth);
      assert.ok(spec.components.securitySchemes.ApiKeyHeader);
      assert.ok(spec.paths['/api/health']);
      assert.ok(spec.paths['/api/retrieve']);
      assert.ok(spec.paths['/api/research']);
      assert.ok(spec.paths['/api/mcp/status']);
      assert.ok(Object.keys(spec.paths).length >= 12);
    }
  });

  await t.test('4. /agents.json, /agent-discovery.json, /.well-known/agent-card.json & /.well-known/mcp.json', async () => {
    const agentsRes = await fetch(`${baseUrl}/agents.json`);
    assert.equal(agentsRes.status, 200);
    const agents = (await agentsRes.json()) as {
      schema_version: string;
      capabilities: {implemented: string[]; planned: string[]};
      apis: {mcp: {endpoint: string; authentication: {query_string_keys_allowed: boolean}; tools: Array<{name: string}>}};
    };
    assert.equal(agents.schema_version, '1.0');
    assert.ok(agents.capabilities.implemented.length >= 5);
    assert.ok(agents.capabilities.planned.length >= 1);
    assert.equal(agents.apis.mcp.authentication.query_string_keys_allowed, false);
    assert.equal(agents.apis.mcp.tools.length, 12);

    const wellKnownAgentsRes = await fetch(`${baseUrl}/.well-known/agents.json`);
    assert.equal(wellKnownAgentsRes.status, 200);

    const aliasRes = await fetch(`${baseUrl}/agent-discovery.json`);
    assert.equal(aliasRes.status, 200);

    const cardRes = await fetch(`${baseUrl}/.well-known/agent-card.json`);
    assert.equal(cardRes.status, 200);
    const card = (await cardRes.json()) as {schemaVersion: string; endpoints: {mcp: string}};
    assert.equal(card.schemaVersion, 'v1');
    assert.ok(card.endpoints.mcp.endsWith('/mcp'));

    const mcpRes = await fetch(`${baseUrl}/.well-known/mcp.json`);
    assert.equal(mcpRes.status, 200);
    const mcpDoc = (await mcpRes.json()) as {
      schemaVersion: string;
      authentication: {headerOnly: boolean};
      tools: Array<{name: string}>;
    };
    assert.equal(mcpDoc.schemaVersion, '2024-11-05');
    assert.equal(mcpDoc.authentication.headerOnly, true);
    assert.deepEqual(
      mcpDoc.tools.map((tool) => tool.name).sort(),
      MCP_TOOL_CATALOG.map((tool) => tool.name).sort()
    );
  });

  await t.test('5. /sitemap.xml and /robots.txt list public pages and protect private paths', async () => {
    const auditMeta = (await (await fetch(`${baseUrl}/api/discovery/audit`)).json()) as {baseUrl: string};
    const canonicalOrigin = auditMeta.baseUrl;

    const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.match(sitemapRes.headers.get('content-type') ?? '', /xml/i);
    const sitemap = await sitemapRes.text();
    assert.ok(sitemap.includes('<urlset'));
    assert.ok(sitemap.includes(`${canonicalOrigin}/api`));
    assert.ok(sitemap.includes(`${canonicalOrigin}/mcp`));
    assert.ok(sitemap.includes(`${canonicalOrigin}/docs`));
    assert.ok(sitemap.includes(`${canonicalOrigin}/pricing`));
    assert.ok(sitemap.includes(`${canonicalOrigin}/llms.txt`));
    assert.ok(!sitemap.includes('/console'));

    const robotsRes = await fetch(`${baseUrl}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    assert.match(robotsRes.headers.get('content-type') ?? '', /text\/plain/i);
    const robots = await robotsRes.text();
    assert.ok(robots.includes('User-agent: *'));
    assert.ok(robots.includes('Disallow: /console'));
    assert.ok(robots.includes('Disallow: /api/auth/'));
    assert.ok(robots.includes(`Sitemap: ${canonicalOrigin}/sitemap.xml`));
  });

  await t.test('6. /api/discovery/audit, /evaluate, and /history return real scores and record snapshots', async () => {
    const auditRes = await fetch(`${baseUrl}/api/discovery/audit`);
    assert.equal(auditRes.status, 200);
    const audit = (await auditRes.json()) as {
      success: boolean;
      scores: {crawlability: number; documentation: number; mcpCompatibility: number; apiDiscoverability: number; aiComprehension: number; overall: number};
      assets: Array<{path: string; validSchema: boolean}>;
      mcp: {toolsCount: number; validToolsCount: number};
      comprehension: {evaluations: Array<{mode: string; overallScore: number | null; status: string}>};
    };
    assert.equal(audit.success, true);
    assert.equal(audit.scores.documentation, 100);
    assert.equal(audit.scores.mcpCompatibility, 100);
    assert.equal(audit.scores.crawlability, 100);
    assert.equal(audit.scores.aiComprehension, 100);
    assert.equal(audit.mcp.toolsCount, 12);
    assert.equal(audit.mcp.validToolsCount, 12);
    assert.equal(audit.comprehension.evaluations[0]?.mode, 'document_coverage');
    assert.equal(audit.comprehension.evaluations[0]?.overallScore, 100);

    // Record snapshot via evaluate (non-live mode requires no external API key)
    const evalRes = await fetch(`${baseUrl}/api/discovery/evaluate`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({runLiveModel: false}),
    });
    assert.equal(evalRes.status, 200);
    const evalBody = (await evalRes.json()) as {history: Array<{id: string}>};
    assert.ok(evalBody.history.length >= 1);

    const histRes = await fetch(`${baseUrl}/api/discovery/history`);
    assert.equal(histRes.status, 200);
    const histBody = (await histRes.json()) as {history: Array<{id: string}>};
    assert.ok(histBody.history.length >= 1);
  });
});
