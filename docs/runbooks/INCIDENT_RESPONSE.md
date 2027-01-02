# Incident Response Runbook

Concise 3am reference for OriginZero production incidents.

## Severity Definitions

| Severity | Impact | Target Ack | Target Mitigation |
| --- | --- | --- | --- |
| **P1 (Critical)** | Full outage, `/api/ready` failing, auth bypass, or cross-tenant data issue | 5 min | 30 min |
| **P2 (High)** | Degraded tier (LIVE/EDGE down), elevated 5xx (>2%), or billing webhook failures | 15 min | 2 hours |
| **P3 (Normal)** | Single-tenant issue, non-critical scheduler lag, or email delivery delay | Next business hour | 1 business day |

## Who Gets Paged

1. **Primary On-Call Engineer** — receives P1/P2 alerts from uptime checks on `/api/ready`, error-budget monitor (`/api/admin/error-budget`), and `SENTRY_DSN`.
2. **Secondary / Founder Escalation** — paged automatically after 10 minutes unacknowledged on P1, or immediately for data-isolation/security incidents.

## First 15 Minutes Checklist

```bash
# 1. Verify liveness & readiness
curl -fsS https://<APP_HOST>/api/health
curl -i  https://<APP_HOST>/api/ready

# 2. Check error budget & Prometheus metrics (admin key required)
curl -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" https://<APP_HOST>/api/admin/error-budget
curl -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" https://<APP_HOST>/metrics | grep -E "originzero_(http|guard|cache)"

# 3. Inspect recent structured logs (redacted by scrubPiiAndSecrets)
gcloud run services logs read originzero --limit=100
# Or Docker Compose:
docker compose -f docker-compose.prod.yml logs --tail=200 app

# 4. If triggered by a recent deploy, roll back immediately (see DEPLOYMENT.md)
```

- Check recent deploys, schema migrations (`schema_migrations`), Valkey connectivity, and upstream rate limits.
- Never paste raw API keys, session secrets, or tenant URLs into incident channels.

## Status Page Communication Template

- **Investigating**: *"We are investigating elevated error rates affecting [Web Retrieval / Model Studio / Login]. No action is required from you. Next update in 30 minutes."*
- **Identified / Mitigating**: *"We identified the root cause as [brief plain-language cause] and are rolling back / restoring capacity. Requests may experience elevated latency while recovery completes."*
- **Resolved**: *"Service has returned to normal as of [HH:MM UTC]. We will publish a brief postmortem with preventive actions within 48 hours."*
