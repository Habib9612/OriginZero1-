# OriginZero Operations & Incident Runbook

Operational monitoring, health/readiness probes, error tracking, severity classification, and on-call escalation procedures for OriginZero production deployments.

---

## 1. Health & Readiness Endpoints

OriginZero separates process liveness from dependency readiness:

| Endpoint | Purpose | Expected Healthy Status | Alert Condition |
| --- | --- | --- | --- |
| `GET /api/health` | Liveness & runtime capability posture | `200 OK` with `status: "ok"` | Non-200 for > 2 consecutive 30s probes |
| `GET /api/ready` | Database connectivity & subsystem readiness | `200 OK` with `ready: true` and `database.ok: true` | `503 Service Unavailable`, connection timeout, or unexpected production `warnings[]` |
| `GET /metrics` & `GET /api/metrics/prometheus` | Prometheus counters & latency histograms (admin-key gated via `ORIGINZERO_ADMIN_KEY`) | `200 OK` Prometheus text exposition | Elevated 5xx rate (`> 2%` over 5m), SSRF/auth anomalies, or rising DB errors |

### Interpreting `/api/ready` Warnings

`/api/ready` returns `200` when the database responds, while surfacing actionable `warnings[]` for misconfigured dependencies:
- **SQLite in multi-instance mode:** Deploy with `ORIGINZERO_DATABASE_DRIVER=postgres` when running more than 1 replica.
- **In-memory cache in production:** Configure `VALKEY_URL` for shared GHOST cache and distributed rate limits (`ORIGINZERO_VALKEY_RATE_LIMIT=true`).
- **Ephemeral session secret:** Set `ORIGINZERO_SESSION_SECRET` and `ORIGINZERO_PRODUCTION_STRICT=true` so sessions survive restarts and startup fails closed if secrets are absent.
- **Unconfigured email/billing:** Set `RESEND_API_KEY` + `RESEND_FROM_EMAIL` (custom verified domain) and Stripe keys for live self-serve onboarding and billing.
- **Sidecar unreachable:** Check `python-engine` container health when `ORIGINZERO_LOCAL_FINETUNING_ENABLED=true`.

---

## 2. Error Tracking (`SENTRY_DSN`)

OriginZero includes a zero-dependency Sentry Envelope reporter (`server/observability/sentry.ts`) wired into `reportServerError()` and the Express unhandled error boundary:

- **Default state:** Completely disabled (`isSentryEnabled() === false`) unless `SENTRY_DSN` is explicitly configured in the environment.
- **Privacy & secret scrubbing:** `scrubPiiAndSecrets()` redacts `Authorization` / `Cookie` / `X-API-Key` headers, bearer tokens, `oz_live_*` / `oz_admin_*` / `sk-*` keys, email addresses, and URL query strings before any payload leaves the process.
- **Local verification:** Leave `SENTRY_DSN` empty in local/CI environments; set your Sentry project DSN in production secrets management (`.env` / KMS / Cloud Run secrets).

---

## 3. Severity Tiers & Response SLAs

| Severity | Definition | Response Target | Escalation |
| --- | --- | --- | --- |
| **P1 (Critical)** | Complete service outage (`/api/ready` 503), auth/tenant-isolation breach, payment double-charge, or active data corruption | <= 15 minutes | Page Primary On-Call immediately + notify Engineering Lead |
| **P2 (High)** | Degraded core layer (e.g., LIVE renderer down, Python extraction sidecar unreachable, elevated 5xx rate `> 5%`) while core auth & retrieval still serve traffic | <= 1 hour | Notify Primary On-Call & Infrastructure channel |
| **P3 (Moderate)** | Non-critical warning (single connector sync failure, email rate-limit spike, single non-blocking job failure) | Next business day | Triage in engineering issue tracker |

---

## 4. On-Call Escalation Path

1. **Primary On-Call Engineer (Tier 1):** Receives Pager/Alerting notifications from `/api/ready` monitor and Sentry (`SENTRY_DSN`) spike alerts.
2. **Infrastructure & Database Lead (Tier 2):** Escalate after 15 minutes on unresolved P1 PostgreSQL, Valkey, or TLS/DNS incidents (`engineering@originzero.dev`).
3. **Security Incident Commander:** Escalate immediately upon suspected secret leak, unauthorized cross-tenant access, or abuse attack; begin key rotation via `docs/SECRETS_ROTATION.md`.

---

## 5. First-15-Minute Triage Playbook

```bash
# 1. Check live health and readiness
curl -fsS https://your-domain.example/api/health | jq .
curl -i https://your-domain.example/api/ready

# 2. Check structured server logs (no secrets logged)
docker compose -f docker-compose.prod.yml logs --tail=200 app

# 3. Inspect recent Prometheus error metrics (requires admin key)
curl -fsS -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" https://your-domain.example/metrics | grep -E "http_requests|guard_trigger"
```

- **If `/api/ready` returns 503:** Verify PostgreSQL/SQLite availability and disk space, check `DATABASE_URL`, and consult `docs/DISASTER_RECOVERY.md` if failover or restore is required.
- **If external retrieval fails broadly:** Check DNS/egress firewall rules and verify `VALKEY_URL` connectivity.
- **If a secret or API key was exposed:** Rotate `ORIGINZERO_API_SECRET` via zero-downtime `ORIGINZERO_API_SECRET_PREVIOUS` (see `docs/SECRETS_ROTATION.md`) and purge compromised user sessions.
