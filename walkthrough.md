# Security Summary

**Reviewed Files**: 11
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Redirect & DNS Rebinding SSRF | `server.ts` | 232 | Outbound `fetch(..., { redirect: 'follow' })` resolved DNS independently of validation and followed HTTP redirects automatically without re-checking destination IPs. | High | Fixed | Switched to `undici` with per-request DNS pinning (`resolveAndPinPublicUrl` + `createPinnedDispatcher`) and manual redirect hop validation (`maxRedirections: 0`). |
| Missing IPv4/IPv6 CIDR Coverage | `server.ts` | 29 | Previous IP check missed numeric/hex IPv4-mapped IPv6 (`::ffff:7f00:1`), 6to4 (`2002::/16`), NAT64, Teredo, and reserved `192.0.2.0/24` ranges. | High | Fixed | Implemented bit-accurate IPv4 `uint32` and IPv6 `bigint` CIDR validation in `server/security/ssrf.ts`. |
| Unauthenticated API & Shared Cache | `server.ts` | 198 | `/api/retrieve` had no authentication, tenant isolation, or cache isolation boundary. | Medium | Fixed | Added HMAC-hashed API keys, signed in-memory preview session tokens, and per-tenant cache keys + concurrency quotas in `server/security/auth.ts`. |
| XML External Entity (XXE) Risk | `server/layers/lite.ts` | 180 | Feed parsing needed strict entity disabling and DOCTYPE stripping so untrusted XML cannot expand entities or leak local paths. | Medium | Fixed | Disabled `processEntities` in `fast-xml-parser` and stripped `<!DOCTYPE ...>` blocks prior to parsing. |
| Browser Sub-Resource SSRF | `server/layers/live.ts` | 90 | Headless Chromium navigations could initiate internal sub-requests (`fetch`, `<img>`, scripts) inside the container network. | High | Fixed | Enforced isolated `BrowserContext` per request plus `context.route('**/*', ...)` validating every request URL against SSRF rules before continuation. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Session Secrets | `server/security/auth.ts`, `.env.example` | Secrets load from server `process.env` (with ephemeral `crypto.randomBytes(32)` fallback for preview sessions), keys are stored only as HMAC-SHA256 digests, and comparisons use `crypto.timingSafeEqual`. |
| URL & Redirect SSRF | `server/security/ssrf.ts`, `server/layers/lite.ts` | Only `http:`/`https:` without embedded credentials are accepted; DNS records are pinned onto the socket dispatcher and every redirect hop is re-validated. |
| Telemetry & Log Redaction | `server/observability/telemetry.ts` | Sensitive query parameters (`token`, `key`, `secret`, `password`) and headers (`authorization`, `cookie`, `x-api-key`) are redacted before logging or recording OpenTelemetry spans. |
| Resource Exhaustion Limits | `server/reliability/resilience.ts`, `server/layers/lite.ts`, `server/layers/live.ts` | Payload reads enforce a 512 KB cap in LITE, 1 MB in LIVE, 6.5 s / 8 s timeouts, bounded LRU sizing (64 MB / 1000 entries), global + per-tenant concurrency semaphores, and client disconnect cancellation. |

---

## Python Retrieval Microservice & Open-Source Integration

### 1. Integrated Python Open-Source Projects (`python-engine/`)
| Project | Purpose in OriginZero | License | Integration Status |
|---|---|---|---|
| **Trafilatura** | High-precision article, text, and metadata extraction | BSD-3-Clause | Integrated as primary Python extraction provider (`/v1/extract`) |
| **Crawl4AI** | Advanced structural web retrieval and markdown conversion | Apache 2.0 | Integrated as secondary/auto-escalation extraction provider |
| **Scrapling** | Adaptive extraction for changing website structures | MIT | Integrated as adaptive selector extraction provider |
| **Crawlee Python** | Future batch crawling & queued jobs | Apache 2.0 | Prepared as optional module (not loaded by default) |

### 2. Architecture & Communication
- **Microservice Boundary**: `python-engine/` runs FastAPI + Uvicorn on Python 3.11 with pinned dependencies (`requirements.txt`) and a secure `Dockerfile`.
- **Internal Authentication**: Node.js backend communicates with the Python engine over internal HTTP using `X-OriginZero-Python-Token`.
- **Graceful Fallback**: If the Python service is offline, disabled (`PYTHON_SERVICE_ENABLED=false`), or unreachable, the Node.js backend (`server/python/pythonClient.ts`) fails safe and seamlessly continues operation using native LITE, EDGE, GHOST, and Playwright layers.
- **Docker Compose**: Orchestrates `app` (Node.js + Vite), `python-engine` (FastAPI + open-source extractors), and `valkey` (Valkey 7.2 distributed cache).

