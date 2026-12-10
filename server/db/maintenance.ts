import fs from 'node:fs';
import path from 'node:path';
import {persistentDb} from './persistentDb.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'originzero.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

export function checkDatabaseHealth(): {status: string; dbPath: string; sizeBytes: number; tables: string[]} {
  try {
    const stats = fs.statSync(DB_PATH);
    return {
      status: 'healthy',
      dbPath: path.basename(DB_PATH),
      sizeBytes: stats.size,
      tables: [
        'users',
        'api_keys',
        'waitlist_submissions',
        'retrieval_history',
        'website_intelligence_profiles',
        'usage_statistics',
        'sir_domain_profiles',
        'sir_capabilities',
        'sir_discovery_evidence',
        'sir_path_profiles',
        'sir_freshness_observations',
        'sir_discovery_schedule',
        'benchmark_runs',
        'benchmark_results',
      ],
    };
  } catch {
    return {
      status: 'unhealthy',
      dbPath: path.basename(DB_PATH),
      sizeBytes: 0,
      tables: [],
    };
  }
}

export function createDatabaseBackup(): {success: boolean; backupPath: string; sizeBytes: number} {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, {recursive: true});
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `originzero-backup-${timestamp}.db`;
  const backupPath = path.join(BACKUP_DIR, fileName);
  try {
    fs.copyFileSync(DB_PATH, backupPath);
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
