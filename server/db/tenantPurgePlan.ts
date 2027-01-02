/**
 * Canonical ordered tenant data deletion plan shared by SQLite and PostgreSQL adapters.
 * Executed inside an ACID transaction during account deletion (DELETE /api/account)
 * in strict bottom-up foreign-key dependency order.
 */

export interface TenantPurgeRule {
  table: string;
  column: 'tenant_id' | 'tenant_scope' | 'org_id';
}

/**
 * Ordered list of tenant-scoped tables (excluding core auth/org tables,
 * vault blobs, ontologies with indirect FK, and benchmark_results which
 * are handled explicitly with exact FK ordering).
 */
export const TENANT_SCOPED_PURGE_RULES: readonly TenantPurgeRule[] = [
  // GIE-07 Acquisition
  {table: 'gie_signals', column: 'tenant_id'},
  {table: 'gie_acquisition_runs', column: 'tenant_id'},

  // GIE-06 Alignment & Promotion
  {table: 'gie_promotion_requests', column: 'tenant_scope'},
  {table: 'gie_alignment_proposals', column: 'tenant_scope'},

  // GIE-05 Verification & Contradictions
  {table: 'gie_verification_reviews', column: 'tenant_scope'},
  {table: 'gie_reasoning_derivations', column: 'tenant_scope'},
  {table: 'gie_contradictions', column: 'tenant_scope'},
  {table: 'gie_claim_assessments', column: 'tenant_scope'},
  {table: 'gie_claim_evidence', column: 'tenant_scope'},
  {table: 'gie_source_assessments', column: 'tenant_scope'},
  {table: 'gie_claim_observations', column: 'tenant_scope'},
  {table: 'gie_claims', column: 'tenant_scope'},

  // GIE-04 Relationships
  {table: 'gid_relationship_review_queue', column: 'tenant_scope'},
  {table: 'gid_relationship_history', column: 'tenant_scope'},
  {table: 'gid_relationship_properties', column: 'tenant_scope'},
  {table: 'gid_relationship_observations', column: 'tenant_scope'},
  {table: 'gid_relationship_evidence', column: 'tenant_scope'},
  {table: 'gid_relationship_assertions', column: 'tenant_scope'},
  {table: 'gid_relationship_candidates', column: 'tenant_scope'},
  {table: 'gid_relationship_mentions', column: 'tenant_scope'},

  // GIE-03 Entity Resolution
  {table: 'gid_entity_review_queue', column: 'tenant_scope'},
  {table: 'gid_entity_identity_history', column: 'tenant_scope'},
  {table: 'gid_entity_merge_events', column: 'tenant_scope'},
  {table: 'gid_entity_resolutions', column: 'tenant_scope'},
  {table: 'gid_entity_mentions', column: 'tenant_scope'},
  {table: 'gid_entity_blocks', column: 'tenant_scope'},
  {table: 'gid_entity_identifiers', column: 'tenant_scope'},
  {table: 'gid_entity_aliases', column: 'tenant_scope'},
  {table: 'gid_entities', column: 'tenant_scope'},

  // GIE-02 Ontology audit & tenant source policies (never global)
  {table: 'gid_ontology_audit_events', column: 'tenant_scope'},
  {table: 'gid_source_policies', column: 'tenant_scope'},

  // Commercial & Billing Ledger
  {table: 'mi_product_analytics_events', column: 'tenant_id'},
  {table: 'mi_billing_adjustments', column: 'tenant_id'},
  {table: 'mi_payment_events', column: 'tenant_id'},
  {table: 'mi_invoices', column: 'tenant_id'},
  {table: 'mi_quota_policies', column: 'tenant_id'},
  {table: 'mi_usage_aggregations', column: 'tenant_id'},
  {table: 'mi_usage_events', column: 'tenant_id'},
  {table: 'mi_subscription_items', column: 'tenant_id'},
  {table: 'mi_subscriptions', column: 'tenant_id'},
  {table: 'mi_billing_accounts', column: 'tenant_id'},

  // Model Studio: Fine-tuning, Distillation, Evals, Datasets
  {table: 'mi_finetune_jobs', column: 'tenant_id'},
  {table: 'distillation_jobs', column: 'tenant_id'},
  {table: 'mi_improvement_recommendations', column: 'tenant_id'},
  {table: 'mi_evaluation_results', column: 'tenant_id'},
  {table: 'mi_evaluation_runs', column: 'tenant_id'},
  {table: 'mi_dataset_records', column: 'tenant_id'},
  {table: 'mi_dataset_versions', column: 'tenant_id'},
  {table: 'mi_datasets', column: 'tenant_id'},

  // ModelOps Observability
  {table: 'mi_drift_reports', column: 'tenant_id'},
  {table: 'mi_alert_events', column: 'tenant_id'},
  {table: 'mi_alerts', column: 'tenant_id'},
  {table: 'mi_diagnostic_reports', column: 'tenant_id'},
  {table: 'mi_monitoring_runs', column: 'tenant_id'},
  {table: 'mi_monitoring_rules', column: 'tenant_id'},
  {table: 'mi_observability_settings', column: 'tenant_id'},
  {table: 'mi_observability_metrics', column: 'tenant_id'},
  {table: 'mi_observability_spans', column: 'tenant_id'},
  {table: 'mi_observability_traces', column: 'tenant_id'},

  // BYOM & Workspaces
  {table: 'mi_model_audit', column: 'tenant_id'},
  {table: 'mi_model_usage', column: 'tenant_id'},
  {table: 'mi_model_configs', column: 'tenant_id'},
  {table: 'mi_model_credentials', column: 'tenant_id'},
  {table: 'mi_workspace_messages', column: 'tenant_id'},
  {table: 'mi_workspace_conversations', column: 'tenant_id'},
  {table: 'mi_workspace_permissions', column: 'tenant_id'},
  {table: 'mi_ai_workspaces', column: 'tenant_id'},

  // Knowledge Spaces & Governance
  {table: 'mi_access_audit', column: 'tenant_id'},
  {table: 'mi_redaction_results', column: 'tenant_id'},
  {table: 'mi_redaction_rules', column: 'tenant_id'},
  {table: 'mi_governance_decisions', column: 'tenant_id'},
  {table: 'mi_governance_policies', column: 'tenant_id'},
  {table: 'mi_resource_permissions', column: 'tenant_id'},
  {table: 'mi_space_documents', column: 'tenant_id'},
  {table: 'mi_knowledge_spaces', column: 'tenant_id'},

  // Universal Connectors
  {table: 'mi_connector_audit', column: 'tenant_id'},
  {table: 'mi_connector_webhook_events', column: 'tenant_id'},
  {table: 'mi_connector_sync_jobs', column: 'tenant_id'},
  {table: 'mi_connector_permissions', column: 'tenant_id'},
  {table: 'mi_connector_checkpoints', column: 'tenant_id'},
  {table: 'mi_connector_resources', column: 'tenant_id'},
  {table: 'mi_connector_oauth_states', column: 'tenant_id'},
  {table: 'mi_connectors', column: 'tenant_id'},
  {table: 'mi_connector_credentials', column: 'tenant_id'},

  // Retrieval, Embeddings, Extraction, Ingestion
  {table: 'mi_retrieval_runs', column: 'tenant_id'},
  {table: 'mi_indexing_jobs', column: 'tenant_id'},
  {table: 'mi_evidence_records', column: 'tenant_id'},
  {table: 'mi_kg_edges', column: 'tenant_id'},
  {table: 'mi_kg_entities', column: 'tenant_id'},
  {table: 'embedding_vectors', column: 'tenant_id'},
  {table: 'mi_chunk_embeddings', column: 'tenant_id'},
  {table: 'mi_chunks', column: 'tenant_id'},
  {table: 'mi_extractions', column: 'tenant_id'},
  {table: 'ingestion_jobs', column: 'tenant_id'},

  // Fact Stream & Temporal Intelligence
  {table: 'fact_deltas', column: 'tenant_id'},
  {table: 'fact_watch_check_logs', column: 'tenant_id'},
  {table: 'fact_watches', column: 'tenant_id'},
  {table: 'temporal_monitor_checks', column: 'tenant_id'},
  {table: 'temporal_changes', column: 'tenant_id'},
  {table: 'temporal_monitors', column: 'tenant_id'},
  {table: 'temporal_snapshots', column: 'tenant_id'},

  // Onboarding, Funnel, Lifecycle, Analytics, Referrals, Memory & SIR
  {table: 'notification_preferences', column: 'tenant_id'},
  {table: 'analytics_events', column: 'tenant_id'},
  {table: 'referral_codes', column: 'tenant_id'},
  {table: 'tenant_onboarding', column: 'tenant_id'},
  {table: 'activation_events', column: 'tenant_id'},
  {table: 'ghost_field_history', column: 'tenant_id'},
  {table: 'ghost_fields', column: 'tenant_id'},
  {table: 'sir_freshness_observations', column: 'tenant_scope'},
  {table: 'sir_path_profiles', column: 'tenant_scope'},
  {table: 'sir_discovery_evidence', column: 'tenant_scope'},
  {table: 'sir_capabilities', column: 'tenant_scope'},
  {table: 'sir_domain_profiles', column: 'tenant_scope'},

  // Core Retrieval Usage & Analytics
  {table: 'usage_statistics', column: 'tenant_id'},
  {table: 'retrieval_history', column: 'tenant_id'},
] as const;

export function expandTenantScopes(orgIds: string[]): string[] {
  const out = new Set<string>();
  for (const id of orgIds) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    out.add(trimmed);
    out.add(`tenant:${trimmed}`);
    out.add(`org:${trimmed}`);
  }
  return Array.from(out);
}

export function normalizeScopes(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const valid = raw
      .map((s) => (typeof s === 'string' ? s.trim().toLowerCase() : ''))
      .filter((s) => s === 'read' || s === 'write' || s === '*');
    return valid.length > 0 ? Array.from(new Set(valid)) : ['read', 'write'];
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return normalizeScopes(parsed);
    } catch {
      return ['read', 'write'];
    }
  }
  return ['read', 'write'];
}
