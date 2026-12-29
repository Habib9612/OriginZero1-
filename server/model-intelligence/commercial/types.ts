/**
 * OriginZero Phase 10 — Commercial Platform, Usage Metering, Billing & Quotas Types.
 */

export type CommercialPlanCode = 'FREE' | 'DEVELOPER' | 'PRO' | 'BUSINESS' | 'ENTERPRISE';

export type SubscriptionLifecycleStatus =
  | 'trial'
  | 'active'
  | 'past_due'
  | 'suspended'
  | 'cancelled'
  | 'expired';

export type BillingInterval = 'monthly' | 'annual';

export type UsageCategory =
  | 'api_request'
  | 'web_retrieval'
  | 'workspace_request'
  | 'model_inference'
  | 'tokens_input'
  | 'tokens_output'
  | 'connector_sync'
  | 'document_ingestion'
  | 'storage_bytes'
  | 'dataset_generation'
  | 'model_evaluation'
  | 'monitoring_operation'
  | 'fine_tuning'
  | 'watch_check'
  | 'delta_delivery';

export type InvoiceStatus =
  | 'draft'
  | 'open'
  | 'finalized'
  | 'paid'
  | 'past_due'
  | 'void'
  | 'refunded'
  | 'partially_refunded';

export type PaymentProviderId = 'stripe' | 'paddle' | 'adyen' | 'manual_invoice';

export interface PlanOverageConfig {
  requestPer1kCents?: number;
  tokenPer1mCents?: number;
  storagePerGbMonthCents?: number;
  evalRunCents?: number;
  connectorSyncCents?: number;
  note?: string;
}

export interface CommercialPlanRecord {
  planCode: string;
  displayName: string;
  description: string;
  pricingVersion: string;
  monthlyPriceCents: number | null;
  annualPriceCents: number | null;
  includedRequests: number;
  includedTokens: number;
  includedStorageBytes: number;
  maxProjects: number;
  maxApiKeys: number;
  maxConnectors: number;
  maxSpaces: number;
  maxEvalRuns: number;
  maxMonitoringRules: number;
  maxWatches?: number;
  maxWatchChecksPerDay?: number;
  maxLiveChecksPerDay?: number;
  maxConcurrency: number;
  rateLimitPerMin: number;
  defaultSpendingLimitCents: number | null;
  retentionDays: number;
  overage: PlanOverageConfig;
  features: string[];
  sortOrder: number;
  isCustom: boolean;
  isActive: boolean;
  isInitialTierTemplate: boolean;
  updatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillingAccountRecord {
  tenantId: string;
  billingEmail: string | null;
  companyName: string | null;
  countryCode: string;
  taxId: string | null;
  currency: string;
  preferredProvider: PaymentProviderId;
  providerCustomerId: string | null;
  monthlySpendingLimitCents: number | null;
  softAlertThresholdPct: number;
  allowTemporaryOverage: boolean;
  overageGracePct: number;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CommercialSubscriptionRecord {
  subscriptionId: string;
  tenantId: string;
  planCode: string;
  pricingVersion: string;
  billingInterval: BillingInterval;
  status: SubscriptionLifecycleStatus;
  provider: string;
  providerSubscriptionId: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  suspendedAt: string | null;
  expiredAt: string | null;
  graceUntil: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionItemRecord {
  itemId: string;
  subscriptionId: string;
  tenantId: string;
  itemCode: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  billingInterval: BillingInterval;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface UsageMeterRecord {
  meterCode: string;
  displayName: string;
  usageCategory: UsageCategory;
  unit: string;
  aggregationType: 'sum' | 'max' | 'count';
  defaultUnitPriceCents: number;
  description: string;
  isActive: boolean;
  createdAt: string;
}

export interface UsageEventInput {
  tenantId: string;
  projectId?: string | null;
  apiKeyId?: string | null;
  usageCategory: UsageCategory;
  operationId: string;
  meterCode?: string;
  quantity: number;
  unit?: string;
  unitPriceCents?: number;
  pricingVersion?: string;
  idempotencyKey: string;
  providerName?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}

export interface UsageEventRecord {
  eventId: string;
  tenantId: string;
  projectId: string;
  apiKeyId: string | null;
  usageCategory: UsageCategory;
  operationId: string;
  meterCode: string;
  quantity: number;
  unit: string;
  unitPriceCents: number;
  ratedCostCents: number;
  pricingVersion: string;
  idempotencyKey: string;
  periodKey: string;
  providerName: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
  recordedAt: string;
}

export interface UsageAggregationRecord {
  aggregationId: string;
  tenantId: string;
  projectId: string;
  periodKey: string;
  usageCategory: UsageCategory;
  providerName: string;
  unit: string;
  totalQuantity: number;
  estimatedCostCents: number;
  eventCount: number;
  updatedAt: string;
}

export interface QuotaPolicyRecord {
  policyId: string;
  tenantId: string;
  monthlyRequestLimit: number | null;
  monthlyTokenLimit: number | null;
  storageLimitBytes: number | null;
  maxConcurrentRequests: number | null;
  maxConnectors: number | null;
  maxEvalRuns: number | null;
  maxSpaces: number | null;
  maxMonitoringRules: number | null;
  monthlySpendingLimitCents: number | null;
  softWarningPct: number;
  allowOverage: boolean;
  overageGracePct: number;
  overrideReason: string | null;
  updatedByUserId: string | null;
  updatedAt: string;
}

export interface InvoiceLineItem {
  description: string;
  category: string;
  quantity: number;
  unit: string;
  unitPriceCents: number;
  amountCents: number;
}

export interface CommercialInvoiceRecord {
  invoiceId: string;
  tenantId: string;
  subscriptionId: string | null;
  planCode: string;
  billingInterval: BillingInterval;
  periodStart: string;
  periodEnd: string;
  status: InvoiceStatus;
  currency: string;
  subtotalCents: number;
  usageChargesCents: number;
  adjustmentsCents: number;
  totalCents: number;
  amountPaidCents: number;
  amountRefundedCents: number;
  provider: string;
  externalInvoiceId: string | null;
  hostedUrl: string | null;
  lineItems: InvoiceLineItem[];
  finalizedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentEventRecord {
  paymentEventId: string;
  tenantId: string | null;
  invoiceId: string | null;
  provider: string;
  externalEventId: string;
  eventType: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded' | 'replayed_ignored';
  amountCents: number;
  currency: string;
  failureCode: string | null;
  failureReason: string | null;
  payloadHash: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
  createdAt: string;
}

export interface BillingAdjustmentRecord {
  adjustmentId: string;
  tenantId: string;
  invoiceId: string | null;
  adjustmentType: 'credit' | 'debit' | 'refund' | 'waiver';
  amountCents: number;
  currency: string;
  reason: string;
  createdByUserId: string | null;
  createdAt: string;
}

export interface ProductAnalyticsEventRecord {
  analyticsId: string;
  tenantId: string;
  userId: string | null;
  projectId: string | null;
  eventName: string;
  milestoneStep: string | null;
  properties: Record<string, unknown>;
  occurredAt: string;
}

export interface QuotaCheckRequest {
  tenantId: string;
  category?: UsageCategory;
  projectedRequests?: number;
  projectedTokens?: number;
  projectedStorageBytes?: number;
  projectedSpendCents?: number;
  currentConcurrency?: number;
  resourceCountType?: 'projects' | 'api_keys' | 'connectors' | 'spaces' | 'eval_runs' | 'monitoring_rules' | 'watches';
  currentResourceCount?: number;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: string;
  code?: 'QUOTA_EXCEEDED' | 'SPENDING_LIMIT_EXCEEDED' | 'SUBSCRIPTION_SUSPENDED' | 'PLAN_LIMIT_REACHED' | 'CONCURRENCY_LIMIT_REACHED';
  statusCode?: 402 | 403 | 429;
  softWarning: boolean;
  warnings: string[];
  effectiveLimits: {
    monthlyRequestLimit: number;
    monthlyTokenLimit: number;
    storageLimitBytes: number;
    maxProjects: number;
    maxApiKeys: number;
    maxConnectors: number;
    maxSpaces: number;
    maxEvalRuns: number;
    maxMonitoringRules: number;
    maxWatches: number;
    maxWatchChecksPerDay: number;
    maxLiveChecksPerDay: number;
    maxConcurrency: number;
    monthlySpendingLimitCents: number | null;
    allowOverage: boolean;
    overageGracePct: number;
    softWarningPct: number;
  };
  currentUsage: {
    requests: number;
    tokens: number;
    storageBytes: number;
    estimatedSpendCents: number;
  };
}

export interface OnboardingChecklistStep {
  stepNumber: number;
  key:
    | 'register_account'
    | 'verify_email'
    | 'create_organization'
    | 'create_project'
    | 'choose_plan'
    | 'generate_api_key'
    | 'connect_source'
    | 'configure_model'
    | 'first_api_request'
    | 'evidence_response_viewed';
  title: string;
  description: string;
  completed: boolean;
  isPrimaryMilestone?: boolean;
  recommendedAction?: string;
  sectionTarget?: string;
}

export interface OnboardingStateResponse {
  tenantId: string;
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  activated: boolean;
  primaryMilestoneKey: 'first_api_request';
  steps: OnboardingChecklistStep[];
  summary: {
    projectsCount: number;
    apiKeysCount: number;
    planCode: string;
    connectorsCount: number;
    vaultFilesCount: number;
    modelsCount: number;
    totalRequests: number;
    successfulRequests: number;
    evidenceResponsesCount: number;
  };
}

export class CommercialError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(message: string, statusCode = 400, code = 'COMMERCIAL_ERROR') {
    super(message);
    this.name = 'CommercialError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
