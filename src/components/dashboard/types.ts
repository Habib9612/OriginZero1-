export type ConsoleSectionId =
  | 'overview'
  | 'model-intelligence'
  | 'projects'
  | 'keys'
  | 'playground'
  | 'requests'
  | 'intelligence'
  | 'watches'
  | 'temporal'
  | 'vault'
  | 'spaces'
  | 'retrieval'
  | 'models'
  | 'workspace'
  | 'connectors'
  | 'training'
  | 'evaluation'
  | 'modelops'
  | 'benchmarks'
  | 'billing'
  | 'commercial-admin'
  | 'platform-analytics'
  | 'settings'
  | 'mcp'
  | 'integrations'
  | 'discovery'
  | 'gie-ontology'
  | 'gie-entities'
  | 'gie-graph'
  | 'gie-verification'
  | 'gie-acquisition';

export interface ProjectSummary {
  projectId: string;
  orgId: string;
  name: string;
  environment: 'development' | 'production';
  createdAt: string;
  updatedAt: string;
  keyCount: number;
  requestCount: number;
  costUnitsSum: number;
}

export interface ApiKeySummary {
  keyId: string;
  tenantId: string;
  orgId: string | null;
  projectId: string | null;
  environment: 'development' | 'production';
  keyPrefix: string | null;
  label: string;
  isAdmin: boolean;
  isRevoked: boolean;
  revokedAt: string | null;
  concurrencyLimit: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface TraceStepDto {
  stage: string;
  outcome: 'hit' | 'pass' | 'escalate' | 'skipped' | 'error';
  durationMs: number;
  detail: string;
  qualityScore?: number;
}

export interface RequestListItem {
  requestId: string;
  traceId: string;
  projectId: string | null;
  apiKeyId: string | null;
  hostname: string;
  url: string;
  policy: string | null;
  httpStatus: number | null;
  resultStatus: string;
  errorCode: string | null;
  errorMessage: string | null;
  layer: string;
  cacheStatus: string;
  latencyMs: number;
  qualityScore: number;
  retryCount: number;
  browserExecuted: boolean;
  failed: boolean;
  costUnits: number;
  estimatedCostPer1k: string;
  timestamp: string;
}

export interface RequestDetail extends RequestListItem {
  tenantId: string;
  contentType: string | null;
  steps: TraceStepDto[];
  decision: {
    selectedLayer?: string;
    reason?: string;
    fallbackUsed?: boolean;
    resultStatus?: string;
    latencyMs?: number;
    qualityScore?: number;
    beforeEscalationQualityScore?: number;
    afterEscalationQualityScore?: number;
    resourceCostPer1k?: string;
  } | null;
  markdownPreview: string | null;
}

export interface OverviewResponse {
  tenantId: string;
  orgId: string;
  kpis: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    successRatePct: number;
    cacheHitRatePct: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    activeProjects: number;
    activeApiKeys: number;
    costUnitsUsed: number;
    monthlyRequestLimit: number;
    monthlyCreditLimit: number;
  };
  layerDistribution: Array<{ layer: string; count: number; avgLatencyMs: number; pct: number }>;
  recentRequests: RequestListItem[];
  runtime: {
    cacheBackend: string;
    browserMode: string;
  };
  onboarding: {
    hasProject: boolean;
    hasApiKey: boolean;
    hasSuccessfulRequest: boolean;
  };
}

export interface AnalyticsResponse {
  days: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRatePct: number;
  cacheHits: number;
  cacheHitRatePct: number;
  browserExecutions: number;
  browserEscalationRatePct: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgQualityScore: number;
  costUnitsTotal: number;
  layerDistribution: Array<{ layer: string; count: number; avgLatencyMs: number; pct: number }>;
  domainBreakdown: Array<{
    hostname: string;
    requests: number;
    failures: number;
    avgLatencyMs: number;
    cacheHits: number;
  }>;
  dailySeries: Array<{
    date: string;
    requests: number;
    failed: number;
    cacheHits: number;
    browserExecutions: number;
    avgLatencyMs: number;
    costUnits: number;
  }>;
}

export interface BillingSummaryResponse {
  billingConfigured: boolean;
  portalConfigured?: boolean;
  webhookConfigured: boolean;
  subscription: {
    orgId: string;
    planCode: string;
    planName: string;
    monthlyPriceUsd: number | null;
    status: string;
    monthlyRequestLimit: number;
    monthlyCreditLimit: number;
    maxProjects: number;
    maxApiKeys: number;
    retentionDays: number;
    currentPeriodStart: string;
    currentPeriodEnd: string;
  };
  usage: {
    requestsUsed: number;
    requestsLimit: number;
    requestsRemaining: number;
    creditsUsed: number;
    creditsLimit: number;
    creditsRemaining: number;
    cacheHits: number;
    failedRequests: number;
    activeProjects: number;
    maxProjects: number;
    activeApiKeys: number;
    maxApiKeys: number;
  };
  catalog: Array<{
    code: string;
    name: string;
    monthlyPriceUsd: number | null;
    monthlyRequestLimit: number;
    monthlyCreditLimit: number;
    maxProjects: number;
    maxApiKeys: number;
    retentionDays: number;
    concurrencyLimit: number;
    rateLimitPerMin: number;
    isConfigurableProposal: boolean;
    features: string[];
  }>;
  invoices: Array<{
    invoiceId: string;
    planCode: string;
    amountCents: number;
    currency: string;
    status: string;
    periodStart: string;
    periodEnd: string;
    externalUrl: string | null;
    createdAt: string;
  }>;
}
