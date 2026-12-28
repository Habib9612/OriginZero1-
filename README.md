# OriginZero

**Intelligent web retrieval infrastructure for AI agents.**

OriginZero routes every retrieval request through the cheapest, fastest, and most reliable path—escalating from conditional edge cache (`GHOST`) and direct HTTP/feed parsing (`LITE`) to semantic quality inspection (`EDGE`), optional isolated Python rescue extractors, and ephemeral headless browser rendering (`LIVE`) only when required.

---

## Table of Contents

- [Architecture & Retrieval Pipeline](#architecture--retrieval-pipeline)
- [Core Capabilities](#core-capabilities)
- [Quick Start](#quick-start)
  - [Local Development](#local-development)
  - [Docker Compose (Full Stack)](#docker-compose-full-stack)
- [API Reference](#api-reference)
  - [Retrieve Content (`POST /api/retrieve`)](#retrieve-content-post-apiretrieve)
  - [Platform Endpoints](#platform-endpoints)
- [Model Context Protocol (MCP)](#model-context-protocol-mcp)
- [Configuration & Database Drivers](#configuration--database-drivers)
- [Scripts, Testing & CI](#scripts-testing--ci)
- [Repository Structure](#repository-structure)
- [Security & Related Docs](#security--related-docs)
- [License](#license)

---

## Architecture & Retrieval Pipeline

```text
Client / AI Agent (REST API or MCP /mcp)
   │
   ▼
Security & Tenant Boundary
   ├─ Bearer / X-API-Key / Session Auth + Organization & Project Scope
   ├─ SSRF Shield (DNS Pinning, Private/Loopback IP Block, Redirect Hop Validation)
   └─ Per-Tenant Rate Limiting & Plan Allowance Checks
   │
   ▼
Intelligence Routing Engine (+ Source Intelligence Registry)
   ├─ 1. GHOST  ──► Tenant-scoped cache hit & HTTP 304 ETag/Last-Modified revalidation
   ├─ 2. LITE   ──► Direct undici HTTP + RSS/Atom/Sitemap discovery + Readability/Turndown
   ├─ 3. EDGE   ──► 0–100 quality scoring, SPA/challenge detection, alternate feed upgrade
   │                └─ Optional internal Python sidecar rescue (Trafilatura, Crawl4AI, Scrapling)
   └─ 4. LIVE   ──► Ephemeral headless Chromium (Playwright) fallback when static HTML falls short
```

### Retrieval Layers & Policies

| Layer | `selectedLayer` Values | Description | Cost Profile |
|---|---|---|---|
| **GHOST** | `ghost_cache`, `ghost_revalidated` | Fresh tenant-scoped cache hit or HTTP `304` revalidation | Minimal |
| **LITE** | `lite_feed`, `lite_http` | Direct HTTP fetch, RSS/Atom/sitemap parsing, Readability + Markdown | Low |
| **EDGE** | `edge_feed_upgrade` | Quality evaluation, SPA/challenge detection, feed upgrade & optional Python rescue | Low–Medium |
| **LIVE** | `live_browser` | Ephemeral Chromium rendering fallback (local Playwright or remote worker) | High |

Supported `policy` modes on `POST /api/retrieve`:
- `balanced` *(default)* — balances latency, extraction quality, and cost savings
- `lowest_cost` — aggressively prefers cached, feed, and direct HTTP paths
- `lowest_latency` — prioritizes cached responses and fast HTTP retrieval
- `max_freshness` — bypasses stale cache tolerance in favor of fresh origin verification

---

## Core Capabilities

- **Adaptive Multi-Tier Routing (`IntelligenceEngine`)**: Automatically selects the lowest-cost layer that meets extraction quality thresholds and emits full decision telemetry (`steps`, `decision`, `qualityScore`, and cost savings vs. a pure browser baseline).
- **Model Context Protocol (`POST /mcp`)**: Built-in Streamable HTTP (`2024-11-05`) MCP server with 6 agent tools (`retrieve_url`, `extract_content`, `extract_structured_data`, `check_freshness`, `inspect_source`, `get_retrieval_trace`), MCP resources, and the `research_url` prompt. See [`MCP_GUIDE.md`](./MCP_GUIDE.md).
- **Source Intelligence Registry (`/api/registry/*`)**: Persists per-domain capability signals and historical reliability scores to guide routing decisions.
- **Multi-Tenant SaaS Platform & Developer Console**:
  - Frontend SPA (`React 19`, `Vite`, `Tailwind CSS v4`) with public docs (`/docs`), API playground (`/api`), MCP setup (`/mcp`), pricing (`/pricing`), customer auth (`/login`, `/register`), onboarding, and live console (`/console`).
  - Email verification, password reset flows, CSRF-protected browser sessions, organization RBAC, HMAC-SHA256 API keys with key rotation, usage/cost ledger, and Stripe-compatible billing webhooks.
- **Dual Database Support**: Zero-config embedded SQLite (`node:sqlite`, default) or production PostgreSQL / Cloud SQL (`pg`), with migration tracking, health checks, and SQLite-to-PostgreSQL data migration support.
- **Optional Python Rescue Sidecar (`./python-engine`)**: FastAPI extractor service (`Trafilatura`, `Crawl4AI`, `Scrapling`) running on an internal-only Docker network with zero outbound sockets.

---

## Quick Start

### Local Development

**Prerequisites**: Node.js `>= 22` (or Bun `>= 1.4` for package installation).

```bash
# 1. Clone the repository and install dependencies
git clone https://github.com/Habib9612/OriginZero1-.git
cd OriginZero1-
npm install

# 2. Configure environment variables
cp .env.example .env
# Optional: generate random local secrets into .env
npm run secrets:generate

# 3. Start the Express + Vite development server on port 3000
npm run dev
# -> http://localhost:3000
```

> **Note**: In `NODE_ENV=development`, interactive browser preview sessions require `ORIGINZERO_ALLOW_PREVIEW_AUTH=true` in `.env`, or authenticate using a registered user session / minted API key.

### Docker Compose (Full Stack)

Run the Node.js application alongside the isolated Python extraction sidecar and Valkey cache:

```bash
cp .env.example .env
export PYTHON_SERVICE_TOKEN=$(openssl rand -hex 32)
docker compose up --build
```

Services started by `docker-compose.yml`:
- `app` — Node.js + built Vite UI bound to `127.0.0.1:3000`
- `python-engine` — Internal FastAPI extraction sidecar (`originzero_internal` network only; no outbound internet access)
- `valkey` — Internal Valkey `7.2-alpine` shared cache and rate-limiter backend (`originzero_internal` network only)

---

## API Reference

### Health Check

```bash
curl -sS http://localhost:3000/api/health
```

### Retrieve Content (`POST /api/retrieve`)

Pass an API key via `Authorization: Bearer <key>` or `X-API-Key: <key>` (header-only; query-string keys are rejected):

```bash
curl -X POST http://localhost:3000/api/retrieve \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <your-api-key>" \
  -d '{
    "url": "https://example.com",
    "policy": "balanced",
    "bypassCache": false
  }'
```

**Request fields**:
- `url` *(required, string)* — target `http://` or `https://` URL
- `policy` *(optional)* — `balanced` | `lowest_cost` | `lowest_latency` | `max_freshness`
- `bypassCache` *(optional, boolean)* — skip cached `GHOST` entries
- `allowBrowser` *(optional, boolean)* — enable or restrict `LIVE` Chromium fallback
- `maxAgeSeconds` *(optional, integer `0..86400`)* — cache freshness tolerance
- `projectId` *(optional, string)* — scope retrieval telemetry to a project

**Response highlights**:
- `selectedLayer`, `selectedTier`, `tierCode` — chosen pipeline path
- `cacheStatus` — `HIT`, `REVALIDATED_304`, `MISS`, or `BYPASS`
- `qualityScore` — `0–100` extraction quality estimate
- `markdown` & `structuredJson` — clean agent-ready output + metadata
- `steps` & `decision` — full execution trace across every attempted tier
- `estimatedCostPer1k`, `browserBaselineCostPer1k`, `savingsPct` — cost telemetry

### Platform Endpoints

| Area | Endpoints |
|---|---|
| **Retrieval & Cache** | `POST /api/retrieve`, `GET /api/cache/stats`, `POST /api/cache/invalidate` |
| **MCP** | `POST /mcp`, `GET /mcp`, `DELETE /mcp`, `GET /api/mcp/status` |
| **Auth & Sessions** | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/verify-email`, `POST /api/auth/resend-verification`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/me`, `POST /api/auth/sessions/revoke-all`, `DELETE /api/auth/sessions/:sessionId`, `POST /api/auth/session` |
| **API Keys & Telemetry** | `GET /api/keys`, `POST /api/keys`, `POST /api/keys/revoke`, `GET /api/usage`, `GET /api/history`, `GET /api/metrics` |
| **Source Registry** | `GET /api/registry/domains`, `GET /api/registry/domain/:hostname`, `POST /api/registry/discover`, `POST /api/registry/recommend`, `GET /api/registry/shadow-metrics` |
| **Benchmarks** | `GET /api/benchmarks/dataset`, `POST /api/benchmarks/run`, `GET /api/benchmarks/history`, `GET /api/benchmarks/run/:runId`, `POST /api/benchmark` |
| **Operations & Billing** | `GET /api/health`, `GET /api/db/health`, `POST /api/db/backup`, `POST /api/webhooks/billing`, `POST /api/waitlist`, `GET /api/email/status`, `POST /api/email/test` |

---

## Model Context Protocol (MCP)

OriginZero exposes a stateful or single-shot Streamable HTTP MCP server at `POST /mcp` (`Mcp-Protocol-Version: 2024-11-05`).

Example `.cursor/mcp.json` or Claude Desktop config:

```json
{
  "mcpServers": {
    "originzero": {
      "url": "https://<your-originzero-host>/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_your_actual_api_key"
      }
    }
  }
}
```

Registered tools: `retrieve_url`, `extract_content`, `extract_structured_data`, `check_freshness`, `inspect_source`, and `get_retrieval_trace`. Full setup instructions, SDK examples, and session security notes live in [`MCP_GUIDE.md`](./MCP_GUIDE.md).

---

## Configuration & Database Drivers

All environment variables are documented in [`.env.example`](./.env.example). Key settings:

| Variable Group | Key Variables | Notes |
|---|---|---|
| **Core** | `NODE_ENV`, `PORT` | Defaults to `development` and port `3000` |
| **Database** | `ORIGINZERO_DATABASE_DRIVER` (`sqlite` \| `postgres`), `DATABASE_URL`, `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `PGSSLMODE` | SQLite by default; PostgreSQL fails closed in production if unreachable |
| **Security & Auth** | `ORIGINZERO_SESSION_SECRET`, `ORIGINZERO_API_SECRET`, `ORIGINZERO_ADMIN_KEY`, `ORIGINZERO_REQUIRE_API_KEY`, `ORIGINZERO_CORS_ORIGINS` | Secrets required in production; API keys hashed with HMAC-SHA256 |
| **Cache** | `VALKEY_URL` / `REDIS_URL`, `ORIGINZERO_CACHE_TTL_SECONDS` | Falls back cleanly to in-memory LRU when Valkey is unset |
| **Live Browser** | `ORIGINZERO_LIVE_ENABLED`, `MAX_LIVE_BROWSERS`, `BROWSER_SERVICE_URL`, `BROWSER_SERVICE_TOKEN`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | Uses Playwright Chromium or an authenticated remote worker |
| **Python Rescue** | `PYTHON_SERVICE_ENABLED`, `PYTHON_SERVICE_URL`, `PYTHON_SERVICE_TOKEN` | Token required when enabled; isolated inside `originzero_internal` |
| **Integrations** | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_PROJECT_ID` | Optional transactional email and hosted secret management |

---

## Scripts, Testing & CI

| Command | Purpose |
|---|---|
| `npm run dev` | Run Express backend + Vite frontend middleware on port `3000` |
| `npm run lint` | Run TypeScript typechecking (`tsc --noEmit`) |
| `npm run build` | Build production Vite client bundle (`dist/`) and bundled server (`dist-server/server.mjs`) |
| `npm start` | Start production server (`NODE_ENV=production node dist-server/server.mjs`) |
| `npm test` | Run the Node.js unit, security, MCP, billing, registry, and SQLite test suite |
| `npm run test:postgres` | Run live PostgreSQL integration tests (requires `ORIGINZERO_TEST_POSTGRES_URL`) |
| `npm run secrets:generate` | Generate random local secrets into `.env` (supports `--push-infisical`) |

GitHub Actions (`.github/workflows/ci.yml` and `.github/workflows/gitleaks.yml`) validates:
- Typecheck, production build, and SQLite test suite (`sqlite-verify`)
- Real PostgreSQL 16 integration tests and production startup smoke checks (`postgres-integration`)
- Fail-closed startup guards without secrets or database connectivity (`production-startup`)
- Secret scanning via Gitleaks (`.gitleaks.toml`)

---

## Repository Structure

```text
.
├── src/                  # React 19 + Tailwind CSS v4 web app, playground, docs, console
├── server/               # Intelligence engine, GHOST/LITE/LIVE layers, MCP, SIR, SaaS, security
│   ├── benchmark/        # Benchmark dataset and execution routes
│   ├── billing/          # Usage ledger, plan quotas, and webhook verification
│   ├── config/           # Environment loading, Infisical integration, secret provisioning
│   ├── db/               # SQLite & PostgreSQL adapters, migrations, backups
│   ├── email/            # Fail-closed Resend transactional email client
│   ├── intelligence/     # Multi-layer routing engine and quality scorer
│   ├── layers/           # LITE HTTP/feed parser and LIVE Playwright browser layer
│   ├── mcp/              # Streamable HTTP MCP server, tools, resources, prompts
│   ├── memory/           # GHOST cache store (LRU + Valkey) and 304 revalidation hook
│   ├── observability/    # Structured JSON logging, request/trace IDs, metrics
│   ├── python/           # Client bridge to internal Python rescue sidecar
│   ├── registry/         # Source Intelligence Registry (SIR) service & routes
│   └── security/         # SSRF shield, HMAC API key auth, sessions, CSRF, rate limiter
├── python-engine/        # FastAPI sidecar (Trafilatura, Crawl4AI, Scrapling) + tests
├── tests/                # Node test runner suites (security, SaaS, MCP, Postgres, regressions)
├── scripts/              # Validation and extractor benchmark scripts
├── server.ts             # Unified Express entry point (API, MCP, Vite dev / static prod SPA)
├── Dockerfile            # Production Node.js container definition
└── docker-compose.yml    # Full-stack compose setup (app + python-engine + valkey)
```

---

## Security & Related Docs

- **SSRF Protection**: Every outbound URL is checked against protocol allowlists (`http:` / `https:`), DNS-pinned IP validation, private/loopback CIDR blocks, and redirect hop re-validation.
- **Production Fail-Closed Guards**: Setting `NODE_ENV=production` enforces `ORIGINZERO_SESSION_SECRET`, mandatory API key authentication (`ORIGINZERO_REQUIRE_API_KEY=true`), minimum admin key length (`>= 16` chars), and disabled anonymous preview fallback.
- **Additional Documentation**:
  - [`MCP_GUIDE.md`](./MCP_GUIDE.md) — MCP transport, IDE/agent configs, tool schemas, and session security
  - [`DEPLOY_CHECKLIST.md`](./DEPLOY_CHECKLIST.md) — Production secrets, Infisical, Resend, and post-deploy verification
  - [`DESIGN.md`](./DESIGN.md) — Frontend visual identity, palette, typography, and component tokens
  - [`security_spec.md`](./security_spec.md) — Threat model and security controls
  - [`docs/README.md`](./docs/README.md) — Documentation index
  - [`docs/reports/walkthrough.md`](./docs/reports/walkthrough.md) — Architecture, security audit log, and operational walkthrough
  - [`SECURITY.md`](./SECURITY.md) — Security reporting and runtime controls
  - [`CONTRIBUTING.md`](./CONTRIBUTING.md) — Development, testing, and PR workflow

---

## License

MIT License — see [`LICENSE`](./LICENSE). (Default selected; confirm preferred license before public release.)
