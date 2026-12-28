# OriginZero Integration Manifest

This document provides a complete inventory of all external services, databases, caches, email providers, AI intelligence engines, browser automation workers, and payment gateways integrated into **OriginZero**.

---

## 1. Database Persistence (SQLite & PostgreSQL)

* **Purpose**: Persistent storage for tenants, API keys, users, billing ledgers, retrieval history, audit logs, and SIR domains.
* **Required Environment Variables**:
  * `DATABASE_URL` (Optional in development / defaults to local SQLite file `./originzero.db`; required for multi-node production PostgreSQL).
  * `POSTGRES_SSL` (Optional, defaults to `false` or `require` depending on provider).
* **Files Using Integration**:
  * `server/db/persistentDb.ts`
  * `server/db/postgresAdapter.ts`
  * `server/db/maintenance.ts`
* **Credentials Required**: Yes (for PostgreSQL production deployment).
* **Credentials Present**: Runtime configurable.
* **Credentials Valid**: Verified via startup connection probe (`SELECT 1`).
* **How to Obtain Missing Credentials**: Provision a PostgreSQL instance via Supabase, Neon, AWS RDS, Google Cloud SQL, or Render.
* **How to Test**: `npm test` (runs database unit and integration suites).

---

## 2. Cache Backend (Memory / Valkey / Redis)

* **Purpose**: High-throughput distributed caching for GHOST intelligent retrieval layers, rate limiting, and session stores.
* **Required Environment Variables**:
  * `CACHE_BACKEND` (`memory`, `valkey`, or `redis`).
  * `VALKEY_URL` or `REDIS_URL` (Required if cache backend is valkey/redis).
* **Files Using Integration**:
  * `server/memory/`
  * `server/layers/`
* **Credentials Required**: Optional (required if connecting to secured remote Redis/Valkey).
* **Credentials Present**: Fallback to in-memory cache if unconfigured.
* **Credentials Valid**: Verified on startup health probe.
* **How to Obtain Missing Credentials**: Provision an Upstash Redis or AWS ElastiCache instance.
* **How to Test**: `npm test` with `CACHE_BACKEND=memory` or `REDIS_URL`.

---

## 3. Email Delivery (Resend API)

* **Purpose**: Sending transactional emails for user email verification, password reset tokens, security alerts, and billing notifications.
* **Required Environment Variables**:
  * `RESEND_API_KEY` (API key from Resend dashboard).
  * `RESEND_FROM_EMAIL` (Verified sender email address, e.g., `noreply@originzero.ai`).
* **Files Using Integration**:
  * `server/email/resendService.ts`
  * `server/routes/auth.ts`
* **Credentials Required**: Yes (for production email dispatch; fail-closed when unconfigured).
* **Credentials Present**: Configurable via environment.
* **Credentials Valid**: Verified on startup and test dispatch.
* **How to Obtain Missing Credentials**: Sign up at [Resend](https://resend.com) and generate an API key.
* **How to Test**: Run email integration test suite in `tests/`.

---

## 4. AI Intelligence & LLMs (Gemini API & Custom Providers)

* **Purpose**: Powering ResearchEngine, answer synthesis, summarization, and source verification.
* **Required Environment Variables**:
  * `GEMINI_API_KEY` (Google Gemini API key).
* **Files Using Integration**:
  * `server/research/`
  * `server/intelligence/`
* **Credentials Required**: Recommended for AI features.
* **Credentials Present**: Optional / Graceful fallback when absent.
* **Credentials Valid**: Verified via test API call.
* **How to Obtain Missing Credentials**: Obtain a key from Google AI Studio.
* **How to Test**: `npm test` covering research and retrieval layers.

---

## 5. Live Browser Rendering (Puppeteer / Chromium)

* **Purpose**: JavaScript-heavy website scraping and DOM rendering in the LIVE layer.
* **Required Environment Variables**:
  * `PUPPETEER_EXECUTABLE_PATH` (Optional custom path to Chromium).
  * `ENABLE_LIVE_BROWSER` (`true` or `false`).
* **Files Using Integration**:
  * `server/layers/live.ts`
* **Credentials Required**: No (relies on local Chromium runtime).
* **Credentials Present**: Handled gracefully (reports `liveDisabledReason` if Chromium/memory is unavailable).
* **Credentials Valid**: N/A.
* **How to Test**: Health check `/api/health` and live layer tests.

---

## 6. Payment Processing (Stripe Integration)

* **Purpose**: Customer subscription billing, usage-based billing, and checkout intent handling.
* **Required Environment Variables**:
  * `STRIPE_SECRET_KEY`
  * `STRIPE_WEBHOOK_SECRET`
* **Files Using Integration**:
  * `server/billing/`
* **Credentials Required**: Yes (for billing flows).
* **Credentials Present**: Configurable.
* **Credentials Valid**: Verified via Stripe API ping.
* **How to Obtain Missing Credentials**: Create a Stripe account and obtain API keys from the Stripe Dashboard.
* **How to Test**: Billing unit tests in test suite.

---

## 7. Model Context Protocol (MCP Server & SSE/Streamable HTTP)

* **Purpose**: Exposing OriginZero intelligence tools (`retrieve_url`, `extract_content`, `extract_structured_data`, `check_freshness`, `inspect_source`, `get_retrieval_trace`) to AI agents (Claude Desktop, Cursor, MCP clients).
* **Required Environment Variables**: None (runs natively inside Express server).
* **Files Using Integration**:
  * `server/mcp/`
* **Credentials Required**: API Key / Bearer Token authentication.
* **Credentials Present**: Uses OriginZero tenant API keys.
* **Credentials Valid**: Verified via MCP protocol tests.
* **How to Test**: MCP test suites and SSE/Streamable HTTP endpoint checks.
