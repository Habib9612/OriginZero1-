# OriginZero Deploy Readiness Report

**Generated:** 2026-12-28
**Scope:** Phases 0–6 deploy-readiness pass (additive tooling, container hardening, CI gates, E2E suite, smoke test, checklist mapping).
**Production Build:** `vite build` + `esbuild` (`dist-server/server.mjs`) — **PASS**

---

## Executive Summary

| Phase / Tool | Status | Result |
| --- | --- | --- |
| Phase 0 — Dev tooling & binaries | Complete (sandbox limits noted) | Installed `eslint-plugin-react-refresh`, `knip`, `dependency-cruiser`, `@playwright/test`. Native binaries (`actionlint`, `hadolint`, `trivy`, `osv-scanner`, `docker`, `act`) unavailable in sandbox. |
| Phase 1 — ESLint | Config updated / blocked by TS 7.0 | Updated `eslint.config.mjs` with `react-refresh` (warn) and ignores. `typescript-eslint@8.77.0` does not support `typescript@7.0.2`. |
| Phase 1 — Knip | Complete (report only) | 10 unused files reported (0 deleted), 193 unused exports, 67 unused types, 1 unused dep (`motion`), 1 devDep (`@playwright/test`, now used). |
| Phase 1 — dependency-cruiser | Config updated / TS 7.0 fallback | `.dependency-cruiser.cjs` configured (`no-ui-to-server` error, `no-circular` warn). `dependency-cruiser@18.9.1` emitted `missing-tsc-transpiler` on TS 7.0; fallback Node import-graph scan across **340** files found **0** `no-ui-to-server` violations and **0** runtime circular dependencies. |
| Phase 2 — Workflows & Containers | Complete (manual audit + hardened) | Hardened `python-engine/Dockerfile` (removed `curl`, added non-root `ozpython` 1001, stdlib `HEALTHCHECK`). Verified `docker-compose.yml` isolation. `actionlint`/`hadolint`/PyYAML unavailable in sandbox; `.github/workflows/ci.yml` (250 lines) and `gitleaks.yml` (23 lines) verified 0 tabs, 0 `continue-on-error`. |
| Phase 3 — Security Scanning | Configured / sandbox scan deferred to CI | Added blocking `trivy-fs-scan` job (`CRITICAL,HIGH`, `exit-code: '1'`, no `continue-on-error`) to `.github/workflows/ci.yml`. `npm audit` returned `ENOLOCK` (repo uses `bun.lock`). Documented in `SECURITY_NOTES.md`. |
| Phase 4 — Playwright E2E | **PASS (6/6)** | `playwright.config.ts` + 6 specs in `tests/e2e/` passing against production build on port `3911`. Added blocking `e2e` job (`needs: production-startup`) to `ci.yml`. |
| Phase 5 — Deploy Smoke Test | **PASS (6/6)** | `scripts/deploy_smoke.sh` passed all fail-closed guard and live posture checks. Wired into `production-startup` job in `ci.yml` and documented in `DEPLOY_CHECKLIST.md` Section 9. |
| Git status | Not applicable in sandbox | `/app/applet` has no `.git` directory (`fatal: not a git repository`); changes could not be committed in-container. |

---

## Phase 1 — Static Analysis Details

### ESLint (`eslint.config.mjs`)
- Added `eslint-plugin-react-refresh` (warn, `{ allowConstantExport: true }`) and ignored `dist-server/`, `node_modules/`, `python-engine/`, and `*.config.{js,cjs,mjs}`.
- **Execution limitation:** `npx eslint src/ server/ scripts/ tests/` exited with `Error: typescript-eslint does not support TS 7.0` because this repository ships `typescript@7.0.2`. `typescript` was intentionally **not** downgraded to avoid breaking the project toolchain or `tsc --noEmit`.
- Re-run ESLint automatically in CI once `typescript-eslint` adds TS 7.0 support (or if the repo pins TS 6.x).

### Knip (`knip.json`)
- Entry points configured: `src/main.tsx`, `server.ts`, `scripts/*.{ts,sh}`, `tests/*.test.ts`, `tests/e2e/*.spec.ts`, `src/__tests__/*.test.tsx`, `server/config/provisionSecrets.ts`, `sdk/typescript/**/*.ts`.
- **Reported (none deleted):**
  - **10 unused files:** `server/integrations/index.ts`, `server/integrations/integrationDoctor.ts`, `server/model-intelligence/extraction/chunkPreparation.ts`, `src/components/DeveloperPortal.tsx`, `src/components/SdkQuickstart.tsx`, `src/components/sections/portal-section.tsx`, `src/components/sections/pricing-preview.tsx`, `src/components/shared/reveal.tsx`, `src/components/shared/spotlight.tsx`, `tests/benchmark_retrieval.ts`.
  - **193 unused exports**, **67 unused types**.
  - **1 unused dependency:** `motion`.
  - **1 unused devDependency at scan time:** `@playwright/test` (now actively used by `playwright.config.ts` and `tests/e2e/*.spec.ts`).

### Dependency Graph (`.dependency-cruiser.cjs`)
- Rules configured: `no-ui-to-server` (`error`), `no-circular` (`warn`), `no-orphans` (`info`).
- `npx depcruise src server --config .dependency-cruiser.cjs` emitted `missing-tsc-transpiler` on `typescript@7.0.2` (`0 modules, 0 dependencies cruised`).
- Fallback direct Node import-graph scan across **340** TS/TSX/JS files (`src/`, `server/`, `server.ts`):
  - **`no-ui-to-server` violations:** **0**
  - **Runtime circular dependencies:** **0**

---

## Phase 2 — Workflows & Container Audit

- **Native binaries in sandbox:** `actionlint: NO`, `hadolint: NO`, `trivy: NO`, `osv-scanner: NO`, `docker: NO`, `act: NO`. Unofficial npm placeholder packages (`osv-scanner@0.0.1`, `actionlint@2.0.6`, `hadolint@0.4.2`) were intentionally **not** installed. PyYAML is also unavailable locally.
- **Workflow sanity checks:**
  - `.github/workflows/ci.yml`: 250 lines, 0 tabs, 0 `continue-on-error`. Contains `trivy-fs-scan`, `production-startup` (invoking `scripts/deploy_smoke.sh`), and `e2e` (`needs: production-startup`).
  - `.github/workflows/gitleaks.yml`: 23 lines, 0 tabs, 0 `continue-on-error`.
- **`Dockerfile` (app):** Already uses `node:22-slim`, non-root `USER originzero`, `rm -rf /var/lib/apt/lists/*`, and `HEALTHCHECK`.
- **`python-engine/Dockerfile` (hardened):** Removed unused `curl`, added non-root user `ozpython` (UID/GID 1001), `COPY --chown=ozpython:ozpython`, `USER ozpython`, and Python stdlib `urllib.request` `HEALTHCHECK` against `http://127.0.0.1:8000/health`.
- **`docker-compose.yml` isolation:**
  - `python-engine`: `expose: ["8000"]`, no host `ports:`, `originzero_internal` only (zero-egress).
  - `llamafactory`: `expose: ["8001"]`, no host `ports:`, `originzero_internal` only, NVIDIA GPU reservation declared (`deploy.resources.reservations.devices`).
  - `litellm`: `expose: ["4000"]`, no host `ports:`, attached to `originzero_egress` + `originzero_internal` for optional upstream provider API calls when enabled via `--profile litellm`.

---

## Phase 3 — Security Scanning

- `SECURITY_NOTES.md` documents sandbox binary unavailability, `bun.lock` vs `package-lock.json` (`npm audit` returned `ENOLOCK`), container hardening, compose network isolation, and TS 7.0 tooling compatibility.
- Blocking CI job `trivy-fs-scan` added to `.github/workflows/ci.yml`: `aquasecurity/trivy-action@master`, `scan-type: 'fs'`, `severity: 'CRITICAL,HIGH'`, `exit-code: '1'`, `ignore-unfixed: true`, no `continue-on-error`.
- Recommend running `trivy`, `osv-scanner`, `actionlint`, and `hadolint` on the first GitHub Actions run (or locally with Docker) to clear any CVEs or YAML lint warnings before tagging a release.

---

## Phase 4 — Playwright E2E Suite (`npx playwright test`)

Booted the production build (`dist/` + `dist-server/server.mjs`) via `playwright.config.ts` on `http://127.0.0.1:3911` using headless Chromium (`/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell`):

- **PASS (6/6 in 14.4s):**
  1. `tests/e2e/auth-guard.spec.ts` — unauthenticated `/studio` and `/console` render the login view (779ms)
  2. `tests/e2e/deeplinks.spec.ts` — `/console/training` → `/studio/training`, `/studio/playground` → `/console/playground`, `/console/nonexistent` fallback renders safely without crash and clicking `Overview` activates `aria-current="page"` at `/console/overview` (1.7s)
  3. `tests/e2e/pricing.spec.ts` — renders all 5 tier cards at `375x667` mobile without horizontal overflow (611ms)
  4. `tests/e2e/signup-agents.spec.ts` — signup with `?product=agents` lands in `/console` with Agent Console nav only (737ms)
  5. `tests/e2e/signup-models.spec.ts` — signup with `?product=models` lands in `/studio` with Model Studio nav only (790ms)
  6. `tests/e2e/switcher.spec.ts` — product switcher toggles cleanly between `/console` and `/studio` (1.1s)

*(Note: Initial run was 5/6 because freshly signed-up users on `/console/nonexistent` have incomplete onboarding, so `ConsoleShell` intentionally renders `OnboardingFlow` instead of highlighting `Overview`. Updated `deeplinks.spec.ts` to assert the safe fallback and then click `Overview` to confirm active nav state.)*

---

## Phase 5 — Deploy Smoke Test (`scripts/deploy_smoke.sh`)

Executed `npm run build && ./scripts/deploy_smoke.sh` — **Summary: 6 passed, 0 failed**:

- `PASS` Guard: production startup refused without `ORIGINZERO_SESSION_SECRET` (`ORIGINZERO_REQUIRE_SESSION_SECRET=true`)
- `PASS` Guard: postgres startup refused without DB configuration
- `PASS` `GET /api/health` became ready
- `PASS` Health posture: `environment=production`, `requireApiKey=true`, `adminConfigured=true`
- `PASS` `GET /api/studio/capabilities`: `litellm`/`llamafactory`/`syntheticData`/`comparisonEval` all `false` by default
- `PASS` `GET /api/keys` without auth rejected (`401`)

---

## `DEPLOY_CHECKLIST.md` Mapping

| Checklist Section | Status | Evidence / Owner Action |
| --- | --- | --- |
| 1. Runtime Secrets | Verified (guard) / Env pending | Fail-closed session-secret guard verified by `deploy_smoke.sh` (`ORIGINZERO_REQUIRE_SESSION_SECRET=true`). Inject real secrets (`ORIGINZERO_SESSION_SECRET`, `ORIGINZERO_API_SECRET`, `ORIGINZERO_ADMIN_KEY`, `ORIGINZERO_APP_PUBLIC_URL`, etc.) in host secret store at deploy time. |
| 2. Transactional Email (Resend) | Pending host config | Set `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and verify sending domain in Resend before enabling self-serve signups. |
| 3. Database & Cache Posture | Verified (guard) / Env pending | Fail-closed Postgres-without-DB guard verified by `deploy_smoke.sh`. Choose single-instance SQLite (`max-instances=1` + persistent volume) or Postgres + Valkey for horizontal scale. |
| 4. LIVE Browser Layer | Pending host check | Deploy repo `Dockerfile` (includes Chromium) or configure `BROWSER_SERVICE_URL`; verify `/api/health.layers.live` and `liveDisabledReason`. |
| 5. First Admin / Customer Key | Pending post-deploy | Set `ORIGINZERO_ADMIN_KEY` in secret store; bootstrap via verified `/register` flow or admin key endpoint. |
| 6. Backup / Restore | Pending ops setup | Configure off-container SQLite backup copy or Cloud SQL automated backups / PITR. |
| 7. Graceful Shutdown | Implemented | SIGTERM/SIGINT graceful shutdown with 5 s hard timeout already implemented in server entrypoint. |
| 7a. Optional Research Layer | Verified off by default | Remains disabled unless `ORIGINZERO_RESEARCH_ENABLED=true` + `GEMINI_API_KEY` are explicitly configured. |
| 8. Optional Hosted Infisical | Optional / Env pending | Configure `INFISICAL_*` vars if using Infisical Universal Auth instead of platform-native secrets. |
| 9. Pre- & Post-Deploy Verification | **Pre-deploy PASS** / Post-deploy pending | `npm run build && ./scripts/deploy_smoke.sh` (6/6 PASS) and `npx playwright test` (6/6 PASS) verified locally. Run `BASE_URL=https://... scripts/smoke-production.sh` after live deployment. |

---

## Remaining Actions Before Live Production Release

1. Push/export these workspace changes into your Git repository (no `.git` directory exists in this sandbox) and run the GitHub Actions workflow so `trivy-fs-scan`, `production-startup`, and `e2e` execute in CI.
2. Run `actionlint`, `hadolint`, `trivy`, and `osv-scanner` locally or in CI against the repo and address any `CRITICAL`/`HIGH` findings or YAML lint issues.
3. Configure production environment secrets, Resend email credentials, and persistent storage / Postgres before running `scripts/smoke-production.sh` against the live URL.
4. Optionally review the 10 unused files and unused `motion` dependency flagged by Knip before pruning, and upgrade/enable ESLint & dependency-cruiser checks once `typescript-eslint` / `dependency-cruiser` support TS 7.0.
