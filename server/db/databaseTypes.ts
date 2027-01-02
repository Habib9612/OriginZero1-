/**
 * Database abstraction contracts for OriginZero.
 * Supports interchangeable SQLite (local/test) and PostgreSQL / Google Cloud SQL (production) drivers.
 */
import type {GhostFieldRecord} from '../memory/ghostFieldCore.ts';
import type {
  CapabilityRecord,
  DiscoveryEvidenceRecord,
  DiscoveryScheduleRecord,
  DomainProfileRecord,
  FreshnessObservationRecord,
  PathProfileRecord,
} from '../registry/types.ts';

export type DatabaseDriverType = 'sqlite' | 'postgres';

export interface DatabaseConfig {
  driver: DatabaseDriverType;
  sqlitePath?: string;
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean | {rejectUnauthorized: boolean};
  maxConnections?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

export interface TableInventoryItem {
  tableName: string;
  category: 'auth' | 'saas' | 'retrieval' | 'intelligence' | 'benchmark' | 'memory' | 'business';
  primaryKey: string[];
  foreignKeys: Array<{fromColumn: string; toTable: string; toColumn: string; onDelete?: string}>;
  uniqueIndexes: string[][];
  regularIndexes: string[][];
  sensitivity: 'high' | 'medium' | 'low';
  writeFrequency: 'high' | 'medium' | 'low';
  readFrequency: 'high' | 'medium' | 'low';
  requiresTransaction: boolean;
}

export interface MigrationSummary {
  sourceDriver: DatabaseDriverType;
  targetDriver: DatabaseDriverType;
  startedAt: string;
  completedAt?: string;
  success: boolean;
  tablesProcessed: number;
  totalRowsMigrated: number;
  tableDetails: Record<
    string,
    {
      sourceCount: number;
      targetCount: number;
      checksumMatch: boolean;
      status: 'migrated' | 'skipped' | 'failed';
      error?: string;
    }
  >;
  errors: string[];
}

export interface UserRecord {
  id: string;
  email: string;
  name: string | null;
  passwordHash: string | null;
  role: string;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  defaultOrgId: string | null;
  termsAcceptedAt: string | null;
  createdAt: string;
}

export interface TenantDeletionResult {
  deleted: boolean;
  deletedUser: boolean;
  deletedOrgIds: string[];
  purgedTables: string[];
  storageTargets: Array<{storageDriver: string; storageKey: string}>;
}

export interface CustomerSessionRecord {
  sessionId: string;
  userId: string;
  activeOrgId: string | null;
  csrfToken: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CustomerSessionSummary {
  sessionId: string;
  activeOrgId: string | null;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export type ProductIntent = 'agents' | 'models';

export interface OrganizationRecord {
  orgId: string;
  name: string;
  slug: string;
  ownerUserId: string;
  productIntent?: ProductIntent | null;
  firstRetrievalAt?: string | null;
  createdAt: string;
}

export interface ActivationOrganizationItem {
  orgId: string;
  name: string;
  slug: string;
  productIntent: ProductIntent | null;
  createdAt: string;
  firstRetrievalAt: string | null;
  timeToFirstRetrievalSeconds: number | null;
}

export interface ActivationSummaryRecord {
  totalOrganizations: number;
  activatedOrganizations: number;
  activationRatePct: number;
  medianTimeToFirstRetrievalSeconds: number | null;
  recentOrganizations: ActivationOrganizationItem[];
}

export interface OrganizationMemberWithOrg {
  orgId: string;
  name: string;
  slug: string;
  role: string;
  productIntent?: ProductIntent | null;
  createdAt: string;
}

export interface ProjectRecord {
  projectId: string;
  orgId: string;
  name: string;
  environment: 'development' | 'production';
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummaryRecord extends ProjectRecord {
  keyCount: number;
  requestCount: number;
  costUnitsSum: number;
}

export interface ApiKeyRecord {
  keyHash: string;
  keyId: string;
  keyPrefix: string | null;
  tenantId: string;
  orgId: string | null;
  projectId: string | null;
  userId: string | null;
  environment: 'development' | 'production';
  label: string;
  isAdmin: boolean;
  isRevoked: boolean;
  revokedAt: string | null;
  concurrencyLimit: number;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ApiKeySummaryRecord {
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
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface SubscriptionRecord {
  orgId: string;
  planCode: string;
  status: string;
  provider: string | null;
  providerCustomerId: string | null;
  providerSubscriptionId: string | null;
  monthlyRequestLimit: number;
  monthlyCreditLimit: number;
  maxProjects: number;
  maxApiKeys: number;
  retentionDays: number;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  updatedAt: string;
}

export interface InvoiceSummaryRecord {
  invoiceId: string;
  planCode: string;
  amountCents: number;
  currency: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  externalUrl: string | null;
  createdAt: string;
}

export interface AuditLogRecord {
  auditId: string;
  userId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface UsageStatisticsRecord {
  tenantId: string;
  date: string;
  requestsCount: number;
  cacheHitsCount: number;
  bytesServed: number;
  costUnitsSum: number;
  failedCount: number;
}

export interface RetrievalHistorySummaryItem {
  requestId: string;
  url: string;
  layer: string;
  cacheStatus: string;
  latencyMs: number;
  qualityScore: number;
  timestamp: string;
}

export interface RetrievalHistoryQueryInput {
  tenantId: string;
  projectId?: string;
  status?: string;
  layer?: string;
  cacheStatus?: string;
  domain?: string;
  search?: string;
  errorType?: string;
  fromIso?: string;
  toIso?: string;
  limit?: number;
  offset?: number;
}

export interface RetrievalHistoryQueryItem {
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

export interface RetrievalDetailRecord {
  requestId: string;
  traceId: string;
  tenantId: string;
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
  contentType: string | null;
  steps: unknown[];
  decision: Record<string, unknown> | null;
  markdownPreview: string | null;
  timestamp: string;
}

export interface OverviewAnalyticsResult {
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
  layerDistribution: Array<{layer: string; count: number; avgLatencyMs: number; pct: number}>;
  domainBreakdown: Array<{hostname: string; requests: number; failures: number; avgLatencyMs: number; cacheHits: number}>;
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

export interface GhostFieldUpsertInput {
  tenantId: string;
  projectId: string | null;
  hostname: string;
  url: string;
  entityKey: string;
  fieldName: string;
  valueText: string;
  valueType: string;
  contentHash: string;
  confidence: number;
  sourceLayer: string;
  extractionMethod: string;
  verified: boolean;
  observedAt: string;
  ttlSeconds: number;
  requestId?: string | null;
}

export interface GhostFieldHistoryItem {
  historyId: string;
  fieldId: string;
  fieldName: string;
  oldValueText: string | null;
  newValueText: string;
  observedAt: string;
  confidence: number;
  sourceLayer: string;
}

export interface IDatabase {
  readonly driver: DatabaseDriverType;
  runInTransaction<T>(fn: () => T): Promise<T> | T;
  close(): Promise<void> | void;
  checkHealth(): Promise<{healthy: boolean; driver: string; details?: Record<string, unknown>}>;

  // API Keys
  saveApiKey(record: {
    keyHash: string;
    keyId?: string;
    keyPrefix?: string | null;
    tenantId: string;
    orgId?: string | null;
    projectId?: string | null;
    userId?: string | null;
    environment?: 'development' | 'production';
    label: string;
    isAdmin: boolean;
    isRevoked?: boolean;
    concurrencyLimit: number;
    scopes?: string[];
    createdAt: string;
    lastUsedAt?: string | null;
    rotatedFromKeyId?: string | null;
  }): Promise<void> | void;
  getApiKey(keyHash: string): Promise<ApiKeyRecord | null> | ApiKeyRecord | null;
  getApiKeyById(keyId: string): Promise<ApiKeyRecord | null> | ApiKeyRecord | null;
  touchApiKeyLastUsed(keyHash: string, usedAt?: string): Promise<void> | void;
  listApiKeys(
    tenantId?: string,
    filter?: {projectId?: string; includeRevoked?: boolean}
  ): Promise<ApiKeySummaryRecord[]> | ApiKeySummaryRecord[];
  renameApiKey(keyId: string, label: string): Promise<boolean> | boolean;
  revokeApiKey(keyHash: string): Promise<boolean> | boolean;
  revokeApiKeyById(keyId: string): Promise<boolean> | boolean;
  revokeApiKeysByTenantId(tenantId: string): Promise<boolean> | boolean;
  countActiveApiKeysForOrg(orgId: string): Promise<number> | number;
  revokeStaleAdminKeys(activeKeyHash: string): Promise<void> | void;

  // Waitlist
  saveWaitlist(record: {
    email: string;
    workload: string;
    volume: string;
    submittedAt: string;
  }): Promise<void> | void;
  listWaitlist(): Promise<Array<{email: string; workload: string; volume: string; submittedAt: string}>> | Array<{
    email: string;
    workload: string;
    volume: string;
    submittedAt: string;
  }>;

  // Retrieval History & Usage
  saveRetrievalHistory(record: {
    requestId: string;
    traceId: string;
    tenantId: string;
    projectId?: string | null;
    apiKeyId?: string | null;
    hostname: string;
    url?: string | null;
    policy?: string | null;
    httpStatus?: number | null;
    resultStatus?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    layer: string;
    cacheStatus: string;
    latencyMs: number;
    qualityScore: number;
    retryCount: number;
    browserExecuted: boolean;
    failed: boolean;
    timestamp: string;
    costUnits?: number;
    estimatedCostPer1k?: string;
    stepsJson?: string | null;
    decisionJson?: string | null;
    markdownPreview?: string | null;
    contentType?: string | null;
  }): Promise<void> | void;
  incrementUsageStatistics(input: {
    tenantId: string;
    timestamp: string;
    cacheHit: boolean;
    costUnits: number;
    failed: boolean;
  }): Promise<void> | void;
  getUsageStatistics(tenantId: string, date?: string): Promise<UsageStatisticsRecord[]> | UsageStatisticsRecord[];
  listRetrievalHistoryForTenant(
    tenantId: string,
    limit?: number,
    projectId?: string
  ): Promise<RetrievalHistorySummaryItem[]> | RetrievalHistorySummaryItem[];
  queryRetrievalHistory(
    input: RetrievalHistoryQueryInput
  ): Promise<{items: RetrievalHistoryQueryItem[]; total: number}> | {items: RetrievalHistoryQueryItem[]; total: number};
  getRetrievalDetail(
    tenantId: string,
    requestId: string
  ): Promise<RetrievalDetailRecord | null> | RetrievalDetailRecord | null;
  getRetrievalTrace(
    requestId: string,
    opts: {tenantId: string; orgId?: string | null; projectId?: string | null}
  ): Promise<RetrievalDetailRecord | null> | RetrievalDetailRecord | null;
  getOverviewAndAnalytics(
    tenantId: string,
    opts?: {projectId?: string; days?: number}
  ): Promise<OverviewAnalyticsResult> | OverviewAnalyticsResult;

  // Website Intelligence Profiles
  saveIntelligenceProfile(profile: {
    hostname: string;
    recommendedTier: string;
    requiresBrowser: boolean;
    knownFeedUrl: string | null;
    avgQualityScore: number;
    avgLatencyMs: number;
    successCount: number;
    failureCount: number;
    lastStatus: number;
    lastUpdatedAt: number;
  }): Promise<void> | void;
  getIntelligenceProfile(hostname: string): Promise<any | null> | any | null;
  listIntelligenceProfiles(): Promise<any[]> | any[];

  // Source Intelligence Registry (SIR)
  upsertSirDomainProfile(record: DomainProfileRecord): Promise<void> | void;
  getSirDomainProfile(tenantScope: string, hostname: string): Promise<DomainProfileRecord | null> | DomainProfileRecord | null;
  listSirDomainProfiles(
    tenantScope: string,
    limit?: number,
    search?: string
  ): Promise<DomainProfileRecord[]> | DomainProfileRecord[];
  upsertSirCapability(record: CapabilityRecord, tenantScope?: string): Promise<string> | string;
  listSirCapabilities(hostname: string, tenantScope?: string): Promise<CapabilityRecord[]> | CapabilityRecord[];
  insertSirDiscoveryEvidence(ev: DiscoveryEvidenceRecord, tenantScope?: string): Promise<void> | void;
  listSirEvidenceForDomain(
    hostname: string,
    limit?: number,
    tenantScope?: string
  ): Promise<DiscoveryEvidenceRecord[]> | DiscoveryEvidenceRecord[];
  upsertSirPathProfile(record: PathProfileRecord): Promise<void> | void;
  getSirPathProfile(
    tenantScope: string,
    hostname: string,
    pathPattern: string
  ): Promise<PathProfileRecord | null> | PathProfileRecord | null;
  listSirPathProfiles(tenantScope: string, hostname: string): Promise<PathProfileRecord[]> | PathProfileRecord[];
  upsertSirFreshness(record: FreshnessObservationRecord): Promise<void> | void;
  getSirFreshness(
    tenantScope: string,
    hostname: string,
    pathPattern: string
  ): Promise<FreshnessObservationRecord | null> | FreshnessObservationRecord | null;
  listSirFreshnessForDomain(
    tenantScope: string,
    hostname: string
  ): Promise<FreshnessObservationRecord[]> | FreshnessObservationRecord[];
  upsertSirSchedule(record: DiscoveryScheduleRecord): Promise<void> | void;
  getSirSchedule(hostname: string): Promise<DiscoveryScheduleRecord | null> | DiscoveryScheduleRecord | null;
  listDueSirSchedules(nowIso: string, limit?: number): Promise<DiscoveryScheduleRecord[]> | DiscoveryScheduleRecord[];
  listAllKnownSirHostnames(limit?: number, tenantScope?: string): Promise<string[]> | string[];

  // Benchmarks
  saveBenchmarkRun(run: any, results: any[]): Promise<void> | void;
  listBenchmarkRuns(
    limit?: number,
    opts?: {tenantId?: string; projectId?: string; isAdmin?: boolean}
  ): Promise<any[]> | any[];
  getBenchmarkRun(runId: string): Promise<{run: any; results: any[]} | null> | {run: any; results: any[]} | null;

  // Users & Customer Auth
  createUser(record: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role?: string;
    emailVerified?: boolean;
    defaultOrgId?: string | null;
    termsAcceptedAt?: string | null;
    createdAt?: string;
  }): Promise<void> | void;
  deleteTenantAccount(input: {
    orgId: string;
    userId: string;
  }): Promise<TenantDeletionResult> | TenantDeletionResult;
  getUserByEmail(email: string): Promise<UserRecord | null> | UserRecord | null;
  getUserById(userId: string): Promise<UserRecord | null> | UserRecord | null;
  updateUserProfile(userId: string, updates: {name?: string; defaultOrgId?: string}): Promise<boolean> | boolean;
  markUserEmailVerified(userId: string): Promise<boolean> | boolean;
  updateUserPasswordHash(userId: string, passwordHash: string): Promise<boolean> | boolean;
  saveAuthToken(record: {
    tokenHash: string;
    userId: string;
    purpose: 'email_verification' | 'password_reset';
    expiresAt: string;
    createdAt?: string;
  }): Promise<void> | void;
  consumeAuthToken(
    tokenHash: string,
    purpose: 'email_verification' | 'password_reset'
  ): Promise<{userId: string} | null> | {userId: string} | null;
  saveCustomerSession(record: {
    sessionId: string;
    userId: string;
    tokenHash: string;
    activeOrgId: string;
    csrfToken: string;
    userAgent: string | null;
    ipAddress: string | null;
    expiresAt: string;
    createdAt?: string;
  }): Promise<void> | void;
  getCustomerSessionByTokenHash(tokenHash: string): Promise<CustomerSessionRecord | null> | CustomerSessionRecord | null;
  listCustomerSessionsForUser(userId: string): Promise<CustomerSessionSummary[]> | CustomerSessionSummary[];
  revokeCustomerSessionById(sessionId: string, userId: string): Promise<boolean> | boolean;
  revokeAllCustomerSessionsForUser(userId: string, exceptSessionId?: string): Promise<number> | number;
  cleanupExpiredAuthState(options?: {
    revokedSessionRetentionDays?: number;
    usedTokenRetentionDays?: number;
    nowIso?: string;
  }): Promise<{deletedTokens: number; deletedSessions: number}> | {deletedTokens: number; deletedSessions: number};

  // Organizations & Projects
  createOrganizationWithOwner(record: {
    orgId: string;
    name: string;
    slug: string;
    ownerUserId: string;
    productIntent?: ProductIntent | null;
    createdAt?: string;
  }): Promise<void> | void;
  getOrganization(orgId: string): Promise<OrganizationRecord | null> | OrganizationRecord | null;
  listOrganizationsForUser(userId: string): Promise<OrganizationMemberWithOrg[]> | OrganizationMemberWithOrg[];
  getOrganizationMember(
    orgId: string,
    userId: string
  ): Promise<{orgId: string; userId: string; role: string} | null> | {orgId: string; userId: string; role: string} | null;
  upsertOrganizationMember(orgId: string, userId: string, role: string): Promise<void> | void;
  removeOrganizationMember(orgId: string, userId: string): Promise<boolean> | boolean;
  updateOrganizationName(orgId: string, name: string): Promise<boolean> | boolean;
  recordOrganizationFirstRetrieval(orgId: string, timestampIso: string): Promise<boolean> | boolean;
  getActivationSummary(): Promise<ActivationSummaryRecord> | ActivationSummaryRecord;
  createProject(record: {
    projectId: string;
    orgId: string;
    name: string;
    environment: 'development' | 'production';
    createdByUserId?: string | null;
    createdAt?: string;
  }): Promise<ProjectRecord> | ProjectRecord;
  getProject(projectId: string): Promise<ProjectRecord | null> | ProjectRecord | null;
  listProjectsForOrg(orgId: string): Promise<ProjectSummaryRecord[]> | ProjectSummaryRecord[];
  updateProject(
    projectId: string,
    orgId: string,
    updates: {name?: string; environment?: 'development' | 'production'}
  ): Promise<boolean> | boolean;
  countProjectsForOrg(orgId: string): Promise<number> | number;

  // Billing, Audit & Feedback
  getSubscription(orgId: string): Promise<SubscriptionRecord | null> | SubscriptionRecord | null;
  upsertSubscription(record: {
    orgId: string;
    planCode: string;
    status: string;
    provider?: string | null;
    providerCustomerId?: string | null;
    providerSubscriptionId?: string | null;
    monthlyRequestLimit: number;
    monthlyCreditLimit: number;
    maxProjects: number;
    maxApiKeys: number;
    retentionDays: number;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd?: boolean;
  }): Promise<void> | void;
  updateSubscriptionMonthlyLimit(orgId: string, monthlyRequestLimit: number): Promise<boolean> | boolean;
  getMonthlyUsageSummary(
    tenantId: string,
    periodStartIso: string
  ): Promise<{requestsCount: number; cacheHitsCount: number; costUnitsSum: number; failedCount: number}> | {
    requestsCount: number;
    cacheHitsCount: number;
    costUnitsSum: number;
    failedCount: number;
  };
  saveInvoice(record: {
    invoiceId: string;
    orgId: string;
    planCode: string;
    amountCents: number;
    currency?: string;
    status: string;
    periodStart: string;
    periodEnd: string;
    externalInvoiceId?: string | null;
    externalUrl?: string | null;
    createdAt?: string;
  }): Promise<void> | void;
  listInvoicesForOrg(orgId: string): Promise<InvoiceSummaryRecord[]> | InvoiceSummaryRecord[];
  recordWebhookEventOnce(
    eventId: string,
    provider: string,
    eventType: string,
    payloadHash: string
  ): Promise<boolean> | boolean;
  recordAuditLog(record: {
    auditId: string;
    orgId?: string | null;
    userId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
    createdAt?: string;
  }): Promise<void> | void;
  listAuditLogsForOrg(orgId: string, limit?: number): Promise<AuditLogRecord[]> | AuditLogRecord[];
  saveBetaFeedback(record: {
    feedbackId: string;
    orgId?: string | null;
    userId?: string | null;
    category: string;
    message: string;
    url?: string | null;
  }): Promise<void> | void;

  // GHOST Field Memory
  upsertGhostField(
    input: GhostFieldUpsertInput
  ): Promise<{written: boolean; changed: boolean; fieldId: string}> | {written: boolean; changed: boolean; fieldId: string};
  readGhostFieldsForUrl(
    tenantId: string,
    url: string,
    opts?: {projectId?: string | null; onlyFresh?: boolean}
  ): Promise<GhostFieldRecord[]> | GhostFieldRecord[];
  getGhostFieldHistory(
    tenantId: string,
    fieldId: string,
    limit?: number,
    opts?: {projectId?: string | null}
  ): Promise<GhostFieldHistoryItem[]> | GhostFieldHistoryItem[];
}
