/**
 * OriginZero Global Intelligence Engine (GIE) — Feature Flag Configuration.
 *
 * Strictly opt-in and disabled by default (`ORIGINZERO_GIE_ENABLED=false`) so
 * existing OriginZero production behavior remains unchanged until enabled.
 */

export function isGieEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ORIGINZERO_GIE_ENABLED ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function getGieConfigSummary(env: NodeJS.ProcessEnv = process.env): {
  enabled: boolean;
  phase: 'GIE-05';
  capabilities: string[];
  deferredCapabilities: string[];
} {
  return {
    enabled: isGieEnabled(env),
    phase: 'GIE-05',
    capabilities: [
      'ontology_registry_l1_l2_l3',
      'ontology_versioning_and_rollback',
      'deterministic_schema_and_inheritance_validation',
      'jsonld_turtle_shacl_export',
      'odke_snippet_builder',
      'source_rights_policy_registry',
      'entity_recognition_ontology_backed',
      'entity_identity_model_namespace_qualified_ids',
      'entity_resolution_multistage_explainable',
      'multilingual_normalization_en_ar_fr_ko',
      'controlled_entity_merge_split_and_review_queue',
      'relationship_extraction_evidence_backed',
      'relationship_deduplication_and_syndication_guard',
      'bitemporal_relationship_assertions',
      'bounded_tenant_scoped_graph_traversal',
      'relationship_review_and_contradiction_preservation',
      'claim_verification_pipeline_explainable',
      'contextual_source_reliability_and_independence',
      'contradiction_detection_multi_type',
      'constrained_deterministic_reasoning',
      'knowledge_freshness_policies',
      'verification_human_review_workflow',
    ],
    deferredCapabilities: [
      'pgvector_migration_deferred',
      'ontology_alignment_and_promotion_gie06',
      'global_acquisition_and_signals_gie07',
    ],
  };
}
