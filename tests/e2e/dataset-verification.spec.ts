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

test('Phase 12 Dataset Verification E2E: capabilities, SPDX enforcement, badge criteria, and UI panels', async ({
  page,
  request,
}) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p12-e2e-'));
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
        ORIGINZERO_SESSION_SECRET: 'e2e-p12-secret-0123456789abcdef',
        ORIGINZERO_DATASET_FRESHNESS: 'true',
        ORIGINZERO_LICENSE_TRACKING: 'true',
        ORIGINZERO_VERIFIED_DATASETS: 'true',
        ORIGINZERO_DATASET_LINEAGE_ENABLED: 'true',
        ORIGINZERO_VAULT_ROOT: path.join(tmpDir, 'vault'),
        ORIGINZERO_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      },
      stdio: 'pipe',
    });

    await waitForHealth(baseUrl);

    // 1. Capabilities endpoint exposes all three Phase 12 flags
    const capsRes = await request.get(`${baseUrl}/api/studio/capabilities`);
    expect(capsRes.ok()).toBeTruthy();
    const caps = await capsRes.json();
    expect(caps.datasetFreshness).toBe(true);
    expect(caps.licenseTracking).toBe(true);
    expect(caps.verifiedDatasets).toBe(true);

    // 2. Register user, verify email in SQLite, mint API key, apply dataset tables
    const email = `e2e-p12-${Date.now()}@originzero.test`;
    const regRes = await request.post(`${baseUrl}/api/auth/register`, {
      data: {
        name: 'Phase 12 E2E',
        email,
        password: 'TestPassword123!',
        productIntent: 'models',
      },
    });
    expect(regRes.ok()).toBeTruthy();
    const regJson = await regRes.json();

    const setCookieHeader = regRes.headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value.split(';')[0])
      .join('; ');

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    db.prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE email = ?').run(
      new Date().toISOString(),
      email
    );
    const mig010 = fs.readFileSync(
      path.resolve(process.cwd(), 'server/db/migrations/010_model_intelligence_training_studio.up.sql'),
      'utf8'
    );
    db.exec(mig010);
    db.close();

    const keyRes = await request.post(`${baseUrl}/api/keys`, {
      headers: {
        ...(setCookieHeader ? { Cookie: setCookieHeader } : {}),
        ...(regJson.csrfToken ? { 'X-CSRF-Token': regJson.csrfToken } : {}),
      },
      data: { label: 'P12 E2E Key' },
    });
    expect(keyRes.ok()).toBeTruthy();
    const keyJson = await keyRes.json();
    const apiKey = keyJson.apiKey || keyJson.key?.rawKey || keyJson.rawKey;
    const authHeaders = { Authorization: `Bearer ${apiKey}` };

    // 3. Create dataset & seed 1 approved record with full provenance + unknown license
    const dsRes = await request.post(`${baseUrl}/api/model-intelligence/datasets`, {
      headers: authHeaders,
      data: {
        name: 'E2E Verified Dataset',
        description: 'Phase 12 Playwright verification',
        datasetType: 'qa',
      },
    });
    expect(dsRes.status()).toBe(201);
    const { dataset } = await dsRes.json();

    const now = new Date().toISOString();
    const dbSeed = new DatabaseSync(dbPath);
    // DatasetStore creates columns automatically via ensureSqliteDatasetColumns on POST /datasets above
    dbSeed
      .prepare(
        `INSERT INTO mi_dataset_versions (version_id, dataset_id, tenant_id, version_number, record_count, manifest_json, created_at)
         VALUES (?, ?, ?, 1, 1, '{}', ?)`
      )
      .run('ver_p12_e2e', dataset.datasetId, dataset.tenantId, now);
    dbSeed
      .prepare(
        `INSERT INTO mi_dataset_records (
          record_id, dataset_id, version_id, tenant_id, external_id, prompt, completion, context,
          source_metadata_json, quality_scores_json, validation_status, generation_source,
          source_url, retrieved_at, content_hash, source_license, license_source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'space', ?, ?, ?, NULL, 'unknown', ?, ?)`
      )
      .run(
        'rec_p12_e2e',
        dataset.datasetId,
        'ver_p12_e2e',
        dataset.tenantId,
        'ext_p12_1',
        'How does OriginZero track freshness?',
        'By combining fact deltas, 2x watch cadence, and 90-day age windows.',
        null,
        JSON.stringify({
          artifactId: 'art_p12',
          artifactVersionId: 'av_p12',
          spaceId: 'spc_p12',
          blockIds: [],
          chunkIds: [],
          governanceState: 'INCLUDED',
          isRedacted: false,
          isTrainingBlocked: false,
          sourceFilename: 'freshness.md',
          sourceUrl: 'https://docs.originzero.ai/freshness',
          retrievedAt: now,
          contentHash: 'sha256_p12_hash',
        }),
        JSON.stringify({ overallScore: 95, explanation: ['seed'] }),
        'https://docs.originzero.ai/freshness',
        now,
        'sha256_p12_hash',
        now,
        now
      );
    dbSeed.close();

    // 4. Reject invalid SPDX license ID and verify dataset is not yet verified due to unknown license
    const badLic = await request.patch(
      `${baseUrl}/api/model-intelligence/datasets/${dataset.datasetId}/records/rec_p12_e2e`,
      {
        headers: authHeaders,
        data: { sourceLicense: 'GPL-ish' },
      }
    );
    expect(badLic.status()).toBe(400);

    const verBefore = await request.get(
      `${baseUrl}/api/model-intelligence/datasets/${dataset.datasetId}/verification`,
      { headers: authHeaders }
    );
    expect(verBefore.ok()).toBeTruthy();
    const verBeforeJson = await verBefore.json();
    expect(verBeforeJson.verified).toBe(false);
    expect(verBeforeJson.criteria.licensing.met).toBe(false);

    // 5. Authenticate browser session and navigate to Studio Training section
    const loginRes = await page.request.post(`${baseUrl}/api/auth/login`, {
      data: { email, password: 'TestPassword123!' },
    });
    expect(loginRes.ok()).toBeTruthy();

    await page.goto(`${baseUrl}/studio/training`);
    await expect(page.getByText('E2E Verified Dataset')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('freshness-score-chip')).toContainText('Freshness: 100%');

    // Open dataset detail & inspect Phase 12 panels
    await page.getByText('E2E Verified Dataset').click();
    await expect(page.getByTestId('dataset-verification-panel')).toBeVisible();
    await expect(page.getByTestId('dataset-freshness-panel')).toBeVisible();
    await expect(page.getByTestId('dataset-license-panel')).toBeVisible();
    await expect(page.getByText(/License unknown on 1 record/i)).toBeVisible();

    // Apply SPDX MIT license from dropdown via UI -> earns Verified badge!
    await page.getByLabel('License for ext_p12_1').selectOption('MIT');
    await expect(page.getByTestId('verified-dataset-badge')).toBeVisible({ timeout: 10_000 });

    // Confirm manifest export includes verification block
    const manifestRes = await request.get(
      `${baseUrl}/api/model-intelligence/datasets/${dataset.datasetId}/export?format=manifest`,
      { headers: authHeaders }
    );
    expect(manifestRes.ok()).toBeTruthy();
    const manifestJson = await manifestRes.json();
    expect(manifestJson.verification?.verified).toBe(true);
  } finally {
    if (child) {
      child.kill('SIGTERM');
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
