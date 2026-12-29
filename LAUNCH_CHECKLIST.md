# OriginZero Production Launch Checklist (`v0.2.0`)

Use this human runbook to take OriginZero from repository release to live multi-node production. Every step links to the existing script or document in this repository.

## 1. Provision Runtime Secrets & Database
- [ ] Review and copy [`.env.production.example`](./.env.production.example) to your host secret manager (do **not** commit populated `.env` files).
- [ ] Generate cryptographically strong runtime secrets using:
  ```bash
  npm run secrets:generate
  ```
  (Set `ORIGINZERO_SESSION_SECRET`, `ORIGINZERO_API_SECRET`, `ORIGINZERO_ADMIN_KEY`, `ORIGINZERO_MODEL_ENCRYPTION_KEY`, `PYTHON_SERVICE_TOKEN`, `POSTGRES_PASSWORD`, and `RESEND_API_KEY`.)
- [ ] Confirm `ORIGINZERO_REQUIRE_SESSION_SECRET=true` and `ORIGINZERO_REQUIRE_POSTGRES_IN_PROD=true` (matching fail-closed startup guards in `server/config/productionGuard.ts`).
- [ ] Confirm optional features remain off unless explicitly needed (`ORIGINZERO_BROWSER_ACTIONS_ENABLED=false`, `ORIGINZERO_OPS_DIGEST_ENABLED=false`, `ORIGINZERO_RESEARCH_ENABLED=false`).
- [ ] Cross-check secret, email, backup, and shutdown items in [`DEPLOY_CHECKLIST.md`](./DEPLOY_CHECKLIST.md).

## 2. Launch Multi-Node Production Stack
- [ ] Review topology and state-locality inventory in [`docs/PRODUCTION_DEPLOY.md`](./docs/PRODUCTION_DEPLOY.md) (Caddy LB + 2 app replicas + PostgreSQL `pgvector` + Valkey + network-isolated `python-engine`).
- [ ] Validate compose syntax on your Docker host:
  ```bash
  docker compose -f docker-compose.prod.yml config
  ```
- [ ] Start the production topology:
  ```bash
  docker compose -f docker-compose.prod.yml up -d --build
  ```
- [ ] Verify replicas and shared services are healthy via Caddy `/api/health`:
  - `databaseDriver` reports `"postgres"`
  - `lanes` reports `{ interactive, agent, background }` counts
  - `ORIGINZERO_VALKEY_RATE_LIMIT=true` and `VALKEY_URL` point to the shared Valkey service so rate limits and `oz:watch:leader` watch scheduling coordinate across both replicas.

## 3. Run Post-Deploy Smoke Verification
- [ ] Run the live production smoke script against your deployed HTTPS endpoint:
  ```bash
  BASE_URL=https://api.your-domain.example OZ_API_KEY=<smoke-key> bash scripts/smoke-production.sh
  ```
- [ ] Verify `GET /api/console/funnel`, `GET /api/studio/funnel`, and `GET /api/admin/error-budget` return `403` without an admin key/session and `200` with `X-Admin-Key`.
- [ ] Verify `/trust`, `/llms.txt`, `/.well-known/agents.json`, `/openapi.json`, and `/.well-known/mcp.json` return HTTP `200`.

## 4. Run Live Benchmark Baseline
- [ ] Execute the benchmark procedure documented in [`docs/BENCHMARKS.md`](./docs/BENCHMARKS.md) against your production environment (or staging clone) and compare against local-fixture baselines in [`BENCHMARK_RESULTS.md`](./BENCHMARK_RESULTS.md).
- [ ] Check p50/p95 latency, cache/304 hit rate, and `lanes` saturation headroom under expected launch concurrency.

## 5. Submit Public Discovery & Registry Listings
- [ ] Complete the pre-submission checklist in [`docs/MCP_REGISTRY_SUBMISSION.md`](./docs/MCP_REGISTRY_SUBMISSION.md) for the Anthropic MCP Registry and Smithery.
- [ ] Confirm production URLs are live in `/llms.txt`, `/.well-known/agents.json`, `/.well-known/mcp.json`, and `/openapi.json`.

## 6. Review Trust Center & Compliance Documentation
- [ ] Review published enterprise documentation:
  - [`docs/SECURITY.md`](./docs/SECURITY.md)
  - [`docs/DATA_HANDLING.md`](./docs/DATA_HANDLING.md)
  - [`docs/COMPLIANCE_ROADMAP.md`](./docs/COMPLIANCE_ROADMAP.md)
- [ ] Verify `/trust` renders accurately and links correctly from the footer and Security page without claiming unheld certifications.

## 7. Onboard First Design Partner
- [ ] Provision the design partner's workspace (or guide signup via `/register`).
- [ ] Walk through API key generation, first `POST /api/retrieve` call (or MCP `retrieve_url`), optional Watch Stream setup, and (for Model Studio) first dataset creation.
- [ ] Confirm activation milestones appear in **Plan Admin → Activation & Error Budget** (`signup` → `first_api_key` → `first_retrieval` → `first_watch` / `first_dataset` → `first_finetune`) with zero PII stored.
- [ ] Confirm 1h/24h HTTP 5xx error budget and guard triggers look clean after first live traffic.
- [ ] Optionally enable `ORIGINZERO_OPS_DIGEST_ENABLED=true` (and `ORIGINZERO_OPS_DIGEST_EMAIL`) for weekly plain-text operations digests.

## 8. Ongoing Recovery & Rollback Readiness
- [ ] Configure automated PostgreSQL backups / PITR and review [`docs/DISASTER_RECOVERY.md`](./docs/DISASTER_RECOVERY.md).
- [ ] Keep previous container image tags pinned for immediate rollback (`docker compose -f docker-compose.prod.yml up -d`).
