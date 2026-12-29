# Changelog

All notable changes to OriginZero are documented in this file.

## [0.2.0] - 2026-12-29

Production launch release completing Phases 1–8 across Agent Console (`/console`) and Model Studio (`/studio`).

### Phase 8 — Production Launch & Scale
- **Multi-node topology:** Added `docker-compose.prod.yml` (Caddy load balancer + 2 app replicas + PostgreSQL `pgvector` + Valkey + network-isolated `python-engine`) and `ops/Caddyfile`. Expanded `docs/PRODUCTION_DEPLOY.md` with a full state-locality inventory and horizontal launch guide.
- **Distributed coordination:** Added `ORIGINZERO_VALKEY_RATE_LIMIT` toggle and injectable Redis client support to `TenantRateLimiter` (fails OPEN to in-memory on Valkey outage). Added `ValkeyLeaderElector` (`SET oz:watch:leader NX PX 30000` with Lua compare-renew/release) to `WatchScheduler` so replicas never double-fire scheduled watches.
- **Workload isolation:** Added `WorkloadLaneController` isolating `interactive`, `agent` (per-tenant concurrency fairness), and `background` (queued) traffic with configurable LIVE browser slot split (default 70% interactive+agent / 30% background). Exposed counts-only `lanes` on `/api/health`.
- **Trust Center & compliance honesty:** Added code-verified `docs/SECURITY.md`, `docs/DATA_HANDLING.md`, and `docs/COMPLIANCE_ROADMAP.md`, plus public `/trust` page (`src/pages/TrustPage.tsx`) linked from the footer and `SecurityPage.tsx`. Replaced overstated compliance badge copy with honest roadmap status.
- **Launch instrumentation & ops:** Added privacy-safe `activation_events` migration (`025_activation_funnel_events`), dual-driver `activationFunnel.ts` (`signup` → `first_api_key` → `first_retrieval` → `first_watch` → `first_dataset` → `first_finetune`), admin-only `/api/console/funnel`, `/api/studio/funnel`, and `/api/admin/error-budget` endpoints, a compact "Activation & Error Budget" panel in `CommercialAdminSection.tsx`, and flag-gated weekly ops digest (`ORIGINZERO_OPS_DIGEST_ENABLED`).
- **Launch checklist:** Added `LAUNCH_CHECKLIST.md` runbook covering secret provisioning, multi-node boot, smoke checks, benchmarks, MCP submission, and design-partner onboarding.

### Phase 7 — Agent Browser Primitives, Discoverability & Activation Telemetry
- Added flag-gated (`ORIGINZERO_BROWSER_ACTIONS_ENABLED=false` default) interactive browser primitives (`POST /api/retrieve/actions` and MCP `browse_url`) with sensitive-selector blocking, same-domain enforcement, action/timeout caps, and trace redaction.
- Added `/.well-known/agents.json` alias, updated discovery manifests (`/llms.txt`, `/openapi.json`), and created `docs/MCP_REGISTRY_SUBMISSION.md`.
- Added write-once `first_retrieval_at` tracking on organizations and admin-gated `GET /api/admin/activation`.

### Phase 6 — Reflex Arc
- Added reflex cache of learned resolution strategies, shadow retrieval verification for cheaper paths, and signed provenance certificates on retrieval responses.

### Phase 5 — Fact-Delta Stream & Dataset Lineage
- Added Watch Stream (`/api/watches`, `WatchStreamSection.tsx`) with 4-tier cost-optimized change detection (`SIR RSS/Atom -> 304 ETag -> LITE HTTP -> gated LIVE`) and HMAC-SHA256 signed `FactDelta` events.
- Added dataset lineage fields, staleness tracking, versioned re-retrieval (`v{N+1}`), drift alert thresholds, and 3 flag-gated MCP tools (`watch_source`, `list_watches`, `get_fact_deltas`).

### Phases 1–4 — Core Readiness, Benchmarks & Production Package
- Completed plain-English copy rewrite across Agent Console and Model Studio with strict post-auth product routing and query-preserving cross-product deep-link redirects.
- Aligned pricing tiers in `src/config/pricing.ts` with enforced commercial quotas in `commercialStore.ts`.
- Added `npm run smoke:deploy` (`scripts/deploy_smoke.sh`), `.env.production.example`, `docs/PRODUCTION_DEPLOY.md`, `scripts/smoke-production.sh`, and reproducible local-fixture benchmark results in `BENCHMARK_RESULTS.md`.
- Hardened `python-engine/Dockerfile` (non-root user, stdlib healthcheck) and container network isolation.
