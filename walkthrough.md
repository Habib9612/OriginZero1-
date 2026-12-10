# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 12

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Redirect & DNS Rebinding SSRF | `server.ts` | 232 | Outbound `fetch(..., { redirect: 'follow' })` resolved DNS independently of validation and followed HTTP redirects automatically without re-checking destination IPs. | High | Fixed | Switched to `undici` with per-request DNS pinning (`resolveAndPinPublicUrl` + `createPinnedDispatcher`) and manual redirect hop validation (`maxRedirections: 0`). |
| Missing IPv4/IPv6 CIDR Coverage | `server.ts` | 29 | Previous IP check missed numeric/hex IPv4-mapped IPv6 (`::ffff:7f00:1`), 6to4 (`2002::/16`), NAT64, Teredo, and reserved `192.0.2.0/24` ranges. | High | Fixed | Implemented bit-accurate IPv4 `uint32` and IPv6 `bigint` CIDR validation in `server/security/ssrf.ts`. |
| Unauthenticated API & Shared Cache | `server.ts` | 198 | `/api/retrieve` had no authentication, tenant isolation, or cache isolation boundary. | Medium | Fixed | Added HMAC-hashed API keys, signed in-memory preview session tokens, and per-tenant cache keys + concurrency quotas in `server/security/auth.ts`. |
| XML External Entity (XXE) Risk | `server/layers/lite.ts` | 180 | Feed parsing needed strict entity disabling and DOCTYPE stripping so untrusted XML cannot expand entities or leak local paths. | Medium | Fixed | Disabled `processEntities` in `fast-xml-parser` and stripped `<!DOCTYPE ...>` blocks prior to parsing. |
| Browser Sub-Resource SSRF | `server/layers/live.ts` | 90 | Headless Chromium navigations could initiate internal sub-requests (`fetch`, `<img>`, scripts) inside the container network. | High | Fixed | Enforced isolated `BrowserContext` per request plus `context.route('**/*', ...)` validating every request URL against SSRF rules before continuation. |
| Python Sidecar SSRF & Redirects | `python-engine/security.py`, `python-engine/extractors.py` | 69 | Python URL validation did not resolve DNS records before fetching, followed redirects automatically (`follow_redirects=True`), had unbounded response buffering, and allowed non-constant-time token checks or unset production tokens. | High | Fixed | Added DNS resolution IP checks (`socket.getaddrinfo`), hop-by-hop redirect validation (`follow_redirects=False`, max 5 hops), 512 KB stream cap, `hmac.compare_digest`, and fail-closed production token checks. |
| Cross-Tenant Key Revocation | `server.ts` | 255 | `POST /api/keys/revoke` allowed any authenticated tenant to revoke another tenant's raw API key if known. | Medium | Fixed | Restricted non-admin callers to revoking only keys owned by their own `tenantId` (`403 FORBIDDEN` otherwise). |
| Unauthenticated DB Diagnostics & Path Leak | `server.ts`, `server/db/maintenance.ts`, `src/components/DeveloperPortal.tsx` | 274 | `GET /api/db/health` and `POST /api/db/backup` had no authentication, allowed unauthenticated backup triggers, and exposed full server filesystem paths. | Medium | Fixed | Protected `/api/db/health` with tenant auth, restricted `/api/db/backup` to admin keys in production, and sanitized returned paths to file basenames. |
| Cloud Run Startup Crash Without Admin Key | `server/config/env.ts`, `server.ts`, `server/python/pythonClient.ts` | 151 | Production boot exited immediately when `ORIGINZERO_ADMIN_KEY` was omitted, and `PythonServiceClient` probed `localhost:8000` unconditionally during startup. | High | Fixed | Allowed production boot with `adminKey: null` while keeping key enforcement, session blocking, key minting, and DB backups fail-closed (`401`/`403`); removed eager config loading and false `:8000` health probing. |
| Empty Body & Timeout Crashes | `server/layers/lite.ts`, `server/reliability/resilience.ts` | 323, 85 | 0-byte 401/403 HTTP responses crashed `Readability` (`documentElement` null), and numeric `DOMException.code` on timeouts threw `(e.code \|\| "").toUpperCase is not a function`. | Medium | Fixed | Added empty-body and null-`documentElement` guards in `extractFromHtml` and guarded `typeof e.code === 'string'` with `TimeoutError` classification in `classifyRetryableError`. |
| Repeat Google Login Profile Mutation | `src/firebase/FirebaseContext.tsx` | 48 | Repeat logins attempted to overwrite `createdAt` in `/users/{uid}`, triggering Firestore rule denial. | Low | Fixed | Checked `getDoc(userDocRef)` first and used `updateDoc` with `{ displayName, photoURL, updatedAt }` for existing users. |
| Benchmark Metrics & Waitlist Persistence | `server/benchmark/engine.ts`, `src/components/BenchmarkDashboard.tsx`, `server.ts` | 359 | Benchmark scoring read wrong response fields (`NaN%` in UI), and `/api/waitlist` stored leads only in memory. | Low | Fixed | Aligned result status/title matching and UI fields, labeled demo competitor estimates explicitly, and persisted waitlist submissions to SQLite. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Session Secrets | `server/security/auth.ts`, `.env.example`, `server.ts` | Secrets load from server `process.env` (with ephemeral `crypto.randomBytes(32)` fallback for preview sessions), keys are stored only as HMAC-SHA256 digests, comparisons use `crypto.timingSafeEqual`, and tenants cannot revoke another tenant's key. |
| URL & Redirect SSRF | `server/security/ssrf.ts`, `server/layers/lite.ts`, `python-engine/security.py`, `python-engine/extractors.py` | Only `http:`/`https:` without embedded credentials are accepted; DNS records are pinned or verified before connecting, and every redirect hop is re-validated manually. |
| Telemetry & Log Redaction | `server/observability/telemetry.ts` | Sensitive query parameters (`token`, `key`, `secret`, `password`) and headers (`authorization`, `cookie`, `x-api-key`) are redacted before logging or recording OpenTelemetry spans. |
| Resource Exhaustion Limits | `server/reliability/resilience.ts`, `server/layers/lite.ts`, `server/layers/live.ts`, `python-engine/extractors.py` | Payload reads enforce a 512 KB cap in LITE and Python extraction, 1 MB in LIVE, 6.5 s / 8 s timeouts, bounded LRU sizing (64 MB / 1000 entries), global + per-tenant concurrency semaphores, and structured `400`/`502` JSON error responses. |
| Database Diagnostics & Auth | `server.ts`, `server/db/maintenance.ts`, `firestore.rules` | SQLite health and backup routes require valid authentication (plus admin privileges for production backups) and return only filenames; Firestore rules validate ownership, immutable `createdAt`, and server-managed privilege fields with 0 lint errors. |

## PoC Verification
- **Production Startup Without Admin Key**: Verified `NODE_ENV=production node server.ts` without `ORIGINZERO_ADMIN_KEY` binds to `0.0.0.0:3000`, serves `/api/health` (`200`) and `/` (`200`), and blocks `/api/auth/session` (`403`), `/api/keys` (`401`), `/api/db/health` (`401`), `/api/db/backup` (`401`), and `/api/retrieve` (`401`).
- **SSRF & Redirect Protection**: Verified direct `http://127.0.0.1`, `http://localhost`, `http://169.254.169.254`, `http://[::ffff:127.0.0.1]`, `http://0.0.0.0`, embedded credentials, `file://`, `ftp://`, and multi-hop HTTP `302 -> 169.254.169.254` all return `400 SSRF_BLOCKED`; verified Python `validate_and_sanitize_url` blocks mocked private DNS resolutions (`127.0.0.1`) and enforces redirect/byte caps.
- **Tenant Boundary & Input Hardening**: Verified cross-tenant `POST /api/keys/revoke` returns `403 FORBIDDEN`, malformed JSON returns `400 INVALID_JSON`, timeout aborts return `502 TIMEOUT`, and empty HTML payloads no longer raise parser exceptions.
- **Automated Regression Suite**: Executed `npm test` (including `tests/originzero_audit_regression.test.ts`), `tsc --noEmit`, `vite build`, and `@firebase/eslint-plugin-security-rules` validation against `firestore.rules` (0 errors, 0 warnings).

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

