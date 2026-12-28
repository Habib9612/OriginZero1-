# OriginZero Production Deployment Checklist

Never commit `.env`, `data/*.db`, or raw secret values to GitHub.

## 1. Runtime Secrets (Cloud Run / AI Studio Environment Variables or Infisical)

When `ORIGINZERO_SESSION_SECRET` is omitted, the server boots with an in-memory CSPRNG secret (`crypto.randomBytes(32)`) and logs a startup warning so single-instance Cloud Run / AI Studio deployments start cleanly. For session, verification-link, and API-key persistence across restarts or multiple instances, set `ORIGINZERO_SESSION_SECRET` and `ORIGINZERO_API_SECRET` (and optionally set `ORIGINZERO_REQUIRE_SESSION_SECRET=true` to fail closed if unset).

Generate fresh values locally via `npm run secrets:generate` (writes only to gitignored `.env`) or inject them in your Cloud Run / Infisical dashboard:

- `NODE_ENV=production`
- `ORIGINZERO_SESSION_SECRET` (**recommended**, minimum 32-byte random hex — signs customer sessions and auth tokens)
- `ORIGINZERO_REQUIRE_SESSION_SECRET` (optional, set `true` to refuse production startup without `ORIGINZERO_SESSION_SECRET`)
- `ORIGINZERO_API_SECRET` (**strongly recommended**, minimum 32-byte random hex — HMAC-SHA256 API key hashing; falls back to `ORIGINZERO_SESSION_SECRET` with a startup warning if unset)
- `ORIGINZERO_API_SECRET_PREVIOUS` (optional comma-separated previous secrets during zero-downtime rotation)
- `ORIGINZERO_ADMIN_KEY` (optional, >= 16 chars, e.g. `oz_admin_...`). Admin-only routes (`POST /api/db/backup`, raw admin key minting) stay fail-closed (403) when unset; `/api/health` reports `adminConfigured`.
- `ORIGINZERO_APP_PUBLIC_URL` (public origin used in verification / password-reset links and the CORS allowlist, e.g. `https://originzero.ai.studio`)
- `ORIGINZERO_CORS_ORIGINS` (optional comma-separated explicit dashboard origins; `*` is rejected)
- `ORIGINZERO_TRUST_PROXY` (default `1`, correct for a single Google Frontend / reverse-proxy hop)
- `ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN` (optional, default `120`)
- `PYTHON_SERVICE_TOKEN` (32-byte shared token if Python sidecar is enabled)
- `BROWSER_SERVICE_TOKEN` (32-byte shared token if remote browser worker is enabled)

`ORIGINZERO_REQUIRE_API_KEY` is forced to `true` in production; preview sessions and unverified-dev bypasses are forced off.

## 2. Transactional Email (Resend) — required for self-serve customers

New accounts cannot mint API keys or retrieve until their email is verified (`EMAIL_NOT_VERIFIED`).
Without Resend, verification and password-reset emails are **not sent** (the API fails closed and reports `verificationEmailSent: false`).

- Verify your sending domain in the Resend dashboard
- `RESEND_API_KEY` (re-issue/rotate if previously pasted in chat)
- `RESEND_FROM_EMAIL` (for example `OriginZero <noreply@yourdomain.com>`)
- Optional: `RESEND_REPLY_TO`
- Set `ORIGINZERO_APP_PUBLIC_URL` so links point at the public host

Token properties: verification links expire after 24 h, reset links after 30 min, both are single-use and stored as HMAC hashes. `forgot-password` responds identically for known and unknown emails. A password reset revokes all sessions.

## 3. Database & Cache Posture

| Setting | Topology | Notes |
|---|---|---|
| `ORIGINZERO_DATABASE_DRIVER=sqlite` (default) + memory cache | **Single instance only** | Data lives in `./data/originzero.db` on the container filesystem. Set Cloud Run `max-instances=1` and mount persistent storage, otherwise data is lost on redeploy. Rate limits and GHOST cache are per-process. |
| `ORIGINZERO_DATABASE_DRIVER=postgres` + `VALKEY_URL` | Horizontal scale | `DATABASE_URL` or `SQL_HOST`/`SQL_USER`/`SQL_PASSWORD`/`SQL_DB_NAME`; `PGSSLMODE=verify-full` for remote DBs. Migrations are additive and run at startup. Valkey/Redis shares cache and rate limits across instances. |

Do not run more than one instance on SQLite + memory cache.

## 4. LIVE Browser Layer

`/api/health` reports `browserMode`, `layers.live`, and — when disabled — `liveDisabledReason`:

| `liveDisabledReason` | Meaning | Fix |
|---|---|---|
| `disabled_by_config` | `ORIGINZERO_LIVE_ENABLED=false` or `BROWSER_SERVICE_ENABLED=false` | Re-enable the flag |
| `chromium_not_found` | No `BROWSER_SERVICE_URL` and no Chromium binary in the image | Deploy the repo `Dockerfile` (installs `chromium-headless-shell`) or set `BROWSER_SERVICE_URL` |
| `insufficient_memory` | Container RAM < `ORIGINZERO_LIVE_MIN_MEMORY_MB` (default 512) | Raise memory to >= 1 GiB or use a remote browser service |

LIVE runs behind the pinned egress proxy (DNS pinning, private/link-local/metadata IP and port blocking). The `LocalPlaywrightRenderer` SSRF regression tests must pass in CI before enabling LIVE on a host. GHOST/LITE/EDGE keep working when LIVE is disabled.

## 5. First Admin / First Customer Key

1. Set `ORIGINZERO_ADMIN_KEY` in the host secret store (never in the repo) and redeploy.
2. Self-serve path (preferred): register at `/register`, click the verification link, then mint a key from `/console` → API Keys. Keys are shown once and stored only as HMAC hashes.
3. Admin path: `curl -X POST $BASE_URL/api/keys -H "Authorization: Bearer $ORIGINZERO_ADMIN_KEY" -H 'content-type: application/json' -d '{"label":"bootstrap"}'`.
4. Rotate `ORIGINZERO_API_SECRET` by moving the old value into `ORIGINZERO_API_SECRET_PREVIOUS` first.

## 6. Backup / Restore

- **SQLite:** `POST /api/db/backup` with the admin key writes a consistent online snapshot (`VACUUM INTO`, includes WAL contents) to `data/backups/`. Copy backups off the container. Restore by stopping the service, replacing `data/originzero.db` (and deleting any `originzero.db-wal`/`-shm`), and restarting.
- **PostgreSQL:** use Cloud SQL automated backups / PITR or `pg_dump`. Restore with `pg_restore` into an empty database; startup migrations are idempotent.

## 7. Graceful Shutdown

`SIGTERM`/`SIGINT` stop accepting connections, stop the registry scheduler, close MCP sessions, the retrieval engine (browser contexts, cache), customer-auth and rate-limiter clients, then the database. A 5 s hard timeout forces exit.

## 7a. Optional Research Layer (`/api/research`)

- Off by default (`ORIGINZERO_RESEARCH_ENABLED=false` → `404 RESEARCH_DISABLED`; `/api/health.research` = `disabled`).
- To enable: set `ORIGINZERO_RESEARCH_ENABLED=true` **and** `GEMINI_API_KEY`. Startup fails closed if the key is missing.
- Each source URL is one normal retrieval (quota, rate limit, SSRF, usage ledger); Gemini token cost is not yet metered into billing credits.
- Hard caps: max sources (default 5, max 10), chars per source (12000), total timeout (45 s), output tokens (1024).

## 8. Optional Hosted Infisical Universal Auth

If using Hosted Infisical Cloud instead of platform-native secrets: `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_PROJECT_ID`, optional `INFISICAL_ENV` (`prod`/`staging`/`dev`), `INFISICAL_SECRET_PATH` (default `/`), `INFISICAL_SITE_URL`.
Platform env vars take precedence over Infisical values. In production an Infisical failure aborts startup.

```bash
npm run secrets:generate -- --push-infisical
```

## 9. Verification Before & After Deploy

Pre-deploy gate (local / CI, against the production build):

```bash
npm run build && ./scripts/deploy_smoke.sh
```

Post-deploy verification (against the live deployed URL):

```bash
BASE_URL=https://originzero.ai.studio scripts/smoke-production.sh
# With a verified customer's key, also checks retrieve + MCP:
BASE_URL=https://originzero.ai.studio OZ_API_KEY=oz_live_... scripts/smoke-production.sh
```

Expected production posture:
- `"status": "ok"`, `"environment": "production"`
- `"auth": { "requireApiKey": true }` (`adminConfigured: true` once `ORIGINZERO_ADMIN_KEY` is set)
- Unauthenticated `/api/retrieve` and `/mcp` → 401; `/api/auth/session` → 403
