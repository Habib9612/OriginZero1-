# Security Policy

## Reporting a Vulnerability

Please report suspected security vulnerabilities privately rather than opening a public GitHub issue. Include reproduction steps, affected endpoints or components, and impact assessment.

Never include live API keys, session cookies, encryption keys, or customer data in bug reports or pull requests.

## Security Architecture & Threat Model

OriginZero's data invariants, negative test matrix, and client/server access-control specifications are documented in [`security_spec.md`](./security_spec.md).

Key baseline controls across the runtime:

- **Tenant isolation**: Server-side authentication and strict `tenant_id` scoping across SQLite and PostgreSQL queries, Raw Vault blobs, Knowledge Spaces, async ingestion jobs, and Global Intelligence Engine endpoints.
- **SSRF protection**: Bounded outbound HTTP fetching and browser rendering with IP pinning and blocked private/metadata ranges.
- **Secret handling**: Environment-driven credentials (see `.env.example`), encrypted BYOM credentials at rest, and secret scanning via `.gitleaks.toml` and `.github/workflows/gitleaks.yml`.
- **Fail-closed production guards**: Required session secret and explicit database configuration checks enforced when `NODE_ENV=production`.
- **Opt-in feature flags**: High-impact subsystems such as the Global Intelligence Engine (`ORIGINZERO_GIE_ENABLED`), async ingestion (`ORIGINZERO_ASYNC_INGEST`), and pgvector (`ORIGINZERO_VECTOR_STORE=pgvector`) remain off until explicitly enabled.

Note: `security_spec.md` originally recorded Phase 0 Firestore rules invariants; the active runtime now uses Express with SQLite/PostgreSQL tenant isolation, and unused Firebase client scaffolds have been removed.
