import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {ConfigurationError} from '../server/config/errors.ts';
import {migrateSqliteToPostgres} from '../server/db/migrationUtility.ts';
import {PersistentDatabase} from '../server/db/persistentDb.ts';
import {
  closeDatabase,
  getActiveDatabaseDriver,
  getDatabase,
  initializeDatabase,
  resetDatabaseForTests,
  resolveDatabaseDriver,
  validateDatabaseConfig,
} from '../server/db/index.ts';
import {
  buildPostgresPoolConfig,
  PostgresDatabaseAdapter,
  sanitizeDbError,
  type PostgresClientLike,
  type PostgresPoolLike,
  type PostgresQueryResult,
} from '../server/db/postgresAdapter.ts';
import {
  computeMigrationChecksum,
  runPostgresMigrations,
} from '../server/db/postgresMigrations.ts';
import {
  getGhostFieldHistoryAsync,
  ingestRetrievalIntoGhostFieldsAsync,
  readGhostFieldsForUrlAsync,
} from '../server/memory/ghostFieldStore.ts';

interface RecordedQuery {
  sql: string;
  params: unknown[] | undefined;
  viaClient: boolean;
}

class MockPostgresHarness implements PostgresPoolLike {
  totalCount = 1;
  idleCount = 1;
  waitingCount = 0;
  queries: RecordedQuery[] = [];
  closed = false;
  clientReleasedCount = 0;
  failHealth = false;
  failSqlMatch: RegExp | null = null;
  handler?: (sql: string, params?: unknown[]) => PostgresQueryResult | Promise<PostgresQueryResult>;

  private runQuery(sql: string, params: unknown[] | undefined, viaClient: boolean): Promise<PostgresQueryResult> {
    this.queries.push({sql, params, viaClient});
    if (this.failSqlMatch && this.failSqlMatch.test(sql)) {
      return Promise.reject(
        new Error('Connection error postgres://oz_admin:SuperSecretPass99@10.0.0.5:5432/originzero')
      );
    }
    if (this.failHealth && /SELECT\s+1\s+AS\s+alive/i.test(sql)) {
      return Promise.reject(new Error('ECONNREFUSED password=DbSecretValue123'));
    }
    if (this.handler) {
      return Promise.resolve(this.handler(sql, params));
    }
    if (/SELECT\s+1\s+AS\s+alive/i.test(sql)) {
      return Promise.resolve({rows: [{alive: 1}], rowCount: 1});
    }
    return Promise.resolve({rows: [], rowCount: 0});
  }

  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<PostgresQueryResult<T>> {
    return this.runQuery(sql, params, false) as Promise<PostgresQueryResult<T>>;
  }

  async connect(): Promise<PostgresClientLike> {
    return {
      query: <T = Record<string, any>>(sql: string, params?: unknown[]) =>
        this.runQuery(sql, params, true) as Promise<PostgresQueryResult<T>>,
      release: () => {
        this.clientReleasedCount += 1;
      },
    };
  }

  async end(): Promise<void> {
    this.closed = true;
  }

  on(): unknown {
    return this;
  }
}

test('Driver resolution & config validation defaults to sqlite and enforces fail-closed rules', () => {
  assert.equal(resolveDatabaseDriver({}), 'sqlite');
  assert.equal(resolveDatabaseDriver({NODE_ENV: 'production'}), 'sqlite');
  assert.equal(resolveDatabaseDriver({ORIGINZERO_DATABASE_DRIVER: 'SQLITE'}), 'sqlite');
  assert.equal(resolveDatabaseDriver({ORIGINZERO_DATABASE_DRIVER: 'Postgres'}), 'postgres');

  assert.throws(
    () => resolveDatabaseDriver({ORIGINZERO_DATABASE_DRIVER: 'mysql'}),
    (err: unknown) => err instanceof ConfigurationError && /must be "sqlite" or "postgres"/i.test(err.message)
  );

  // Missing postgres host/url
  assert.throws(
    () => validateDatabaseConfig({ORIGINZERO_DATABASE_DRIVER: 'postgres'}),
    (err: unknown) => err instanceof ConfigurationError && /set DATABASE_URL or SQL_HOST/i.test(err.message)
  );

  // Missing postgres db/user when using SQL_HOST
  assert.throws(
    () => validateDatabaseConfig({ORIGINZERO_DATABASE_DRIVER: 'postgres', SQL_HOST: '127.0.0.1'}),
    (err: unknown) => err instanceof ConfigurationError && /SQL_DB_NAME and SQL_USER/i.test(err.message)
  );

  // Missing password in production without DATABASE_URL
  assert.throws(
    () =>
      validateDatabaseConfig({
        NODE_ENV: 'production',
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        SQL_HOST: '/cloudsql/proj:us-central1:oz-pg',
        SQL_DB_NAME: 'originzero',
        SQL_USER: 'oz_app',
      }),
    (err: unknown) => err instanceof ConfigurationError && /SQL_PASSWORD/i.test(err.message)
  );

  // Invalid DATABASE_URL scheme
  assert.throws(
    () =>
      validateDatabaseConfig({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: 'sqlite://local.db',
      }),
    (err: unknown) => err instanceof ConfigurationError && /postgres:\/\//i.test(err.message)
  );

  // Invalid pool size
  assert.throws(
    () =>
      validateDatabaseConfig({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/originzero',
        PG_MAX_POOL_SIZE: '999',
      }),
    (err: unknown) => err instanceof ConfigurationError && /PG_MAX_POOL_SIZE/i.test(err.message)
  );

  // Valid Cloud SQL config
  const valid = validateDatabaseConfig({
    NODE_ENV: 'production',
    ORIGINZERO_DATABASE_DRIVER: 'postgres',
    SQL_HOST: '/cloudsql/originzero-prod:us-central1:main-db',
    SQL_DB_NAME: 'originzero',
    SQL_USER: 'oz_user',
    SQL_PASSWORD: 'super-secure-password',
    PGSSLMODE: 'require',
    PG_MAX_POOL_SIZE: '20',
  });
  assert.equal(valid.driver, 'postgres');
  assert.equal(valid.maxConnections, 20);
  assert.deepEqual(valid.ssl, {rejectUnauthorized: false});
});

test('Cloud SQL pool config strips port for Unix sockets & sanitizeDbError masks secrets', () => {
  const unixCfg = buildPostgresPoolConfig(
    {},
    {
      SQL_HOST: '/cloudsql/my-proj:us-east1:oz-inst',
      SQL_PORT: '5432',
      SQL_DB_NAME: 'originzero',
      SQL_USER: 'oz',
      SQL_PASSWORD: 'secret',
      PGSSLMODE: 'verify-full',
      PG_MAX_POOL_SIZE: '12',
      PG_STATEMENT_TIMEOUT_MS: '10000',
    }
  );
  assert.equal(unixCfg.host, '/cloudsql/my-proj:us-east1:oz-inst');
  assert.equal(unixCfg.port, undefined, 'Unix socket connections must not bind a TCP port');
  assert.deepEqual(unixCfg.ssl, {rejectUnauthorized: true});
  assert.equal(unixCfg.max, 12);
  assert.equal(unixCfg.statement_timeout, 10000);

  const rawErr = new Error(
    'Failed connecting postgresql://admin:TopSecret123@db.internal:5432/oz password=AnotherSecret pwd=Hidden'
  );
  const sanitized = sanitizeDbError(rawErr);
  assert.ok(!sanitized.message.includes('TopSecret123'), 'Must scrub URL password');
  assert.ok(!sanitized.message.includes('AnotherSecret'), 'Must scrub password=');
  assert.ok(!sanitized.message.includes('Hidden'), 'Must scrub pwd=');
  assert.ok(sanitized.message.includes('***'));
});

test('PostgresDatabaseAdapter executes transactions, savepoints, parameterized SQL, and sanitized health checks', async () => {
  const pool = new MockPostgresHarness();
  const adapter = new PostgresDatabaseAdapter(
    {connectionString: 'postgres://oz:pw@localhost:5432/oz'},
    pool
  );

  // Health check healthy
  const okHealth = await adapter.checkHealth();
  assert.equal(okHealth.healthy, true);
  assert.equal(okHealth.driver, 'postgres');

  // Health check sanitized failure
  pool.failHealth = true;
  const badHealth = await adapter.checkHealth();
  assert.equal(badHealth.healthy, false);
  assert.equal(badHealth.driver, 'postgres');
  assert.ok(String(badHealth.details?.error).includes('***'));
  assert.ok(!String(badHealth.details?.error).includes('DbSecretValue123'));
  pool.failHealth = false;

  // Nested transaction with savepoints and parameterized SQL
  pool.queries = [];
  await adapter.runInTransaction(async () => {
    await adapter.createUser({
      id: 'usr_1',
      email: 'Founder@OriginZero.dev',
      name: 'Founder',
      passwordHash: 'scrypt:abc',
    });
    await adapter.runInTransaction(async () => {
      await adapter.upsertOrganizationMember('org_1', 'usr_1', 'owner');
    });
  });

  const sqlSequence = pool.queries.map((q) => q.sql.trim().split(/\s+/)[0]);
  assert.equal(sqlSequence[0], 'BEGIN');
  assert.equal(sqlSequence[1], 'INSERT');
  assert.equal(sqlSequence[2], 'SAVEPOINT');
  assert.equal(sqlSequence[3], 'INSERT');
  assert.equal(sqlSequence[4], 'RELEASE');
  assert.equal(sqlSequence[5], 'COMMIT');
  assert.ok(pool.queries.every((q) => q.viaClient), 'All queries inside transaction must share bound client');
  assert.equal(pool.clientReleasedCount, 1);

  // Rollback on inner/outer error
  pool.queries = [];
  pool.failSqlMatch = /INSERT INTO beta_feedback/;
  await assert.rejects(
    () =>
      adapter.runInTransaction(async () => {
        await adapter.saveBetaFeedback({
          feedbackId: 'fb_1',
          category: 'bug',
          message: 'Oops',
        });
      }),
    (err: unknown) => err instanceof Error && !err.message.includes('SuperSecretPass99')
  );
  assert.ok(pool.queries.some((q) => q.sql === 'ROLLBACK'));
  assert.equal(pool.clientReleasedCount, 2);
  pool.failSqlMatch = null;

  // Nested savepoint rollback leaves outer transaction recoverable
  pool.queries = [];
  await adapter.runInTransaction(async () => {
    await adapter.saveWaitlist({
      email: 'alice@example.com',
      workload: 'agents',
      volume: '1m',
      submittedAt: '2026-12-14T00:00:00Z',
    });
    try {
      await adapter.runInTransaction(async () => {
        pool.failSqlMatch = /INSERT INTO beta_feedback/;
        await adapter.saveBetaFeedback({feedbackId: 'fb_2', category: 'ux', message: 'fail inner'});
      });
    } catch {
      // Expected inner failure caught
    } finally {
      pool.failSqlMatch = null;
    }
  });
  assert.ok(pool.queries.some((q) => /^ROLLBACK TO SAVEPOINT oz_sp_1$/.test(q.sql)));
  assert.ok(pool.queries.some((q) => q.sql === 'COMMIT'));

  // Parameterized query check + BigInt coercion + GHOST project isolation query shape
  pool.queries = [];
  pool.handler = (sql) => {
    if (/FROM website_intelligence_profiles/.test(sql)) {
      return {rows: [{hostname: 'docs.rs', last_updated_at: '1734150000000'}], rowCount: 1};
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM retrieval_history/.test(sql)) {
      return {rows: [{cnt: '3'}], rowCount: 1};
    }
    if (/FROM retrieval_history/.test(sql)) {
      return {
        rows: [
          {
            request_id: 'req_1',
            trace_id: 'tr_1',
            project_id: 'proj_a',
            api_key_id: 'key_1',
            hostname: 'docs.rs',
            url: 'https://docs.rs/',
            policy: 'balanced',
            http_status: 200,
            result_status: 'success',
            error_code: null,
            error_message: null,
            layer: 'L1_FAST',
            cache_status: 'HIT',
            latency_ms: 42,
            quality_score: 95,
            retry_count: 0,
            browser_executed: 0,
            failed: 0,
            cost_units: 0.5,
            estimated_cost_per_1k: '$0.50',
            timestamp: '2026-12-14T01:00:00Z',
          },
        ],
        rowCount: 1,
      };
    }
    return {rows: [], rowCount: 0};
  };

  const profile = await adapter.getIntelligenceProfile('docs.rs');
  assert.equal(typeof profile.last_updated_at, 'number');
  assert.equal(profile.last_updated_at, 1734150000000);

  const historyPage = await adapter.queryRetrievalHistory({
    tenantId: 'org_1',
    projectId: 'proj_a',
    domain: 'docs.rs',
  });
  assert.equal(historyPage.total, 3);
  assert.equal(historyPage.items.length, 1);
  assert.equal(historyPage.items[0].failed, false);

  await adapter.saveBenchmarkRun(
    {
      runId: 'run_1',
      tenantId: 'org_1',
      projectId: 'proj_a',
      createdAt: '2026-12-14T00:00:00Z',
      suiteId: 'core',
      policy: 'balanced',
      totalCases: 1,
      passedCases: 1,
      failedCases: 0,
      avgLatencyMs: 25,
      avgQualityScore: 98,
      p50LatencyMs: 25,
      p95LatencyMs: 25,
      summaryJson: '{}',
    },
    [
      {
        caseId: 'case_1',
        url: 'https://example.com',
        category: 'docs',
        testType: 'live',
        shouldSucceed: true,
        expectedOutcomeMatched: true,
        outcomeClassification: 'pass',
        success: true,
        httpStatus: 200,
        errorCategory: null,
        retryCount: 0,
        layer: 'L1_FAST',
        cacheStatus: 'MISS',
        latencyMs: 25,
        qualityScore: 98,
        error: null,
        markdownPreview: '# Example',
      },
    ]
  );
  const benchInsert = pool.queries.find((q) => /INSERT INTO benchmark_results/.test(q.sql));
  assert.ok(benchInsert, 'Must insert benchmark_results');
  assert.equal(benchInsert.params?.length, 18, 'benchmark_results must include all 18 columns');

  await adapter.close();
  assert.equal(pool.closed, true);
});

test('runPostgresMigrations uses single-arg multi-statement DDL in transaction, enforces checksums, and is idempotent', async () => {
  const pool = new MockPostgresHarness();
  const appliedRows: Array<{version: number; name: string; checksum: string}> = [];

  pool.handler = (sql, params) => {
    if (/SELECT version, name, checksum FROM schema_migrations/i.test(sql)) {
      return {rows: [...appliedRows], rowCount: appliedRows.length};
    }
    if (/INSERT INTO schema_migrations/i.test(sql) && params) {
      appliedRows.push({
        version: Number(params[0]),
        name: String(params[1]),
        checksum: String(params[2]),
      });
      return {rows: [], rowCount: 1};
    }
    return {rows: [], rowCount: 0};
  };

  const adapter = new PostgresDatabaseAdapter(
    {connectionString: 'postgres://oz:pw@localhost:5432/oz'},
    pool
  );

  // Use real schema migration #1 + custom migration #2
  const m1Sql = fs.readFileSync(path.resolve(process.cwd(), 'server', 'db', 'postgresSchema.sql'), 'utf8');
  const m2Sql = 'CREATE INDEX IF NOT EXISTS idx_test_extra ON waitlist_submissions (submitted_at);';
  const migrations = [
    {version: 2, name: '002_extra_index', sql: m2Sql},
    {version: 1, name: '001_initial_originzero_schema', sql: m1Sql},
  ];

  // First run applies 1 then 2 (ascending order)
  const firstRun = await runPostgresMigrations(adapter, migrations);
  assert.deepEqual(firstRun.appliedVersions, [1, 2]);
  assert.deepEqual(firstRun.skippedVersions, []);

  // Verify DDL queries passed undefined params (simple-query protocol so Postgres allows multiple statements)
  const schemaQuery = pool.queries.find((q) => q.sql.includes('CREATE TABLE IF NOT EXISTS api_keys'));
  assert.ok(schemaQuery, 'Migration 1 DDL must run');
  assert.equal(schemaQuery.viaClient, true, 'Migration DDL must run inside transaction client');
  assert.equal(
    schemaQuery.params,
    undefined,
    'Multi-statement DDL must call client.query(sql) without params array'
  );

  // Second run is idempotent and skips both
  const secondRun = await runPostgresMigrations(adapter, migrations);
  assert.deepEqual(secondRun.appliedVersions, []);
  assert.deepEqual(secondRun.skippedVersions, [1, 2]);

  // Tampered checksum throws ConfigurationError (refuses destructive re-run)
  await assert.rejects(
    () =>
      runPostgresMigrations(adapter, [
        {version: 1, name: '001_initial_originzero_schema', sql: `${m1Sql}\nDROP TABLE users;`},
      ]),
    (err: unknown) => err instanceof ConfigurationError && /checksum mismatch/i.test(err.message)
  );

  // Ensure checksum stability
  assert.equal(computeMigrationChecksum('SELECT 1;'), computeMigrationChecksum('  SELECT 1;  '));
});

test('initializeDatabase fails closed when Postgres is unreachable (zero silent SQLite fallback) and succeeds with healthy pool', async () => {
  await resetDatabaseForTests();
  try {
    const unreachablePool = new MockPostgresHarness();
    unreachablePool.failHealth = true;

    await assert.rejects(
      () =>
        initializeDatabase(
          {
            ORIGINZERO_DATABASE_DRIVER: 'postgres',
            DATABASE_URL: 'postgres://oz:secret@localhost:5432/oz',
          },
          {
            postgresAdapterFactory: (cfg) => new PostgresDatabaseAdapter(cfg, unreachablePool),
          }
        ),
      (err: unknown) =>
        err instanceof ConfigurationError &&
        /fail-closed, no SQLite fallback/i.test(err.message) &&
        !err.message.includes('DbSecretValue123')
    );
    assert.equal(unreachablePool.closed, true, 'Failed adapter pool must be closed cleanly');
    assert.equal(getActiveDatabaseDriver(), 'sqlite', 'Must never switch to broken postgres adapter');

    // Now test healthy startup with migrations
    const healthyPool = new MockPostgresHarness();
    const applied: Array<{version: number; name: string; checksum: string}> = [];
    healthyPool.handler = (sql, params) => {
      if (/SELECT 1 AS alive/i.test(sql)) return {rows: [{alive: 1}], rowCount: 1};
      if (/SELECT version, name, checksum FROM schema_migrations/i.test(sql)) {
        return {rows: [...applied], rowCount: applied.length};
      }
      if (/INSERT INTO schema_migrations/i.test(sql) && params) {
        applied.push({version: Number(params[0]), name: String(params[1]), checksum: String(params[2])});
        return {rows: [], rowCount: 1};
      }
      return {rows: [], rowCount: 0};
    };

    const db = await initializeDatabase(
      {
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: 'postgres://oz:secret@localhost:5432/oz',
      },
      {
        postgresAdapterFactory: (cfg) => new PostgresDatabaseAdapter(cfg, healthyPool),
      }
    );
    assert.equal(db.driver, 'postgres');
    assert.equal(getActiveDatabaseDriver(), 'postgres');
    assert.equal(getDatabase().driver, 'postgres');

    // Also confirm async GHOST memory helpers route through Postgres adapter
    const ghostIngest = await ingestRetrievalIntoGhostFieldsAsync({
      tenantId: 'org_pg',
      projectId: 'proj_pg',
      url: 'https://example.com/pricing',
      hostname: 'example.com',
      title: 'OriginZero Pricing',
      markdown: '# OriginZero Pricing\nStarter plan $0',
      qualityScore: 90,
      sourceLayer: 'L1_FAST',
      requestId: 'req_pg_1',
    });
    assert.ok(ghostIngest.written >= 1);
    const ghostRows = await readGhostFieldsForUrlAsync('org_pg', 'https://example.com/pricing', {
      projectId: 'proj_pg',
    });
    assert.deepEqual(ghostRows, []);
    const ghostHist = await getGhostFieldHistoryAsync('org_pg', 'fld_1', 10, {projectId: 'proj_pg'});
    assert.deepEqual(ghostHist, []);

    await closeDatabase();
    assert.equal(healthyPool.closed, true);
  } finally {
    await resetDatabaseForTests();
  }
});

test('GHOST field store has zero duplicate DatabaseSync connections and shares PersistentDatabase', () => {
  const ghostStoreSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'server', 'memory', 'ghostFieldStore.ts'),
    'utf8'
  );
  assert.ok(!/DatabaseSync/.test(ghostStoreSrc), 'ghostFieldStore.ts must not instantiate DatabaseSync');
  assert.ok(!/node:sqlite/.test(ghostStoreSrc), 'ghostFieldStore.ts must not import node:sqlite directly');
});

test(
  'Live PostgreSQL Integration (requires ORIGINZERO_TEST_POSTGRES_URL)',
  {skip: !process.env.ORIGINZERO_TEST_POSTGRES_URL},
  async () => {
    await resetDatabaseForTests();
    const url = process.env.ORIGINZERO_TEST_POSTGRES_URL!;
    const db = (await initializeDatabase({
      ORIGINZERO_DATABASE_DRIVER: 'postgres',
      DATABASE_URL: url,
    })) as PostgresDatabaseAdapter;

    try {
      const health = await db.checkHealth();
      assert.equal(health.healthy, true);

      const testEmail = `e3_it_${Date.now()}@originzero.io`;
      const userId = `usr_it_${Date.now()}`;
      const orgId = `org_it_${Date.now()}`;

      await db.runInTransaction(async () => {
        await db.createUser({
          id: userId,
          email: testEmail,
          name: 'E3 Integration User',
          passwordHash: 'scrypt:test',
        });
        await db.createOrganizationWithOwner({
          orgId,
          name: 'E3 Integration Org',
          slug: `e3-it-${Date.now()}`,
          ownerUserId: userId,
        });
      });

      const fetched = await db.getUserByEmail(testEmail);
      assert.ok(fetched);
      assert.equal(fetched.id, userId);

      // Cleanup test records
      await db.executeQuery(`DELETE FROM organization_members WHERE org_id = $1`, [orgId]);
      await db.executeQuery(`DELETE FROM organizations WHERE org_id = $1`, [orgId]);
      await db.executeQuery(`DELETE FROM users WHERE id = $1`, [userId]);
    } finally {
      await closeDatabase();
      await resetDatabaseForTests();
    }
  }
);

test('migrateSqliteToPostgres executes topological batches, handles simulated crash/resume idempotently, resets BIGSERIAL sequences, and preserves source SQLite hash', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-pg-migrate-unit-'));
  const sqlitePath = path.join(tmpDir, 'source.db');

  try {
    const srcDb = new PersistentDatabase(sqlitePath);
    srcDb.createUser({
      id: 'usr_mig_1',
      email: 'migrate@originzero.test',
      name: 'Migrator',
      passwordHash: 'scrypt:mig',
      emailVerified: true,
    });
    srcDb.createOrganizationWithOwner({
      orgId: 'org_mig_1',
      name: 'Migrate Org',
      slug: 'migrate-org',
      ownerUserId: 'usr_mig_1',
    });
    srcDb.createProject({
      projectId: 'proj_mig_1',
      orgId: 'org_mig_1',
      name: 'Migrate Project',
      environment: 'production',
      createdByUserId: 'usr_mig_1',
    });
    srcDb.saveWaitlist({
      email: 'waitlist1@originzero.test',
      workload: 'rag',
      volume: '1m',
      submittedAt: '2026-12-14T01:00:00Z',
    });
    srcDb.saveIntelligenceProfile({
      hostname: 'docs.originzero.test',
      recommendedTier: 'L1_FAST',
      requiresBrowser: false,
      knownFeedUrl: null,
      avgQualityScore: 92,
      avgLatencyMs: 38,
      successCount: 4,
      failureCount: 0,
      lastStatus: 200,
      lastUpdatedAt: 1734150000000,
    });
    srcDb.close();

    const hashBefore = crypto.createHash('sha256').update(fs.readFileSync(sqlitePath)).digest('hex');

    // Stateful in-memory mock PostgreSQL storage keyed by table & PK
    const pgStore = new Map<string, Map<string, Record<string, unknown>>>();
    const schemaApplied: Array<{version: number; name: string; checksum: string}> = [];
    const setvalCalls: Array<{table: string; col: string; val: number; isCalled: boolean}> = [];

    const pool = new MockPostgresHarness();
    pool.handler = (sql, params) => {
      if (/SELECT version, name, checksum FROM schema_migrations/i.test(sql)) {
        return {rows: [...schemaApplied], rowCount: schemaApplied.length};
      }
      if (/INSERT INTO schema_migrations/i.test(sql) && params) {
        schemaApplied.push({
          version: Number(params[0]),
          name: String(params[1]),
          checksum: String(params[2]),
        });
        return {rows: [], rowCount: 1};
      }
      const insertMatch = sql.match(/^INSERT INTO ([a-z_]+) \(([^)]+)\) VALUES .+ ON CONFLICT DO NOTHING;$/is);
      if (insertMatch && params) {
        const table = insertMatch[1];
        const cols = insertMatch[2].split(',').map((c) => c.trim());
        const tableMap = pgStore.get(table) ?? new Map<string, Record<string, unknown>>();
        pgStore.set(table, tableMap);
        for (let i = 0; i < params.length; i += cols.length) {
          const row: Record<string, unknown> = {};
          cols.forEach((c, idx) => {
            let val = params[i + idx];
            // Simulate pg int8 returning string for BIGINT / BIGSERIAL columns
            if (
              (table === 'waitlist_submissions' && c === 'id') ||
              (table === 'website_intelligence_profiles' && c === 'last_updated_at') ||
              (table === 'benchmark_results' && c === 'result_id')
            ) {
              val = val === null || val === undefined ? null : String(val);
            }
            row[c] = val;
          });
          const pkKey = String(row[cols[0]] ?? i);
          if (!tableMap.has(pkKey)) {
            tableMap.set(pkKey, row);
          }
        }
        return {rows: [], rowCount: 0};
      }
      const maxMatch = sql.match(/^SELECT MAX\(([^)]+)\) AS max_val FROM ([a-z_]+)$/i);
      if (maxMatch) {
        const col = maxMatch[1];
        const tbl = maxMatch[2];
        const rows = Array.from(pgStore.get(tbl)?.values() ?? []);
        const maxVal = rows.reduce((m, r) => Math.max(m, Number(r[col] ?? 0)), 0);
        return {rows: [{max_val: maxVal > 0 ? String(maxVal) : null}], rowCount: 1};
      }
      if (/SELECT setval\(pg_get_serial_sequence\(\$1, \$2\), \$3, true\)/i.test(sql) && params) {
        setvalCalls.push({table: String(params[0]), col: String(params[1]), val: Number(params[2]), isCalled: true});
        return {rows: [{setval: String(params[2])}], rowCount: 1};
      }
      if (/SELECT setval\(pg_get_serial_sequence\(\$1, \$2\), 1, false\)/i.test(sql) && params) {
        setvalCalls.push({table: String(params[0]), col: String(params[1]), val: 1, isCalled: false});
        return {rows: [{setval: '1'}], rowCount: 1};
      }
      const selectAllMatch = sql.match(/^SELECT \* FROM ([a-z_]+)$/i);
      if (selectAllMatch) {
        const tbl = selectAllMatch[1];
        const rows = Array.from(pgStore.get(tbl)?.values() ?? []);
        return {rows, rowCount: rows.length};
      }
      return {rows: [], rowCount: 0};
    };

    const adapter = new PostgresDatabaseAdapter(
      {connectionString: 'postgres://oz:pw@localhost:5432/oz'},
      pool
    );

    // 1. Simulate interruption mid-migration after 'projects'
    await assert.rejects(
      () => migrateSqliteToPostgres(sqlitePath, adapter, {batchSize: 2, stopAfterTable: 'projects'}),
      /Simulated migration interruption after table "projects"/
    );
    assert.equal(pgStore.get('users')?.size, 1);
    assert.equal(pgStore.get('projects')?.size, 1);

    // 2. Resume idempotently -> finishes remaining tables without duplicating existing rows
    const summary = await migrateSqliteToPostgres(sqlitePath, adapter, {batchSize: 2});
    assert.equal(summary.success, true, `Unexpected errors: ${summary.errors.join('; ')}`);
    assert.equal(summary.tablesProcessed, 26);
    assert.equal(summary.tableDetails.users.sourceCount, 1);
    assert.equal(summary.tableDetails.users.targetCount, 1);
    assert.equal(summary.tableDetails.users.checksumMatch, true);
    assert.equal(summary.tableDetails.website_intelligence_profiles.checksumMatch, true);
    assert.equal(summary.tableDetails.waitlist_submissions.checksumMatch, true);

    assert.ok(
      setvalCalls.some((c) => c.table === 'waitlist_submissions' && c.col === 'id' && c.val >= 1 && c.isCalled),
      'waitlist_submissions BIGSERIAL sequence must be reset'
    );
    assert.ok(
      setvalCalls.some((c) => c.table === 'benchmark_results' && c.col === 'result_id' && c.isCalled === false),
      'empty benchmark_results BIGSERIAL sequence must reset safely'
    );

    const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(sqlitePath)).digest('hex');
    assert.equal(hashAfter, hashBefore, 'Source SQLite database bytes must remain untouched');
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});
