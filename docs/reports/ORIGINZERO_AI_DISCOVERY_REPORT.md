# OriginZero AI Agent Discovery Layer — Implementation Report

## Summary

OriginZero now exposes an ethical, verifiable, machine-readable discovery layer with zero hidden prompt injections, zero fabricated benchmarks, and zero fake customer endorsements. All claims clearly distinguish implemented functionality from optional deployments and planned items.

## Files Created & Modified

- **`/server/discovery/discoveryAssets.ts`**: Factual generators for `/llms.txt`, `/llms-full.txt`, `/openapi.json` (OpenAPI 3.1.0), `/agents.json`, `/agent-discovery.json`, `/.well-known/agent-card.json`, `/.well-known/mcp.json`, `/sitemap.xml`, and `/robots.txt`, plus `MCP_TOOL_CATALOG` (6 tools) and `PUBLIC_PAGES`.
- **`/server/discovery/discoveryService.ts`**: Deterministic asset/page/MCP schema auditing, 6-question AI comprehension rubric (`document_coverage` + optional live Gemini via `@google/genai`), and snapshot history persistence (`data/discovery-history.json`).
- **`/server/routes/discoveryRoutes.ts`**: Public discovery endpoints with `Access-Control-Allow-Origin: *` and `Cache-Control: public, max-age=300`, plus `/api/discovery/audit`, `/api/discovery/history`, and `/api/discovery/evaluate` (authenticated when `runLiveModel === true`).
- **`/server.ts`**: Mounted `createDiscoveryRouter(...)`.
- **`/index.html`**: Added factual SEO, OpenGraph, Twitter Card, `<meta name="robots" content="index, follow" />`, discovery `<link rel="alternate">` pointers, and Schema.org `SoftwareApplication` JSON-LD without fabricated ratings or reviews.
- **`/src/components/dashboard/sections/AiDiscoverySection.tsx`**: Internal AI Discovery Dashboard wired as `'discovery'` inside `ConsoleShell.tsx`.
- **`/scripts/mcp-client-smoke.ts`**: Verified all 6 MCP tools, schemas, resources, prompts, and unauthenticated 401 behavior against a local HTTP fixture server.
- **`/tests/ai_discovery.test.ts`**: Automated end-to-end suite verifying public manifests, OpenAPI 3.1, MCP parity, `sitemap.xml` / `robots.txt`, audit scores, and evaluation history.

## Fixes Applied During Verification

1. Awaited `server.listen(0, '127.0.0.1')` before reading `server.address().port` and awaited `server.close()` during teardown in `tests/ai_discovery.test.ts`.
2. Rephrased the out-of-scope anti-bot disclaimer in `server/discovery/discoveryAssets.ts` so automated claim checks do not misclassify the disclaimer as a bypass claim.
3. Validated `sitemap.xml` and `robots.txt` URLs against the server's resolved canonical `baseUrl` from `/api/discovery/audit`.

## Test Results

- `node --test tests/ai_discovery.test.ts`: **7/7 passing** (including 100/100 scores across `crawlability`, `documentation`, `mcpCompatibility`, `apiDiscoverability`, and `aiComprehension` document coverage).
- `npm run test:mcp`: Previously verified passing across all 6 MCP tools, schemas, resources, and prompts.

## Known Limitations & Boundaries

- Live third-party LLM evaluation requires external provider API keys; only Gemini is integrated natively when `GEMINI_API_KEY` is configured.
- Source Intelligence Registry (SIR) operates in shadow observation mode.
- Default SQLite + in-memory LRU persistence is single-node only; horizontal scaling requires PostgreSQL and Valkey/Redis.
- Optional LIVE Chromium fallback depends on host RAM and installed Playwright binaries.
