# OriginZero Integration Inventory

This document represents the definitive inventory of all external systems, databases, caching layers, AI APIs, email providers, browser automation drivers, payment infrastructure, and client protocols in **OriginZero**.

---

## 1. Relational Database Persistence (PostgreSQL & SQLite)

* **Provider**: PostgreSQL (Production) / SQLite (Zero-Config Development & CI).
* **Purpose**: Primary system of record for customer accounts, organizations, API key metadata & HMAC hashes, billing transactions, retrieval traces, domain intelligence profiles (SIR), and system audit logs.
* **Relevant Source Files**:
  * `server/db/index.ts`
  * `server/db/persistentDb.ts`
  * `server/db/postgresAdapter.ts`
  * `server/db/postgresMigrations.ts`
  * `server/db/maintenance.ts`
* **Required Environment Variables**:
  * `ORIGINZERO_DATABASE_DRIVER` (`sqlite` | `postgres`).
  * `DATABASE_URL` or `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` (when driver is `postgres`).
  * `ORIGINZERO_SQLITE_PATH` (defaults to `./originzero.db`).
* **Credentials Required**: Yes for PostgreSQL; No for local SQLite.
* **Credentials Configured**: SQLite configured by default; PostgreSQL active if `DATABASE_URL` is set.
* **Credentials Validated**: Validated at boot via `initializeDatabase()` connection probe (`SELECT 1`).
* **Pricing & Billing**: PostgreSQL is pay-per-instance / managed database (e.g., Google Cloud SQL, Supabase, Neon); SQLite is free/embedded.
* **Setup Instructions**:
  * For local dev: default zero-config SQLite requires no setup.
  * For production: set `ORIGINZERO_DATABASE_DRIVER=postgres` and `DATABASE_URL=postgres://user:pass@host:5432/originzero`.
* **Test Method**:
  * `node --test tests/database_migration_audit.test.ts tests/postgres_adapter.test.ts`

---

## 2. Distributed Caching & In-Memory Tier (Valkey / Redis / Memory LRU)

* **Provider**: Valkey / Redis / In-memory LRU fallback.
* **Purpose**: Sub-millisecond GHOST layer response cache, rate-limiting counters, and session token store.
* **Relevant Source Files**:
  * `server/memory/`
  * `server/layers/ghost.ts`
  * `server/config/env.ts`
* **Required Environment Variables**:
  * `ORIGINZERO_CACHE_BACKEND` or `CACHE_BACKEND` (`memory` | `valkey` | `redis`).
  * `VALKEY_URL` or `REDIS_URL`.
* **Credentials Required**: Optional (required if external managed cluster has auth).
* **Credentials Configured**: Falls back to resilient in-memory LRU when URL is omitted.
* **Credentials Validated**: Checked on initial connection attempt; fails gracefully to memory LRU.
* **Pricing & Billing**: Free self-hosted or managed service (Upstash, AWS ElastiCache, Google Cloud Memorystore).
* **Setup Instructions**: Provision a Redis/Valkey cluster and set `VALKEY_URL=redis://default:token@host:6379`.
* **Test Method**:
  * `node --test tests/ghost_field_memory.test.ts`

---

## 3. Transactional Email Delivery (Resend API)

* **Provider**: Resend.
* **Purpose**: Critical user verification codes, password reset magic links, and security alert dispatches.
* **Relevant Source Files**:
  * `server/email/resendService.ts`
  * `server/routes/auth.ts`
  * `server/routes/saasRoutes.ts`
* **Required Environment Variables**:
  * `RESEND_API_KEY` (format: `re_...`).
  * `RESEND_FROM_EMAIL` (verified sender address, e.g. `notifications@originzero.ai`).
  * `RESEND_REPLY_TO` (optional support email address).
* **Credentials Required**: Yes (for production transactional email delivery; fails closed safely when unconfigured).
* **Credentials Configured**: Evaluated at runtime from environment or secret manager.
* **Credentials Validated**: Verified by `ResendEmailService.isConfigured()` check and test send probes.
* **Pricing & Billing**: Resend free tier includes 3,000 emails/month; Pro plans from $20/month.
* **Setup Instructions**: Sign up on https://resend.com, verify domain DNS, generate API key, and set `RESEND_API_KEY` and `RESEND_FROM_EMAIL`.
* **Test Method**:
  * `node --test tests/resend_email.test.ts`

---

## 4. AI Research & Answer Synthesis (Google Gemini API)

* **Provider**: Google AI Studio / Gemini API (`@google/genai`).
* **Purpose**: ResearchEngine query planning, multi-source retrieval reasoning, and answer generation.
* **Relevant Source Files**:
  * `server/research/geminiAnswerModel.ts`
  * `server/research/researchService.ts`
  * `server/intelligence/routerEngine.ts`
* **Required Environment Variables**:
  * `ORIGINZERO_RESEARCH_ENABLED` (`true` | `false`).
  * `GEMINI_API_KEY` (Google Gemini API key).
  * `ORIGINZERO_RESEARCH_MODEL` (default: `gemini-2.5-flash`).
* **Credentials Required**: Yes if `ORIGINZERO_RESEARCH_ENABLED=true`.
* **Credentials Configured**: Checked dynamically.
* **Credentials Validated**: Tested via model prompt ping.
* **Pricing & Billing**: Generous free tier via Google AI Studio; pay-per-token for high-volume production.
* **Setup Instructions**: Get API key from https://aistudio.google.com and set `GEMINI_API_KEY`.
* **Test Method**:
  * `node --test tests/phase5_research.test.ts`

---

## 5. Live Headless Browser Rendering (Playwright / Chromium)

* **Provider**: Local Chromium via Playwright / External Browserless API.
* **Purpose**: Rendering Single Page Applications, JavaScript-heavy SPAs, and dynamic DOM content in the LIVE retrieval layer.
* **Relevant Source Files**:
  * `server/layers/live.ts`
  * `server/layers/liveBrowser.ts`
* **Required Environment Variables**:
  * `ORIGINZERO_ENABLE_LIVE_BROWSER` or `ENABLE_LIVE_BROWSER` (`true` | `false`).
  * `PUPPETEER_EXECUTABLE_PATH` or `CHROMIUM_PATH` (custom browser path).
  * `BROWSER_SERVICE_URL` & `BROWSER_SERVICE_TOKEN` (optional remote browserless cluster).
* **Credentials Required**: No for local Chromium; Yes if using remote browserless service.
* **Credentials Configured**: Enabled conditionally based on container memory allocation (min 512MB).
* **Credentials Validated**: Health endpoint reports `liveDisabledReason` if memory is insufficient.
* **Pricing & Billing**: Compute-bound CPU/RAM costs for local instances; Browserless.io plans if offloaded.
* **Setup Instructions**: In Docker/Cloud Run, ensure Chromium packages are installed and assign >= 1GB RAM.
* **Test Method**:
  * `node --test tests/production_security.test.ts` (subtest: `LIVE disabled renderers expose a machine-readable reason code`)

---

## 6. Payment Processing & Subscription Billing (Stripe)

* **Provider**: Stripe.
* **Purpose**: Developer self-service subscription plans, metered API usage billing, checkout sessions, and webhook credit balance updates.
* **Relevant Source Files**:
  * `server/billing/billingService.ts`
  * `server/billing/creditLedger.ts`
  * `server/routes/saasRoutes.ts`
* **Required Environment Variables**:
  * `STRIPE_SECRET_KEY` (format: `sk_test_...` or `sk_live_...`).
  * `STRIPE_WEBHOOK_SECRET` (format: `whsec_...`).
  * `ORIGINZERO_APP_PUBLIC_URL` (public origin for return URLs).
* **Credentials Required**: Yes for live card charges; runs in local ledger sandbox mode when unset.
* **Credentials Configured**: Evaluated on boot.
* **Credentials Validated**: Signature verification enforced on `/api/billing/webhook`.
* **Pricing & Billing**: Stripe charges standard 2.9% + 30¢ per successful transaction.
* **Setup Instructions**: Create account at https://stripe.com, set webhook endpoint to `https://<domain>/api/billing/webhook`, and configure API secrets.
* **Test Method**:
  * `node --test tests/usage_ledger.test.ts tests/saas_platform.test.ts`

---

## 7. Model Context Protocol (MCP Server Transport)

* **Provider**: Model Context Protocol (`@modelcontextprotocol/sdk`).
* **Purpose**: Exposes OriginZero's multi-tier intelligence tools to external AI agents (Claude Desktop, Cursor, Goose, LangChain, etc.).
* **Relevant Source Files**:
  * `server/mcp/mcpServer.ts`
  * `server/mcp/tools.ts`
  * `src/components/dashboard/sections/McpSection.tsx`
* **Required Environment Variables**: None (runs natively as an HTTP/SSE service).
* **Credentials Required**: Authenticated using standard OriginZero tenant API keys (`oz_live_...` or `oz_test_...`).
* **Credentials Configured**: Native tenant key validation.
* **Credentials Validated**: Validated through `TenantRateLimiter` and `AuthRegistry`.
* **Pricing & Billing**: Standard retrieval request token costs debit from tenant balance.
* **Setup Instructions**: Add `https://<domain>/mcp` to your MCP client configuration with header `X-API-Key: <your_api_key>`.
* **Test Method**:
  * `node --test tests/mcp_server.test.ts`

---

## 8. Enterprise Secrets Management (Infisical SDK)

* **Provider**: Infisical.
* **Purpose**: Automated zero-touch secret injection for cloud deployments without storing `.env` files on disk.
* **Relevant Source Files**:
  * `server/config/secretsManager.ts`
* **Required Environment Variables**:
  * `INFISICAL_CLIENT_ID`
  * `INFISICAL_CLIENT_SECRET`
  * `INFISICAL_PROJECT_ID`
  * `INFISICAL_ENV` (`dev` | `prod` | `staging`)
  * `INFISICAL_SITE_URL` (defaults to `https://app.infisical.com`)
* **Credentials Required**: Optional (falls back to process environment variables seamlessly).
* **Credentials Configured**: Dynamically imported if configured.
* **Credentials Validated**: UniversalAuth login test on boot.
* **Pricing & Billing**: Free tier available on Infisical Cloud or self-hosted.
* **Setup Instructions**: Create project in Infisical, create Machine Identity, and supply Universal Auth credentials.
* **Test Method**:
  * `node --test tests/production_security.test.ts`
