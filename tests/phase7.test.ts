import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {getDatabase} from '../server/db/index.ts';
import {executeScopedBrowserActions} from '../server/layers/live.ts';
import {BrowserActionsSchema} from '../server/types.ts';

test('Phase 7: browser actions guardrails, public discoverability, and activation telemetry', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-phase7-'));
  const prevDbPath = process.env.ORIGINZERO_SQLITE_PATH;
  const prevDriver = process.env.ORIGINZERO_DATABASE_DRIVER;
  const prevActions = process.env.ORIGINZERO_BROWSER_ACTIONS_ENABLED;
  const prevActionsAlias = process.env.ORIGINZERO_BROWSER_ACTIONS;
  const prevAdminKey = process.env.ORIGINZERO_ADMIN_KEY;
  const prevHistoryPath = process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH;

  const adminKey = 'oz_test_admin_key_phase7_secure_123456';
  process.env.ORIGINZERO_DATABASE_DRIVER = 'sqlite';
  process.env.ORIGINZERO_SQLITE_PATH = path.join(tmpDir, 'phase7.sqlite');
  process.env.ORIGINZERO_BROWSER_ACTIONS_ENABLED = 'false';
  delete process.env.ORIGINZERO_BROWSER_ACTIONS;
  process.env.ORIGINZERO_ADMIN_KEY = adminKey;
  process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH = path.join(tmpDir, 'discovery-history.json');

  const {app, authRegistry, mcpServer} = await createOriginZeroApp({
    skipVite: true,
    allowLoopbackForTests: true,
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

    const restore = (k: string, v: string | undefined) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore('ORIGINZERO_SQLITE_PATH', prevDbPath);
    restore('ORIGINZERO_DATABASE_DRIVER', prevDriver);
    restore('ORIGINZERO_BROWSER_ACTIONS_ENABLED', prevActions);
    restore('ORIGINZERO_BROWSER_ACTIONS', prevActionsAlias);
    restore('ORIGINZERO_ADMIN_KEY', prevAdminKey);
    restore('ORIGINZERO_DISCOVERY_HISTORY_PATH', prevHistoryPath);
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  const issuedKey = await authRegistry.issueTenantApiKeyAsync('phase7-test-key', {
    environment: 'development',
  });

  await t.test('1. BrowserActionsSchema enforces max 10 actions and max 5000ms timeout cap', () => {
    const eleven = Array.from({length: 11}, () => ({type: 'scroll' as const, pixels: 100}));
    assert.equal(BrowserActionsSchema.safeParse(eleven).success, false);

    const overTimeout = [{type: 'wait_for_selector' as const, selector: '#main', timeoutMs: 5001}];
    assert.equal(BrowserActionsSchema.safeParse(overTimeout).success, false);

    const valid = [{type: 'wait_for_selector' as const, selector: '#main', timeoutMs: 5000}];
    assert.equal(BrowserActionsSchema.safeParse(valid).success, true);
  });

  await t.test('2. executeScopedBrowserActions blocks sensitive selectors, cross-domain nav, and redacts typed text', async () => {
    let currentUrl = 'https://example.com/start';
    const filled: string[] = [];
    const mockPage = {
      url: () => currentUrl,
      locator: (_selector: string) => ({
        first: () => ({
          waitFor: async () => {},
          click: async () => {},
          fill: async (val: string) => {
            filled.push(val);
          },
        }),
      }),
      evaluate: async () => {},
      screenshot: async () => Buffer.from('fake-png'),
    };

    for (const sel of ['input[type="password"]', '#credit-card', 'input[name="ssn"]']) {
      await assert.rejects(
        () =>
          executeScopedBrowserActions(
            mockPage,
            [{type: 'type', selector: sel, text: 'secret-value'}],
            {},
            () => null,
            [],
            [],
            'example.com'
          ),
        /sensitive/i
      );
    }

    // Secret redaction in trace
    const trace: string[] = [];
    await executeScopedBrowserActions(
      mockPage,
      [{type: 'type', selector: '#search-box', text: 'super-secret-query'}],
      {},
      () => null,
      [],
      trace,
      'example.com'
    );
    assert.equal(filled[0], 'super-secret-query');
    assert.ok(trace.some((entry) => JSON.stringify(entry).includes('[REDACTED]')));
    assert.ok(!trace.some((entry) => JSON.stringify(entry).includes('super-secret-query')));

    // Cross-domain navigation block
    currentUrl = 'https://evil-other-domain.example/phish';
    await assert.rejects(
      () =>
        executeScopedBrowserActions(
          mockPage,
          [{type: 'screenshot'}],
          {},
          () => null,
          [],
          [],
          'example.com'
        ),
      /cross-domain/i
    );
  });

  await t.test('3. POST /api/retrieve/actions fails closed (400 BROWSER_ACTIONS_DISABLED) when OFF by default', async () => {
    const res = await fetch(`${baseUrl}/api/retrieve/actions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issuedKey.apiKey}`,
      },
      body: JSON.stringify({
        url: 'https://example.com',
        actions: [{type: 'screenshot'}],
      }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as {code?: string};
    assert.equal(body.code, 'BROWSER_ACTIONS_DISABLED');
  });

  await t.test('4. MCP browse_url tool is registered and fails closed when feature flag is OFF', async () => {
    const initRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${issuedKey.apiKey}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: {name: 'phase7-test', version: '1.0.0'},
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get('mcp-session-id');
    assert.ok(sessionId);

    const listRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${issuedKey.apiKey}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify({jsonrpc: '2.0', id: 2, method: 'tools/list'}),
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {result: {tools: Array<{name: string}>}};
    assert.ok(listBody.result.tools.some((tool) => tool.name === 'browse_url'));

    const callRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${issuedKey.apiKey}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'browse_url',
          arguments: {
            url: 'https://example.com',
            actions: [{type: 'screenshot'}],
          },
        },
      }),
    });
    assert.equal(callRes.status, 200);
    const callBody = (await callRes.json()) as {
      result?: {isError?: boolean; content?: Array<{text?: string}>};
    };
    assert.equal(callBody.result?.isError, true);
    assert.match(callBody.result?.content?.[0]?.text ?? '', /disabled/i);
  });

  await t.test('5. Public discovery routes return 200 without auth', async () => {
    for (const p of ['/llms.txt', '/.well-known/agents.json', '/openapi.json', '/.well-known/mcp.json']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `${p} should return 200 without auth`);
    }
  });

  await t.test('6. first_retrieval_at is write-once and GET /api/admin/activation requires admin key', async () => {
    const db = getDatabase();
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const userId = `usr_phase7_${suffix}`;
    const orgId = `org_phase7_${suffix}`;
    const baseMs = Date.now();
    const createdAt = new Date(baseMs).toISOString();
    const firstAt = new Date(baseMs + 2 * 60 * 1000).toISOString();
    const laterAt = new Date(baseMs + 10 * 60 * 1000).toISOString();

    await db.createUser({
      id: userId,
      email: `partner_${suffix}@example.com`,
      name: 'Design Partner',
      passwordHash: 'hash_placeholder',
      emailVerified: true,
      defaultOrgId: orgId,
      createdAt,
    });
    await db.createOrganizationWithOwner({
      orgId,
      name: 'Partner Co',
      slug: `partner-co-${suffix}`,
      ownerUserId: userId,
      productIntent: 'agents',
      createdAt,
    });

    const firstWrite = await db.recordOrganizationFirstRetrieval(orgId, firstAt);
    assert.equal(firstWrite, true);
    const secondWrite = await db.recordOrganizationFirstRetrieval(orgId, laterAt);
    assert.equal(secondWrite, false);

    const org = await db.getOrganization(orgId);
    assert.equal(org?.firstRetrievalAt, firstAt);

    // Unauthenticated call rejected with 401
    const unauthRes = await fetch(`${baseUrl}/api/admin/activation`);
    assert.equal(unauthRes.status, 401);

    // Wrong key rejected with 401
    const badRes = await fetch(`${baseUrl}/api/admin/activation`, {
      headers: {'X-Admin-Key': 'wrong-key'},
    });
    assert.equal(badRes.status, 401);

    // Valid admin key succeeds
    const okRes = await fetch(`${baseUrl}/api/admin/activation`, {
      headers: {'X-Admin-Key': adminKey},
    });
    assert.equal(okRes.status, 200);
    const summary = (await okRes.json()) as {
      totalOrganizations: number;
      activatedOrganizations: number;
      activationRatePct: number;
      medianTimeToFirstRetrievalSeconds: number | null;
      recentOrganizations: Array<{orgId: string; firstRetrievalAt: string | null; timeToFirstRetrievalSeconds: number | null}>;
    };
    assert.ok(summary.totalOrganizations >= 1);
    assert.ok(summary.activatedOrganizations >= 1);
    assert.ok(summary.activationRatePct > 0);
    assert.ok(typeof summary.medianTimeToFirstRetrievalSeconds === 'number');
    const found = summary.recentOrganizations.find((item) => item.orgId === orgId);
    assert.ok(found, 'Expected created partner org in activation summary');
    assert.equal(found?.firstRetrievalAt, firstAt);
    assert.equal(found?.timeToFirstRetrievalSeconds, 120);
  });
});
