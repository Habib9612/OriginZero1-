import type {PolicyMode, RetrievalLayer} from '../types.ts';
import {findBestMatchingPattern, normalizePathPattern} from './pathMatcher.ts';
import type {
  CapabilityRecord,
  ConfidenceLabel,
  DomainProfileRecord,
  FreshnessObservationRecord,
  FreshnessSummary,
  MethodStat,
  PathProfileRecord,
  StrategyRecommendation,
  StrategyEligibilityAssessment,
  EvidenceMaturityState,
} from './types.ts';

export function calculateConfidence(
  totalRequests: number,
  successCount: number,
  consecutiveFailures: number
): {confidence: number; confidenceLabel: ConfidenceLabel} {
  if (totalRequests <= 0) {
    return {confidence: 0, confidenceLabel: 'low_sample'};
  }
  const sampleMaturity = Math.min(1, totalRequests / 20);
  const reliabilityRatio = Math.max(0, Math.min(1, successCount / totalRequests));
  const failurePenalty = Math.max(0.1, 1 - consecutiveFailures * 0.2);
  const raw = sampleMaturity * reliabilityRatio * failurePenalty;
  const confidence = Number(Math.max(0, Math.min(1, raw)).toFixed(2));

  let confidenceLabel: ConfidenceLabel = 'low_sample';
  if (totalRequests >= 3 && confidence >= 0.7) {
    confidenceLabel = 'high';
  } else if (totalRequests >= 3 && confidence >= 0.35) {
    confidenceLabel = 'moderate';
  }

  return {confidence, confidenceLabel};
}

const CHANGEFREQ_TO_SECONDS: Record<string, number> = {
  always: 60,
  hourly: 3600,
  daily: 86400,
  weekly: 604800,
  monthly: 2592000,
  yearly: 31536000,
};

export function summarizeFreshness(
  freshness: FreshnessObservationRecord | null,
  sitemapCap?: CapabilityRecord | null
): FreshnessSummary {
  if (!freshness) {
    const sitemapFreqs = Array.isArray(sitemapCap?.metadata?.changeFreqs)
      ? (sitemapCap!.metadata.changeFreqs as string[])
      : [];
    const mappedHint = sitemapFreqs
      .map((f) => CHANGEFREQ_TO_SECONDS[f])
      .find((v) => typeof v === 'number');

    if (mappedHint) {
      return {
        etagSupported: false,
        lastModifiedSupported: false,
        revalidation304Count: 0,
        noStoreObserved: false,
        observedMaxAgeSec: null,
        contentChangeCount: 0,
        unchangedCheckCount: 0,
        estimatedUpdateIntervalSec: mappedHint,
        frequencySource: 'sitemap_hint',
        freshnessStatus: 'sitemap_hint',
        lastChangedAt: null,
        lastCheckedAt: null,
      };
    }

    return {
      etagSupported: false,
      lastModifiedSupported: false,
      revalidation304Count: 0,
      noStoreObserved: false,
      observedMaxAgeSec: null,
      contentChangeCount: 0,
      unchangedCheckCount: 0,
      estimatedUpdateIntervalSec: null,
      frequencySource: 'none',
      freshnessStatus: 'insufficient_data',
      lastChangedAt: null,
      lastCheckedAt: null,
    };
  }

  const etagSupported = freshness.etagSeenCount > 0 || freshness.revalidation304Count > 0;
  const lastModifiedSupported = freshness.lastModifiedSeenCount > 0;
  const noStoreObserved = freshness.noStoreCount > 0;

  let estimatedUpdateIntervalSec: number | null = null;
  let frequencySource: FreshnessSummary['frequencySource'] = 'none';
  let freshnessStatus: FreshnessSummary['freshnessStatus'] = 'insufficient_data';

  if (freshness.contentChangeCount >= 2 && freshness.changeIntervalsSec.length > 0) {
    const sorted = [...freshness.changeIntervalsSec].sort((a, b) => a - b);
    estimatedUpdateIntervalSec = sorted[Math.floor(sorted.length / 2)];
    frequencySource = 'observed_hash_deltas';
    freshnessStatus = 'measured';
  } else if (freshness.observedMaxAgeSec !== null && freshness.observedMaxAgeSec >= 0) {
    estimatedUpdateIntervalSec = freshness.observedMaxAgeSec;
    frequencySource = 'cache_control_header';
    freshnessStatus = 'header_hint';
  } else {
    const sitemapFreqs = Array.isArray(sitemapCap?.metadata?.changeFreqs)
      ? (sitemapCap!.metadata.changeFreqs as string[])
      : [];
    const mappedHint = sitemapFreqs
      .map((f) => CHANGEFREQ_TO_SECONDS[f])
      .find((v) => typeof v === 'number');
    if (mappedHint) {
      estimatedUpdateIntervalSec = mappedHint;
      frequencySource = 'sitemap_hint';
      freshnessStatus = 'sitemap_hint';
    }
  }

  return {
    etagSupported,
    lastModifiedSupported,
    revalidation304Count: freshness.revalidation304Count,
    noStoreObserved,
    observedMaxAgeSec: freshness.observedMaxAgeSec,
    contentChangeCount: freshness.contentChangeCount,
    unchangedCheckCount: freshness.unchangedCheckCount,
    estimatedUpdateIntervalSec,
    frequencySource,
    freshnessStatus,
    lastChangedAt: freshness.lastChangedAt,
    lastCheckedAt: freshness.lastCheckedAt,
  };
}

function tierForLayer(layer: RetrievalLayer): 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser' {
  if (layer === 'ghost_cache' || layer === 'ghost_revalidated' || layer === 'lite_feed' || layer === 'edge_feed_upgrade') {
    return 'tier_1_feed';
  }
  if (layer === 'live_browser') {
    return 'tier_3_browser';
  }
  return 'tier_2_http';
}

function selectBestMethodFromStats(
  methods: Partial<Record<RetrievalLayer, MethodStat>>,
  policy: PolicyMode
): {layer: RetrievalLayer; stat: MethodStat} | null {
  const candidates = (Object.entries(methods) as Array<[RetrievalLayer, MethodStat | undefined]>).filter(
    (entry): entry is [RetrievalLayer, MethodStat] =>
      Boolean(entry[1] && entry[1].count > 0 && entry[0] !== 'ghost_cache' && entry[0] !== 'ghost_revalidated')
  );

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const [layerA, statA] = a;
    const [layerB, statB] = b;

    if (policy === 'lowest_cost') {
      if (layerA === 'live_browser' && layerB !== 'live_browser') return 1;
      if (layerB === 'live_browser' && layerA !== 'live_browser') return -1;
    }

    const rateA = statA.successCount / Math.max(1, statA.count);
    const rateB = statB.successCount / Math.max(1, statB.count);

    // Prefer higher quality + success rate, breaking ties by lower cost & latency
    const scoreA = rateA * 50 + statA.avgQualityScore * 0.5 - (layerA === 'live_browser' ? 12 : 0) - statA.avgLatencyMs / 250;
    const scoreB = rateB * 50 + statB.avgQualityScore * 0.5 - (layerB === 'live_browser' ? 12 : 0) - statB.avgLatencyMs / 250;
    return scoreB - scoreA;
  });

  return {layer: candidates[0][0], stat: candidates[0][1]};
}

export function recommendRetrievalStrategy(params: {
  url: string;
  policy: PolicyMode;
  domainProfile: DomainProfileRecord | null;
  pathProfiles: PathProfileRecord[];
  capabilities: CapabilityRecord[];
  freshnessRecords: FreshnessObservationRecord[];
}): StrategyRecommendation {
  const targetPattern = normalizePathPattern(params.url);
  const {record: matchedPath} = findBestMatchingPattern(params.pathProfiles, params.url);
  const matchedFreshness =
    params.freshnessRecords.find((f) => f.pathPattern === (matchedPath?.pathPattern ?? targetPattern)) ??
    params.freshnessRecords[0] ??
    null;

  const sitemapCap =
    params.capabilities.find((c) => c.capabilityType === 'sitemap' && c.status === 'verified') ?? null;
  const freshnessSummary = summarizeFreshness(matchedFreshness, sitemapCap);

  const verifiedFeed = params.capabilities.find(
    (c) =>
      (c.capabilityType === 'rss' || c.capabilityType === 'atom' || c.capabilityType === 'feed_json') &&
      c.status === 'verified'
  );
  const verifiedLlms = params.capabilities.find(
    (c) => c.capabilityType === 'llms_txt' && c.status === 'verified'
  );
  const verifiedOpenApi = params.capabilities.find(
    (c) => c.capabilityType === 'openapi' && c.status === 'verified'
  );

  const preferredSourceUrl = verifiedFeed?.targetUrl ?? verifiedLlms?.targetUrl ?? verifiedOpenApi?.targetUrl ?? null;

  const reasons: string[] = [];
  let recommendedLayer: RetrievalLayer = 'lite_http';
  let matchedScope: StrategyRecommendation['matchedScope'] = 'cold_start';
  let confidence = 0;
  let confidenceLabel: ConfidenceLabel = 'low_sample';

  // 1. Path-level telemetry has highest specificity when sufficient samples exist
  if (matchedPath && matchedPath.sampleCount >= 2) {
    matchedScope = 'path_pattern';
    const conf = calculateConfidence(
      matchedPath.sampleCount,
      matchedPath.successCount,
      matchedPath.consecutiveFailures
    );
    confidence = conf.confidence;
    confidenceLabel = conf.confidenceLabel;

    const bestMethod = selectBestMethodFromStats(matchedPath.methods, params.policy);
    if (bestMethod) {
      recommendedLayer = bestMethod.layer;
      reasons.push(
        `Path pattern ${matchedPath.pathPattern} succeeded ${bestMethod.stat.successCount}/${bestMethod.stat.count} times via ${bestMethod.layer} (${bestMethod.stat.avgQualityScore}/100 avg quality, ${bestMethod.stat.avgLatencyMs}ms avg latency).`
      );
    } else if (matchedPath.browserEscalationCount > matchedPath.sampleCount / 2 && params.policy !== 'lowest_cost') {
      recommendedLayer = 'live_browser';
      reasons.push(
        `Path pattern ${matchedPath.pathPattern} required browser escalation in ${matchedPath.browserEscalationCount}/${matchedPath.sampleCount} runs.`
      );
    }
  } else if (params.domainProfile && params.domainProfile.totalRequests >= 2) {
    // 2. Domain-level telemetry fallback
    matchedScope = 'domain_profile';
    const conf = calculateConfidence(
      params.domainProfile.totalRequests,
      params.domainProfile.successCount,
      params.domainProfile.consecutiveFailures
    );
    confidence = conf.confidence;
    confidenceLabel = conf.confidenceLabel;
    recommendedLayer = params.domainProfile.recommendedLayer ?? 'lite_http';

    reasons.push(
      `Domain ${params.domainProfile.hostname} recorded ${params.domainProfile.successCount}/${params.domainProfile.totalRequests} successful retrievals (${params.domainProfile.avgQualityScore}/100 avg quality, ${params.domainProfile.avgLatencyMs}ms avg latency).`
    );
  } else if (verifiedFeed || verifiedLlms || verifiedOpenApi) {
    // 3. Verified capability hint before heavy telemetry exists
    matchedScope = 'capability_hint';
    confidence = 0.25;
    confidenceLabel = 'low_sample';
    if (verifiedFeed) {
      recommendedLayer = 'edge_feed_upgrade';
      reasons.push(
        `Verified ${verifiedFeed.capabilityType.toUpperCase()} feed discovered at ${verifiedFeed.targetUrl}; direct feed retrieval avoids HTML/browser overhead.`
      );
    } else if (verifiedLlms) {
      recommendedLayer = 'lite_http';
      reasons.push(
        `Verified llms.txt index discovered at ${verifiedLlms.targetUrl}; direct HTTP retrieval can consume structured markdown links.`
      );
    } else if (verifiedOpenApi) {
      recommendedLayer = 'lite_feed';
      reasons.push(`Verified OpenAPI specification discovered at ${verifiedOpenApi.targetUrl}.`);
    }
  } else {
    // 4. Cold start
    reasons.push(
      'Insufficient historical observations for this domain/path; recommend probing via LITE HTTP first with EDGE quality validation.'
    );
  }

  if (matchedScope !== 'capability_hint' && verifiedFeed) {
    reasons.push(`Verified ${verifiedFeed.capabilityType.toUpperCase()} source available at ${verifiedFeed.targetUrl}.`);
  }
  if (verifiedLlms && matchedScope !== 'capability_hint') {
    reasons.push(`Verified llms.txt documentation manifest available at ${verifiedLlms.targetUrl}.`);
  }

  if (params.policy === 'lowest_cost' && recommendedLayer === 'live_browser') {
    recommendedLayer = 'lite_http';
    reasons.push('Policy lowest_cost avoids headless browser recommendation; downgraded suggestion to lite_http.');
  }

  if (freshnessSummary.etagSupported || freshnessSummary.lastModifiedSupported) {
    reasons.push(
      `Origin exposes conditional validation headers (${[
        freshnessSummary.etagSupported ? 'ETag' : null,
        freshnessSummary.lastModifiedSupported ? 'Last-Modified' : null,
      ]
        .filter(Boolean)
        .join(' & ')}); GHOST 304 revalidation is supported.`
    );
  }

  const eligibility = evaluateStrategyEligibility({
    domainProfile: params.domainProfile,
    pathProfile: matchedPath,
  });

  return {
    mode: 'recommendation_only',
    recommendedTier: tierForLayer(recommendedLayer),
    recommendedLayer,
    preferredSourceUrl,
    confidence,
    confidenceLabel,
    matchedScope,
    matchedPathPattern: matchedPath?.pathPattern ?? targetPattern,
    eligibility,
    freshnessGuidance: {
      useConditionalHeaders: freshnessSummary.etagSupported || freshnessSummary.lastModifiedSupported,
      suggestedTtlSec: freshnessSummary.observedMaxAgeSec ?? freshnessSummary.estimatedUpdateIntervalSec,
      isVolatile: freshnessSummary.noStoreObserved,
      freshnessStatus: freshnessSummary.freshnessStatus,
    },
    reasons,
  };
}

export function evaluateStrategyEligibility(params: {
  domainProfile: DomainProfileRecord | null;
  pathProfile: PathProfileRecord | null;
}): StrategyEligibilityAssessment {
  const profile = params.domainProfile;
  const path = params.pathProfile;

  const sampleCount = profile?.totalRequests ?? path?.sampleCount ?? 0;
  const successCount = profile?.successCount ?? path?.successCount ?? 0;
  const failureCount = profile?.failureCount ?? path?.failureCount ?? 0;
  const successRate = sampleCount > 0 ? Number((successCount / sampleCount).toFixed(3)) : 0;
  const consecutiveFailures = profile?.consecutiveFailures ?? path?.consecutiveFailures ?? 0;
  const confidence = profile?.confidence ?? path?.confidence ?? 0;

  const firstSeenAt = profile?.firstSeenAt ?? path?.lastSeenAt ?? null;
  const lastSeenAt = profile?.lastSeenAt ?? path?.lastSeenAt ?? null;

  const spanMs = firstSeenAt && lastSeenAt ? Math.max(0, Date.parse(lastSeenAt) - Date.parse(firstSeenAt)) : 0;
  const spanHours = Number((spanMs / (1000 * 3600)).toFixed(1));
  const hoursSinceLastSeen = lastSeenAt ? Number(((Date.now() - Date.parse(lastSeenAt)) / (1000 * 3600)).toFixed(1)) : 999999;

  let maturityState: EvidenceMaturityState = 'insufficient';
  let suspensionReason: string | null = null;

  const isStale = hoursSinceLastSeen > 72;
  const hasActiveRegression = consecutiveFailures > 0 || successRate < 0.90;

  if (sampleCount < 10) {
    maturityState = 'insufficient';
  } else if (isStale && hasActiveRegression) {
    maturityState = 'expired';
    suspensionReason = `Profile stale: last observed ${hoursSinceLastSeen} hours ago (>72h threshold); Active regression detected: ${consecutiveFailures} consecutive failure(s), success rate ${Math.round(successRate * 100)}%.`;
  } else if (isStale) {
    maturityState = 'expired';
    suspensionReason = `Profile stale: last observed ${hoursSinceLastSeen} hours ago (>72h threshold).`;
  } else if (consecutiveFailures > 0) {
    maturityState = 'suspended';
    suspensionReason = `Active regression detected: ${consecutiveFailures} consecutive failure(s).`;
  } else if (successRate < 0.90) {
    maturityState = 'suspended';
    suspensionReason = `Success rate regression: ${Math.round(successRate * 100)}% is below the 90% suspension threshold.`;
  } else if (failureCount > 0 && successCount < 25) {
    maturityState = 'developing';
    suspensionReason = `Post-incident stabilization in progress: requires at least 25 total successes following past failures (current successes: ${successCount}, failures: ${failureCount}).`;
  } else if (spanHours >= 24 && confidence >= 0.80 && successRate >= 0.95 && consecutiveFailures === 0 && hoursSinceLastSeen <= 72) {
    maturityState = 'eligible';
  } else {
    maturityState = 'developing';
  }

  const eligibleForInfluence = maturityState === 'eligible';

  return {
    maturityState,
    eligibleForInfluence,
    sampleCount,
    successRate,
    confidence,
    spanHours,
    hoursSinceLastSeen,
    consecutiveFailures,
    suspensionReason,
  };
}
