# Phase 7 Report — Agent Browser Primitives, Discoverability & Activation Telemetry

## Summary

Phase 7 delivers three scoped capabilities while keeping new runtime actions feature-flagged **OFF by default**:

1. **Interactive agent-browser primitives (LIVE tier, flag-gated OFF by default)**
   - Feature flag: `ORIGINZERO_BROWSER_ACTIONS_ENABLED` (alias: `ORIGINZERO_BROWSER_ACTIONS`), defaulting to `false` in `server/config/env.ts`.
   - Validation & schema (`server/types.ts`): `BrowserActionItemSchema`, `BrowserActionsSchema` (1–10 actions, `timeoutMs` capped at `5000`), and `BrowserActionsRequestSchema`.
   - REST endpoints (`server.ts`):
     - `POST /api/retrieve` rejects `actions` with HTTP `400` (`BROWSER_ACTIONS_DISABLED`) when disabled.
     - `POST /api/retrieve/actions` enforces auth, verified email, project scope, quota, rate limit, feature-flag fail-closed check (`400 BROWSER_ACTIONS_DISABLED`), forces `bypassCache: true` and `allowBrowser: true`, meters usage as `browser_action_session`, and records `first_retrieval_at` on success.
   - MCP server (`server/mcp/mcpServer.ts`):
     - Registered `browse_url` (18 total MCP tools) gated on `browserActionsEnabled`, returning `markdown`, `screenshots`, and optional `metadata`.
     - Updated `retrieve_url` to fail closed if `actions` are supplied while the flag is disabled.
   - Safety guardrails (`server/layers/live.ts`, `server/intelligence/routerEngine.ts`):
     - Blocks sensitive selectors (`password`, `credit`, `card`, `cvv`, `ssn`, `pin`).
     - Enforces same-domain navigation (`assertSameDomain`).
     - Caps action count at 10 and timeout/wait at 5000ms.
     - Redacts typed input in execution traces as `[REDACTED]`.
     - Maps `BrowserActionsDisabledError` to HTTP `400` and `BrowserActionsSecurityError` to HTTP `403`.

2. **Public discoverability surface**
   - Added `/.well-known/agents.json` alias in `server/routes/discoveryRoutes.ts`.
   - Updated `server/discovery/discoveryAssets.ts` so `DISCOVERY_ENDPOINTS`, `MCP_TOOL_CATALOG`, `/llms.txt`, and `/openapi.json` document `/.well-known/agents.json`, `browse_url` (flag-gated OFF), and `POST /api/retrieve/actions` (flag-gated OFF).
   - Added `docs/MCP_REGISTRY_SUBMISSION.md` with metadata, public discovery table, registered tools, safety disclosures, and pre-submission checklist for Anthropic MCP Registry and Smithery.
   - Verified existing footer links expose `/llms.txt`, `/agents.json`, `/openapi.json`, and `/.well-known/mcp.json` with plain-English labels.

3. **Design-partner activation telemetry**
   - Added write-once `first_retrieval_at TEXT` support on `organizations`:
     - Database interface (`server/db/databaseTypes.ts`): `ActivationOrganizationItem`, `ActivationSummaryRecord`, `recordOrganizationFirstRetrieval(orgId, timestampIso)`, `getActivationSummary()`.
     - SQLite (`server/db/persistentDb.ts`): Added `first_retrieval_at` to `CREATE TABLE`, `ALTER TABLE` upgrade path, `migrateForeignKeys()` rebuild, `getOrganization`, plus write-once `UPDATE ... WHERE first_retrieval_at IS NULL` and summary calculation.
     - PostgreSQL (`server/db/postgresAdapter.ts`): Reads `first_retrieval_at` in `getOrganization` and implements `recordOrganizationFirstRetrieval` and `getActivationSummary`.
   - Wired best-effort write-once recording on successful retrievals in `POST /api/retrieve`, `POST /api/retrieve/actions`, and MCP `retrieve_url` / `browse_url`.
   - Added admin-gated `GET /api/admin/activation` in `server.ts` using constant-time `ORIGINZERO_ADMIN_KEY` comparison (`403` when unconfigured, `401` on missing/invalid key, `200` with activation summary and median time-to-first-retrieval).
   - Confirmed `OverviewSection.tsx` + `OnboardingChecklistCard.tsx` display workspace activation state and onboarding CTAs.

## Tests & Verification

- Added `tests/phase7.test.ts` (7/7 passing):
  1. `BrowserActionsSchema` enforces max 10 actions and max 5000ms timeout cap.
  2. `executeScopedBrowserActions` blocks sensitive selectors, blocks cross-domain navigation, and redacts typed text in traces.
  3. `POST /api/retrieve/actions` fails closed (`400 BROWSER_ACTIONS_DISABLED`) when OFF by default.
  4. MCP `browse_url` is registered and fails closed when OFF by default.
  5. Public discovery routes (`/llms.txt`, `/.well-known/agents.json`, `/openapi.json`, `/.well-known/mcp.json`) return HTTP `200` without auth.
  6. `first_retrieval_at` is write-once and `GET /api/admin/activation` requires valid admin key.
- Updated expected MCP tool counts for the new `browse_url` tool in `tests/ai_discovery.test.ts` (11 → 12) and `tests/mcp_server.test.ts` (17 → 18).

### Verification Results

| Check | Result |
| --- | --- |
| `npm run lint` (`tsc --noEmit`) | 0 errors |
| `npm run build` (`compile_applet`) | Passed |
| `npm test` | 301 passed, 0 failed, 4 skipped (baseline: 298 passed, 0 failed, 4 skipped) |
| `npm run test:ui` | 27/27 passed (6 files) |
| `npm run smoke:deploy` | 6/6 passed |
| `npx playwright test` | 6/6 passed |

## Notes

- No git repository is present in this environment, so checkpoint commits could not be created.
- Core routing internals, authentication verification paths, and SSRF shield core were not modified.
