/**
 * OriginZero Model Intelligence — Phase 8 Continuous Intelligence,
 * AI Observability & ModelOps Type Definitions.
 *
 * Aligns with OpenTelemetry GenAI (`gen_ai.*`) and OpenInference (`llm.*`, `retriever.*`)
 * semantic conventions while preserving strict OriginZero tenant/project isolation and
 * zero-leakage governance rules.
 */

export type TraceOperationType =
  | 'connector_sync'
  | 'document_extraction'
  | 'knowledge_indexing'
  | 'retrieval'
  | 'workspace_chat'
  | 'byom_inference'
  | 'dataset_generation'
  | 'model_evaluation'
  | 'dataset_export'
  | 'monitoring_run'
  | 'diagnostics';

export type TraceStatus = 'ok' | 'error';

export type ErrorCategory =
  | 'none'
  | 'auth_error'
  | 'permission_denied'
  | 'rate_limit'
  | 'timeout'
  | 'upstream_provider_error'
  | 'connector_error'
  | 'extraction_error'
  | 'embedding_error'
  | 'retrieval_empty'
  | 'citation_validation_failed'
  | 'governance_blocked'
  | 'validation_error'
  | 'internal_error';

export type CostSource = 'litellm' | 'customer_configured' | 'estimated' | 'unknown';

export interface ObservabilitySpanRecord {
  spanId: string;
  traceId: string;
  parentSpanId: string | null;
  tenantId: string;
  spanName: string;
  operationStage: string;
  status: TraceStatus;
  errorCategory: ErrorCategory | null;
  errorMessage: string | null;
  durationMs: number;
  attributes: Record<string, string | number | boolean | null>;
  startedAt: string;
  completedAt: string;
}

export interface ObservabilityTraceRecord {
  traceId: string;
  correlationId: string;
  tenantId: string;
  projectId: string | null;
  actorType: string;
  actorId: string;
  operationType: TraceOperationType;
  status: TraceStatus;
  errorCategory: ErrorCategory | null;
  errorMessage: string | null;
  provider: string | null;
  modelName: string | null;
  modelId: string | null;
  retrievalStrategy: string | null;
  connectorId: string | null;
  spaceId: string | null;
  workspaceId: string | null;
  datasetId: string | null;
  datasetVersionId: string | null;
  evidenceRefs: string[];
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
  costSource: CostSource;
  durationMs: number;
  metadata: Record<string, unknown>;
  retentionExpiresAt: string | null;
  startedAt: string;
  completedAt: string;
  createdAt: string;
}

export interface ObservabilityMetricRecord {
  metricId: string;
  tenantId: string;
  projectId: string | null;
  metricName: string;
  metricType: 'counter' | 'gauge' | 'histogram';
  value: number;
  dimensions: Record<string, string>;
  windowStart: string;
  windowEnd: string;
  createdAt: string;
}

export interface ObservabilitySettingsRecord {
  tenantId: string;
  traceRetentionDays: number;
  metricRetentionDays: number;
  storePromptPreviews: boolean;
  notificationPreferences: {
    dashboardEnabled: boolean;
    emailEnabled: boolean;
    emailRecipients: string[];
    webhookEnabled: boolean;
    webhookUrl: string | null;
    minSeverity: AlertSeverity;
  };
  updatedByUserId: string | null;
  updatedAt: string;
}

export type MonitoringRuleType =
  | 'continuous_eval'
  | 'freshness'
  | 'drift'
  | 'cost'
  | 'latency';

export type MonitoringCadence =
  | 'manual'
  | 'daily'
  | 'weekly'
  | 'on_source_update'
  | 'on_model_change'
  | 'on_prompt_change'
  | 'on_retrieval_change';

export interface MonitoringThresholds {
  minFaithfulness?: number;
  minCitationAccuracy?: number;
  minAnswerCorrectness?: number;
  minContextRelevance?: number;
  minPassRatePct?: number;
  maxLatencyMs?: number;
  maxEstimatedCostUsd?: number;
  maxStaleHours?: number;
  minFreshnessScore?: number;
  minQualityScore?: number;
}

export interface MonitoringRuleRecord {
  ruleId: string;
  tenantId: string;
  projectId: string | null;
  name: string;
  ruleType: MonitoringRuleType;
  scheduleCadence: MonitoringCadence;
  datasetId: string | null;
  datasetVersionId: string | null;
  modelId: string | null;
  workspaceId: string | null;
  connectorId: string | null;
  spaceId: string | null;
  thresholds: MonitoringThresholds;
  notificationChannels: string[];
  isEnabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ThresholdBreach {
  metricName: string;
  thresholdValue: number;
  actualValue: number;
  operator: 'lt' | 'gt';
  severity: AlertSeverity;
  message: string;
}

export interface MonitoringRunRecord {
  runId: string;
  ruleId: string;
  tenantId: string;
  projectId: string | null;
  triggerReason: string;
  status: 'running' | 'passed' | 'breached' | 'failed';
  checksExecuted: number;
  breachesDetected: number;
  evalRunId: string | null;
  summary: {
    breaches: ThresholdBreach[];
    comparisonDelta?: {
      previousEvalRunId: string;
      passRateDelta: number;
      correctnessDelta: number;
      faithfulnessDelta: number;
      latencyDeltaMs: number;
      costDeltaUsd: number;
    } | null;
    driftId?: string | null;
    diagnosticIds?: string[];
    error?: string;
  };
  startedAt: string;
  completedAt: string | null;
}

export type AlertSeverity = 'info' | 'warning' | 'critical';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export interface AlertRecord {
  alertId: string;
  tenantId: string;
  projectId: string | null;
  ruleId: string | null;
  monitoringRunId: string | null;
  sourceComponent: string;
  severity: AlertSeverity;
  status: AlertStatus;
  title: string;
  description: string;
  metricName: string | null;
  thresholdValue: number | null;
  actualValue: number | null;
  affectedResourceType: string | null;
  affectedResourceId: string | null;
  diagnosticReportId: string | null;
  acknowledgedByUserId: string | null;
  acknowledgedAt: string | null;
  resolvedByUserId: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertEventRecord {
  eventId: string;
  alertId: string;
  tenantId: string;
  eventType: 'created' | 'notified' | 'acknowledged' | 'resolved' | 'escalated';
  actorId: string | null;
  channel: string | null;
  outcome: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface DriftFinding {
  category: 'source_freshness' | 'data_quality' | 'knowledge_quality' | 'governance';
  severity: AlertSeverity;
  code: string;
  title: string;
  description: string;
  resourceType: string;
  resourceId: string;
  measuredValue?: number | string;
}

export interface DriftReportRecord {
  driftId: string;
  tenantId: string;
  projectId: string | null;
  scopeType: 'tenant' | 'space' | 'connector' | 'temporal' | 'dataset';
  scopeId: string | null;
  status: 'healthy' | 'warning' | 'critical';
  freshnessScore: number;
  qualityScore: number;
  knowledgeScore: number;
  governanceScore: number;
  staleResourcesCount: number;
  failedSyncsCount: number;
  extractionFailuresCount: number;
  emptyDocsCount: number;
  outdatedChunksCount: number;
  missingEmbeddingsCount: number;
  brokenEvidenceCount: number;
  revokedAccessCount: number;
  trainingBlockedCount: number;
  findings: DriftFinding[];
  createdAt: string;
}

export interface SupportingEvidenceItem {
  source: string;
  recordId: string;
  summary: string;
  timestamp?: string;
}

export interface DiagnosticReportRecord {
  diagnosticId: string;
  tenantId: string;
  projectId: string | null;
  alertId: string | null;
  evalRunId: string | null;
  traceId: string | null;
  problemSummary: string;
  affectedComponent: string;
  likelyCause: string;
  confidenceLevel: 'high' | 'medium' | 'low';
  supportingEvidence: SupportingEvidenceItem[];
  recommendedAction: string;
  deterministicRulesMatched: string[];
  createdAt: string;
}

export interface ModelPerformanceSummary {
  modelId: string | null;
  provider: string;
  modelName: string;
  requestVolume: number;
  successCount: number;
  errorCount: number;
  successRatePct: number;
  errorRatePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgRetrievalLatencyMs: number;
  avgInferenceLatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  configuredCostUsd: number;
  estimatedCostUsd: number;
  costSource: CostSource;
  evalRunCount: number;
  latestPassRatePct: number | null;
  avgFaithfulness: number | null;
  avgCitationAccuracy: number | null;
  abstentionRatePct: number | null;
  degradationDetected: boolean;
  degradationReason: string | null;
}

export interface ModelOpsDashboardOverview {
  generatedAt: string;
  tenantId: string;
  projectId: string | null;
  systemHealth: {
    status: 'healthy' | 'degraded' | 'critical';
    openAlertsCritical: number;
    openAlertsWarning: number;
    totalTraces24h: number;
    traceErrorRatePct: number;
    avgPipelineLatencyMs: number;
  };
  connectors: {
    total: number;
    connected: number;
    failed: number;
    staleCount: number;
    recentJobs: Array<{
      jobId: string;
      connectorId: string;
      status: string;
      failedCount: number;
      completedAt: string | null;
    }>;
  };
  retrieval: {
    totalRuns: number;
    cacheHitRatePct: number;
    degradedLexicalRatePct: number;
    avgLatencyMs: number;
    totalChunks: number;
    activeChunks: number;
    missingEmbeddingsCount: number;
    totalEvidenceRecords: number;
  };
  dataFreshnessAndQuality: {
    latestDriftReport: DriftReportRecord | null;
    temporalMonitorsCount: number;
    temporalRecentChangesCount: number;
    extractionFailedCount: number;
    extractionTotalCount: number;
    trainingBlockedDocsCount: number;
    excludedDocsCount: number;
  };
  models: ModelPerformanceSummary[];
  costIntelligence: {
    totalConfiguredCostUsd: number;
    totalEstimatedCostUsd: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    embeddingCostUsd: number;
    evaluationCostUsd: number;
    byProvider: Array<{
      provider: string;
      costUsd: number;
      costSource: CostSource;
      tokens: number;
      requests: number;
    }>;
  };
  recentEvaluations: Array<{
    runId: string;
    name: string;
    provider: string;
    modelName: string;
    passRatePct: number;
    avgFaithfulness: number;
    avgCitationAccuracy: number;
    avgLatencyMs: number;
    totalCostUsd: number;
    createdAt: string;
  }>;
}

export class ObservabilityError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'OBSERVABILITY_ERROR') {
    super(message);
    this.name = 'ObservabilityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
