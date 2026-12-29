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

## 6. Horizontal Scale-Out (Multi-Node PostgreSQL + Valkey)

Do **not** run more than one container against SQLite + in-memory cache (`max-instances=1` only). Use `docker-compose.prod.yml` for multi-node deployments:

```
                      Internet (HTTPS)
                             │
                       ┌─────┴─────┐
                       │ Caddy LB  │  (ops/Caddyfile, /api/health checks)
                       └─────┬─────┘
                   ┌─────────┴─────────┐
             ┌─────┴─────┐       ┌─────┴─────┐
             │  app-1    │       │  app-2    │  (stateless Node.js replicas)
             │  :3000    │       │  :3000    │
             └─────┬─────┘       └─────┬─────┘
                   └─────────┬─────────┘
        ┌────────────────────┼────────────────────┐
  ┌─────┴──────┐      ┌──────┴─────┐      ┌──────┴─────────┐
  │ PostgreSQL │      │   Valkey   │      │ python-engine  │
  │ (pgvector) │      │ (cache, RL,│      │ (internal-only │
  │            │      │  leader)   │      │  zero egress)  │
  └────────────┘      └────────────┘      └────────────────┘
```

### State-Locality Inventory

| Component | Current Storage | Multi-Node Classification | Strategy |
| --- | --- | --- | --- |
| Customer sessions & API keys | SQLite / PostgreSQL | Shared durable DB | Already shared via PostgreSQL (`ORIGINZERO_DATABASE_DRIVER=postgres`) |
| Organizations, billing, watches, funnel events | SQLite / PostgreSQL | Shared durable DB | Already shared via PostgreSQL |
| GHOST cache | Valkey / Memory LRU | Needs shared state | Shared via `VALKEY_URL` with automatic LRU fallback |
| Tenant / waitlist rate limiters | `TenantRateLimiter` | Needs shared state | Valkey sorted sets when `VALKEY_URL` set & `ORIGINZERO_VALKEY_RATE_LIMIT=true`; fails OPEN to in-memory on Valkey error |
| Watch scheduler | `WatchScheduler` | Leader-elected singleton | Valkey `SET oz:watch:leader <nodeId> NX PX 30000` with Lua compare-renew/release (`server/fact-stream/leaderElection.ts`) |
| Ingestion queue | BullMQ on Valkey | Shared durable queue | Shared via `VALKEY_URL` + `ORIGINZERO_ASYNC_INGEST=true` |
| Reflex cache (per-node hint) | Process memory / DB mirror | Per-node-safe | Kept per-node intentionally — misses are safe, durable rows live in `reflex_strategies`, and caches converge naturally |
| Shadow retrieval counters / circuit breakers | Process memory | Per-node-safe | Best-effort per-node telemetry/origin protection; no cross-node correctness dependency |
| LIVE browser semaphores & workload lanes | Process memory | Per-node-safe | Bounds CPU/RAM of the local container (interactive/agent/background lane budgets) |
| MCP stateful sessions | Process memory (`activeSessions`) | Sticky-session / per-node | Configure load balancer stickiness or stateless JSON-RPC calls for multi-node MCP |

### Launch Multi-Node Stack

```bash
docker compose -f docker-compose.prod.yml config
docker compose -f docker-compose.prod.yml up -d --build
```

Key env vars:
- `ORIGINZERO_DATABASE_DRIVER=postgres` + `DATABASE_URL=postgres://...?sslmode=verify-full`
- `VALKEY_URL=redis://valkey:6379`
- `ORIGINZERO_VALKEY_RATE_LIMIT=true`
- `ORIGINZERO_WATCH_SCHEDULER_ENABLED=true` (only the lock-holding replica runs ticks)

> **Limitation:** Docker and Valkey are not installed in the sandbox environment; `docker-compose.prod.yml` was statically validated and Valkey rate-limiting / leader election paths were unit-tested with mock clients. Run live two-node failover verification on a Docker host before customer GA.

