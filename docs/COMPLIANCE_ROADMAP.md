# OriginZero Compliance Roadmap

> **Important disclosure:** OriginZero does **not** currently hold a SOC 2 Type I/II attestation, ISO 27001 certification, or HIPAA BAA. This page accurately distinguishes implemented technical controls from in-progress and planned compliance milestones.

## Summary Status

| Track | Current Status | Notes |
| --- | --- | --- |
| **SOC 2 Type I / II** | **Planned** (technical foundations implemented) | No external auditor engaged yet; core engineering controls listed below are live in code |
| **GDPR** | **Partially Ready** (technical controls + manual DSR process) | Self-hosting supported for strict residency; automated one-click DSR export/delete API is planned |
| **Data Residency** | **Self-Hosted Supported** | Customers can deploy OriginZero + PostgreSQL + Valkey inside their own region or VPC via Docker |

---

## 1. SOC 2 Control Alignment

### Done (Implemented in Code)
- **Access control & authentication:** HMAC-hashed API keys with constant-time verification (`crypto.timingSafeEqual`), header-only auth on `/mcp`, email verification gating, HttpOnly sessions with CSRF checks, and RBAC (`owner`, `admin`, `member` / platform admin gates).
- **Encryption of credentials:** AES-256-GCM credential vault with unique 12-byte IVs, HKDF-SHA256 derivation, and `(tenantId, provider)` AAD binding (`server/model-intelligence/models/credentialVault.ts`, `connectorSecretCrypto.ts`).
- **Network & SSRF protection:** Socket-level DNS pinning, private/reserved/metadata IP blocking, redirect re-validation (`server/security/ssrf.ts`), and zero-egress internal Docker network for `python-engine`.
- **Workload isolation & availability:** Separate `interactive`, `agent` (per-tenant fairness), and `background` lanes (`server/reliability/workloadLanes.ts`), circuit breakers, and fail-OPEN Valkey rate limiting.
- **Audit logging & observability:** `audit_logs` table for key/admin/governance actions, structured JSON logging, Prometheus `/metrics`, and admin-only 1h/24h error-budget + guard-trigger endpoint.
- **Fail-closed startup guards:** Production boot refuses weak/missing session secrets, missing Postgres configuration, and unconfigured admin endpoints.

### In Progress
- **Multi-node live soak testing:** Running sustained failover tests across two Node replicas + PostgreSQL + Valkey on a Docker host (sandbox lacks Docker/Valkey binaries).
- **Formal operational runbooks:** Launch runbook (`LAUNCH_CHECKLIST.md`) and disaster recovery guide (`docs/DISASTER_RECOVERY.md`) authored; periodic DR drill schedule pending.

### Planned
- External penetration test prior to enterprise GA.
- Automated secret rotation runbook and Infisical/KMS-backed key lifecycle policies.
- Policy documentation package (change management, incident response, access review cadence).
- Formal SOC 2 Type I readiness assessment and auditor engagement (target: post-design-partner phase).

---

## 2. GDPR Readiness

### Done
- Plan-level `retentionDays` configuration (30 / 60 / 90 / 180 / 365 days in `commercialStore.ts`) and observability TTL metadata (`expiresAt`).
- URL/header redaction before persistence (`redactUrl` in `server/security/ssrf.ts`).
- Privacy-safe activation funnel events (`activation_events` stores only `tenant_id`, `event_name`, `created_at` — zero content or PII).
- Tenant-scoped cache invalidation (`POST /api/cache/invalidate`) and session revocation (`DELETE /api/auth/sessions/:sessionId`).
- Published `docs/DATA_HANDLING.md` documenting data categories and the manual DSR process.

### Planned
- Automated self-serve tenant data export endpoint (JSON/ZIP archive).
- Automated cascading account/organization erasure endpoint with legal-hold exceptions for invoices.
- Automated background retention-purge worker enforcing `retentionDays` across all historical tables.
- Signed Data Processing Addendum (DPA) and subprocessor list upon commercial GA.

---

## 3. Data Residency & Deployment Isolation

- **Current capability:** OriginZero supports single-tenant self-hosted deployment via `docker-compose.yml` (single node) and `docker-compose.prod.yml` (multi-node Caddy + 2 app replicas + PostgreSQL + Valkey + internal `python-engine`), letting customers keep 100% of stored data inside their chosen cloud region or VPC.
- **Planned:** Managed multi-region SaaS control-plane residency options (EU/US) after initial design-partner rollout.
