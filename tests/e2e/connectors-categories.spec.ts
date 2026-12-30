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
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

test('Extended Connectors E2E: cards render grouped by category with license and rate-limit badges', async ({
  page,
  request,
}) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-conn-e2e-'));
  const dbPath = path.join(tmpDir, 'data', 'originzero.db');
  let child: ChildProcess | null = null;

  try {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn('node', [path.resolve(process.cwd(), 'dist-server/server.mjs')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        ORIGINZERO_SESSION_SECRET: 'e2e-connectors-secret-0123456789abcdef',
        ORIGINZERO_CONNECTOR_ARXIV_ENABLED: 'true',
        ORIGINZERO_CONNECTOR_STACK_EXCHANGE_ENABLED: 'true',
        ORIGINZERO_VAULT_ROOT: path.join(tmpDir, 'vault'),
        ORIGINZERO_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
      stdio: 'pipe',
    });

    await waitForHealth(baseUrl);

    const email = `e2e-conn-${Date.now()}@originzero.test`;
    const regRes = await request.post(`${baseUrl}/api/auth/register`, {
      data: {
        name: 'Connectors E2E',
        email,
        password: 'TestPassword123!',
        productIntent: 'models',
      },
    });
    expect(regRes.ok()).toBeTruthy();

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    db.prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE email = ?').run(
      new Date().toISOString(),
      email
    );
    db.close();

    const loginRes = await page.request.post(`${baseUrl}/api/auth/login`, {
      data: { email, password: 'TestPassword123!' },
    });
    expect(loginRes.ok()).toBeTruthy();

    await page.goto(`${baseUrl}/studio/connectors`);

    await expect(page.getByTestId('connector-category-group-research')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('connector-category-group-regulatory')).toBeVisible();
    await expect(page.getByTestId('connector-category-group-community')).toBeVisible();
    await expect(page.getByTestId('connector-category-group-media')).toBeVisible();

    await expect(page.getByTestId('connector-card-arxiv')).toBeVisible();
    await expect(page.getByTestId('connector-license-badge-arxiv')).toContainText(
      'arXiv non-exclusive distribution'
    );
    await expect(page.getByTestId('connector-ratelimit-badge-arxiv')).toContainText('20 rpm');

    await expect(page.getByTestId('connector-card-stack_exchange')).toBeVisible();
    await expect(page.getByTestId('connector-license-badge-stack_exchange')).toContainText('CC BY-SA 4.0');
  } finally {
    if (child) {
      child.kill('SIGTERM');
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
