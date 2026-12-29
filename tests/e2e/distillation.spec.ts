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

test('Distillation E2E: flag on -> mock teacher -> dataset created with pending_review records', async ({
  request,
}) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-distill-e2e-'));
  const dbPath = path.join(tmpDir, 'data', 'originzero.db');
  let teacherServer: http.Server | null = null;
  let child: ChildProcess | null = null;

  try {
    // 1. Start mock teacher server (OpenAI-compatible /v1/chat/completions)
    let callIdx = 0;
    teacherServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        callIdx += 1;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('x-litellm-response-cost', '0.005');
        res.end(
          JSON.stringify({
            id: `chatcmpl-${callIdx}`,
            object: 'chat.completion',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    prompt: `What architectural fact #${callIdx} describes OriginZero?`,
                    completion: `Fact #${callIdx}: OriginZero routes retrievals through GHOST, LITE, EDGE, and LIVE tiers.`,
                  }),
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 25, total_tokens: 65 },
          })
        );
      });
    });
    await new Promise<void>((resolve) => teacherServer!.listen(0, '127.0.0.1', resolve));
    const teacherPort = (teacherServer.address() as { port: number }).port;

    // 2. Spawn OriginZero server with ORIGINZERO_DISTILLATION_ENABLED=true
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn('node', [path.resolve(process.cwd(), 'dist-server/server.mjs')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        ORIGINZERO_SESSION_SECRET: 'e2e-distill-secret-0123456789abcdef',
        ORIGINZERO_DISTILLATION_ENABLED: 'true',
        ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS: 'true',
        ORIGINZERO_VAULT_ROOT: path.join(tmpDir, 'vault'),
        ORIGINZERO_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        LLAMAFACTORY_ENABLED: 'false',
      },
      stdio: 'pipe',
    });

    await waitForHealth(baseUrl);

    // 3. Verify capability flag is exposed
    const capRes = await request.get(`${baseUrl}/api/studio/capabilities`);
    expect(capRes.ok()).toBeTruthy();
    const caps = await capRes.json();
    expect(caps.distillation).toBe(true);

    // 4. Register user & create session
    const email = `e2e-distill-${Date.now()}@originzero.test`;
    const regRes = await request.post(`${baseUrl}/api/auth/register`, {
      data: {
        name: 'Distill E2E',
        email,
        password: 'TestPassword123!',
        productIntent: 'models',
      },
    });
    expect(regRes.ok()).toBeTruthy();
    const regJson = await regRes.json();

    // Extract session cookie explicitly in case Secure flag blocks jar over http://127.0.0.1
    const setCookieHeader = regRes.headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value.split(';')[0])
      .join('; ');

    // Mark ephemeral test user email_verified=1 directly in temp SQLite DB
    // (NODE_ENV=production enforces requireVerifiedEmail on POST /api/keys)
    const { DatabaseSync } = await import('node:sqlite');
    const authDb = new DatabaseSync(dbPath);
    authDb
      .prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE email = ?')
      .run(new Date().toISOString(), email);
    authDb.close();

    // 5. Issue an API key for deterministic header auth
    const keyRes = await request.post(`${baseUrl}/api/keys`, {
      headers: {
        ...(setCookieHeader ? { Cookie: setCookieHeader } : {}),
        ...(regJson.csrfToken ? { 'X-CSRF-Token': regJson.csrfToken } : {}),
      },
      data: { label: 'Distill E2E Key' },
    });
    expect(keyRes.ok(), `POST /api/keys failed (${keyRes.status()}): ${await keyRes.text()}`).toBeTruthy();
    const keyJson = await keyRes.json();
    const apiKey = keyJson.apiKey || keyJson.key?.rawKey || keyJson.rawKey;
    expect(typeof apiKey).toBe('string');
    const authHeaders = { Authorization: `Bearer ${apiKey}` };

    // 6. Register mock teacher model
    const modelRes = await request.post(`${baseUrl}/api/model-intelligence/models`, {
      headers: authHeaders,
      data: {
        provider: 'openai_compatible',
        modelName: 'mock-teacher-v1',
        displayName: 'Mock Teacher',
        endpointUrl: `http://127.0.0.1:${teacherPort}/v1`,
      },
    });
    expect(modelRes.status()).toBe(201);
    const { model } = await modelRes.json();

    // Ensure migration 010 tables exist on the fresh ephemeral SQLite DB (same as tests/distillation.test.ts)
    const mig010Path = path.resolve(
      process.cwd(),
      'server/db/migrations/010_model_intelligence_training_studio.up.sql'
    );
    const migDb = new DatabaseSync(dbPath);
    migDb.exec(fs.readFileSync(mig010Path, 'utf8'));
    migDb.close();

    // 7. Create a source Knowledge Space or dataset via Dataset API + seed 1 approved record directly in SQLite
    const dsRes = await request.post(`${baseUrl}/api/model-intelligence/datasets`, {
      headers: authHeaders,
      data: {
        name: 'Seed Governed Dataset',
        description: 'Seeded for distillation E2E',
        datasetType: 'qa',
      },
    });
    expect(dsRes.status(), `POST /api/model-intelligence/datasets failed (${dsRes.status()}): ${await dsRes.text()}`).toBe(201);
    const { dataset } = await dsRes.json();

    const db = new DatabaseSync(dbPath);
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO mi_dataset_versions (version_id, dataset_id, tenant_id, version_number, record_count, manifest_json, created_at)
       VALUES (?, ?, ?, 1, 1, '{}', ?)`
    ).run('ver_seed_e2e', dataset.datasetId, dataset.tenantId, now);
    db.prepare(
      `INSERT INTO mi_dataset_records (
        record_id, dataset_id, version_id, tenant_id, external_id, prompt, completion, context,
        source_metadata_json, quality_scores_json, validation_status, generation_source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'space', ?, ?)`
    ).run(
      'rec_seed_e2e',
      dataset.datasetId,
      'ver_seed_e2e',
      dataset.tenantId,
      'ext_seed_1',
      'What tiers does OriginZero use?',
      'OriginZero uses GHOST, LITE, EDGE, and LIVE.',
      'OriginZero architecture routes retrievals across GHOST, LITE, EDGE, and LIVE tiers.',
      JSON.stringify({
        artifactId: 'art_seed_1',
        artifactVersionId: 'artv_seed_1',
        spaceId: 'spc_seed_1',
        blockIds: [],
        chunkIds: [],
        governanceState: 'INCLUDED',
        isRedacted: false,
        isTrainingBlocked: false,
        sourceFilename: 'architecture.md',
      }),
      JSON.stringify({ overallScore: 95, explanation: ['seed'] }),
      now,
      now
    );
    db.close();

    // 8. Create distillation job via API (autoTrain mocked/off — no GPU in CI)
    const jobRes = await request.post(`${baseUrl}/api/model-intelligence/distillation/jobs`, {
      headers: authHeaders,
      data: {
        teacherModelId: model.modelId,
        sourceDatasetId: dataset.datasetId,
        taskType: 'instruction',
        targetRecordCount: 2,
        qualityThreshold: 60,
        studentName: 'e2e-student-v1',
        autoTrain: false,
        autoEval: false,
      },
    });
    expect(jobRes.status()).toBe(201);
    const { job: createdJob } = await jobRes.json();
    expect(createdJob.jobId).toBeTruthy();

    // 9. Poll until dataset_ready
    let finalJob = createdJob;
    for (let i = 0; i < 40; i++) {
      const pollRes = await request.get(
        `${baseUrl}/api/model-intelligence/distillation/jobs/${createdJob.jobId}`,
        { headers: authHeaders }
      );
      expect(pollRes.ok()).toBeTruthy();
      const pollJson = await pollRes.json();
      finalJob = pollJson.job;
      if (['dataset_ready', 'completed', 'failed', 'cancelled'].includes(finalJob.status)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    expect(finalJob.status).toBe('dataset_ready');
    expect(finalJob.acceptedCount).toBe(2);
    expect(finalJob.datasetId).toBeTruthy();

    // 10. Confirm created dataset records are strictly pending_review (never auto-approved)
    const recRes = await request.get(
      `${baseUrl}/api/model-intelligence/datasets/${finalJob.datasetId}/records?versionId=${finalJob.datasetVersionId}`,
      { headers: authHeaders }
    );
    expect(recRes.ok()).toBeTruthy();
    const { records } = await recRes.json();
    expect(records.length).toBe(2);
    for (const r of records) {
      expect(r.validationStatus).toBe('pending_review');
    }

    // 11. Comparison endpoint returns honest empty state when evals were not run
    const cmpRes = await request.get(
      `${baseUrl}/api/model-intelligence/distillation/jobs/${createdJob.jobId}/comparison`,
      { headers: authHeaders }
    );
    expect(cmpRes.ok()).toBeTruthy();
    const { comparison } = await cmpRes.json();
    expect(comparison.available).toBe(false);
  } finally {
    if (child) {
      child.kill('SIGTERM');
    }
    if (teacherServer) {
      await new Promise<void>((resolve) => teacherServer!.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
