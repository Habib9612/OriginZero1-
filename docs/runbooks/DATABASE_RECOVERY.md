# Database Recovery Runbook

Command-level recovery for SQLite (single-node) and PostgreSQL / Cloud SQL. See also [`docs/DISASTER_RECOVERY.md`](../DISASTER_RECOVERY.md) and [`docs/BACKUP_RESTORE.md`](../BACKUP_RESTORE.md).

## 1. Restore From Automated Backup Drill

### SQLite
```bash
# Stop the running service before replacing the database file
docker compose -f docker-compose.prod.yml stop app

# Verify backup integrity and restore
sqlite3 backups/originzero-latest.db "PRAGMA integrity_check;"
cp data/originzero.db data/originzero.db.pre-restore
cp backups/originzero-latest.db data/originzero.db

docker compose -f docker-compose.prod.yml start app
curl -fsS http://localhost:3000/api/ready
```

### PostgreSQL
```bash
# Verify target DB exists, then restore dump cleanly
psql "$DATABASE_URL" -c "SELECT version();"
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" backups/originzero-latest.dump

# Confirm latest migration version
psql "$DATABASE_URL" -c "SELECT version, name, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 5;"
```

## 2. Point-in-Time Recovery (Cloud SQL)

```bash
# Clone to a new instance at a specific UTC timestamp (never overwrite live first)
gcloud sql instances clone <INSTANCE_NAME> <INSTANCE_NAME>-pitr-$(date +%Y%m%d%H%M) \
  --point-in-time="2027-01-02T12:00:00Z"

# Verify row counts & schema integrity on the clone, then swap DATABASE_URL secret and redeploy
```

## 3. Migration Failed Mid-Deploy

OriginZero wraps each PostgreSQL migration in a transaction with SHA-256 checksum tracking (`schema_migrations`).

```bash
# 1. Inspect the last applied migration
psql "$DATABASE_URL" -c "SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version DESC LIMIT 5;"

# 2. If the migration rolled back cleanly, roll back the app container to the previous tag
#    (the DB remains consistent at the previous version).

# 3. If a non-transactional statement partially applied, restore from pre-deploy snapshot
#    or apply the matching down migration manually:
psql "$DATABASE_URL" -f server/db/migrations/<VERSION>_<NAME>.down.sql
psql "$DATABASE_URL" -c "DELETE FROM schema_migrations WHERE version = <VERSION>;"
```

Never edit an already-applied migration file in place; always add a new numbered migration.
