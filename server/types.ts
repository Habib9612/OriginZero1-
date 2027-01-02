import {z} from 'zod';

export type PolicyMode = 'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness';

export type RetrievalLayer =
  | 'ghost_cache'
  | 'ghost_revalidated'
  | 'lite_feed'
  | 'lite_http'
  | 'edge_feed_upgrade'
  | 'live_browser';

export type CacheStatus = 'HIT' | 'REVALIDATED_304' | 'MISS' | 'BYPASS';

export const PolicyModeSchema = z.enum([
  'balanced',
  'lowest_cost',
  'lowest_latency',
  'max_freshness',
]);

export const BrowserActionItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('click'),
    selector: z.string().trim().min(1).max(256),
    timeoutMs: z.number().int().min(100).max(5000).optional(),
  }),
  z.object({
    type: z.literal('type'),
    selector: z.string().trim().min(1).max(256),
    text: z.string().min(1).max(1000),
    timeoutMs: z.number().int().min(100).max(5000).optional(),
  }),
  z.object({
    type: z.literal('scroll'),
    y: z.number().int().min(-50000).max(50000).optional(),
    x: z.number().int().min(-50000).max(50000).optional(),
  }),
  z.object({
    type: z.literal('wait_for_selector'),
    selector: z.string().trim().min(1).max(256),
    timeoutMs: z.number().int().min(100).max(5000).optional(),
  }),
  z.object({
    type: z.literal('screenshot'),
    fullPage: z.boolean().optional(),
  }),
]);

export const BrowserActionsSchema = z.array(BrowserActionItemSchema).min(1).max(10);

export const BrowserActionsRequestSchema = z.object({
  url: z.string().trim().min(1, 'Enter a valid URL starting with https:// or http://.').max(2048),
  actions: BrowserActionsSchema,
  policy: PolicyModeSchema.default('max_freshness'),
  projectId: z.string().trim().max(64).optional(),
});

export const RetrieveRequestSchema = z.object({
  url: z.string().trim().min(1, 'Enter a valid URL starting with https:// or http://.').max(2048),
  policy: PolicyModeSchema.default('balanced'),
  bypassCache: z.boolean().optional().default(false),
  allowBrowser: z.boolean().optional(),
  maxAgeSeconds: z.number().int().min(0).max(86400).optional(),
  projectId: z.string().trim().max(64).optional(),
  actions: BrowserActionsSchema.optional(),
});

export const CacheInvalidateSchema = z.object({
  url: z.string().trim().min(1).max(2048).optional(),
  all: z.boolean().optional(),
});

export const WaitlistRequestSchema = z.object({
  email: z.string().trim().email('Please enter a valid work email address.').max(254),
  workload: z.string().trim().min(1, 'Please select a workload type.').max(120),
  volume: z.string().trim().min(1, 'Please select monthly volume.').max(120),
  referralCode: z.string().trim().max(128).optional(),
  utmSource: z.string().trim().max(128).optional(),
  utmCampaign: z.string().trim().max(128).optional(),
  signupPage: z.string().trim().max(256).optional(),
});

export const ApiKeyScopeSchema = z.enum(['read', 'write']);
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

export const CreateApiKeySchema = z.object({
  label: z.string().trim().min(2, 'Key label must be at least 2 characters.').max(64),
  projectId: z.string().trim().max(64).optional(),
  environment: z.enum(['development', 'production']).optional(),
  scopes: z.array(ApiKeyScopeSchema).min(1).max(2).optional(),
});

export const EmailTestRequestSchema = z.object({
  to: z.string().trim().email('Please enter a valid recipient email address.').max(254),
  subject: z.string().trim().min(1).max(160).optional(),
  message: z.string().trim().min(1).max(2000).optional(),
});

export interface TraceStep {
  stage: string;
  outcome: 'hit' | 'pass' | 'escalate' | 'skipped' | 'error';
  durationMs: number;
  detail: string;
  qualityScore?: number;
}

export interface QualityReport {
  score: number;
  wordCount: number;
  sentenceCount: number;
  headingCount: number;
  textToHtmlRatio: number;
  hasSpaMarkers: boolean;
  hasChallengeMarkers: boolean;
  hasAlternateFeed: boolean;
  alternateFeedUrl: string | null;
  sufficient: boolean;
  reasons: string[];
}

export interface SirRoutingHintTrace {
  recommendedStartLayer: RetrievalLayer;
  confidence: number;
  applied: boolean;
  mode?: 'shadow' | 'advisory' | 'enforce';
  sampleSize?: number;
  reason?: string;
}

export interface DecisionRecord {
  selectedLayer: RetrievalLayer;
  reason: string;
  previousAttempts: TraceStep[];
  fallbackUsed: boolean;
  resultStatus: 'success' | 'access_restricted' | 'rate_limited' | 'failed';
  latencyMs: number;
  qualityScore: number;
  beforeEscalationQualityScore?: number;
  afterEscalationQualityScore?: number;
  resourceCostPer1k: string;
  sirHint?: SirRoutingHintTrace;
}

export interface RetrievalResult {
  live: boolean;
  requestId: string;
  traceId: string;
  url: string;
  policy: PolicyMode;
  httpStatus: number;
  selectedTier: string;
  selectedLayer: RetrievalLayer;
  tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  cacheStatus: CacheStatus;
  reason: string;
  latencyMs: number;
  estimatedCostPer1k: string;
  browserBaselineCostPer1k: string;
  savingsPct: number;
  qualityScore: number;
  beforeEscalationQualityScore?: number;
  afterEscalationQualityScore?: number;
  fallbackUsed: boolean;
  retryCount: number;
  contentHash: string;
  contentType: string;
  cacheControl: string;
  headers?: Record<string, string>;
  screenshots?: string[];
  steps: TraceStep[];
  decision: DecisionRecord;
  sirHint?: SirRoutingHintTrace;
  markdown: string;
  structuredJson: Record<string, unknown>;
}

export interface OriginProfile {
  hostname: string;
  recommendedTier: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  requiresBrowser: boolean;
  knownFeedUrl: string | null;
  avgQualityScore: number;
  avgLatencyMs: number;
  successCount: number;
  failureCount: number;
  lastStatus: number;
  lastUpdatedAt: number;
}

export interface TenantContext {
  tenantId: string;
  authMode: 'api_key' | 'admin_key' | 'preview_session' | 'customer_session';
  label: string;
  concurrencyLimit: number;
  orgId?: string;
  orgRole?: string | null;
  projectId?: string | null;
  apiKeyId?: string | null;
  environment?: 'development' | 'production';
  userId?: string | null;
  sessionId?: string | null;
  csrfToken?: string | null;
  emailVerified?: boolean;
  scopes?: string[];
}

export interface CacheStats {
  backend: 'valkey' | 'memory';
  tenantId: string;
  hits: number;
  misses: number;
  revalidations304: number;
  stores: number;
  invalidations: number;
  tenantEntries: number;
  totalEntries: number;
  bytesApprox: number;
}
