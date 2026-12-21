# OriginZero Disaster Recovery Runbook

This runbook documents backup, integrity verification, restore procedures, encryption-key handling, and failure-recovery playbooks for OriginZero (Phases 1–9).

## 1. Target Objectives (RPO / RTO)

| Deployment Profile | Database | Raw Vault Storage | Target RPO | Target RTO |
| :--- | :--- | :--- | :--- | :--- |
| Single-node / Small Team | SQLite (WAL) | Local disk + off-host copy | 1–24 hours (cron frequency) | 15–30 minutes |
| Enterprise / Multi-instance | PostgreSQL 15+ (PITR) | S3-compatible / GCS object storage (versioned) | <= 5 minutes (WAL archiving) | <= 30 minutes |

> **Security Rule**: Never store `ORIGINZERO_MODEL_ENCRYPTION_KEY`, `ORIGINZERO_SESSION_SECRET`, `ORIGINZERO_ADMIN_KEY`, database passwords, or S3 credentials in the same directory or bucket as backups. Keep encryption keys in a separate secret manager or KMS with independent access controls.

## 2. Database Backup Procedures

### SQLite (WAL-Safe Hot Backups)

OriginZero's `BackupService` (`server/model-intelligence/operations/backupService.ts`) performs atomic hot backups using SQLite's `VACUUM INTO`, runs `PRAGMA integrity_check`, captures per-table row counts, and records a SHA-256 manifest (`.manifest.json`) plus `backup_status.json`:

1. Trigger via admin API: `POST /api/model-intelligence/observability/backups/verify` (requires `admin` or `owner` role) or invoke `backupService.createSqliteBackup(dbPath)` in a scheduled cron job.
2. Verify the generated manifest contains `integrityCheckPassed: true`.
3. Replicate the `.db` and `.manifest.json` files to an encrypted off-host location (do **not** copy `.env` or secret files).
4. Prune old snapshots using `backupService.pruneBackups(maxKeep)` (default retention: 7 daily + 4 weekly snapshots externally).

### PostgreSQL / Cloud SQL

1. Enable managed automated backups and Point-in-Time Recovery (PITR) with at least 7–30 days retention.
2. Take logical pre-migration snapshots before applying schema upgrades:

```bash
pg_dump --format=custom --no-owner \
  --file="originzero-$(date -u +%Y%m%dT%H%M%SZ).dump" \
  "$DATABASE_URL"
sha256sum originzero-*.dump > originzero.dump.sha256
```

3. Verify the logical dump archive integrity regularly:

```bash
sha256sum -c originzero.dump.sha256
pg_restore --list originzero-*.dump > /dev/null
```

## 3. Raw Vault Backup & Integrity Verification

The Raw Vault (`mi_artifact_versions` + content-addressed `blobs/<aa>/<bb>/<sha256>.bin`) is immutable by design.

- **Local filesystem adapter**: Run `backupService.backupLocalRawVault(vaultRootDir, backupDestinationDir)` to copy verified blobs incrementally (skips unchanged blobs matching SHA-256; refuses to copy corrupted source blobs). Run `backupService.verifyLocalRawVaultIntegrity(vaultRootDir, expectedStorageKeys)` to scan for bit-rot or missing objects.
- **S3-compatible / GCS object storage**: Enable bucket versioning, default encryption at rest (SSE-KMS or provider-managed), and cross-region replication. Keep write permissions separate from delete permissions (object lock / retention policy where supported).

## 4. Restore Procedures

### SQLite Restore (Verified Staging First)

Never overwrite the live database file directly before validating the backup:

1. Stop the OriginZero app process (ensures no active writers or WAL checkpoints in flight).
2. Restore into a staging path using `backupService.restoreAndVerifySqliteBackup(manifest, '/path/to/staging.db')`.
   - Validates SHA-256 checksum against the manifest before copying.
   - Runs `PRAGMA integrity_check` and compares table row counts.
3. Keep the old database file aside as `originzero.db.pre-restore`.
4. Remove stale `-wal` and `-shm` files for the replaced DB path, atomically move `staging.db` into place (`0600` permissions), and restart OriginZero.
5. Verify `/api/health`, `/api/ready`, and the ModelOps **Readiness** tab.

### PostgreSQL Restore

1. Provision a clean recovery database instance or target schema (never restore blindly over a healthy production instance).
2. Restore from PITR to the desired timestamp, or restore a logical dump:

```bash
pg_restore --clean --if-exists --no-owner \
  --dbname="$RECOVERY_DATABASE_URL" \
  originzero-YYYYMMDDTHHMMSSZ.dump
```

3. Run migrations check (`runPostgresMigrations` executes automatically on startup when `ORIGINZERO_DATABASE_DRIVER=postgres` and validates checksums).
4. Cross-check row counts for `mi_artifacts`, `mi_artifact_versions`, `mi_spaces`, `mi_model_connections`, `mi_observability_traces`, and `audit_logs`.
5. Run Raw Vault integrity scan against `mi_artifact_versions.storage_key` values.
6. Cut over `DATABASE_URL` and restart application instances.

## 5. Encryption Key Recovery & Rotation

- Encrypted BYOM provider API keys and connector credentials are encrypted at rest with AES-256-GCM using `ORIGINZERO_MODEL_ENCRYPTION_KEY`.
- If the database is restored without the matching encryption key, **all stored provider and connector credentials become undecryptable** and must be re-entered by customers.
- Store `ORIGINZERO_MODEL_ENCRYPTION_KEY` in a dedicated KMS/secret manager with audited backup/escrow separate from database and Vault backups.
- To rotate credentials after suspected exposure: rotate the key in the secret manager, re-save affected provider/connector credentials via the dashboard, and revoke old provider API keys at the upstream vendor.

## 6. Failure Scenario Playbooks

| Scenario | Detection | Recovery Action |
| :--- | :--- | :--- |
| Corrupted Raw Vault blob | `BLOB_INTEGRITY_MISMATCH` error on upload/read or failed Vault integrity scan | Quarantine affected blob, restore verified copy matching `<sha256>.bin` from off-host backup or versioned S3 object version, re-run integrity scan. |
| Accidental migration regression | Startup migration checksum error or failed smoke test | Roll back application container and execute matching `server/db/migrations/NNN_*.down.sql` or restore pre-migration snapshot. |
| PostgreSQL connection drop / failover | `/api/ready` unhealthy, elevated trace errors | App pool reconnects automatically on transient disconnects; verify `SELECT 1` recovery via `/api/ready`, then inspect failed connector/indexing jobs and retry. |
| External BYOM / embedding outage | Elevated `byom_inference` error rate, ModelOps alert | Hybrid retrieval falls back to lexical search when embeddings degrade; switch workspace default model to an alternate healthy provider without rebuilding Knowledge Spaces. |
| Stuck scheduler / connector sync | Growing queue depth in ModelOps Readiness tab | Restart app process cleanly (SIGTERM drains in-flight work); circuit breakers isolate persistently failing connectors. |

## 7. Restore Drill Cadence

- Perform a staging restore drill **monthly** (and before any major schema migration).
- Confirm SHA-256 manifest match, `PRAGMA integrity_check === 'ok'` (or `pg_restore` exit 0), Raw Vault blob verification, and login + retrieval smoke test on the restored copy.
- Record drill timestamps in the ModelOps **Readiness** panel (`backup_status.json`).
