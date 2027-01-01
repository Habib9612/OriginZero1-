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

test('Model Studio Connection Wizard (Phase 9): empty state, mocked discovery, custom_http flow, and 375px responsiveness', async ({
  page,
}) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-phase9-wizard-e2e-'));
  let mockModelServer: http.Server | null = null;
  let child: ChildProcess | null = null;

  try {
    mockModelServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ response: `e2e-custom-reply:${body.length}` }));
      });
    });
    await new Promise<void>((resolve) => mockModelServer!.listen(0, '127.0.0.1', resolve));
    const modelPort = (mockModelServer.address() as { port: number }).port;

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn('node', [path.resolve(process.cwd(), 'dist-server/server.mjs')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        ORIGINZERO_SESSION_SECRET: 'e2e-phase9-wizard-secret-0123456789abcdef',
        ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'true',
        ORIGINZERO_MODEL_DISCOVERY: 'false',
        ORIGINZERO_VAULT_ROOT: path.join(tmpDir, 'vault'),
        ORIGINZERO_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
      stdio: 'pipe',
    });
    await waitForHealth(baseUrl);

    // Sign up & enter Model Studio
    const email = `e2e-wizard-${Date.now()}@originzero.test`;
    await page.goto(`${baseUrl}/signup?product=models`);
    await page.locator('#auth-name').fill('Wizard Tester');
    await page.locator('#auth-org').fill('Wizard E2E Org');
    await page.locator('#auth-email').fill(email);
    await page.locator('#auth-password').fill('TestPassword123!');
    await page.getByRole('button', { name: 'Create Account' }).click();
    await expect(page).toHaveURL(/\/studio(\/|$)/);

    const dbPath = path.join(tmpDir, 'data', 'originzero.db');
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA busy_timeout = 10000;');
    db.prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE email = ?').run(
      new Date().toISOString(),
      email
    );
    db.close();

    // Navigate to AI Models
    const nav = page.getByRole('navigation', { name: 'Model Studio Navigation' });
    await nav.getByRole('button', { name: /^AI Models$/i }).click();

    // Empty state copy + Connect a model CTA
    await expect(
      page.getByText(/No models connected yet — scan for local models or add an endpoint/i)
    ).toBeVisible();
    await page.getByRole('button', { name: 'Connect a model' }).click();

    // Step 1: Scan shows disabled/hint when flag is false
    await page.getByRole('button', { name: /Scan for local models/i }).click();
    await expect(
      page.getByText(/Auto-discovery requires OriginZero to run on the same network/i)
    ).toBeVisible();

    // Mocked discovery response check (zero real network probes)
    await page.route('**/api/model-intelligence/models/discover', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          discoveryEnabled: true,
          servers: [
            {
              slug: 'ollama',
              providerId: 'ollama',
              displayName: 'Ollama',
              endpointUrl: 'http://127.0.0.1:11434',
              reachable: true,
              models: [{ id: 'llama3.1:8b' }],
              suggestedAuth: 'none',
            },
          ],
          found: [{ provider: 'ollama', displayName: 'Ollama', endpoint: 'http://127.0.0.1:11434', models: ['llama3.1:8b'] }],
          notFound: ['lmstudio', 'vllm'],
        }),
      });
    });

    await page.getByRole('button', { name: /Scan for local models/i }).click();
    await expect(page.getByText(/Ollama/i).first()).toBeVisible();
    await expect(page.getByText(/llama3\.1:8b/i)).toBeVisible();

    // Switch to manual Custom HTTP flow and complete 3-step test & save
    await page.getByRole('button', { name: /Custom HTTP endpoint/i }).click();
    await page.getByPlaceholder(/my-model/i).fill('e2e-custom-shim');
    await page.getByPlaceholder(/your-model\.example\.com/i).fill(`http://127.0.0.1:${modelPort}/predict`);
    await page.getByLabel('Authentication header').selectOption('none');
    await page.getByRole('button', { name: /Test & connect/i }).click();

    await expect(page.getByText(/Connection passed in/i)).toBeVisible();
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.getByText('e2e-custom-shim').first()).toBeVisible();

    // Verify 375px mobile viewport has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole('button', { name: 'Connect model' }).click();
    await page.getByRole('button', { name: /Configure manually/i }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  } finally {
    if (child) child.kill('SIGTERM');
    if (mockModelServer) {
      await new Promise<void>((resolve) => mockModelServer!.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
