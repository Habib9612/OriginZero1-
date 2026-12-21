/**
 * OriginZero Model Intelligence — Phase 7 Model Evaluation & Benchmarking Types.
 */

export type EvaluationRunStatus = 'running' | 'completed' | 'failed';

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
