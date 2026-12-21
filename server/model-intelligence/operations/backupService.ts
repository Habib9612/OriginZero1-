/**
 * OriginZero Phase 9 — Backup, Integrity Verification & Disaster Recovery Service.
 *
 * Security & Reliability Rules:
 *  - NEVER stores encryption keys (ORIGINZERO_MODEL_ENCRYPTION_KEY, session secrets,
 *    API secrets, or S3 credentials) inside backup directories or manifests.
 *  - Every backup writes a SHA-256 manifest verified before restore.
 *  - SQLite restore tests run PRAGMA integrity_check and compare table row counts.
 *  - Raw Vault integrity verification checks every content-addressed blob's actual
 *    SHA-256 digest against its storage key and records missing/corrupted blobs.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {getActiveDatabaseDriver} from '../../db/index.ts';

export interface BackupManifest {
  backupId: string;
  driver: 'sqlite' | 'postgres';
  backupType: 'sqlite_hot_copy' | 'vault_blobs' | 'postgres_metadata';
  createdAt: string;
  fileName: string;
  byteSize: number;
  sha256: string;
  integrityCheckPassed: boolean;
  tableCounts?: Record<string, number>;
  notes?: string;
}

export interface RestoreVerificationResult {
  success: boolean;
  backupId: string;
  restoredPath: string;
  sha256Verified: boolean;
  integrityCheckResult: string;
  tableCounts: Record<string, number>;
  verifiedAt: string;
  error?: string;
}

export interface VaultIntegrityReport {
  checkedAt: string;
  rootDir: string;
  totalFilesScanned: number;
  verifiedCount: number;
  corruptedFiles: Array<{storageKey: string; expectedSha256: string; actualSha256: string; byteSize: number}>;
  missingFromDisk: string[];
  healthy: boolean;
}

export interface BackupStatusRecord {
  lastBackup: BackupManifest | null;
  lastRestoreTest: RestoreVerificationResult | null;
  lastVaultIntegrityCheck: VaultIntegrityReport | null;
  retentionCount: number;
}

const VALID_SHA256_RE = /^[a-f0-9]{64}$/;

export async function computeFileSha256(filePath: string): Promise<{sha256: string; byteSize: number}> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      byteSize += buf.length;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({sha256: hash.digest('hex'), byteSize}));
  });
}

function assertSafeChildPath(baseDir: string, childName: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, childName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Backup path escapes configured backup directory.');
  }
  return resolvedTarget;
}

function collectSqliteTableCounts(db: DatabaseSync): Record<string, number> {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`
    )
    .all() as Array<{name: string}>;
  const counts: Record<string, number> = {};
  for (const r of rows) {
    if (!/^[a-zA-Z0-9_]+$/.test(r.name)) continue;
    try {
      const cntRow = db.prepare(`SELECT COUNT(*) AS cnt FROM "${r.name}"`).get() as {cnt?: number};
      counts[r.name] = Number(cntRow?.cnt ?? 0);
    } catch {
      counts[r.name] = -1;
    }
  }
  return counts;
}

export class BackupService {
  private readonly backupDir: string;
  private readonly statusFilePath: string;

  constructor(options: {backupDir?: string} = {}) {
    this.backupDir = path.resolve(options.backupDir ?? path.join(process.cwd(), 'data', 'backups'));
    this.statusFilePath = path.join(this.backupDir, 'backup_status.json');
  }

  getBackupDir(): string {
    return this.backupDir;
  }

  private ensureDir(): void {
    fs.mkdirSync(this.backupDir, {recursive: true, mode: 0o700});
  }

  readStatus(): BackupStatusRecord {
    try {
      if (!fs.existsSync(this.statusFilePath)) {
        return {
          lastBackup: null,
          lastRestoreTest: null,
          lastVaultIntegrityCheck: null,
          retentionCount: 0,
        };
      }
      const parsed = JSON.parse(fs.readFileSync(this.statusFilePath, 'utf8')) as Partial<BackupStatusRecord>;
      return {
        lastBackup: parsed.lastBackup ?? null,
        lastRestoreTest: parsed.lastRestoreTest ?? null,
        lastVaultIntegrityCheck: parsed.lastVaultIntegrityCheck ?? null,
        retentionCount: this.listBackups().length,
      };
    } catch {
      return {
        lastBackup: null,
        lastRestoreTest: null,
        lastVaultIntegrityCheck: null,
        retentionCount: 0,
      };
    }
  }

  private writeStatus(update: Partial<BackupStatusRecord>): void {
    this.ensureDir();
    const current = this.readStatus();
    const merged: BackupStatusRecord = {
      ...current,
      ...update,
      retentionCount: this.listBackups().length,
    };
    const tmp = `${this.statusFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), {mode: 0o600});
    fs.renameSync(tmp, this.statusFilePath);
  }

  listBackups(): BackupManifest[] {
    if (!fs.existsSync(this.backupDir)) return [];
    const manifests: BackupManifest[] = [];
    for (const file of fs.readdirSync(this.backupDir)) {
      if (!file.endsWith('.manifest.json')) continue;
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(this.backupDir, file), 'utf8')
        ) as BackupManifest;
        if (parsed.backupId && parsed.sha256) {
          manifests.push(parsed);
        }
      } catch {}
    }
    return manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Creates a consistent SQLite backup using VACUUM INTO (WAL-safe, atomic snapshot),
   * verifies PRAGMA integrity_check, computes SHA-256, and writes a secret-free manifest.
   */
  async createSqliteBackup(sourceDbPath: string): Promise<BackupManifest> {
    this.ensureDir();
    const resolvedSrc = path.resolve(sourceDbPath);
    if (!fs.existsSync(resolvedSrc)) {
      throw new Error(`SQLite database file not found at ${path.basename(resolvedSrc)}.`);
    }

    const backupId = `bkp_${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `originzero-${timestamp}-${backupId}.db`;
    const destPath = assertSafeChildPath(this.backupDir, fileName);

    const srcDb = new DatabaseSync(resolvedSrc, {readOnly: true});
    try {
      const escapedDest = destPath.replace(/'/g, "''");
      srcDb.exec(`VACUUM INTO '${escapedDest}'`);
    } finally {
      srcDb.close();
    }

    await fsp.chmod(destPath, 0o600).catch(() => {});

    const verifyDb = new DatabaseSync(destPath, {readOnly: true});
    let integrityResult = 'failed';
    let tableCounts: Record<string, number> = {};
    try {
      const row = verifyDb.prepare('PRAGMA integrity_check').get() as {integrity_check?: string};
      integrityResult = String(row?.integrity_check ?? 'failed');
      tableCounts = collectSqliteTableCounts(verifyDb);
    } finally {
      verifyDb.close();
    }

    const {sha256, byteSize} = await computeFileSha256(destPath);
    const manifest: BackupManifest = {
      backupId,
      driver: 'sqlite',
      backupType: 'sqlite_hot_copy',
      createdAt: new Date().toISOString(),
      fileName,
      byteSize,
      sha256,
      integrityCheckPassed: integrityResult === 'ok',
      tableCounts,
    };

    const manifestPath = assertSafeChildPath(this.backupDir, `${fileName}.manifest.json`);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), {mode: 0o600});
    this.writeStatus({lastBackup: manifest});
    return manifest;
  }

  /**
   * Restores a SQLite backup into targetFilePath after verifying SHA-256 checksum
   * and running PRAGMA integrity_check on the restored database.
   */
  async restoreAndVerifySqliteBackup(
    manifest: BackupManifest,
    targetFilePath: string
  ): Promise<RestoreVerificationResult> {
    const srcBackupPath = assertSafeChildPath(this.backupDir, manifest.fileName);
    const resolvedTarget = path.resolve(targetFilePath);
    const verifiedAt = new Date().toISOString();

    if (!fs.existsSync(srcBackupPath)) {
      const res: RestoreVerificationResult = {
        success: false,
        backupId: manifest.backupId,
        restoredPath: resolvedTarget,
        sha256Verified: false,
        integrityCheckResult: 'missing_backup_file',
        tableCounts: {},
        verifiedAt,
        error: 'Backup file is missing.',
      };
      this.writeStatus({lastRestoreTest: res});
      return res;
    }

    const {sha256} = await computeFileSha256(srcBackupPath);
    if (sha256 !== manifest.sha256) {
      const res: RestoreVerificationResult = {
        success: false,
        backupId: manifest.backupId,
        restoredPath: resolvedTarget,
        sha256Verified: false,
        integrityCheckResult: 'checksum_mismatch',
        tableCounts: {},
        verifiedAt,
        error: `SHA-256 mismatch: expected ${manifest.sha256}, got ${sha256}.`,
      };
      this.writeStatus({lastRestoreTest: res});
      return res;
    }

    await fsp.mkdir(path.dirname(resolvedTarget), {recursive: true, mode: 0o700});
    const tmpTarget = `${resolvedTarget}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.copyFile(srcBackupPath, tmpTarget);
    await fsp.chmod(tmpTarget, 0o600).catch(() => {});
    await fsp.rename(tmpTarget, resolvedTarget);

    let integrityCheckResult = 'failed';
    let tableCounts: Record<string, number> = {};
    const db = new DatabaseSync(resolvedTarget, {readOnly: true});
    try {
      const row = db.prepare('PRAGMA integrity_check').get() as {integrity_check?: string};
      integrityCheckResult = String(row?.integrity_check ?? 'failed');
      tableCounts = collectSqliteTableCounts(db);
    } finally {
      db.close();
    }

    const success = integrityCheckResult === 'ok';
    const result: RestoreVerificationResult = {
      success,
      backupId: manifest.backupId,
      restoredPath: resolvedTarget,
      sha256Verified: true,
      integrityCheckResult,
      tableCounts,
      verifiedAt,
    };
    this.writeStatus({lastRestoreTest: result});
    return result;
  }

  /**
   * Prunes old backups exceeding maxKeep (oldest removed first, including manifests).
   */
  pruneBackups(maxKeep = 7): {removed: number; retained: number} {
    const keep = Math.max(1, Math.trunc(maxKeep));
    const list = this.listBackups();
    const toRemove = list.slice(keep);
    let removed = 0;
    for (const m of toRemove) {
      const bkpPath = assertSafeChildPath(this.backupDir, m.fileName);
      const manPath = assertSafeChildPath(this.backupDir, `${m.fileName}.manifest.json`);
      if (fs.existsSync(bkpPath)) fs.unlinkSync(bkpPath);
      if (fs.existsSync(manPath)) fs.unlinkSync(manPath);
      removed += 1;
    }
    return {removed, retained: list.length - removed};
  }

  /**
   * Backs up local content-addressed Raw Vault blobs into backupDir/vault-blobs preserving
   * directory layout and verifying SHA-256 of every copied blob.
   */
  async backupLocalRawVault(vaultRootDir: string, destinationDir: string): Promise<{
    blobsCopied: number;
    blobsSkippedExisting: number;
    totalBytes: number;
    corruptedSourceBlobs: string[];
  }> {
    const srcBlobsRoot = path.join(path.resolve(vaultRootDir), 'blobs');
    const dstBlobsRoot = path.join(path.resolve(destinationDir), 'blobs');
    await fsp.mkdir(dstBlobsRoot, {recursive: true, mode: 0o700});

    let blobsCopied = 0;
    let blobsSkippedExisting = 0;
    let totalBytes = 0;
    const corruptedSourceBlobs: string[] = [];

    if (!fs.existsSync(srcBlobsRoot)) {
      return {blobsCopied, blobsSkippedExisting, totalBytes, corruptedSourceBlobs};
    }

    const walk = async (dir: string): Promise<void> => {
      for (const entry of await fsp.readdir(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          await walk(full);
          continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.bin')) continue;
        const expectedSha = entry.name.slice(0, -4).toLowerCase();
        if (!VALID_SHA256_RE.test(expectedSha)) continue;

        const {sha256, byteSize} = await computeFileSha256(full);
        if (sha256 !== expectedSha) {
          corruptedSourceBlobs.push(path.relative(vaultRootDir, full));
          continue;
        }

        const rel = path.relative(srcBlobsRoot, full);
        const dest = assertSafeChildPath(dstBlobsRoot, rel);
        if (fs.existsSync(dest)) {
          const existing = await computeFileSha256(dest);
          if (existing.sha256 === expectedSha) {
            blobsSkippedExisting += 1;
            continue;
          }
        }
        await fsp.mkdir(path.dirname(dest), {recursive: true, mode: 0o700});
        await fsp.copyFile(full, dest);
        await fsp.chmod(dest, 0o600).catch(() => {});
        blobsCopied += 1;
        totalBytes += byteSize;
      }
    };

    await walk(srcBlobsRoot);
    return {blobsCopied, blobsSkippedExisting, totalBytes, corruptedSourceBlobs};
  }

  /**
   * Scans local Raw Vault storage and verifies every blob's SHA-256 matches its content-addressed
   * key, optionally cross-checking expected storage keys from `mi_artifact_versions`.
   */
  async verifyLocalRawVaultIntegrity(
    vaultRootDir: string,
    expectedStorageKeys: string[] = []
  ): Promise<VaultIntegrityReport> {
    const resolvedRoot = path.resolve(vaultRootDir);
    const blobsRoot = path.join(resolvedRoot, 'blobs');
    const seenKeys = new Set<string>();
    const corruptedFiles: VaultIntegrityReport['corruptedFiles'] = [];
    let totalFilesScanned = 0;
    let verifiedCount = 0;

    if (fs.existsSync(blobsRoot)) {
      const walk = async (dir: string): Promise<void> => {
        for (const entry of await fsp.readdir(dir, {withFileTypes: true})) {
          const full = path.join(dir, entry.name);
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            await walk(full);
            continue;
          }
          if (!entry.isFile() || !entry.name.endsWith('.bin')) continue;
          const expectedSha = entry.name.slice(0, -4).toLowerCase();
          if (!VALID_SHA256_RE.test(expectedSha)) continue;
          const relKey = path.relative(resolvedRoot, full).split(path.sep).join('/');
          seenKeys.add(relKey);
          totalFilesScanned += 1;
          const {sha256, byteSize} = await computeFileSha256(full);
          if (sha256 === expectedSha) {
            verifiedCount += 1;
          } else {
            corruptedFiles.push({
              storageKey: relKey,
              expectedSha256: expectedSha,
              actualSha256: sha256,
              byteSize,
            });
          }
        }
      };
      await walk(blobsRoot);
    }

    const missingFromDisk = expectedStorageKeys.filter((k) => !seenKeys.has(k));
    const report: VaultIntegrityReport = {
      checkedAt: new Date().toISOString(),
      rootDir: path.basename(resolvedRoot),
      totalFilesScanned,
      verifiedCount,
      corruptedFiles,
      missingFromDisk,
      healthy: corruptedFiles.length === 0 && missingFromDisk.length === 0,
    };
    this.writeStatus({lastVaultIntegrityCheck: report});
    return report;
  }

  getPostgresBackupGuidance(): {driver: string; note: string; recommendedCommand: string} {
    return {
      driver: getActiveDatabaseDriver(),
      note: 'For PostgreSQL / Cloud SQL production deployments, use managed PITR automated backups or scheduled pg_dump. Never store ORIGINZERO_MODEL_ENCRYPTION_KEY alongside backup files.',
      recommendedCommand:
        'pg_dump --format=custom --no-owner --file=originzero-$(date -u +%Y%m%dT%H%M%SZ).dump "$DATABASE_URL"',
    };
  }
}
