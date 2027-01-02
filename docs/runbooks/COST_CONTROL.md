# Cost Control Runbook

Where OriginZero infrastructure spend goes, how to monitor tier margins, and how to cap runaway tenants.

## 1. Cost Drivers (Highest to Lowest)

1. **LIVE Headless Browser Renders** — highest CPU/RAM and proxy latency per call. Protect via `MAX_LIVE_BROWSERS`, `ORIGINZERO_LIVE_MIN_MEMORY_MB`, and `ORIGINZERO_LIVE_ENABLED`.
2. **External LLM Extraction / Cited Research** — billed per input/output token (`ORIGINZERO_GIE_LLM_EXTRACTION`, `ORIGINZERO_RESEARCH_ENABLED`).
3. **Fine-Tuning & Distillation Jobs** — GPU/provider compute (`ORIGINZERO_FINETUNING_ENABLED`, `ORIGINZERO_LOCAL_FINETUNING_ENABLED`).
4. **Vector Embeddings** — storage + API calls on large vault uploads (`ORIGINZERO_EMBEDDING_PROVIDER`).
5. **GHOST / LITE Tiers** — near-zero marginal cost. Aim for the majority of traffic hitting GHOST/LITE.

## 2. Reading Tier-Split Margin Metrics

In the Console, open **Platform Analytics** (`adminOnly`) or query directly:

```bash
curl -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" \
  "https://<APP_HOST>/api/admin/platform-analytics?days=30" | jq '.tierSplit'
```

- **Healthy target**: ≥ 65% combined `GHOST` + `LITE`; `< 15%` `LIVE`.
- **Warning sign**: `LIVE` > 25% of total retrievals — inspect `topReferrers`/domain breakdown and tighten EDGE quality thresholds before escalating to LIVE.

Prometheus equivalents:
```bash
curl -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" https://<APP_HOST>/metrics | grep originzero_retrieval
```

## 3. Capping a Runaway Tenant

```bash
# 1. Inspect the tenant's recent usage & limits
curl -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" \
  https://<APP_HOST>/api/commercial/admin/diagnostics/<ORG_ID>

# 2. Enforce a strict monthly request & spend cap immediately
curl -X POST https://<APP_HOST>/api/commercial/admin/quotas/<ORG_ID>/override \
  -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"monthlyRequestLimit":1000,"monthlySpendingLimitCents":500,"overrideReason":"Runaway traffic containment"}'

# 3. Emergency circuit breakers (env flags + restart)
#    ORIGINZERO_LIVE_ENABLED=false          (disables browser renders globally)
#    ORIGINZERO_FINETUNING_ENABLED=false    (pauses new fine-tune submissions)
#    ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN=60
```

Tenants approaching 80% of quota receive an automated `usage_threshold` email (if enabled in their preferences).
