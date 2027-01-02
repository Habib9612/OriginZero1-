# OriginZero Load Test Baseline Report

- **Timestamp**: 2027-01-02T00:20:16.602Z
- **Runner**: Native Node.js + `undici.Pool` (`tests/load/loadRunner.ts`)
- **Why not k6/autocannon**: Zero extra external binary or package installs required; runs deterministically against an in-process localhost fixture server with zero external egress.
- **Database**: SQLite (WAL mode, temp DB)
- **CI Status**: Excluded from default CI (`npm run test:load` is run manually before releases).

## Measured Results

| Workload | Requests | Errors | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target | Pass |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| GET /api/health | 200 | 0 | 1255.6 | 10.74 | 54.99 | 72.17 | 76.94 | p95 < 100ms | PASS |
| GET /api/ready | 200 | 0 | 1340.3 | 12.93 | 23.79 | 26.24 | 27.73 | p95 < 100ms | PASS |
| POST /api/retrieve (cached GHOST) | 150 | 0 | 158.6 | 65.48 | 322.19 | 392.72 | 399.78 | p95 < 500ms | PASS |
| POST /api/retrieve (uncached LITE) | 60 | 0 | 71.9 | 138.06 | 165.97 | 173.58 | 173.58 | p95 < 3000ms | PASS |
| POST /api/model-intelligence/retrieval/search (keyword, 50 tenants) | 200 | 0 | 349.8 | 87.11 | 456.44 | 535.66 | 540.54 | p95 < 500ms | PASS |
| POST /api/model-intelligence/retrieval/search (hybrid, 50 tenants) | 200 | 0 | 358.4 | 133.04 | 163.14 | 163.57 | 163.63 | p95 < 500ms | PASS |
| Auth middleware (GET /api/model-intelligence/spaces) | 500 | 0 | 756.6 | 60.18 | 94.62 | 98.49 | 98.67 | rps >= 500 or p95 < 100ms | PASS |

## EXPLAIN QUERY PLAN (Hot Queries)

- `SELECT * FROM api_keys WHERE key_hash = 'test_hash' AND is_revoked = 0 LIMIT 1`
  - Plan: SEARCH api_keys USING INDEX sqlite_autoindex_api_keys_1 (key_hash=?)
- `SELECT * FROM mi_knowledge_spaces WHERE tenant_id = 'tenant_load_0' AND status = 'active' ORDER BY updated_at DESC LIMIT 20`
  - Plan: SEARCH mi_knowledge_spaces USING INDEX idx_mi_spaces_tenant (tenant_id=? AND status=?)
- `SELECT * FROM mi_chunks WHERE tenant_id = 'tenant_load_0' AND is_active = 1 LIMIT 20`
  - Plan: SEARCH mi_chunks USING INDEX idx_mi_chunks_type (tenant_id=? AND is_active=?)

## Notes & Production Caveats

- Measurements above were captured on a single local Node.js process with SQLite WAL and an in-process fixture server (`tests/load/fixtureServer.ts`).
- Multi-instance horizontal load, TLS termination, and live PostgreSQL + Valkey pooling should be re-baselined in staging before high-traffic launches.
