# OriginZero — Production Readiness Plan

Current status: **Ready for controlled private beta / pilot**, **not yet cleared for public paid multi-tenant production at scale**.

This plan separates what is being fixed directly in code right now (**Phase A**), what requires external cloud accounts or credentials from the founder (**Phase B**), and what belongs in the v1.0 scale roadmap (**Phase C**).

---

## Phase A — Code-Side Fixes (Implementing Now)

1. **Legal & Compliance Pages (`/privacy`, `/terms`, `/acceptable-use`)**
   - Add calm, factual public pages matching OriginZero’s marketing layout.
   - Link them from the site footer and register them in `PUBLIC_PAGES` so `/sitemap.xml` and AI discovery checks include them.
   - Required before public signups, enterprise procurement, and Stripe onboarding.

2. **Observability: Readiness Probe (`/api/ready`) & Prometheus Metrics (`/metrics`)**
   - Add `GET /api/ready` for load balancers and Cloud Run health probes: checks database connectivity (`503` on failure) and reports non-secret production-posture `warnings[]` (SQLite in prod, memory cache in prod, ephemeral session secret, consumer email sender, unconfigured Stripe, unset admin key).
   - Add `GET /metrics` (alias `/api/metrics/prometheus`) emitting Prometheus text exposition format (`originzero_requests_total`, cache hits, 304 revalidations, failures, browser executions, retries, p50/p95 latency, per-layer counts, memory RSS, uptime), leaving `GET /api/metrics` intact for authenticated tenant JSON telemetry. Strictly auth-gated via `ORIGINZERO_ADMIN_KEY` (fail-closed `403` when unset in production; `401` on invalid token).
   - Add an optional non-blocking `reportServerError()` hook (`ERROR_REPORTING_WEBHOOK_URL`) in `server/observability/telemetry.ts` with secret redaction so ops alerts can plug straight into Slack/PagerDuty/Sentry-relay without adding heavy runtime SDK bloat.

3. **Transactional Email Sender Guardrails**
   - Add `isConsumerEmailDomain()` detection in `server/email/resendService.ts` (flags `@gmail.com`, `@yahoo.com`, `@outlook.com`, `@hotmail.com`, `@icloud.com`, etc.).
   - Surface clear warnings in `providerAdapters.ts`, `integrationDoctor.ts`, and `/api/ready` when a free personal mailbox is configured instead of a verified custom sending domain.

4. **Docker Compose & Documentation Cleanup**
   - Remove the stale line 1 comment in `docker-compose.yml` claiming the root `Dockerfile` is unbundled.
   - Add clear production flags (`ORIGINZERO_REQUIRE_SESSION_SECRET=true`, `ORIGINZERO_DATABASE_DRIVER=postgres`, `DATABASE_URL` placeholder) to `docker-compose.yml`.

5. **Automated Verification**
   - Add `tests/production_readiness.test.ts` verifying `/api/ready`, `/metrics` auth-gating & Prometheus format, `/api/metrics` tenant JSON telemetry, consumer-domain sender detection, and legal routes in `PUBLIC_PAGES` / `/sitemap.xml`.
   - Confirm clean build (`compile_applet`), clean TypeScript check (`lint_applet`), and live HTTP checks on port 3000.

---

## Phase B — Founder / External Environment Actions (Required Before Public Launch)

Do not paste secrets into chat — configure them directly in your hosting secret manager (Cloud Run, Fly, Railway, or Infisical).

1. **Provision PostgreSQL + Valkey/Redis**
   - Set `ORIGINZERO_DATABASE_DRIVER=postgres`, `DATABASE_URL=...`, and `VALKEY_URL=...` (do not run multiple instances on SQLite + memory LRU).
   - Enable automated backups / point-in-time recovery (PITR).

2. **Lock Down Production Runtime Secrets**
   - `NODE_ENV=production`
   - `ORIGINZERO_REQUIRE_SESSION_SECRET=true` (forces fail-closed boot if secret is missing)
   - `ORIGINZERO_SESSION_SECRET` (32+ random bytes)
   - `ORIGINZERO_API_SECRET` (32+ random bytes)
   - `ORIGINZERO_ADMIN_KEY` (16+ random chars — unlocks `/metrics` and `/api/db/backup`)
   - `ORIGINZERO_APP_PUBLIC_URL` (your real HTTPS domain)

3. **Verify a Custom Sending Domain in Resend**
   - Add SPF/DKIM/DMARC records in DNS.
   - Update `RESEND_FROM_EMAIL` from personal Gmail to `OriginZero <noreply@yourdomain.com>`.

4. **Connect Live Billing (Stripe)**
   - Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` for real subscriptions and usage billing.
   - Register your live webhook endpoint (`/api/billing/webhook`).

5. **Wire External Error Tracking & Uptime Monitoring**
   - Set `ERROR_REPORTING_WEBHOOK_URL` (or attach a Sentry/OTLP collector) and configure an external uptime check against `GET /api/ready`.
   - Configure Prometheus/Grafana scraping against `GET /metrics` using `ORIGINZERO_ADMIN_KEY`.

6. **Run Real Production Smoke & Benchmark Checks**
   - Execute `BASE_URL=https://yourdomain.com scripts/smoke-production.sh`.
   - Execute `POST /api/benchmarks/run` against real staging/production infrastructure to publish verified latency and layer-distribution numbers.

---

## Phase C — v1.0 Scale & Product Roadmap

1. **Remote Browser Worker Fleet**: Move Playwright/Chromium out of the API container behind `BROWSER_SERVICE_URL` so browser memory spikes cannot starve HTTP traffic.
2. **Promote SIR from Shadow → Active Routing**: Enable canary rollout with confidence thresholds and automatic fallback when observations prove lower cost and equal/higher quality.
3. **Meter `/api/research` LLM Token Costs**: Bill Gemini input/output tokens (already returned by `GeminiAnswerModel`) into the tenant usage ledger.
4. **Publish Official SDK Packages**: Release minimal `@originzero/sdk` (npm) and `originzero` (PyPI) clients wrapping `POST /api/retrieve` and typed errors.
5. **Async Batch, Webhooks & Scheduled Retrieval**: Support high-volume batch queues and recurring freshness monitors for RAG and competitive intelligence teams.
