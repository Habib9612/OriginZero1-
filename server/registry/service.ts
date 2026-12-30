import {LRUCache} from 'lru-cache';
import type {IDatabase} from '../db/databaseTypes.ts';
import {getDatabase} from '../db/index.ts';
import type {PersistentDatabase} from '../db/persistentDb.ts';
import {parseCacheControl} from '../layers/ghost.ts';
import {logStructured} from '../observability/telemetry.ts';
import {ConcurrencySemaphore} from '../reliability/resilience.ts';
import {normalizeAndValidateUrlSyntax, type SsrfValidationOptions} from '../security/ssrf.ts';
import type {PolicyMode, RetrievalLayer} from '../types.ts';
import {
  buildCapabilityId,
  buildEvidenceId,
  runDomainCapabilityDiscovery,
} from './discovery.ts';
import {normalizePathPattern, sanitizeRegistryErrorMessage, sanitizeUrlForRegistry} from './pathMatcher.ts';
import {DiscoveryScheduler} from './scheduler.ts';
import {
  calculateConfidence,
  recommendRetrievalStrategy,
  summarizeFreshness,
} from './strategyAdvisor.ts';
import {getSirActiveRoutingMetrics} from './activeRouting.ts';
import {
  GLOBAL_TENANT_SCOPE,
  type CapabilityRecord,
  type CapabilityType,
  type DiscoveryRunResult,
  type DomainDetailDto,
  type DomainProfileRecord,
  type DomainSummaryDto,
  type FreshnessObservationRecord,
  type MethodStat,
  type PassiveRetrievalObservation,
  type PathProfileRecord,
  type RecommendResponseDto,
  type ShadowComparisonRecord,
  type ShadowMetricsSummary,
} from './types.ts';

const MAX_LATENCY_SAMPLES = 50;
const MAX_CHANGE_INTERVALS = 20;

export interface SourceIntelligenceRegistryOptions {
  db?: IDatabase;
  enabled?: boolean;
  schedulerEnabled?: boolean;
  rediscoveryIntervalSec?: number;
  maxConcurrentProbes?: number;
  probeTimeoutMs?: number;
  ssrfOptions?: SsrfValidationOptions;
}

function computeP95(samples: number[]): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

function pickPrimaryRecommendedLayer(
  methods: Partial<Record<RetrievalLayer, MethodStat>>,
  fallback: RetrievalLayer
): RetrievalLayer {
  let bestLayer: RetrievalLayer = fallback;
  let bestScore = -Infinity;

  for (const [layer, stat] of Object.entries(methods) as Array<[RetrievalLayer, MethodStat | undefined]>) {
    if (!stat || stat.count === 0 || layer === 'ghost_cache' || layer === 'ghost_revalidated') continue;
    const rate = stat.successCount / Math.max(1, stat.count);
    const score = rate * 50 + stat.avgQualityScore * 0.5 - (layer === 'live_browser' ? 10 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestLayer = layer;
    }
  }
  return bestLayer;
}

export class SourceIntelligenceRegistry {
  readonly enabled: boolean;
  readonly scheduler: DiscoveryScheduler;
  private readonly injectedDb?: IDatabase;
  private readonly discoverySemaphore: ConcurrencySemaphore;
  private readonly inFlightDiscoveries = new Map<string, Promise<DiscoveryRunResult>>();
  private readonly domainCache = new LRUCache<string, DomainProfileRecord>({max: 2000});
  private readonly probeTimeoutMs: number;
  private readonly ssrfOptions?: SsrfValidationOptions;

  constructor(options: SourceIntelligenceRegistryOptions = {}) {
    this.injectedDb = options.db;
    this.enabled = options.enabled ?? true;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 3500;
    this.ssrfOptions = options.ssrfOptions;
    this.discoverySemaphore = new ConcurrencySemaphore(
      Math.max(1, Math.min(8, options.maxConcurrentProbes ?? 3))
    );

    this.scheduler = new DiscoveryScheduler({
      db: this.injectedDb,
      enabled: Boolean(options.schedulerEnabled) && this.enabled,
      defaultIntervalSec: options.rediscoveryIntervalSec ?? 86_400,
      maxConcurrentProbes: Math.max(1, Math.min(2, options.maxConcurrentProbes ?? 2)),
      runDiscoveryForHost: async (hostname) => {
        const out = await this.discoverDomain(`https://${hostname}`, {
          refresh: true,
          tenantScope: GLOBAL_TENANT_SCOPE,
          ssrfOptions: this.ssrfOptions,
        });
        const sched = await this.getDb().getSirSchedule(hostname);
        return {crawlDelaySec: sched?.crawlDelaySec ?? (out.capabilities.find((c) => c.capabilityType === 'robots')?.metadata?.crawlDelaySec as number | null) ?? null};
      },
    });

    if (options.schedulerEnabled && this.enabled) {
      this.scheduler.start();
    }
  }

  private getDb(): IDatabase {
    return this.injectedDb ?? getDatabase();
  }

  private getSyncSqliteDb(methodName: string): PersistentDatabase {
    const db = this.getDb();
    if (db.driver !== 'sqlite') {
      throw new Error(
        `SourceIntelligenceRegistry.${methodName}() cannot run synchronously on driver "${db.driver}". Use ${methodName}Async().`
      );
    }
    return db as unknown as PersistentDatabase;
  }

  /**
   * Non-blocking passive observation ingestion from IntelligenceEngine.
   * Never alters retrieval routing and never throws upstream.
   */
  recordRetrievalObservation(obs: PassiveRetrievalObservation): void {
    if (!this.enabled) return;
    const db = this.getSyncSqliteDb('recordRetrievalObservation');

    try {
      if (obs.cacheStatus === 'HIT') {
        // GHOST cache hits are served locally from edge cache and do not represent independent upstream retrieval fetch observations.
        return;
      }
      const nowIso = obs.observedAt ?? new Date().toISOString();
      const validatedSourceUrl = normalizeAndValidateUrlSyntax(obs.url, this.ssrfOptions);
      const hostname = validatedSourceUrl.hostname.toLowerCase();
      const tenantScope = obs.tenantId;
      const pathPattern = normalizePathPattern(validatedSourceUrl.toString());
      const safeSourceUrl = sanitizeUrlForRegistry(validatedSourceUrl.toString());

      db.runInTransaction(() => {
        const isUpstreamObservation = obs.cacheStatus !== 'REVALIDATED_304';

        if (isUpstreamObservation) {
          // 1. Update Path-Level Reliability Profile
          const existingPath = db.getSirPathProfile(tenantScope, hostname, pathPattern);
          const pathSamples = [...(existingPath?.latencySamples ?? []), obs.latencyMs].slice(-MAX_LATENCY_SAMPLES);
          const pathTotal = (existingPath?.sampleCount ?? 0) + 1;
          const pathSuccess = (existingPath?.successCount ?? 0) + (obs.failed ? 0 : 1);
          const pathFailure = (existingPath?.failureCount ?? 0) + (obs.failed ? 1 : 0);
          const pathTimeout = (existingPath?.timeoutCount ?? 0) + (obs.timedOut ? 1 : 0);
          const pathConsecutiveFail = obs.failed ? (existingPath?.consecutiveFailures ?? 0) + 1 : 0;
          const pathAvgLat = existingPath
            ? Math.round((existingPath.avgLatencyMs * existingPath.sampleCount + obs.latencyMs) / pathTotal)
            : obs.latencyMs;
          const pathAvgQual = existingPath
            ? Math.round((existingPath.avgQualityScore * existingPath.sampleCount + obs.qualityScore) / pathTotal)
            : obs.qualityScore;
          const pathEscalations =
            (existingPath?.browserEscalationCount ?? 0) + (obs.selectedLayer === 'live_browser' ? 1 : 0);

          const methods: Partial<Record<RetrievalLayer, MethodStat>> = {...(existingPath?.methods ?? {})};
          const prevMethod = methods[obs.selectedLayer];
          const nextMethodCount = (prevMethod?.count ?? 0) + 1;
          methods[obs.selectedLayer] = {
            count: nextMethodCount,
            successCount: (prevMethod?.successCount ?? 0) + (obs.failed ? 0 : 1),
            failureCount: (prevMethod?.failureCount ?? 0) + (obs.failed ? 1 : 0),
            avgLatencyMs: prevMethod
              ? Math.round((prevMethod.avgLatencyMs * prevMethod.count + obs.latencyMs) / nextMethodCount)
              : obs.latencyMs,
            avgQualityScore: prevMethod
              ? Math.round((prevMethod.avgQualityScore * prevMethod.count + obs.qualityScore) / nextMethodCount)
              : obs.qualityScore,
          };

          const pathConf = calculateConfidence(pathTotal, pathSuccess, pathConsecutiveFail);
          const updatedPath: PathProfileRecord = {
            profileKey: `${tenantScope}::${hostname}::${pathPattern}`,
            tenantScope,
            hostname,
            pathPattern,
            sampleCount: pathTotal,
            successCount: pathSuccess,
            failureCount: pathFailure,
            timeoutCount: pathTimeout,
            consecutiveFailures: pathConsecutiveFail,
            avgLatencyMs: pathAvgLat,
            p95LatencyMs: computeP95(pathSamples),
            avgQualityScore: pathAvgQual,
            browserEscalationCount: pathEscalations,
            methods,
            latencySamples: pathSamples,
            confidence: pathConf.confidence,
            lastStatus: obs.httpStatus,
            lastSeenAt: nowIso,
          };
          db.upsertSirPathProfile(updatedPath);

          // 2. Update Domain-Level Reliability Profile
          const existingDomain =
            this.domainCache.get(`${tenantScope}::${hostname}`) ??
            db.getSirDomainProfile(tenantScope, hostname);
          const domTotal = (existingDomain?.totalRequests ?? 0) + 1;
          const domSuccess = (existingDomain?.successCount ?? 0) + (obs.failed ? 0 : 1);
          const domFailure = (existingDomain?.failureCount ?? 0) + (obs.failed ? 1 : 0);
          const domTimeout = (existingDomain?.timeoutCount ?? 0) + (obs.timedOut ? 1 : 0);
          const domConsecFail = obs.failed ? (existingDomain?.consecutiveFailures ?? 0) + 1 : 0;
          const domAvgLat = existingDomain
            ? Math.round((existingDomain.avgLatencyMs * existingDomain.totalRequests + obs.latencyMs) / domTotal)
            : obs.latencyMs;
          const domAvgQual = existingDomain
            ? Math.round((existingDomain.avgQualityScore * existingDomain.totalRequests + obs.qualityScore) / domTotal)
            : obs.qualityScore;
          const domConf = calculateConfidence(domTotal, domSuccess, domConsecFail);

          const updatedDomain: DomainProfileRecord = {
            domainKey: `${tenantScope}::${hostname}`,
            tenantScope,
            hostname,
            totalRequests: domTotal,
            successCount: domSuccess,
            failureCount: domFailure,
            timeoutCount: domTimeout,
            consecutiveFailures: domConsecFail,
            avgLatencyMs: domAvgLat,
            p95LatencyMs: Math.max(existingDomain?.p95LatencyMs ?? 0, updatedPath.p95LatencyMs),
            avgQualityScore: domAvgQual,
            confidence: domConf.confidence,
            recommendedLayer: pickPrimaryRecommendedLayer(
              methods,
              existingDomain?.recommendedLayer ?? obs.selectedLayer
            ),
            lastStatus: obs.httpStatus,
            firstSeenAt: existingDomain?.firstSeenAt ?? nowIso,
            lastSeenAt: nowIso,
          };
          db.upsertSirDomainProfile(updatedDomain);
          this.domainCache.set(updatedDomain.domainKey, updatedDomain);
        }

        // 3. Update Freshness Observation Record (never invent unobserved intervals)
        const existingFresh = db.getSirFreshness(tenantScope, hostname, pathPattern);
        const ccDirective =
          obs.cacheControl && obs.cacheControl !== 'none'
            ? parseCacheControl(obs.cacheControl, -1)
            : null;
        const observedMaxAgeSec =
          ccDirective && ccDirective.maxAgeSeconds >= 0
            ? ccDirective.maxAgeSeconds
            : existingFresh?.observedMaxAgeSec ?? null;

        let contentChangeCount = existingFresh?.contentChangeCount ?? 0;
        let unchangedCheckCount = existingFresh?.unchangedCheckCount ?? 0;
        let lastChangedAt = existingFresh?.lastChangedAt ?? null;
        const changeIntervals = [...(existingFresh?.changeIntervalsSec ?? [])];

        if (obs.cacheStatus !== 'HIT' && obs.cacheStatus !== 'REVALIDATED_304' && obs.contentHash) {
          if (existingFresh?.lastContentHash) {
            if (existingFresh.lastContentHash !== obs.contentHash) {
              contentChangeCount += 1;
              if (existingFresh.lastChangedAt) {
                const deltaSec = Math.max(
                  1,
                  Math.round((Date.parse(nowIso) - Date.parse(existingFresh.lastChangedAt)) / 1000)
                );
                changeIntervals.push(deltaSec);
                if (changeIntervals.length > MAX_CHANGE_INTERVALS) changeIntervals.shift();
              }
              lastChangedAt = nowIso;
            } else {
              unchangedCheckCount += 1;
            }
          } else {
            lastChangedAt = nowIso;
          }
        } else if (obs.cacheStatus === 'REVALIDATED_304') {
          unchangedCheckCount += 1;
        }

        const updatedFresh: FreshnessObservationRecord = {
          freshnessKey: `${tenantScope}::${hostname}::${pathPattern}`,
          tenantScope,
          hostname,
          pathPattern,
          etagSeenCount: (existingFresh?.etagSeenCount ?? 0) + (obs.etag ? 1 : 0),
          lastModifiedSeenCount: (existingFresh?.lastModifiedSeenCount ?? 0) + (obs.lastModified ? 1 : 0),
          revalidation304Count:
            (existingFresh?.revalidation304Count ?? 0) + (obs.cacheStatus === 'REVALIDATED_304' ? 1 : 0),
          noStoreCount: (existingFresh?.noStoreCount ?? 0) + (ccDirective?.noStore ? 1 : 0),
          lastEtag: obs.etag ?? existingFresh?.lastEtag ?? null,
          lastModifiedHeader: obs.lastModified ?? existingFresh?.lastModifiedHeader ?? null,
          lastCacheControl:
            obs.cacheControl && obs.cacheControl !== 'none'
              ? obs.cacheControl
              : existingFresh?.lastCacheControl ?? null,
          observedMaxAgeSec,
          lastContentHash: obs.contentHash || existingFresh?.lastContentHash || null,
          contentChangeCount,
          unchangedCheckCount,
          lastChangedAt,
          lastCheckedAt: nowIso,
          changeIntervalsSec: changeIntervals,
        };
        db.upsertSirFreshness(updatedFresh);

        // 4. Passive capability capture (feeds, JSON-LD, canonical) strictly isolated to tenantScope
        if (obs.alternateFeedUrl) {
          try {
            const validatedFeedUrl = normalizeAndValidateUrlSyntax(
              obs.alternateFeedUrl,
              this.ssrfOptions
            );
            const safeFeedUrl = sanitizeUrlForRegistry(validatedFeedUrl.toString());
            const capType: CapabilityType = obs.selectedLayer === 'edge_feed_upgrade' ? 'rss' : 'rss';
            const status = obs.selectedLayer === 'edge_feed_upgrade' ? 'verified' : 'discovered';
            const capId = buildCapabilityId(hostname, '*', capType, safeFeedUrl, tenantScope);
            const persistedCapId = db.upsertSirCapability(
              {
                capabilityId: capId,
                hostname,
                pathPattern: '*',
                capabilityType: capType,
                targetUrl: safeFeedUrl,
                status,
                httpStatus: status === 'verified' ? obs.httpStatus : null,
                contentType: status === 'verified' ? obs.contentType : null,
                metadata: {},
                failureReason: null,
                firstDiscoveredAt: nowIso,
                lastVerifiedAt: status === 'verified' ? nowIso : null,
                lastCheckedAt: nowIso,
              },
              tenantScope
            );
            db.insertSirDiscoveryEvidence(
              {
                evidenceId: buildEvidenceId(
                  persistedCapId,
                  'passive_extraction',
                  safeSourceUrl,
                  nowIso,
                  tenantScope
                ),
                capabilityId: persistedCapId,
                hostname,
                discoveryMethod: 'passive_extraction',
                sourceUrl: safeSourceUrl,
                matchedSignal: 'HTML alternate feed link observed during retrieval',
                httpStatus: obs.httpStatus,
                observedAt: nowIso,
              },
              tenantScope
            );
          } catch {}
        }

        if (obs.hasJsonLd) {
          const capId = buildCapabilityId(
            hostname,
            pathPattern,
            'json_ld',
            safeSourceUrl,
            tenantScope
          );
          db.upsertSirCapability(
            {
              capabilityId: capId,
              hostname,
              pathPattern,
              capabilityType: 'json_ld',
              targetUrl: safeSourceUrl,
              status: 'verified',
              httpStatus: obs.httpStatus,
              contentType: 'application/ld+json',
              metadata: obs.jsonLdType ? {types: [obs.jsonLdType]} : {},
              failureReason: null,
              firstDiscoveredAt: nowIso,
              lastVerifiedAt: nowIso,
              lastCheckedAt: nowIso,
            },
            tenantScope
          );
        }

        if (obs.canonicalUrl) {
          try {
            const validatedCanonical = normalizeAndValidateUrlSyntax(
              obs.canonicalUrl,
              this.ssrfOptions
            );
            const safeCanonical = sanitizeUrlForRegistry(validatedCanonical.toString());
            const capId = buildCapabilityId(
              hostname,
              pathPattern,
              'canonical',
              safeCanonical,
              tenantScope
            );
            db.upsertSirCapability(
              {
                capabilityId: capId,
                hostname,
                pathPattern,
                capabilityType: 'canonical',
                targetUrl: safeCanonical,
                status: 'verified',
                httpStatus: obs.httpStatus,
                contentType: 'text/html',
                metadata: {},
                failureReason: null,
                firstDiscoveredAt: nowIso,
                lastVerifiedAt: nowIso,
                lastCheckedAt: nowIso,
              },
              tenantScope
            );
          } catch {}
        }
      });
    } catch (err) {
      logStructured('warn', 'sir_passive_observation_failed', {
        hostname: obs.hostname,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  async recordRetrievalObservationAsync(obs: PassiveRetrievalObservation): Promise<void> {
    if (!this.enabled) return;
    const db = this.getDb();

    try {
      if (obs.cacheStatus === 'HIT') {
        return;
      }
      const nowIso = obs.observedAt ?? new Date().toISOString();
      const validatedSourceUrl = normalizeAndValidateUrlSyntax(obs.url, this.ssrfOptions);
      const hostname = validatedSourceUrl.hostname.toLowerCase();
      const tenantScope = obs.tenantId;
      const pathPattern = normalizePathPattern(validatedSourceUrl.toString());
      const safeSourceUrl = sanitizeUrlForRegistry(validatedSourceUrl.toString());

      await db.runInTransaction(async () => {
        const isUpstreamObservation = obs.cacheStatus !== 'REVALIDATED_304';

        if (isUpstreamObservation) {
          const existingPath = await db.getSirPathProfile(tenantScope, hostname, pathPattern);
          const pathSamples = [...(existingPath?.latencySamples ?? []), obs.latencyMs].slice(-MAX_LATENCY_SAMPLES);
          const pathTotal = (existingPath?.sampleCount ?? 0) + 1;
          const pathSuccess = (existingPath?.successCount ?? 0) + (obs.failed ? 0 : 1);
          const pathFailure = (existingPath?.failureCount ?? 0) + (obs.failed ? 1 : 0);
          const pathTimeout = (existingPath?.timeoutCount ?? 0) + (obs.timedOut ? 1 : 0);
          const pathConsecutiveFail = obs.failed ? (existingPath?.consecutiveFailures ?? 0) + 1 : 0;
          const pathAvgLat = existingPath
            ? Math.round((existingPath.avgLatencyMs * existingPath.sampleCount + obs.latencyMs) / pathTotal)
            : obs.latencyMs;
          const pathAvgQual = existingPath
            ? Math.round((existingPath.avgQualityScore * existingPath.sampleCount + obs.qualityScore) / pathTotal)
            : obs.qualityScore;
          const pathEscalations =
            (existingPath?.browserEscalationCount ?? 0) + (obs.selectedLayer === 'live_browser' ? 1 : 0);

          const methods: Partial<Record<RetrievalLayer, MethodStat>> = {...(existingPath?.methods ?? {})};
          const prevMethod = methods[obs.selectedLayer];
          const nextMethodCount = (prevMethod?.count ?? 0) + 1;
          methods[obs.selectedLayer] = {
            count: nextMethodCount,
            successCount: (prevMethod?.successCount ?? 0) + (obs.failed ? 0 : 1),
            failureCount: (prevMethod?.failureCount ?? 0) + (obs.failed ? 1 : 0),
            avgLatencyMs: prevMethod
              ? Math.round((prevMethod.avgLatencyMs * prevMethod.count + obs.latencyMs) / nextMethodCount)
              : obs.latencyMs,
            avgQualityScore: prevMethod
              ? Math.round((prevMethod.avgQualityScore * prevMethod.count + obs.qualityScore) / nextMethodCount)
              : obs.qualityScore,
          };

          const pathConf = calculateConfidence(pathTotal, pathSuccess, pathConsecutiveFail);
          const updatedPath: PathProfileRecord = {
            profileKey: `${tenantScope}::${hostname}::${pathPattern}`,
            tenantScope,
            hostname,
            pathPattern,
            sampleCount: pathTotal,
            successCount: pathSuccess,
            failureCount: pathFailure,
            timeoutCount: pathTimeout,
            consecutiveFailures: pathConsecutiveFail,
            avgLatencyMs: pathAvgLat,
            p95LatencyMs: computeP95(pathSamples),
            avgQualityScore: pathAvgQual,
            browserEscalationCount: pathEscalations,
            methods,
            latencySamples: pathSamples,
            confidence: pathConf.confidence,
            lastStatus: obs.httpStatus,
            lastSeenAt: nowIso,
          };
          await db.upsertSirPathProfile(updatedPath);

          const existingDomain =
            this.domainCache.get(`${tenantScope}::${hostname}`) ??
            (await db.getSirDomainProfile(tenantScope, hostname));
          const domTotal = (existingDomain?.totalRequests ?? 0) + 1;
          const domSuccess = (existingDomain?.successCount ?? 0) + (obs.failed ? 0 : 1);
          const domFailure = (existingDomain?.failureCount ?? 0) + (obs.failed ? 1 : 0);
          const domTimeout = (existingDomain?.timeoutCount ?? 0) + (obs.timedOut ? 1 : 0);
          const domConsecFail = obs.failed ? (existingDomain?.consecutiveFailures ?? 0) + 1 : 0;
          const domAvgLat = existingDomain
            ? Math.round((existingDomain.avgLatencyMs * existingDomain.totalRequests + obs.latencyMs) / domTotal)
            : obs.latencyMs;
          const domAvgQual = existingDomain
            ? Math.round((existingDomain.avgQualityScore * existingDomain.totalRequests + obs.qualityScore) / domTotal)
            : obs.qualityScore;
          const domConf = calculateConfidence(domTotal, domSuccess, domConsecFail);

          const updatedDomain: DomainProfileRecord = {
            domainKey: `${tenantScope}::${hostname}`,
            tenantScope,
            hostname,
            totalRequests: domTotal,
            successCount: domSuccess,
            failureCount: domFailure,
            timeoutCount: domTimeout,
            consecutiveFailures: domConsecFail,
            avgLatencyMs: domAvgLat,
            p95LatencyMs: Math.max(existingDomain?.p95LatencyMs ?? 0, updatedPath.p95LatencyMs),
            avgQualityScore: domAvgQual,
            confidence: domConf.confidence,
            recommendedLayer: pickPrimaryRecommendedLayer(
              methods,
              existingDomain?.recommendedLayer ?? obs.selectedLayer
            ),
            lastStatus: obs.httpStatus,
            firstSeenAt: existingDomain?.firstSeenAt ?? nowIso,
            lastSeenAt: nowIso,
          };
          await db.upsertSirDomainProfile(updatedDomain);
          this.domainCache.set(updatedDomain.domainKey, updatedDomain);
        }

        const existingFresh = await db.getSirFreshness(tenantScope, hostname, pathPattern);
        const ccDirective =
          obs.cacheControl && obs.cacheControl !== 'none'
            ? parseCacheControl(obs.cacheControl, -1)
            : null;
        const observedMaxAgeSec =
          ccDirective && ccDirective.maxAgeSeconds >= 0
            ? ccDirective.maxAgeSeconds
            : existingFresh?.observedMaxAgeSec ?? null;

        let contentChangeCount = existingFresh?.contentChangeCount ?? 0;
        let unchangedCheckCount = existingFresh?.unchangedCheckCount ?? 0;
        let lastChangedAt = existingFresh?.lastChangedAt ?? null;
        const changeIntervals = [...(existingFresh?.changeIntervalsSec ?? [])];

        if (obs.cacheStatus !== 'HIT' && obs.cacheStatus !== 'REVALIDATED_304' && obs.contentHash) {
          if (existingFresh?.lastContentHash) {
            if (existingFresh.lastContentHash !== obs.contentHash) {
              contentChangeCount += 1;
              if (existingFresh.lastChangedAt) {
                const deltaSec = Math.max(
                  1,
                  Math.round((Date.parse(nowIso) - Date.parse(existingFresh.lastChangedAt)) / 1000)
                );
                changeIntervals.push(deltaSec);
                if (changeIntervals.length > MAX_CHANGE_INTERVALS) changeIntervals.shift();
              }
              lastChangedAt = nowIso;
            } else {
              unchangedCheckCount += 1;
            }
          } else {
            lastChangedAt = nowIso;
          }
        } else if (obs.cacheStatus === 'REVALIDATED_304') {
          unchangedCheckCount += 1;
        }

        const updatedFresh: FreshnessObservationRecord = {
          freshnessKey: `${tenantScope}::${hostname}::${pathPattern}`,
          tenantScope,
          hostname,
          pathPattern,
          etagSeenCount: (existingFresh?.etagSeenCount ?? 0) + (obs.etag ? 1 : 0),
          lastModifiedSeenCount: (existingFresh?.lastModifiedSeenCount ?? 0) + (obs.lastModified ? 1 : 0),
          revalidation304Count:
            (existingFresh?.revalidation304Count ?? 0) + (obs.cacheStatus === 'REVALIDATED_304' ? 1 : 0),
          noStoreCount: (existingFresh?.noStoreCount ?? 0) + (ccDirective?.noStore ? 1 : 0),
          lastEtag: obs.etag ?? existingFresh?.lastEtag ?? null,
          lastModifiedHeader: obs.lastModified ?? existingFresh?.lastModifiedHeader ?? null,
          lastCacheControl:
            obs.cacheControl && obs.cacheControl !== 'none'
              ? obs.cacheControl
              : existingFresh?.lastCacheControl ?? null,
          observedMaxAgeSec,
          lastContentHash: obs.contentHash || existingFresh?.lastContentHash || null,
          contentChangeCount,
          unchangedCheckCount,
          lastChangedAt,
          lastCheckedAt: nowIso,
          changeIntervalsSec: changeIntervals,
        };
        await db.upsertSirFreshness(updatedFresh);

        if (obs.alternateFeedUrl) {
          try {
            const validatedFeedUrl = normalizeAndValidateUrlSyntax(
              obs.alternateFeedUrl,
              this.ssrfOptions
            );
            const safeFeedUrl = sanitizeUrlForRegistry(validatedFeedUrl.toString());
            const capType: CapabilityType = 'rss';
            const status = obs.selectedLayer === 'edge_feed_upgrade' ? 'verified' : 'discovered';
            const capId = buildCapabilityId(hostname, '*', capType, safeFeedUrl, tenantScope);
            const persistedCapId = await db.upsertSirCapability(
              {
                capabilityId: capId,
                hostname,
                pathPattern: '*',
                capabilityType: capType,
                targetUrl: safeFeedUrl,
                status,
                httpStatus: status === 'verified' ? obs.httpStatus : null,
                contentType: status === 'verified' ? obs.contentType : null,
                metadata: {},
                failureReason: null,
                firstDiscoveredAt: nowIso,
                lastVerifiedAt: status === 'verified' ? nowIso : null,
                lastCheckedAt: nowIso,
              },
              tenantScope
            );
            await db.insertSirDiscoveryEvidence(
              {
                evidenceId: buildEvidenceId(
                  persistedCapId,
                  'passive_extraction',
                  safeSourceUrl,
                  nowIso,
                  tenantScope
                ),
                capabilityId: persistedCapId,
                hostname,
                discoveryMethod: 'passive_extraction',
                sourceUrl: safeSourceUrl,
                matchedSignal: 'HTML alternate feed link observed during retrieval',
                httpStatus: obs.httpStatus,
                observedAt: nowIso,
              },
              tenantScope
            );
          } catch {}
        }

        if (obs.hasJsonLd) {
          const capId = buildCapabilityId(
            hostname,
            pathPattern,
            'json_ld',
            safeSourceUrl,
            tenantScope
          );
          await db.upsertSirCapability(
            {
              capabilityId: capId,
              hostname,
              pathPattern,
              capabilityType: 'json_ld',
              targetUrl: safeSourceUrl,
              status: 'verified',
              httpStatus: obs.httpStatus,
              contentType: 'application/ld+json',
              metadata: obs.jsonLdType ? {types: [obs.jsonLdType]} : {},
              failureReason: null,
              firstDiscoveredAt: nowIso,
              lastVerifiedAt: nowIso,
              lastCheckedAt: nowIso,
            },
            tenantScope
          );
        }

        if (obs.canonicalUrl) {
          try {
            const validatedCanonical = normalizeAndValidateUrlSyntax(
              obs.canonicalUrl,
              this.ssrfOptions
            );
            const safeCanonical = sanitizeUrlForRegistry(validatedCanonical.toString());
            const capId = buildCapabilityId(
              hostname,
              pathPattern,
              'canonical',
              safeCanonical,
              tenantScope
            );
            await db.upsertSirCapability(
              {
                capabilityId: capId,
                hostname,
                pathPattern,
                capabilityType: 'canonical',
                targetUrl: safeCanonical,
                status: 'verified',
                httpStatus: obs.httpStatus,
                contentType: 'text/html',
                metadata: {},
                failureReason: null,
                firstDiscoveredAt: nowIso,
                lastVerifiedAt: nowIso,
                lastCheckedAt: nowIso,
              },
              tenantScope
            );
          } catch {}
        }
      });
    } catch (err) {
      logStructured('warn', 'sir_passive_observation_failed', {
        hostname: obs.hostname,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  async discoverDomain(
    rawUrl: string,
    options: {
      tenantScope?: string;
      refresh?: boolean;
      ssrfOptions?: SsrfValidationOptions;
      signal?: AbortSignal;
    } = {}
  ): Promise<DiscoveryRunResult> {
    const effectiveSsrfOptions = options.ssrfOptions ?? this.ssrfOptions;
    const validated = normalizeAndValidateUrlSyntax(rawUrl, effectiveSsrfOptions);
    const hostname = validated.hostname.toLowerCase();
    const tenantScope = options.tenantScope?.trim() || GLOBAL_TENANT_SCOPE;
    const pagePattern = normalizePathPattern(validated.toString());

    // Return cached discovery results if fresh, refresh !== true, and caller isn't requesting an uninspected non-root page
    const db = this.getDb();
    if (!options.refresh) {
      const existingCaps = await db.listSirCapabilities(hostname, tenantScope);
      const sched = await db.getSirSchedule(hostname);
      const hasPageSpecificOrRoot =
        pagePattern === '/' ||
        existingCaps.some((c) => c.pathPattern === pagePattern);
      if (existingCaps.length > 0 && sched?.lastProbeAt && hasPageSpecificOrRoot) {
        const ageSec = (Date.now() - Date.parse(sched.lastProbeAt)) / 1000;
        if (ageSec < 3600) {
          return {
            hostname,
            cached: true,
            probeDurationMs: 0,
            discoveredCount: existingCaps.filter((c) => c.status === 'discovered').length,
            verifiedCount: existingCaps.filter((c) => c.status === 'verified').length,
            failedCount: existingCaps.filter((c) => c.status === 'failed').length,
            capabilities: existingCaps,
          };
        }
      }
    }

    const inFlightKey = `${tenantScope}::${hostname}::${pagePattern}`;
    const existingPromise = this.inFlightDiscoveries.get(inFlightKey);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async (): Promise<DiscoveryRunResult> => {
      if (!this.discoverySemaphore.tryAcquire()) {
        throw new Error('Discovery concurrency pool busy; retry shortly.');
      }
      const start = performance.now();
      try {
        const output = await runDomainCapabilityDiscovery(validated.toString(), {
          tenantScope,
          ssrfOptions: effectiveSsrfOptions,
          signal: options.signal,
          timeoutMs: this.probeTimeoutMs,
        });

        await db.runInTransaction(async () => {
          const capIdMap = new Map<string, string>();
          for (const cap of output.capabilities) {
            const capScope = output.capabilityScopes.get(cap.capabilityId) ?? GLOBAL_TENANT_SCOPE;
            const persistedId = await db.upsertSirCapability(cap, capScope);
            capIdMap.set(cap.capabilityId, persistedId);
          }
          for (const ev of output.evidence) {
            const evScope = output.evidenceScopes.get(ev.evidenceId) ?? GLOBAL_TENANT_SCOPE;
            const targetCapId = capIdMap.get(ev.capabilityId) ?? ev.capabilityId;
            await db.insertSirDiscoveryEvidence(
              targetCapId === ev.capabilityId ? ev : {...ev, capabilityId: targetCapId},
              evScope
            );
          }
        });

        await this.scheduler.recordProbeSuccessAsync(hostname, output.crawlDelaySec);

        const allCaps = await db.listSirCapabilities(hostname, tenantScope);
        return {
          hostname,
          cached: false,
          probeDurationMs: Math.max(1, Math.round(performance.now() - start)),
          discoveredCount: allCaps.filter((c) => c.status === 'discovered').length,
          verifiedCount: allCaps.filter((c) => c.status === 'verified').length,
          failedCount: allCaps.filter((c) => c.status === 'failed').length,
          capabilities: allCaps,
        };
      } catch (err) {
        await this.scheduler.recordProbeFailureAsync(
          hostname,
          err instanceof Error ? err.message : 'Discovery probe failed'
        );
        throw err;
      } finally {
        this.discoverySemaphore.release();
        this.inFlightDiscoveries.delete(inFlightKey);
      }
    })();

    this.inFlightDiscoveries.set(inFlightKey, promise);
    return promise;
  }

  listDomains(tenantScope: string, limit = 50, search = ''): DomainSummaryDto[] {
    const db = this.getSyncSqliteDb('listDomains');
    const profiles = db.listSirDomainProfiles(tenantScope, limit, search);
    return profiles.map((p) => {
      const caps = db.listSirCapabilities(p.hostname, tenantScope);
      const verified = Array.from(new Set(caps.filter((c) => c.status === 'verified').map((c) => c.capabilityType)));
      const discovered = Array.from(new Set(caps.filter((c) => c.status === 'discovered').map((c) => c.capabilityType)));
      const failed = Array.from(new Set(caps.filter((c) => c.status === 'failed').map((c) => c.capabilityType)));
      const conf = calculateConfidence(p.totalRequests, p.successCount, p.consecutiveFailures);

      return {
        hostname: p.hostname,
        totalRequests: p.totalRequests,
        successRate: p.totalRequests > 0 ? Number((p.successCount / p.totalRequests).toFixed(2)) : 0,
        avgLatencyMs: p.avgLatencyMs,
        p95LatencyMs: p.p95LatencyMs,
        avgQualityScore: p.avgQualityScore,
        confidence: conf.confidence,
        confidenceLabel: conf.confidenceLabel,
        capabilitiesSummary: {verified, discovered, failed},
        recommendedLayer: p.recommendedLayer,
        lastSeenAt: p.lastSeenAt,
      };
    });
  }

  async listDomainsAsync(tenantScope: string, limit = 50, search = ''): Promise<DomainSummaryDto[]> {
    const db = this.getDb();
    const profiles = await db.listSirDomainProfiles(tenantScope, limit, search);
    const results: DomainSummaryDto[] = [];
    for (const p of profiles) {
      const caps = await db.listSirCapabilities(p.hostname, tenantScope);
      const verified = Array.from(new Set(caps.filter((c) => c.status === 'verified').map((c) => c.capabilityType)));
      const discovered = Array.from(new Set(caps.filter((c) => c.status === 'discovered').map((c) => c.capabilityType)));
      const failed = Array.from(new Set(caps.filter((c) => c.status === 'failed').map((c) => c.capabilityType)));
      const conf = calculateConfidence(p.totalRequests, p.successCount, p.consecutiveFailures);

      results.push({
        hostname: p.hostname,
        totalRequests: p.totalRequests,
        successRate: p.totalRequests > 0 ? Number((p.successCount / p.totalRequests).toFixed(2)) : 0,
        avgLatencyMs: p.avgLatencyMs,
        p95LatencyMs: p.p95LatencyMs,
        avgQualityScore: p.avgQualityScore,
        confidence: conf.confidence,
        confidenceLabel: conf.confidenceLabel,
        capabilitiesSummary: {verified, discovered, failed},
        recommendedLayer: p.recommendedLayer,
        lastSeenAt: p.lastSeenAt,
      });
    }
    return results;
  }

  getDomainDetail(tenantScope: string, hostnameInput: string): DomainDetailDto {
    const db = this.getSyncSqliteDb('getDomainDetail');
    const hostname = hostnameInput.trim().toLowerCase();
    const domainProfile = db.getSirDomainProfile(tenantScope, hostname);
    const capabilities = db.listSirCapabilities(hostname, tenantScope);
    const evidence = db.listSirEvidenceForDomain(hostname, 120, tenantScope);
    const evidenceByCap = new Map<string, typeof evidence>();
    for (const ev of evidence) {
      const arr = evidenceByCap.get(ev.capabilityId) ?? [];
      arr.push(ev);
      evidenceByCap.set(ev.capabilityId, arr);
    }

    const enrichedCaps = capabilities.map((c) => ({
      ...c,
      evidence: (evidenceByCap.get(c.capabilityId) ?? []).slice(0, 5),
    }));

    const pathProfiles = db.listSirPathProfiles(tenantScope, hostname);
    const freshnessRecords = db.listSirFreshnessForDomain(tenantScope, hostname);
    const sitemapCap = enrichedCaps.find((c) => c.capabilityType === 'sitemap' && c.status === 'verified') ?? null;

    const total = domainProfile?.totalRequests ?? 0;
    const succ = domainProfile?.successCount ?? 0;
    const consec = domainProfile?.consecutiveFailures ?? 0;
    const domConf = calculateConfidence(total, succ, consec);

    const recommendation = recommendRetrievalStrategy({
      url: `https://${hostname}/`,
      policy: 'balanced',
      domainProfile,
      pathProfiles,
      capabilities: enrichedCaps,
      freshnessRecords,
    });

    return {
      hostname,
      reliability: {
        totalRequests: total,
        successCount: succ,
        failureCount: domainProfile?.failureCount ?? 0,
        timeoutCount: domainProfile?.timeoutCount ?? 0,
        consecutiveFailures: consec,
        successRate: total > 0 ? Number((succ / total).toFixed(2)) : 0,
        avgLatencyMs: domainProfile?.avgLatencyMs ?? 0,
        p95LatencyMs: domainProfile?.p95LatencyMs ?? 0,
        avgQualityScore: domainProfile?.avgQualityScore ?? 0,
        confidence: domConf.confidence,
        confidenceLabel: domConf.confidenceLabel,
      },
      capabilities: enrichedCaps,
      pathProfiles: pathProfiles.map((pp) => {
        const c = calculateConfidence(pp.sampleCount, pp.successCount, pp.consecutiveFailures);
        return {
          pathPattern: pp.pathPattern,
          sampleCount: pp.sampleCount,
          successCount: pp.successCount,
          failureCount: pp.failureCount,
          avgLatencyMs: pp.avgLatencyMs,
          p95LatencyMs: pp.p95LatencyMs,
          avgQualityScore: pp.avgQualityScore,
          browserEscalationCount: pp.browserEscalationCount,
          confidence: c.confidence,
          confidenceLabel: c.confidenceLabel,
          methods: pp.methods,
          lastSeenAt: pp.lastSeenAt,
        };
      }),
      freshness: summarizeFreshness(freshnessRecords[0] ?? null, sitemapCap),
      schedule: (() => {
        if (!domainProfile && capabilities.length === 0) return null;
        const rawSchedule = db.getSirSchedule(hostname);
        if (!rawSchedule) return null;
        return {
          ...rawSchedule,
          lastError: sanitizeRegistryErrorMessage(rawSchedule.lastError),
        };
      })(),
      recommendation,
    };
  }

  async getDomainDetailAsync(tenantScope: string, hostnameInput: string): Promise<DomainDetailDto> {
    const db = this.getDb();
    const hostname = hostnameInput.trim().toLowerCase();
    const domainProfile = await db.getSirDomainProfile(tenantScope, hostname);
    const capabilities = await db.listSirCapabilities(hostname, tenantScope);
    const evidence = await db.listSirEvidenceForDomain(hostname, 120, tenantScope);
    const evidenceByCap = new Map<string, typeof evidence>();
    for (const ev of evidence) {
      const arr = evidenceByCap.get(ev.capabilityId) ?? [];
      arr.push(ev);
      evidenceByCap.set(ev.capabilityId, arr);
    }

    const enrichedCaps = capabilities.map((c) => ({
      ...c,
      evidence: (evidenceByCap.get(c.capabilityId) ?? []).slice(0, 5),
    }));

    const pathProfiles = await db.listSirPathProfiles(tenantScope, hostname);
    const freshnessRecords = await db.listSirFreshnessForDomain(tenantScope, hostname);
    const sitemapCap = enrichedCaps.find((c) => c.capabilityType === 'sitemap' && c.status === 'verified') ?? null;

    const total = domainProfile?.totalRequests ?? 0;
    const succ = domainProfile?.successCount ?? 0;
    const consec = domainProfile?.consecutiveFailures ?? 0;
    const domConf = calculateConfidence(total, succ, consec);

    const recommendation = recommendRetrievalStrategy({
      url: `https://${hostname}/`,
      policy: 'balanced',
      domainProfile,
      pathProfiles,
      capabilities: enrichedCaps,
      freshnessRecords,
    });

    let schedule: DomainDetailDto['schedule'] = null;
    if (domainProfile || capabilities.length > 0) {
      const rawSchedule = await db.getSirSchedule(hostname);
      if (rawSchedule) {
        schedule = {
          ...rawSchedule,
          lastError: sanitizeRegistryErrorMessage(rawSchedule.lastError),
        };
      }
    }

    return {
      hostname,
      reliability: {
        totalRequests: total,
        successCount: succ,
        failureCount: domainProfile?.failureCount ?? 0,
        timeoutCount: domainProfile?.timeoutCount ?? 0,
        consecutiveFailures: consec,
        successRate: total > 0 ? Number((succ / total).toFixed(2)) : 0,
        avgLatencyMs: domainProfile?.avgLatencyMs ?? 0,
        p95LatencyMs: domainProfile?.p95LatencyMs ?? 0,
        avgQualityScore: domainProfile?.avgQualityScore ?? 0,
        confidence: domConf.confidence,
        confidenceLabel: domConf.confidenceLabel,
      },
      capabilities: enrichedCaps,
      pathProfiles: pathProfiles.map((pp) => {
        const c = calculateConfidence(pp.sampleCount, pp.successCount, pp.consecutiveFailures);
        return {
          pathPattern: pp.pathPattern,
          sampleCount: pp.sampleCount,
          successCount: pp.successCount,
          failureCount: pp.failureCount,
          avgLatencyMs: pp.avgLatencyMs,
          p95LatencyMs: pp.p95LatencyMs,
          avgQualityScore: pp.avgQualityScore,
          browserEscalationCount: pp.browserEscalationCount,
          confidence: c.confidence,
          confidenceLabel: c.confidenceLabel,
          methods: pp.methods,
          lastSeenAt: pp.lastSeenAt,
        };
      }),
      freshness: summarizeFreshness(freshnessRecords[0] ?? null, sitemapCap),
      schedule,
      recommendation,
    };
  }

  recommendStrategy(
    tenantScope: string,
    rawUrl: string,
    policy: PolicyMode = 'balanced',
    ssrfOptions?: SsrfValidationOptions
  ): RecommendResponseDto {
    const db = this.getSyncSqliteDb('recommendStrategy');
    const validated = normalizeAndValidateUrlSyntax(rawUrl, ssrfOptions ?? this.ssrfOptions);
    const hostname = validated.hostname.toLowerCase();
    const domainProfile = db.getSirDomainProfile(tenantScope, hostname);
    const pathProfiles = db.listSirPathProfiles(tenantScope, hostname);
    const capabilities = db.listSirCapabilities(hostname, tenantScope);
    const freshnessRecords = db.listSirFreshnessForDomain(tenantScope, hostname);

    const recommendation = recommendRetrievalStrategy({
      url: validated.toString(),
      policy,
      domainProfile,
      pathProfiles,
      capabilities,
      freshnessRecords,
    });

    return {
      url: sanitizeUrlForRegistry(validated.toString()),
      hostname,
      policy,
      matchedPathPattern: recommendation.matchedPathPattern,
      mode: 'recommendation_only',
      recommendation,
    };
  }

  async recommendStrategyAsync(
    tenantScope: string,
    rawUrl: string,
    policy: PolicyMode = 'balanced',
    ssrfOptions?: SsrfValidationOptions
  ): Promise<RecommendResponseDto> {
    const db = this.getDb();
    const validated = normalizeAndValidateUrlSyntax(rawUrl, ssrfOptions ?? this.ssrfOptions);
    const hostname = validated.hostname.toLowerCase();
    const domainProfile = await db.getSirDomainProfile(tenantScope, hostname);
    const pathProfiles = await db.listSirPathProfiles(tenantScope, hostname);
    const capabilities = await db.listSirCapabilities(hostname, tenantScope);
    const freshnessRecords = await db.listSirFreshnessForDomain(tenantScope, hostname);

    const recommendation = recommendRetrievalStrategy({
      url: validated.toString(),
      policy,
      domainProfile,
      pathProfiles,
      capabilities,
      freshnessRecords,
    });

    return {
      url: sanitizeUrlForRegistry(validated.toString()),
      hostname,
      policy,
      matchedPathPattern: recommendation.matchedPathPattern,
      mode: 'recommendation_only',
      recommendation,
    };
  }

  private shadowConsultationsCount = 0;
  private shadowRecommendationsGenerated = 0;
  private shadowInsufficientEvidenceCount = 0;
  private shadowMatchCount = 0;
  private shadowMismatchCount = 0;
  private shadowConfidenceSum = 0;
  private shadowLatenciesMs: number[] = [];
  private recommendedMethodCounts: Record<string, number> = {};
  private actualMethodCounts: Record<string, number> = {};
  private recentShadowComparisons: ShadowComparisonRecord[] = [];

  consultShadowStrategy(
    tenantScope: string,
    rawUrl: string,
    policy: PolicyMode,
    actualLayer: RetrievalLayer,
    actualSuccess: boolean,
    actualQuality: number,
    actualLatencyMs: number,
    ssrfOptions?: SsrfValidationOptions
  ): ShadowComparisonRecord | null {
    if (!this.enabled) return null;
    const db = this.getSyncSqliteDb('consultShadowStrategy');
    const start = performance.now();
    try {
      const validated = normalizeAndValidateUrlSyntax(rawUrl, ssrfOptions ?? this.ssrfOptions);
      const hostname = validated.hostname.toLowerCase();
      const pathPattern = normalizePathPattern(validated.toString());

      const domainProfile = db.getSirDomainProfile(tenantScope, hostname);
      const pathProfiles = db.listSirPathProfiles(tenantScope, hostname);
      const capabilities = db.listSirCapabilities(hostname, tenantScope);
      const freshnessRecords = db.listSirFreshnessForDomain(tenantScope, hostname);

      const recommendation = recommendRetrievalStrategy({
        url: validated.toString(),
        policy,
        domainProfile,
        pathProfiles,
        capabilities,
        freshnessRecords,
      });

      return this.finalizeShadowConsultation(
        tenantScope,
        hostname,
        pathPattern,
        recommendation,
        domainProfile?.totalRequests ?? 0,
        actualLayer,
        actualSuccess,
        actualQuality,
        actualLatencyMs,
        start
      );
    } catch (err) {
      return this.recordShadowError(tenantScope, actualLayer, actualSuccess, actualQuality, actualLatencyMs, start, err);
    }
  }

  async consultShadowStrategyAsync(
    tenantScope: string,
    rawUrl: string,
    policy: PolicyMode,
    actualLayer: RetrievalLayer,
    actualSuccess: boolean,
    actualQuality: number,
    actualLatencyMs: number,
    ssrfOptions?: SsrfValidationOptions
  ): Promise<ShadowComparisonRecord | null> {
    if (!this.enabled) return null;
    const db = this.getDb();
    const start = performance.now();
    try {
      const validated = normalizeAndValidateUrlSyntax(rawUrl, ssrfOptions ?? this.ssrfOptions);
      const hostname = validated.hostname.toLowerCase();
      const pathPattern = normalizePathPattern(validated.toString());

      const domainProfile = await db.getSirDomainProfile(tenantScope, hostname);
      const pathProfiles = await db.listSirPathProfiles(tenantScope, hostname);
      const capabilities = await db.listSirCapabilities(hostname, tenantScope);
      const freshnessRecords = await db.listSirFreshnessForDomain(tenantScope, hostname);

      const recommendation = recommendRetrievalStrategy({
        url: validated.toString(),
        policy,
        domainProfile,
        pathProfiles,
        capabilities,
        freshnessRecords,
      });

      return this.finalizeShadowConsultation(
        tenantScope,
        hostname,
        pathPattern,
        recommendation,
        domainProfile?.totalRequests ?? 0,
        actualLayer,
        actualSuccess,
        actualQuality,
        actualLatencyMs,
        start
      );
    } catch (err) {
      return this.recordShadowError(tenantScope, actualLayer, actualSuccess, actualQuality, actualLatencyMs, start, err);
    }
  }

  private finalizeShadowConsultation(
    tenantScope: string,
    hostname: string,
    pathPattern: string,
    recommendation: ReturnType<typeof recommendRetrievalStrategy>,
    evidenceSampleCount: number,
    actualLayer: RetrievalLayer,
    actualSuccess: boolean,
    actualQuality: number,
    actualLatencyMs: number,
    start: number
  ): ShadowComparisonRecord {
    const consultationDurationMs = Math.max(1, Math.round(performance.now() - start));
    this.shadowConsultationsCount++;
    this.shadowLatenciesMs.push(consultationDurationMs);
    if (this.shadowLatenciesMs.length > 200) this.shadowLatenciesMs.shift();

    const hasEvidence = recommendation.matchedScope !== 'cold_start';
    if (!hasEvidence || recommendation.confidence <= 0) {
      this.shadowInsufficientEvidenceCount++;
    } else {
      this.shadowRecommendationsGenerated++;
    }

    const recLayer = recommendation.recommendedLayer;
    const matched = recLayer === actualLayer || (
      (recLayer === 'lite_http' || recLayer === 'lite_feed' || recLayer === 'edge_feed_upgrade') &&
      (actualLayer === 'lite_http' || actualLayer === 'lite_feed' || actualLayer === 'edge_feed_upgrade')
    );

    if (matched) {
      this.shadowMatchCount++;
    } else {
      this.shadowMismatchCount++;
    }

    this.shadowConfidenceSum += recommendation.confidence;
    this.recommendedMethodCounts[recLayer] = (this.recommendedMethodCounts[recLayer] ?? 0) + 1;
    this.actualMethodCounts[actualLayer] = (this.actualMethodCounts[actualLayer] ?? 0) + 1;

    const record: ShadowComparisonRecord = {
      tenantScope,
      hostname,
      pathPattern,
      recommendedLayer: recLayer,
      recommendedTier: recommendation.recommendedTier,
      recommendationConfidence: recommendation.confidence,
      confidenceLabel: recommendation.confidenceLabel,
      evidenceSampleCount,
      matchedScope: recommendation.matchedScope,
      actualLayer,
      actualSuccess,
      actualQuality,
      actualLatencyMs,
      matched,
      consultationDurationMs,
      skipReason: null,
      timestamp: new Date().toISOString(),
    };

    this.recentShadowComparisons.unshift(record);
    if (this.recentShadowComparisons.length > 100) {
      this.recentShadowComparisons.pop();
    }

    return record;
  }

  private recordShadowError(
    tenantScope: string,
    actualLayer: RetrievalLayer,
    actualSuccess: boolean,
    actualQuality: number,
    actualLatencyMs: number,
    start: number,
    err: unknown
  ): ShadowComparisonRecord {
    const consultationDurationMs = Math.max(1, Math.round(performance.now() - start));
    this.shadowConsultationsCount++;
    return {
      tenantScope,
      hostname: '',
      pathPattern: '',
      recommendedLayer: 'lite_http',
      recommendedTier: 'tier_2_http',
      recommendationConfidence: 0,
      confidenceLabel: 'low_sample',
      evidenceSampleCount: 0,
      matchedScope: 'error',
      actualLayer,
      actualSuccess,
      actualQuality,
      actualLatencyMs,
      matched: false,
      consultationDurationMs,
      skipReason: err instanceof Error ? err.message : 'Consultation error',
      timestamp: new Date().toISOString(),
    };
  }

  getShadowMetrics(tenantScope?: string): ShadowMetricsSummary {
    const total = this.shadowConsultationsCount;
    const match = this.shadowMatchCount;
    const mismatch = this.shadowMismatchCount;
    const matchRate = total > 0 ? Number(((match / total) * 100).toFixed(1)) : 0;
    const mismatchRate = total > 0 ? Number(((mismatch / total) * 100).toFixed(1)) : 0;
    const avgConf = total > 0 ? Number((this.shadowConfidenceSum / total).toFixed(2)) : 0;

    const sortedLats = [...this.shadowLatenciesMs].sort((a, b) => a - b);
    const p50 = sortedLats.length ? sortedLats[Math.floor(sortedLats.length * 0.5)] : 0;
    const p95 = sortedLats.length ? sortedLats[Math.min(sortedLats.length - 1, Math.floor(sortedLats.length * 0.95))] : 0;
    const max = sortedLats.length ? sortedLats[sortedLats.length - 1] : 0;

    const filtered = tenantScope && tenantScope !== GLOBAL_TENANT_SCOPE
      ? this.recentShadowComparisons.filter(c => c.tenantScope === tenantScope)
      : this.recentShadowComparisons;

    return {
      totalShadowConsultations: total,
      recommendationsGenerated: this.shadowRecommendationsGenerated,
      insufficientEvidenceCount: this.shadowInsufficientEvidenceCount,
      matchCount: match,
      mismatchCount: mismatch,
      matchRatePct: matchRate,
      mismatchRatePct: mismatchRate,
      avgConfidence: avgConf,
      consultationLatency: {
        p50Ms: p50,
        p95Ms: p95,
        maxMs: max,
      },
      recommendedMethodCounts: this.recommendedMethodCounts,
      actualMethodCounts: this.actualMethodCounts,
      recentComparisons: filtered.slice(0, 25),
      activeRouting: getSirActiveRoutingMetrics(tenantScope),
    };
  }

  close(): void {
    this.scheduler.stop();
  }
}
