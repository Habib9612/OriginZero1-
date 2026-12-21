# OriginZero Usage Metering & Quota Enforcement

OriginZero meters commercial resource consumption across all infrastructure capabilities with strict idempotency and transaction-serialized quota enforcement.

## Tracked Billable Usage Meters

`mi_usage_meters` seeds 12 normalized meters queryable via `GET /api/commercial/meters`:

| Meter Code | Category | Unit |
| --- | --- | --- |
| `api_request` | API Gateway Requests | `requests` |
| `web_retrieval` | Web Retrieval Engine | `requests` |
| `hybrid_retrieval` | Hybrid Space Retrieval | `queries` |
| `workspace_request` | AI Workspace Orchestration | `requests` |
| `tokens_input` | Model Input Tokens | `tokens` |
| `tokens_output` | Model Output Tokens | `tokens` |
| `document_extraction` | Document Extraction | `pages` |
| `ocr_pages` | OCR Processing | `pages` |
| `embedding_generation` | Embedding Generation | `vectors` |
| `connector_sync_items` | Connector Sync Items | `items` |
| `evaluation_runs` | Model Evaluation Runs | `runs` |
| `storage_bytes` | Raw Vault Storage | `bytes` |

## Idempotent Ingestion Contract

Emit usage programmatically via `POST /api/commercial/usage/events` (or automatically from `/api/retrieve`, Workspace, Vault, Connectors, and Evaluations):

```json
{
  "usageCategory": "hybrid_retrieval",
  "operationId": "op_984231",
  "idempotencyKey": "ret_op_984231",
  "projectId": "proj_main",
  "quantity": 1,
  "providerName": "internal",
  "enforceQuota": true
}
```

- `mi_usage_events` enforces `UNIQUE(tenant_id, idempotency_key)`. Replaying the same request returns HTTP `200` with `{ duplicate: true }` and does **not** increment aggregations (`mi_usage_aggregations`) a second time.

## Multi-Dimensional Usage Breakdown

`GET /api/commercial/usage?periodKey=YYYY-MM` aggregates usage across four views simultaneously:
1. **By Category** (total quantity, rated cost, event count per category)
2. **By Project** (isolated per `projectId`)
3. **By AI Model Provider** (aggregated across `mi_usage_events` and `mi_model_usage`)
4. **Live Platform Resources** (active Vault bytes, Knowledge Spaces, Connectors, Projects, API Keys)

## Concurrency-Safe Server-Side Quotas & Spending Caps

Setting `monthlySpendingLimitCents` on an organization's billing account (or plan default / admin override) protects customers against runaway bills:
- When `enforceQuota: true`, `QuotaEngine.reserveQuotaAndMeterAtomic` executes inside `CommercialStore.runSerialized(...)` (`BEGIN IMMEDIATE` transaction in SQLite; PostgreSQL transaction lock).
- Simultaneous requests exceeding remaining monthly request allowance, token allowance, Vault storage cap, or spending cap fail closed with HTTP `402` (`QUOTA_EXCEEDED` or `SPENDING_LIMIT_EXCEEDED`) — preventing parallel race bypasses.
- Soft warnings trigger cleanly when consumption reaches `softAlertThresholdPct` (default `80%`), and optional controlled temporary grace (`allowTemporaryOverage`, `overageGracePct`) is configurable per account or via admin override.
