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

## PoC Verification

### 1. Redirect & Sub-Resource SSRF to Cloud Metadata Endpoint

#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery via HTTP Redirect & Browser Sub-Request |
| Impact | High |
| Affected File | `server/layers/lite.ts` & `server/layers/live.ts` |
| Test Scenario | `GET /redirect-ssrf` returning `302 Location: http://169.254.169.254/latest/meta-data/`, and `/spa` executing `fetch('http://169.254.169.254/latest/meta-data/')` inside Chromium |

#### How It Was Fixed
`executeLiteHttp` sets `maxRedirections: 0`, parses `Location` on 3xx responses, and passes every hop through `resolveAndPinPublicUrl`. `LocalPlaywrightRenderer` intercepts every browser request with `context.route('**/*', ...)` and aborts any request resolving to a restricted IP.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `IntelligenceEngine.retrieve` accepts target URL and validates initial host via `normalizeAndValidateUrlSyntax` | Initial host checked |
| 2 | `executeLiteHttp` receives `302` with `Location: http://169.254.169.254/latest/meta-data/`, loops to hop 1, and invokes `resolveAndPinPublicUrl` | Redirect target inspected |
| 3 | `isPrivateOrRestrictedIp('169.254.169.254')` matches link-local `169.254.0.0/16` and throws `SsrfBlockedError` (HTTP `400`) | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither HTTP redirect chains nor JavaScript sub-requests inside Playwright Chromium can reach internal, loopback, or cloud metadata addresses.

---

### 2. Cross-Tenant Cache Isolation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Tenant Isolation in Cache Lookup & Invalidation |
| Impact | Medium |
| Affected File | `server/layers/ghost.ts` & `server/security/auth.ts` |
| Test Scenario | Tenant A caches `/article`; Tenant B requests `/article` and calls `/api/cache/invalidate` |

#### How It Was Fixed
Every GHOST cache key embeds a SHA-256 digest of the authenticated `tenantId`, and `lookup` / `invalidate` verify `entry.tenantId === tenantId` before returning or deleting records.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `createAuthMiddleware` verifies `Authorization: Bearer <key>` or preview session token into `req.tenant.tenantId` | Tenant identity resolved |
| 2 | `GhostCache.buildKey(tenantId, url)` computes tenant-scoped key `oz:ghost:v1:<tenantHash>:<urlHash>` | Namespaces partitioned |
| 3 | Tenant B hits `MISS`, and Tenant B invalidation removes `0` entries from Tenant A | **Handled Safely** |

#### Conclusion
**Fix Verified** - Tenants cannot read or evict another tenant's cached extractions.
