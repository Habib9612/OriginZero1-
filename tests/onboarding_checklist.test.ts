import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {PersistentDatabase} from '../server/db/persistentDb.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {OnboardingStore} from '../server/model-intelligence/onboarding/onboardingStore.ts';
import {createOnboardingRouter} from '../server/model-intelligence/onboarding/routes.ts';
import {applySqliteVaultSchema} from '../server/model-intelligence/vault/vaultStore.ts';
import {applySqliteSpacesSchema} from '../server/model-intelligence/spaces/spacesStore.ts';
import {applySqliteRetrievalSchema} from '../server/model-intelligence/retrieval/retrievalStore.ts';

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-onboarding-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = new PersistentDatabase(dbPath);
  const raw = db.getSqliteConnection();
  applySqliteVaultSchema(raw);
  applySqliteSpacesSchema(raw);
  applySqliteRetrievalSchema(raw);
  return {
    db,
    raw,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, {recursive: true, force: true});
    },
  };
}

test('Onboarding migration 028 is registered in postgresMigrations with tenant_onboarding schema', () => {
  const migrations = getDefaultPostgresMigrations();
  const entry = migrations.find((m) => m.name === '028_onboarding_state');
  assert.ok(entry, 'Expected 028_onboarding_state migration to be registered');
  assert.equal(entry.version, 28);
  assert.match(entry.sql, /CREATE TABLE IF NOT EXISTS tenant_onboarding/i);
  assert.match(entry.sql, /PRIMARY KEY\s*\(\s*tenant_id\s*,\s*item_key\s*\)/i);
  assert.match(entry.downSql ?? '', /DROP TABLE IF EXISTS tenant_onboarding/i);
});

test('OnboardingStore auto-detects completions idempotently and retains them after deletion', async () => {
  const {db, raw, cleanup} = createTempDb();
  try {
    const store = new OnboardingStore({sqliteDb: db});
    const now = new Date().toISOString();

    // Empty tenant starts completely incomplete and not dismissed
    const initial = await store.getOnboardingState('org_a');
    assert.equal(initial.dismissed, false);
    assert.equal(initial.allComplete, false);
    assert.equal(initial.completedCount, 0);
    assert.equal(initial.totalCount, 5);

    // Revoked key and deleted vault doc should NOT trigger completion
    raw
      .prepare(
        `INSERT INTO api_keys (key_hash, tenant_id, label, is_admin, is_revoked, created_at)
         VALUES (?, ?, ?, 0, 1, ?)`
      )
      .run('hash_revoked', 'org_a', 'Old key', now);
    raw
      .prepare(
        `INSERT INTO mi_raw_artifacts (
           artifact_id, tenant_id, original_filename, sanitized_filename,
           file_extension, file_category, mime_type, byte_size, latest_version_id,
           latest_sha256, status, created_at, updated_at
         ) VALUES (?, ?, 'old.pdf', 'old.pdf', 'pdf', 'document', 'application/pdf', 100, 'v1', 'sha_del', 'deleted', ?, ?)`
      )
      .run('art_deleted', 'org_a', now, now);

    const afterIgnored = await store.getOnboardingState('org_a');
    assert.equal(afterIgnored.completedCount, 0);

    // Add real proof rows for all 5 steps
    raw
      .prepare(
        `INSERT INTO api_keys (key_hash, tenant_id, label, is_admin, is_revoked, created_at)
         VALUES (?, ?, ?, 0, 0, ?)`
      )
      .run('hash_active', 'org_a', 'Primary key', now);
    raw
      .prepare(
        `INSERT INTO retrieval_history (
           request_id, trace_id, tenant_id, hostname, layer, cache_status,
           latency_ms, quality_score, retry_count, browser_executed, failed, timestamp
         ) VALUES (?, ?, ?, 'example.com', 'lite_http', 'miss', 120, 90, 0, 0, 0, ?)`
      )
      .run('req_1', 'tr_1', 'org_a', now);
    raw
      .prepare(
        `INSERT INTO mi_raw_artifacts (
           artifact_id, tenant_id, original_filename, sanitized_filename,
           file_extension, file_category, mime_type, byte_size, latest_version_id,
           latest_sha256, status, created_at, updated_at
         ) VALUES (?, ?, 'guide.pdf', 'guide.pdf', 'pdf', 'document', 'application/pdf', 200, 'v1', 'sha_act', 'active', ?, ?)`
      )
      .run('art_1', 'org_a', now, now);
    raw
      .prepare(
        `INSERT INTO mi_knowledge_spaces (
           space_id, tenant_id, name, status, created_at, updated_at
         ) VALUES (?, ?, 'Docs', 'active', ?, ?)`
      )
      .run('sp_1', 'org_a', now, now);
    raw
      .prepare(
        `INSERT INTO mi_retrieval_runs (
           retrieval_id, tenant_id, actor_type, actor_id, query_text, query_normalized,
           mode_requested, mode_used, created_at
         ) VALUES (?, ?, 'user', 'u_1', 'hello', 'hello', 'hybrid', 'hybrid', ?)`
      )
      .run('ret_1', 'org_a', now);

    const completed = await store.getOnboardingState('org_a');
    assert.equal(completed.completedCount, 5);
    assert.equal(completed.allComplete, true);
    const firstCompletedAt = new Map(completed.items.map((i) => [i.key, i.completedAt]));

    // Delete all source rows; completions must stay persisted with original timestamps
    raw.prepare('DELETE FROM api_keys WHERE tenant_id = ?').run('org_a');
    raw.prepare('DELETE FROM retrieval_history WHERE tenant_id = ?').run('org_a');
    raw.prepare('DELETE FROM mi_raw_artifacts WHERE tenant_id = ?').run('org_a');
    raw.prepare('DELETE FROM mi_knowledge_spaces WHERE tenant_id = ?').run('org_a');
    raw.prepare('DELETE FROM mi_retrieval_runs WHERE tenant_id = ?').run('org_a');

    const persisted = await store.getOnboardingState('org_a');
    assert.equal(persisted.completedCount, 5);
    assert.equal(persisted.allComplete, true);
    for (const item of persisted.items) {
      assert.equal(item.completed, true);
      assert.equal(item.completedAt, firstCompletedAt.get(item.key));
    }

    // Tenant B remains completely isolated
    const tenantB = await store.getOnboardingState('org_b');
    assert.equal(tenantB.completedCount, 0);
    assert.equal(tenantB.dismissed, false);

    // Dismissing org_b persists even while incomplete and does not affect org_a
    const dismissedRes = await store.dismissOnboarding('org_b');
    assert.equal(dismissedRes.ok, true);
    assert.equal(dismissedRes.dismissed, true);

    const tenantBAfter = await store.getOnboardingState('org_b');
    assert.equal(tenantBAfter.dismissed, true);
    assert.equal(tenantBAfter.completedCount, 0);

    const tenantAAfter = await store.getOnboardingState('org_a');
    assert.equal(tenantAAfter.dismissed, false);
  } finally {
    cleanup();
  }
});

test('Onboarding router enforces tenant auth, returns JSON states, and invokes rate limiter', async () => {
  const {db, cleanup} = createTempDb();
  let mutateHits = 0;
  let readHits = 0;

  const app = express();
  app.use(express.json());
  // Simulated tenant auth middleware driven by test header
  app.use('/api/model-intelligence', (req, _res, next) => {
    const tid = req.get('x-test-tenant');
    if (tid) {
      (req as any).tenant = {tenantId: tid, authMode: 'session'};
    }
    next();
  });
  app.use(
    '/api/model-intelligence',
    createOnboardingRouter(new OnboardingStore({sqliteDb: db}), {
      beforeRead: (_req, _res, next) => {
        readHits += 1;
        next();
      },
      beforeMutate: (_req, _res, next) => {
        mutateHits += 1;
        next();
      },
    })
  );

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}/api/model-intelligence`;

    // Unauthenticated call returns 401 JSON
    const unauth = await fetch(`${base}/onboarding`);
    assert.equal(unauth.status, 401);
    const unauthJson = await unauth.json();
    assert.equal(unauthJson.code, 'AUTH_REQUIRED');

    readHits = 0;

    // Authenticated GET works and runs read guard
    const getRes = await fetch(`${base}/onboarding`, {
      headers: {'x-test-tenant': 'org_http_1'},
    });
    assert.equal(getRes.status, 200);
    const state = await getRes.json();
    assert.equal(state.dismissed, false);
    assert.equal(state.totalCount, 5);
    assert.equal(readHits, 1);

    // Authenticated POST dismiss works, runs rate limiter, and persists
    const dismissRes = await fetch(`${base}/onboarding/dismiss`, {
      method: 'POST',
      headers: {'x-test-tenant': 'org_http_1'},
    });
    assert.equal(dismissRes.status, 200);
    const dismissJson = await dismissRes.json();
    assert.equal(dismissJson.dismissed, true);
    assert.equal(mutateHits, 1);

    const afterDismiss = await (
      await fetch(`${base}/onboarding`, {headers: {'x-test-tenant': 'org_http_1'}})
    ).json();
    assert.equal(afterDismiss.dismissed, true);
  } finally {
    server.close();
    cleanup();
  }
});
