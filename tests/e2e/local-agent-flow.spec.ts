import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('No free port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy in ${timeoutMs}ms`);
}

test('Local agent MCP flow: Sovereign Mode -> Connect as Agent panel -> test connection -> invoke_model', async ({
  page,
  request,
}) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-local-agent-e2e-'));
  const dbPath = path.join(tmpDir, 'data', 'originzero.db');
  let mockModelServer: http.Server | null = null;
  let child: ChildProcess | null = null;

  try {
    // 1. Start mock local custom_http model server
    let modelCalls = 0;
    mockModelServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        modelCalls += 1;
        const parsed = body ? JSON.parse(body) : {};
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            output: { text: `sovereign-local-reply:${parsed.input ?? ''}` },
          })
        );
      });
    });
    await new Promise<void>((resolve) => mockModelServer!.listen(0, '127.0.0.1', resolve));
    const modelPort = (mockModelServer.address() as { port: number }).port;

    // 2. Spawn OriginZero with Sovereign Mode & Extended MCP Tools enabled
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn('node', [path.resolve(process.cwd(), 'dist-server/server.mjs')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        ORIGINZERO_SESSION_SECRET: 'e2e-local-agent-secret-0123456789abcdef',
        ORIGINZERO_NO_PROVIDER_MODE: 'true',
        ORIGINZERO_MCP_EXTENDED_TOOLS: 'true',
        ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'true',
        ORIGINZERO_VAULT_ROOT: path.join(tmpDir, 'vault'),
        ORIGINZERO_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
      stdio: 'pipe',
    });
    await waitForHealth(baseUrl);

    // 3. Verify studio capabilities expose Phase 11 flags
    const capRes = await request.get(`${baseUrl}/api/studio/capabilities`);
    expect(capRes.ok()).toBeTruthy();
    const caps = await capRes.json();
    expect(caps.noProviderMode).toBe(true);
    expect(caps.mcpExtendedTools).toBe(true);
    expect(Array.isArray(caps.degradedFeatures)).toBe(true);
    expect(caps.degradedFeatures.length).toBeGreaterThan(0);

    // 4. Register user via UI so browser has a valid session cookie on baseUrl
    const email = `e2e-local-agent-${Date.now()}@originzero.test`;
    await page.goto(`${baseUrl}/signup?product=models`);
    await page.locator('#auth-name').fill('Sovereign Tester');
    await page.locator('#auth-org').fill('Sovereign E2E Org');
    await page.locator('#auth-email').fill(email);
    await page.locator('#auth-password').fill('TestPassword123!');
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page).toHaveURL(/\/studio(\/|$)/);

    // 5. Mark test user email_verified=1 in temp DB so POST /api/keys succeeds in production mode
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    db.prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE email = ?').run(
      new Date().toISOString(),
      email
    );
    db.close();

    // Create an API key via authenticated browser context (include CSRF token)
    const meRes = await page.request.get(`${baseUrl}/api/auth/me`);
    expect(meRes.ok(), `GET /api/auth/me failed (${meRes.status()})`).toBeTruthy();
    const meJson = await meRes.json();
    const keyRes = await page.request.post(`${baseUrl}/api/keys`, {
      headers: meJson.csrfToken ? { 'X-CSRF-Token': meJson.csrfToken } : undefined,
      data: { label: 'Sovereign Agent Key' },
    });
    expect(keyRes.ok(), `POST /api/keys failed (${keyRes.status()}): ${await keyRes.text()}`).toBeTruthy();
    const keyJson = await keyRes.json();
    const apiKey = keyJson.apiKey || keyJson.key?.rawKey || keyJson.rawKey;
    expect(typeof apiKey).toBe('string');
    const authHeaders = { Authorization: `Bearer ${apiKey}` };

    // 6. Register and test-connection for local custom_http model
    const modelRes = await request.post(`${baseUrl}/api/model-intelligence/models`, {
      headers: authHeaders,
      data: {
        provider: 'custom_http',
        modelName: 'local-sovereign-1',
        displayName: 'Local Sovereign Model',
        endpointUrl: `http://127.0.0.1:${modelPort}/generate`,
        customHttp: {
          requestTemplate: '{"input": "{{prompt}}"}',
          responsePath: 'output.text',
          method: 'POST',
        },
      },
    });
    expect(modelRes.status()).toBe(201);
    const { model } = await modelRes.json();

    const testModelRes = await request.post(
      `${baseUrl}/api/model-intelligence/models/${model.modelId}/test`,
      { headers: authHeaders }
    );
    expect(testModelRes.ok()).toBeTruthy();

    // 7. Open Models section in UI -> Connect as Agent panel shows configs & test connection succeeds
    const nav = page.getByRole('navigation', { name: 'Model Studio Navigation' });
    await nav.getByRole('button', { name: /^AI Models$/i }).click();
    await expect(page.getByText('Connect as Agent (MCP)')).toBeVisible();
    await page.getByRole('button', { name: 'Ollama Tool-Calling' }).click();
    await expect(page.locator('pre').filter({ hasText: 'ORIGINZERO_MCP_URL' })).toBeVisible();
    await page.getByRole('button', { name: 'LM Studio' }).click();
    await expect(page.locator('pre').filter({ hasText: 'mcpServers' })).toBeVisible();

    await page.locator('#agent-mcp-key').fill(apiKey);
    await page.getByRole('button', { name: /Test agent connection/i }).click();
    await expect(page.getByText('Agent connection verified via get_platform_status.')).toBeVisible();

    // 8. Invoke the local model via MCP and verify response + local server call trace
    const invokeRes = await request.post(`${baseUrl}/mcp`, {
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      data: {
        jsonrpc: '2.0',
        id: 'invoke-e2e',
        method: 'tools/call',
        params: {
          name: 'invoke_model',
          arguments: { modelId: model.modelId, prompt: 'sovereign check' },
        },
      },
    });
    expect(invokeRes.ok()).toBeTruthy();
    const invokeRpc = await invokeRes.json();
    expect(invokeRpc.result?.isError).not.toBe(true);
    const payload = JSON.parse(invokeRpc.result.content[0].text);
    expect(payload.text).toBe('sovereign-local-reply:sovereign check');
    expect(payload.provider).toBe('custom_http');
    expect(modelCalls).toBeGreaterThanOrEqual(2); // 1 test-connection + 1 invoke_model

    // 9. Verify Settings page shows Sovereign Mode badge
    await nav.getByRole('button', { name: /^Settings$/i }).click();
    await expect(page.getByText(/Sovereign Mode — Running with zero external providers/i)).toBeVisible();
  } finally {
    if (child) {
      child.kill('SIGTERM');
    }
    if (mockModelServer) {
      await new Promise<void>((resolve) => mockModelServer!.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
