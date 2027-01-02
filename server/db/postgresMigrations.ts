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
  downSql?: string;
}

export interface PostgresMigrationRunResult {
  appliedVersions: number[];
  skippedVersions: number[];
  totalMigrations: number;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadMigrationFile(relativePath: string): string {
  const candidates = [
    path.resolve(process.cwd(), 'server', 'db', relativePath),
    path.resolve(__dirname, relativePath),
    path.resolve(__dirname, '..', 'server', 'db', relativePath),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  throw new ConfigurationError(
    `PostgreSQL migration startup failed: server/db/${relativePath} could not be located.`
  );
}

export function loadDefaultPostgresSchemaSql(): string {
  return loadMigrationFile('postgresSchema.sql');
}

export function getDefaultPostgresMigrations(): PostgresMigrationDefinition[] {
  return [
    {
      version: 1,
      name: '001_initial_originzero_schema',
      sql: loadDefaultPostgresSchemaSql(),
    },
    {
      version: 2,
      name: '002_temporal_intelligence',
      sql: loadMigrationFile(path.join('migrations', '002_temporal_intelligence.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '002_temporal_intelligence.down.sql')),
    },
    {
      version: 3,
      name: '003_model_intelligence',
      sql: loadMigrationFile(path.join('migrations', '003_model_intelligence.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '003_model_intelligence.down.sql')),
    },
    {
      version: 4,
      name: '004_model_intelligence_extraction',
      sql: loadMigrationFile(path.join('migrations', '004_model_intelligence_extraction.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '004_model_intelligence_extraction.down.sql')),
    },
    {
      version: 5,
      name: '005_model_intelligence_retrieval',
      sql: loadMigrationFile(path.join('migrations', '005_model_intelligence_retrieval.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '005_model_intelligence_retrieval.down.sql')),
    },
    {
      version: 6,
      name: '006_model_intelligence_spaces',
      sql: loadMigrationFile(path.join('migrations', '006_model_intelligence_spaces.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '006_model_intelligence_spaces.down.sql')),
    },
    {
      version: 7,
      name: '007_model_intelligence_retrieval_runs',
      sql: loadMigrationFile(path.join('migrations', '007_model_intelligence_retrieval_runs.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '007_model_intelligence_retrieval_runs.down.sql')),
    },
    {
      version: 8,
      name: '008_model_intelligence_byom_workspace',
      sql: loadMigrationFile(path.join('migrations', '008_model_intelligence_byom_workspace.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '008_model_intelligence_byom_workspace.down.sql')),
    },
    {
      version: 9,
      name: '009_model_intelligence_connectors',
      sql: loadMigrationFile(path.join('migrations', '009_model_intelligence_connectors.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '009_model_intelligence_connectors.down.sql')),
    },
    {
      version: 10,
      name: '010_model_intelligence_training_studio',
      sql: loadMigrationFile(path.join('migrations', '010_model_intelligence_training_studio.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '010_model_intelligence_training_studio.down.sql')),
    },
    {
      version: 11,
      name: '011_model_intelligence_observability_modelops',
      sql: loadMigrationFile(path.join('migrations', '011_model_intelligence_observability_modelops.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '011_model_intelligence_observability_modelops.down.sql')),
    },
    {
      version: 12,
      name: '012_model_intelligence_commercial_billing',
      sql: loadMigrationFile(path.join('migrations', '012_model_intelligence_commercial_billing.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '012_model_intelligence_commercial_billing.down.sql')),
    },
    {
      version: 13,
      name: '013_gid_ontology_and_policies',
      sql: loadMigrationFile(path.join('migrations', '013_gid_ontology_and_policies.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '013_gid_ontology_and_policies.down.sql')),
    },
    {
      version: 14,
      name: '014_gid_entities',
      sql: loadMigrationFile(path.join('migrations', '014_gid_entities.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '014_gid_entities.down.sql')),
    },
    {
      version: 15,
      name: '015_gid_relationships',
      sql: loadMigrationFile(path.join('migrations', '015_gid_relationships.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '015_gid_relationships.down.sql')),
    },
    {
      version: 16,
      name: '016_gie_verification',
      sql: loadMigrationFile(path.join('migrations', '016_gie_verification.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '016_gie_verification.down.sql')),
    },
    {
      version: 17,
      name: '017_ingestion_jobs',
      sql: loadMigrationFile(path.join('migrations', '017_ingestion_jobs.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '017_ingestion_jobs.down.sql')),
    },
    {
      version: 18,
      name: '018_pgvector',
      sql: loadMigrationFile(path.join('migrations', '018_pgvector.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '018_pgvector.down.sql')),
    },
    {
      version: 19,
      name: '019_finetune_jobs',
      sql: loadMigrationFile(path.join('migrations', '019_finetune_jobs.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '019_finetune_jobs.down.sql')),
    },
    {
      version: 20,
      name: '020_organization_product_intent',
      sql: loadMigrationFile(path.join('migrations', '020_organization_product_intent.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '020_organization_product_intent.down.sql')),
    },
    {
      version: 21,
      name: '021_model_studio_oss_integrations',
      sql: loadMigrationFile(path.join('migrations', '021_model_studio_oss_integrations.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '021_model_studio_oss_integrations.down.sql')),
    },
    {
      version: 22,
      name: '022_gie_acquisition',
      sql: loadMigrationFile(path.join('migrations', '022_gie_acquisition.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '022_gie_acquisition.down.sql')),
    },
    {
      version: 23,
      name: '023_fact_stream_and_dataset_lineage',
      sql: loadMigrationFile(path.join('migrations', '023_fact_stream_and_dataset_lineage.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '023_fact_stream_and_dataset_lineage.down.sql')),
    },
    {
      version: 24,
      name: '024_reflex_and_provenance',
      sql: loadMigrationFile(path.join('migrations', '024_reflex_and_provenance.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '024_reflex_and_provenance.down.sql')),
    },
    {
      version: 25,
      name: '025_activation_funnel_events',
      sql: loadMigrationFile(path.join('migrations', '025_activation_funnel_events.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '025_activation_funnel_events.down.sql')),
    },
    {
      version: 26,
      name: '026_distillation_jobs',
      sql: loadMigrationFile(path.join('migrations', '026_distillation_jobs.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '026_distillation_jobs.down.sql')),
    },
    {
      version: 27,
      name: '027_dataset_freshness_license_verification',
      sql: loadMigrationFile(path.join('migrations', '027_dataset_freshness_license_verification.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '027_dataset_freshness_license_verification.down.sql')),
    },
    {
      version: 28,
      name: '028_onboarding_state',
      sql: loadMigrationFile(path.join('migrations', '028_onboarding_state.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '028_onboarding_state.down.sql')),
    },
    {
      version: 29,
      name: '029_gie_alignment',
      sql: loadMigrationFile(path.join('migrations', '029_gie_alignment.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '029_gie_alignment.down.sql')),
    },
    {
      version: 30,
      name: '030_ga_compliance_and_key_scopes',
      sql: loadMigrationFile(path.join('migrations', '030_ga_compliance_and_key_scopes.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '030_ga_compliance_and_key_scopes.down.sql')),
    },
    {
      version: 31,
      name: '031_lifecycle_analytics_waitlist_referrals',
      sql: loadMigrationFile(path.join('migrations', '031_lifecycle_analytics_waitlist_referrals.up.sql')),
      downSql: loadMigrationFile(path.join('migrations', '031_lifecycle_analytics_waitlist_referrals.down.sql')),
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
