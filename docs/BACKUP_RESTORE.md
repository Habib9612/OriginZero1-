# OriginZero Backup & Restore Guide

> **Verification status**: The SQLite restore drill (`scripts/restore-drill.sh`) has been executed and verified against a WAL-mode SQLite database in this environment. The PostgreSQL restore drill (`pg_dump` / `pg_restore` / `psql`) is implemented in the same script and in `server/db/maintenance.ts`, but **has not been executed against a live PostgreSQL instance in this container** because no Postgres server or `pg_dump` binary is present here. Run the Postgres drill in staging before launch.

## 1. Target RPO & RTO

| Deployment Mode | Database | Raw Vault | Target RPO | Target RTO |
| :--- | :--- | :--- | :--- | :--- |
| Single-node | SQLite (WAL) | Local disk + off-host replica | 1–24 hours (depends on cron) | 15–30 minutes |
| Multi-instance / Production | PostgreSQL 15+ (PITR) | Versioned S3/GCS object storage | <= 5 minutes (WAL archiving) | <= 30 minutes |

## 2. Creating Backups

### Admin API (`POST /api/db/backup`)
Requires `ORIGINZERO_ADMIN_KEY` in production.

- **SQLite mode**: Uses atomic `VACUUM INTO` (includes un-checkpointed WAL pages), sets `chmod 600`, computes and returns a SHA-256 checksum, and writes to `data/backups/originzero-backup-<timestamp>.db`.
- **PostgreSQL mode**: Executes `pg_dump --format=custom --no-owner --no-privileges` via `execFileSync` (no shell interpolation) using `DATABASE_URL`, sets `chmod 600`, computes SHA-256 checksum, and writes to `data/backups/originzero-pg-backup-<timestamp>.dump`. If `pg_dump` or `DATABASE_URL` is missing, the endpoint returns an honest failure with guidance instead of faking success.

### Off-Host Storage & Key Separation
- Always replicate backup artifacts off-host to an encrypted object store (S3 / GCS / R2) with versioning and lifecycle retention (suggested: 7 daily + 4 weekly + 3 monthly).
- **Never** store `ORIGINZERO_MODEL_ENCRYPTION_KEY`, `ORIGINZERO_ADMIN_KEY`, `ORIGINZERO_SESSION_SECRET`, or `.env` alongside database backups. Keep encryption keys in a separate secret manager or KMS with independent access control.

### Example Cron Schedule (UTC)
```cron
# SQLite hourly hot backup + off-host sync (adjust bucket/endpoint)
0 * * * * cd /opt/originzero && curl -sf -X POST -H "X-API-Key: ${ORIGINZERO_ADMIN_KEY}" http://127.0.0.1:3000/api/db/backup >> /var/log/oz-backup.log 2>&1 && aws s3 sync /opt/originzero/data/backups s3://YOUR_PRIVATE_BUCKET/originzero/db/ --sse AES256

# PostgreSQL daily logical dump (in addition to managed PITR)
15 2 * * * pg_dump --format=custom --no-owner --no-privileges --file="/tmp/oz-$(date -u +\%Y\%m\%dT\%H\%M\%SZ).dump" "$DATABASE_URL" && aws s3 cp /tmp/oz-*.dump s3://YOUR_PRIVATE_BUCKET/originzero/pg/ --sse AES256 && rm -f /tmp/oz-*.dump
```

## 3. Running the Restore Drill

`scripts/restore-drill.sh` creates a fresh backup, restores it into a clean staging database, verifies SQLite integrity (`PRAGMA integrity_check`) or PostgreSQL TOC (`pg_restore --list`), checks row counts across major tables (`organizations`, `api_keys`, `mi_datasets`, `gie_entities`), and reports `PASS` or `FAIL`:

```bash
# SQLite (self-contained, cleans up temp files automatically)
bash scripts/restore-drill.sh

# PostgreSQL (requires a clean scratch RECOVERY_DATABASE_URL and pg client tools)
ORIGINZERO_DATABASE_DRIVER=postgres \
DATABASE_URL="postgres://..." \
RECOVERY_DATABASE_URL="postgres://..." \
bash scripts/restore-drill.sh
```

## 4. Restoring in Production

### SQLite
1. Stop OriginZero so no writers remain active.
2. Copy the verified backup to a staging file and verify its SHA-256 checksum matches the manifest/log.
3. Run `PRAGMA integrity_check;` on the staging copy.
4. Move the existing `data/originzero.db` aside as `data/originzero.db.pre-restore`, remove stale `-wal` and `-shm` files, atomically move the staging copy into place (`chmod 600`), and restart OriginZero.
5. Verify `GET /api/health` and `GET /api/ready`.

### PostgreSQL
1. Provision a clean recovery database (never restore blindly over a healthy primary).
2. Restore with PITR or `pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$RECOVERY_DATABASE_URL" originzero-pg-backup-*.dump`.
3. Cross-check row counts on `organizations`, `api_keys`, `mi_datasets`, and `gie_entities` (if GIE is enabled).
4. Point `DATABASE_URL` at the recovery database and restart OriginZero.

## 5. Drill Cadence
- Run `scripts/restore-drill.sh` **monthly** and before every major database migration.
- Confirm that the accompanying `ORIGINZERO_MODEL_ENCRYPTION_KEY` escrow in your secret manager can still decrypt a test BYOM credential after restore.
