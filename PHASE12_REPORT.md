# Phase 12 Report — Verified Training Data

**Date:** 2026-12-29  
**Scope:** Dataset Freshness Score, Canonical SPDX License Tracking, Verified Dataset Badge & Manifest Certification, Model Studio Verification UI, SQLite/Postgres Migration `027`, and Full Test Verification.

---

## 1. Summary of Implemented Capabilities

### Task 1 — Dataset Freshness Score (`ORIGINZERO_DATASET_FRESHNESS`, default `false`)
- Added `computeDatasetFreshness` and `evaluateDatasetFreshness` in `/server/model-intelligence/datasets/freshness.ts`.
- Computes `score` (`0–100`), `staleCount`, `totalCount`, `staleRecords`, and `computedAt` across the latest dataset version's records.
- Marks a record stale if:
  1. It already has `staleAt` set or a newer `fact_deltas` row exists for its `sourceUrl` since `retrievedAt`.
  2. Its `sourceUrl` matches an active watch target in `fact_watch_targets` / `fact_watches` and elapsed age strictly exceeds `2 × watchCadenceSeconds`.
  3. No watch cadence exists and elapsed age exceeds `ORIGINZERO_STALENESS_DEFAULT_DAYS` (default `90` days).
- Uses a 1-hour freshness cache (`freshness_computed_at`) invalidated upon mutations or incoming fact-deltas (`onFactDelta` in `server.ts` -> `datasetService.propagateFactDelta`).
- When flag is ON, `GET /api/model-intelligence/datasets/:id` returns an additive `freshness` summary; when OFF, responses remain unchanged.

### Task 2 — License Tracking (`ORIGINZERO_LICENSE_TRACKING`, default `false`)
- Added canonical SPDX allowlist, validation (`validateSpdxLicense`, `normalizeToSpdxId`), HTML/source detection (`detectRecordLicense`), and dataset aggregation (`summarizeDatasetLicenses`) in `/server/model-intelligence/datasets/license.ts`.
- Extended `HtmlParser` (`/server/model-intelligence/extraction/parsers/htmlParser.ts`) to extract `<link rel="license">`, `<a rel="license">`, `<meta name="license">`, and JSON-LD `license` metadata, propagated during generation (`datasetGenerator.ts`).
- Strict SPDX validation rejects malformed/non-canonical strings (e.g., `GPL-ish`) with HTTP `400` and accepts canonical identifiers (e.g., `GPL-3.0-only`, `MIT`, `Apache-2.0`, `CC-BY-4.0`, `CC0-1.0`).
- Added endpoints and filters in `/server/model-intelligence/datasets/routes.ts`:
  - `PATCH /api/model-intelligence/datasets/:datasetId/records/:recordId` (`sourceLicense` update).
  - `POST /api/model-intelligence/datasets/:datasetId/records/set-license` (bulk/scoped SPDX license assignment).
  - `GET /api/model-intelligence/datasets/:datasetId/records?license=...` (server-side license filter).
  - Additive `licenseSummary` on `GET /api/model-intelligence/datasets/:id` when flag ON.

### Task 3 — Verified Dataset Badge & Manifest Certification (`ORIGINZERO_VERIFIED_DATASETS`, default `false`)
- Added `computeVerifiedStatus` in `/server/model-intelligence/datasets/verification.ts` enforcing all 5 criteria (0-record datasets cannot earn verification):
  1. Freshness score `>= 80`
  2. 100% provenance (`sourceUrl`, `retrievedAt`, `contentHash`)
  3. 100% known canonical SPDX licenses
  4. 100% governance `approved`
  5. Average quality score `>=` threshold (default `70`, overridable via `ORIGINZERO_VERIFIED_QUALITY_MIN`)
- Persists `verified_at` on `mi_datasets` when earned and resets it to `NULL` immediately whenever any criterion breaks.
- Added `GET /api/model-intelligence/datasets/:datasetId/verification` and included the `verification` block inside `manifest` exports (`/server/model-intelligence/datasets/datasetExporter.ts`) when earned.
- Wired flag-gated `POST /api/model-intelligence/datasets/:datasetId/re-retrieve` to re-fetch stale records through the existing retrieval engine (`TierBadge` context) and reset refreshed records to `pending_review`.

### Task 4 — Model Studio UI (`/studio`)
- Exposed `datasetFreshness`, `licenseTracking`, and `verifiedDatasets` (all default `false`) via `GET /api/studio/capabilities` (`/server.ts`, `/src/lib/studioCapabilities.ts`).
- Added `/src/lib/spdxLicenses.ts` with canonical SPDX select options (dropdown-only; no free-text SPDX entry in UI).
- Updated `/src/components/dashboard/sections/TrainingStudioSection.tsx`:
  - Dataset list: Freshness score chip (green/amber/red) and Verified Dataset badge when capability flags are enabled.
  - Dataset detail: 5-criteria Verification checklist + badge status, Freshness breakdown + one-click `"Re-retrieve stale records"` button, and License breakdown + bulk/per-record SPDX dropdowns and license filter.

### Database & SQLite/Postgres Parity
- Created `/server/db/migrations/027_dataset_freshness_license_verification.up.sql` and `.down.sql`.
- Registered migration `27` in `/server/db/postgresMigrations.ts`.
- Added SQLite runtime column parity helper `ensureSqliteDatasetColumns` in `/server/model-intelligence/datasets/datasetStore.ts` alongside SQLite/Postgres-compatible queries for `fact_watch_targets` and `fact_deltas`.

---

## 2. Files Added & Modified

**Added:**
- `server/db/migrations/027_dataset_freshness_license_verification.up.sql`
- `server/db/migrations/027_dataset_freshness_license_verification.down.sql`
- `server/model-intelligence/datasets/freshness.ts`
- `server/model-intelligence/datasets/license.ts`
- `server/model-intelligence/datasets/verification.ts`
- `src/lib/spdxLicenses.ts`
- `tests/phase12_dataset_verification.test.ts`
- `src/__tests__/dataset_verification_ui.test.tsx`
- `tests/e2e/dataset-verification.spec.ts`
- `PHASE12_REPORT.md`

**Modified:**
- `server/db/postgresMigrations.ts`
- `server/model-intelligence/datasets/types.ts`
- `server/model-intelligence/datasets/datasetStore.ts`
- `server/model-intelligence/datasets/datasetGenerator.ts`
- `server/model-intelligence/datasets/datasetExporter.ts`
- `server/model-intelligence/datasets/datasetService.ts`
- `server/model-intelligence/datasets/routes.ts`
- `server/model-intelligence/extraction/parsers/htmlParser.ts`
- `server.ts`
- `src/lib/studioCapabilities.ts`
- `src/components/dashboard/sections/TrainingStudioSection.tsx`

---

## 3. Environment Flags (All Default OFF)

| Flag | Default | Purpose |
| --- | --- | --- |
| `ORIGINZERO_DATASET_FRESHNESS` | `false` | Enables dataset freshness scoring, 1h cache, delta invalidation, and `freshness` API field |
| `ORIGINZERO_LICENSE_TRACKING` | `false` | Enables SPDX validation, HTML/source license capture, bulk/record SPDX endpoints, and `licenseSummary` |
| `ORIGINZERO_VERIFIED_DATASETS` | `false` | Enables 5-criteria dataset verification, `verified_at` persistence, `/verification`, manifest block, and `re-retrieve` |

---

## 4. Verification Results (Baseline vs. Final)

| Check | Baseline (Pre-Phase 12) | Final (Post-Phase 12) | Notes |
| --- | --- | --- | --- |
| `npm run lint` (`tsc --noEmit`) | PASS (0 errors) | PASS (0 errors) | Clean TypeScript check |
| `npm run build` | PASS | PASS | `dist/` & `dist-server/server.mjs` clean |
| `npm run smoke:deploy` | 6/6 PASS | 6/6 PASS | All capabilities verified `false` by default |
| `npm run test:ui` (Vitest) | 34/34 PASS (8 files) | 36/36 PASS (9 files) | +2 new Phase 12 UI tests |
| `npx playwright test` | 8/8 PASS | 9/9 PASS | +1 new Phase 12 E2E test (`dataset-verification.spec.ts`) |
| `node --import tsx --test tests/phase12_dataset_verification.test.ts` | N/A | 5/5 PASS | Covers flags OFF, freshness 1h cache & delta/2x/90d rules, SPDX HTTP 400 validation, 5-criteria verification & revocation |
| `npm test` | 332 pass / 4 skip / 2 fail (338) | 337 pass / 4 skip / 2 fail (343) | +5 new passing tests; identical 2 pre-existing fails (`tests/phase7.test.ts:291` row-window check in persistent `data/originzero.db`) |

---

## 5. Repository / Environment Notes

- **Git Availability:** `.git` is not present in `/app/applet`, so git checkpoint commits could not be executed.
- **Pre-existing Test Note:** `tests/phase7.test.ts:291` (and its parent suite) failed identically in both the pre-Phase-12 baseline and final `npm test` run due to >50 accumulated rows in `data/originzero.db` pushing `partner-co` outside the activation summary's top-50 window; `tests/phase7.test.ts` was left untouched per safety protocol.
