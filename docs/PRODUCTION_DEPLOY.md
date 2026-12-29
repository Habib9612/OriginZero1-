# OriginZero Production Deployment Guide

This guide walks from a clean host to a verified production OriginZero deployment (Agent Console at `/console`, Model Studio at `/studio`, shared auth/billing backend, and internal Python extraction sidecar).

---

## 1. Provision Secrets

Copy `.env.production.example` to `.env` (never commit `.env` or `data/*.db`):

```bash
cp .env.production.example .env
# Or auto-generate random secrets into gitignored .env:
npm run secrets:generate
```

Verify every required variable is set:

- `NODE_ENV=production`
- `ORIGINZERO_SESSION_SECRET` (`openssl rand -hex 32`)
- `ORIGINZERO_REQUIRE_SESSION_SECRET=true` (enforces fail-closed startup if unset)
- `ORIGINZERO_API_SECRET` (`openssl rand -hex 32`)
- `ORIGINZERO_ADMIN_KEY` (`oz_admin_$(openssl rand -hex 24)`)
- `ORIGINZERO_APP_PUBLIC_URL` (your public HTTPS origin, e.g. `https://originzero.yourcompany.com`)
- `RESEND_API_KEY` + `RESEND_FROM_EMAIL` (required for self-serve email verification & password resets)
- `PYTHON_SERVICE_TOKEN` (`openssl rand -hex 32`, if running the Python sidecar)

*(Optional: for Infisical Universal Auth, set `INFISICAL_*` and run `npm run secrets:generate -- --push-infisical`.)*

---

## 2. Pre-Deploy Verification (Local or CI)

```bash
npm run lint
npm run build
npm run smoke:deploy
npx playwright test
```

`npm run smoke:deploy` verifies fail-closed guards (missing session secret with `REQUIRE=true`, Postgres without DB config), production health posture (`environment=production`, `requireApiKey=true`, `adminConfigured=true`, `databaseDriver` present), default-off studio capability flags, and unauthenticated `401` on `/api/keys`.

---

## 3. Deploy via Docker Compose

> **Note:** Docker was not installed in the sandbox where this guide was authored; `docker-compose.yml` was statically audited for network isolation (`python-engine` and `llamafactory` are `originzero_internal` only with no host `ports:`; `litellm` has no host `ports:` and attaches to `originzero_egress` only when `--profile litellm` is enabled). Run `docker compose config` on your Docker host before `up`.

```bash
# Validate rendered compose config first
docker compose config

# Build and start core stack (app + internal zero-egress python-engine)
docker compose up -d --build

# Check container health
docker compose ps
docker compose logs -f app
```

Optional profiles (all off by default):
- `--profile litellm` — starts internal LiteLLM proxy (requires `LITELLM_ENABLED=true`)
- `--profile llamafactory` — starts GPU-accelerated internal LLaMA-Factory server (requires NVIDIA Container Toolkit + `LLAMAFACTORY_ENABLED=true`)

---

## 4. Verify the Live Deployment

Run the production smoke script against your public HTTPS URL:

```bash
BASE_URL=https://originzero.yourcompany.com bash scripts/smoke-production.sh

# With a verified customer API key (also tests /api/retrieve and /mcp):
BASE_URL=https://originzero.yourcompany.com OZ_API_KEY=oz_live_... bash scripts/smoke-production.sh
```

Expected `/api/health` posture:

```json
{
  "status": "ok",
  "environment": "production",
  "databaseDriver": "sqlite",
  "auth": {
    "requireApiKey": true,
    "adminConfigured": true
  },
  "layers": {
    "ghost": "operational",
    "lite": "operational",
    "edge": "operational",
    "live": "operational"
  }
}
```

Expected HTTP checks:
- `GET /` → `200`
- `POST /api/retrieve` (unauthenticated) → `401`
- `POST /api/auth/session` (preview disabled) → `403`
- `POST /mcp` (unauthenticated) → `401`
- `OPTIONS /api/retrieve` (disallowed origin) → `403`
- Response headers include `Strict-Transport-Security` and `X-Content-Type-Options: nosniff`

---

## 5. Rollback Procedure

1. **Application rollback:**
   ```bash
   docker compose stop app
   # Check out or pull previous release tag/image
   docker compose up -d --no-deps app
   ```
2. **Database restore:**
   - **SQLite (single instance):** Stop the service, replace `./data/originzero.db` with the latest verified snapshot created via `POST /api/db/backup` (delete any stale `-wal` / `-shm` files), and restart.
   - **PostgreSQL:** Restore from Cloud SQL automated backup / PITR or `pg_restore` into a clean database; startup migrations are additive and idempotent.
3. **Key rotation:** Move the old `ORIGINZERO_API_SECRET` into `ORIGINZERO_API_SECRET_PREVIOUS` before deploying a new secret so active customer keys continue authenticating with zero downtime.

---

## 6. Horizontal Scale-Out (PostgreSQL + Valkey)

Do **not** run more than one container against SQLite + in-memory cache (`max-instances=1` only). To scale horizontally:

1. Provision PostgreSQL (e.g. Cloud SQL) and Valkey/Redis.
2. Set:
   - `ORIGINZERO_DATABASE_DRIVER=postgres`
   - `DATABASE_URL=postgres://...?sslmode=verify-full` (or `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`)
   - `PGSSLMODE=verify-full`
   - `VALKEY_URL=redis://...`
3. Deploy multiple app instances behind your load balancer; startup migrations run idempotently, and Valkey shares GHOST cache and rate-limit state across instances.
