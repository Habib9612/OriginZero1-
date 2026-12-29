# OriginZero Phase 2 Report — Rough-Edge Fixes, Benchmarks & Production Package

**Generated:** 2026-12-28
**Outcome:** All baseline metrics are equal or strictly better; the **2 pre-existing pricing failures are fixed (`0 fail`)**, real local-fixture benchmarks are recorded in `BENCHMARK_RESULTS.md`, and the production deployment package (`.env.production.example`, `docs/PRODUCTION_DEPLOY.md`, live-tested `scripts/smoke-production.sh`) is complete.

---

## Baseline vs. Final Metrics

| Check | Phase 2 Baseline | Final Result | Delta |
| --- | --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | 0 errors | **0 errors** | Equal (PASS) |
| `npm run build` (`vite build` + `esbuild`) | PASS | **PASS** | Equal (PASS) |
| `npm test` (`node --test tests/*.test.ts`) | 295 tests: 289 pass, **2 fail**, 4 skipped | 295 tests: **291 pass, 0 fail**, 4 skipped | **+2 pass, -2 fail (FIXED)** |
| `npm run test:ui` (Vitest) | 6 files, 26/26 pass | 6 files, **27/27 pass** | **+1 new auth routing test (PASS)** |
| `npm run smoke:deploy` | 6/6 pass | **6/6 pass** | Equal (PASS) |
| `npx playwright test` | 6/6 pass | **6/6 pass** | Equal (PASS, extended assertions) |
| `scripts/smoke-production.sh` (live prod boot) | Not run | **9 pass, 0 fail, 1 skip (`OZ_API_KEY` unset)** | Verified |
| Secrets / `TODO` / `FIXME` sweep (changed files) | — | **0 hits** | Clean |

*Note:* The 4 skipped tests in `npm test` are pre-existing environment-conditional Postgres live integration tests (skipped when `DATABASE_URL` is unset).

---

## Real Benchmark Summary (`BENCHMARK_RESULTS.md`)

Label: `local fixtures, 2026-12-28, no-.git-sandbox`
Dataset: `v2.4-verified-100` (`54` controlled local fixtures executed via `IntelligenceEngine` + `startBenchmarkFixtureServer()` + real Chromium shell; `46` `public_live` URLs excluded so numbers do not depend on external network/rate limits).

| Metric | Value | Notes |
| --- | --- | --- |
| Accessible success rate | **46 / 46 (100.0%)** | Zero failures on accessible fixtures |
| Error-handling accuracy | **8 / 8 (100.0%)** | 3 SSRF blocks, 3 restricted/challenge, 2 HTTP 404/empty |
| Avg / p50 / p95 latency (cold pass) | **199 ms / 9 ms / 891 ms** | p95 reflects 10 real Chromium SPA hydration runs |
| Avg quality score | **85 / 100** | Across 46 successful accessible retrievals |
| Cache hits / 304 (`ghost_cache`) | **0 (0.0%)** | Single cold pass |
| Layer distribution (54 items) | `lite_http` **61.1%** (33), `live_browser` **18.5%** (10), `lite_feed` **14.8%** (8), `security_blocked` **5.6%** (3) | Browsers avoided on 36 / 46 (78.3%) accessible items |
| Modeled savings vs. browser-everything (`costUnits.ts`) | **75.3%** compute-unit savings / **70.3%** display-cost savings (`$0.713` vs `$2.400` per 1k) | Modeled rates only, not real cloud invoices |

Reproduction steps and API usage are documented in `docs/BENCHMARKS.md`.

---

## Changes by Task

### Task 1 — Fix the 2 Pre-Existing Pricing Test Failures
- **Root cause:** `src/config/pricing.ts` advertised `50 MB / 2 GB / 10 GB / 50 GB` storage, `1 / 5 / 20 / Unlimited` spaces, and `1 / 3 / 10 / Unlimited` connectors while enforced quotas in `server/model-intelligence/commercial/commercialStore.ts` (`DEFAULT_PLANS_SEED`) grant `512 MB / 5 GB / 25 GB / 150 GB`, `3 / 10 / 30 / 100` spaces, and `2 / 5 / 15 / 50` connectors; `tests/phase11_product_experience.test.ts` asserted stale legacy token/storage limits (`10,000` / `50 MB`).
- **Files modified:**
  - `src/config/pricing.ts`: Aligned every tier's `specs` and `features` to `commercialStore.ts` (`FREE`, `DEVELOPER`, `PRO`, `BUSINESS`, `ENTERPRISE`).
  - `tests/phase11_product_experience.test.ts`: Updated assertions to match `commercialStore.ts` enforced limits (`node --test tests/phase11_product_experience.test.ts` → 5/5 pass).

### Task 2 — Multi-Org Login Routing Fix
- **Verified & extended:** Priority order (`1. URL ?product=agents|models` → `2. fallbackIntent` → `3. user.defaultOrgId` / `activeOrg` org → `4. organizations[0].productIntent` → `5. /console`) is implemented identically via `resolvePostAuthPath()` in `src/components/shared/productRouting.ts` and `src/components/auth/CustomerAuthView.tsx` (login, register, verify).
- **Files modified:**
  - `src/__tests__/product_auth_view.test.tsx`: Added test covering branch 3 (`organizations[0].productIntent` when `user.defaultOrgId` is absent, and `'/console'` when empty), bringing `npm run test:ui` to 27/27 pass.

### Task 3 — Stale Deep-Link Redirects
- **Files modified:**
  - `src/components/dashboard/ConsoleShell.tsx`: Preserved `window.location.search` when client-side redirecting Studio-owned section ids to `/studio/<id>` via `navigate()`.
  - `src/components/studio/StudioShell.tsx`: Preserved `window.location.search` when client-side redirecting Console-owned section ids to `/console/<id>` via `navigate()`.
  - `tests/e2e/deeplinks.spec.ts`: Verified query-param preservation on `/console/training?tab=jobs` → `/studio/training?tab=jobs` and `/studio/playground?mode=fast` → `/console/playground?mode=fast`, plus unknown-id fallbacks (`/studio/nonexistent` and `/console/nonexistent`).

### Task 4 — Real Benchmark Numbers
- **Files created:**
  - `BENCHMARK_RESULTS.md`: Full measured local-fixture metrics and modeled cost comparison.
  - `docs/BENCHMARKS.md`: Step-by-step reproduction guide (local fixtures, API route, extractor A/B).

### Task 5 — Production Deployment Package
- **Files created:**
  - `.env.production.example`: All required and optional production environment variables with generation instructions (`openssl rand -hex 32` / `npm run secrets:generate`).
  - `docs/PRODUCTION_DEPLOY.md`: Step-by-step secrets provisioning, `docker compose` deploy, live `scripts/smoke-production.sh` verification, rollback steps, and Postgres + Valkey horizontal scale-out instructions.
- **Verified:**
  - Executed `BASE_URL=http://127.0.0.1:3925 bash scripts/smoke-production.sh` against a locally booted production-mode server (`9 passed, 0 failed`, authenticated `/api/retrieve` + `/mcp` skipped because `OZ_API_KEY` was omitted).
  - Checked `.github/workflows/ci.yml`: `trivy-fs-scan`, `production-startup` (`scripts/deploy_smoke.sh`), and `e2e` (`playwright.config.ts`, `tests/e2e/*.spec.ts`) reference only files and scripts present in the workspace and require no custom CI secrets.

---

## Deferred Items & Limitations

1. **No `.git` directory in sandbox:** `/app/applet` has no `.git` folder (`fatal: not a git repository`), so task checkpoint commits could not be created locally. Commit and push these files from your Git clone before running CI.
2. **Docker / container CLIs unavailable locally:** `docker`, `actionlint`, `hadolint`, `trivy`, and `osv-scanner` are not installed in this sandbox; `docker-compose.yml` was statically audited for service isolation (`python-engine` and `llamafactory` on `originzero_internal` only, no host `ports:`), while live `docker compose up --build` remains pending your Docker host.
3. **ESLint on TypeScript 7.0.2:** `npm run lint:eslint` remains blocked by `typescript-eslint@8.77.0` not yet supporting `typescript@7.0.2` (TypeScript was not downgraded).
4. **46 `public_live` URLs in `v2.4-verified-100`:** Excluded from the offline local-fixture benchmark run so numbers remain reproducible without external network dependencies; runnable via `POST /api/benchmarks/run` with a verified customer API key.
