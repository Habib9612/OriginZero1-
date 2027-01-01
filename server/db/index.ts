/**
 * OriginZero Unified Database Driver Selector & Lifecycle Manager.
 *
 * Selects between:
 *  - SQLite (`ORIGINZERO_DATABASE_DRIVER=sqlite`, default for local dev/CI & opt-in phase compatibility)
 *  - PostgreSQL / Google Cloud SQL (`ORIGINZERO_DATABASE_DRIVER=postgres`)
 *
 * Never silently falls back from PostgreSQL to SQLite on failure; throws ConfigurationError.
 */
import path from 'node:path';
import {ConfigurationError} from '../config/errors.ts';
import type {DatabaseConfig, DatabaseDriverType, IDatabase} from './databaseTypes.ts';
import {PersistentDatabase, persistentDb} from './persistentDb.ts';
import {PostgresDatabaseAdapter, sanitizeDbError} from './postgresAdapter.ts';
import {runPostgresMigrations} from './postgresMigrations.ts';

let activeDatabase: IDatabase = persistentDb;
let activeDriver: DatabaseDriverType = 'sqlite';
let activePostgresAdapter: PostgresDatabaseAdapter | null = null;
let customSqliteDb: PersistentDatabase | null = null;
let initializedPostgres = false;

export function resolveDatabaseDriver(env: NodeJS.ProcessEnv = process.env): DatabaseDriverType {
  const raw = env.ORIGINZERO_DATABASE_DRIVER?.trim().toLowerCase();
  if (!raw) {
    return 'sqlite';
  }
  if (raw === 'sqlite' || raw === 'postgres') {
    return raw;
  }
  throw new ConfigurationError(
    `Invalid ORIGINZERO_DATABASE_DRIVER "${env.ORIGINZERO_DATABASE_DRIVER}": must be "sqlite" or "postgres".`
  );
}

export function validateDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const driver = resolveDatabaseDriver(env);
  if (driver === 'sqlite') {
    return {
      driver: 'sqlite',
      sqlitePath: env.ORIGINZERO_SQLITE_PATH?.trim() || undefined,
    };
  }

  const connectionString = env.DATABASE_URL?.trim();
  const host = env.SQL_HOST?.trim() || env.PGHOST?.trim();
  const database = env.SQL_DB_NAME?.trim() || env.PGDATABASE?.trim();
  const user = env.SQL_USER?.trim() || env.PGUSER?.trim();
  const password = env.SQL_PASSWORD ?? env.PGPASSWORD;

  if (!connectionString) {
    if (!host) {
      throw new ConfigurationError(
        'PostgreSQL configuration error: set DATABASE_URL or SQL_HOST (or PGHOST) when ORIGINZERO_DATABASE_DRIVER=postgres.'
      );
    }
    if (!database || !user) {
      throw new ConfigurationError(
        'PostgreSQL configuration error: SQL_DB_NAME and SQL_USER (or PGDATABASE and PGUSER) must be set when DATABASE_URL is omitted.'
      );
    }
    const isProduction = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
    if (isProduction && (!password || !String(password).trim())) {
      throw new ConfigurationError(
        'Production startup failed: SQL_PASSWORD (or DATABASE_URL) must be set when ORIGINZERO_DATABASE_DRIVER=postgres.'
      );
    }
  } else {
    if (!/^postgres(?:ql)?:\/\//i.test(connectionString)) {
      throw new ConfigurationError(
        'PostgreSQL configuration error: DATABASE_URL must start with postgres:// or postgresql://.'
      );
    }
  }

  const maxRaw = env.PG_MAX_POOL_SIZE || env.SQL_MAX_CONNECTIONS;
  const maxConnections = maxRaw ? Number(maxRaw) : 10;
  if (!Number.isFinite(maxConnections) || maxConnections < 1 || maxConnections > 200) {
    throw new ConfigurationError(
      `Invalid PG_MAX_POOL_SIZE "${maxRaw}": must be between 1 and 200.`
    );
  }

  return {
    driver: 'postgres',
    connectionString: connectionString || undefined,
    host,
    port: Number(env.SQL_PORT || env.PGPORT || 5432),
    database,
    user,
    password,
    ssl: env.PGSSLMODE === 'require' || env.PGSSLMODE === 'verify-full'
      ? {rejectUnauthorized: env.PGSSLMODE === 'verify-full'}
      : undefined,
    maxConnections: Math.trunc(maxConnections),
  };
}

export function getDatabase(): IDatabase {
  return activeDatabase;
}

export function getActiveDatabaseDriver(): DatabaseDriverType {
  return activeDriver;
}

export function getPostgresAdapter(): PostgresDatabaseAdapter | null {
  return activePostgresAdapter;
}

export async function initializeDatabase(
  env: NodeJS.ProcessEnv = process.env,
  options: {
    postgresAdapterFactory?: (config: DatabaseConfig) => PostgresDatabaseAdapter;
    skipMigrations?: boolean;
  } = {}
): Promise<IDatabase> {
  const dbConfig = validateDatabaseConfig(env);

  if (dbConfig.driver === 'sqlite') {
    activeDriver = 'sqlite';
    if (dbConfig.sqlitePath) {
      const targetPath =
        dbConfig.sqlitePath === ':memory:' ? ':memory:' : path.resolve(dbConfig.sqlitePath);
      const defaultPath =
        persistentDb.getDbPath() === ':memory:' ? ':memory:' : path.resolve(persistentDb.getDbPath());
      if (targetPath !== defaultPath) {
        if (!customSqliteDb || customSqliteDb.getDbPath() !== targetPath) {
          if (customSqliteDb) {
            try {
              customSqliteDb.close();
            } catch {}
          }
          customSqliteDb = new PersistentDatabase(targetPath);
        }
        activeDatabase = customSqliteDb;
        return customSqliteDb;
      }
    }
    activeDatabase = persistentDb;
    return persistentDb;
  }

  if (initializedPostgres && activePostgresAdapter) {
    return activePostgresAdapter;
  }

  const adapter = options.postgresAdapterFactory
    ? options.postgresAdapterFactory(dbConfig)
    : new PostgresDatabaseAdapter({
        connectionString: dbConfig.connectionString,
        host: dbConfig.host,
        port: dbConfig.port,
        database: dbConfig.database,
        user: dbConfig.user,
        password: dbConfig.password,
        ssl: dbConfig.ssl,
        max: dbConfig.maxConnections,
      });

  try {
    const health = await adapter.checkHealth();
    if (!health.healthy) {
      const reason =
        typeof health.details?.error === 'string'
          ? health.details.error
          : 'PostgreSQL health check SELECT 1 failed';
      throw new ConfigurationError(
        `PostgreSQL startup failed (fail-closed, no SQLite fallback): ${reason}`
      );
    }

    if (!options.skipMigrations) {
      await runPostgresMigrations(adapter);
    }
  } catch (err) {
    try {
      await adapter.close();
    } catch {}
    if (err instanceof ConfigurationError) {
      throw err;
    }
    throw new ConfigurationError(
      `PostgreSQL startup failed (fail-closed, no SQLite fallback): ${sanitizeDbError(err).message}`
    );
  }

  activePostgresAdapter = adapter;
  activeDatabase = adapter;
  activeDriver = 'postgres';
  initializedPostgres = true;
  return adapter;
}

export async function closeDatabase(): Promise<void> {
  if (activePostgresAdapter) {
    try {
      await activePostgresAdapter.close();
    } finally {
      activePostgresAdapter = null;
      initializedPostgres = false;
      activeDriver = 'sqlite';
      activeDatabase = persistentDb;
    }
    return;
  }
  if (customSqliteDb) {
    try {
      customSqliteDb.close();
    } finally {
      customSqliteDb = null;
      activeDatabase = persistentDb;
    }
    return;
  }
  persistentDb.close();
}

export async function resetDatabaseForTests(): Promise<void> {
  if (activePostgresAdapter) {
    await activePostgresAdapter.close().catch(() => {});
  }
  if (customSqliteDb) {
    try {
      customSqliteDb.close();
    } catch {}
    customSqliteDb = null;
  }
  activePostgresAdapter = null;
  initializedPostgres = false;
  activeDriver = 'sqlite';
  activeDatabase = persistentDb;
}
