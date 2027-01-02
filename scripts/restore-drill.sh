#!/usr/bin/env bash
# OriginZero Backup & Restore Drill
# Verifies backups are truly restorable on SQLite (default) or PostgreSQL.
# Usage:
#   bash scripts/restore-drill.sh
#   ORIGINZERO_DATABASE_DRIVER=postgres DATABASE_URL=... RECOVERY_DATABASE_URL=... bash scripts/restore-drill.sh
set -euo pipefail

DRIVER="${ORIGINZERO_DATABASE_DRIVER:-sqlite}"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/oz-restore-drill-XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "== OriginZero Restore Drill (driver=${DRIVER}) =="

if [[ "$DRIVER" == "postgres" ]]; then
  if [[ -z "${DATABASE_URL:-}" ]]; then
    echo "FAIL: DATABASE_URL is required for PostgreSQL restore drill." >&2
    exit 1
  fi
  if [[ -z "${RECOVERY_DATABASE_URL:-}" ]]; then
    echo "FAIL: RECOVERY_DATABASE_URL (clean scratch database) is required for PostgreSQL restore drill." >&2
    exit 1
  fi
  if ! command -v pg_dump >/dev/null 2>&1 || ! command -v pg_restore >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
    echo "FAIL: pg_dump, pg_restore, and psql must be installed on this host." >&2
    exit 1
  fi

  DUMP_FILE="${TMP_DIR}/originzero-drill.dump"
  echo "1. Creating PostgreSQL custom-format dump..."
  pg_dump --format=custom --no-owner --no-privileges --file="$DUMP_FILE" "$DATABASE_URL"
  SHA="$(sha256sum "$DUMP_FILE" | awk '{print $1}')"
  echo "   Dump size: $(wc -c < "$DUMP_FILE") bytes | sha256=${SHA}"

  echo "2. Verifying archive TOC..."
  pg_restore --list "$DUMP_FILE" >/dev/null

  echo "3. Restoring into RECOVERY_DATABASE_URL..."
  pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$RECOVERY_DATABASE_URL" "$DUMP_FILE"

  echo "4. Verifying row counts across major tables..."
  for tbl in organizations api_keys mi_datasets gie_entities; do
    EXISTS="$(psql "$RECOVERY_DATABASE_URL" -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='${tbl}'")"
    if [[ "$EXISTS" == "1" ]]; then
      SRC_CNT="$(psql "$DATABASE_URL" -tAc "SELECT count(*) FROM ${tbl}")"
      DST_CNT="$(psql "$RECOVERY_DATABASE_URL" -tAc "SELECT count(*) FROM ${tbl}")"
      if [[ "$SRC_CNT" != "$DST_CNT" ]]; then
        echo "   FAIL ${tbl}: source=${SRC_CNT} restored=${DST_CNT}" >&2
        exit 1
      fi
      echo "   PASS ${tbl}: ${DST_CNT} rows"
    else
      echo "   SKIP ${tbl}: table not present"
    fi
  done

  echo "PASS: PostgreSQL restore drill succeeded."
  exit 0
fi

# SQLite mode (runs self-contained via Node 22 node:sqlite + persistentDb.backupTo)
SOURCE_DB="${ORIGINZERO_SQLITE_PATH:-$(pwd)/data/originzero.db}"
DRILL_DB="${TMP_DIR}/source.db"
BACKUP_DB="${TMP_DIR}/backup.db"
RESTORED_DB="${TMP_DIR}/restored.db"

node --input-type=module -e '
import fs from "node:fs";
import crypto from "node:crypto";
import {DatabaseSync} from "node:sqlite";

const sourcePath = process.argv[1];
const drillPath = process.argv[2];
const backupPath = process.argv[3];
const restoredPath = process.argv[4];

if (fs.existsSync(sourcePath)) {
  fs.copyFileSync(sourcePath, drillPath);
  console.log(`1. Using snapshot of existing database: ${sourcePath}`);
} else {
  console.log("1. No existing SQLite DB found; creating populated drill fixture database.");
  const seed = new DatabaseSync(drillPath);
  seed.exec(`
    CREATE TABLE organizations (org_id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE api_keys (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL);
    CREATE TABLE mi_datasets (dataset_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL);
    CREATE TABLE gie_entities (entity_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL);
  `);
  seed.prepare("INSERT INTO organizations VALUES (?, ?)").run("org_drill_1", "Drill Org");
  seed.prepare("INSERT INTO api_keys VALUES (?, ?)").run("key_drill_1", "org_drill_1");
  seed.prepare("INSERT INTO mi_datasets VALUES (?, ?)").run("ds_drill_1", "org_drill_1");
  seed.prepare("INSERT INTO gie_entities VALUES (?, ?)").run("ent_drill_1", "org_drill_1");
  seed.close();
}

const src = new DatabaseSync(drillPath);
src.exec("PRAGMA journal_mode = WAL;");
console.log("2. Creating WAL-safe backup via VACUUM INTO...");
src.prepare("VACUUM INTO ?").run(backupPath);

const hash = crypto.createHash("sha256").update(fs.readFileSync(backupPath)).digest("hex");
const size = fs.statSync(backupPath).size;
console.log(`   Backup size: ${size} bytes | sha256=${hash}`);

console.log("3. Restoring backup into clean staging path...");
fs.copyFileSync(backupPath, restoredPath);

const dst = new DatabaseSync(restoredPath);
const integrity = dst.prepare("PRAGMA integrity_check").get();
if (!integrity || String(Object.values(integrity)[0]).toLowerCase() !== "ok") {
  console.error("FAIL: PRAGMA integrity_check failed:", integrity);
  process.exit(1);
}
console.log("   PRAGMA integrity_check: ok");

console.log("4. Verifying row counts across major tables...");
const tables = ["organizations", "api_keys", "mi_datasets", "gie_entities"];
let checked = 0;
for (const tbl of tables) {
  const srcExists = src.prepare("SELECT name FROM sqlite_master WHERE type = '\''table'\'' AND name = ?").get(tbl);
  const dstExists = dst.prepare("SELECT name FROM sqlite_master WHERE type = '\''table'\'' AND name = ?").get(tbl);
  if (!srcExists) {
    console.log(`   SKIP ${tbl}: table not present in source`);
    continue;
  }
  if (!dstExists) {
    console.error(`   FAIL ${tbl}: missing from restored database!`);
    process.exit(1);
  }
  const srcCount = Number(src.prepare(`SELECT count(*) AS c FROM "${tbl}"`).get().c);
  const dstCount = Number(dst.prepare(`SELECT count(*) AS c FROM "${tbl}"`).get().c);
  if (srcCount !== dstCount) {
    console.error(`   FAIL ${tbl}: source=${srcCount} restored=${dstCount}`);
    process.exit(1);
  }
  console.log(`   PASS ${tbl}: ${dstCount} rows`);
  checked += 1;
}

src.close();
dst.close();
if (checked === 0) {
  console.warn("WARN: No major tables matched; verify source database path.");
}
console.log("PASS: SQLite restore drill succeeded.");
' "$SOURCE_DB" "$DRILL_DB" "$BACKUP_DB" "$RESTORED_DB"
