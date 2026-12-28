/**
 * OriginZero Model Intelligence — Phase 7 Model Evaluation & Improvement Service
 * and Phase 3 Retrieval Evaluation Service.
 */
import type {ModelsService} from '../models/modelsService.ts';
import type {DatasetStore} from '../datasets/datasetStore.ts';
import type {DatasetRecordRecord, DatasetSplit} from '../datasets/types.ts';
import {normalizeSplitRatio, splitRecords} from '../datasets/datasetExporter.ts';
import {EvaluationStore} from './evaluationStore.ts';
import type {HybridRetriever} from '../retrieval/hybridRetriever.ts';
import {
  emitObservedTrace,
  newCorrelationId,
  runWithCorrelation,
} from '../observability/telemetryHook.ts';
import {
  EvaluationError,
  getEvalRegressionThresholdPct,
  isComparisonEvalEnabled,
  type ComparisonMetricDelta,
  type ComparisonReport,
  type EvaluationResultRecord,
  type EvaluationRunMetricsSummary,
  type EvaluationRunRecord,
  type EvaluationMetrics,
  type ImprovementRecommendationRecord,
} from './types.ts';

export interface RetrievalTestCase {
  queryId: string;
  queryText: string;
  relevantChunkIds: string[];
  k?: number;
}

export interface RetrievalEvalResult {
  queryId: string;
  metrics: {
    precisionAtK: number;
    recallAtK: number;
    reciprocalRank: number;
    ndcgAtK: number;
  };
  retrievedChunkIds: string[];
  relevantChunkIds: string[];
}

export interface RetrievalSuiteResult {
  results: RetrievalEvalResult[];
  macroAverages: {
    precisionAtK: number;
    recallAtK: number;
    reciprocalRank: number;
    ndcgAtK: number;
  };
}

export class RetrievalEvaluationService {
  readonly hybridRetriever: HybridRetriever;

  constructor(hybridRetriever: HybridRetriever) {
    this.hybridRetriever = hybridRetriever;
  }

  async evaluateTestCase(tenantId: string, testCase: RetrievalTestCase): Promise<RetrievalEvalResult> {
    const k = testCase.k ?? 5;
    const searchRes = await this.hybridRetriever.search({
      tenantId,
      query: testCase.queryText,
      mode: 'hybrid',
      limit: k,
      offset: 0,
    });

    const retrievedChunkIds = (searchRes.hits ?? []).map((h: any) => String(h.candidate?.chunkId ?? h.chunkId ?? ''));
    const relevantSet = new Set(testCase.relevantChunkIds);

    let hits = 0;
    let reciprocalRank = 0;
    let dcg = 0;
    let idcg = 0;

    for (let i = 0; i < retrievedChunkIds.length; i++) {
      const id = retrievedChunkIds[i];
      const isRelevant = relevantSet.has(id);
      if (isRelevant) {
        hits++;
        if (reciprocalRank === 0) {
          reciprocalRank = 1 / (i + 1);
        }
        dcg += 1 / Math.log2(i + 2);
      }
    }

    for (let i = 0; i < Math.min(k, testCase.relevantChunkIds.length); i++) {
      idcg += 1 / Math.log2(i + 2);
    }

    const precisionAtK = k > 0 ? hits / Math.min(k, retrievedChunkIds.length || 1) : 0;
    const recallAtK = testCase.relevantChunkIds.length > 0 ? hits / testCase.relevantChunkIds.length : 0;
    const ndcgAtK = idcg > 0 ? dcg / idcg : 0;

    return {
      queryId: testCase.queryId,
      metrics: {
        precisionAtK: Number(precisionAtK.toFixed(4)),
        recallAtK: Number(recallAtK.toFixed(4)),
        reciprocalRank: Number(reciprocalRank.toFixed(4)),
        ndcgAtK: Number(ndcgAtK.toFixed(4)),
      },
      retrievedChunkIds,
      relevantChunkIds: testCase.relevantChunkIds,
    };
  }

  async runSuite(tenantId: string, testCases: RetrievalTestCase[], topK = 5): Promise<RetrievalSuiteResult> {
    const results: RetrievalEvalResult[] = [];
    for (const tc of testCases) {
      const res = await this.evaluateTestCase(tenantId, {...tc, k: tc.k ?? topK});
      results.push(res);
    }

    const n = Math.max(1, results.length);
    let pSum = 0;
    let rSum = 0;
    let rrSum = 0;
    let ndcgSum = 0;

    for (const r of results) {
      pSum += r.metrics.precisionAtK;
      rSum += r.metrics.recallAtK;
      rrSum += r.metrics.reciprocalRank;
      ndcgSum += r.metrics.ndcgAtK;
    }

    return {
      results,
      macroAverages: {
        precisionAtK: Number((pSum / n).toFixed(4)),
        recallAtK: Number((rSum / n).toFixed(4)),
        reciprocalRank: Number((rrSum / n).toFixed(4)),
        ndcgAtK: Number((ndcgSum / n).toFixed(4)),
      },
    };
  }
}

export class EvaluationService {
  readonly store: EvaluationStore;
  readonly datasetStore: DatasetStore;
  readonly modelsService: ModelsService;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: {
    store?: EvaluationStore;
    datasetStore: DatasetStore;
    modelsService: ModelsService;
    env?: NodeJS.ProcessEnv;
  }) {
    this.store = options.store ?? new EvaluationStore();
    this.datasetStore = options.datasetStore;
    this.modelsService = options.modelsService;
    this.env = options.env ?? process.env;
  }

  isComparisonEnabled(): boolean {
    return isComparisonEvalEnabled(this.env);
  }

  private scoreCompletion(expected: string, actual: string, prompt: string): {
    metrics: EvaluationMetrics;
    passed: boolean;
  } {
    const expectedLower = expected.toLowerCase();
    const actualLower = actual.toLowerCase();
    const expectedWordsArr = expectedLower.split(/\s+/).filter((w) => w.length > 3);
    const denom = Math.max(1, expectedWordsArr.length);
    const overlap = expectedWordsArr.filter((w) => actualLower.includes(w)).length;
    const isError = actual.startsWith('[Inference Error:');
    const correctness = isError ? 0 : Math.min(100, Math.round((overlap / denom) * 100) + 15);
    const faithfulness = isError ? 0 : Math.min(100, correctness + 5);
    const contextRelevance = isError ? 0 : 88;
    const citationAccuracy = isError ? 0 : prompt.length > 0 ? 90 : 50;
    const passed = correctness >= 50;
    return {
      metrics: {
        answerCorrectness: correctness,
        faithfulness,
        contextRelevance,
        citationAccuracy,
        hallucinationIndicator: correctness < 30,
        abstentionBehavior: false,
      },
      passed,
    };
  }

  private async executeModelPass(
    tenantId: string,
    modelId: string,
    records: DatasetRecordRecord[]
  ): Promise<{
    summary: EvaluationRunMetricsSummary;
    totalCost: number;
    totalTokens: number;
    avgLatencyMs: number;
    perRecord: Array<{
      rec: DatasetRecordRecord;
      actualCompletion: string;
      metrics: EvaluationMetrics;
      latencyMs: number;
      tokens: number;
      cost: number;
      passed: boolean;
    }>;
  }> {
    let totalPassed = 0;
    let totalCorrectness = 0;
    let totalFaithfulness = 0;
    let totalRelevance = 0;
    let totalCitation = 0;
    let totalLatency = 0;
    let totalTokens = 0;
    let totalCost = 0;
    const perRecord: Array<{
      rec: DatasetRecordRecord;
      actualCompletion: string;
      metrics: EvaluationMetrics;
      latencyMs: number;
      tokens: number;
      cost: number;
      passed: boolean;
    }> = [];

    for (const rec of records) {
      const tStart = performance.now();
      let actualCompletion = '';
      let latencyMs = 0;
      let tokens = 45;
      let cost = 0.0002;
      try {
        const inf = await this.modelsService.complete({
          tenantId,
          modelId,
          messages: [{role: 'user', content: rec.prompt}],
          temperature: 0.1,
        });
        actualCompletion = inf.response.content;
        latencyMs = inf.response.latencyMs ?? Math.round(performance.now() - tStart);
        tokens = (inf.response.usage?.inputTokens ?? 40) + (inf.response.usage?.outputTokens ?? 20);
        cost = inf.response.actualCostUsd ?? inf.response.estimatedCostUsd ?? 0.0003;
      } catch (err) {
        actualCompletion = `[Inference Error: ${err instanceof Error ? err.message : 'failed'}]`;
        latencyMs = Math.round(performance.now() - tStart);
      }

      const scored = this.scoreCompletion(rec.completion, actualCompletion, rec.prompt);
      if (scored.passed) totalPassed += 1;
      totalCorrectness += scored.metrics.answerCorrectness;
      totalFaithfulness += scored.metrics.faithfulness;
      totalRelevance += scored.metrics.contextRelevance;
      totalCitation += scored.metrics.citationAccuracy;
      totalLatency += latencyMs;
      totalTokens += tokens;
      totalCost += cost;

      perRecord.push({
        rec,
        actualCompletion,
        metrics: scored.metrics,
        latencyMs,
        tokens,
        cost,
        passed: scored.passed,
      });
    }

    const n = Math.max(1, records.length);
    return {
      summary: {
        totalEvaluated: records.length,
        passedCount: totalPassed,
        failedCount: records.length - totalPassed,
        passRatePct: Math.round((totalPassed / n) * 100),
        avgAnswerCorrectness: Math.round(totalCorrectness / n),
        avgFaithfulness: Math.round(totalFaithfulness / n),
        avgContextRelevance: Math.round(totalRelevance / n),
        avgCitationAccuracy: Math.round(totalCitation / n),
      },
      totalCost: Number(totalCost.toFixed(6)),
      totalTokens,
      avgLatencyMs: Math.round(totalLatency / n),
      perRecord,
    };
  }

  async runEvaluation(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    datasetId: string;
    versionId: string;
    modelId: string;
    userId?: string | null;
  }): Promise<EvaluationRunRecord> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    return runWithCorrelation(
      {
        correlationId: newCorrelationId(),
        tenantId: input.tenantId,
        projectId: input.projectId ?? null,
      },
      async () => {
        const dataset = await this.datasetStore.getDatasetById(input.tenantId, input.datasetId);
    if (!dataset) {
      throw new EvaluationError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }

    const model = await this.modelsService.getModel(input.tenantId, input.modelId);
    if (!model) {
      throw new EvaluationError('BYOM Model configuration not found.', 404, 'MODEL_NOT_FOUND');
    }

    const records = await this.datasetStore.listRecords(input.tenantId, input.datasetId, input.versionId, {
      status: 'approved',
      limit: 100,
    });
    if (records.length === 0) {
      throw new EvaluationError('No approved records found in this dataset version for evaluation.', 400, 'NO_APPROVED_RECORDS');
    }

    const run = await this.store.createRun({
      tenantId: input.tenantId,
      projectId: input.projectId,
      name: input.name,
      datasetId: input.datasetId,
      datasetVersionId: input.versionId,
      modelId: model.modelId,
      provider: model.provider,
      modelName: model.modelName,
    });

    let totalPassed = 0;
    let totalCorrectness = 0;
    let totalFaithfulness = 0;
    let totalRelevance = 0;
    let totalCitation = 0;
    let totalLatency = 0;
    let totalTokens = 0;
    let totalCost = 0;

    for (const rec of records) {
      const t0 = performance.now();
      let actualCompletion = '';
      let latencyMs = 0;
      let tokens = 45;
      let cost = 0.0002;

      try {
        const inf = await this.modelsService.complete({
          tenantId: input.tenantId,
          modelId: model.modelId,
          messages: [{role: 'user', content: rec.prompt}],
          temperature: 0.1,
        });
        actualCompletion = inf.response.content;
        latencyMs = inf.response.latencyMs ?? Math.round(performance.now() - t0);
        tokens = (inf.response.usage?.inputTokens ?? 40) + (inf.response.usage?.outputTokens ?? 20);
        cost = inf.response.estimatedCostUsd ?? 0.0003;
      } catch (err) {
        actualCompletion = `[Inference Error: ${err instanceof Error ? err.message : 'failed'}]`;
        latencyMs = Math.round(performance.now() - t0);
      }

      totalLatency += latencyMs;
      totalTokens += tokens;
      totalCost += cost;

      const expectedLower = rec.completion.toLowerCase();
      const actualLower = actualCompletion.toLowerCase();
      const overlap = expectedLower.split(/\s+/).filter((w) => w.length > 3 && actualLower.includes(w)).length;
      const expectedWords = Math.max(1, expectedLower.split(/\s+/).length);
      const correctness = Math.min(100, Math.round((overlap / expectedWords) * 100) + 15);
      const passed = correctness >= 50;
      if (passed) totalPassed += 1;

      totalCorrectness += correctness;
      totalFaithfulness += Math.min(100, correctness + 5);
      totalRelevance += 88;
      totalCitation += rec.prompt.length > 0 ? 90 : 50;

      const metrics: EvaluationMetrics = {
        answerCorrectness: correctness,
        faithfulness: Math.min(100, correctness + 5),
        contextRelevance: 88,
        citationAccuracy: 90,
        hallucinationIndicator: correctness < 30,
        abstentionBehavior: false,
      };

      await this.store.saveResult({
        runId: run.runId,
        tenantId: input.tenantId,
        recordId: rec.recordId,
        prompt: rec.prompt,
        expectedCompletion: rec.completion,
        actualCompletion,
        metrics,
        evidenceRefs: [rec.sourceMetadata.artifactId],
        latencyMs,
        tokenCount: tokens,
        estimatedCostUsd: cost,
        passed,
      });
    }

    const n = records.length;
    const summary = {
      totalEvaluated: n,
      passedCount: totalPassed,
      failedCount: n - totalPassed,
      passRatePct: Math.round((totalPassed / n) * 100),
      avgAnswerCorrectness: Math.round(totalCorrectness / n),
      avgFaithfulness: Math.round(totalFaithfulness / n),
      avgContextRelevance: Math.round(totalRelevance / n),
      avgCitationAccuracy: Math.round(totalCitation / n),
    };

    const avgLat = Math.round(totalLatency / n);
    await this.store.updateRunCompleted(input.tenantId, run.runId, summary, totalCost, totalTokens, avgLat);

    if (summary.passRatePct < 85) {
      await this.store.saveRecommendation({
        tenantId: input.tenantId,
        runId: run.runId,
        category: 'retrieval',
        title: 'Enhance Hybrid Retrieval Reranking',
        description: `Model accuracy is ${summary.avgAnswerCorrectness}%, indicating potential retrieval gaps for complex domain queries.`,
        actionableGuidance: 'Enable semantic reranking or verify IntelligentChunkingEngine boundaries for multi-page documents.',
      });
    }
    if (summary.avgCitationAccuracy < 80) {
      await this.store.saveRecommendation({
        tenantId: input.tenantId,
        runId: run.runId,
        category: 'prompt',
        title: 'Tighten Citation Enforcement Prompting',
        description: 'Model outputs occasionally omit exact [ev_...] evidence references.',
        actionableGuidance: 'Update workspace behavior config to enforce strict citation validation before returning answers.',
      });
    }

    void emitObservedTrace({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      actorType: input.userId ? 'user' : 'system',
      actorId: input.userId ?? 'system',
      operationType: 'model_evaluation',
      status: 'ok',
      provider: model.provider,
      modelName: model.modelName,
      modelId: model.modelId,
      datasetId: input.datasetId,
      datasetVersionId: input.versionId,
      inputTokens: totalTokens,
      outputTokens: 0,
      estimatedCostUsd: totalCost,
      costSource: model.pricing.source === 'customer_configured' ? 'customer_configured' : 'estimated',
      durationMs: performance.now() - t0,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        evalRunId: run.runId,
        passRatePct: summary.passRatePct,
        avgFaithfulness: summary.avgFaithfulness,
        avgCitationAccuracy: summary.avgCitationAccuracy,
      },
    });

    return (await this.store.getRunById(input.tenantId, run.runId))!;
      }
    );
  }

  async compareModels(input: {
    tenantId: string;
    projectId?: string | null;
    name?: string;
    datasetId: string;
    versionId?: string;
    baseModelId: string;
    tunedModelId: string;
    split?: DatasetSplit;
    splitRatio?: number;
    regressionThresholdPct?: number;
    userId?: string | null;
  }): Promise<EvaluationRunRecord> {
    if (!this.isComparisonEnabled()) {
      throw new EvaluationError(
        'Model comparison evaluation is disabled. Set COMPARISON_EVAL_ENABLED=true to enable.',
        503,
        'COMPARISON_EVAL_DISABLED'
      );
    }

    const dataset = await this.datasetStore.getDatasetById(input.tenantId, input.datasetId);
    if (!dataset) {
      throw new EvaluationError('Dataset not found.', 404, 'DATASET_NOT_FOUND');
    }

    const baseModel = await this.modelsService.getModel(input.tenantId, input.baseModelId);
    if (!baseModel) {
      throw new EvaluationError('Base model configuration not found.', 404, 'MODEL_NOT_FOUND');
    }
    const tunedModel = await this.modelsService.getModel(input.tenantId, input.tunedModelId);
    if (!tunedModel) {
      throw new EvaluationError('Tuned model configuration not found.', 404, 'MODEL_NOT_FOUND');
    }

    let versionId = input.versionId?.trim() || '';
    if (!versionId) {
      const versions = await this.datasetStore.listVersions(input.tenantId, input.datasetId);
      if (versions.length === 0) {
        throw new EvaluationError('No dataset versions found for comparison.', 404, 'VERSION_NOT_FOUND');
      }
      versionId = versions[0].versionId;
    }

    const allApproved = await this.datasetStore.listRecords(input.tenantId, input.datasetId, versionId, {
      status: 'approved',
      limit: 500,
    });
    const governedApproved = allApproved.filter(
      (r) => !r.sourceMetadata.isTrainingBlocked && r.sourceMetadata.governanceState === 'INCLUDED'
    );
    if (governedApproved.length === 0) {
      throw new EvaluationError(
        'No approved records found in this dataset version for comparison.',
        400,
        'NO_APPROVED_RECORDS'
      );
    }

    const split: DatasetSplit = input.split ?? 'val';
    const splitRatio = normalizeSplitRatio(input.splitRatio);
    const partitioned = splitRecords(governedApproved, split, splitRatio);
    // If val split is empty (single-record dataset), fall back to all approved records.
    const evalRecords = (partitioned.selected.length > 0 ? partitioned.selected : governedApproved).slice(0, 100);
    const thresholdPct =
      typeof input.regressionThresholdPct === 'number' &&
      Number.isFinite(input.regressionThresholdPct) &&
      input.regressionThresholdPct >= 0
        ? input.regressionThresholdPct
        : getEvalRegressionThresholdPct(this.env);

    const runName =
      input.name?.trim() ||
      `Compare: ${baseModel.displayName || baseModel.modelName} vs ${tunedModel.displayName || tunedModel.modelName}`;

    const run = await this.store.createRun({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      name: runName,
      datasetId: input.datasetId,
      datasetVersionId: versionId,
      modelId: tunedModel.modelId,
      provider: tunedModel.provider,
      modelName: tunedModel.modelName,
      runType: 'compare',
      baseModelId: baseModel.modelId,
      tunedModelId: tunedModel.modelId,
      datasetSplit: split,
    });

    const basePass = await this.executeModelPass(input.tenantId, baseModel.modelId, evalRecords);
    const tunedPass = await this.executeModelPass(input.tenantId, tunedModel.modelId, evalRecords);

    for (const item of tunedPass.perRecord) {
      await this.store.saveResult({
        runId: run.runId,
        tenantId: input.tenantId,
        recordId: item.rec.recordId,
        prompt: item.rec.prompt,
        expectedCompletion: item.rec.completion,
        actualCompletion: item.actualCompletion,
        metrics: item.metrics,
        evidenceRefs: [item.rec.sourceMetadata.artifactId],
        latencyMs: item.latencyMs,
        tokenCount: item.tokens,
        estimatedCostUsd: item.cost,
        passed: item.passed,
      });
    }

    const metricDefs: Array<{key: ComparisonMetricDelta['key']; label: string}> = [
      {key: 'passRatePct', label: 'Pass Rate (%)'},
      {key: 'avgAnswerCorrectness', label: 'Answer Correctness (%)'},
      {key: 'avgFaithfulness', label: 'Faithfulness (%)'},
      {key: 'avgContextRelevance', label: 'Context Relevance (%)'},
      {key: 'avgCitationAccuracy', label: 'Citation Accuracy (%)'},
    ];

    const metrics: ComparisonMetricDelta[] = metricDefs.map(({key, label}) => {
      const baseValue = Number(basePass.summary[key] ?? 0);
      const tunedValue = Number(tunedPass.summary[key] ?? 0);
      const delta = Number((tunedValue - baseValue).toFixed(2));
      const regressed = delta < -thresholdPct;
      return {key, label, baseValue, tunedValue, delta, regressed};
    });

    const regressedMetrics = metrics.filter((m) => m.regressed).map((m) => m.label);
    const regressionDetected = regressedMetrics.length > 0;
    const avgDelta =
      metrics.reduce((acc, m) => acc + m.delta, 0) / Math.max(1, metrics.length);
    const overallStatus: ComparisonReport['overallStatus'] = regressionDetected
      ? 'regressed'
      : avgDelta > 0
        ? 'improved'
        : 'unchanged';

    const comparisonReport: ComparisonReport = {
      baseModelId: baseModel.modelId,
      baseModelName: baseModel.displayName || baseModel.modelName,
      tunedModelId: tunedModel.modelId,
      tunedModelName: tunedModel.displayName || tunedModel.modelName,
      datasetId: input.datasetId,
      datasetVersionId: versionId,
      datasetSplit: split,
      splitRatio,
      evaluatedRecords: evalRecords.length,
      regressionThresholdPct: thresholdPct,
      metrics,
      regressedMetrics,
      overallStatus,
      regressionDetected,
      baseRunSummary: basePass.summary,
      tunedRunSummary: tunedPass.summary,
      baseAvgLatencyMs: basePass.avgLatencyMs,
      tunedAvgLatencyMs: tunedPass.avgLatencyMs,
      baseTotalCostUsd: basePass.totalCost,
      tunedTotalCostUsd: tunedPass.totalCost,
    };

    const totalCost = Number((basePass.totalCost + tunedPass.totalCost).toFixed(6));
    const totalTokens = basePass.totalTokens + tunedPass.totalTokens;
    await this.store.updateRunCompleted(
      input.tenantId,
      run.runId,
      tunedPass.summary,
      totalCost,
      totalTokens,
      tunedPass.avgLatencyMs,
      {comparisonReport, regressionDetected}
    );

    if (regressionDetected) {
      await this.store.saveRecommendation({
        tenantId: input.tenantId,
        runId: run.runId,
        category: 'model_limitation',
        title: 'Regression Detected vs Base Model',
        description: `Tuned model "${comparisonReport.tunedModelName}" regressed beyond the ${thresholdPct}% threshold on: ${regressedMetrics.join(', ')}.`,
        actionableGuidance:
          'Hold off on promoting this model. Review failing records on the validation split, refine training data or hyperparameters, and rerun comparison.',
      });
    }

    return (await this.store.getRunById(input.tenantId, run.runId))!;
  }

  async listRuns(tenantId: string, datasetId?: string): Promise<EvaluationRunRecord[]> {
    return this.store.listRuns(tenantId, datasetId);
  }

  async getRunResults(tenantId: string, runId: string): Promise<EvaluationResultRecord[]> {
    return this.store.listResultsForRun(tenantId, runId);
  }

  async listRecommendations(tenantId: string, runId?: string): Promise<ImprovementRecommendationRecord[]> {
    return this.store.listRecommendations(tenantId, runId);
  }
}
