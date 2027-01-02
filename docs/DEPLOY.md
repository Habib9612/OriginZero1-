# OriginZero Deploy & Rollback Guide

Standard production release flow from commit to verified live deployment and safe rollback. See `docs/PRODUCTION_DEPLOY.md` for initial host provisioning and multi-node Docker Compose topology.

---

## 1. Pre-Deploy Verification

Run clean typechecking, unit/security suites, UI tests, and full production bundle build before tagging or pushing:

```bash
npm ci
npm run lint
npm test
npm run test:ui
npm run build
```

Verify required production environment variables are populated in your secret manager (minimum fail-closed set when `ORIGINZERO_PRODUCTION_STRICT=true`):

- `NODE_ENV=production`
- `ORIGINZERO_PRODUCTION_STRICT=true`
- `ORIGINZERO_SESSION_SECRET` (`>= 32` random chars)
- `ORIGINZERO_API_SECRET` (`>= 32` random chars)
- `ORIGINZERO_ADMIN_KEY` (`>= 16` chars, e.g. `oz_admin_...`)
- `ORIGINZERO_MODEL_ENCRYPTION_KEY` (`>= 32` bytes base64 or 64 hex chars for AES-256-GCM BYOM/connector secrets)
- `ORIGINZERO_APP_PUBLIC_URL` (canonical HTTPS origin for CORS & OAuth/email callbacks)
- `DATABASE_URL` when `ORIGINZERO_DATABASE_DRIVER=postgres`

---

## 2. Release Steps (`git push` -> `build` -> `migrate` -> `verify`)

### Option A: Container / Host Release (`docker compose`)

1. **Snapshot the database prior to migration** (see `docs/DISASTER_RECOVERY.md`):
   ```bash
   # PostgreSQL:
   pg_dump --format=custom --no-owner --file="pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).dump" "$DATABASE_URL"

   # SQLite (single-node admin endpoint):
   curl -fsS -X POST -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" https://your-domain.example/api/db/backup
   ```

2. **Push release tag and deploy:**
   ```bash
   git push origin main
   ```

3. **Build & start on target host** (`docker-compose.prod.yml` or `docker-compose.yml`):
   ```bash
   git pull --ff-only origin main
   docker compose -f docker-compose.prod.yml build app
   docker compose -f docker-compose.prod.yml up -d app
   ```
   > **Automatic migrations:** OriginZero runs pending additive SQL migrations (`server/db/migrations/*.up.sql` & `runPostgresMigrations`) atomically with SHA-256 checksum verification during `initializeDatabase()` at startup before HTTP traffic is accepted.

4. **Verify live health & security posture:**
   ```bash
   curl -fsS https://your-domain.example/api/health
   curl -fsS https://your-domain.example/api/ready
   BASE_URL=https://your-domain.example bash scripts/smoke-production.sh
   ```
   Confirm `GET /api/ready` returns HTTP `200` with `"ready": true` and `GET /api/health` shows `"environment": "production"` and `"requireApiKey": true`.

### Option B: Direct Node Release (`npm run build` + `npm start`)

```bash
git pull --ff-only origin main
npm ci --omit=dev
npm run build
NODE_ENV=production ORIGINZERO_PRODUCTION_STRICT=true npm start
```

---

## 3. Explicit Rollback Commands

If post-deploy checks (`/api/ready`, error rates, or smoke tests) degrade:

### Step 1: Roll back application code/container immediately

```bash
# Restore previous known-good git commit / container build
git checkout <previous-good-commit-sha>
docker compose -f docker-compose.prod.yml build app
docker compose -f docker-compose.prod.yml up -d --no-deps app
```

Or revert on `main` if deploying from Git CI:

```bash
git revert --no-edit HEAD
git push origin main
```

### Step 2: Roll back schema only if a new migration caused incompatibility

Most OriginZero migrations are additive (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`). If a down migration is required:

```bash
# Stop writes first
docker compose -f docker-compose.prod.yml stop app

# PostgreSQL: restore logical snapshot or run targeted .down.sql
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" pre-deploy-YYYYMMDDTHHMMSSZ.dump

# Or execute specific down migration manually against staging/prod DB:
psql "$DATABASE_URL" -f server/db/migrations/030_ga_compliance_and_key_scopes.down.sql

# Restart previous app release
docker compose -f docker-compose.prod.yml up -d app
curl -fsS https://your-domain.example/api/ready
```

For full SQLite or PITR disaster recovery procedures, see `docs/DISASTER_RECOVERY.md`.
