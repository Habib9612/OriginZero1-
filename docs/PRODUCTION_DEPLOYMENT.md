# OriginZero Production Deployment Guide

This guide covers deploying OriginZero (Phases 1–9) safely to single-node and multi-instance enterprise environments.

## 1. Environment Configuration

Copy `.env.example` to your secret manager or runtime environment. Never commit secrets to git or container images.

### Core Required Variables (Production)

| Variable | Description |
| :--- | :--- |
| `NODE_ENV` | Set to `production`. |
| `PORT` | HTTP listen port (default `3000`). |
| `ORIGINZERO_DATABASE_DRIVER` | `postgres` (recommended for production) or `sqlite` (single-node only). Fail-closed: invalid or unreachable Postgres never silently falls back to SQLite. |
| `DATABASE_URL` | PostgreSQL connection string (`postgresql://...`) or use `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`. |
| `PGSSLMODE` | `verify-full` (recommended) or `require` for TLS database connections. |
| `ORIGINZERO_MODEL_ENCRYPTION_KEY` | Strong 32+ byte secret for AES-256-GCM encryption of BYOM and connector credentials. Store independently from backups. |
| `ORIGINZERO_SESSION_SECRET` | Cryptographically random secret for signing sessions. |
| `ORIGINZERO_ADMIN_KEY` | High-entropy admin key for privileged administrative endpoints (`/metrics`, `/api/db/backup`). Leave unset only if intentionally disabling those endpoints. |
| `APP_PUBLIC_URL` | Canonical HTTPS base URL for OAuth callbacks, links, and CSP/CORS origins. |

### Storage, Caching & Operational Variables

| Variable | Default / Notes |
| :--- | :--- |
| `ORIGINZERO_VAULT_STORAGE_DRIVER` | `s3` (recommended for multi-instance) or `local`. |
| `ORIGINZERO_VAULT_LOCAL_DIR` | Persistent volume path when using `local` storage. |
| `ORIGINZERO_VAULT_S3_ENDPOINT` | S3-compatible endpoint (AWS S3, MinIO, R2, GCS interop). |
| `ORIGINZERO_VAULT_S3_REGION` | Bucket region (e.g. `us-east-1`). |
| `ORIGINZERO_VAULT_S3_BUCKET` | Target bucket with versioning and encryption at rest enabled. |
| `ORIGINZERO_VAULT_S3_PREFIX` | Optional object key prefix. |
| `ORIGINZERO_VAULT_S3_ACCESS_KEY_ID` / `ORIGINZERO_VAULT_S3_SECRET_ACCESS_KEY` | Scoped IAM credentials (no public ACLs). |
| `ORIGINZERO_VAULT_S3_TIMEOUT_MS` | Request timeout in ms (default `30000`). |
| `ORIGINZERO_VAULT_S3_MAX_RETRIES` | Retry count for 429/5xx/transient network failures (default `3`). |
| `ORIGINZERO_VAULT_S3_MULTIPART_THRESHOLD_BYTES` | Threshold above which uploads use S3 Multipart Upload (default `5242880` / 5 MiB). |
| `ORIGINZERO_EMBEDDING_PROVIDER` | Embedding backend (`openai_compatible`, `local_http`, or `deterministic_local`). Remote URLs are SSRF-validated and DNS-pinned. |
| `ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED` | `true` / `false` — enable on exactly one scheduler instance or use leader lock in multi-instance setups. |
| `ORIGINZERO_MONITORING_SCHEDULER_ENABLED` | `true` / `false` — continuous evaluation & drift scheduler. |
| `ORIGINZERO_BACKUP_DIR` | Directory for SQLite backups and `backup_status.json` (must not hold secrets). |
| `PG_MAX_POOL_SIZE` | Connection pool size per app instance (default `10`, range `1–200`). |
| `VALKEY_URL` / `REDIS_URL` | Shared cache / rate-limit backend for multi-instance deployments. |

## 2. Database Setup & Migrations

1. Provision PostgreSQL 15+ (with `pgvector` extension enabled if using native vector similarity search):
   ```sql
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   CREATE EXTENSION IF NOT EXISTS vector; -- optional, recommended for semantic retrieval
   ```
2. Run OriginZero startup; `runPostgresMigrations()` executes migrations `001` through `011` transactionally, verifies SHA-256 checksums, and records applied versions in `schema_migrations`.
3. Every migration from `002`–`011` includes a matching `.down.sql` rollback file under `server/db/migrations/`. Always take a pre-migration snapshot before upgrading production.

### Live PostgreSQL Validation Suite

Run the live integration suite against a staging PostgreSQL database (never against production customer data):

```bash
ORIGINZERO_TEST_POSTGRES_URL="postgresql://user:pass@host:5432/originzero_test" \
  node --test tests/postgres_model_intelligence_live.test.ts
```

## 3. Storage & Container Deployment

The repository ships a hardened multi-stage `Dockerfile` (Node 22 slim, non-root `originzero` user, built-in `HEALTHCHECK` on `/api/health`) and `docker-compose.yml` (`app`, internal `python-engine`, `valkey`).

- **Build**: `npm run build`
- **Start**: `npm start` (runs `node server.ts`)
- **Health probes**:
  - **Liveness**: `GET /api/health` — confirms process event loop is responsive.
  - **Readiness**: `GET /api/ready` — verifies configuration warnings and runtime dependency readiness.
  - **Admin Readiness Console**: `GET /api/model-intelligence/observability/readiness` (requires `admin` or `owner` role) — returns secret-free database latency, migration version, storage integrity, queue depths, provider summary, and backup status.
- **Graceful shutdown**: On `SIGTERM` / `SIGINT`, OriginZero stops `connectorScheduler` and `monitoringScheduler`, stops accepting new HTTP connections, drains active requests, and closes database pools cleanly.

## 4. Deployment Topologies

### Minimal Single-Node Topology
- 1 × OriginZero container behind a TLS reverse proxy (e.g., Caddy or Nginx).
- Persistent volumes for SQLite DB, Raw Vault blobs, and backup directory.
- Nightly cron running hot backup + Raw Vault integrity scan + encrypted off-host sync.
- Both schedulers enabled on the single node.

### Scalable Multi-Instance Topology
- N × stateless OriginZero containers behind an L7 load balancer with HTTPS termination and SSE timeout >= 120s (for `/api/model-intelligence/workspaces/:id/chat/stream`).
- Managed PostgreSQL 15+ (HA + PITR + read replicas as needed) with `pgvector` and connection pool sizing such that `N × PG_MAX_POOL_SIZE < max_connections`.
- S3-compatible object storage (versioned, encrypted, cross-region replicated) for Raw Vault blobs.
- Shared Valkey/Redis instance for distributed rate limiting.
- Run schedulers (`ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED`, `ORIGINZERO_MONITORING_SCHEDULER_ENABLED`) on a single dedicated worker replica to avoid duplicate polling.

## 5. Observability & Security Checklist

- [ ] TLS enforced end-to-end (reverse proxy + `PGSSLMODE=verify-full` + HTTPS S3 endpoint).
- [ ] `ORIGINZERO_MODEL_ENCRYPTION_KEY`, `ORIGINZERO_SESSION_SECRET`, and `ORIGINZERO_ADMIN_KEY` provisioned via secret manager and escrowed separately from backups.
- [ ] Automated backups configured with verified SHA-256 manifests and monthly restore drills completed.
- [ ] Reverse proxy configured to preserve `X-Forwarded-For` / `X-Forwarded-Proto` and allow long-lived SSE streaming without buffering (`proxy_buffering off`).
- [ ] Non-public admin routes restricted via RBAC and network policy where possible (`/metrics`, `/api/db/backup`).
- [ ] Regular dependency audit performed (`bun audit` / `npm audit`) and base container image rebuilt on security patches.
