# Phase 8 Report — Production Launch & Scale (`v0.2.0`)

**Generated:** 2026-12-29  
**Release Tag:** `v0.2.0` (`package.json` bumped from `0.1.0` → `0.2.0`)  
**Scope:** Multi-node topology, workload isolation lanes, Trust Center & honest compliance docs, privacy-safe activation funnel & error-budget ops instrumentation, launch checklist, and changelog.

---

## Baseline vs. Final Verification

| Check | Phase 8 Baseline | Final Result | Delta |
| --- | --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | 0 errors | **0 errors** | Equal (PASS) |
| `npm run build` (`vite build` + `esbuild`) | PASS | **PASS** (`dist/` + `dist-server/server.mjs`) | Equal (PASS) |
| `npm test` (`node --test tests/*.test.ts`) | 305 tests: 301 pass, 0 fail, 4 skipped | **312 tests: 308 pass, 0 fail, 4 skipped** | **+7 pass, 0 fail** |
| `npm run test:ui` (Vitest) | 6/6 files, 27/27 pass | **6/6 files, 27/27 pass** | Equal (PASS) |
| `npm run smoke:deploy` | 6/6 pass | **6/6 pass** | Equal (PASS) |
| `npx playwright test` | 6/6 pass | **6/6 pass** | Equal (PASS) |

*Note:* The 4 skipped tests in `npm test` are pre-existing environment-conditional PostgreSQL integration tests (skipped when `DATABASE_URL` is unset).

---

## Deliverables Summary

### Task 1 — Multi-Node Topology & Distributed Coordination
- **Environment config (`server/config/env.ts`):** Added `valkey.rateLimitEnabled` (`ORIGINZERO_VALKEY_RATE_LIMIT`, default `true`) and `workloadIsolation` settings (`interactiveMaxConcurrent=24`, `agentMaxConcurrent=16`, `backgroundMaxConcurrent=8`, `liveInteractiveAgentRatioPct=70`, `backgroundQueueLimit=64`).
- **Distributed rate limiting (`server/security/rateLimiter.ts`):** Added `RateLimitRedisClient` interface, `valkeyEnabled` toggle, and injectable `redisClient`. Uses Valkey sorted sets when healthy and **fails OPEN to in-memory** on any Valkey outage.
- **Watch scheduler leader election (`server/fact-stream/leaderElection.ts`, `server/fact-stream/watchScheduler.ts`):** Added `ValkeyLeaderElector` using `SET oz:watch:leader <nodeId> NX PX 30000` with Lua compare-renew and compare-release scripts so only one replica fires scheduled watches. Fails safe (skips tick) when Valkey is configured but unreachable to prevent duplicate watch firing; uses `LocalSingleNodeElector` in single-node mode.
- **Multi-node production stack (`docker-compose.prod.yml`, `ops/Caddyfile`):** Defines Caddy LB (`least_conn` + `/api/health` checks), `app-1` and `app-2` replicas, PostgreSQL (`pgvector/pgvector:pg16`), Valkey (`valkey/valkey:7.2-alpine`), and network-isolated `python-engine` (`originzero_internal` only, `internal: true`, zero egress, zero host ports).
- **Docs (`docs/PRODUCTION_DEPLOY.md`):** Updated Section 6 with ASCII topology diagram, complete state-locality inventory (what lives in PostgreSQL, Valkey, or per-node memory), and multi-node launch instructions.

### Task 2 — Workload Isolation Lanes
- **Controller (`server/reliability/workloadLanes.ts`):** Added `WorkloadLaneController` with three explicit lanes:
  - `interactive`: reserved capacity (`24` default); throws `LaneSaturatedError` (HTTP `429` + `Retry-After`) only when full.
  - `agent`: isolated from background + per-tenant concurrency fairness (`floor(agentMax / 2)` default cap per tenant).
  - `background`: bounded concurrency (`8` default); queues instead of rejecting up to `backgroundQueueLimit` (`64` default).
  - `getLiveSlotSplit(totalSlots)`: defaults to **70% interactive+agent / 30% background**.
- **Server integration (`server.ts`):** Wired `workloadLanes.acquire(...)` on `POST /api/retrieve` and exposed counts-only `lanes: { interactive, agent, background }` on `GET /api/health`.

### Task 3 — Trust Center & Honest Compliance Artifacts
- **Code-verified documentation:**
  - `docs/SECURITY.md` (SSRF shield, AES-256-GCM vault with 12-byte random IVs & HKDF-SHA256 derivation, auth/tenant isolation, startup guards, agent-action sandbox, audit trail, responsible disclosure).
  - `docs/DATA_HANDLING.md` (stored categories, plan retention: `FREE=30d`, `DEVELOPER=60d`, `PRO=90d`, `BUSINESS=180d`, `ENTERPRISE=365d`, existing deletion paths, honest note that automated one-click org delete/export APIs are planned).
  - `docs/COMPLIANCE_ROADMAP.md` (honest status: SOC 2 planned / not yet certified, GDPR in progress, self-hosted data residency supported today).
- **Public UI (`src/pages/TrustPage.tsx`):** Added plain-English Trust Center at `/trust` mounted in `src/App.tsx`, linked from the footer (`src/config/navigation.ts`) and `src/components/pages/SecurityPage.tsx`. Replaced overstated compliance claims (`SOC 2 Type II Ready`, `GDPR & CCPA Compliant`, `HIPAA Compatible`) in `SecurityPage.tsx` with accurate roadmap wording.

### Task 4 — Launch Instrumentation & Ops
- **Schema (`server/db/migrations/025_activation_funnel_events.{up,down}.sql`):** Privacy-safe `activation_events(tenant_id, event_name, created_at)` table with composite primary key `(tenant_id, event_name)` and `CHECK` constraint (no URLs, content, emails, or PII).
- **Dual-driver funnel service (`server/observability/activationFunnel.ts`):** Idempotent `recordFunnelEvent`, `fireAndForgetFunnelEvent`, and `getFunnelSummary('console' | 'studio' | 'all')` across SQLite and PostgreSQL (uses public `PostgresDatabaseAdapter.executeQuery`).
- **Event wiring (`server.ts`, `server/routes/saasRoutes.ts`):**
  - `signup`: recorded on successful `POST /api/auth/register` (`result.organization.orgId`).
  - `first_api_key`, `first_watch`, `first_dataset`, `first_finetune`: observed via privacy-safe `res.on('finish')` middleware using `req.originalUrl` (plus direct `first_watch` recording on MCP `watch_source`).
  - `first_retrieval`: recorded on successful `POST /api/retrieve`.
- **Admin endpoints (`server.ts`):** Protected by `requireAdminKeyOrPlatformAdmin` (supports constant-time `ORIGINZERO_ADMIN_KEY` or authenticated platform admin session via `customerAuth.resolveCustomerSessionFromRequest(req)`; returns `403` for non-admin/unauth):
  - `GET /api/console/funnel`
  - `GET /api/studio/funnel`
  - `GET /api/admin/error-budget` (1h/24h HTTP 5xx rate, guard triggers, `topErrors`, `lanes`)
  - `POST /api/admin/ops-digest/run`
- **Admin UI (`src/components/dashboard/sections/CommercialAdminSection.tsx`):** Added compact **Activation & Error Budget** panel loading `/api/console/funnel`, `/api/studio/funnel`, and `/api/admin/error-budget`.
- **Weekly ops digest (`server/observability/opsDigest.ts`):** Flag-gated via `ORIGINZERO_OPS_DIGEST_ENABLED` (default `false`); logs structured summary and optionally emails via Resend when `ORIGINZERO_OPS_DIGEST_EMAIL` is set.

### Task 5 — Launch Checklist, Changelog & Tests
- Created `LAUNCH_CHECKLIST.md` linking `npm run secrets:generate`, `DEPLOY_CHECKLIST.md`, `docker-compose.prod.yml`, `scripts/smoke-production.sh`, `docs/BENCHMARKS.md`, `docs/MCP_REGISTRY_SUBMISSION.md`, Trust Center docs, and design-partner onboarding.
- Created `CHANGELOG.md` summarizing Phases 1–8 as `v0.2.0` and bumped `package.json` `"version"` to `"0.2.0"`.
- Added `tests/phase8.test.ts` (7 passing subtests covering Valkey rate limiter fallback, leader election/failover, static `docker-compose.prod.yml` & trust-doc checks, workload lane isolation & 70/30 LIVE split, ops digest flag gating, `/api/health.lanes`, idempotent funnel recording, and 403/200 admin endpoint gating).

---

## Fixes Applied During Final Verification
- `server.ts`: Switched `requireAdminKeyOrPlatformAdmin` from non-existent `authenticateSessionRequest` to `customerAuth.resolveCustomerSessionFromRequest(req)` with `sessionCtx?.userId` guard; switched funnel observer path matching to `req.originalUrl.split('?')[0]` and narrowed finetuning match to `/api/model-intelligence/finetuning/jobs`.
- `server/observability/activationFunnel.ts`: Switched private `pg.query(...)` calls to public `pg.executeQuery(...)`.
- `server/routes/saasRoutes.ts`: Wired `signup` funnel event on `POST /api/auth/register` and `first_watch` on `watch_source`.
- `tests/phase8.test.ts`: Fixed `docker-compose.prod.yml` static block split to target `\n  python-engine:\n` instead of the `depends_on:` reference inside `app-1`.

---

## Honest Limitations & Environment Notes
1. **No Git repository:** The workspace has no `.git` directory (`fatal: not a git repository`), so per-task checkpoint commits could not be created locally. Commit and tag `v0.2.0` from your Git clone.
2. **No Docker CLI in sandbox:** `docker-compose.prod.yml` was validated statically via assertions and manual inspection, not via live `docker compose config` / container startup. Validate on a Docker host before production launch.
3. **No live Valkey server in sandbox:** `TenantRateLimiter` and `ValkeyLeaderElector` were verified using injectable mock Redis clients in `tests/phase8.test.ts`. Test against real Valkey during staging smoke checks.
4. **No live PostgreSQL server in sandbox:** PostgreSQL code paths were type-checked against `PostgresDatabaseAdapter.executeQuery`; run `npm run test:postgres` with `DATABASE_URL` configured in staging.
