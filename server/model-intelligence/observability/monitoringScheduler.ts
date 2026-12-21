/**
 * OriginZero Model Intelligence — Phase 8 Continuous Evaluation & Monitoring Scheduler.
 *
 * Reuses the existing Phase 7 `EvaluationService`, `FreshnessDriftEngine`,
 * `ModelPerformanceEngine`, `DiagnosticsEngine`, and `AlertingService`.
 *
 * Supports scheduling cadences:
 *   - daily, weekly, manual
 *   - event-driven triggers: on_source_update, on_model_change, on_prompt_change, on_retrieval_change
 *
 * Strictly NEVER mutates production models or configurations automatically.
 */
import {ConcurrencySemaphore} from '../../reliability/resilience.ts';
import type {EvaluationService} from '../evaluation/evaluationService.ts';
import type {AlertingService} from './alertingService.ts';
import type {DiagnosticsEngine} from './diagnosticsEngine.ts';
import type {FreshnessDriftEngine} from './freshnessDriftEngine.ts';
import type {ModelPerformanceEngine} from './modelPerformanceEngine.ts';
import type {ObservabilityStore} from './observabilityStore.ts';
import {registerMonitoringEventHook} from './telemetryHook.ts';
import type {
  MonitoringCadence,
  MonitoringRuleRecord,
  MonitoringRuleType,
  MonitoringRunRecord,
  MonitoringThresholds,
  ThresholdBreach,
} from './types.ts';

function computeNextRunAt(cadence: MonitoringCadence, fromMs = Date.now()): string | null {
  if (cadence === 'daily') {
    return new Date(fromMs + 24 * 3600_000).toISOString();
  }
  if (cadence === 'weekly') {
    return new Date(fromMs + 7 * 24 * 3600_000).toISOString();
  }
  return null;
}

export class MonitoringScheduler {
  readonly store: ObservabilityStore;
  readonly evaluationService: EvaluationService;
  readonly driftEngine: FreshnessDriftEngine;
  readonly performanceEngine: ModelPerformanceEngine;
  readonly diagnosticsEngine: DiagnosticsEngine;
  readonly alertingService: AlertingService;

  private readonly pollIntervalMs: number;
  private readonly semaphore: ConcurrencySemaphore;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(options: {
    store: ObservabilityStore;
    evaluationService: EvaluationService;
    driftEngine: FreshnessDriftEngine;
    performanceEngine: ModelPerformanceEngine;
    diagnosticsEngine: DiagnosticsEngine;
    alertingService: AlertingService;
    pollIntervalMs?: number;
    maxConcurrent?: number;
    registerEventHook?: boolean;
  }) {
    this.store = options.store;
    this.evaluationService = options.evaluationService;
    this.driftEngine = options.driftEngine;
    this.performanceEngine = options.performanceEngine;
    this.diagnosticsEngine = options.diagnosticsEngine;
    this.alertingService = options.alertingService;
    this.pollIntervalMs = Math.max(5_000, options.pollIntervalMs ?? 60_000);
    this.semaphore = new ConcurrencySemaphore(Math.max(1, options.maxConcurrent ?? 2));

    if (options.registerEventHook) {
      registerMonitoringEventHook((ev) => this.handleEventTrigger(ev));
    }
  }

  start(): void {
    if (this.timer) return;
    if (process.env.ORIGINZERO_MONITORING_SCHEDULER_ENABLED === 'false') return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  async createRule(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    ruleType: MonitoringRuleType;
    scheduleCadence: MonitoringCadence;
    datasetId?: string | null;
    datasetVersionId?: string | null;
    modelId?: string | null;
    workspaceId?: string | null;
    connectorId?: string | null;
    spaceId?: string | null;
    thresholds: MonitoringThresholds;
    notificationChannels?: string[];
    isEnabled?: boolean;
    createdByUserId?: string | null;
  }): Promise<MonitoringRuleRecord> {
    const nextRunAt = input.isEnabled === false ? null : computeNextRunAt(input.scheduleCadence);
    return this.store.createMonitoringRule({
      ...input,
      nextRunAt,
    });
  }

  async handleEventTrigger(input: {
    tenantId: string;
    eventType: 'on_source_update' | 'on_model_change' | 'on_prompt_change' | 'on_retrieval_change';
    resourceId?: string | null;
  }): Promise<MonitoringRunRecord[]> {
    const rules = await this.store.listEventMonitoringRules(input.tenantId, input.eventType);
    const runs: MonitoringRunRecord[] = [];
    for (const rule of rules) {
      if (input.resourceId) {
        if (
          input.eventType === 'on_source_update' &&
          rule.connectorId &&
          rule.connectorId !== input.resourceId
        ) {
          continue;
        }
        if (
          input.eventType === 'on_model_change' &&
          rule.modelId &&
          rule.modelId !== input.resourceId
        ) {
          continue;
        }
        if (
          input.eventType === 'on_prompt_change' &&
          rule.workspaceId &&
          rule.workspaceId !== input.resourceId
        ) {
          continue;
        }
      }
      const run = await this.executeRule(rule, `event:${input.eventType}`);
      runs.push(run);
    }
    return runs;
  }

  async tick(nowIso = new Date().toISOString()): Promise<{processed: number}> {
    if (this.ticking) return {processed: 0};
    this.ticking = true;
    let processed = 0;

    try {
      const due = await this.store.listDueMonitoringRules(nowIso, 10);
      for (const rule of due) {
        if (!this.semaphore.tryAcquire()) break;
        try {
          await this.executeRule(rule, `scheduled:${rule.scheduleCadence}`);
          processed += 1;
        } finally {
          this.semaphore.release();
        }
      }
    } finally {
      this.ticking = false;
    }

    return {processed};
  }

  async executeRule(
    rule: MonitoringRuleRecord,
    triggerReason = 'manual'
  ): Promise<MonitoringRunRecord> {
    const run = await this.store.createMonitoringRun({
      ruleId: rule.ruleId,
      tenantId: rule.tenantId,
      projectId: rule.projectId,
      triggerReason,
    });

    const breaches: ThresholdBreach[] = [];
    let checksExecuted = 0;
    let evalRunId: string | null = null;
    let comparisonDelta: MonitoringRunRecord['summary']['comparisonDelta'] = null;
    let driftId: string | null = null;
    const diagnosticIds: string[] = [];

    try {
      // 1. Continuous Evaluation Rule
      if (rule.ruleType === 'continuous_eval' && rule.datasetId && rule.datasetVersionId && rule.modelId) {
        const previousRuns = await this.evaluationService.listRuns(rule.tenantId, rule.datasetId);
        const prev = previousRuns.find((r) => r.status === 'completed' && r.modelId === rule.modelId);

        const evalRun = await this.evaluationService.runEvaluation({
          tenantId: rule.tenantId,
          projectId: rule.projectId,
          name: `${rule.name} (${triggerReason})`,
          datasetId: rule.datasetId,
          versionId: rule.datasetVersionId,
          modelId: rule.modelId,
        });
        evalRunId = evalRun.runId;
        checksExecuted += evalRun.metricsSummary.totalEvaluated;

        if (prev) {
          comparisonDelta = {
            previousEvalRunId: prev.runId,
            passRateDelta: evalRun.metricsSummary.passRatePct - prev.metricsSummary.passRatePct,
            correctnessDelta: evalRun.metricsSummary.avgAnswerCorrectness - prev.metricsSummary.avgAnswerCorrectness,
            faithfulnessDelta: evalRun.metricsSummary.avgFaithfulness - prev.metricsSummary.avgFaithfulness,
            latencyDeltaMs: Math.round(evalRun.avgLatencyMs - prev.avgLatencyMs),
            costDeltaUsd: Number((evalRun.totalCostUsd - prev.totalCostUsd).toFixed(6)),
          };
        }

        const t = rule.thresholds;
        if (t.minFaithfulness !== undefined && evalRun.metricsSummary.avgFaithfulness < t.minFaithfulness) {
          breaches.push({
            metricName: 'avgFaithfulness',
            thresholdValue: t.minFaithfulness,
            actualValue: evalRun.metricsSummary.avgFaithfulness,
            operator: 'lt',
            severity: 'critical',
            message: `Faithfulness ${evalRun.metricsSummary.avgFaithfulness}% fell below minimum threshold ${t.minFaithfulness}%.`,
          });
        }
        if (t.minCitationAccuracy !== undefined && evalRun.metricsSummary.avgCitationAccuracy < t.minCitationAccuracy) {
          breaches.push({
            metricName: 'avgCitationAccuracy',
            thresholdValue: t.minCitationAccuracy,
            actualValue: evalRun.metricsSummary.avgCitationAccuracy,
            operator: 'lt',
            severity: 'warning',
            message: `Citation accuracy ${evalRun.metricsSummary.avgCitationAccuracy}% fell below minimum threshold ${t.minCitationAccuracy}%.`,
          });
        }
        if (t.minAnswerCorrectness !== undefined && evalRun.metricsSummary.avgAnswerCorrectness < t.minAnswerCorrectness) {
          breaches.push({
            metricName: 'avgAnswerCorrectness',
            thresholdValue: t.minAnswerCorrectness,
            actualValue: evalRun.metricsSummary.avgAnswerCorrectness,
            operator: 'lt',
            severity: 'critical',
            message: `Answer correctness ${evalRun.metricsSummary.avgAnswerCorrectness}% fell below minimum threshold ${t.minAnswerCorrectness}%.`,
          });
        }
        if (t.minContextRelevance !== undefined && evalRun.metricsSummary.avgContextRelevance < t.minContextRelevance) {
          breaches.push({
            metricName: 'avgContextRelevance',
            thresholdValue: t.minContextRelevance,
            actualValue: evalRun.metricsSummary.avgContextRelevance,
            operator: 'lt',
            severity: 'warning',
            message: `Context relevance ${evalRun.metricsSummary.avgContextRelevance}% fell below minimum threshold ${t.minContextRelevance}%.`,
          });
        }
        if (t.minPassRatePct !== undefined && evalRun.metricsSummary.passRatePct < t.minPassRatePct) {
          breaches.push({
            metricName: 'passRatePct',
            thresholdValue: t.minPassRatePct,
            actualValue: evalRun.metricsSummary.passRatePct,
            operator: 'lt',
            severity: 'critical',
            message: `Evaluation pass rate ${evalRun.metricsSummary.passRatePct}% fell below minimum threshold ${t.minPassRatePct}%.`,
          });
        }
        if (t.maxLatencyMs !== undefined && evalRun.avgLatencyMs > t.maxLatencyMs) {
          breaches.push({
            metricName: 'avgLatencyMs',
            thresholdValue: t.maxLatencyMs,
            actualValue: Math.round(evalRun.avgLatencyMs),
            operator: 'gt',
            severity: 'warning',
            message: `Average response latency ${Math.round(evalRun.avgLatencyMs)}ms exceeded maximum ${t.maxLatencyMs}ms.`,
          });
        }
        if (t.maxEstimatedCostUsd !== undefined && evalRun.totalCostUsd > t.maxEstimatedCostUsd) {
          breaches.push({
            metricName: 'totalCostUsd',
            thresholdValue: t.maxEstimatedCostUsd,
            actualValue: evalRun.totalCostUsd,
            operator: 'gt',
            severity: 'warning',
            message: `Evaluation run cost $${evalRun.totalCostUsd.toFixed(4)} exceeded budget $${t.maxEstimatedCostUsd.toFixed(4)}.`,
          });
        }
      }

      // 2. Freshness / Drift Monitoring Rule
      if (rule.ruleType === 'freshness' || rule.ruleType === 'drift') {
        const drift = await this.driftEngine.analyzeTenant({
          tenantId: rule.tenantId,
          projectId: rule.projectId,
          scopeType: rule.connectorId ? 'connector' : rule.spaceId ? 'space' : 'tenant',
          scopeId: rule.connectorId ?? rule.spaceId ?? rule.tenantId,
          staleThresholdHours: rule.thresholds.maxStaleHours ?? 24,
          saveReport: true,
        });
        driftId = drift.driftId;
        checksExecuted += 1;

        const minFresh = rule.thresholds.minFreshnessScore ?? 80;
        if (drift.freshnessScore < minFresh) {
          breaches.push({
            metricName: 'freshnessScore',
            thresholdValue: minFresh,
            actualValue: drift.freshnessScore,
            operator: 'lt',
            severity: drift.failedSyncsCount > 0 ? 'critical' : 'warning',
            message: `Data freshness score ${drift.freshnessScore} below threshold ${minFresh} (${drift.staleResourcesCount} stale, ${drift.failedSyncsCount} failed syncs).`,
          });
        }
        const minQual = rule.thresholds.minQualityScore ?? 80;
        if (drift.qualityScore < minQual) {
          breaches.push({
            metricName: 'qualityScore',
            thresholdValue: minQual,
            actualValue: drift.qualityScore,
            operator: 'lt',
            severity: drift.extractionFailuresCount > 0 ? 'critical' : 'warning',
            message: `Data quality score ${drift.qualityScore} below threshold ${minQual}.`,
          });
        }
      }

      // 3. Cost / Latency Model Performance Monitoring Rule
      if (rule.ruleType === 'cost' || rule.ruleType === 'latency') {
        const models = await this.performanceEngine.getModelPerformance(rule.tenantId, rule.projectId);
        const targets = rule.modelId ? models.filter((m) => m.modelId === rule.modelId) : models;
        for (const m of targets) {
          checksExecuted += 1;
          const maxLat = rule.thresholds.maxLatencyMs;
          if (maxLat !== undefined && m.p95LatencyMs > maxLat) {
            breaches.push({
              metricName: 'p95LatencyMs',
              thresholdValue: maxLat,
              actualValue: m.p95LatencyMs,
              operator: 'gt',
              severity: 'warning',
              message: `Model ${m.provider}/${m.modelName} P95 latency (${m.p95LatencyMs}ms) exceeded ${maxLat}ms.`,
            });
          }
          const maxCost = rule.thresholds.maxEstimatedCostUsd;
          const totalModelCost = m.configuredCostUsd + m.estimatedCostUsd;
          if (maxCost !== undefined && totalModelCost > maxCost) {
            breaches.push({
              metricName: 'totalCostUsd',
              thresholdValue: maxCost,
              actualValue: totalModelCost,
              operator: 'gt',
              severity: 'warning',
              message: `Model ${m.provider}/${m.modelName} cumulative cost ($${totalModelCost.toFixed(4)}) exceeded $${maxCost.toFixed(4)}.`,
            });
          }
        }
      }

      // Process threshold breaches: Diagnose -> Save Recommendation -> Trigger Alerts
      if (breaches.length > 0) {
        const diag = await this.diagnosticsEngine.diagnose({
          tenantId: rule.tenantId,
          projectId: rule.projectId,
          evalRunId,
          problemSummary: `Monitoring rule "${rule.name}" detected ${breaches.length} threshold breach(es): ${breaches.map((b) => b.message).join(' ')}`,
        });
        diagnosticIds.push(diag.diagnosticId);

        if (evalRunId) {
          await this.evaluationService.store.saveRecommendation({
            tenantId: rule.tenantId,
            runId: evalRunId,
            category: diag.affectedComponent === 'retrieval' ? 'retrieval' : 'model_limitation',
            title: `Threshold Breach Remediation: ${breaches[0].metricName}`,
            description: breaches.map((b) => b.message).join(' '),
            actionableGuidance: diag.recommendedAction,
          });
        }

        for (const breach of breaches) {
          await this.alertingService.triggerAlert({
            tenantId: rule.tenantId,
            projectId: rule.projectId,
            ruleId: rule.ruleId,
            monitoringRunId: run.runId,
            sourceComponent: diag.affectedComponent !== 'undetermined' ? diag.affectedComponent : rule.ruleType,
            severity: breach.severity,
            title: `${rule.name}: ${breach.metricName} threshold breached`,
            description: breach.message,
            metricName: breach.metricName,
            thresholdValue: breach.thresholdValue,
            actualValue: breach.actualValue,
            affectedResourceType: rule.modelId ? 'model' : rule.connectorId ? 'connector' : 'monitoring_rule',
            affectedResourceId: rule.modelId ?? rule.connectorId ?? rule.ruleId,
            diagnosticReportId: diag.diagnosticId,
            channels: rule.notificationChannels,
          });
        }
      }

      const nowIso = new Date().toISOString();
      await this.store.updateMonitoringRuleSchedule(rule.tenantId, rule.ruleId, {
        lastRunAt: nowIso,
        nextRunAt: computeNextRunAt(rule.scheduleCadence, Date.parse(nowIso)),
      });

      return (await this.store.completeMonitoringRun(rule.tenantId, run.runId, {
        status: breaches.length > 0 ? 'breached' : 'passed',
        checksExecuted,
        breachesDetected: breaches.length,
        evalRunId,
        summary: {
          breaches,
          comparisonDelta,
          driftId,
          diagnosticIds,
        },
      }))!;
    } catch (err) {
      return (await this.store.completeMonitoringRun(rule.tenantId, run.runId, {
        status: 'failed',
        checksExecuted,
        breachesDetected: breaches.length,
        evalRunId,
        summary: {
          breaches,
          error: err instanceof Error ? err.message : String(err),
        },
      }))!;
    }
  }
}
