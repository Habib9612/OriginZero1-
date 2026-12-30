# OriginZero Gap Closure Report

**Date:** 2026-12-29
**Scope:** Closed all three remaining gaps identified after Phases 1–12: SIR Active Routing (Task 1), Extended Official-API Source Connectors (Task 2), and Dependency Leftovers (Task 3). Zero forbidden changes were made (`GHOST -> LITE -> EDGE -> LIVE` routing order, quality scoring thresholds, auth/session logic, credential vault, `endpointGuard`/SSRF rules, and fail-closed production guards remain untouched).

---

## 1. Before vs After Baseline Verification Table

| Check | Baseline (Before Edits) | Final (After Gap Closure) | Delta / Status |
| --- | --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | 0 errors | **0 errors** | PASS (green) |
| `npm run build` (`vite build` + `esbuild`) | PASS | **PASS** (`dist/` + `dist-server/server.mjs`) | PASS (green) |
| `npm run test:ui` (Vitest) | 9 files, 36/36 pass | **10 files, 38/38 pass** | **PASS (+2 new UI tests)** |
| `npm test` (Node test runner) | 343 total (339 pass, 0 fail, 4 skip) | **357 total (353 pass, 0 fail, 4 skip)** | **PASS (+14 new unit/integration tests)** |
| `npm run smoke:deploy` | 6/6 pass | **6/6 pass** | PASS (green) |
| `npx playwright test` | 9/9 pass | **10/10 pass** | **PASS (+1 new E2E spec)** |
| Python synthesizer verification (`python3`) | N/A | **Verified OK** (`distilabel` flag guard + local fallback) | PASS |

---

## 2. What Was Built

### Task 1 — SIR Active Routing (`shadow -> advisory -> enforce`)
- **`server/registry/activeRouting.ts`**:
  - Implemented `getRoutingHint(host, tenantId)` and `evaluateHostOutcomesForRoutingHint(...)` aggregating the last `N=50` non-GHOST outcomes per tenant/host (`sampleSize >= 10`, else `null`).
  - Recommends `lite_http` (`skipLive: true`) when `>=90%` of LIVE attempts scored below quality threshold (`52`) OR `>=85%` of LITE/EDGE attempts succeeded. Recommends `edge_feed_upgrade` (or `live_browser` if EDGE also failed `>=70%`) when LITE failed `>=70%` historically.
  - Tracks per-tenant and global `hintsEvaluatedCount`, `hintsAppliedCount`, `hintsAcceptedCount`, and `acceptanceRatePct`.
- **`server/intelligence/routerEngine.ts` + `server/types.ts`**:
  - Consults `getRoutingHint` only when `ORIGINZERO_SIR_ACTIVE_ROUTING=true`.
  - In `advisory` mode (default when enabled), hints can trigger EDGE feed upgrade attempts earlier while retaining normal escalation and quality gates (quality is never lowered below the no-hint baseline).
  - In `enforce` mode, permits skipping LIVE (`skipLive`) when the hint advises doing so, still gated by quality checks.
  - Records `sirHint` on both `DecisionRecord` and `RetrievalResult` and appends an execution trace step when enabled (strictly omitted when flag is OFF).
- **`server/registry/types.ts`, `server/registry/service.ts`, `src/components/SourceIntelligencePanel.tsx`**:
  - Exposed `activeRouting` summary on `/api/registry/shadow-metrics`.
  - Added read-only **"Active Routing"** status block (`data-testid="sir-active-routing-status"`) displaying `Mode` (`shadow` / `advisory` / `enforce`), `Hints Applied`, and `Acceptance Rate` with zero new interactive controls.
- **Database Parity:** Uses existing `IDatabase` methods (`queryRetrievalHistory`, `listSirPathProfiles`) already implemented across SQLite (`PersistentDatabase`) and Postgres (`PostgresAdapter`), requiring zero schema migrations.

### Task 2 — Extended Official-API Source Connectors
- **`server/model-intelligence/connectors/types.ts` & `connectorRegistry.ts`**:
  - Additively extended `ConnectorCategory` union with `'research' | 'regulatory' | 'community' | 'media'` and preserved `rateLimitInfo { requestsPerMinute, maxConcurrency }` with additive optional `requestsPerSecond`, `license`, and `featureFlag`.
  - Registered all 6 adapters behind default-OFF feature flags so default runtime behavior and catalog invariants remain unchanged until explicitly enabled:
    - `server/model-intelligence/connectors/adapters/arxivConnector.ts` (`arxiv`, category `research`, Atom XML via `fast-xml-parser`, `arXiv non-exclusive distribution`, 1 req/3s throttle, `published` checkpoint).
    - `server/model-intelligence/connectors/adapters/openalexConnector.ts` (`openalex`, category `research`, polite-pool `mailto`, `CC0-1.0`, `updated_date` checkpoint).
    - `server/model-intelligence/connectors/adapters/secEdgarConnector.ts` (`sec_edgar`, category `regulatory`, mandatory `User-Agent` contact email validation, `public-domain`, accession number checkpoint).
    - `server/model-intelligence/connectors/adapters/stackExchangeConnector.ts` (`stack_exchange`, category `community`, API v2.3, stamps `CC BY-SA 4.0` into `metadata.license`, `last_activity_date` checkpoint).
    - `server/model-intelligence/connectors/adapters/redditConnector.ts` (`reddit`, category `community`, OAuth2 script-app vault flow via `oauth.reddit.com`, `reddit-api-terms`, fullname `t3_...` checkpoint).
    - `server/model-intelligence/connectors/adapters/youtubeConnector.ts` (`youtube`, category `media`, official `googleapis.com/youtube/v3` metadata & captions metadata ONLY — zero scraping or `yt-dlp`, `youtube-api-terms`, `publishedAt` checkpoint).
- **`src/components/dashboard/sections/ConnectorsSection.tsx`**:
  - Extended `ConnectorCategory` additively, grouped catalog cards into per-category `<section>` blocks across all 10 categories, added **License** badge + **Rate Limit** badge on every card, and added explicit per-group empty states (`No connectors available in <Category> yet.`).
- **`docs/CONNECTORS.md`**:
  - Documented core and extended connectors, env flags, rate limits, licenses, checkpoint behavior, and the explicit **REJECTED** list (`Twitter/X scraping`, `LinkedIn`, `Instagram`, `Facebook`, `TikTok`).

### Task 3 — Dependency Leftovers
- **`python-engine/requirements.txt` & `python-engine/synthesizer.py`**:
  - Added `# distilabel>=1.0` under an optional marker comment in `requirements.txt`.
  - Added `try_import_distilabel()` guarded by `ORIGINZERO_DISTILABEL=true` in `synthesizer.py`, falling back cleanly to `distilabel-local-deterministic` when disabled or when `distilabel` is absent.
- **ESLint vs `typescript@7.0.2` (`DEPLOY_READINESS_REPORT.md`)**:
  - Verified against npm (`npm view typescript-eslint dist-tags` / `peerDependencies`): both `latest` (`8.79.0`) and `canary` (`8.79.1-alpha.3`) restrict `peerDependencies.typescript` to `>=4.8.4 <6.1.0`, incompatible with this repository's `typescript@7.0.2`.
  - Documented the verified upstream blocker in `DEPLOY_READINESS_REPORT.md`; kept `typescript@7.0.2` without downgrading and kept `"lint": "tsc --noEmit"`.

---

## 3. Environment Flags Added (All `false` / OFF by Default)

| Variable | Default | Purpose |
| --- | --- | --- |
| `ORIGINZERO_SIR_ACTIVE_ROUTING` | `false` | Enables SIR active routing hint lookup & `sirHint` trace annotation |
| `ORIGINZERO_SIR_ACTIVE_ROUTING_MODE` | `advisory` | Active mode when enabled (`advisory` or `enforce`; `shadow` when flag off) |
| `ORIGINZERO_CONNECTOR_ARXIV_ENABLED` | `false` | Enables `arxiv` official Atom API connector |
| `ORIGINZERO_CONNECTOR_OPENALEX_ENABLED` | `false` | Enables `openalex` official JSON API connector |
| `ORIGINZERO_CONNECTOR_SEC_EDGAR_ENABLED` | `false` | Enables `sec_edgar` official SEC submissions connector |
| `ORIGINZERO_CONNECTOR_STACK_EXCHANGE_ENABLED` | `false` | Enables `stack_exchange` official API v2.3 connector |
| `ORIGINZERO_CONNECTOR_REDDIT_ENABLED` | `false` | Enables `reddit` official OAuth2 connector |
| `ORIGINZERO_CONNECTOR_YOUTUBE_ENABLED` | `false` | Enables `youtube` official Data API v3 metadata/captions connector |
| `ORIGINZERO_DISTILABEL` | `false` | Guards optional `import distilabel` in `python-engine/synthesizer.py` |

---

## 4. Verification Summary & New Tests Added

- **`tests/gap_sir_active_routing.test.ts`** (6 tests, PASS): `sampleSize < 10 -> null`, `N=50` windowing, LIVE-failure & LITE/EDGE-success -> `lite_http`, LITE-failure -> `edge_feed_upgrade` / `live_browser`, and `IntelligenceEngine` integration showing `sirHint` present with flag ON and absent with flag OFF.
- **`tests/gap_extended_connectors.test.ts`** (8 tests/subtests, PASS): default flag-OFF isolation + mocked local HTTP server verification for `arxiv`, `openalex`, `sec_edgar`, `stack_exchange`, `reddit`, and `youtube` covering `getManifest()`, `validateConfiguration()`, `testConnection()`, `discoverResources()`, `fetchResource()`, `fetchResourceChanges()` checkpoint round-trips, `metadata.license` propagation, and `rateLimitInfo` enforcement.
- **`src/__tests__/gap_ui_panels.test.tsx`** (2 Vitest specs, PASS): read-only `Active Routing` block in `SourceIntelligencePanel` and category grouping, license/rate-limit badges, and per-group empty states in `ConnectorsSection`.
- **`tests/e2e/connectors-categories.spec.ts`** (Playwright E2E, PASS): authenticated `/studio/connectors` renders category groups, connector cards, license badges, and rate-limit badges.
- **`python-engine/tests/test_engine.py`** + Python inline check (PASS): `synthesizer.py` falls back cleanly to `distilabel-local-deterministic` when `ORIGINZERO_DISTILABEL` is off or `distilabel` is not installed.

---

## 5. Deferred / Environmental Notes

1. **`npm run lint:eslint` deferred:** Upstream `typescript-eslint` (`8.79.0` / `canary 8.79.1-alpha.3`) does not yet support `typescript@7.0.2`. Documented in `DEPLOY_READINESS_REPORT.md` per Task 3b instructions (`typescript` not downgraded; `npm run lint` remains `tsc --noEmit`).
2. **Checkpoint Git Commits Not Created in Container:** The `/app/applet` workspace does not contain a `.git` repository, so `git commit` checkpoints could not be executed locally. Commit the changes when syncing to your Git repository.
