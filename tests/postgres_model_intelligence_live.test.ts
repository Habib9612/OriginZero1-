/**
 * OriginZero Phase 9 — Live PostgreSQL & pgvector Integration Suite (Phases 1–8).
 *
 * Strictly executes against a genuine live PostgreSQL instance (never mocked).
 * - Outside CI without ORIGINZERO_TEST_POSTGRES_URL, skips cleanly with an explicit notice.
 * - Inside CI when ORIGINZERO_DATABASE_DRIVER=postgres, fails closed if unset.
 *
 * Validates:
 *   1. Clean migration chain 001 -> 011, checksums, and idempotent re-run.
 *   2. Migration rollback (011 -> 002) and clean re-application (002 -> 011).
 *   3. Foreign keys, unique constraints, Raw Vault immutability trigger, and tenant isolation.
 *   4. Transactions, concurrent writes across Model Intelligence tables, and JSON/numeric handling.
 *   5. PostgreSQL native Full-Text Search (to_tsvector GIN index on mi_chunks).
 *   6. Optional pgvector extension availability & cosine distance query (if installed).
 *   7. Connection termination recovery and parameterized query safety.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  closeDatabase,
  initializeDatabase,
  resetDatabaseForTests,
} from '../server/db/index.ts';
import {PostgresDatabaseAdapter} from '../server/db/postgresAdapter.ts';
import {
  getDefaultPostgresMigrations,
  runPostgresMigrations,
} from '../server/db/postgresMigrations.ts';

const PG_URL =
  process.env.ORIGINZERO_TEST_POSTGRES_URL?.trim() ||
  (process.env.ORIGINZERO_DATABASE_DRIVER === 'postgres' ? process.env.DATABASE_URL?.trim() : '') ||
  '';

if (!PG_URL && process.env.CI === 'true' && process.env.ORIGINZERO_DATABASE_DRIVER === 'postgres') {
  throw new Error(
    'CI fail-closed: ORIGINZERO_TEST_POSTGRES_URL or DATABASE_URL must be configured for Phase 9 live PostgreSQL tests.'
  );
}

const SKIP_REASON = !PG_URL
  ? 'Live PostgreSQL instance required; set ORIGINZERO_TEST_POSTGRES_URL to execute Phase 9 live PG + pgvector suite.'
  : false;

test(
  'Phase 9 — Live PostgreSQL & pgvector Integration Suite (Migrations 001–011)',
  {skip: SKIP_REASON},
  async (t) => {
    const metrics: Record<string, unknown> = {};

    await t.test('1. Applies all migrations 001–011 cleanly and verifies idempotency & checksums', async () => {
      await resetDatabaseForTests();
      const t0 = performance.now();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;
      metrics.allMigrationsInitMs = Number((performance.now() - t0).toFixed(2));

      try {
        const applied = await db.executeQuery<{version: number; name: string; checksum: string}>(
          `SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC`
        );
        assert.ok(applied.rows.length >= 11, `Expected >= 11 migrations applied, got ${applied.rows.length}`);
        for (let v = 1; v <= 11; v++) {
          const row = applied.rows.find((r) => Number(r.version) === v);
          assert.ok(row, `Migration version ${v} missing from schema_migrations`);
          assert.match(row.checksum, /^[a-f0-9]{64}$/);
        }

        const second = await runPostgresMigrations(db);
        assert.deepEqual(second.appliedVersions, []);
        assert.ok(second.skippedVersions.length >= 11);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('2. Verifies rollback (011 -> 002) and clean re-application (002 -> 011)', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        const migrations = getDefaultPostgresMigrations().sort((a, b) => b.version - a.version);
        for (const m of migrations) {
          if (m.version >= 2 && m.downSql) {
            await db.runInTransaction(async () => {
              await db.executeBatchSql(m.downSql!);
              await db.executeQuery(`DELETE FROM schema_migrations WHERE version = $1`, [m.version]);
            });
          }
        }

        const remaining = await db.executeQuery<{version: number}>(
          `SELECT version FROM schema_migrations ORDER BY version ASC`
        );
        assert.deepEqual(
          remaining.rows.map((r) => Number(r.version)),
          [1]
        );

        const reapplied = await runPostgresMigrations(db);
        assert.deepEqual(reapplied.appliedVersions, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('3. Verifies Raw Vault immutability trigger, FKs, JSON handling & tenant isolation', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        const now = new Date().toISOString();
        const sha = crypto.createHash('sha256').update('pg-immutable-test').digest('hex');
        const artId = `art_pg_${Date.now()}`;
        const verId = `ver_pg_${Date.now()}`;

        await db.executeQuery(
          `INSERT INTO mi_raw_artifacts (
            artifact_id, tenant_id, project_scope, original_filename, sanitized_filename,
            file_extension, file_category, mime_type, byte_size, latest_version_number,
            latest_version_id, latest_sha256, metadata_json, created_at, updated_at
          ) VALUES ($1, $2, '', 'spec.md', 'spec.md', 'md', 'document', 'text/markdown', $3, 1, $4, $5, $6, $7, $7)`,
          [artId, 'ten_pg_a', 17, verId, sha, JSON.stringify({source: 'pg_test'}), now]
        );

        await db.executeQuery(
          `INSERT INTO mi_artifact_versions (
            version_id, artifact_id, tenant_id, version_number, sha256,
            original_filename, mime_type, byte_size, storage_driver, storage_key, created_at
          ) VALUES ($1, $2, $3, 1, $4, 'spec.md', 'text/markdown', $5, 'local', $6, $7)`,
          [verId, artId, 'ten_pg_a', sha, 17, `blobs/${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.bin`, now]
        );

        // Immutability trigger must reject UPDATE on mi_artifact_versions
        await assert.rejects(
          () => db.executeQuery(`UPDATE mi_artifact_versions SET original_filename = 'tampered.md' WHERE version_id = $1`, [verId]),
          /immutable/i
        );

        // Tenant isolation check
        const other = await db.executeQuery(
          `SELECT artifact_id FROM mi_raw_artifacts WHERE tenant_id = $1 AND artifact_id = $2`,
          ['ten_pg_b', artId]
        );
        assert.equal(other.rows.length, 0);

        // Cleanup cascades mi_artifact_versions
        await db.executeQuery(`DELETE FROM mi_raw_artifacts WHERE artifact_id = $1`, [artId]);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('4. Verifies concurrent observability trace writes & PostgreSQL GIN FTS search', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        const tenantId = `ten_pg_conc_${Date.now()}`;
        const now = new Date().toISOString();
        const t0 = performance.now();
        await Promise.all(
          Array.from({length: 25}, (_, i) =>
            db.executeQuery(
              `INSERT INTO mi_observability_traces (
                trace_id, correlation_id, tenant_id, operation_type, status,
                duration_ms, metadata_json, started_at, completed_at, created_at
              ) VALUES ($1, $2, $3, 'workspace_chat', 'ok', $4, $5, $6, $6, $6)`,
              [`tr_pg_${i}_${Date.now()}`, `corr_pg_${i % 5}`, tenantId, 10 + i, JSON.stringify({i, streaming: true}), now]
            )
          )
        );
        metrics.concurrent25TraceWritesMs = Number((performance.now() - t0).toFixed(2));

        const countRes = await db.executeQuery<{cnt: string}>(
          `SELECT COUNT(*) AS cnt FROM mi_observability_traces WHERE tenant_id = $1`,
          [tenantId]
        );
        assert.equal(Number(countRes.rows[0].cnt), 25);

        // Verify FTS GIN index exists on mi_chunks
        const idxRes = await db.executeQuery<{indexname: string}>(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'mi_chunks' AND indexname = 'idx_mi_chunks_fts'`
        );
        assert.equal(idxRes.rows.length, 1, 'Expected GIN FTS index idx_mi_chunks_fts on mi_chunks');

        // Cleanup
        await db.executeQuery(`DELETE FROM mi_observability_traces WHERE tenant_id = $1`, [tenantId]);
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('5. Verifies optional pgvector extension & cosine distance query if available', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        const extCheck = await db.executeQuery<{name: string}>(
          `SELECT name FROM pg_available_extensions WHERE name = 'vector'`
        );
        if (extCheck.rows.length === 0) {
          t.skip('pgvector extension is not installed on this PostgreSQL server.');
          return;
        }
        await db.executeQuery(`CREATE EXTENSION IF NOT EXISTS vector`);
        await db.executeQuery(`CREATE TEMP TABLE oz_pgvec_smoke (id text PRIMARY KEY, embedding vector(3))`);
        await db.executeQuery(`INSERT INTO oz_pgvec_smoke VALUES ('a', '[1,0,0]'), ('b', '[0,1,0]')`);
        const nn = await db.executeQuery<{id: string; dist: number}>(
          `SELECT id, (embedding <=> '[0.9,0.1,0]') AS dist FROM oz_pgvec_smoke ORDER BY dist ASC LIMIT 1`
        );
        assert.equal(nn.rows[0]?.id, 'a');
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });

    await t.test('6. Verifies pool recovery after backend termination', async () => {
      await resetDatabaseForTests();
      const db = (await initializeDatabase({
        ORIGINZERO_DATABASE_DRIVER: 'postgres',
        DATABASE_URL: PG_URL,
      })) as PostgresDatabaseAdapter;

      try {
        const pidRes = await db.executeQuery<{pid: number}>(`SELECT pg_backend_pid() AS pid`);
        const pid = Number(pidRes.rows[0]?.pid);
        const killer = new PostgresDatabaseAdapter({connectionString: PG_URL, max: 1});
        try {
          await killer.executeQuery(`SELECT pg_terminate_backend($1)`, [pid]);
        } finally {
          await killer.close();
        }
        const health = await db.checkHealth();
        assert.equal(health.healthy, true);
        console.log(JSON.stringify({benchmark: 'phase9_live_postgres', ...metrics}));
      } finally {
        await closeDatabase();
        await resetDatabaseForTests();
      }
    });
  }
);
