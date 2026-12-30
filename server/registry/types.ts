import {z} from 'zod';
import {PolicyModeSchema, type PolicyMode, type RetrievalLayer} from '../types.ts';

export const GLOBAL_TENANT_SCOPE = '__global__';
export const LEGACY_QUARANTINE_SCOPE = '__legacy_quarantined__';

export type CapabilityType =
  | 'robots'
  | 'sitemap'
  | 'llms_txt'
  | 'rss'
  | 'atom'
  | 'feed_json'
  | 'openapi'
  | 'json_ld'
  | 'opengraph'
  | 'canonical';

export type CapabilityStatus = 'discovered' | 'verified' | 'failed' | 'unknown';

export type DiscoveryMethod =
  | 'robots_directive'
  | 'html_link_rel'
  | 'well_known_probe'
  | 'passive_extraction';

export type SchedulerState = 'idle' | 'queued' | 'running' | 'backoff' | 'paused';

export type ConfidenceLabel = 'low_sample' | 'moderate' | 'high';

export type FreshnessStatus = 'measured' | 'header_hint' | 'sitemap_hint' | 'insufficient_data';

export const DiscoverRequestSchema = z.object({
  url: z.string().trim().min(1, 'Enter a valid URL starting with https:// or http://.').max(2048),
  refresh: z.boolean().optional().default(false),
});

export const RecommendRequestSchema = z.object({
  url: z.string().trim().min(1, 'Enter a valid URL starting with https:// or http://.').max(2048),
  policy: PolicyModeSchema.optional().default('balanced'),
});

export const DomainParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[a-zA-Z0-9.-]+$/, 'Invalid hostname format.');

export interface DiscoveryEvidenceRecord {
  evidenceId: string;
  capabilityId: string;
  hostname: string;
  discoveryMethod: DiscoveryMethod;
  sourceUrl: string;
  matchedSignal: string;
  httpStatus: number | null;
  observedAt: string;
}

export interface CapabilityRecord {
  capabilityId: string;
  hostname: string;
  pathPattern: string;
  capabilityType: CapabilityType;
  targetUrl: string;
  status: CapabilityStatus;
  httpStatus: number | null;
  contentType: string | null;
  metadata: Record<string, unknown>;
  failureReason: string | null;
  firstDiscoveredAt: string;
  lastVerifiedAt: string | null;
  lastCheckedAt: string;
  evidence?: DiscoveryEvidenceRecord[];
}

export interface MethodStat {
  count: number;
  successCount: number;
  failureCount: number;
  avgLatencyMs: number;
  avgQualityScore: number;
}

export interface DomainProfileRecord {
  domainKey: string;
  tenantScope: string;
  hostname: string;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  consecutiveFailures: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgQualityScore: number;
  confidence: number;
  recommendedLayer: RetrievalLayer | null;
  lastStatus: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface PathProfileRecord {
  profileKey: string;
  tenantScope: string;
  hostname: string;
  pathPattern: string;
  sampleCount: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  consecutiveFailures: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgQualityScore: number;
  browserEscalationCount: number;
  methods: Partial<Record<RetrievalLayer, MethodStat>>;
  latencySamples: number[];
  confidence: number;
  lastStatus: number | null;
  lastSeenAt: string;
}

export interface FreshnessObservationRecord {
  freshnessKey: string;
  tenantScope: string;
  hostname: string;
  pathPattern: string;
  etagSeenCount: number;
  lastModifiedSeenCount: number;
  revalidation304Count: number;
  noStoreCount: number;
  lastEtag: string | null;
  lastModifiedHeader: string | null;
  lastCacheControl: string | null;
  observedMaxAgeSec: number | null;
  lastContentHash: string | null;
  contentChangeCount: number;
  unchangedCheckCount: number;
  lastChangedAt: string | null;
  lastCheckedAt: string;
  changeIntervalsSec: number[];
}

export interface DiscoveryScheduleRecord {
  hostname: string;
  state: SchedulerState;
  probeIntervalSec: number;
  crawlDelaySec: number | null;
  consecutiveFailures: number;
  lastProbeAt: string | null;
  nextProbeAt: string;
  backoffUntil: string | null;
  lastError: string | null;
}

export interface FreshnessSummary {
  etagSupported: boolean;
  lastModifiedSupported: boolean;
  revalidation304Count: number;
  noStoreObserved: boolean;
  observedMaxAgeSec: number | null;
  contentChangeCount: number;
  unchangedCheckCount: number;
  estimatedUpdateIntervalSec: number | null;
  frequencySource: 'observed_hash_deltas' | 'cache_control_header' | 'sitemap_hint' | 'none';
  freshnessStatus: FreshnessStatus;
  lastChangedAt: string | null;
  lastCheckedAt: string | null;
}

export type EvidenceMaturityState = 'insufficient' | 'developing' | 'eligible' | 'suspended' | 'expired';

export interface StrategyEligibilityAssessment {
  maturityState: EvidenceMaturityState;
  eligibleForInfluence: boolean;
  sampleCount: number;
  successRate: number;
  confidence: number;
  spanHours: number;
  hoursSinceLastSeen: number;
  consecutiveFailures: number;
  suspensionReason: string | null;
}

export interface StrategyRecommendation {
  mode: 'recommendation_only';
  recommendedTier: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  recommendedLayer: RetrievalLayer;
  preferredSourceUrl: string | null;
  confidence: number;
  confidenceLabel: ConfidenceLabel;
  matchedScope: 'path_pattern' | 'domain_profile' | 'capability_hint' | 'cold_start';
  matchedPathPattern: string;
  eligibility: StrategyEligibilityAssessment;
  freshnessGuidance: {
    useConditionalHeaders: boolean;
    suggestedTtlSec: number | null;
    isVolatile: boolean;
    freshnessStatus: FreshnessStatus;
  };
  reasons: string[];
}

export interface PassiveRetrievalObservation {
  tenantId: string;
  url: string;
  hostname: string;
  selectedLayer: RetrievalLayer;
  tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  cacheStatus: string;
  httpStatus: number;
  latencyMs: number;
  qualityScore: number;
  contentHash: string;
  contentType: string;
  cacheControl: string;
  etag?: string;
  lastModified?: string;
  fallbackUsed: boolean;
  alternateFeedUrl?: string | null;
  hasJsonLd?: boolean;
  jsonLdType?: string | null;
  canonicalUrl?: string | null;
  ogDetected?: boolean;
  timedOut?: boolean;
  failed: boolean;
  observedAt?: string;
}

export interface DiscoveryRunResult {
  hostname: string;
  cached: boolean;
  probeDurationMs: number;
  discoveredCount: number;
  verifiedCount: number;
  failedCount: number;
  capabilities: CapabilityRecord[];
}

export interface DomainSummaryDto {
  hostname: string;
  totalRequests: number;
  successRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgQualityScore: number;
  confidence: number;
  confidenceLabel: ConfidenceLabel;
  capabilitiesSummary: {
    verified: CapabilityType[];
    discovered: CapabilityType[];
    failed: CapabilityType[];
  };
  recommendedLayer: RetrievalLayer | null;
  lastSeenAt: string;
}

export interface DomainDetailDto {
  hostname: string;
  reliability: {
    totalRequests: number;
    successCount: number;
    failureCount: number;
    timeoutCount: number;
    consecutiveFailures: number;
    successRate: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    avgQualityScore: number;
    confidence: number;
    confidenceLabel: ConfidenceLabel;
  };
  capabilities: CapabilityRecord[];
  pathProfiles: Array<{
    pathPattern: string;
    sampleCount: number;
    successCount: number;
    failureCount: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    avgQualityScore: number;
    browserEscalationCount: number;
    confidence: number;
    confidenceLabel: ConfidenceLabel;
    methods: Partial<Record<RetrievalLayer, MethodStat>>;
    lastSeenAt: string;
  }>;
  freshness: FreshnessSummary;
  schedule: DiscoveryScheduleRecord | null;
  recommendation: StrategyRecommendation;
}

export interface RecommendResponseDto {
  url: string;
  hostname: string;
  policy: PolicyMode;
  matchedPathPattern: string;
  mode: 'recommendation_only';
  recommendation: StrategyRecommendation;
}

export interface ShadowComparisonRecord {
  tenantScope: string;
  hostname: string;
  pathPattern: string;
  recommendedLayer: RetrievalLayer;
  recommendedTier: string;
  recommendationConfidence: number;
  confidenceLabel: ConfidenceLabel;
  evidenceSampleCount: number;
  matchedScope: string;
  actualLayer: RetrievalLayer;
  actualSuccess: boolean;
  actualQuality: number;
  actualLatencyMs: number;
  matched: boolean;
  consultationDurationMs: number;
  skipReason: string | null;
  timestamp: string;
}

export interface ShadowMetricsSummary {
  totalShadowConsultations: number;
  recommendationsGenerated: number;
  insufficientEvidenceCount: number;
  matchCount: number;
  mismatchCount: number;
  matchRatePct: number;
  mismatchRatePct: number;
  avgConfidence: number;
  consultationLatency: {
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
  };
  recommendedMethodCounts: Record<string, number>;
  actualMethodCounts: Record<string, number>;
  recentComparisons: ShadowComparisonRecord[];
  activeRouting?: {
    mode: 'shadow' | 'advisory' | 'enforce';
    enabled: boolean;
    hintsEvaluatedCount: number;
    hintsAppliedCount: number;
    hintsAcceptedCount: number;
    acceptanceRatePct: number;
  };
}
