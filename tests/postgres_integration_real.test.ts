/**
 * OriginZero Phase E.4 — Real PostgreSQL Integration & CI Verification Suite.
 *
 * Strictly executes against a genuine live PostgreSQL instance (never mocked).
 * - Outside CI without ORIGINZERO_TEST_POSTGRES_URL, cleanly skips with an explicit notice.
 * - Inside CI when ORIGINZERO_DATABASE_DRIVER=postgres, fails closed if no PostgreSQL URL is provided.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {ConfigurationError} from '../server/config/errors.ts';
import {processVerifiedBillingWebhookEvent} from '../server/billing/billingService.ts';
import {
  closeDatabase,
  getActiveDatabaseDriver,
  getDatabase,
  initializeDatabase,
  resetDatabaseForTests,
} from '../server/db/index.ts';
import {
  migrateSqliteToPostgres,
  TABLE_INVENTORY,
  TOPOLOGICAL_TABLE_ORDER,
} from '../server/db/migrationUtility.ts';
import {PersistentDatabase} from '../server/db/persistentDb.ts';
import {PostgresDatabaseAdapter} from '../server/db/postgresAdapter.ts';
import {runPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {
  getGhostFieldHistoryAsync,
  ingestRetrievalIntoGhostFieldsAsync,
  readGhostFieldsForUrlAsync,
} from '../server/memory/ghostFieldStore.ts';
import type {DispatchTokenHookPayload} from '../server/security/customerAuth.ts';

const PG_URL =
  process.env.ORIGINZERO_TEST_POSTGRES_URL?.trim() ||
  (process.env.ORIGINZERO_DATABASE_DRIVER === 'postgres' ? process.env.DATABASE_URL?.trim() : '') ||
  '';

if (!PG_URL && process.env.CI === 'true' && process.env.ORIGINZERO_DATABASE_DRIVER === 'postgres') {
  throw new Error(
    'CI fail-closed: ORIGINZERO_TEST_POSTGRES_URL or DATABASE_URL must be configured when running PostgreSQL integration tests in CI.'
  );
}

const SKIP_REASON = !PG_URL
  ? 'Live PostgreSQL instance required; set ORIGINZERO_TEST_POSTGRES_URL (executed automatically in CI postgres-integration job).'
  : false;

function extractCookieValue(setCookieHeader: string | null, cookieName: string): string | null {
  if (!setCookieHeader) return null;
  const parts = setCookieHeader.split(';')[0]?.trim() || '';
  const eqIdx = parts.indexOf('=');
  if (eqIdx <= 0) return null;
  if (parts.slice(0, eqIdx) !== cookieName) return null;
  return `${cookieName}=${parts.slice(eqIdx + 1)}`;
}

async function truncateAllAppTables(adapter: PostgresDatabaseAdapter): Promise<void> {
  const tableList = [...TOPOLOGICAL_TABLE_ORDER].reverse().join(', ');
  await adapter.executeQuery(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
}

function parseMcpResponseBody(rawText: string, contentType: string | null): any {
  if ((contentType || '').includes('text/event-stream')) {
    const dataLines = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    const last = dataLines[dataLines.length - 1];
    return last ? JSON.parse(last) : null;
  }
  return JSON.parse(rawText);
}

test(
  'Real PostgreSQL Integration Suite (Phase E.4)',
  {skip: SKIP_REASON},
  async (t) => {
    const metrics: Record<string, unknown> = {};

    await t.test('1. Driver Initialization, Versioned Migrations & Fail-Closed Guards', async () => {
      await resetDatabaseForTests();

      // Fail closed on unreachable port — must never fall back to SQLite
      await assert.rejects(
        () =>
          initializeDatabase({
            NODE_ENV: 'production',
            ORIGINZERO_DATABASE_DRIVER: 'postgres',
            DATABASE_URL: 'postgresql://originzero:SuperSecretPassword@127.0.0.1:59999/originzero_missing',
            PG_CONNECTION_TIMEOUT_MS: '600',
          }),
        (err: unknown) =>
          err instanceof ConfigurationError &&
          /fail-closed, no SQLite fallback/i.test(err.message) &&
          !err.message.includes('SuperSecretPassword')
      );
      assert.equal(getActiveDatabaseDriver(), 'sqlite');

      // Fail closed on wrong credentials against live Postgres — zero password leak
      const parsedPg = new URL(PG_URL);
      const badCredsUrl = new URL(PG_URL);
      badCredsUrl.password = 'WrongSecretCred_999';
      await assert.rejects(
        () =>
          initializeDatabase({
            NODE_ENV: 'production',
            ORIGINZERO_DATABASE_DRIVER: 'postgres',
            DATABASE_URL: badCredsUrl.toString(),
          }),
        (err: unknown) =>
          err instanceof ConfigurationError &&
          !err.message.includes('WrongSecretCred_999') &&
          Boolean(parsedPg.host)
      );
      assert.equal(getActiveDatabaseDriver(), 'sqlite');

      // Initialize real PostgreSQL database + measure connection & SELECT 1 latency
      const initStart = performance.now();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;
      metrics.connectionAndMigrationInitMs = Number((performance.now() - initStart).toFixed(2));

      assert.equal(db.driver, 'postgres');
      assert.equal(getActiveDatabaseDriver(), 'postgres');
      assert.equal(getDatabase().driver, 'postgres');

      const healthStart = performance.now();
      const health = await db.checkHealth();
      metrics.healthSelect1Ms = Number((performance.now() - healthStart).toFixed(2));
      assert.equal(health.healthy, true);
      assert.equal(health.driver, 'postgres');

      // Verify schema_migrations recorded v1 and re-running migrations is idempotent
      const migRows = await db.executeQuery<{version: number; name: string; checksum: string}>(
        `SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC`
      );
      assert.ok(migRows.rows.length >= 1);
      assert.equal(Number(migRows.rows[0].version), 1);
      assert.equal(migRows.rows[0].name, '001_initial_originzero_schema');
      assert.ok(/^[a-f0-9]{64}$/.test(migRows.rows[0].checksum));

      const secondRun = await runPostgresMigrations(db);
      assert.deepEqual(secondRun.appliedVersions, []);
      assert.ok(secondRun.skippedVersions.includes(1));

      await closeDatabase();
      await resetDatabaseForTests();
    });

    await t.test('2. Live 26-Table Schema, Indexes, Primary Keys & Foreign Key CASCADE/RESTRICT Parity', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        await truncateAllAppTables(db);

        // Verify all 26 application tables + schema_migrations exist in public schema
        const tablesRes = await db.executeQuery<{table_name: string}>(
          `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
        );
        const presentTables = new Set(tablesRes.rows.map((r) => r.table_name));
        assert.ok(presentTables.has('schema_migrations'));
        for (const tbl of TOPOLOGICAL_TABLE_ORDER) {
          assert.ok(presentTables.has(tbl), `Missing PostgreSQL table: ${tbl}`);
        }

        // Verify primary keys match TABLE_INVENTORY
        const pkRes = await db.executeQuery<{table_name: string; column_name: string}>(
          `SELECT tc.table_name, kcu.column_name
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
           WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'
           ORDER BY tc.table_name, kcu.ordinal_position`
        );
        const pkMap = new Map<string, string[]>();
        for (const row of pkRes.rows) {
          const arr = pkMap.get(row.table_name) ?? [];
          arr.push(row.column_name);
          pkMap.set(row.table_name, arr);
        }
        for (const tbl of TOPOLOGICAL_TABLE_ORDER) {
          assert.deepEqual(
            pkMap.get(tbl),
            TABLE_INVENTORY[tbl].primaryKey,
            `Primary key mismatch on PostgreSQL table ${tbl}`
          );
        }

        // Verify critical unique constraints & indexes exist
        const idxRes = await db.executeQuery<{indexname: string}>(
          `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
        );
        const idxNames = new Set(idxRes.rows.map((r) => r.indexname));
        for (const expectedIdx of [
          'idx_users_email',
          'idx_organizations_slug',
          'idx_api_keys_project',
          'idx_customer_sessions_token_hash',
          'idx_retrieval_history_project_ts',
          'idx_ghost_fields_tenant_url',
        ]) {
          assert.ok(idxNames.has(expectedIdx), `Missing PostgreSQL index: ${expectedIdx}`);
        }

        // Test live ON DELETE RESTRICT (users -> organizations) and ON DELETE CASCADE (organizations -> projects -> api_keys)
        await db.createUser({
          id: 'usr_fk_1',
          email: 'fk-owner@originzero.test',
          name: 'FK Owner',
          passwordHash: 'scrypt:fk',
        });
        await db.createOrganizationWithOwner({
          orgId: 'org_fk_1',
          name: 'FK Org',
          slug: 'fk-org',
          ownerUserId: 'usr_fk_1',
        });
        await db.createProject({
          projectId: 'proj_fk_1',
          orgId: 'org_fk_1',
          name: 'FK Project',
          environment: 'production',
          createdByUserId: 'usr_fk_1',
        });
        await db.saveApiKey({
          keyHash: 'hash_fk_1',
          keyId: 'key_fk_1',
          tenantId: 'org_fk_1',
          orgId: 'org_fk_1',
          projectId: 'proj_fk_1',
          userId: 'usr_fk_1',
          label: 'FK Key',
          isAdmin: false,
          concurrencyLimit: 10,
          createdAt: new Date().toISOString(),
        });

        // RESTRICT prevents deleting user while they own an organization
        await assert.rejects(
          () => db.executeQuery(`DELETE FROM users WHERE id = $1`, ['usr_fk_1']),
          /violates foreign key constraint|organizations/i
        );

        // Deleting organization cascades cleanly through organization_members, projects, subscriptions, api_keys
        await db.executeQuery(`DELETE FROM organizations WHERE org_id = $1`, ['org_fk_1']);
        assert.equal(await db.getProject('proj_fk_1'), null);
        assert.equal(await db.getApiKey('hash_fk_1'), null);

        // Benchmark FK CASCADE (benchmark_runs -> benchmark_results)
        const fkBenchIso = new Date().toISOString();
        await db.saveBenchmarkRun(
          {
            runId: 'run_fk_1',
            tenantId: 'org_fk_1',
            projectId: 'proj_fk_1',
            startedAt: fkBenchIso,
            completedAt: fkBenchIso,
            datasetVersion: 'v2.4-verified-100',
            totalUrls: 1,
            successfulRetrievals: 1,
            failedRetrievals: 0,
            timeoutCount: 0,
            successRate: 1,
            avgLatencyMs: 12,
            p50LatencyMs: 12,
            p90LatencyMs: 12,
            p95LatencyMs: 12,
            p99LatencyMs: 12,
          },
          [
            {
              runId: 'run_fk_1',
              itemId: 'ds-fk-1',
              url: 'https://example.com',
              category: 'static_html',
              testType: 'controlled_fixture',
              shouldSucceed: true,
              expectedOutcomeMatched: true,
              outcomeClassification: 'success',
              success: true,
              httpStatus: 200,
              errorCategory: null,
              retryCount: 0,
              layer: 'lite_http',
              cacheStatus: 'MISS',
              latencyMs: 12,
              qualityScore: 95,
              titleExactMatch: true,
              error: null,
            },
          ]
        );
        await db.executeQuery(`DELETE FROM benchmark_runs WHERE run_id = $1`, ['run_fk_1']);
        const orphanBench = await db.executeQuery(`SELECT * FROM benchmark_results WHERE run_id = $1`, ['run_fk_1']);
        assert.equal(orphanBench.rows.length, 0);

        await truncateAllAppTables(db);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('3. Transactions, SAVEPOINTs & AsyncLocalStorage Concurrency Isolation', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        await truncateAllAppTables(db);

        // Outer rollback leaves zero partial state
        await assert.rejects(
          () =>
            db.runInTransaction(async () => {
              await db.saveWaitlist({
                email: 'rollback@originzero.test',
                workload: 'agents',
                volume: '10k',
                submittedAt: new Date().toISOString(),
              });
              throw new Error('Abort outer tx');
            }),
          /Abort outer tx/
        );
        assert.equal((await db.listWaitlist()).length, 0);

        // Nested SAVEPOINT rollback preserves outer commit
        const txStart = performance.now();
        await db.runInTransaction(async () => {
          await db.saveWaitlist({
            email: 'outer-ok@originzero.test',
            workload: 'rag',
            volume: '100k',
            submittedAt: new Date().toISOString(),
          });
          try {
            await db.runInTransaction(async () => {
              await db.saveWaitlist({
                email: 'inner-abort@originzero.test',
                workload: 'rag',
                volume: '100k',
                submittedAt: new Date().toISOString(),
              });
              throw new Error('Abort inner savepoint');
            });
          } catch {
            // Expected inner rollback
          }
        });
        metrics.transactionLatencyMs = Number((performance.now() - txStart).toFixed(2));
        const waitlistAfterSp = await db.listWaitlist();
        assert.equal(waitlistAfterSp.length, 1);
        assert.equal(waitlistAfterSp[0].email, 'outer-ok@originzero.test');

        // Concurrent overlapping AsyncLocalStorage transactions: Tx A rolls back, Tx B commits independently
        const [resA, resB] = await Promise.allSettled([
          db.runInTransaction(async () => {
            await db.createUser({
              id: 'usr_tx_a',
              email: 'tx-a@originzero.test',
              name: 'Tx A',
              passwordHash: 'scrypt:a',
            });
            await new Promise((r) => setTimeout(r, 40));
            throw new Error('Intentional Tx A failure');
          }),
          db.runInTransaction(async () => {
            await new Promise((r) => setTimeout(r, 15));
            await db.createUser({
              id: 'usr_tx_b',
              email: 'tx-b@originzero.test',
              name: 'Tx B',
              passwordHash: 'scrypt:b',
            });
            return 'committed';
          }),
        ]);

        assert.equal(resA.status, 'rejected');
        assert.equal(resB.status, 'fulfilled');
        assert.equal(await db.getUserById('usr_tx_a'), null, 'Tx A must be rolled back');
        assert.ok(await db.getUserById('usr_tx_b'), 'Tx B must remain committed');

        await truncateAllAppTables(db);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('4. Full End-to-End Express API Lifecycle (Auth, SaaS, Billing, Retrieval, SIR, GHOST, Benchmarks, MCP) on PostgreSQL', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;
      await truncateAllAppTables(db);

      const dispatchedTokens: DispatchTokenHookPayload[] = [];
      const webhookSecret = 'whsec_pg_test_secret_0123456789abcdef';
      const adminKey = 'pg-test-admin-key-0123456789abcdef';
      const cfg = loadOriginZeroConfig(
        {
          NODE_ENV: 'production',
          ORIGINZERO_DATABASE_DRIVER: 'postgres',
          DATABASE_URL: PG_URL,
          ORIGINZERO_ADMIN_KEY: adminKey,
          ORIGINZERO_SESSION_SECRET: 'pg-test-session-secret-0123456789abcdef',
          ORIGINZERO_API_SECRET: 'pg-test-api-secret-0123456789abcdef',
          STRIPE_WEBHOOK_SECRET: webhookSecret,
          ORIGINZERO_APP_PUBLIC_URL: 'https://originzero.test',
        },
        ['node', 'server.ts']
      );

      // Local HTTP target fixture for deterministic live retrieval + SIR + GHOST testing
      const targetServer = http.createServer((req, res) => {
        if (req.url === '/pricing') {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            ETag: '"pricing-v1"',
          });
          res.end(`
            <!doctype html>
            <html>
              <head><title>OriginZero Cloud Pricing</title></head>
              <body>
                <article>
                  <h1>OriginZero Cloud Pricing</h1>
                  <p>Starter Tier: $0 per month for up to 10,000 intelligent retrievals across L1, L2, and L3.</p>
                  <p>Pro Tier: $49 per month with Cloud SQL persistence, multi-project isolation, and MCP streaming.</p>
                  <p>Enterprise Tier: Custom SLAs, dedicated Cloud Run concurrency, and Source Intelligence Registry.</p>
                </article>
              </body>
            </html>
          `);
          return;
        }
        res.writeHead(404, {'Content-Type': 'text/plain'});
        res.end('Not found');
      });

      await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
      const targetPort = (targetServer.address() as AddressInfo).port;
      const targetUrl = `http://127.0.0.1:${targetPort}/pricing`;

      const {app} = await createOriginZeroApp({
        config: cfg,
        skipVite: true,
        enableRegistryScheduler: false,
        allowLoopbackForTests: true,
        onDispatchAuthToken: (payload) => dispatchedTokens.push(payload),
      });

      const httpServer = http.createServer(app);
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
      const baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

      try {
        // 4.1 Health endpoints report live PostgreSQL driver
        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const healthJson = (await healthRes.json()) as {status: string; databaseDriver: string};
        assert.equal(healthJson.status, 'ok');
        assert.equal(healthJson.databaseDriver, 'postgres');

        const dbHealthRes = await fetch(`${baseUrl}/api/db/health`, {
          headers: {Authorization: `Bearer ${adminKey}`},
        });
        assert.equal(dbHealthRes.status, 200);
        const dbHealthJson = (await dbHealthRes.json()) as {healthy: boolean; driver: string};
        assert.equal(dbHealthJson.healthy, true);
        assert.equal(dbHealthJson.driver, 'postgres');

        // 4.2 Customer registration, verification token, CSRF enforcement, login & password reset
        const emailA = 'pg-alice@originzero.test';
        const emailB = 'pg-bob@originzero.test';
        const passA1 = 'PgStrongPass!2026A';
        const passA2 = 'PgStrongPass!2026B';

        const regA = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            name: 'Alice Postgres',
            email: emailA,
            password: passA1,
            organizationName: 'Postgres Labs',
          }),
        });
        assert.equal(regA.status, 201);
        let cookieA = extractCookieValue(regA.headers.get('set-cookie'), 'oz_customer_sess')!;
        const regAJson = (await regA.json()) as {
          user: {id: string; emailVerified: boolean};
          organization: {orgId: string};
          csrfToken: string;
        };
        let csrfA = regAJson.csrfToken;
        const orgA = regAJson.organization.orgId;

        const verifyEntryA = dispatchedTokens.find((d) => d.email === emailA && d.purpose === 'email_verification');
        assert.ok(verifyEntryA?.token);
        const verifyResA = await fetch(`${baseUrl}/api/auth/verify-email`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({token: verifyEntryA.token}),
        });
        assert.equal(verifyResA.status, 200);

        // Register & verify Tenant B for cross-tenant isolation assertions
        const regB = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            name: 'Bob Peer',
            email: emailB,
            password: passA1,
            organizationName: 'Peer Labs',
          }),
        });
        assert.equal(regB.status, 201);
        const cookieB = extractCookieValue(regB.headers.get('set-cookie'), 'oz_customer_sess')!;
        const regBJson = (await regB.json()) as {organization: {orgId: string}; csrfToken: string};
        const csrfB = regBJson.csrfToken;
        const verifyEntryB = dispatchedTokens.find((d) => d.email === emailB && d.purpose === 'email_verification');
        assert.ok(verifyEntryB?.token);
        assert.equal(
          (
            await fetch(`${baseUrl}/api/auth/verify-email`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({token: verifyEntryB.token}),
            })
          ).status,
          200
        );

        // CSRF guard rejects cookie mutation without X-CSRF-Token
        const noCsrfRes = await fetch(`${baseUrl}/api/projects`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA},
          body: JSON.stringify({name: 'No CSRF Project', environment: 'production'}),
        });
        assert.equal(noCsrfRes.status, 403);

        // Forgot password + single-use reset invalidates prior session cookieA
        assert.equal(
          (
            await fetch(`${baseUrl}/api/auth/forgot-password`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({email: emailA}),
            })
          ).status,
          200
        );
        const resetEntry = dispatchedTokens.find((d) => d.email === emailA && d.purpose === 'password_reset');
        assert.ok(resetEntry?.token);
        assert.equal(
          (
            await fetch(`${baseUrl}/api/auth/reset-password`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({token: resetEntry.token, password: passA2}),
            })
          ).status,
          200
        );
        assert.equal((await fetch(`${baseUrl}/api/projects`, {headers: {Cookie: cookieA}})).status, 401);

        // Login with rotated password
        const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({email: emailA, password: passA2}),
        });
        assert.equal(loginRes.status, 200);
        cookieA = extractCookieValue(loginRes.headers.get('set-cookie'), 'oz_customer_sess')!;
        const loginJson = (await loginRes.json()) as {csrfToken: string};
        csrfA = loginJson.csrfToken;

        // 4.3 Projects & API Keys (create, mint, list, rename, rotate, revoke, cross-tenant denial)
        const projARes = await fetch(`${baseUrl}/api/projects`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
          body: JSON.stringify({name: 'Alpha Search', environment: 'production'}),
        });
        assert.equal(projARes.status, 201);
        const projA = ((await projARes.json()) as {project: {projectId: string}}).project.projectId;

        const projA2Res = await fetch(`${baseUrl}/api/projects`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
          body: JSON.stringify({name: 'Beta Isolated', environment: 'production'}),
        });
        assert.equal(projA2Res.status, 201);
        const projA2 = ((await projA2Res.json()) as {project: {projectId: string}}).project.projectId;

        const projBRes = await fetch(`${baseUrl}/api/projects`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieB, 'X-CSRF-Token': csrfB},
          body: JSON.stringify({name: 'Peer Project', environment: 'production'}),
        });
        assert.equal(projBRes.status, 201);
        const projB = ((await projBRes.json()) as {project: {projectId: string}}).project.projectId;

        const keyARes = await fetch(`${baseUrl}/api/keys`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
          body: JSON.stringify({label: 'Alpha Key', projectId: projA, environment: 'production'}),
        });
        assert.equal(keyARes.status, 201);
        const keyA = (await keyARes.json()) as {keyId: string; apiKey: string};

        const keyBRes = await fetch(`${baseUrl}/api/keys`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieB, 'X-CSRF-Token': csrfB},
          body: JSON.stringify({label: 'Peer Key', projectId: projB, environment: 'production'}),
        });
        assert.equal(keyBRes.status, 201);
        const keyB = (await keyBRes.json()) as {keyId: string; apiKey: string};

        // Cross-tenant API key binding denied (403)
        const crossBindRes = await fetch(`${baseUrl}/api/keys`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
          body: JSON.stringify({label: 'Illegal Cross Key', projectId: projB}),
        });
        assert.equal(crossBindRes.status, 403);

        // Rename + Rotate + Revoke key
        assert.equal(
          (
            await fetch(`${baseUrl}/api/keys/${keyA.keyId}`, {
              method: 'PATCH',
              headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
              body: JSON.stringify({label: 'Alpha Key Renamed'}),
            })
          ).status,
          200
        );
        const rotRes = await fetch(`${baseUrl}/api/keys/${keyA.keyId}/rotate`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
          body: JSON.stringify({}),
        });
        assert.equal(rotRes.status, 201);
        const rotatedKeyA = (await rotRes.json()) as {keyId: string; apiKey: string};
        assert.ok(rotatedKeyA.apiKey !== keyA.apiKey);

        // Old rotated-out key must be rejected on /api/retrieve (401)
        const oldKeyRetrieve = await fetch(`${baseUrl}/api/retrieve`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Authorization: `Bearer ${keyA.apiKey}`},
          body: JSON.stringify({url: targetUrl}),
        });
        assert.equal(oldKeyRetrieve.status, 401);

        // 4.4 Billing webhook idempotency & summary on PostgreSQL
        const webhookPayload = {
          id: `evt_pg_${Date.now()}`,
          type: 'checkout.session.completed',
          data: {
            object: {
              metadata: {orgId: orgA, planCode: 'PRO'},
              customer: 'cus_pg_1',
              subscription: 'sub_pg_1',
              status: 'active',
            },
          },
        };
        const whFirst = await processVerifiedBillingWebhookEvent(webhookPayload);
        assert.equal(whFirst.processed, true);
        assert.equal(whFirst.planCode, 'PRO');
        const whDup = await processVerifiedBillingWebhookEvent(webhookPayload);
        assert.equal(whDup.processed, false);
        assert.equal(whDup.duplicate, true);

        const billingSummaryRes = await fetch(`${baseUrl}/api/billing/summary`, {
          headers: {Cookie: cookieA},
        });
        assert.equal(billingSummaryRes.status, 200);
        const billingSummary = (await billingSummaryRes.json()) as {subscription: {planCode: string}};
        assert.equal(billingSummary.subscription.planCode, 'PRO');

        // 4.5 Retrieval -> Telemetry, History, Usage, Overview, Intelligence, SIR, GHOST on PostgreSQL
        const retRes = await fetch(`${baseUrl}/api/retrieve`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Authorization: `Bearer ${rotatedKeyA.apiKey}`},
          body: JSON.stringify({url: targetUrl, policy: 'balanced'}),
        });
        assert.equal(retRes.status, 200);
        const retJson = (await retRes.json()) as {requestId: string; status: string; markdown: string};
        assert.ok(retJson.requestId);
        assert.ok(retJson.markdown.includes('OriginZero Cloud Pricing'));

        // Verify persisted rows in PostgreSQL
        const pgHist = await db.queryRetrievalHistory({tenantId: orgA, projectId: projA});
        assert.equal(pgHist.total, 1);
        assert.equal(pgHist.items[0].requestId, retJson.requestId);

        const pgUsage = await db.getUsageStatistics(orgA);
        assert.equal(pgUsage.length, 1);
        assert.equal(pgUsage[0].requestsCount, 1);

        const pgOverview = await db.getOverviewAndAnalytics(orgA, {projectId: projA, days: 7});
        assert.equal(pgOverview.totalRequests, 1);

        const pgIntel = await db.listIntelligenceProfiles();
        assert.ok(pgIntel.length >= 1);

        const sirDomain = await db.listSirDomainProfiles(orgA);
        assert.ok(sirDomain.length >= 1, 'SIR domain profile must persist in PostgreSQL');

        // GHOST Field Memory scoped by project
        const ghostRowsA = await readGhostFieldsForUrlAsync(orgA, targetUrl, {projectId: projA});
        assert.ok(ghostRowsA.length >= 1, 'GHOST fields must persist in PostgreSQL on retrieval');
        const ghostRowsOtherProj = await readGhostFieldsForUrlAsync(orgA, targetUrl, {projectId: projA2});
        assert.equal(ghostRowsOtherProj.length, 0, 'GHOST fields must enforce project isolation');

        // Waitlist & SaaS Console History/Requests endpoints
        assert.equal(
          (
            await fetch(`${baseUrl}/api/waitlist`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({email: 'lead@pg.test', workload: 'agents', volume: '1m'}),
            })
          ).status,
          201
        );
        const listReqsRes = await fetch(`${baseUrl}/api/requests?projectId=${projA}`, {
          headers: {Cookie: cookieA},
        });
        assert.equal(listReqsRes.status, 200);
        const listReqsJson = (await listReqsRes.json()) as {total: number};
        assert.equal(listReqsJson.total, 1);

        const regDomainsRes = await fetch(`${baseUrl}/api/registry/domains`, {
          headers: {Cookie: cookieA},
        });
        assert.equal(regDomainsRes.status, 200);
        const regDomainsJson = (await regDomainsRes.json()) as {domains: Array<{hostname: string}>};
        assert.ok(regDomainsJson.domains.length >= 1);

        // 4.6 Benchmark run & history persisted in PostgreSQL (deterministic local/SSRF-guarded subset, zero external HTTPS)
        const benchRunRes = await fetch(`${baseUrl}/api/benchmarks/run`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Cookie: cookieA, 'X-CSRF-Token': csrfA},
          body: JSON.stringify({projectId: projA, subsetCategories: ['inaccessible']}),
        });
        assert.equal(benchRunRes.status, 201);
        const benchRunJson = (await benchRunRes.json()) as {runId: string; totalUrls: number; projectId: string | null};
        assert.ok(benchRunJson.runId);
        assert.equal(benchRunJson.totalUrls, 5);
        assert.equal(benchRunJson.projectId, projA);

        const benchHistRes = await fetch(`${baseUrl}/api/benchmarks/history?projectId=${projA}`, {
          headers: {Cookie: cookieA},
        });
        assert.equal(benchHistRes.status, 200);
        const benchHistJson = (await benchHistRes.json()) as {runs: Array<{runId: string}>};
        assert.ok(benchHistJson.runs.some((r) => r.runId === benchRunJson.runId));

        // Project isolation: projA2 must not see projA's benchmark run
        const benchOtherProjHist = await fetch(`${baseUrl}/api/benchmarks/history?projectId=${projA2}`, {
          headers: {Cookie: cookieA},
        });
        assert.equal(benchOtherProjHist.status, 200);
        assert.equal(((await benchOtherProjHist.json()) as {runs: unknown[]}).runs.length, 0);

        // Tenant isolation: Tenant A can read run detail (5 results), Tenant B receives 403
        const benchDetailOwn = await fetch(`${baseUrl}/api/benchmarks/run/${encodeURIComponent(benchRunJson.runId)}`, {
          headers: {Cookie: cookieA},
        });
        assert.equal(benchDetailOwn.status, 200);
        const benchDetailJson = (await benchDetailOwn.json()) as {results: unknown[]};
        assert.equal(benchDetailJson.results.length, 5);

        const benchDetailCross = await fetch(`${baseUrl}/api/benchmarks/run/${encodeURIComponent(benchRunJson.runId)}`, {
          headers: {Cookie: cookieB},
        });
        assert.equal(benchDetailCross.status, 403);

        // 4.7 MCP Streamable HTTP endpoint over PostgreSQL (auth, retrieve_url, get_retrieval_trace, cross-tenant block)
        const mcpBadRes = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${keyA.apiKey}`, // revoked/rotated key
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
        });
        assert.equal(mcpBadRes.status, 401);

        const mcpInitRes = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${rotatedKeyA.apiKey}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'pg-mcp-init',
            method: 'initialize',
            params: {
              protocolVersion: '2024-11-05',
              capabilities: {},
              clientInfo: {name: 'pg-test-client', version: '1.0.0'},
            },
          }),
        });
        assert.equal(mcpInitRes.status, 200);
        const mcpSessionId = mcpInitRes.headers.get('mcp-session-id');
        assert.ok(mcpSessionId);

        const mcpTraceRes = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${rotatedKeyA.apiKey}`,
            'mcp-session-id': mcpSessionId,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'pg-mcp-trace',
            method: 'tools/call',
            params: {name: 'get_retrieval_trace', arguments: {request_id: retJson.requestId}},
          }),
        });
        assert.equal(mcpTraceRes.status, 200);
        const mcpTraceJson = parseMcpResponseBody(
          await mcpTraceRes.text(),
          mcpTraceRes.headers.get('content-type')
        );
        assert.equal(mcpTraceJson.result?.isError ?? false, false);

        // Cross-tenant MCP session hijack blocked (403)
        const mcpCrossRes = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${keyB.apiKey}`,
            'mcp-session-id': mcpSessionId,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({jsonrpc: '2.0', id: 'pg-mcp-hijack', method: 'tools/list'}),
        });
        assert.equal(mcpCrossRes.status, 403);

        await truncateAllAppTables(db);
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
        await new Promise<void>((resolve) => targetServer.close(() => resolve()));
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('5. Pool Concurrency, Atomic Counters, GHOST Race Safety, Exhaustion Timeout & Disconnect Recovery', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
        PG_MAX_POOL_SIZE: '8',
      })) as PostgresDatabaseAdapter;

      try {
        await truncateAllAppTables(db);

        // 20 concurrent atomic usage increments -> must sum to exact 20
        const today = '2026-12-14T12:00:00.000Z';
        const batchStart = performance.now();
        await Promise.all(
          Array.from({length: 20}, (_, idx) =>
            db.incrementUsageStatistics({
              tenantId: 'org_conc_1',
              timestamp: today,
              cacheHit: idx % 2 === 0,
              costUnits: 0.5,
              failed: idx % 5 === 0,
            })
          )
        );
        metrics.concurrent20UsageBatchMs = Number((performance.now() - batchStart).toFixed(2));

        const usageRows = await db.getUsageStatistics('org_conc_1');
        assert.equal(usageRows.length, 1);
        assert.equal(usageRows[0].requestsCount, 20);
        assert.equal(usageRows[0].cacheHitsCount, 10);
        assert.equal(usageRows[0].failedCount, 4);
        assert.ok(Math.abs(usageRows[0].costUnitsSum - 10) < 0.001);

        // 15 parallel GHOST field upserts on same unique key -> zero duplicate errors, exact fetchCount=15
        const ghostStart = performance.now();
        await Promise.all(
          Array.from({length: 15}, (_, idx) =>
            ingestRetrievalIntoGhostFieldsAsync({
              tenantId: 'org_conc_1',
              projectId: 'proj_conc_1',
              url: 'https://concurrent.originzero.test/spec',
              hostname: 'concurrent.originzero.test',
              title: 'Concurrent GHOST Spec',
              markdown: '# Concurrent Spec\nLatency guarantee 99ms',
              qualityScore: 95,
              sourceLayer: 'L1_FAST',
              requestId: `req_conc_${idx}`,
            })
          )
        );
        metrics.concurrent15GhostUpsertMs = Number((performance.now() - ghostStart).toFixed(2));

        const fields = await readGhostFieldsForUrlAsync('org_conc_1', 'https://concurrent.originzero.test/spec', {
          projectId: 'proj_conc_1',
        });
        assert.ok(fields.length >= 1);
        const titleField = fields.find((f) => f.fieldName === 'title');
        assert.ok(titleField);
        assert.equal(titleField.fetchCount, 15);
        const hist = await getGhostFieldHistoryAsync('org_conc_1', titleField.fieldId, 10, {
          projectId: 'proj_conc_1',
        });
        assert.ok(hist.length >= 1);

        // Connection drop recovery: terminate backend connection via pg_terminate_backend and confirm pool recovers
        const pidRes = await db.executeQuery<{pid: number}>(`SELECT pg_backend_pid() AS pid`);
        const targetPid = Number(pidRes.rows[0]?.pid);
        assert.ok(targetPid > 0);
        const killerAdapter = new PostgresDatabaseAdapter({connectionString: PG_URL, max: 2});
        try {
          await killerAdapter.executeQuery(`SELECT pg_terminate_backend($1)`, [targetPid]);
        } finally {
          await killerAdapter.close();
        }
        const recoveredHealth = await db.checkHealth();
        assert.equal(recoveredHealth.healthy, true);

        // Pool exhaustion / timeout test on constrained adapter (max: 1, connectionTimeoutMillis: 600)
        const tinyAdapter = new PostgresDatabaseAdapter({
          connectionString: PG_URL,
          max: 1,
          connectionTimeoutMillis: 600,
        });
        try {
          await assert.rejects(async () => {
            await tinyAdapter.runInTransaction(async () => {
              // While single connection is held open, another independent pool.connect() must time out cleanly
              await tinyAdapter.getPool().connect();
            });
          }, /timeout|exceeded/i);
        } finally {
          await tinyAdapter.close();
        }

        const pool = db.getPool();
        metrics.poolStats = {
          totalCount: pool.totalCount,
          idleCount: pool.idleCount,
          waitingCount: pool.waitingCount,
        };

        await truncateAllAppTables(db);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('6. Real SQLite-to-PostgreSQL Data Migration, Crash/Resume Idempotency & SQL Injection Safety', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;
      await truncateAllAppTables(db);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-real-pg-mig-'));
      const sqlitePath = path.join(tmpDir, 'real_source.db');

      try {
        // Seed real SQLite database with multi-table relational data + edge cases (JSON, nulls, injection string, BIGSERIAL rows)
        const src = new PersistentDatabase(sqlitePath);
        const nowIso = '2026-12-14T08:00:00.000Z';
        src.createUser({
          id: 'usr_mig_real_1',
          email: 'mig-real@originzero.test',
          name: "O'Reilly; DROP TABLE users; --",
          passwordHash: 'scrypt:real',
          emailVerified: true,
        });
        src.createOrganizationWithOwner({
          orgId: 'org_mig_real_1',
          name: 'Real Migration Org',
          slug: 'real-mig-org',
          ownerUserId: 'usr_mig_real_1',
        });
        src.createProject({
          projectId: 'proj_mig_real_1',
          orgId: 'org_mig_real_1',
          name: 'Migration Project',
          environment: 'production',
          createdByUserId: 'usr_mig_real_1',
        });
        src.saveApiKey({
          keyHash: 'hash_mig_real_1',
          keyId: 'key_mig_real_1',
          keyPrefix: 'oz_live_mig',
          tenantId: 'org_mig_real_1',
          orgId: 'org_mig_real_1',
          projectId: 'proj_mig_real_1',
          userId: 'usr_mig_real_1',
          environment: 'production',
          label: 'Migrated Production Key',
          isAdmin: false,
          concurrencyLimit: 12,
          createdAt: nowIso,
        });
        src.saveWaitlist({
          email: 'lead1@originzero.test',
          workload: 'agents',
          volume: '1m',
          submittedAt: nowIso,
        });
        src.saveWaitlist({
          email: 'lead2@originzero.test',
          workload: 'rag',
          volume: '10m',
          submittedAt: nowIso,
        });
        src.saveRetrievalHistory({
          requestId: 'req_mig_1',
          traceId: 'tr_mig_1',
          tenantId: 'org_mig_real_1',
          projectId: 'proj_mig_real_1',
          apiKeyId: 'key_mig_real_1',
          hostname: 'example.com',
          url: 'https://example.com/docs',
          policy: 'balanced',
          httpStatus: 200,
          resultStatus: 'success',
          errorCode: null,
          errorMessage: null,
          layer: 'L1_FAST',
          cacheStatus: 'MISS',
          latencyMs: 35,
          qualityScore: 94,
          retryCount: 0,
          browserExecuted: false,
          failed: false,
          timestamp: nowIso,
          costUnits: 0.5,
          estimatedCostPer1k: '$0.50',
          stepsJson: JSON.stringify([{layer: 'L1_FAST', ok: true}]),
          decisionJson: JSON.stringify({reason: 'fast'}),
          markdownPreview: '# Migrated Doc',
          contentType: 'text/markdown',
        });
        src.incrementUsageStatistics({
          tenantId: 'org_mig_real_1',
          timestamp: nowIso,
          cacheHit: false,
          costUnits: 0.5,
          failed: false,
        });
        src.saveIntelligenceProfile({
          hostname: 'example.com',
          recommendedTier: 'L1_FAST',
          requiresBrowser: false,
          knownFeedUrl: null,
          avgQualityScore: 94,
          avgLatencyMs: 35,
          successCount: 1,
          failureCount: 0,
          lastStatus: 200,
          lastUpdatedAt: 1734150000000,
        });
        src.saveBenchmarkRun(
          {
            runId: 'run_mig_1',
            tenantId: 'org_mig_real_1',
            projectId: 'proj_mig_real_1',
            startedAt: nowIso,
            completedAt: nowIso,
            datasetVersion: 'v2.4-verified-100',
            totalUrls: 1,
            successfulRetrievals: 1,
            failedRetrievals: 0,
            timeoutCount: 0,
            successRate: 1,
            avgLatencyMs: 35,
            p50LatencyMs: 35,
            p90LatencyMs: 35,
            p95LatencyMs: 35,
            p99LatencyMs: 35,
          },
          [
            {
              runId: 'run_mig_1',
              itemId: 'ds-mig-1',
              url: 'https://example.com/docs',
              category: 'documentation',
              testType: 'controlled_fixture',
              shouldSucceed: true,
              expectedOutcomeMatched: true,
              outcomeClassification: 'success',
              success: true,
              httpStatus: 200,
              errorCategory: null,
              retryCount: 0,
              layer: 'lite_http',
              cacheStatus: 'MISS',
              latencyMs: 35,
              qualityScore: 94,
              titleExactMatch: true,
              error: null,
            },
          ]
        );
        src.upsertGhostField({
          tenantId: 'org_mig_real_1',
          projectId: 'proj_mig_real_1',
          hostname: 'example.com',
          url: 'https://example.com/docs',
          entityKey: 'example.com/docs',
          fieldName: 'title',
          valueText: 'Migrated Doc',
          valueType: 'string',
          contentHash: 'abc123',
          confidence: 95,
          sourceLayer: 'L1_FAST',
          extractionMethod: 'heading',
          verified: true,
          observedAt: nowIso,
          ttlSeconds: 3600,
          requestId: 'req_mig_1',
        });
        src.close();

        const hashBefore = crypto.createHash('sha256').update(fs.readFileSync(sqlitePath)).digest('hex');

        // 1. Simulate interruption after 'projects'
        await assert.rejects(
          () => migrateSqliteToPostgres(sqlitePath, db, {batchSize: 1, stopAfterTable: 'projects'}),
          /Simulated migration interruption after table "projects"/
        );

        // 2. Resume idempotently -> verifies zero duplicates and exact SHA-256 + counts across all 26 tables
        const migStart = performance.now();
        const summary = await migrateSqliteToPostgres(sqlitePath, db, {batchSize: 2});
        metrics.sqliteToPostgresMigrationMs = Number((performance.now() - migStart).toFixed(2));
        assert.equal(summary.success, true, `Migration checksum/count errors: ${summary.errors.join('; ')}`);
        assert.equal(summary.tablesProcessed, 26);
        assert.equal(summary.tableDetails.users.checksumMatch, true);
        assert.equal(summary.tableDetails.api_keys.checksumMatch, true);
        assert.equal(summary.tableDetails.waitlist_submissions.checksumMatch, true);
        assert.equal(summary.tableDetails.retrieval_history.checksumMatch, true);
        assert.equal(summary.tableDetails.benchmark_results.checksumMatch, true);
        assert.equal(summary.tableDetails.ghost_fields.checksumMatch, true);

        // 3. Verify SQL injection string stored literally & users table intact
        const migUser = await db.getUserById('usr_mig_real_1');
        assert.equal(migUser?.name, "O'Reilly; DROP TABLE users; --");

        // 4. Verify BIGSERIAL sequences advance past migrated IDs without PK collision
        await db.saveWaitlist({
          email: 'post-mig-lead@originzero.test',
          workload: 'search',
          volume: '10k',
          submittedAt: nowIso,
        });
        const waitlistAll = await db.listWaitlist();
        assert.equal(waitlistAll.length, 3);

        await db.saveBenchmarkRun(
          {
            runId: 'run_post_mig_2',
            tenantId: 'org_mig_real_1',
            projectId: 'proj_mig_real_1',
            startedAt: nowIso,
            completedAt: nowIso,
            datasetVersion: 'v2.4-verified-100',
            totalUrls: 1,
            successfulRetrievals: 1,
            failedRetrievals: 0,
            timeoutCount: 0,
            successRate: 1,
            avgLatencyMs: 20,
            p50LatencyMs: 20,
            p90LatencyMs: 20,
            p95LatencyMs: 20,
            p99LatencyMs: 20,
          },
          [
            {
              runId: 'run_post_mig_2',
              itemId: 'ds-post-mig-2',
              url: 'https://example.com/post',
              category: 'documentation',
              testType: 'controlled_fixture',
              shouldSucceed: true,
              expectedOutcomeMatched: true,
              outcomeClassification: 'success',
              success: true,
              httpStatus: 200,
              errorCategory: null,
              retryCount: 0,
              layer: 'lite_http',
              cacheStatus: 'MISS',
              latencyMs: 20,
              qualityScore: 99,
              titleExactMatch: true,
              error: null,
            },
          ]
        );
        const fetchedRun2 = await db.getBenchmarkRun('run_post_mig_2');
        assert.ok(fetchedRun2);
        assert.equal(fetchedRun2.results.length, 1);

        // 5. Source SQLite file bytes strictly unaltered
        const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(sqlitePath)).digest('hex');
        assert.equal(hashAfter, hashBefore);

        await truncateAllAppTables(db);
      } finally {
        fs.rmSync(tmpDir, {recursive: true, force: true});
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    console.info('[Phase E.4 PostgreSQL Measured Metrics]', JSON.stringify(metrics));
  }
);
