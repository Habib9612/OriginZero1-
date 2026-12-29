# OriginZero Data Handling & Retention

This document describes what data OriginZero stores, retention periods by plan, deletion mechanisms, and our GDPR data-subject-request posture. All plan retention values match `server/model-intelligence/commercial/commercialStore.ts`.

## 1. What Data Is Stored

| Data Category | Storage Location | Contents | Notes |
| --- | --- | --- | --- |
| Account & workspace metadata | PostgreSQL / SQLite (`users`, `organizations`, `organization_members`, `projects`) | Email, display name, hashed password, role, org/project names, `first_retrieval_at` | Passwords hashed; email verification gated |
| API keys | PostgreSQL / SQLite (`api_keys`) | Key ID, prefix, HMAC hash, tenant/org/project scope, label, `last_used_at` | Plaintext secret shown once at creation and never stored |
| Retrieval cache (GHOST) | Valkey (or in-memory LRU) | Cached response representation, HTTP headers (ETag/Last-Modified), extracted Markdown | TTL-bounded (`ORIGINZERO_CACHE_TTL_SECONDS`, default `300`s) |
| Retrieval history & traces | PostgreSQL / SQLite (`retrieval_history`) | Request/trace ID, redacted URL, hostname, layer, cache status, latency, quality score, cost units, markdown preview | Sensitive query params and auth headers redacted via `redactUrl` |
| Raw Vault artifacts & Knowledge Spaces | PostgreSQL / SQLite + vault storage | Uploaded/synced documents, SHA-256 checksums, extracted chunks, governance policies | Scoped by `tenantId` and Knowledge Space access rules |
| Datasets & fine-tuning metadata | PostgreSQL / SQLite | Generated dataset rows, lineage, export manifests, training/eval job metadata | Governed by Knowledge Space training-consent flags |
| Watch stream & fact-deltas | PostgreSQL / SQLite | Watched URLs, snapshots, extracted structured fact-deltas, diff lineage | Bounded by `ORIGINZERO_WATCH_SCHEDULER_ENABLED` |
| Encrypted third-party credentials | PostgreSQL / SQLite | AES-256-GCM ciphertext, 12-byte IV, auth tag, masked preview | Bound via AAD to `(tenantId, provider)`; requires `ORIGINZERO_MODEL_ENCRYPTION_KEY` |
| Activation funnel events | PostgreSQL / SQLite (`activation_events`) | `tenant_id`, milestone `event_name` (`signup`, `first_api_key`, `first_retrieval`, `first_watch`, `first_dataset`, `first_finetune`), `created_at` | Metadata only — zero URLs, content, emails, or PII |
| Audit logs | PostgreSQL / SQLite (`audit_logs`) | Actor user ID, action name, resource type/ID, non-secret metadata, timestamp | Immutable record of key/admin/governance actions |

## 2. Retention Periods by Plan

Retention is configured per subscription plan in `server/model-intelligence/commercial/commercialStore.ts` (`retentionDays`):

| Plan Code | Display Name | Configured `retentionDays` |
| --- | --- | --- |
| `FREE` | Free | 30 days |
| `DEVELOPER` | Developer | 60 days |
| `PRO` | Pro | 90 days |
| `BUSINESS` | Business | 180 days |
| `ENTERPRISE` | Enterprise | 365 days |

*Observability telemetry records also store an explicit `expiresAt` derived from the tenant's `retentionDays` (defaulting to 30 days in `server/model-intelligence/observability/observabilityStore.ts`).*

## 3. Existing Self-Serve Deletion & Invalidation Paths

The following endpoints exist in the codebase today:

- **Cache invalidation:** `POST /api/cache/invalidate` clears a single URL or an entire tenant's GHOST cache scope (project-scoped API keys cannot clear org-wide caches).
- **Session revocation:** `DELETE /api/auth/sessions/:sessionId` revokes an individual customer session.
- **API key revocation / rotation:** API keys can be revoked or rotated via `POST /api/keys/:keyId/rotate` and workspace key controls.
- **Database backups (admin-only):** `POST /api/db/backup` creates operator snapshots on SQLite single-node deployments; PostgreSQL deployments rely on managed backups / PITR (see `docs/DISASTER_RECOVERY.md`).

> **Honest note:** Automated self-serve "delete my entire organization/account" and full automated GDPR export archive endpoints are **not yet implemented** as one-click REST routes. Full org/data deletion and export requests are currently fulfilled manually by an operator.

## 4. GDPR & Data Subject Request (DSR) Process

To submit an access, rectification, portability, or erasure request:

1. Email **`engineering@originzero.dev`** from the verified workspace owner email with subject `DSR Request — <org_id>`.
2. Specify the request type (`access/export`, `rectification`, or `erasure`) and the scope (specific user, project, or full organization).
3. After ownership verification, operators export or purge tenant-scoped rows across PostgreSQL/SQLite tables, invalidate Valkey cache entries (`oz:*` tenant scope), and confirm completion (preserving legally required billing/audit records where applicable).

For self-hosted deployments using Docker (`docker-compose.prod.yml`), the customer acts as both controller and operator over their own PostgreSQL, Valkey, and vault volumes.
