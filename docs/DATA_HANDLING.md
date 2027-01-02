# OriginZero Data Handling & Retention

This document describes what data OriginZero stores, retention periods by plan, self-serve deletion and purge flows, and our GDPR data-subject-request posture. All plan retention values match `server/model-intelligence/commercial/commercialStore.ts`.

## 1. What Data Is Stored

| Data Category | Storage Location | Contents | Notes |
| --- | --- | --- | --- |
| Account & workspace metadata | PostgreSQL / SQLite (`users`, `organizations`, `organization_members`, `projects`, `customer_sessions`, `tenant_onboarding`) | Email, display name, scrypt password hash, role, org/project names, onboarding progress, `terms_accepted_at`, `first_retrieval_at` | Passwords hashed with per-user salt (`timingSafeEqual`); Terms acceptance timestamp persisted |
| API keys | PostgreSQL / SQLite (`api_keys`) | Key ID, prefix, HMAC-SHA256 hash, tenant/org/project scope, `scopes_json` (`['read']` or `['read', 'write']`), label, `last_used_at` | Plaintext secret shown once at creation and never stored |
| Retrieval cache (GHOST) | Valkey (or in-memory LRU) | Cached response representation, HTTP headers (ETag/Last-Modified), extracted Markdown | TTL-bounded (`ORIGINZERO_CACHE_TTL_SECONDS`, default `300`s) |
| Retrieval history & traces | PostgreSQL / SQLite (`retrieval_history`, `mi_observability_traces`) | Request/trace ID, redacted URL, hostname, layer, cache status, latency, quality score, cost units, markdown preview | Sensitive query params and auth headers redacted via `redactUrl` |
| Raw Vault blobs & artifacts | PostgreSQL / SQLite (`mi_artifacts`, `mi_artifact_versions`, `mi_storage_blobs`) + Local filesystem or S3/GCS | Uploaded/synced documents, SHA-256 content-addressed blobs, extracted blocks, governance policies | Deduplicated by `blob_hash`; garbage-collected when reference count reaches zero |
| Knowledge Spaces & Embeddings | PostgreSQL (`pgvector`) / SQLite (`mi_spaces`, `mi_document_chunks`, `mi_vector_embeddings`) | Space definitions, redaction rules, chunked text, dense vector embeddings, graph edges | Strictly scoped by `tenant_id` and Space governance/redaction rules |
| Datasets, Evaluation & Training | PostgreSQL / SQLite (`mi_datasets`, `mi_dataset_versions`, `mi_dataset_records`, `mi_finetune_jobs`) | Generated Q&A/preference records, lineage, export manifests, training/eval job metadata | Governed by Knowledge Space training-consent flags (`is_training_blocked`) |
| Watch stream & fact-deltas | PostgreSQL / SQLite (`watch_targets`, `watch_deltas`, `temporal_snapshots`, `mi_temporal_blobs`) | Watched URLs, snapshots, extracted structured fact-deltas, diff lineage | Bounded by `ORIGINZERO_WATCH_SCHEDULER_ENABLED` |
| Global Intelligence Engine (GIE) | PostgreSQL / SQLite (`gie_entities`, `gie_relationships`, `gie_claims`, `gie_promotions`, `gie_ontologies`) | Customer (L3) ontologies, entities, claims, review queues (gated behind `ORIGINZERO_GIE_ENABLED`) | Tenant L3 data isolated by `tenant_id`; L1/L2 shared layers require admin promotion |
| Billing & usage ledger | PostgreSQL / SQLite (`usage_ledger`, `usage_records`, `tenant_subscriptions`, `invoices`) | Request counts, token/storage metering, invoice history, Stripe customer references | Idempotent per request ID |
| Encrypted third-party credentials | PostgreSQL / SQLite (`mi_model_connections`, `mi_connectors`) | AES-256-GCM ciphertext, 12-byte IV, auth tag, masked preview | Bound via AAD to `(tenantId, provider)`; requires `ORIGINZERO_MODEL_ENCRYPTION_KEY` |
| Activation funnel events | PostgreSQL / SQLite (`activation_events`) | `tenant_id`, milestone `event_name` (`signup`, `first_api_key`, `first_retrieval`, `first_watch`, `first_dataset`, `first_finetune`), `created_at` | Metadata only — zero URLs, content, emails, or PII |
| Operational logs & error tracking | Structured stdout JSON / Optional Sentry (`SENTRY_DSN`) | Request ID, HTTP status, redacted error message, scrubbed stack trace | Authorization headers, API keys (`oz_*`, `sk-*`), emails, and query strings are automatically scrubbed before emission |
| Database backups | Local snapshot directory / Managed PostgreSQL PITR (`backups/`) | Point-in-time database state + SHA-256 `.manifest.json` | Encrypted at host/storage layer; physically separated from KMS secrets (`ORIGINZERO_MODEL_ENCRYPTION_KEY`) |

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

## 3. Self-Serve Deletion & Invalidation Paths

OriginZero exposes full self-serve control over credentials, caches, and workspace data:

- **Full workspace & account deletion (`DELETE /api/account`):** Available in **Workspace Settings → Delete Workspace & Account** (or directly via authenticated `DELETE /api/account` with owner session cookie, `X-CSRF-Token`, `{ confirmDelete: "DELETE", password }`). Atomically purges all tenant-scoped records across SQLite/PostgreSQL tables (vault artifacts, chunks, embeddings, spaces, datasets, fine-tuning jobs, connectors, GIE L3 ontologies/entities/claims, watches, usage/billing ledger, onboarding state, projects, API keys, sessions, organization memberships, organization, and user), invalidates GHOST cache keys for the tenant, deletes unreferenced Vault content blobs from disk/object storage, and clears session cookies.
- **Cache invalidation (`POST /api/cache/invalidate`):** Clears a single URL or an entire tenant's GHOST cache scope (project-scoped API keys cannot clear org-wide caches).
- **Session revocation (`DELETE /api/auth/sessions/:sessionId`):** Revokes an individual customer session, or revoke all other sessions from Settings.
- **API key revocation / rotation (`POST /api/keys/:keyId/rotate`, `POST /api/keys/revoke`):** Immediately invalidates compromised keys or rotates credentials while preserving permissions (`scopes`).
- **Database backups (admin-only):** `POST /api/db/backup` creates operator snapshots on SQLite single-node deployments; PostgreSQL deployments rely on managed backups / PITR (see `docs/DISASTER_RECOVERY.md`). Deleted accounts age out of rolling backups on the backup retention schedule.

## 4. GDPR & Data Subject Request (DSR) Process

To submit an access, rectification, portability, or manual erasure request:

1. For instant full erasure of your workspace and account, sign in as the workspace owner and use **Settings → Delete Workspace & Account** (`DELETE /api/account`).
2. For formal compliance exports or rectification requests, email **`engineering@originzero.dev`** from the verified workspace owner email with subject `DSR Request — <org_id>`.
3. Specify the request type (`access/export`, `rectification`, or `erasure`) and scope. Verified exports are delivered within 30 days.

For self-hosted deployments using Docker (`docker-compose.prod.yml`), the customer acts as both controller and operator over their own PostgreSQL, Valkey, and vault volumes.
