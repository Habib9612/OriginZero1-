# OriginZero Phase 1 Deploy Readiness Report

**Generated:** 2026-12-28
**Scope:** Phase 1 deploy-readiness verification and gap-closure across Tasks 1–6 (copy rewrite completion, surgical bug fixes, `smoke:deploy`, ESLint, CI/container validation, and full baseline-vs-final verification).

---

## Baseline vs Final Metrics

| Check | Baseline | Final | Status |
| --- | --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | 0 errors | 0 errors | PASS (equal) |
| `npm run build` (`vite build` + `esbuild`) | PASS | PASS (`dist/` + `dist-server/server.mjs`) | PASS (equal) |
| `npm test` (`node --test tests/*.test.ts`) | 295 tests: 289 pass, 2 fail, 4 skipped | 295 tests: **291 pass, 0 fail**, 4 skipped (resolved in Phase 2; see `PHASE2_REPORT.md`) | **PASS (fixed in Phase 2)** |
| `npm run test:ui` (Vitest) | 6/6 files, 26/26 tests pass | 6/6 files, **27/27 tests pass** | **PASS (improved)** |
| `npm run smoke:deploy` | Not in `package.json` | 6/6 checks pass (incl. `databaseDriver` & boolean capabilities) | PASS (improved) |
| `npx playwright test` | 6/6 pass | 6/6 pass (extended deep-link query-param & fallback coverage) | PASS (improved) |
| `npm run lint:eslint` | Blocked by TS 7.0.2 | Blocked by TS 7.0.2 (`typescript-eslint@8.77.0`) | Deferred (see below) |
| Jargon sweep (`src/`, excl. `__tests__`) | 2 hits (`tenant-scoped`) | **0 hits** | PASS (improved) |

*Note on the 2 previously pre-existing `npm test` failures:* Resolved in Phase 2 by aligning `src/config/pricing.ts` and `tests/phase11_product_experience.test.ts` to enforced quotas in `commercialStore.ts` (`npm test` now reports 291 pass, **0 fail**, 4 skipped). See `PHASE2_REPORT.md` for full Phase 2 verification, `BENCHMARK_RESULTS.md` for local-fixture benchmark metrics, and `docs/PRODUCTION_DEPLOY.md` + `.env.production.example` for production deployment instructions.

---

## Summary by Task & Files Changed

### Task 1 — Complete the Copy Rewrite
- **Already present & verified:**
  - `src/components/sections/hero.tsx`: h1 is `"The web data layer for AI agents and models."`
  - `src/components/sections/two-track.tsx`: side-by-side responsive cards (`grid gap-5 md:grid-cols-2`), mounted directly in `src/App.tsx` line 47.
  - `src/components/shared/tier-badge.tsx`: `TierBadge` component already in place and used across `OverviewSection`, `RequestsSection`, `PlaygroundSection`, `McpSection`, `ProjectsSection`, `OnboardingFlow`, `BenchmarkDashboard`, `DeveloperPortal`, and `SourceIntelligencePanel`.
  - `src/components/dashboard/ConsoleShell.tsx`: all 9 nav renames verified (`Request History`, `Site Intelligence`, `Benchmarks`, `Agent Connection (MCP)`, `Integrations`, `Agent Discovery`, `Billing`, `Plan Admin`, `Settings`).
  - Empty states verified in `TrainingStudioSection.tsx` line 833, `ModelEvaluationSection.tsx` line 594, `RequestsSection.tsx` line 331.
- **Files updated in this pass:**
  - `src/components/studio/StudioShell.tsx`: aligned 7 labels to exact spec (`Knowledge Bases`, `Search & Retrieval`, `AI Models`, `Training`, `Version History`, `Data Model`, `Entity Matching`); ids/icons/badges unchanged.
  - `tests/e2e/signup-models.spec.ts`: updated button selector `/Training Studio/i` → `/^Training$/i`.
  - `src/components/pages/LegalPage.tsx`: replaced `tenant-scoped` with `private to your workspace`.
  - `src/data/home.ts`: replaced `tenant-scoped` with `private to your workspace`.
- **Task 6b jargon sweep result (`air-gapped|BYOK|Bring-Your-Own-Key|anti-bot|tenant-scoped` in `src/`, excluding `__tests__`):** **0 hits**.

### Task 2 — Surgical Bug Fixes
- **File updated in this pass:**
  - `server/model-intelligence/datasets/datasetService.ts` line 299: removed dead ternary `response.status === 401 || response.status === 403 ? 502 : 502` → `502`.
- **Already present & verified:**
  - `src/components/shared/productRouting.ts` + `src/components/auth/CustomerAuthView.tsx`: strict post-auth routing priority documented and implemented (`?product=agents|models` → `fallbackIntent` → `user.defaultOrgId` org → `organizations[0].productIntent` → `/console`).
  - `ConsoleShell.tsx` & `StudioShell.tsx`: fallback to default section on unknown ids and cross-product deep-link redirects using client-side `navigate()`.
  - `python-engine/synthesizer.py` & `python-engine/requirements.txt`: `distilabel` is **not** installed in `requirements.txt`; `synthesizer.py` detects it optionally via `importlib.util.find_spec("distilabel")` and falls back cleanly to `distilabel-local-deterministic`. Because `docker` is unavailable in this sandbox to test building the `python-engine` image with `distilabel`, it was left out per task instructions and reported here.

### Task 3 — Deploy Smoke Script
- **Files updated in this pass:**
  - `package.json`: added `"smoke:deploy": "bash scripts/deploy_smoke.sh"`.
  - `scripts/deploy_smoke.sh`: added explicit `typeof h.databaseDriver === "string" && h.databaseDriver` assertion on `/api/health` and explicit `typeof === "boolean"` checks on `/api/studio/capabilities` (while keeping the default-off `=== false` assertions).
- **Note on Check 4 (fail-closed without `ORIGINZERO_SESSION_SECRET`):** `scripts/deploy_smoke.sh` runs with `ORIGINZERO_REQUIRE_SESSION_SECRET=true` because `server/config/productionGuard.ts` only refuses startup without a secret when that flag is set (otherwise booting with an in-memory CSPRNG secret + warning, matching `DEPLOY_CHECKLIST.md` Section 1). Startup guards were **not** modified.
- **Verified output (`npm run smoke:deploy`):** **6 passed, 0 failed**.

### Task 4 — ESLint (additive, non-blocking)
- Existing `eslint.config.mjs` (flat config) includes `typescript-eslint`, `eslint-plugin-react-hooks` (`rules-of-hooks: error`, `exhaustive-deps: warn`), `eslint-plugin-react-refresh` (`warn`), `@typescript-eslint/no-unused-vars: warn`, and `no-console` off.
- `package.json` keeps `"lint": "tsc --noEmit"` unchanged and provides `"lint:eslint": "eslint ."`.
- **Verified blocker:** Running `npm run lint:eslint` fails at parser load because `typescript-eslint` does not yet support TypeScript 7.0. Verification against npm registry (`npm view typescript-eslint dist-tags` & `peerDependencies`) confirmed that `typescript-eslint@latest` (`8.79.0`) and `typescript-eslint@canary` (`8.79.1-alpha.3`) both cap `peerDependencies.typescript` at `>=4.8.4 <6.1.0`, whereas this repository uses `typescript@7.0.2`. Per project rules, `typescript` was **not** downgraded and `npm run lint` remains `tsc --noEmit`.

### Task 5 — CI Workflow & Container Validation
- **Sandbox binary availability:** `actionlint`, `hadolint`, `trivy`, `osv-scanner`, `docker`, and `act` are not installed in this environment, so native CLI runs (`actionlint`, `hadolint`, `docker compose config`) could not execute locally.
- **Verified manually:**
  - `.github/workflows/ci.yml` (250 lines): 0 tabs, 0 `continue-on-error`; includes `trivy-fs-scan`, `production-startup` (invoking `scripts/deploy_smoke.sh`), and `e2e` (`needs: production-startup`).
  - `.github/workflows/gitleaks.yml` (23 lines): 0 tabs, 0 `continue-on-error`.
  - `python-engine/Dockerfile`: hardened with non-root `ozpython` (UID/GID 1001), `curl` removed, Python stdlib `HEALTHCHECK` against `http://127.0.0.1:8000/health`.
  - `Dockerfile` (app): already uses `node:22-slim`, non-root `USER originzero`, and `HEALTHCHECK`.
  - `docker-compose.yml`: `python-engine` (`originzero_internal` only, no host `ports:`) and `llamafactory` (`originzero_internal` only, no host `ports:`, NVIDIA GPU reservation declared); `litellm` has no host `ports:` and attaches to `originzero_egress` + `originzero_internal` (optional `--profile litellm` upstream API access).

---

## `DEPLOY_CHECKLIST.md` Mapping

| Checklist Section | Status | Evidence / Next Step |
| --- | --- | --- |
| 1. Runtime Secrets | VERIFIED (guard) / PENDING (host env) | Fail-closed guard verified via `npm run smoke:deploy` (`ORIGINZERO_REQUIRE_SESSION_SECRET=true`). Inject real secrets in host secret store at deploy time. |
| 2. Transactional Email (Resend) | PENDING | Configure `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and verify sending domain in Resend. |
| 3. Database & Cache Posture | VERIFIED (guard) / PENDING (host choice) | Postgres-without-DB fail-closed guard verified via `npm run smoke:deploy`. Configure single-instance SQLite + persistent volume or Postgres + Valkey. |
| 4. LIVE Browser Layer | PENDING | Deploy repo `Dockerfile` (includes Chromium) or set `BROWSER_SERVICE_URL`; check `/api/health.layers.live`. |
| 5. First Admin / Customer Key | PENDING | Set `ORIGINZERO_ADMIN_KEY` in secret store; bootstrap via verified `/register` or admin key endpoint. |
| 6. Backup / Restore | PENDING | Schedule off-container SQLite snapshots or Cloud SQL automated backups / PITR. |
| 7. Graceful Shutdown | VERIFIED (implemented) | SIGTERM/SIGINT handler with 5 s hard timeout already implemented. |
| 7a. Optional Research Layer | VERIFIED (off by default) | Disabled unless `ORIGINZERO_RESEARCH_ENABLED=true` and `GEMINI_API_KEY` are set. |
| 8. Optional Hosted Infisical | NOT-APPLICABLE (optional) | Only needed if using Infisical Universal Auth instead of platform-native secrets. |
| 9. Pre- & Post-Deploy Verification | **Pre-deploy VERIFIED** / Post-deploy PENDING | `npm run build && npm run smoke:deploy` (6/6 PASS) and `npx playwright test` (6/6 PASS) verified. Run `BASE_URL=https://... scripts/smoke-production.sh` post-deploy. |

---

## Deferred Items & Needs Human Review

1. **No `.git` directory in sandbox:** `/app/applet` has no `.git` folder (`fatal: not a git repository`), so checkpoint commits could not be created in-container. Commit/push from your Git workspace before triggering CI.
2. **Resolved in Phase 2 — Pre-existing `npm test` failures (0 of 295 fail):** `pricingTiers reflects 5 database commercial plans with exact tokens and storage specs` now passes after syncing `src/config/pricing.ts` and `tests/phase11_product_experience.test.ts` to `commercialStore.ts`. See `PHASE2_REPORT.md`.
3. **ESLint / `typescript@7.0.2` incompatibility:** `npm run lint:eslint` cannot run until `typescript-eslint` adds TS 7.0 support (or TS 6.x API is installed side-by-side).
4. **Native CI/container CLIs unavailable locally:** Run `actionlint`, `hadolint`, `docker compose config`, `trivy`, and `osv-scanner` in CI or a local Docker environment.
5. **`distilabel` in `python-engine/requirements.txt`:** Left out because Docker isn't available here to verify the image build; deterministic template fallback works cleanly in `python-engine/synthesizer.py`.
6. **Non-blocking note on `litellm` egress:** `litellm` attaches to `originzero_egress` (optional `--profile litellm`) because an upstream model proxy requires outbound API access; `python-engine` and `llamafactory` remain strictly internal-only.

---

## Phase 8 Completion Status (`v0.2.0`, 2026-12-29)

**Status:** **Complete & Verified** (see [`PHASE8_REPORT.md`](./PHASE8_REPORT.md), [`LAUNCH_CHECKLIST.md`](./LAUNCH_CHECKLIST.md), and [`CHANGELOG.md`](./CHANGELOG.md)).

- **Multi-node topology:** Added `docker-compose.prod.yml`, `ops/Caddyfile`, Valkey-backed rate limiter (`ORIGINZERO_VALKEY_RATE_LIMIT`, fail-OPEN to memory), and Valkey watch leader election (`oz:watch:leader`).
- **Workload isolation:** Added `interactive`, `agent` (per-tenant fairness), and queued `background` lanes with 70/30 default LIVE slot split and counts-only `/api/health.lanes`.
- **Trust Center & compliance:** Added code-verified `docs/SECURITY.md`, `docs/DATA_HANDLING.md`, `docs/COMPLIANCE_ROADMAP.md`, and public `/trust` page with honest compliance status.
- **Launch instrumentation & ops:** Added privacy-safe `activation_events` funnel (`025_activation_funnel_events`), admin-only `/api/console/funnel`, `/api/studio/funnel`, and `/api/admin/error-budget`, compact UI panel in `CommercialAdminSection.tsx`, and flag-gated weekly ops digest.
- **Final verification (`v0.2.0`):** `npm run lint` 0 errors | `npm run build` PASS | `npm test` **308 pass, 0 fail, 4 skipped** | `npm run test:ui` **27/27** | `npm run smoke:deploy` **6/6** | `npx playwright test` **6/6**.

