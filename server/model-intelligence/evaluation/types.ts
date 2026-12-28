/**
 * OriginZero Model Intelligence — Phase 7 Model Evaluation & Benchmarking Types.
 */

export type EvaluationRunStatus = 'running' | 'completed' | 'failed';

export type EvaluationRunType = 'single' | 'compare';

export type ImprovementCategory = 'retrieval' | 'prompt' | 'dataset_quality' | 'model_limitation';

export interface EvaluationMetrics {
  answerCorrectness: number; // 0-100
  faithfulness: number; // 0-100
  contextRelevance: number; // 0-100
  citationAccuracy: number; // 0-100
  hallucinationIndicator: boolean;
  abstentionBehavior: boolean;
}

export interface EvaluationResultRecord {
  resultId: string;
  runId: string;
  tenantId: string;
  recordId: string;
  prompt: string;
  expectedCompletion: string;
  actualCompletion: string;
  metrics: EvaluationMetrics;
  evidenceRefs: string[];
  latencyMs: number;
  tokenCount: number;
  estimatedCostUsd: number;
  passed: boolean;
  createdAt: string;
}

export interface EvaluationRunMetricsSummary {
  totalEvaluated: number;
  passedCount: number;
  failedCount: number;
  passRatePct: number;
  avgAnswerCorrectness: number;
  avgFaithfulness: number;
  avgContextRelevance: number;
  avgCitationAccuracy: number;
}

export interface ComparisonMetricDelta {
  key:
    | 'passRatePct'
    | 'avgAnswerCorrectness'
    | 'avgFaithfulness'
    | 'avgContextRelevance'
    | 'avgCitationAccuracy';
  label: string;
  baseValue: number;
  tunedValue: number;
  delta: number;
  regressed: boolean;
}

export interface ComparisonReport {
  baseModelId: string;
  baseModelName: string;
  tunedModelId: string;
  tunedModelName: string;
  datasetId: string;
  datasetVersionId: string;
  datasetSplit: 'train' | 'val' | 'all';
  splitRatio: number;
  evaluatedRecords: number;
  regressionThresholdPct: number;
  metrics: ComparisonMetricDelta[];
  regressedMetrics: string[];
  overallStatus: 'improved' | 'unchanged' | 'regressed';
  regressionDetected: boolean;
  baseRunSummary: EvaluationRunMetricsSummary;
  tunedRunSummary: EvaluationRunMetricsSummary;
  baseAvgLatencyMs: number;
  tunedAvgLatencyMs: number;
  baseTotalCostUsd: number;
  tunedTotalCostUsd: number;
}

export interface EvaluationRunRecord {
  runId: string;
  tenantId: string;
  projectId: string | null;
  name: string;
  datasetId: string;
  datasetVersionId: string;
  modelId: string;
  provider: string;
  modelName: string;
  status: EvaluationRunStatus;
  runType: EvaluationRunType;
  baseModelId: string | null;
  tunedModelId: string | null;
  datasetSplit: 'train' | 'val' | 'all' | null;
  comparisonReport: ComparisonReport | null;
  regressionDetected: boolean;
  metricsSummary: EvaluationRunMetricsSummary;
  totalCostUsd: number;
  totalTokens: number;
  avgLatencyMs: number;
  createdAt: string;
  completedAt: string | null;
}

export interface ImprovementRecommendationRecord {
  recommendationId: string;
  tenantId: string;
  runId: string | null;
  category: ImprovementCategory;
  title: string;
  description: string;
  actionableGuidance: string;
  createdAt: string;
}

export class EvaluationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'EVALUATION_ERROR') {
    super(message);
    this.name = 'EvaluationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isComparisonEvalEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.COMPARISON_EVAL_ENABLED?.trim().toLowerCase() === 'true';
}

export function getEvalRegressionThresholdPct(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.EVAL_REGRESSION_THRESHOLD_PCT;
  if (raw === undefined || raw === null || raw === '') return 5;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return 5;
  return parsed;
}
