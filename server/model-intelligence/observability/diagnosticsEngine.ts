/**
 * OriginZero Model Intelligence — Phase 8 Automated Root-Cause Diagnostics Engine.
 *
 * Deterministic rule-based diagnostic engine that investigates drops in quality,
 * threshold breaches, latency spikes, and failures across actual stored telemetry.
 * Never fabricates causes or speculates without supporting telemetry evidence.
 */
import type {ObservabilityStore} from './observabilityStore.ts';
import type {DiagnosticReportRecord, SupportingEvidenceItem} from './types.ts';

export interface DiagnosticInput {
  tenantId: string;
  projectId?: string | null;
  alertId?: string | null;
  evalRunId?: string | null;
  traceId?: string | null;
  problemSummary?: string;
  lookbackHours?: number;
}

export class DiagnosticsEngine {
  private readonly store: ObservabilityStore;

  constructor(store: ObservabilityStore) {
    this.store = store;
  }

  async diagnose(input: DiagnosticInput): Promise<DiagnosticReportRecord> {
    const lookbackHours = Math.max(1, input.lookbackHours ?? 48);
    const sinceIso = new Date(Date.now() - lookbackHours * 3600_000).toISOString();

    const matchedRules: string[] = [];
    const evidence: SupportingEvidenceItem[] = [];
    const causes: Array<{
      component: string;
      cause: string;
      action: string;
      confidence: 'high' | 'medium' | 'low';
      priority: number;
    }> = [];

    // 1. Check Connector sync failures
    if (await this.store.tableExists('mi_connector_sync_jobs')) {
      const failedJobs = await this.store.queryAll(
        `SELECT j.job_id, j.connector_id, j.status, j.error_summary, j.created_at, c.display_name, c.provider
         FROM mi_connector_sync_jobs j
         JOIN mi_connectors c ON c.connector_id = j.connector_id
         WHERE j.tenant_id = ? AND j.status IN ('failed', 'dead_letter') AND j.created_at >= ?
         ORDER BY j.created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (failedJobs.length > 0) {
        matchedRules.push('RULE_CONNECTOR_SYNC_FAILURE');
        const first = failedJobs[0];
        evidence.push({
          source: 'mi_connector_sync_jobs',
          recordId: String(first.job_id),
          summary: `Connector "${String(first.display_name)}" (${String(first.provider)}) failed sync: ${String(first.error_summary ?? first.status)}`,
          timestamp: String(first.created_at),
        });
        causes.push({
          component: 'connectors',
          cause: `Connector "${String(first.display_name)}" stopped synchronizing (${String(first.error_summary ?? first.status)}).`,
          action: 'Verify connector credentials/OAuth tokens and trigger a manual sync from Connectors.',
          confidence: 'high',
          priority: 10,
        });
      }
    }

    // 2. Check Extraction failures
    if (await this.store.tableExists('mi_extractions')) {
      const failedExt = await this.store.queryAll(
        `SELECT extraction_id, artifact_id, error_message, created_at
         FROM mi_extractions WHERE tenant_id = ? AND status = 'failed' AND created_at >= ?
         ORDER BY created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (failedExt.length > 0) {
        matchedRules.push('RULE_EXTRACTION_FAILURE');
        const fe = failedExt[0];
        evidence.push({
          source: 'mi_extractions',
          recordId: String(fe.extraction_id),
          summary: `Extraction failed for artifact ${String(fe.artifact_id)}: ${String(fe.error_message ?? 'parser failure')}`,
          timestamp: String(fe.created_at),
        });
        causes.push({
          component: 'extraction',
          cause: `${failedExt.length} document extraction(s) failed in the last ${lookbackHours}h.`,
          action: 'Inspect malformed source artifacts in Raw Vault and re-run extraction.',
          confidence: 'high',
          priority: 9,
        });
      }
    }

    // 3. Check Embedding / Indexing failures
    if (await this.store.tableExists('mi_indexing_jobs')) {
      const failedIdx = await this.store.queryAll(
        `SELECT job_id, artifact_id, embeddings_failed, error_message, created_at
         FROM mi_indexing_jobs
         WHERE tenant_id = ? AND (status = 'failed' OR embeddings_failed > 0) AND created_at >= ?
         ORDER BY created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (failedIdx.length > 0) {
        matchedRules.push('RULE_EMBEDDING_OR_INDEXING_FAILURE');
        const ix = failedIdx[0];
        evidence.push({
          source: 'mi_indexing_jobs',
          recordId: String(ix.job_id),
          summary: `Indexing job failed or skipped embeddings (embeddings_failed=${Number(ix.embeddings_failed ?? 0)}): ${String(ix.error_message ?? 'partial embedding failure')}`,
          timestamp: String(ix.created_at),
        });
        causes.push({
          component: 'indexing',
          cause: `Knowledge indexing or embedding generation failed for ${failedIdx.length} artifact(s).`,
          action: 'Verify embedding provider configuration and retry indexing on affected artifacts.',
          confidence: 'high',
          priority: 8,
        });
      }
    }

    // 4. Check Governance restrictions / denials
    if (await this.store.tableExists('mi_governance_decisions')) {
      const govChanges = await this.store.queryAll(
        `SELECT decision_id, space_id, inclusion_state, is_training_blocked, reason, created_at
         FROM mi_governance_decisions
         WHERE tenant_id = ? AND (inclusion_state = 'EXCLUDED' OR is_training_blocked = 1) AND created_at >= ?
         ORDER BY created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (govChanges.length > 0) {
        matchedRules.push('RULE_GOVERNANCE_RESTRICTION_CHANGE');
        const g = govChanges[0];
        evidence.push({
          source: 'mi_governance_decisions',
          recordId: String(g.decision_id),
          summary: `Governance restriction applied (state=${String(g.inclusion_state)}, training_blocked=${Number(g.is_training_blocked)}): ${String(g.reason ?? 'policy update')}`,
          timestamp: String(g.created_at),
        });
        causes.push({
          component: 'spaces_governance',
          cause: 'New EXCLUDED or TRAINING_BLOCKED governance restrictions reduced accessible evidence or invalidated dataset assumptions.',
          action: 'Review Knowledge Space governance policies and regenerate affected datasets if necessary.',
          confidence: 'medium',
          priority: 7,
        });
      }
    }

    // 5. Check Retrieval empty / degraded lexical runs
    if (await this.store.tableExists('mi_retrieval_runs')) {
      const retIssues = await this.store.queryAll(
        `SELECT retrieval_id, mode_requested, mode_used, result_count, degraded_to_lexical, created_at
         FROM mi_retrieval_runs
         WHERE tenant_id = ? AND (result_count = 0 OR degraded_to_lexical = 1) AND created_at >= ?
         ORDER BY created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (retIssues.length > 0) {
        matchedRules.push('RULE_RETRIEVAL_INSUFFICIENT_OR_DEGRADED');
        const ri = retIssues[0];
        evidence.push({
          source: 'mi_retrieval_runs',
          recordId: String(ri.retrieval_id),
          summary: `Retrieval returned ${Number(ri.result_count)} hit(s) (requested=${String(ri.mode_requested)}, used=${String(ri.mode_used)}, degraded=${Number(ri.degraded_to_lexical)})`,
          timestamp: String(ri.created_at),
        });
        causes.push({
          component: 'retrieval',
          cause: Number(ri.degraded_to_lexical) === 1
            ? 'Semantic retrieval degraded to lexical-only fallback due to missing embeddings or embedding provider unavailability.'
            : 'Hybrid retrieval returned zero authorized evidence hits for recent queries.',
          action: Number(ri.degraded_to_lexical) === 1
            ? 'Verify embedding provider connectivity and ensure chunks have completed embeddings.'
            : 'Check Knowledge Space document membership, chunking boundaries, and space assignments in AI Workspace.',
          confidence: 'high',
          priority: 8,
        });
      }
    }

    // 6. Check Source Document Changes (Temporal Intelligence)
    if (await this.store.tableExists('temporal_changes')) {
      const tChanges = await this.store.queryAll(
        `SELECT change_id, canonical_url, change_type, severity, detected_at
         FROM temporal_changes WHERE tenant_id = ? AND detected_at >= ?
         ORDER BY detected_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (tChanges.length > 0) {
        matchedRules.push('RULE_SOURCE_DOCUMENT_CHANGED');
        const tc = tChanges[0];
        evidence.push({
          source: 'temporal_changes',
          recordId: String(tc.change_id),
          summary: `Source ${String(tc.canonical_url)} recorded ${String(tc.change_type)} (${String(tc.severity)} severity)`,
          timestamp: String(tc.detected_at),
        });
        causes.push({
          component: 'temporal_sources',
          cause: 'Monitored source documents changed recently, potentially outdating previously indexed knowledge or evaluation expectations.',
          action: 'Re-ingest updated web snapshots into Raw Vault and refresh evaluation benchmark datasets.',
          confidence: 'medium',
          priority: 5,
        });
      }
    }

    // 7. Check Prompt / Workspace configuration changes
    if (await this.store.tableExists('mi_model_audit')) {
      const wsChanges = await this.store.queryAll(
        `SELECT audit_id, resource_id, action, created_at
         FROM mi_model_audit
         WHERE tenant_id = ? AND resource_type = 'workspace' AND action = 'workspace_updated' AND created_at >= ?
         ORDER BY created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (wsChanges.length > 0) {
        matchedRules.push('RULE_WORKSPACE_PROMPT_OR_CONFIG_CHANGE');
        const wc = wsChanges[0];
        evidence.push({
          source: 'mi_model_audit',
          recordId: String(wc.audit_id),
          summary: `Workspace ${String(wc.resource_id)} configuration updated.`,
          timestamp: String(wc.created_at),
        });
        causes.push({
          component: 'ai_workspace',
          cause: 'Recent AI Workspace prompt, behavior mode, or retrieval configuration change altered response characteristics.',
          action: 'Compare current workspace behaviorConfig/retrievalConfig against the previous working baseline.',
          confidence: 'medium',
          priority: 6,
        });
      }
    }

    // 8. Check BYOM Model provider errors or high latency
    if (await this.store.tableExists('mi_model_usage')) {
      const modelErrs = await this.store.queryAll(
        `SELECT usage_id, provider, model_name, error_code, total_latency_ms, created_at
         FROM mi_model_usage
         WHERE tenant_id = ? AND (error_code IS NOT NULL OR total_latency_ms > 5000) AND created_at >= ?
         ORDER BY created_at DESC LIMIT 5`,
        [input.tenantId, sinceIso]
      );
      if (modelErrs.length > 0) {
        matchedRules.push('RULE_MODEL_PROVIDER_ERRORS_OR_LATENCY');
        const me = modelErrs[0];
        evidence.push({
          source: 'mi_model_usage',
          recordId: String(me.usage_id),
          summary: `Model ${String(me.provider)}/${String(me.model_name)} recorded error=${String(me.error_code ?? 'none')}, latency=${Number(me.total_latency_ms)}ms`,
          timestamp: String(me.created_at),
        });
        causes.push({
          component: 'byom_models',
          cause: me.error_code
            ? `Model provider "${String(me.provider)}" returned errors (${String(me.error_code)}).`
            : `Model inference latency elevated (${Number(me.total_latency_ms)}ms).`,
          action: 'Test BYOM endpoint connectivity, check provider rate limits/quotas, or evaluate a fallback model.',
          confidence: 'high',
          priority: 9,
        });
      }
    }

    // 9. Also check failed observability traces directly
    const traceErrs = await this.store.queryAll(
      `SELECT trace_id, operation_type, error_category, error_message, created_at
       FROM mi_observability_traces
       WHERE tenant_id = ? AND status = 'error' AND created_at >= ?
       ORDER BY created_at DESC LIMIT 5`,
      [input.tenantId, sinceIso]
    );
    if (traceErrs.length > 0 && causes.length === 0) {
      matchedRules.push('RULE_TRACE_ERROR_PATTERN');
      const te = traceErrs[0];
      evidence.push({
        source: 'mi_observability_traces',
        recordId: String(te.trace_id),
        summary: `Trace ${String(te.operation_type)} failed (${String(te.error_category ?? 'error')}): ${String(te.error_message ?? 'unknown')}`,
        timestamp: String(te.created_at),
      });
      causes.push({
        component: String(te.operation_type),
        cause: `Repeated trace failures in ${String(te.operation_type)} (${String(te.error_category ?? 'internal_error')}).`,
        action: 'Inspect correlated trace spans in the ModelOps Trace Explorer.',
        confidence: 'medium',
        priority: 4,
      });
    }

    causes.sort((a, b) => b.priority - a.priority);
    const primary = causes[0];

    return this.store.saveDiagnosticReport({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      alertId: input.alertId ?? null,
      evalRunId: input.evalRunId ?? null,
      traceId: input.traceId ?? null,
      problemSummary:
        input.problemSummary ||
        'Automated root-cause investigation triggered for quality, freshness, or operational anomaly.',
      affectedComponent: primary?.component ?? 'undetermined',
      likelyCause:
        primary?.cause ??
        'No deterministic failure signature was observed in stored telemetry within the inspection window.',
      confidenceLevel: primary?.confidence ?? 'low',
      supportingEvidence: evidence,
      recommendedAction:
        primary?.action ??
        'Continue monitoring or expand the inspection lookback window; no corrective mutation is recommended without confirmed telemetry evidence.',
      deterministicRulesMatched: matchedRules,
    });
  }
}
