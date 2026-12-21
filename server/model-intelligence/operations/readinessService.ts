/**
 * OriginZero Phase 9 — Secret-Free Production Readiness Aggregator.
 *
 * Returns operational posture for admin operators:
 *  - App version & runtime environment
 *  - Active database driver, connectivity health & query latency
 *  - Latest applied migration version (vs expected schema version)
 *  - Raw Vault storage driver & last integrity check status
 *  - Background scheduler/worker running states
 *  - Queue depths (connector sync jobs, indexing jobs)
 *  - BYOM provider configuration summary (counts & names only, ZERO keys/secrets)
 *  - Backup status & last successful restore verification test
 *
 * Strictly NEVER returns API keys, passwords, encryption keys, connection strings,
 * tokens, or raw webhook secrets.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getActiveDatabaseDriver, getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import {getDefaultPostgresMigrations} from '../../db/postgresMigrations.ts';
import type {BackupService} from './backupService.ts';

export interface ProductionReadinessReport {
  generatedAt: string;
  overallStatus: 'ready' | 'degraded' | 'not_ready';
  app: {
    name: string;
    version: string;
    nodeVersion: string;
    environment: string;
    uptimeSeconds: number;
  };
  database: {
    driver: 'sqlite' | 'postgres';
    healthy: boolean;
    latencyMs: number;
    latestMigrationVersion: number;
    expectedMigrationVersion: number;
    migrationStatus: 'current' | 'behind' | 'unknown';
    error?: string;
  };
  storage: {
    driver: 'local' | 's3';
    vaultRootConfigured: boolean;
    s3BucketConfigured: boolean;
    lastIntegrityCheck: {
      checkedAt: string;
      healthy: boolean;
      totalFilesScanned: number;
      corruptedCount: number;
      missingCount: number;
    } | null;
  };
  schedulers: {
    connectorSchedulerRunning: boolean;
    monitoringSchedulerRunning: boolean;
  };
  queues: {
    connectorSyncPending: number;
    connectorSyncRunning: number;
    connectorSyncFailed: number;
    indexingPending: number;
    indexingRunning: number;
    indexingFailed: number;
  };
  providers: {
    totalConfiguredModels: number;
    activeModels: number;
    byProvider: Array<{provider: string; count: number}>;
    embeddingProvider: string;
    encryptionKeyConfigured: boolean;
  };
  backups: {
    lastBackupAt: string | null;
    lastBackupId: string | null;
    lastBackupDriver: string | null;
    lastBackupIntegrityPassed: boolean | null;
    lastBackupSizeBytes: number | null;
    lastRestoreTestAt: string | null;
    lastRestoreTestPassed: boolean | null;
    retainedBackupCount: number;
  };
  warnings: string[];
}

export interface ReadinessServiceDeps {
  backupService: BackupService;
  getStorageInfo: () => {
    driver: 'local' | 's3';
    vaultRootDir: string | null;
    s3BucketConfigured: boolean;
  };
  getSchedulerStates: () => {
    connectorSchedulerRunning: boolean;
    monitoringSchedulerRunning: boolean;
  };
  appVersion?: string;
}

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

async function queryAll(sql: string, params: unknown[] = []): Promise<any[]> {
  const pg = getPostgresAdapter();
  if (pg) {
    const res = await pg.executeQuery(toPgPlaceholders(sql), params);
    return res.rows as any[];
  }
  const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
  const raw = (pDb as any).rawDb ?? (pDb as any).db;
  if (!raw) {
    throw new Error('Database handle unavailable.');
  }
  return raw.prepare(sql).all(...(params as any[])) as any[];
}

async function queryOne(sql: string, params: unknown[] = []): Promise<any | null> {
  const rows = await queryAll(sql, params);
  return rows[0] ?? null;
}

async function safeCount(sql: string, params: unknown[] = []): Promise<number> {
  try {
    const row = (await queryOne(sql, params)) as {cnt?: number | string} | null;
    const n = Number(row?.cnt ?? 0);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export class ReadinessService {
  private readonly deps: ReadinessServiceDeps;

  constructor(deps: ReadinessServiceDeps) {
    this.deps = deps;
  }

  async getReport(tenantId: string): Promise<ProductionReadinessReport> {
    const generatedAt = new Date().toISOString();
    const warnings: string[] = [];
    const driver = getActiveDatabaseDriver();
    const expectedMigrationVersion = getDefaultPostgresMigrations().reduce(
      (max: number, m) => Math.max(max, m.version),
      0
    );

    // 1. Database health & latency
    const dbStart = performance.now();
    let dbHealthy = false;
    let dbError: string | undefined;
    try {
      const row = (await queryOne('SELECT 1 AS ok')) as {ok?: number | string} | null;
      dbHealthy = Number(row?.ok ?? 0) === 1;
    } catch (err) {
      dbHealthy = false;
      dbError = err instanceof Error ? err.message : 'Database connectivity check failed.';
    }
    const dbLatencyMs = Math.round((performance.now() - dbStart) * 100) / 100;

    // 2. Migration version
    let latestMigrationVersion = 0;
    let migrationStatus: 'current' | 'behind' | 'unknown' = 'unknown';
    if (dbHealthy) {
      if (driver === 'postgres') {
        try {
          const row = (await queryOne(
            'SELECT MAX(version) AS max_ver FROM schema_migrations'
          )) as {max_ver?: number | string | null} | null;
          latestMigrationVersion = Number(row?.max_ver ?? 0);
          migrationStatus =
            latestMigrationVersion >= expectedMigrationVersion ? 'current' : 'behind';
        } catch {
          migrationStatus = 'unknown';
        }
      } else {
        const hasPhase8 = await safeCount(
          `SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = 'mi_observability_traces'`
        );
        latestMigrationVersion = hasPhase8 > 0 ? expectedMigrationVersion : 0;
        migrationStatus = hasPhase8 > 0 ? 'current' : 'behind';
      }
    }

    if (!dbHealthy) warnings.push('Database health probe failed.');
    if (migrationStatus === 'behind') {
      warnings.push(
        `Database schema version (${latestMigrationVersion}) is behind expected version (${expectedMigrationVersion}).`
      );
    }

    const env = (process.env.NODE_ENV || 'development').trim().toLowerCase();
    if (env === 'production' && driver === 'sqlite') {
      warnings.push(
        'Running SQLite in production. PostgreSQL + pgvector is recommended for multi-instance deployments.'
      );
    }

    // 3. Storage info & last Vault integrity report
    const storageInfo = this.deps.getStorageInfo();
    const backupStatus = this.deps.backupService.readStatus();
    const lastCheck = backupStatus.lastVaultIntegrityCheck;
    if (lastCheck && !lastCheck.healthy) {
      warnings.push(
        `Raw Vault integrity check reported ${lastCheck.corruptedFiles.length} corrupted and ${lastCheck.missingFromDisk.length} missing file(s).`
      );
    }

    // 4. Scheduler states
    const schedulers = this.deps.getSchedulerStates();

    // 5. Queue depths (tenant-scoped so tenant admins only see their own queue state)
    const [
      connectorSyncPending,
      connectorSyncRunning,
      connectorSyncFailed,
      indexingPending,
      indexingRunning,
      indexingFailed,
    ] = await Promise.all([
      safeCount(
        `SELECT COUNT(*) AS cnt FROM mi_connector_sync_jobs WHERE tenant_id = ? AND status IN ('queued', 'pending', 'retrying')`,
        [tenantId]
      ),
      safeCount(
        `SELECT COUNT(*) AS cnt FROM mi_connector_sync_jobs WHERE tenant_id = ? AND status = 'running'`,
        [tenantId]
      ),
      safeCount(
        `SELECT COUNT(*) AS cnt FROM mi_connector_sync_jobs WHERE tenant_id = ? AND status IN ('failed', 'dead_letter')`,
        [tenantId]
      ),
      safeCount(
        `SELECT COUNT(*) AS cnt FROM mi_indexing_jobs WHERE tenant_id = ? AND status IN ('queued', 'pending')`,
        [tenantId]
      ),
      safeCount(
        `SELECT COUNT(*) AS cnt FROM mi_indexing_jobs WHERE tenant_id = ? AND status = 'running'`,
        [tenantId]
      ),
      safeCount(
        `SELECT COUNT(*) AS cnt FROM mi_indexing_jobs WHERE tenant_id = ? AND status = 'failed'`,
        [tenantId]
      ),
    ]);

    // 6. BYOM provider summary (strictly secret-free: provider name + counts only)
    let totalConfiguredModels = 0;
    let activeModels = 0;
    const byProvider: Array<{provider: string; count: number}> = [];
    try {
      const rows = (await queryAll(
        `SELECT provider, COUNT(*) AS cnt, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_cnt
         FROM mi_model_connections WHERE tenant_id = ? GROUP BY provider ORDER BY provider ASC`,
        [tenantId]
      )) as Array<{provider?: string; cnt?: number | string; active_cnt?: number | string}>;
      for (const r of rows) {
        const count = Number(r.cnt ?? 0);
        const active = Number(r.active_cnt ?? 0);
        totalConfiguredModels += count;
        activeModels += active;
        byProvider.push({provider: String(r.provider ?? 'unknown'), count});
      }
    } catch {
      // Ignore if table unavailable
    }

    const encryptionKeyConfigured = Boolean(
      process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY?.trim()
    );
    if (env === 'production' && !encryptionKeyConfigured) {
      warnings.push(
        'ORIGINZERO_MODEL_ENCRYPTION_KEY is unset; encrypted BYOM/connector credentials require a persistent key.'
      );
    }

    const embeddingProvider = process.env.ORIGINZERO_EMBEDDING_PROVIDER?.trim() || 'deterministic_local';

    if (backupStatus.lastBackup === null) {
      warnings.push('No verified backup recorded yet in backup_status.json.');
    }
    if (backupStatus.lastRestoreTest && !backupStatus.lastRestoreTest.success) {
      warnings.push('Most recent backup restore verification test failed.');
    }

    let overallStatus: 'ready' | 'degraded' | 'not_ready' = 'ready';
    if (!dbHealthy || (lastCheck && !lastCheck.healthy)) {
      overallStatus = 'not_ready';
    } else if (warnings.length > 0) {
      overallStatus = 'degraded';
    }

    return {
      generatedAt,
      overallStatus,
      app: {
        name: 'OriginZero',
        version: this.deps.appVersion ?? process.env.npm_package_version ?? '1.0.0',
        nodeVersion: process.version,
        environment: env,
        uptimeSeconds: Math.round(process.uptime()),
      },
      database: {
        driver,
        healthy: dbHealthy,
        latencyMs: dbLatencyMs,
        latestMigrationVersion,
        expectedMigrationVersion,
        migrationStatus,
        ...(dbError ? {error: dbError} : {}),
      },
      storage: {
        driver: storageInfo.driver,
        vaultRootConfigured: Boolean(storageInfo.vaultRootDir),
        s3BucketConfigured: storageInfo.s3BucketConfigured,
        lastIntegrityCheck: lastCheck
          ? {
              checkedAt: lastCheck.checkedAt,
              healthy: lastCheck.healthy,
              totalFilesScanned: lastCheck.totalFilesScanned,
              corruptedCount: lastCheck.corruptedFiles.length,
              missingCount: lastCheck.missingFromDisk.length,
            }
          : null,
      },
      schedulers,
      queues: {
        connectorSyncPending,
        connectorSyncRunning,
        connectorSyncFailed,
        indexingPending,
        indexingRunning,
        indexingFailed,
      },
      providers: {
        totalConfiguredModels,
        activeModels,
        byProvider,
        embeddingProvider,
        encryptionKeyConfigured,
      },
      backups: {
        lastBackupAt: backupStatus.lastBackup?.createdAt ?? null,
        lastBackupId: backupStatus.lastBackup?.backupId ?? null,
        lastBackupDriver: backupStatus.lastBackup?.driver ?? null,
        lastBackupIntegrityPassed: backupStatus.lastBackup?.integrityCheckPassed ?? null,
        lastBackupSizeBytes: backupStatus.lastBackup?.byteSize ?? null,
        lastRestoreTestAt: backupStatus.lastRestoreTest?.verifiedAt ?? null,
        lastRestoreTestPassed: backupStatus.lastRestoreTest?.success ?? null,
        retainedBackupCount: backupStatus.retentionCount,
      },
      warnings,
    };
  }
}
