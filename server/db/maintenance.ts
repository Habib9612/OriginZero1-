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

export function createDatabaseBackup(): {
  success: boolean;
  backupPath: string;
  sizeBytes: number;
  note?: string;
} {
  if (getActiveDatabaseDriver() === 'postgres') {
    return {
      success: false,
      backupPath: '',
      sizeBytes: 0,
      note: 'Local SQLite file backups are disabled when running PostgreSQL; use Cloud SQL automated backups.',
    };
  }
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, {recursive: true});
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `originzero-backup-${timestamp}.db`;
  const backupPath = path.join(BACKUP_DIR, fileName);
  try {
    persistentDb.backupTo(backupPath);
    const stats = fs.statSync(backupPath);
    return {
      success: true,
      backupPath: fileName,
      sizeBytes: stats.size,
    };
  } catch {
    return {
      success: false,
      backupPath: '',
      sizeBytes: 0,
    };
  }
}
