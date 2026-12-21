/**
 * OriginZero Model Intelligence — Phase 8 Data Freshness & Drift Intelligence Engine.
 *
 * Performs read-only cross-phase inspection across:
 *   - Temporal Intelligence (`temporal_monitors`, `temporal_changes`)
 *   - Universal Connectors (`mi_connectors`, `mi_connector_sync_jobs`, `mi_connector_resources`)
 *   - Extraction (`mi_extractions`)
 *   - Knowledge Spaces & Governance (`mi_space_documents`, `mi_access_audit`, `mi_governance_decisions`)
 *   - Hybrid Retrieval & Indexing (`mi_chunks`, `mi_chunk_embeddings`, `mi_evidence_records`)
 *   - Datasets (`mi_dataset_records`)
 */
import type {ObservabilityStore} from './observabilityStore.ts';
import type {DriftFinding, DriftReportRecord} from './types.ts';

export class FreshnessDriftEngine {
  private readonly store: ObservabilityStore;

  constructor(store: ObservabilityStore) {
    this.store = store;
  }

  async analyzeTenant(input: {
    tenantId: string;
    projectId?: string | null;
    scopeType?: DriftReportRecord['scopeType'];
    scopeId?: string | null;
    staleThresholdHours?: number;
    saveReport?: boolean;
  }): Promise<DriftReportRecord> {
    const staleHours = Math.max(1, input.staleThresholdHours ?? 24);
    const staleCutoffIso = new Date(Date.now() - staleHours * 3600_000).toISOString();
    const findings: DriftFinding[] = [];

    let staleResourcesCount = 0;
    let failedSyncsCount = 0;
    let extractionFailuresCount = 0;
    let emptyDocsCount = 0;
    let outdatedChunksCount = 0;
    let missingEmbeddingsCount = 0;
    let brokenEvidenceCount = 0;
    let revokedAccessCount = 0;
    let trainingBlockedCount = 0;

    // ── A. Source Freshness (Connectors + Temporal Intelligence) ─────────────
    if (await this.store.tableExists('mi_connectors')) {
      const connectors = await this.store.queryAll(
        `SELECT connector_id, display_name, provider, status, last_sync_at, last_sync_status, sync_interval_seconds
         FROM mi_connectors WHERE tenant_id = ?`,
        [input.tenantId]
      );
      for (const c of connectors) {
        if (c.status === 'failed' || c.last_sync_status === 'failed' || c.last_sync_status === 'dead_letter') {
          failedSyncsCount += 1;
          findings.push({
            category: 'source_freshness',
            severity: 'critical',
            code: 'CONNECTOR_SYNC_FAILED',
            title: `Connector "${String(c.display_name)}" sync failed`,
            description: `Connector (${String(c.provider)}) reported status=${String(c.status)} / last_sync=${String(c.last_sync_status)}.`,
            resourceType: 'connector',
            resourceId: String(c.connector_id),
          });
        } else if (
          c.status === 'connected' &&
          (!c.last_sync_at || String(c.last_sync_at) < staleCutoffIso)
        ) {
          staleResourcesCount += 1;
          findings.push({
            category: 'source_freshness',
            severity: 'warning',
            code: 'CONNECTOR_STALE_SYNC',
            title: `Connector "${String(c.display_name)}" exceeds ${staleHours}h freshness SLA`,
            description: c.last_sync_at
              ? `Last successful sync was at ${String(c.last_sync_at)}.`
              : 'Connector has never completed a sync.',
            resourceType: 'connector',
            resourceId: String(c.connector_id),
            measuredValue: c.last_sync_at ? String(c.last_sync_at) : 'never',
          });
        }
      }
    }

    if (await this.store.tableExists('mi_connector_resources')) {
      const staleRes = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_connector_resources
         WHERE tenant_id = ? AND sync_status = 'active'
           AND source_modified_at IS NOT NULL AND last_imported_at IS NOT NULL
           AND source_modified_at > last_imported_at`,
        [input.tenantId]
      );
      const staleImported = Number(staleRes?.cnt ?? 0);
      if (staleImported > 0) {
        staleResourcesCount += staleImported;
        findings.push({
          category: 'source_freshness',
          severity: 'warning',
          code: 'SOURCE_AHEAD_OF_IMPORT',
          title: `${staleImported} external resource(s) modified after last import`,
          description: 'External source modification timestamps exceed last imported timestamp in OriginZero.',
          resourceType: 'connector_resources',
          resourceId: input.tenantId,
          measuredValue: staleImported,
        });
      }
    }

    if (await this.store.tableExists('temporal_monitors')) {
      const failingMonitors = await this.store.queryAll(
        `SELECT monitor_id, canonical_url, consecutive_failures, last_error
         FROM temporal_monitors WHERE tenant_id = ? AND consecutive_failures > 0`,
        [input.tenantId]
      );
      for (const m of failingMonitors) {
        failedSyncsCount += 1;
        findings.push({
          category: 'source_freshness',
          severity: Number(m.consecutive_failures) >= 3 ? 'critical' : 'warning',
          code: 'TEMPORAL_MONITOR_FAILING',
          title: `Temporal monitor failing (${Number(m.consecutive_failures)}x)`,
          description: `URL monitor ${String(m.canonical_url)} failed: ${String(m.last_error ?? 'unknown error')}`,
          resourceType: 'temporal_monitor',
          resourceId: String(m.monitor_id),
          measuredValue: Number(m.consecutive_failures),
        });
      }
    }

    if (await this.store.tableExists('temporal_changes')) {
      const recentChanges = await this.store.queryAll(
        `SELECT change_id, canonical_url, severity, change_type, detected_at
         FROM temporal_changes WHERE tenant_id = ? AND detected_at >= ? ORDER BY detected_at DESC LIMIT 10`,
        [input.tenantId, staleCutoffIso]
      );
      for (const ch of recentChanges) {
        if (ch.severity === 'high' || ch.severity === 'critical') {
          findings.push({
            category: 'source_freshness',
            severity: 'warning',
            code: 'TEMPORAL_HIGH_SEVERITY_CHANGE',
            title: `Significant web source change detected (${String(ch.change_type)})`,
            description: `Temporal change on ${String(ch.canonical_url)} at ${String(ch.detected_at)} may require Knowledge Space re-ingestion.`,
            resourceType: 'temporal_change',
            resourceId: String(ch.change_id),
          });
        }
      }
    }

    // ── B. Data Quality (Extraction Failures, Empty Docs, Duplicates) ────────
    if (await this.store.tableExists('mi_extractions')) {
      const failedExtractions = await this.store.queryAll(
        `SELECT extraction_id, artifact_id, error_message
         FROM mi_extractions WHERE tenant_id = ? AND status = 'failed'`,
        [input.tenantId]
      );
      extractionFailuresCount = failedExtractions.length;
      for (const fe of failedExtractions.slice(0, 10)) {
        findings.push({
          category: 'data_quality',
          severity: 'critical',
          code: 'EXTRACTION_FAILED',
          title: `Document extraction failed for artifact ${String(fe.artifact_id)}`,
          description: String(fe.error_message ?? 'Extraction parser returned an error.'),
          resourceType: 'extraction',
          resourceId: String(fe.extraction_id),
        });
      }

      const emptyRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_extractions
         WHERE tenant_id = ? AND status = 'completed' AND block_count = 0`,
        [input.tenantId]
      );
      emptyDocsCount = Number(emptyRow?.cnt ?? 0);
      if (emptyDocsCount > 0) {
        findings.push({
          category: 'data_quality',
          severity: 'warning',
          code: 'EMPTY_EXTRACTED_DOCUMENTS',
          title: `${emptyDocsCount} completed extraction(s) produced zero content blocks`,
          description: 'Documents completed extraction without readable text blocks.',
          resourceType: 'extraction',
          resourceId: input.tenantId,
          measuredValue: emptyDocsCount,
        });
      }
    }

    if (await this.store.tableExists('mi_raw_artifacts')) {
      const dupRow = await this.store.queryOne(
        `SELECT COUNT(*) AS dup_groups FROM (
           SELECT sha256 FROM mi_artifact_versions WHERE tenant_id = ? GROUP BY sha256 HAVING COUNT(*) > 1
         ) t`,
        [input.tenantId]
      );
      const dupCount = Number(dupRow?.dup_groups ?? 0);
      if (dupCount > 0) {
        findings.push({
          category: 'data_quality',
          severity: 'info',
          code: 'DUPLICATE_ARTIFACT_CONTENT',
          title: `${dupCount} duplicate content hash group(s) detected across artifact versions`,
          description: 'Multiple Raw Vault artifact versions share identical SHA-256 content hashes.',
          resourceType: 'vault',
          resourceId: input.tenantId,
          measuredValue: dupCount,
        });
      }
    }

    // ── C. Knowledge Quality (Outdated Chunks, Missing Embeddings, Evidence) ─
    if (await this.store.tableExists('mi_chunks')) {
      const outdatedRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_chunks c
         JOIN mi_raw_artifacts a ON a.artifact_id = c.artifact_id
         WHERE c.tenant_id = ? AND c.is_active = 1 AND c.document_version < a.latest_version_number`,
        [input.tenantId]
      );
      outdatedChunksCount = Number(outdatedRow?.cnt ?? 0);
      if (outdatedChunksCount > 0) {
        findings.push({
          category: 'knowledge_quality',
          severity: 'warning',
          code: 'OUTDATED_ACTIVE_CHUNKS',
          title: `${outdatedChunksCount} active chunk(s) belong to superseded artifact versions`,
          description: 'Re-indexing is recommended so retrieval operates on the newest document versions.',
          resourceType: 'chunks',
          resourceId: input.tenantId,
          measuredValue: outdatedChunksCount,
        });
      }

      if (await this.store.tableExists('mi_chunk_embeddings')) {
        const activeChunksRow = await this.store.queryOne(
          `SELECT COUNT(*) AS cnt FROM mi_chunks WHERE tenant_id = ? AND is_active = 1`,
          [input.tenantId]
        );
        const embeddedRow = await this.store.queryOne(
          `SELECT COUNT(DISTINCT e.chunk_id) AS cnt FROM mi_chunk_embeddings e
           JOIN mi_chunks c ON c.chunk_id = e.chunk_id
           WHERE c.tenant_id = ? AND c.is_active = 1 AND e.status = 'completed'`,
          [input.tenantId]
        );
        const activeTotal = Number(activeChunksRow?.cnt ?? 0);
        const embeddedTotal = Number(embeddedRow?.cnt ?? 0);
        if (activeTotal > embeddedTotal && embeddedTotal > 0) {
          missingEmbeddingsCount = activeTotal - embeddedTotal;
          findings.push({
            category: 'knowledge_quality',
            severity: 'warning',
            code: 'MISSING_CHUNK_EMBEDDINGS',
            title: `${missingEmbeddingsCount} active chunk(s) lack completed vector embeddings`,
            description: 'Semantic vector search coverage is incomplete until indexing finishes embedding remaining chunks.',
            resourceType: 'embeddings',
            resourceId: input.tenantId,
            measuredValue: missingEmbeddingsCount,
          });
        }
      }
    }

    if (await this.store.tableExists('mi_evidence_records') && (await this.store.tableExists('mi_chunks'))) {
      const brokenEvRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_evidence_records ev
         LEFT JOIN mi_chunks c ON c.chunk_id = ev.chunk_id
         WHERE ev.tenant_id = ? AND (c.chunk_id IS NULL OR c.is_active = 0)`,
        [input.tenantId]
      );
      brokenEvidenceCount = Number(brokenEvRow?.cnt ?? 0);
      if (brokenEvidenceCount > 0) {
        findings.push({
          category: 'knowledge_quality',
          severity: 'warning',
          code: 'SUPERSEDED_EVIDENCE_REFS',
          title: `${brokenEvidenceCount} evidence record(s) reference inactive or removed chunks`,
          description: 'Historical citations point to older chunk versions.',
          resourceType: 'evidence',
          resourceId: input.tenantId,
          measuredValue: brokenEvidenceCount,
        });
      }
    }

    // ── D. Governance Drift (Permissions, Training Blocked, Dataset Invalidation) ─
    if (await this.store.tableExists('mi_space_documents')) {
      const tbRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_space_documents WHERE tenant_id = ? AND is_training_blocked = 1`,
        [input.tenantId]
      );
      trainingBlockedCount = Number(tbRow?.cnt ?? 0);

      const exRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_space_documents WHERE tenant_id = ? AND governance_state = 'EXCLUDED'`,
        [input.tenantId]
      );
      const excludedCount = Number(exRow?.cnt ?? 0);

      if (await this.store.tableExists('mi_access_audit')) {
        const deniedRow = await this.store.queryOne(
          `SELECT COUNT(*) AS cnt FROM mi_access_audit WHERE tenant_id = ? AND LOWER(decision) IN ('denied', 'deny') AND created_at >= ?`,
          [input.tenantId, staleCutoffIso]
        );
        revokedAccessCount = Number(deniedRow?.cnt ?? 0);
        if (revokedAccessCount > 0) {
          findings.push({
            category: 'governance',
            severity: 'info',
            code: 'RECENT_ACCESS_DENIALS',
            title: `${revokedAccessCount} governance access denial(s) recorded in the last ${staleHours}h`,
            description: 'Permissions enforcement blocked unauthorized or revoked space/document retrieval.',
            resourceType: 'governance',
            resourceId: input.tenantId,
            measuredValue: revokedAccessCount,
          });
        }
      }

      if (await this.store.tableExists('mi_dataset_records')) {
        const datasetsInvalidated = await this.store.queryOne(
          `SELECT COUNT(*) AS cnt FROM mi_dataset_records dr
           WHERE dr.tenant_id = ? AND dr.validation_status = 'approved'
             AND EXISTS (
               SELECT 1 FROM mi_space_documents sd
               WHERE sd.tenant_id = dr.tenant_id
                 AND (sd.is_training_blocked = 1 OR sd.governance_state = 'EXCLUDED')
                 AND dr.source_metadata_json LIKE '%' || sd.artifact_version_id || '%'
             )`,
          [input.tenantId]
        );
        const invalidCount = Number(datasetsInvalidated?.cnt ?? 0);
        if (invalidCount > 0) {
          findings.push({
            category: 'governance',
            severity: 'critical',
            code: 'DATASET_INVALIDATION_REQUIRED',
            title: `${invalidCount} approved dataset record(s) reference newly restricted or training-blocked documents`,
            description: 'Dataset versions should be regenerated to honor updated Space governance restrictions.',
            resourceType: 'datasets',
            resourceId: input.tenantId,
            measuredValue: invalidCount,
          });
        }
      }

      if (excludedCount > 0 || trainingBlockedCount > 0) {
        findings.push({
          category: 'governance',
          severity: 'info',
          code: 'GOVERNANCE_POSTURE_SUMMARY',
          title: `Governance policies active (${trainingBlockedCount} training-blocked, ${excludedCount} excluded)`,
          description: 'Restricted documents are enforced at retrieval and dataset generation boundaries.',
          resourceType: 'spaces',
          resourceId: input.tenantId,
        });
      }
    }

    // Compute normalized 0-100 health scores from real measured issue counts
    const freshnessScore = Math.max(0, 100 - failedSyncsCount * 25 - staleResourcesCount * 10);
    const qualityScore = Math.max(0, 100 - extractionFailuresCount * 25 - emptyDocsCount * 10);
    const knowledgeScore = Math.max(
      0,
      100 - outdatedChunksCount * 5 - missingEmbeddingsCount * 5 - brokenEvidenceCount * 5
    );
    const hasCriticalGov = findings.some((f) => f.category === 'governance' && f.severity === 'critical');
    const governanceScore = hasCriticalGov ? 60 : 100;

    const hasCritical = findings.some((f) => f.severity === 'critical');
    const hasWarning = findings.some((f) => f.severity === 'warning');
    const status: DriftReportRecord['status'] = hasCritical ? 'critical' : hasWarning ? 'warning' : 'healthy';

    if (input.saveReport !== false) {
      return this.store.saveDriftReport({
        tenantId: input.tenantId,
        projectId: input.projectId ?? null,
        scopeType: input.scopeType ?? 'tenant',
        scopeId: input.scopeId ?? input.tenantId,
        status,
        freshnessScore,
        qualityScore,
        knowledgeScore,
        governanceScore,
        staleResourcesCount,
        failedSyncsCount,
        extractionFailuresCount,
        emptyDocsCount,
        outdatedChunksCount,
        missingEmbeddingsCount,
        brokenEvidenceCount,
        revokedAccessCount,
        trainingBlockedCount,
        findings,
      });
    }

    return {
      driftId: 'ephemeral',
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      scopeType: input.scopeType ?? 'tenant',
      scopeId: input.scopeId ?? input.tenantId,
      status,
      freshnessScore,
      qualityScore,
      knowledgeScore,
      governanceScore,
      staleResourcesCount,
      failedSyncsCount,
      extractionFailuresCount,
      emptyDocsCount,
      outdatedChunksCount,
      missingEmbeddingsCount,
      brokenEvidenceCount,
      revokedAccessCount,
      trainingBlockedCount,
      findings,
      createdAt: new Date().toISOString(),
    };
  }
}
