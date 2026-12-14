/**
 * Versioned PostgreSQL Schema Migration Runner for OriginZero.
 *
 * Uses a `schema_migrations` tracking table with SHA-256 checksum verification
 * and transactional DDL execution. Never executes destructive drops or silent
 * schema mutations automatically.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ConfigurationError} from '../config/errors.ts';
import type {PostgresDatabaseAdapter} from './postgresAdapter.ts';

export interface PostgresMigrationDefinition {
  version: number;
  name: string;
  sql: string;
}

export interface PostgresMigrationRunResult {
  appliedVersions: number[];
  skippedVersions: number[];
  totalMigrations: number;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function loadDefaultPostgresSchemaSql(): string {
  const candidates = [
    path.resolve(process.cwd(), 'server', 'db', 'postgresSchema.sql'),
    path.resolve(__dirname, 'postgresSchema.sql'),
    path.resolve(__dirname, '..', 'server', 'db', 'postgresSchema.sql'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  throw new ConfigurationError(
    'PostgreSQL migration startup failed: server/db/postgresSchema.sql could not be located.'
  );
}

export function getDefaultPostgresMigrations(): PostgresMigrationDefinition[] {
  return [
    {
      version: 1,
      name: '001_initial_originzero_schema',
      sql: loadDefaultPostgresSchemaSql(),
    },
  ];
}

export function computeMigrationChecksum(sql: string): string {
  return crypto.createHash('sha256').update(sql.trim(), 'utf8').digest('hex');
}

export async function runPostgresMigrations(
  adapter: PostgresDatabaseAdapter,
  migrations: PostgresMigrationDefinition[] = getDefaultPostgresMigrations()
): Promise<PostgresMigrationRunResult> {
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  const pool = adapter.getPool();

  // Ensure schema_migrations tracking table exists first
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const appliedRes = await pool.query<{version: number; name: string; checksum: string}>(
    `SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC`
  );
  const appliedByVersion = new Map<number, {name: string; checksum: string}>();
  for (const row of appliedRes.rows) {
    appliedByVersion.set(Number(row.version), {
      name: String(row.name),
      checksum: String(row.checksum),
    });
  }

  const appliedVersions: number[] = [];
  const skippedVersions: number[] = [];

  for (const migration of ordered) {
    const checksum = computeMigrationChecksum(migration.sql);
    const existing = appliedByVersion.get(migration.version);
    if (existing) {
      if (existing.checksum !== checksum) {
        throw new ConfigurationError(
          `PostgreSQL migration checksum mismatch at version ${migration.version} (${migration.name}). Refusing destructive auto-migration.`
        );
      }
      skippedVersions.push(migration.version);
      continue;
    }

    await adapter.runInTransaction(async () => {
      const txPool = adapter.getPool();
      // Execute inside active AsyncLocalStorage transaction via adapter helper if needed;
      // use adapter.runInTransaction's bound client by querying through a direct client or tx.
      void txPool;
      await executeMigrationStatementsInsideActiveTx(adapter, migration, checksum);
    });
    appliedVersions.push(migration.version);
  }

  return {
    appliedVersions,
    skippedVersions,
    totalMigrations: ordered.length,
  };
}

async function executeMigrationStatementsInsideActiveTx(
  adapter: PostgresDatabaseAdapter,
  migration: PostgresMigrationDefinition,
  checksum: string
): Promise<void> {
  await adapter.executeBatchSql(migration.sql);
  await adapter.executeQuery(
    `INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES ($1, $2, $3, $4)`,
    [migration.version, migration.name, checksum, new Date().toISOString()]
  );
}
