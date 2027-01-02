# Tenant Issues Runbook

Fast resolution queries for tenant support requests and GDPR erasure.

## 1. "Tenant says data is missing" (Isolation Audit)

Run read-only counts scoped strictly to the tenant's `org_id` (replace `org_xxx`):

```sql
SELECT 'projects' AS resource, COUNT(*) FROM projects WHERE org_id = 'org_xxx'
UNION ALL SELECT 'api_keys', COUNT(*) FROM api_keys WHERE org_id = 'org_xxx'
UNION ALL SELECT 'retrieval_history', COUNT(*) FROM retrieval_history WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'mi_vault_artifacts', COUNT(*) FROM mi_vault_artifacts WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'mi_knowledge_spaces', COUNT(*) FROM mi_knowledge_spaces WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'mi_datasets', COUNT(*) FROM mi_datasets WHERE tenant_id = 'org_xxx';
```

Verify the user is a member of the right org (`organization_memberships WHERE user_id = '...'`), and confirm the console's **Project Scope Filter** isn't hiding rows under another project.

## 2. "Tenant hit rate limit" (Raise Quota / Rate Limit)

```bash
# Check current limits & diagnostics
curl -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" \
  https://<APP_HOST>/api/commercial/admin/diagnostics/org_xxx

# Apply audited quota override
curl -X POST https://<APP_HOST>/api/commercial/admin/quotas/org_xxx/override \
  -H "X-Admin-Key: $ORIGINZERO_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"monthlyRequestLimit":50000,"monthlySpendingLimitCents":20000,"overrideReason":"Approved launch traffic burst"}'
```

Global per-tenant RPM default is controlled via `ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN` (default `120`).

## 3. "Tenant wants data deleted" (GDPR Full Purge)

Preferred path: workspace owner signs in to **Settings → Delete Workspace & Account**, enters their password, and types `DELETE` — this invokes `DELETE /api/account`.

What the atomic purge removes (see `server/db/tenantPurgePlan.ts`):
- Every tenant-scoped row across GIE, Billing/Usage, Model Studio, Connectors, Vault/Extractions/Document Blocks, Spaces, Retrieval, Fact Stream, Temporal, Onboarding, Funnel, Notification Preferences, Analytics Events, Referral Codes, API keys, Projects, Memberships, Sessions, and Audit Logs.
- All unreferenced raw vault blobs on local disk or S3.
- All GHOST cache entries for the deleted workspace.

Verify zero rows remain after purge:
```sql
SELECT 'retrieval_history', COUNT(*) FROM retrieval_history WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'analytics_events', COUNT(*) FROM analytics_events WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'notification_preferences', COUNT(*) FROM notification_preferences WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'referral_codes', COUNT(*) FROM referral_codes WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'tenant_onboarding', COUNT(*) FROM tenant_onboarding WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'mi_knowledge_spaces', COUNT(*) FROM mi_knowledge_spaces WHERE tenant_id = 'org_xxx'
UNION ALL SELECT 'api_keys', COUNT(*) FROM api_keys WHERE org_id = 'org_xxx';
```

Automated proof lives in `tests/lifecycle_analytics_waitlist_gdpr.test.ts` (creates data across every store, runs `DELETE /api/account`, asserts zero rows remain).
