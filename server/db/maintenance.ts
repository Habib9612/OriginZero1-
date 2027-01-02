import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {getActiveDatabaseDriver, getDatabase} from './index.ts';
import {TOPOLOGICAL_TABLE_ORDER} from './migrationUtility.ts';
import {persistentDb} from './persistentDb.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'originzero.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

export function checkDatabaseHealth(): {
  status: string;
  driver: string;
  dbPath: string;
  sizeBytes: number;
  tables: string[];
} {
  const driver = getActiveDatabaseDriver();
  if (driver === 'postgres') {
    return {
      status: 'healthy',
      driver: 'postgres',
      dbPath: 'postgres',
      sizeBytes: 0,
      tables: [...TOPOLOGICAL_TABLE_ORDER],
    };
  }
  try {
    const stats = fs.statSync(DB_PATH);
    return {
      status: 'healthy',
      driver: 'sqlite',
      dbPath: path.basename(DB_PATH),
      sizeBytes: stats.size,
      tables: [...TOPOLOGICAL_TABLE_ORDER],
    };
  } catch {
    return {
      status: 'unhealthy',
      driver: 'sqlite',
      dbPath: path.basename(DB_PATH),
      sizeBytes: 0,
      tables: [],
    };
  }
}

export async function checkDatabaseHealthAsync(): Promise<{
  status: string;
  healthy: boolean;
  driver: string;
  dbPath: string;
  sizeBytes: number;
  tables: string[];
  details?: Record<string, unknown>;
}> {
  const activeDb = getDatabase();
  const health = await activeDb.checkHealth();
  if (activeDb.driver === 'postgres') {
    return {
      status: health.healthy ? 'healthy' : 'unhealthy',
      healthy: health.healthy,
      driver: 'postgres',
      dbPath: 'postgres',
      sizeBytes: 0,
      tables: health.healthy ? [...TOPOLOGICAL_TABLE_ORDER] : [],
      details: health.details,
    };
  }
  let sizeBytes = 0;
  try {
    sizeBytes = fs.statSync(DB_PATH).size;
  } catch {}
  return {
    status: health.healthy ? 'healthy' : 'unhealthy',
    healthy: health.healthy,
    driver: 'sqlite',
    dbPath: path.basename(DB_PATH),
    sizeBytes,
    tables: health.healthy ? [...TOPOLOGICAL_TABLE_ORDER] : [],
    details: health.details,
  };
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export interface DatabaseBackupResult {
  success: boolean;
  driver: 'sqlite' | 'postgres';
  backupPath: string;
  sizeBytes: number;
  sha256?: string;
  note?: string;
}

export function createDatabaseBackup(): DatabaseBackupResult {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, {recursive: true});
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const driver = getActiveDatabaseDriver();

  if (driver === 'postgres') {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      return {
        success: false,
        driver: 'postgres',
        backupPath: '',
        sizeBytes: 0,
        note: 'DATABASE_URL is not configured; cannot execute pg_dump. Use managed Cloud SQL / PITR backups or set DATABASE_URL.',
      };
    }
    const fileName = `originzero-pg-backup-${timestamp}.dump`;
    const backupPath = path.resolve(BACKUP_DIR, fileName);
    if (!backupPath.startsWith(BACKUP_DIR + path.sep)) {
      return {
        success: false,
        driver: 'postgres',
        backupPath: '',
        sizeBytes: 0,
        note: 'Invalid backup destination path.',
      };
    }
    try {
      execFileSync(
        'pg_dump',
        ['--format=custom', '--no-owner', '--no-privileges', `--file=${backupPath}`, databaseUrl],
        {
          stdio: 'pipe',
          timeout: 120_000,
          env: {...process.env},
        }
      );
      fs.chmodSync(backupPath, 0o600);
      const stats = fs.statSync(backupPath);
      const sha256 = sha256File(backupPath);
      return {
        success: true,
        driver: 'postgres',
        backupPath: fileName,
        sizeBytes: stats.size,
        sha256,
        note: 'PostgreSQL custom-format dump created with pg_dump. Move off-host and do not store alongside ORIGINZERO_MODEL_ENCRYPTION_KEY.',
      };
    } catch (err) {
      try {
        if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
      } catch {}
      const msg = err instanceof Error ? err.message : String(err);
      const missingBinary = /ENOENT/i.test(msg);
      return {
        success: false,
        driver: 'postgres',
        backupPath: '',
        sizeBytes: 0,
        note: missingBinary
          ? 'pg_dump binary is not installed on this host. Install postgresql-client or use managed Cloud SQL automated backups.'
          : 'pg_dump failed while creating backup. Verify database connectivity and permissions.',
      };
    }
  }

  const fileName = `originzero-backup-${timestamp}.db`;
  const backupPath = path.resolve(BACKUP_DIR, fileName);
  if (!backupPath.startsWith(BACKUP_DIR + path.sep)) {
    return {
      success: false,
      driver: 'sqlite',
      backupPath: '',
      sizeBytes: 0,
      note: 'Invalid backup destination path.',
    };
  }
  try {
    persistentDb.backupTo(backupPath);
    try {
      fs.chmodSync(backupPath, 0o600);
    } catch {}
    const stats = fs.statSync(backupPath);
    const sha256 = sha256File(backupPath);
    return {
      success: true,
      driver: 'sqlite',
      backupPath: fileName,
      sizeBytes: stats.size,
      sha256,
    };
  } catch {
    return {
      success: false,
      driver: 'sqlite',
      backupPath: '',
      sizeBytes: 0,
      note: 'SQLite VACUUM INTO backup failed.',
    };
  }
}
