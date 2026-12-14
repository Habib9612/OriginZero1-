/**
 * OriginZero SQLite to PostgreSQL Migration & Verification Utility.
 * 
 * Safely inspects, converts, and verifies all 26 OriginZero persistent tables
 * without mutating or dropping existing SQLite databases.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {MigrationSummary, TableInventoryItem} from './databaseTypes.ts';
import type {PostgresDatabaseAdapter} from './postgresAdapter.ts';
import {runPostgresMigrations} from './postgresMigrations.ts';

/**
 * Topologically sorted list of all 26 application tables respecting foreign key hierarchy.
 * Parent tables precede dependent child tables.
 */
export const TOPOLOGICAL_TABLE_ORDER = [
  // 1. Independent parent entities
  'users',
  'organizations',
  'waitlist_submissions',
  'website_intelligence_profiles',
  'sir_domain_profiles',
  'sir_capabilities',
  'sir_discovery_schedule',
  'benchmark_runs',
  'webhook_events',
  'ghost_fields',

  // 2. Direct children
  'organization_members',
  'projects',
  'customer_sessions',
  'auth_tokens',
  'subscriptions',
  'invoices',
  'audit_logs',
  'beta_feedback',
  'retrieval_history',
  'usage_statistics',
  'sir_discovery_evidence',
  'sir_path_profiles',
  'sir_freshness_observations',
  'benchmark_results',
  'ghost_field_history',

  // 3. Indirect children referencing projects / orgs
  'api_keys',
] as const;

/** Complete 26-table inventory with schema semantics and risk categorization. */
export const TABLE_INVENTORY: Record<string, TableInventoryItem> = {
  users: {
    tableName: 'users',
    category: 'auth',
    primaryKey: ['id'],
    foreignKeys: [],
    uniqueIndexes: [['email']],
    regularIndexes: [['email']],
    sensitivity: 'high',
    writeFrequency: 'low',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  organizations: {
    tableName: 'organizations',
    category: 'saas',
    primaryKey: ['org_id'],
    foreignKeys: [{fromColumn: 'owner_user_id', toTable: 'users', toColumn: 'id', onDelete: 'RESTRICT'}],
    uniqueIndexes: [['slug']],
    regularIndexes: [['slug']],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  organization_members: {
    tableName: 'organization_members',
    category: 'saas',
    primaryKey: ['org_id', 'user_id'],
    foreignKeys: [
      {fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'CASCADE'},
      {fromColumn: 'user_id', toTable: 'users', toColumn: 'id', onDelete: 'CASCADE'},
    ],
    uniqueIndexes: [],
    regularIndexes: [['user_id']],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  projects: {
    tableName: 'projects',
    category: 'saas',
    primaryKey: ['project_id'],
    foreignKeys: [
      {fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'CASCADE'},
      {fromColumn: 'created_by_user_id', toTable: 'users', toColumn: 'id', onDelete: 'SET NULL'},
    ],
    uniqueIndexes: [],
    regularIndexes: [['org_id']],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  api_keys: {
    tableName: 'api_keys',
    category: 'auth',
    primaryKey: ['key_hash'],
    foreignKeys: [
      {fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'CASCADE'},
      {fromColumn: 'project_id', toTable: 'projects', toColumn: 'project_id', onDelete: 'CASCADE'},
      {fromColumn: 'user_id', toTable: 'users', toColumn: 'id', onDelete: 'SET NULL'},
    ],
    uniqueIndexes: [],
    regularIndexes: [['key_id'], ['org_id'], ['project_id'], ['tenant_id']],
    sensitivity: 'high',
    writeFrequency: 'medium',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  customer_sessions: {
    tableName: 'customer_sessions',
    category: 'auth',
    primaryKey: ['session_id'],
    foreignKeys: [
      {fromColumn: 'user_id', toTable: 'users', toColumn: 'id', onDelete: 'CASCADE'},
      {fromColumn: 'active_org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'SET NULL'},
    ],
    uniqueIndexes: [['token_hash']],
    regularIndexes: [['user_id'], ['expires_at']],
    sensitivity: 'high',
    writeFrequency: 'medium',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  auth_tokens: {
    tableName: 'auth_tokens',
    category: 'auth',
    primaryKey: ['token_hash'],
    foreignKeys: [{fromColumn: 'user_id', toTable: 'users', toColumn: 'id', onDelete: 'CASCADE'}],
    uniqueIndexes: [],
    regularIndexes: [['user_id'], ['expires_at']],
    sensitivity: 'high',
    writeFrequency: 'low',
    readFrequency: 'medium',
    requiresTransaction: true,
  },
  subscriptions: {
    tableName: 'subscriptions',
    category: 'business',
    primaryKey: ['org_id'],
    foreignKeys: [{fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'CASCADE'}],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  invoices: {
    tableName: 'invoices',
    category: 'business',
    primaryKey: ['invoice_id'],
    foreignKeys: [{fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'CASCADE'}],
    uniqueIndexes: [],
    regularIndexes: [['org_id']],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'medium',
    requiresTransaction: true,
  },
  webhook_events: {
    tableName: 'webhook_events',
    category: 'business',
    primaryKey: ['event_id'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'low',
    readFrequency: 'low',
    requiresTransaction: false,
  },
  audit_logs: {
    tableName: 'audit_logs',
    category: 'saas',
    primaryKey: ['audit_id'],
    foreignKeys: [
      {fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'SET NULL'},
      {fromColumn: 'user_id', toTable: 'users', toColumn: 'id', onDelete: 'SET NULL'},
    ],
    uniqueIndexes: [],
    regularIndexes: [['org_id', 'created_at']],
    sensitivity: 'medium',
    writeFrequency: 'medium',
    readFrequency: 'low',
    requiresTransaction: false,
  },
  waitlist_submissions: {
    tableName: 'waitlist_submissions',
    category: 'business',
    primaryKey: ['id'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [['email']],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'low',
    requiresTransaction: false,
  },
  retrieval_history: {
    tableName: 'retrieval_history',
    category: 'retrieval',
    primaryKey: ['request_id'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [['tenant_id', 'timestamp'], ['project_id', 'timestamp']],
    sensitivity: 'medium',
    writeFrequency: 'high',
    readFrequency: 'medium',
    requiresTransaction: true,
  },
  usage_statistics: {
    tableName: 'usage_statistics',
    category: 'retrieval',
    primaryKey: ['tenant_id', 'date'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'high',
    readFrequency: 'medium',
    requiresTransaction: true,
  },
  website_intelligence_profiles: {
    tableName: 'website_intelligence_profiles',
    category: 'intelligence',
    primaryKey: ['hostname'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'medium',
    readFrequency: 'high',
    requiresTransaction: false,
  },
  sir_domain_profiles: {
    tableName: 'sir_domain_profiles',
    category: 'intelligence',
    primaryKey: ['domain_key'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [['tenant_scope', 'hostname']],
    sensitivity: 'low',
    writeFrequency: 'medium',
    readFrequency: 'high',
    requiresTransaction: false,
  },
  sir_capabilities: {
    tableName: 'sir_capabilities',
    category: 'intelligence',
    primaryKey: ['capability_id'],
    foreignKeys: [],
    uniqueIndexes: [['tenant_scope', 'hostname', 'path_pattern', 'capability_type', 'target_url']],
    regularIndexes: [['tenant_scope', 'hostname', 'capability_type']],
    sensitivity: 'low',
    writeFrequency: 'medium',
    readFrequency: 'high',
    requiresTransaction: false,
  },
  sir_discovery_evidence: {
    tableName: 'sir_discovery_evidence',
    category: 'intelligence',
    primaryKey: ['evidence_id'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'low',
    readFrequency: 'low',
    requiresTransaction: false,
  },
  sir_path_profiles: {
    tableName: 'sir_path_profiles',
    category: 'intelligence',
    primaryKey: ['profile_key'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'medium',
    readFrequency: 'medium',
    requiresTransaction: false,
  },
  sir_freshness_observations: {
    tableName: 'sir_freshness_observations',
    category: 'intelligence',
    primaryKey: ['freshness_key'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'medium',
    readFrequency: 'medium',
    requiresTransaction: false,
  },
  sir_discovery_schedule: {
    tableName: 'sir_discovery_schedule',
    category: 'intelligence',
    primaryKey: ['hostname'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'low',
    readFrequency: 'medium',
    requiresTransaction: false,
  },
  benchmark_runs: {
    tableName: 'benchmark_runs',
    category: 'benchmark',
    primaryKey: ['run_id'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'low',
    writeFrequency: 'low',
    readFrequency: 'low',
    requiresTransaction: true,
  },
  benchmark_results: {
    tableName: 'benchmark_results',
    category: 'benchmark',
    primaryKey: ['result_id'],
    foreignKeys: [{fromColumn: 'run_id', toTable: 'benchmark_runs', toColumn: 'run_id', onDelete: 'CASCADE'}],
    uniqueIndexes: [],
    regularIndexes: [['run_id']],
    sensitivity: 'low',
    writeFrequency: 'low',
    readFrequency: 'low',
    requiresTransaction: true,
  },
  beta_feedback: {
    tableName: 'beta_feedback',
    category: 'business',
    primaryKey: ['feedback_id'],
    foreignKeys: [
      {fromColumn: 'org_id', toTable: 'organizations', toColumn: 'org_id', onDelete: 'CASCADE'},
      {fromColumn: 'user_id', toTable: 'users', toColumn: 'id', onDelete: 'CASCADE'},
    ],
    uniqueIndexes: [],
    regularIndexes: [],
    sensitivity: 'medium',
    writeFrequency: 'low',
    readFrequency: 'low',
    requiresTransaction: false,
  },
  ghost_fields: {
    tableName: 'ghost_fields',
    category: 'memory',
    primaryKey: ['field_id'],
    foreignKeys: [],
    uniqueIndexes: [['tenant_id', 'project_scope', 'url', 'field_name']],
    regularIndexes: [['tenant_id', 'project_scope'], ['url']],
    sensitivity: 'medium',
    writeFrequency: 'high',
    readFrequency: 'high',
    requiresTransaction: true,
  },
  ghost_field_history: {
    tableName: 'ghost_field_history',
    category: 'memory',
    primaryKey: ['history_id'],
    foreignKeys: [],
    uniqueIndexes: [],
    regularIndexes: [['field_id'], ['tenant_id', 'project_id']],
    sensitivity: 'medium',
    writeFrequency: 'high',
    readFrequency: 'medium',
    requiresTransaction: false,
  },
};

/**
 * Computes deterministic SHA-256 checksum across rows of a table to guarantee data integrity.
 */
export function computeTableChecksum(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return 'empty_table_sha256_e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const hasher = crypto.createHash('sha256');
  // Canonicalize each row with sorted column keys so SQLite ALTER TABLE column order matches clean PostgreSQL schema.
  const canonicalRows = rows.map((row) =>
    Object.keys(row)
      .sort()
      .map((k) => `${k}:${String(row[k] ?? '')}`)
      .join('|')
  );
  canonicalRows.sort();
  for (const canonical of canonicalRows) {
    hasher.update(canonical);
  }
  return hasher.digest('hex');
}

/**
 * Reads and inspects SQLite source database, returning row counts and checksums.
 */
export function inspectSqliteDatabase(sqliteDbPath: string): {
  exists: boolean;
  tableCounts: Record<string, number>;
  tableChecksums: Record<string, string>;
  totalRows: number;
} {
  if (!fs.existsSync(sqliteDbPath)) {
    return {exists: false, tableCounts: {}, tableChecksums: {}, totalRows: 0};
  }

  const db = new DatabaseSync(sqliteDbPath, {readOnly: true});
  const tableCounts: Record<string, number> = {};
  const tableChecksums: Record<string, string> = {};
  let totalRows = 0;

  try {
    const existingTables = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`).all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);

    for (const tbl of TOPOLOGICAL_TABLE_ORDER) {
      if (!existingTables.includes(tbl)) {
        tableCounts[tbl] = 0;
        tableChecksums[tbl] = computeTableChecksum([]);
        continue;
      }
      const rows = db.prepare(`SELECT * FROM ${tbl}`).all() as Array<Record<string, unknown>>;
      tableCounts[tbl] = rows.length;
      tableChecksums[tbl] = computeTableChecksum(rows);
      totalRows += rows.length;
    }
  } finally {
    db.close();
  }

  return {
    exists: true,
    tableCounts,
    tableChecksums,
    totalRows,
  };
}

/**
 * Exports all SQLite tables into an in-memory structured snapshot ready for PostgreSQL ingestion.
 */
export function exportSqliteSnapshot(sqliteDbPath: string): {
  metadata: {exportedAt: string; sourcePath: string; tableCount: number; totalRows: number};
  tables: Record<string, Array<Record<string, unknown>>>;
  checksums: Record<string, string>;
} {
  const db = new DatabaseSync(sqliteDbPath, {readOnly: true});
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const checksums: Record<string, string> = {};
  let totalRows = 0;

  try {
    const existing = new Set(
      (
        db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`).all() as Array<{
          name: string;
        }>
      ).map((r) => r.name)
    );

    for (const tbl of TOPOLOGICAL_TABLE_ORDER) {
      if (existing.has(tbl)) {
        const rows = db.prepare(`SELECT * FROM ${tbl}`).all() as Array<Record<string, unknown>>;
        tables[tbl] = rows;
        checksums[tbl] = computeTableChecksum(rows);
        totalRows += rows.length;
      } else {
        tables[tbl] = [];
        checksums[tbl] = computeTableChecksum([]);
      }
    }
  } finally {
    db.close();
  }

  return {
    metadata: {
      exportedAt: new Date().toISOString(),
      sourcePath: path.basename(sqliteDbPath),
      tableCount: TOPOLOGICAL_TABLE_ORDER.length,
      totalRows,
    },
    tables,
    checksums,
  };
}

/**
 * Converts a table row into parameterized PostgreSQL INSERT statement values.
 */
export function generatePostgresInsertStatements(
  tableName: string,
  rows: Array<Record<string, unknown>>
): {sql: string; paramsList: unknown[][]} {
  if (rows.length === 0) return {sql: '', paramsList: []};
  const columns = Object.keys(rows[0]);
  const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
  const sql = `INSERT INTO ${tableName} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING;`;
  const paramsList = rows.map((r) => columns.map((col) => r[col]));
  return {sql, paramsList};
}

export interface MigrateSqliteToPostgresOptions {
  batchSize?: number;
  stopAfterTable?: string;
  verifyChecksums?: boolean;
}

const BIGINT_COLUMNS_BY_TABLE: Record<string, Set<string>> = {
  waitlist_submissions: new Set(['id']),
  usage_statistics: new Set(['bytes_served']),
  website_intelligence_profiles: new Set(['last_updated_at']),
  benchmark_results: new Set(['result_id']),
};

const SERIAL_SEQUENCE_TABLES: Array<{table: string; column: string}> = [
  {table: 'waitlist_submissions', column: 'id'},
  {table: 'benchmark_results', column: 'result_id'},
];

function normalizeRowsForCrossDriverChecksum(
  tableName: string,
  rows: Array<Record<string, unknown>>,
  sourceRowsForTypes?: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const bigIntCols = BIGINT_COLUMNS_BY_TABLE[tableName];
  const numericColsFromSource = new Set<string>();
  if (sourceRowsForTypes) {
    for (const sRow of sourceRowsForTypes) {
      for (const [col, val] of Object.entries(sRow)) {
        if (typeof val === 'number') {
          numericColsFromSource.add(col);
        }
      }
    }
  }

  return rows.map((row) => {
    const normalized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(row)) {
      if (val === undefined || val === null) {
        normalized[key] = null;
      } else if (
        typeof val === 'string' &&
        (bigIntCols?.has(key) || numericColsFromSource.has(key)) &&
        /^-?\d+(?:\.\d+)?$/.test(val)
      ) {
        normalized[key] = Number(val);
      } else {
        normalized[key] = val;
      }
    }
    return normalized;
  });
}

/**
 * Safely migrates all 26 OriginZero tables from an existing SQLite database file
 * into PostgreSQL in topological foreign-key order using parameterized batch inserts,
 * transactional ON CONFLICT DO NOTHING idempotency, BIGSERIAL sequence resets, and
 * full SHA-256 + row-count integrity verification. Never mutates the source SQLite file.
 */
export async function migrateSqliteToPostgres(
  sqliteDbPath: string,
  pgAdapter: PostgresDatabaseAdapter,
  options: MigrateSqliteToPostgresOptions = {}
): Promise<MigrationSummary> {
  const startedAt = new Date().toISOString();
  if (!fs.existsSync(sqliteDbPath)) {
    throw new Error(`SQLite source database not found at path: ${sqliteDbPath}`);
  }

  const snapshot = exportSqliteSnapshot(sqliteDbPath);
  await runPostgresMigrations(pgAdapter);

  const requestedBatchSize = Math.max(1, Math.trunc(options.batchSize ?? 100));
  const tableDetails: MigrationSummary['tableDetails'] = {};
  const errors: string[] = [];
  let tablesProcessed = 0;
  let totalRowsMigrated = 0;

  for (const tableName of TOPOLOGICAL_TABLE_ORDER) {
    const sourceRows = snapshot.tables[tableName] ?? [];
    if (sourceRows.length > 0) {
      const columns = Object.keys(sourceRows[0]);
      // PostgreSQL wire protocol supports up to 65,535 bind parameters per statement.
      const maxSafeRows = Math.max(1, Math.floor(60_000 / Math.max(1, columns.length)));
      const chunkSize = Math.min(requestedBatchSize, maxSafeRows);

      await pgAdapter.runInTransaction(async () => {
        for (let offset = 0; offset < sourceRows.length; offset += chunkSize) {
          const batch = sourceRows.slice(offset, offset + chunkSize);
          const params: unknown[] = [];
          const valueClauses: string[] = [];
          let paramIndex = 1;

          for (const row of batch) {
            const placeholders: string[] = [];
            for (const col of columns) {
              params.push(row[col] === undefined ? null : row[col]);
              placeholders.push(`$${paramIndex++}`);
            }
            valueClauses.push(`(${placeholders.join(', ')})`);
          }

          const sql = `INSERT INTO ${tableName} (${columns.join(', ')}) VALUES ${valueClauses.join(', ')} ON CONFLICT DO NOTHING;`;
          await pgAdapter.executeQuery(sql, params);
        }
      });

      totalRowsMigrated += sourceRows.length;
    }

    tablesProcessed += 1;

    if (options.stopAfterTable && options.stopAfterTable === tableName) {
      throw new Error(
        `Simulated migration interruption after table "${tableName}" (resume verification checkpoint)`
      );
    }
  }

  // Synchronize PostgreSQL BIGSERIAL sequences so subsequent inserts do not collide with migrated IDs.
  for (const {table, column} of SERIAL_SEQUENCE_TABLES) {
    const maxRes = await pgAdapter.executeQuery<{max_val: string | number | null}>(
      `SELECT MAX(${column}) AS max_val FROM ${table}`
    );
    const rawMax = maxRes.rows[0]?.max_val;
    const numericMax = rawMax === null || rawMax === undefined ? 0 : Number(rawMax);
    if (Number.isFinite(numericMax) && numericMax > 0) {
      await pgAdapter.executeQuery(
        `SELECT setval(pg_get_serial_sequence($1, $2), $3, true)`,
        [table, column, numericMax]
      );
    } else {
      await pgAdapter.executeQuery(
        `SELECT setval(pg_get_serial_sequence($1, $2), 1, false)`,
        [table, column]
      );
    }
  }

  const verifyChecksums = options.verifyChecksums !== false;
  let allVerified = true;

  for (const tableName of TOPOLOGICAL_TABLE_ORDER) {
    const sourceRows = snapshot.tables[tableName] ?? [];
    const sourceCount = sourceRows.length;

    if (!verifyChecksums) {
      tableDetails[tableName] = {
        sourceCount,
        targetCount: sourceCount,
        checksumMatch: true,
        status: sourceCount > 0 ? 'migrated' : 'skipped',
      };
      continue;
    }

    const targetRes = await pgAdapter.executeQuery<Record<string, unknown>>(
      `SELECT * FROM ${tableName}`
    );
    const targetRows = targetRes.rows ?? [];
    const targetCount = targetRows.length;

    const normalizedSource = normalizeRowsForCrossDriverChecksum(tableName, sourceRows);
    const normalizedTarget = normalizeRowsForCrossDriverChecksum(tableName, targetRows, sourceRows);

    const sourceChecksum = computeTableChecksum(normalizedSource);
    const targetChecksum = computeTableChecksum(normalizedTarget);
    const checksumMatch = sourceCount === targetCount && sourceChecksum === targetChecksum;

    if (!checksumMatch) {
      allVerified = false;
      const errMsg = `Verification mismatch on "${tableName}": sourceCount=${sourceCount}, targetCount=${targetCount}, sourceChecksum=${sourceChecksum.slice(0, 12)}, targetChecksum=${targetChecksum.slice(0, 12)}`;
      errors.push(errMsg);
      tableDetails[tableName] = {
        sourceCount,
        targetCount,
        checksumMatch: false,
        status: 'failed',
        error: errMsg,
      };
    } else {
      tableDetails[tableName] = {
        sourceCount,
        targetCount,
        checksumMatch: true,
        status: sourceCount > 0 ? 'migrated' : 'skipped',
      };
    }
  }

  return {
    sourceDriver: 'sqlite',
    targetDriver: 'postgres',
    startedAt,
    completedAt: new Date().toISOString(),
    success: allVerified,
    tablesProcessed,
    totalRowsMigrated,
    tableDetails,
    errors,
  };
}
