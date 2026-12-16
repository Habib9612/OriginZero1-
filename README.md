# OriginZero

**Intelligent web retrieval infrastructure for AI agents.**

One API that automatically selects the most efficient and reliable retrieval path:

| Layer | When used | Cost profile |
|-------|-----------|--------------|
| **GHOST** | Fresh or revalidated cache hit | Minimal |
| **LITE** | Direct HTTP + Readability / feed parsing | Low |
| **EDGE** | Quality evaluation & decision | — |
| **LIVE** | Headless browser fallback | High |

Python extractors (Trafilatura, Crawl4AI, Scrapling) act as a high-quality rescue path.

## Quick Start

### Local development

```bash
# 1. Clone & install
git clone https://github.com/Habib9612/OriginZero1-.git
cd OriginZero1-
npm install

# 2. Configure
cp .env.example .env
# Edit .env — at minimum set ORIGINZERO_SESSION_SECRET and ORIGINZERO_API_SECRET

# 3. Run
npm run dev
# → http://localhost:3000
```

### Docker Compose (recommended for full stack)

```bash
export PYTHON_SERVICE_TOKEN=$(openssl rand -hex 32)
export ORIGINZERO_SESSION_SECRET=$(openssl rand -hex 32)
export ORIGINZERO_API_SECRET=$(openssl rand -hex 32)
docker compose up --build
```

This starts:
- `app` (Node.js + Vite) on `localhost:3000`
- `python-engine` (FastAPI extractors) — internal only
- `valkey` (cache) — internal only

## Core API

```bash
# Health
curl http://localhost:3000/api/health

# Retrieve (preview mode or with API key)
curl -X POST http://localhost:3000/api/retrieve \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <your-api-key>" \
  -d '{"url": "https://example.com", "policy": "balanced"}'

# Research (only when ORIGINZERO_RESEARCH_ENABLED=true; otherwise 404 RESEARCH_DISABLED)
curl -X POST http://localhost:3000/api/research \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <your-api-key>" \
  -d '{"question": "What is this page about?", "urls": ["https://example.com"]}'
```

`/api/research` is a thin answer layer: every source is fetched through the normal retrieval engine (same SSRF rules, quota, and usage accounting), page text is passed to Gemini as fenced untrusted data, and the response returns `answer`, `citations` (`[n]` → URL + retrieval `requestId`), and per-source status. Limits: `ORIGINZERO_RESEARCH_MAX_SOURCES`, `_MAX_SOURCE_CHARS`, `_TIMEOUT_MS`, `_MAX_OUTPUT_TOKENS`. There is no web search; callers supply URLs.

### Response highlights

- `selectedLayer` / `tierCode` — which path was chosen
- `qualityScore` — 0–100 extraction quality estimate
- `markdown` + `structuredJson` — clean content for agents
- `steps` + `decision` — full decision trace (useful for debugging)
- Cost / savings estimates relative to pure browser rendering

## Architecture notes

- **SSRF hardened**: DNS pinning + private IP blocking + redirect hop validation
- **Tenant isolation**: API keys are HMAC-hashed; cache keys are scoped by tenant
- **Graceful degradation**: If the Python sidecar is down, native LITE/LIVE layers continue
- **Observability**: Request IDs, trace IDs, structured logs, metrics endpoint

## Security

See `security_spec.md` and `walkthrough.md` for the threat model, fixed issues, and Firestore rules design.

In production (`NODE_ENV=production`):
- Startup fails without `ORIGINZERO_SESSION_SECRET` (no ephemeral secrets)
- API key authentication is forced on
- Admin key length is enforced
- Anonymous preview sessions are disabled
- Email verification is required before minting API keys or retrieving

SQLite + in-memory cache is single-instance only; use PostgreSQL + Valkey for multiple instances.
When LIVE is unavailable, `/api/health` reports `liveDisabledReason`. See `DEPLOY_CHECKLIST.md` and run `scripts/smoke-production.sh` after each deploy.

## License

Private / All rights reserved (for now).
