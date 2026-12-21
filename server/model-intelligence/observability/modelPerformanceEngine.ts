/**
 * OriginZero Model Intelligence — Phase 8 Model Performance & Cost Intelligence Engine.
 *
 * Aggregates real measured telemetry across:
 *   - mi_model_configs & mi_model_usage (provider-separated tokens, latencies, configured vs unknown cost)
 *   - mi_evaluation_runs (correctness, faithfulness, citation accuracy, pass rates over time)
 *   - mi_workspace_messages (abstention tracking)
 *   - mi_retrieval_runs, mi_indexing_jobs, mi_observability_traces
 */
import type {ObservabilityStore} from './observabilityStore.ts';
import type {
  CostSource,
  ModelOpsDashboardOverview,
  ModelPerformanceSummary,
} from './types.ts';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Math.round(sorted[idx]);
}

export class ModelPerformanceEngine {
  private readonly store: ObservabilityStore;

  constructor(store: ObservabilityStore) {
    this.store = store;
  }

  async getModelPerformance(
    tenantId: string,
    projectId?: string | null
  ): Promise<ModelPerformanceSummary[]> {
    const modelsMap = new Map<string, ModelPerformanceSummary>();
    const latenciesMap = new Map<string, number[]>();

    const hasConfigs = await this.store.tableExists('mi_model_configs');
    const configuredIds = new Map<string, CostSource>();

    if (hasConfigs) {
      const configs = await this.store.queryAll(
        `SELECT model_id, provider, model_name, pricing_json
         FROM mi_model_configs WHERE tenant_id = ?`,
        [tenantId]
      );
      for (const cfg of configs) {
        const pricing = safeJson<{source?: string}>(cfg.pricing_json, {});
        const costSource: CostSource =
          pricing.source === 'customer_configured' ? 'customer_configured' : 'unknown';
        configuredIds.set(String(cfg.model_id), costSource);
        const key = String(cfg.model_id);
        modelsMap.set(key, {
          modelId: key,
          provider: String(cfg.provider),
          modelName: String(cfg.model_name),
          requestVolume: 0,
          successCount: 0,
          errorCount: 0,
          successRatePct: 100,
          errorRatePct: 0,
          avgLatencyMs: 0,
          p95LatencyMs: 0,
          avgRetrievalLatencyMs: 0,
          avgInferenceLatencyMs: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          configuredCostUsd: 0,
          estimatedCostUsd: 0,
          costSource,
          evalRunCount: 0,
          latestPassRatePct: null,
          avgFaithfulness: null,
          avgCitationAccuracy: null,
          abstentionRatePct: null,
          degradationDetected: false,
          degradationReason: null,
        });
        latenciesMap.set(key, []);
      }
    }

    if (await this.store.tableExists('mi_model_usage')) {
      const clauses = ['tenant_id = ?'];
      const params: unknown[] = [tenantId];
      if (projectId) {
        clauses.push('project_id = ?');
        params.push(projectId);
      }
      const usageRows = await this.store.queryAll(
        `SELECT model_id, provider, model_name, input_tokens, output_tokens,
                retrieval_latency_ms, inference_latency_ms, total_latency_ms,
                estimated_cost_usd, error_code
         FROM mi_model_usage WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 5000`,
        params
      );

      const retSums = new Map<string, number>();
      const infSums = new Map<string, number>();

      for (const r of usageRows) {
        const key = r.model_id ? String(r.model_id) : `${String(r.provider)}:${String(r.model_name)}`;
        if (!modelsMap.has(key)) {
          modelsMap.set(key, {
            modelId: r.model_id ? String(r.model_id) : null,
            provider: String(r.provider),
            modelName: String(r.model_name),
            requestVolume: 0,
            successCount: 0,
            errorCount: 0,
            successRatePct: 100,
            errorRatePct: 0,
            avgLatencyMs: 0,
            p95LatencyMs: 0,
            avgRetrievalLatencyMs: 0,
            avgInferenceLatencyMs: 0,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            configuredCostUsd: 0,
            estimatedCostUsd: 0,
            costSource: r.model_id ? (configuredIds.get(String(r.model_id)) ?? 'unknown') : 'unknown',
            evalRunCount: 0,
            latestPassRatePct: null,
            avgFaithfulness: null,
            avgCitationAccuracy: null,
            abstentionRatePct: null,
            degradationDetected: false,
            degradationReason: null,
          });
          latenciesMap.set(key, []);
        }

        const entry = modelsMap.get(key)!;
        entry.requestVolume += 1;
        if (r.error_code) {
          entry.errorCount += 1;
        } else {
          entry.successCount += 1;
        }
        entry.totalInputTokens += Number(r.input_tokens ?? 0);
        entry.totalOutputTokens += Number(r.output_tokens ?? 0);
        const totalLat = Number(r.total_latency_ms ?? 0);
        latenciesMap.get(key)!.push(totalLat);
        retSums.set(key, (retSums.get(key) ?? 0) + Number(r.retrieval_latency_ms ?? 0));
        infSums.set(key, (infSums.get(key) ?? 0) + Number(r.inference_latency_ms ?? 0));

        if (r.estimated_cost_usd !== null && r.estimated_cost_usd !== undefined) {
          const c = Number(r.estimated_cost_usd);
          if (entry.costSource === 'customer_configured') {
            entry.configuredCostUsd = Number((entry.configuredCostUsd + c).toFixed(6));
          } else {
            entry.estimatedCostUsd = Number((entry.estimatedCostUsd + c).toFixed(6));
          }
        }
      }

      for (const [key, entry] of modelsMap.entries()) {
        if (entry.requestVolume > 0) {
          const lats = latenciesMap.get(key)!.sort((a, b) => a - b);
          const sumLat = lats.reduce((acc, v) => acc + v, 0);
          entry.avgLatencyMs = Math.round(sumLat / entry.requestVolume);
          entry.p95LatencyMs = percentile(lats, 0.95);
          entry.avgRetrievalLatencyMs = Math.round((retSums.get(key) ?? 0) / entry.requestVolume);
          entry.avgInferenceLatencyMs = Math.round((infSums.get(key) ?? 0) / entry.requestVolume);
          entry.successRatePct = Math.round((entry.successCount / entry.requestVolume) * 100);
          entry.errorRatePct = Math.round((entry.errorCount / entry.requestVolume) * 100);
          if (entry.errorRatePct >= 20) {
            entry.degradationDetected = true;
            entry.degradationReason = `High error rate (${entry.errorRatePct}%) detected across recent requests.`;
          }
        }
      }
    }

    // Also include evaluation metrics per model
    if (await this.store.tableExists('mi_evaluation_runs')) {
      const evalRows = await this.store.queryAll(
        `SELECT model_id, provider, model_name, metrics_summary_json, total_cost_usd, avg_latency_ms, created_at
         FROM mi_evaluation_runs WHERE tenant_id = ? AND status = 'completed' ORDER BY created_at DESC LIMIT 500`,
        [tenantId]
      );

      const evalsByKey = new Map<string, Array<{passRate: number; faith: number; cit: number}>>();
      for (const er of evalRows) {
        const key = er.model_id && modelsMap.has(String(er.model_id))
          ? String(er.model_id)
          : `${String(er.provider)}:${String(er.model_name)}`;
        if (!modelsMap.has(key)) {
          modelsMap.set(key, {
            modelId: er.model_id ? String(er.model_id) : null,
            provider: String(er.provider),
            modelName: String(er.model_name),
            requestVolume: 0,
            successCount: 0,
            errorCount: 0,
            successRatePct: 100,
            errorRatePct: 0,
            avgLatencyMs: Math.round(Number(er.avg_latency_ms ?? 0)),
            p95LatencyMs: Math.round(Number(er.avg_latency_ms ?? 0)),
            avgRetrievalLatencyMs: 0,
            avgInferenceLatencyMs: Math.round(Number(er.avg_latency_ms ?? 0)),
            totalInputTokens: 0,
            totalOutputTokens: 0,
            configuredCostUsd: 0,
            estimatedCostUsd: 0,
            costSource: 'estimated',
            evalRunCount: 0,
            latestPassRatePct: null,
            avgFaithfulness: null,
            avgCitationAccuracy: null,
            abstentionRatePct: null,
            degradationDetected: false,
            degradationReason: null,
          });
        }
        const summary = safeJson<Record<string, number>>(er.metrics_summary_json, {});
        const list = evalsByKey.get(key) ?? [];
        list.push({
          passRate: Number(summary.passRatePct ?? 0),
          faith: Number(summary.avgFaithfulness ?? 0),
          cit: Number(summary.avgCitationAccuracy ?? 0),
        });
        evalsByKey.set(key, list);
      }

      for (const [key, list] of evalsByKey.entries()) {
        const entry = modelsMap.get(key)!;
        entry.evalRunCount = list.length;
        entry.latestPassRatePct = list[0].passRate;
        entry.avgFaithfulness = Math.round(list.reduce((s, x) => s + x.faith, 0) / list.length);
        entry.avgCitationAccuracy = Math.round(list.reduce((s, x) => s + x.cit, 0) / list.length);
        if (list.length >= 2 && list[0].passRate < list[1].passRate - 15) {
          entry.degradationDetected = true;
          entry.degradationReason = `Evaluation pass rate dropped from ${list[1].passRate}% to ${list[0].passRate}%.`;
        }
      }
    }

    // Check abstention rate from workspace messages if available
    if (await this.store.tableExists('mi_workspace_messages')) {
      const totalMsgsRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt,
                SUM(CASE WHEN confidence_json LIKE '%"insufficient"%' THEN 1 ELSE 0 END) AS abstained
         FROM mi_workspace_messages WHERE tenant_id = ? AND role = 'assistant'`,
        [tenantId]
      );
      const totalMsgs = Number(totalMsgsRow?.cnt ?? 0);
      const abstained = Number(totalMsgsRow?.abstained ?? 0);
      if (totalMsgs > 0) {
        const absPct = Math.round((abstained / totalMsgs) * 100);
        for (const m of modelsMap.values()) {
          m.abstentionRatePct = absPct;
        }
      }
    }

    return Array.from(modelsMap.values());
  }

  async getDashboardOverview(
    tenantId: string,
    projectId?: string | null
  ): Promise<ModelOpsDashboardOverview> {
    const now = new Date();
    const dayAgoIso = new Date(now.getTime() - 86_400_000).toISOString();

    const openAlerts = await this.store.listAlerts(tenantId, {status: 'open', projectId, limit: 200});
    const openAlertsCritical = openAlerts.filter((a) => a.severity === 'critical').length;
    const openAlertsWarning = openAlerts.filter((a) => a.severity === 'warning').length;

    const tracesStats = await this.store.queryOne(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errs,
              AVG(duration_ms) AS avg_lat
       FROM mi_observability_traces WHERE tenant_id = ? AND created_at >= ?`,
      [tenantId, dayAgoIso]
    );
    const totalTraces24h = Number(tracesStats?.total ?? 0);
    const traceErrs = Number(tracesStats?.errs ?? 0);
    const traceErrorRatePct = totalTraces24h > 0 ? Math.round((traceErrs / totalTraces24h) * 100) : 0;
    const avgPipelineLatencyMs = Math.round(Number(tracesStats?.avg_lat ?? 0));

    // Connectors
    let connectorsTotal = 0;
    let connectorsConnected = 0;
    let connectorsFailed = 0;
    let connectorsStale = 0;
    let recentJobs: ModelOpsDashboardOverview['connectors']['recentJobs'] = [];

    if (await this.store.tableExists('mi_connectors')) {
      const connRows = await this.store.queryAll(
        `SELECT status, last_sync_at, last_sync_status FROM mi_connectors WHERE tenant_id = ?`,
        [tenantId]
      );
      connectorsTotal = connRows.length;
      for (const c of connRows) {
        if (c.status === 'connected') connectorsConnected += 1;
        if (c.status === 'failed' || c.last_sync_status === 'failed' || c.last_sync_status === 'dead_letter') {
          connectorsFailed += 1;
        } else if (c.status === 'connected' && (!c.last_sync_at || String(c.last_sync_at) < dayAgoIso)) {
          connectorsStale += 1;
        }
      }
      if (await this.store.tableExists('mi_connector_sync_jobs')) {
        const jobRows = await this.store.queryAll(
          `SELECT job_id, connector_id, status, failed_count, completed_at
           FROM mi_connector_sync_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 10`,
          [tenantId]
        );
        recentJobs = jobRows.map((j) => ({
          jobId: String(j.job_id),
          connectorId: String(j.connector_id),
          status: String(j.status),
          failedCount: Number(j.failed_count ?? 0),
          completedAt: j.completed_at ? String(j.completed_at) : null,
        }));
      }
    }

    // Retrieval Health
    let retTotal = 0;
    let retHits = 0;
    let retDegraded = 0;
    let retAvgLat = 0;
    let totalChunks = 0;
    let activeChunks = 0;
    let missingEmbeddingsCount = 0;
    let totalEvidenceRecords = 0;
    let embeddingCostUsd = 0;

    if (await this.store.tableExists('mi_retrieval_runs')) {
      const retRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt,
                SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) AS hits,
                SUM(CASE WHEN degraded_to_lexical = 1 THEN 1 ELSE 0 END) AS deg,
                AVG(latency_ms) AS avg_lat
         FROM mi_retrieval_runs WHERE tenant_id = ?`,
        [tenantId]
      );
      retTotal = Number(retRow?.cnt ?? 0);
      retHits = Number(retRow?.hits ?? 0);
      retDegraded = Number(retRow?.deg ?? 0);
      retAvgLat = Math.round(Number(retRow?.avg_lat ?? 0));
    }

    if (await this.store.tableExists('mi_chunks')) {
      const cRow = await this.store.queryOne(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active
         FROM mi_chunks WHERE tenant_id = ?`,
        [tenantId]
      );
      totalChunks = Number(cRow?.total ?? 0);
      activeChunks = Number(cRow?.active ?? 0);

      if (await this.store.tableExists('mi_chunk_embeddings')) {
        const embRow = await this.store.queryOne(
          `SELECT COUNT(DISTINCT e.chunk_id) AS cnt, SUM(e.estimated_cost_usd) AS cost
           FROM mi_chunk_embeddings e WHERE e.tenant_id = ? AND e.status = 'completed'`,
          [tenantId]
        );
        const embCompleted = Number(embRow?.cnt ?? 0);
        embeddingCostUsd = Number(Number(embRow?.cost ?? 0).toFixed(6));
        if (activeChunks > embCompleted && embCompleted > 0) {
          missingEmbeddingsCount = activeChunks - embCompleted;
        }
      }
    }

    if (await this.store.tableExists('mi_evidence_records')) {
      const evRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM mi_evidence_records WHERE tenant_id = ?`,
        [tenantId]
      );
      totalEvidenceRecords = Number(evRow?.cnt ?? 0);
    }

    // Data Freshness, Quality & Temporal Intelligence
    const driftReports = await this.store.listDriftReports(tenantId, 1);
    const latestDriftReport = driftReports[0] ?? null;

    let temporalMonitorsCount = 0;
    let temporalRecentChangesCount = 0;
    if (await this.store.tableExists('temporal_monitors')) {
      const tmRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM temporal_monitors WHERE tenant_id = ?`,
        [tenantId]
      );
      temporalMonitorsCount = Number(tmRow?.cnt ?? 0);
    }
    if (await this.store.tableExists('temporal_changes')) {
      const tcRow = await this.store.queryOne(
        `SELECT COUNT(*) AS cnt FROM temporal_changes WHERE tenant_id = ? AND detected_at >= ?`,
        [tenantId, dayAgoIso]
      );
      temporalRecentChangesCount = Number(tcRow?.cnt ?? 0);
    }

    let extractionFailedCount = 0;
    let extractionTotalCount = 0;
    if (await this.store.tableExists('mi_extractions')) {
      const exRow = await this.store.queryOne(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
         FROM mi_extractions WHERE tenant_id = ?`,
        [tenantId]
      );
      extractionTotalCount = Number(exRow?.total ?? 0);
      extractionFailedCount = Number(exRow?.failed ?? 0);
    }

    let trainingBlockedDocsCount = 0;
    let excludedDocsCount = 0;
    if (await this.store.tableExists('mi_space_documents')) {
      const sdRow = await this.store.queryOne(
        `SELECT SUM(CASE WHEN is_training_blocked = 1 THEN 1 ELSE 0 END) AS tb,
                SUM(CASE WHEN governance_state = 'EXCLUDED' THEN 1 ELSE 0 END) AS ex
         FROM mi_space_documents WHERE tenant_id = ?`,
        [tenantId]
      );
      trainingBlockedDocsCount = Number(sdRow?.tb ?? 0);
      excludedDocsCount = Number(sdRow?.ex ?? 0);
    }

    // Models & Cost Intelligence
    const models = await this.getModelPerformance(tenantId, projectId);
    let totalConfiguredCostUsd = 0;
    let totalEstimatedCostUsd = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;

    const providerAgg = new Map<
      string,
      {provider: string; costUsd: number; costSource: CostSource; tokens: number; requests: number}
    >();

    for (const m of models) {
      totalConfiguredCostUsd += m.configuredCostUsd;
      totalEstimatedCostUsd += m.estimatedCostUsd;
      totalInputTokens += m.totalInputTokens;
      totalOutputTokens += m.totalOutputTokens;

      const cur = providerAgg.get(m.provider) ?? {
        provider: m.provider,
        costUsd: 0,
        costSource: m.costSource,
        tokens: 0,
        requests: 0,
      };
      cur.costUsd = Number((cur.costUsd + m.configuredCostUsd + m.estimatedCostUsd).toFixed(6));
      cur.tokens += m.totalInputTokens + m.totalOutputTokens;
      cur.requests += m.requestVolume;
      providerAgg.set(m.provider, cur);
    }

    // Evaluations
    let recentEvaluations: ModelOpsDashboardOverview['recentEvaluations'] = [];
    let evaluationCostUsd = 0;
    if (await this.store.tableExists('mi_evaluation_runs')) {
      const evalRows = await this.store.queryAll(
        `SELECT run_id, name, provider, model_name, metrics_summary_json, total_cost_usd, avg_latency_ms, created_at
         FROM mi_evaluation_runs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20`,
        [tenantId]
      );
      recentEvaluations = evalRows.map((er) => {
        const s = safeJson<Record<string, number>>(er.metrics_summary_json, {});
        const cost = Number(er.total_cost_usd ?? 0);
        evaluationCostUsd += cost;
        return {
          runId: String(er.run_id),
          name: String(er.name),
          provider: String(er.provider),
          modelName: String(er.model_name),
          passRatePct: Number(s.passRatePct ?? 0),
          avgFaithfulness: Number(s.avgFaithfulness ?? 0),
          avgCitationAccuracy: Number(s.avgCitationAccuracy ?? 0),
          avgLatencyMs: Math.round(Number(er.avg_latency_ms ?? 0)),
          totalCostUsd: Number(cost.toFixed(6)),
          createdAt: String(er.created_at),
        };
      });
    }

    const systemStatus: ModelOpsDashboardOverview['systemHealth']['status'] =
      openAlertsCritical > 0 || connectorsFailed > 0 || traceErrorRatePct >= 25
        ? 'critical'
        : openAlertsWarning > 0 || connectorsStale > 0 || extractionFailedCount > 0
          ? 'degraded'
          : 'healthy';

    return {
      generatedAt: now.toISOString(),
      tenantId,
      projectId: projectId ?? null,
      systemHealth: {
        status: systemStatus,
        openAlertsCritical,
        openAlertsWarning,
        totalTraces24h,
        traceErrorRatePct,
        avgPipelineLatencyMs,
      },
      connectors: {
        total: connectorsTotal,
        connected: connectorsConnected,
        failed: connectorsFailed,
        staleCount: connectorsStale,
        recentJobs,
      },
      retrieval: {
        totalRuns: retTotal,
        cacheHitRatePct: retTotal > 0 ? Math.round((retHits / retTotal) * 100) : 0,
        degradedLexicalRatePct: retTotal > 0 ? Math.round((retDegraded / retTotal) * 100) : 0,
        avgLatencyMs: retAvgLat,
        totalChunks,
        activeChunks,
        missingEmbeddingsCount,
        totalEvidenceRecords,
      },
      dataFreshnessAndQuality: {
        latestDriftReport,
        temporalMonitorsCount,
        temporalRecentChangesCount,
        extractionFailedCount,
        extractionTotalCount,
        trainingBlockedDocsCount,
        excludedDocsCount,
      },
      models,
      costIntelligence: {
        totalConfiguredCostUsd: Number(totalConfiguredCostUsd.toFixed(6)),
        totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
        totalInputTokens,
        totalOutputTokens,
        embeddingCostUsd,
        evaluationCostUsd: Number(evaluationCostUsd.toFixed(6)),
        byProvider: Array.from(providerAgg.values()),
      },
      recentEvaluations,
    };
  }
}
