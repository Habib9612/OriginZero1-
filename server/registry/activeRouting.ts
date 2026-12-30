/**
 * OriginZero SIR Active Routing (shadow -> advisory -> enforce).
 *
 * Aggregates a host's last N=50 retrieval outcomes per tenant and produces an
 * optional start-layer hint when historical evidence meets strict thresholds.
 * Always behind ORIGINZERO_SIR_ACTIVE_ROUTING (false by default).
 */
import type {IDatabase} from '../db/databaseTypes.ts';
import {getDatabase} from '../db/index.ts';
import type {RetrievalLayer} from '../types.ts';

export type SirActiveRoutingMode = 'shadow' | 'advisory' | 'enforce';

export interface ActiveRoutingConfig {
  enabled: boolean;
  mode: SirActiveRoutingMode;
}

export interface RoutingHint {
  recommendedStartLayer: RetrievalLayer;
  confidence: number;
  sampleSize: number;
  reason: string;
  skipLive?: boolean;
}

export interface HostOutcomeSample {
  layer: RetrievalLayer | string;
  qualityScore: number;
  failed: boolean;
  httpStatus?: number | null;
}

export interface SirActiveRoutingMetrics {
  mode: SirActiveRoutingMode;
  enabled: boolean;
  hintsEvaluatedCount: number;
  hintsAppliedCount: number;
  hintsAcceptedCount: number;
  acceptanceRatePct: number;
}

const DEFAULT_MAX_OUTCOMES = 50;
const DEFAULT_MIN_SAMPLES = 10;
const DEFAULT_QUALITY_THRESHOLD = 52; // Matches evaluateContentQuality sufficient threshold
const MIN_LAYER_EVIDENCE = 5;

export function getSirActiveRoutingConfig(
  env: NodeJS.ProcessEnv = process.env
): ActiveRoutingConfig {
  const enabled = env.ORIGINZERO_SIR_ACTIVE_ROUTING?.trim().toLowerCase() === 'true';
  if (!enabled) {
    return {enabled: false, mode: 'shadow'};
  }
  const rawMode = env.ORIGINZERO_SIR_ACTIVE_ROUTING_MODE?.trim().toLowerCase();
  const mode: SirActiveRoutingMode = rawMode === 'enforce' ? 'enforce' : 'advisory';
  return {enabled: true, mode};
}

function normalizeHost(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      // fall through
    }
  }
  return trimmed.split('/')[0] ?? trimmed;
}

function computeConfidence(rate: number, sampleSize: number): number {
  const sampleFactor = Math.min(1, sampleSize / 30);
  const raw = 0.55 + Math.max(0, Math.min(1, rate)) * 0.3 + sampleFactor * 0.14;
  return Number(Math.min(0.99, Math.max(0.5, raw)).toFixed(2));
}

export function evaluateHostOutcomesForRoutingHint(
  rawOutcomes: HostOutcomeSample[],
  options?: {
    maxOutcomes?: number;
    minSamples?: number;
    qualityThreshold?: number;
  }
): RoutingHint | null {
  const maxOutcomes = Math.max(10, options?.maxOutcomes ?? DEFAULT_MAX_OUTCOMES);
  const minSamples = Math.max(1, options?.minSamples ?? DEFAULT_MIN_SAMPLES);
  const qualityThreshold = options?.qualityThreshold ?? DEFAULT_QUALITY_THRESHOLD;

  const outcomes = rawOutcomes
    .filter((o) => o.layer !== 'ghost_cache' && o.layer !== 'ghost_revalidated')
    .slice(0, maxOutcomes);

  const sampleSize = outcomes.length;
  if (sampleSize < minSamples) {
    return null;
  }

  const liveAttempts = outcomes.filter((o) => o.layer === 'live_browser');
  const liteAttempts = outcomes.filter(
    (o) => o.layer === 'lite_http' || o.layer === 'lite_feed'
  );
  const edgeAttempts = outcomes.filter((o) => o.layer === 'edge_feed_upgrade');
  const liteEdgeAttempts = outcomes.filter(
    (o) =>
      o.layer === 'lite_http' ||
      o.layer === 'lite_feed' ||
      o.layer === 'edge_feed_upgrade'
  );

  // 1. Recommend skipping LIVE (start at LITE) when >=90% of past LIVE attempts produced quality < threshold.
  if (liveAttempts.length >= MIN_LAYER_EVIDENCE) {
    const liveLowQuality = liveAttempts.filter(
      (o) => o.failed || o.qualityScore < qualityThreshold
    ).length;
    const liveFailRate = liveLowQuality / liveAttempts.length;
    if (liveFailRate >= 0.9) {
      const pct = Math.round(liveFailRate * 100);
      return {
        recommendedStartLayer: 'lite_http',
        confidence: computeConfidence(liveFailRate, sampleSize),
        sampleSize,
        skipLive: true,
        reason: `${pct}% of past LIVE attempts (${liveLowQuality}/${liveAttempts.length}) scored below quality threshold (${qualityThreshold}); recommending LITE and skipping LIVE.`,
      };
    }
  }

  // 2. Recommend skipping LIVE when LITE/EDGE succeeded >=85% of the time.
  if (liteEdgeAttempts.length >= MIN_LAYER_EVIDENCE) {
    const liteEdgeSuccess = liteEdgeAttempts.filter(
      (o) => !o.failed && o.qualityScore >= qualityThreshold
    ).length;
    const liteEdgeSuccessRate = liteEdgeSuccess / liteEdgeAttempts.length;
    if (liteEdgeSuccessRate >= 0.85) {
      const edgeWins = edgeAttempts.filter(
        (o) => !o.failed && o.qualityScore >= qualityThreshold
      ).length;
      const feedWins = liteAttempts.filter(
        (o) => o.layer === 'lite_feed' && !o.failed && o.qualityScore >= qualityThreshold
      ).length;
      let startLayer: RetrievalLayer = 'lite_http';
      if (edgeWins > liteEdgeSuccess / 2) {
        startLayer = 'edge_feed_upgrade';
      } else if (feedWins > liteEdgeSuccess / 2) {
        startLayer = 'lite_feed';
      }
      const pct = Math.round(liteEdgeSuccessRate * 100);
      return {
        recommendedStartLayer: startLayer,
        confidence: computeConfidence(liteEdgeSuccessRate, sampleSize),
        sampleSize,
        skipLive: true,
        reason: `LITE/EDGE succeeded ${pct}% of recent attempts (${liteEdgeSuccess}/${liteEdgeAttempts.length}); recommending ${startLayer} without LIVE escalation.`,
      };
    }
  }

  // 3. Recommend starting at EDGE/LIVE only when LITE failed >=70% historically.
  if (liteAttempts.length >= MIN_LAYER_EVIDENCE) {
    const liteFailures = liteAttempts.filter(
      (o) => o.failed || o.qualityScore < qualityThreshold
    ).length;
    const liteFailureRate = liteFailures / liteAttempts.length;
    if (liteFailureRate >= 0.7) {
      const edgeFailedRate =
        edgeAttempts.length >= MIN_LAYER_EVIDENCE
          ? edgeAttempts.filter((o) => o.failed || o.qualityScore < qualityThreshold).length /
            edgeAttempts.length
          : 0;
      const recommendedStartLayer: RetrievalLayer =
        edgeAttempts.length >= MIN_LAYER_EVIDENCE && edgeFailedRate >= 0.7
          ? 'live_browser'
          : 'edge_feed_upgrade';
      const pct = Math.round(liteFailureRate * 100);
      return {
        recommendedStartLayer,
        confidence: computeConfidence(liteFailureRate, sampleSize),
        sampleSize,
        skipLive: false,
        reason: `LITE failed ${pct}% historically (${liteFailures}/${liteAttempts.length}); recommending ${recommendedStartLayer} start.`,
      };
    }
  }

  return null;
}

function synthesizeOutcomesFromSirProfiles(
  profiles: Awaited<ReturnType<IDatabase['listSirPathProfiles']>>,
  maxOutcomes: number
): HostOutcomeSample[] {
  const expanded: HostOutcomeSample[] = [];
  for (const profile of profiles) {
    for (const [layer, stat] of Object.entries(profile.methods || {})) {
      if (!stat || stat.count <= 0) continue;
      if (layer === 'ghost_cache' || layer === 'ghost_revalidated') continue;
      for (let i = 0; i < stat.successCount; i++) {
        expanded.push({
          layer,
          qualityScore: stat.avgQualityScore,
          failed: false,
        });
      }
      for (let i = 0; i < stat.failureCount; i++) {
        expanded.push({
          layer,
          qualityScore: Math.min(stat.avgQualityScore, 20),
          failed: true,
        });
      }
    }
  }
  if (expanded.length <= maxOutcomes) return expanded;
  // Proportionally sample down to maxOutcomes so no single layer crowds out others.
  const scale = maxOutcomes / expanded.length;
  const trimmed: HostOutcomeSample[] = [];
  const countsByLayer = new Map<string, {succ: number; fail: number; qual: number}>();
  for (const item of expanded) {
    const cur = countsByLayer.get(item.layer) ?? {succ: 0, fail: 0, qual: item.qualityScore};
    if (item.failed) cur.fail += 1;
    else cur.succ += 1;
    countsByLayer.set(item.layer, cur);
  }
  for (const [layer, c] of countsByLayer.entries()) {
    const sCount = Math.round(c.succ * scale);
    const fCount = Math.round(c.fail * scale);
    for (let i = 0; i < sCount; i++) trimmed.push({layer, qualityScore: c.qual, failed: false});
    for (let i = 0; i < fCount; i++) trimmed.push({layer, qualityScore: Math.min(c.qual, 20), failed: true});
  }
  return trimmed.slice(0, maxOutcomes);
}

/**
 * Compute an active-routing start-layer hint for `(host, tenantId)` from the last N=50
 * observed outcomes for that host within the tenant scope.
 */
export async function getRoutingHint(
  host: string,
  tenantId: string,
  options?: {
    db?: IDatabase;
    maxOutcomes?: number;
    minSamples?: number;
    qualityThreshold?: number;
  }
): Promise<RoutingHint | null> {
  const normalizedHost = normalizeHost(host);
  if (!normalizedHost || !tenantId?.trim()) return null;

  const maxOutcomes = Math.max(10, options?.maxOutcomes ?? DEFAULT_MAX_OUTCOMES);
  const minSamples = Math.max(1, options?.minSamples ?? DEFAULT_MIN_SAMPLES);
  const db = options?.db ?? getDatabase();

  const history = await db.queryRetrievalHistory({
    tenantId,
    domain: normalizedHost,
    limit: 100,
    offset: 0,
  });

  const exactOutcomes: HostOutcomeSample[] = history.items
    .filter(
      (item) =>
        item.hostname.toLowerCase() === normalizedHost &&
        item.layer !== 'ghost_cache' &&
        item.layer !== 'ghost_revalidated'
    )
    .slice(0, maxOutcomes)
    .map((item) => ({
      layer: item.layer,
      qualityScore: item.qualityScore,
      failed: item.failed,
      httpStatus: item.httpStatus,
    }));

  if (exactOutcomes.length >= minSamples) {
    return evaluateHostOutcomesForRoutingHint(exactOutcomes, {
      maxOutcomes,
      minSamples,
      qualityThreshold: options?.qualityThreshold,
    });
  }

  // Fallback to SIR path profiles when tests/seeders write directly to SIR tables.
  const sirProfiles = await db.listSirPathProfiles(tenantId, normalizedHost);
  if (sirProfiles.length > 0) {
    const synthesized = synthesizeOutcomesFromSirProfiles(sirProfiles, maxOutcomes);
    if (synthesized.length >= minSamples) {
      return evaluateHostOutcomesForRoutingHint(synthesized, {
        maxOutcomes,
        minSamples,
        qualityThreshold: options?.qualityThreshold,
      });
    }
  }

  return null;
}

// ── Active Routing Telemetry Counters (per tenant + global) ─────────────────

interface CounterBucket {
  evaluated: number;
  applied: number;
  accepted: number;
}

const tenantMetrics = new Map<string, CounterBucket>();
const globalMetrics: CounterBucket = {evaluated: 0, applied: 0, accepted: 0};

export function recordSirHintOutcome(input: {
  tenantId: string;
  applied: boolean;
  accepted: boolean;
}): void {
  globalMetrics.evaluated += 1;
  if (input.applied) globalMetrics.applied += 1;
  if (input.applied && input.accepted) globalMetrics.accepted += 1;

  const key = input.tenantId || '__unknown__';
  const cur = tenantMetrics.get(key) ?? {evaluated: 0, applied: 0, accepted: 0};
  cur.evaluated += 1;
  if (input.applied) cur.applied += 1;
  if (input.applied && input.accepted) cur.accepted += 1;
  tenantMetrics.set(key, cur);
}

export function getSirActiveRoutingMetrics(tenantScope?: string): SirActiveRoutingMetrics {
  const cfg = getSirActiveRoutingConfig();
  const bucket =
    tenantScope && tenantScope !== '__global__'
      ? tenantMetrics.get(tenantScope) ?? {evaluated: 0, applied: 0, accepted: 0}
      : globalMetrics;
  const acceptanceRatePct =
    bucket.applied > 0 ? Number(((bucket.accepted / bucket.applied) * 100).toFixed(1)) : 0;

  return {
    mode: cfg.mode,
    enabled: cfg.enabled,
    hintsEvaluatedCount: bucket.evaluated,
    hintsAppliedCount: bucket.applied,
    hintsAcceptedCount: bucket.accepted,
    acceptanceRatePct,
  };
}

export function resetSirActiveRoutingMetricsForTests(): void {
  tenantMetrics.clear();
  globalMetrics.evaluated = 0;
  globalMetrics.applied = 0;
  globalMetrics.accepted = 0;
}
