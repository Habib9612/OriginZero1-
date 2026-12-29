# OriginZero Security Posture

This document describes the concrete security controls implemented in the OriginZero codebase. Every claim below maps directly to source code in this repository.

## 1. SSRF Shield & Outbound Network Isolation

Implemented in `server/security/ssrf.ts` and enforced across HTTP retrieval, redirects, registry discovery, watch checks, and the LIVE browser tier:

- **Hostname & IP blocklist:** Blocks `localhost`, `localhost.localdomain`, `ip6-localhost`, `ip6-loopback`, `metadata.google.internal`, `metadata.goog`, `instance-data`, and `169.254.169.254`.
- **Private & reserved CIDR blocking:** Rejects IPv4 `0.0.0.0/8`, `10.0.0.0/8` (RFC 1918), `127.0.0.0/8` (loopback), `169.254.0.0/16` (link-local & cloud metadata), `172.16.0.0/12` (RFC 1918), `192.168.0.0/16` (RFC 1918), `100.64.0.0/10` (CGNAT), TEST-NET ranges, benchmarking (`198.18.0.0/15`), and `224.0.0.0/4`+ multicast/reserved.
- **IPv6 & embedded IPv4 handling:** Parses IPv6 (including `::ffff:` embedded IPv4) to prevent bypass via alternate IP encodings.
- **DNS pinning & redirect validation:** Resolves and validates destination IPs before connecting, pins the resolved address (`PinnedResolution`), and re-validates every redirect target up to `ORIGINZERO_REQUEST_MAX_REDIRECTS` (default `5`).
- **Embedded credential rejection & URL redaction:** Rejects URLs containing username/password components and strips sensitive query parameters (`token`, `api_key`, `secret`, `password`, `sig`, etc.) and headers (`authorization`, `cookie`, `x-api-key`, etc.) from logs and traces.
- **Sidecar isolation:** In `docker-compose.yml` and `docker-compose.prod.yml`, `python-engine` attaches **only** to `originzero_internal` (`internal: true`) with no outbound internet egress or host port exposure.

## 2. Credential Vault (AES-256-GCM)

Implemented in `server/model-intelligence/models/credentialVault.ts` and `server/model-intelligence/connectors/connectorSecretCrypto.ts`:

- **Algorithm:** Authenticated encryption with `aes-256-gcm` (`crypto.createCipheriv`).
- **Unique IVs:** Generates a fresh 12-byte random IV per encrypted secret.
- **Additional Authenticated Data (AAD):** Binds ciphertext to `(tenantId, provider)` to prevent cross-tenant or cross-provider ciphertext transplantation.
- **Key management:** Master key loaded from `ORIGINZERO_MODEL_ENCRYPTION_KEY` (32-byte hex/base64 key or >=16-character passphrase derived via HKDF-SHA256).
- **Fail-closed behavior:** Throws `ENCRYPTION_KEY_MISSING` / `ENCRYPTION_KEY_INVALID` (HTTP 503) if missing or weak — never falls back to plaintext storage.
- **Secret masking:** API keys and secrets are masked (`maskApiKey`) in API responses and scrubbed from error messages (`sanitizeSecretFromMessage`).

## 3. Authentication, Tenant Isolation & Fail-Closed Startup Guards

- **API keys:** Verified via header only (`Authorization: Bearer` or `X-API-Key`). Query-string API keys are strictly rejected (HTTP 401 on `/mcp` and API routes). Keys are HMAC-hashed with constant-time comparison (`crypto.timingSafeEqual`).
- **Customer sessions:** HttpOnly session cookies with CSRF protection and email verification gating (`requireVerifiedEmail`) for protected actions.
- **Tenant & project isolation:** Every retrieval trace, Knowledge Space, Raw Vault artifact, dataset, watch target, and MCP stateful session is scoped to its owning `tenantId` / `orgId` / `projectId`.
- **Admin endpoints:** `/metrics`, `/api/admin/activation`, `/api/console/funnel`, `/api/studio/funnel`, `/api/admin/error-budget`, and `/api/admin/ops-digest/run` fail closed when `ORIGINZERO_ADMIN_KEY` is unset and verify admin credentials using `crypto.timingSafeEqual` (or platform admin role where applicable).
- **Production startup guards (`server/config/env.ts`):**
  - Refuses startup when `ORIGINZERO_REQUIRE_SESSION_SECRET=true` and `ORIGINZERO_SESSION_SECRET` is missing/weak.
  - Refuses startup when `ORIGINZERO_DATABASE_DRIVER=postgres` without valid DB configuration (never silently falls back to SQLite).
  - Enforces minimum 16-character `ORIGINZERO_ADMIN_KEY` in production mode when configured.
  - Disables anonymous preview sessions (`allowPreviewAuth=false`, `allowUnverifiedDev=false`) in production.

## 4. Agent Browser Action Sandbox Rules

Implemented in `server/types.ts`, `server/layers/live.ts`, and `server/intelligence/routerEngine.ts`:

- **Off by default:** Both `POST /api/retrieve/actions` and MCP `browse_url` require `ORIGINZERO_BROWSER_ACTIONS_ENABLED=true` (fail closed with HTTP `400 BROWSER_ACTIONS_DISABLED` otherwise).
- **Bounded execution:** Maximum 10 actions per call and maximum 5,000 ms timeout/wait per action (`BrowserActionsSchema`).
- **Sensitive-selector blocking:** Rejects actions targeting `password`, `credit`, `card`, `cvv`, `ssn`, and `pin` fields with HTTP `403 BROWSER_ACTIONS_SECURITY_BLOCKED`.
- **Same-domain enforcement:** Blocks cross-domain navigation away from the pinned starting hostname (`assertSameDomain`).
- **Ephemeral context & trace redaction:** Runs inside an isolated ephemeral context, bypasses GHOST cache, and redacts typed text as `[REDACTED]` in execution traces.

## 5. Audit Trail & Error Budget

- **Audit logs:** Recorded via `recordAuditLog` in `audit_logs` (PostgreSQL/SQLite) for sensitive workspace mutations (API key create/rename/rotate, commercial overrides, and governance changes).
- **Error budget & guard telemetry:** Rolling 1h/24h windows track HTTP 5xx rates and guard triggers (`ssrf_blocked`, `rate_limited`, `lane_saturated`, `browser_actions_blocked`) via `GET /api/admin/error-budget` (admin-only).

## 6. Responsible Disclosure

To report a security vulnerability privately, please email **`engineering@originzero.dev`** with:
- A concise description of the issue and affected endpoint or component.
- Steps to reproduce (without accessing other tenants' data).
- Any suggested remediation.

We acknowledge valid reports promptly and coordinate disclosure once a fix is verified.
