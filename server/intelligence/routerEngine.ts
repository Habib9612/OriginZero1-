import crypto from 'node:crypto';
import {LRUCache} from 'lru-cache';
import {z} from 'zod';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import {getDatabase} from '../db/index.ts';
import type {PersistentDatabase} from '../db/persistentDb.ts';
import {decideEdgeAction, evaluateContentQuality} from '../layers/edge.ts';
import {
  selectBetterExtraction,
  shouldAttemptExtractionRescue,
  TrafilaturaRescueAdapter,
  type HtmlExtractorAdapter,
} from '../layers/extractorAdapter.ts';
import {computeContentHash, GhostCache, type GhostLookupResult} from '../layers/ghost.ts';
import {executeLiteHttp, type LiteHttpResult, UpstreamHttpError} from '../layers/lite.ts';
import {createBrowserRenderer, type BrowserRenderer} from '../layers/live.ts';
import {pythonServiceClient} from '../python/pythonClient.ts';
import {logStructured, telemetryStore, withSpan} from '../observability/telemetry.ts';
import type {SourceIntelligenceRegistry} from '../registry/service.ts';
import {
  getRoutingHint,
  getSirActiveRoutingConfig,
  recordSirHintOutcome,
  type RoutingHint,
} from '../registry/activeRouting.ts';
import {
  CircuitOpenError,
  classifyRetryableError,
  ConcurrencyLimitError,
  ConcurrencySemaphore,
  OriginCircuitBreaker,
  RequestCancelledError,
  withRetry,
} from '../reliability/resilience.ts';
import {sanitizeUrlForRegistry} from '../registry/pathMatcher.ts';
import {
  normalizeAndValidateUrlSyntax,
  redactUrl,
  SsrfBlockedError,
  type SsrfValidationOptions,
} from '../security/ssrf.ts';
import {
  BrowserActionsSchema,
  type CacheStatus,
  type DecisionRecord,
  type OriginProfile,
  type PolicyMode,
  type QualityReport,
  type RetrievalLayer,
  type RetrievalResult,
  type SirRoutingHintTrace,
  type TraceStep,
} from '../types.ts';

export class BrowserActionsDisabledError extends Error {
  readonly code = 'BROWSER_ACTIONS_DISABLED';
  readonly statusCode = 403;
  constructor(message = 'Agent browser actions are disabled by platform configuration (ORIGINZERO_BROWSER_ACTIONS_ENABLED=false).') {
    super(message);
    this.name = 'BrowserActionsDisabledError';
  }
}

export class BrowserActionsSecurityError extends Error {
  readonly code = 'BROWSER_ACTIONS_SECURITY_BLOCKED';
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = 'BrowserActionsSecurityError';
  }
}

export interface RetrieveExecutionInput {
  tenantId: string;
  tenantConcurrencyLimit?: number;
  projectId?: string | null;
  apiKeyId?: string | null;
  url: string;
  policy: PolicyMode;
  bypassCache?: boolean;
  allowBrowser?: boolean;
  maxAgeSeconds?: number;
  signal?: AbortSignal;
  ssrfOptions?: SsrfValidationOptions;
  actions?: z.infer<typeof BrowserActionsSchema>;
}

const BROWSER_BASELINE_COST = '$2.85';
const COST_BY_TIER = {
  tier_1_feed: {cost: '$0.12', savingsPct: 96},
  tier_2_http: {cost: '$0.28', savingsPct: 90},
  tier_3_browser: {cost: '$2.40', savingsPct: 16},
} as const;

export class IntelligenceEngine {
  readonly ghost: GhostCache;
  readonly browserRenderer: BrowserRenderer;
  readonly extractionRescue: HtmlExtractorAdapter;
  readonly circuitBreaker: OriginCircuitBreaker;
  readonly config: OriginZeroConfig;
  readonly registry?: SourceIntelligenceRegistry;
  private readonly originProfiles: LRUCache<string, OriginProfile>;
  private readonly globalSemaphore: ConcurrencySemaphore;
  private readonly tenantSemaphores = new Map<string, ConcurrencySemaphore>();

  constructor(options: {
    config?: OriginZeroConfig;
    ghost?: GhostCache;
    browserRenderer?: BrowserRenderer;
    extractionRescue?: HtmlExtractorAdapter;
    globalConcurrency?: number;
    registry?: SourceIntelligenceRegistry;
  } = {}) {
    this.config = options.config ?? loadOriginZeroConfig();
    this.registry = options.registry;
    this.ghost =
      options.ghost ??
      new GhostCache({
        defaultTtlSeconds: this.config.valkey.cacheTtlSeconds,
        maxEntries: this.config.valkey.maxEntries,
        maxBytes: this.config.valkey.maxBytes,
        valkeyUrl: this.config.valkey.url,
      });
    this.browserRenderer =
      options.browserRenderer ?? createBrowserRenderer(this.config.browserService);
    this.extractionRescue =
      options.extractionRescue ??
      new TrafilaturaRescueAdapter(pythonServiceClient, {
        timeoutMs: this.config.extractionRescue.timeoutMs,
        maxConcurrency: this.config.extractionRescue.maxConcurrency,
        maxBytes: this.config.request.maxBytes,
      });
    this.circuitBreaker = new OriginCircuitBreaker(4, 30_000);
    this.originProfiles = new LRUCache<string, OriginProfile>({max: 2000});
    try {
      const db = getDatabase();
      if (db.driver === 'sqlite') {
        const rows = (db as unknown as PersistentDatabase).listIntelligenceProfiles();
        this.loadProfileRows(rows);
      }
    } catch (err) {
      logStructured('warn', 'origin_profiles_preload_failed', {
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
    }
    this.globalSemaphore = new ConcurrencySemaphore(
      options.globalConcurrency ?? this.config.request.maxConcurrency
    );
  }

  private loadProfileRows(rows: any[]): void {
    rows.forEach((r) => {
      this.originProfiles.set(r.hostname, {
        hostname: r.hostname,
        recommendedTier: r.recommended_tier,
        requiresBrowser: Boolean(r.requires_browser),
        knownFeedUrl: r.known_feed_url,
        avgQualityScore: r.avg_quality_score,
        avgLatencyMs: r.avg_latency_ms,
        successCount: r.success_count,
        failureCount: r.failure_count,
        lastStatus: r.last_status,
        lastUpdatedAt: r.last_updated_at,
      });
    });
  }

  async init(): Promise<void> {
    try {
      const rows = await getDatabase().listIntelligenceProfiles();
      this.loadProfileRows(rows);
    } catch (err) {
      logStructured('warn', 'origin_profiles_preload_failed', {
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
    }
  }

  private getTenantSemaphore(tenantId: string, limit: number): ConcurrencySemaphore {
    let sem = this.tenantSemaphores.get(tenantId);
    if (!sem) {
      sem = new ConcurrencySemaphore(Math.max(1, limit));
      this.tenantSemaphores.set(tenantId, sem);
    }
    return sem;
  }

  getOriginProfile(hostname: string): OriginProfile | undefined {
    return this.originProfiles.get(hostname);
  }

  private async updateOriginProfile(
    hostname: string,
    tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser',
    qualityScore: number,
    latencyMs: number,
    httpStatus: number,
    knownFeedUrl: string | null,
    succeeded: boolean
  ): Promise<void> {
    let safeFeedUrl: string | null = null;
    if (knownFeedUrl) {
      try {
        safeFeedUrl = sanitizeUrlForRegistry(knownFeedUrl);
      } catch {
        safeFeedUrl = null;
      }
    }

    const existing = this.originProfiles.get(hostname);
    const updated: OriginProfile = existing
      ? {
          hostname,
          recommendedTier: tierCode,
          requiresBrowser: tierCode === 'tier_3_browser',
          knownFeedUrl: safeFeedUrl ?? existing.knownFeedUrl,
          avgQualityScore: Math.round((existing.avgQualityScore * (existing.successCount + existing.failureCount) + qualityScore) / (existing.successCount + existing.failureCount + 1)),
          avgLatencyMs: Math.round((existing.avgLatencyMs * (existing.successCount + existing.failureCount) + latencyMs) / (existing.successCount + existing.failureCount + 1)),
          successCount: existing.successCount + (succeeded ? 1 : 0),
          failureCount: existing.failureCount + (succeeded ? 0 : 1),
          lastStatus: httpStatus,
          lastUpdatedAt: Date.now(),
        }
      : {
          hostname,
          recommendedTier: tierCode,
          requiresBrowser: tierCode === 'tier_3_browser',
          knownFeedUrl: safeFeedUrl,
          avgQualityScore: qualityScore,
          avgLatencyMs: latencyMs,
          successCount: succeeded ? 1 : 0,
          failureCount: succeeded ? 0 : 1,
          lastStatus: httpStatus,
          lastUpdatedAt: Date.now(),
        };

    this.originProfiles.set(hostname, updated);
    try {
      const maybePromise = getDatabase().saveIntelligenceProfile(updated);
      if (maybePromise instanceof Promise) {
        await maybePromise.catch((err) => {
          logStructured('warn', 'origin_profile_persist_failed', {
            hostname,
            error: err instanceof Error ? err.message : 'Unknown DB error',
          });
        });
      }
    } catch (err) {
      logStructured('warn', 'origin_profile_persist_failed', {
        hostname,
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
    }
  }

  async retrieve(input: RetrieveExecutionInput): Promise<RetrievalResult> {
    if (input.actions && input.actions.length > 0) {
      if (!this.config.browserService.browserActionsEnabled) {
        throw new BrowserActionsDisabledError();
      }
    }

    const requestId = `oz_${crypto.randomUUID().slice(0, 12)}`;
    const startedAt = performance.now();

    // Fail fast on syntax/SSRF before acquiring concurrency slots
    const validatedUrl = normalizeAndValidateUrlSyntax(input.url, input.ssrfOptions);
    const hostname = validatedUrl.hostname.toLowerCase();

    if (!this.globalSemaphore.tryAcquire()) {
      throw new ConcurrencyLimitError('Server retrieval concurrency limit reached.');
    }
    const tenantSem = this.getTenantSemaphore(input.tenantId, input.tenantConcurrencyLimit ?? 12);
    if (!tenantSem.tryAcquire()) {
      this.globalSemaphore.release();
      throw new ConcurrencyLimitError('Tenant concurrency quota exceeded; retry shortly.');
    }

    return withSpan(
      'originzero.retrieve',
      {
        'originzero.request_id': requestId,
        'originzero.tenant_id': input.tenantId,
        'originzero.policy': input.policy,
        'originzero.url': validatedUrl.toString(),
      },
      async (span) => {
        const traceId = span.spanContext().traceId;
        const steps: TraceStep[] = [];
        let retryCount = 0;

        try {
          if (input.actions && input.actions.length > 0) {
            const liveRes = await this.browserRenderer.render(validatedUrl.toString(), {
              timeoutMs: this.config.browserService.timeoutMs,
              signal: input.signal,
              ssrfOptions: input.ssrfOptions,
              actions: input.actions,
            });

            if (!liveRes.executed || !liveRes.extraction) {
              throw new Error(liveRes.error || 'LIVE browser action execution failed.');
            }

            const liveQuality = evaluateContentQuality(liveRes.extraction, liveRes.httpStatus);
            steps.push({
              stage: `LIVE Isolated Browser (${this.browserRenderer.mode})`,
              outcome: 'hit',
              durationMs: liveRes.durationMs,
              qualityScore: liveQuality.score,
              detail: `Executed ${input.actions.length} browser actions in isolated Chromium context.`,
            });

            if (liveRes.actionTrace) {
              for (const at of liveRes.actionTrace) {
                steps.push({
                  stage: `Browser Action (${at.type})`,
                  outcome: at.outcome === 'ok' ? 'hit' : 'error',
                  durationMs: at.durationMs,
                  detail: at.detail,
                });
              }
            }

            const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
            const contentHash = computeContentHash(liveRes.extraction.markdown);
            const decision: DecisionRecord = {
              selectedLayer: 'live_browser',
              reason: 'Interactive browser actions executed in LIVE layer.',
              previousAttempts: steps,
              fallbackUsed: false,
              resultStatus: 'success',
              latencyMs: totalMs,
              qualityScore: liveQuality.score,
              resourceCostPer1k: COST_BY_TIER.tier_3_browser.cost,
            };

            await telemetryStore.recordRetrievalAsync({
              requestId,
              traceId,
              tenantId: input.tenantId,
              projectId: input.projectId ?? null,
              apiKeyId: input.apiKeyId ?? null,
              hostname,
              url: redactUrl(liveRes.finalUrl),
              policy: input.policy,
              httpStatus: liveRes.httpStatus,
              resultStatus: 'success',
              layer: 'live_browser',
              cacheStatus: 'BYPASS',
              latencyMs: totalMs,
              qualityScore: liveQuality.score,
              retryCount: 0,
              browserExecuted: true,
              failed: false,
              timestamp: new Date().toISOString(),
              stepsJson: JSON.stringify(steps),
              decisionJson: JSON.stringify(decision),
              markdownPreview: liveRes.extraction.markdown.slice(0, 4000),
              contentType: 'text/html',
            });

            return {
              live: true,
              requestId,
              traceId,
              url: liveRes.finalUrl,
              policy: input.policy,
              httpStatus: liveRes.httpStatus,
              selectedTier: 'Tier 3 (LIVE Interactive Browser)',
              selectedLayer: 'live_browser',
              tierCode: 'tier_3_browser',
              cacheStatus: 'BYPASS',
              reason: 'Interactive browser actions executed in LIVE tier.',
              latencyMs: totalMs,
              estimatedCostPer1k: COST_BY_TIER.tier_3_browser.cost,
              browserBaselineCostPer1k: BROWSER_BASELINE_COST,
              savingsPct: COST_BY_TIER.tier_3_browser.savingsPct,
              qualityScore: liveQuality.score,
              fallbackUsed: false,
              retryCount: 0,
              contentHash,
              contentType: 'text/html',
              cacheControl: 'no-cache',
              screenshots: liveRes.screenshots,
              steps,
              decision,
              markdown: liveRes.extraction.markdown,
              structuredJson: {
                ...liveRes.extraction.structuredJson,
                selectedMethod: 'live_browser',
                policy: input.policy,
                requiresBrowser: true,
                qualityScore: liveQuality.score,
                cacheStatus: 'BYPASS',
                contentHash,
                requestId,
              },
            };
          }

          const originProfile = this.originProfiles.get(hostname);

          // STAGE 1: GHOST Cache Lookup
          const ghostStart = performance.now();
          const lookup: GhostLookupResult = await withSpan(
            'originzero.ghost.lookup',
            {'originzero.hostname': hostname},
            () =>
              this.ghost.lookup(input.tenantId, validatedUrl.toString(), input.policy, {
                bypassCache: input.bypassCache,
                maxAgeSeconds: input.maxAgeSeconds,
              })
          );
          const ghostMs = Math.max(1, Math.round(performance.now() - ghostStart));

          if (lookup.kind === 'fresh') {
            const entry = lookup.entry;
            steps.push({
              stage: 'GHOST Edge Cache Lookup',
              outcome: 'hit',
              durationMs: ghostMs,
              qualityScore: entry.qualityScore,
              detail: `Served fresh cached extraction (SHA-256 ${entry.contentHash.slice(0, 12)}, quality ${entry.qualityScore}/100).`,
            });
            const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
            const decision: DecisionRecord = {
              selectedLayer: 'ghost_cache',
              reason: 'Fresh GHOST cache entry satisfied policy freshness requirements; upstream fetch and browser skipped.',
              previousAttempts: steps,
              fallbackUsed: false,
              resultStatus: 'success',
              latencyMs: totalMs,
              qualityScore: entry.qualityScore,
              resourceCostPer1k: '$0.12',
            };
            await telemetryStore.recordRetrievalAsync({
              requestId,
              traceId,
              tenantId: input.tenantId,
              projectId: input.projectId ?? null,
              apiKeyId: input.apiKeyId ?? null,
              hostname,
              url: redactUrl(entry.url),
              policy: input.policy,
              httpStatus: entry.httpStatus,
              resultStatus: 'success',
              layer: 'ghost_cache',
              cacheStatus: 'HIT',
              latencyMs: totalMs,
              qualityScore: entry.qualityScore,
              retryCount: 0,
              browserExecuted: false,
              failed: false,
              timestamp: new Date().toISOString(),
              stepsJson: JSON.stringify(steps),
              decisionJson: JSON.stringify(decision),
              markdownPreview: entry.markdown.slice(0, 4000),
              contentType: entry.contentType,
            });
            await this.registry?.recordRetrievalObservationAsync({
              tenantId: input.tenantId,
              url: entry.url,
              hostname,
              selectedLayer: 'ghost_cache',
              tierCode: 'tier_1_feed',
              cacheStatus: 'HIT',
              httpStatus: entry.httpStatus,
              latencyMs: totalMs,
              qualityScore: entry.qualityScore,
              contentHash: entry.contentHash,
              contentType: entry.contentType,
              cacheControl: entry.cacheControl,
              etag: entry.etag,
              lastModified: entry.lastModified,
              fallbackUsed: false,
              failed: false,
            });
            try {
              await this.registry?.consultShadowStrategyAsync(
                input.tenantId,
                entry.url,
                input.policy,
                'ghost_cache',
                true,
                entry.qualityScore,
                totalMs,
                input.ssrfOptions
              );
            } catch {}

            return {
              live: true,
              requestId,
              traceId,
              url: entry.url,
              policy: input.policy,
              httpStatus: entry.httpStatus,
              selectedTier: 'GHOST Cache Hit (Tier 1)',
              selectedLayer: 'ghost_cache',
              tierCode: 'tier_1_feed',
              cacheStatus: 'HIT',
              reason: decision.reason,
              latencyMs: totalMs,
              estimatedCostPer1k: '$0.12',
              browserBaselineCostPer1k: BROWSER_BASELINE_COST,
              savingsPct: 96,
              qualityScore: entry.qualityScore,
              fallbackUsed: false,
              retryCount: 0,
              contentHash: entry.contentHash,
              contentType: entry.contentType,
              cacheControl: entry.cacheControl,
              steps,
              decision,
              markdown: entry.markdown,
              structuredJson: {
                ...entry.structuredJson,
                cacheStatus: 'HIT',
                selectedLayer: 'ghost_cache',
                contentHash: entry.contentHash,
              },
            };
          }

          steps.push({
            stage: 'GHOST Edge Cache Lookup',
            outcome: input.policy === 'max_freshness' || input.bypassCache ? 'skipped' : 'pass',
            durationMs: ghostMs,
            detail:
              input.policy === 'max_freshness' || input.bypassCache
                ? 'Bypassed GHOST cache per freshness directive.'
                : lookup.kind === 'stale_revalidate'
                  ? 'Stale entry found with ETag/Last-Modified; sending conditional HTTP revalidation.'
                  : originProfile
                    ? `Cache miss. Known origin profile: ${originProfile.recommendedTier} (avg quality ${originProfile.avgQualityScore}/100).`
                    : 'Cache miss on tenant key; probing origin via LITE direct HTTP.',
          });

          // Circuit breaker gate before outbound upstream calls
          this.circuitBreaker.assertAllowed(hostname);

          // STAGE 1b: Optional SIR Active Routing Hint (flag-gated: ORIGINZERO_SIR_ACTIVE_ROUTING=true)
          const activeRoutingCfg = getSirActiveRoutingConfig();
          let sirHintRaw: RoutingHint | null = null;
          let sirHintTrace: SirRoutingHintTrace | undefined;
          if (activeRoutingCfg.enabled) {
            const hintStart = performance.now();
            try {
              sirHintRaw = await getRoutingHint(hostname, input.tenantId);
            } catch {
              sirHintRaw = null;
            }
            const hintMs = Math.max(0, Math.round(performance.now() - hintStart));
            if (sirHintRaw) {
              sirHintTrace = {
                recommendedStartLayer: sirHintRaw.recommendedStartLayer,
                confidence: sirHintRaw.confidence,
                applied: true,
                mode: activeRoutingCfg.mode,
                sampleSize: sirHintRaw.sampleSize,
                reason: sirHintRaw.reason,
              };
              steps.push({
                stage: `SIR Active Routing Hint (${activeRoutingCfg.mode})`,
                outcome: 'hit',
                durationMs: hintMs,
                detail: `Hint ${sirHintRaw.recommendedStartLayer} (confidence ${sirHintRaw.confidence}, n=${sirHintRaw.sampleSize}): ${sirHintRaw.reason}`,
              });
            }
          }

          // STAGE 2: LITE Direct HTTP Retrieval with Tenacity-style retries & 304 conditional headers
          const conditionalHeaders =
            lookup.kind === 'stale_revalidate'
              ? {
                  ifNoneMatch: lookup.entry.etag,
                  ifModifiedSince: lookup.entry.lastModified,
                }
              : {};

          let liteResult: LiteHttpResult | undefined;

          // Node.js LITE is the sole controlled HTTP egress path (DNS-pinned, redirect-validated, byte-capped).
          {
            try {
              const retried = await withRetry(
                () =>
                  withSpan('originzero.lite.fetch', {'originzero.hostname': hostname}, () =>
                    executeLiteHttp(validatedUrl.toString(), {
                      ...conditionalHeaders,
                      timeoutMs: this.config.request.timeoutMs,
                      maxBytes: this.config.request.maxBytes,
                      maxRedirects: this.config.request.maxRedirects,
                      userAgent: this.config.request.userAgent,
                      signal: input.signal,
                      ssrfOptions: input.ssrfOptions,
                      retainRawHtml: this.extractionRescue.isAvailable(),
                    })
                  ),
                {
                  maxAttempts: this.config.request.retryMaxAttempts,
                  baseDelayMs: 120,
                  maxDelayMs: 1200,
                  signal: input.signal,
                  onRetry: () => telemetryStore.recordRetry(),
                }
              );
              liteResult = retried.value;
              retryCount = retried.retryCount;
              this.circuitBreaker.recordSuccess(hostname);
            } catch (err) {
              if (err instanceof RequestCancelledError || input.signal?.aborted) {
                throw err;
              }
              const cls = classifyRetryableError(err);
              if (!(err instanceof SsrfBlockedError) && cls.retryable) {
                this.circuitBreaker.recordFailure(hostname);
              }
              telemetryStore.recordExtractionFailure();
              const failDurationMs = Math.max(1, Math.round(performance.now() - startedAt));
              const failErrMsg = err instanceof Error ? err.message : 'Upstream HTTP retrieval failed.';
              const failStatus = err instanceof UpstreamHttpError ? err.httpStatus : null;
              const failCode =
                err instanceof SsrfBlockedError
                  ? err.code
                  : err instanceof UpstreamHttpError
                    ? `UPSTREAM_HTTP_${err.httpStatus}`
                    : cls.reason.toUpperCase();
              const failSteps: TraceStep[] = [
                ...steps,
                {
                  stage: 'LITE Direct HTTP Fetch',
                  outcome: 'error',
                  durationMs: failDurationMs,
                  detail: failErrMsg,
                },
              ];
              await telemetryStore.recordRetrievalAsync({
                requestId,
                traceId,
                tenantId: input.tenantId,
                projectId: input.projectId ?? null,
                apiKeyId: input.apiKeyId ?? null,
                hostname,
                url: redactUrl(validatedUrl.toString()),
                policy: input.policy,
                httpStatus: failStatus,
                resultStatus: 'failed',
                errorCode: failCode,
                errorMessage: failErrMsg,
                layer: 'lite_http',
                cacheStatus: 'MISS',
                latencyMs: failDurationMs,
                qualityScore: 0,
                retryCount,
                browserExecuted: false,
                failed: true,
                timestamp: new Date().toISOString(),
                stepsJson: JSON.stringify(failSteps),
              });
              await this.registry?.recordRetrievalObservationAsync({
                tenantId: input.tenantId,
                url: validatedUrl.toString(),
                hostname,
                selectedLayer: 'lite_http',
                tierCode: 'tier_2_http',
                cacheStatus: 'MISS',
                httpStatus: err instanceof UpstreamHttpError ? err.httpStatus : 0,
                latencyMs: failDurationMs,
                qualityScore: 0,
                contentHash: '',
                contentType: '',
                cacheControl: 'none',
                fallbackUsed: false,
                timedOut: cls.reason.toUpperCase().includes('TIMEOUT'),
                failed: true,
              });
              throw err;
            }
          }

          // Handle HTTP 304 Not Modified revalidation!
          if (liteResult.notModified && lookup.kind === 'stale_revalidate') {
            const refreshed = await this.ghost.revalidate304(
              input.tenantId,
              validatedUrl.toString(),
              {
                etag: liteResult.etag,
                lastModified: liteResult.lastModified,
                cacheControl: liteResult.cacheControl,
              }
            );
            if (refreshed) {
              steps.push({
                stage: 'LITE Conditional Revalidation (304)',
                outcome: 'hit',
                durationMs: liteResult.durationMs,
                qualityScore: refreshed.qualityScore,
                detail: `Origin confirmed 304 Not Modified in ${liteResult.durationMs} ms; refreshed TTL without re-downloading payload.`,
              });
              const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
              const decision: DecisionRecord = {
                selectedLayer: 'ghost_revalidated',
                reason: 'Conditional ETag/Last-Modified validation returned 304 Not Modified; reused verified GHOST payload.',
                previousAttempts: steps,
                fallbackUsed: false,
                resultStatus: 'success',
                latencyMs: totalMs,
                qualityScore: refreshed.qualityScore,
                resourceCostPer1k: '$0.12',
              };
              await telemetryStore.recordRetrievalAsync({
                requestId,
                traceId,
                tenantId: input.tenantId,
                projectId: input.projectId ?? null,
                apiKeyId: input.apiKeyId ?? null,
                hostname,
                url: redactUrl(refreshed.url),
                policy: input.policy,
                httpStatus: 304,
                resultStatus: 'success',
                layer: 'ghost_revalidated',
                cacheStatus: 'REVALIDATED_304',
                latencyMs: totalMs,
                qualityScore: refreshed.qualityScore,
                retryCount,
                browserExecuted: false,
                failed: false,
                timestamp: new Date().toISOString(),
                stepsJson: JSON.stringify(steps),
                decisionJson: JSON.stringify(decision),
                markdownPreview: refreshed.markdown.slice(0, 4000),
                contentType: refreshed.contentType,
              });
              await this.registry?.recordRetrievalObservationAsync({
                tenantId: input.tenantId,
                url: refreshed.url,
                hostname,
                selectedLayer: 'ghost_revalidated',
                tierCode: 'tier_1_feed',
                cacheStatus: 'REVALIDATED_304',
                httpStatus: 304,
                latencyMs: totalMs,
                qualityScore: refreshed.qualityScore,
                contentHash: refreshed.contentHash,
                contentType: refreshed.contentType,
                cacheControl: liteResult.cacheControl,
                etag: refreshed.etag,
                lastModified: refreshed.lastModified,
                fallbackUsed: false,
                failed: false,
              });
              try {
                await this.registry?.consultShadowStrategyAsync(
                  input.tenantId,
                  refreshed.url,
                  input.policy,
                  'ghost_revalidated',
                  true,
                  refreshed.qualityScore,
                  totalMs,
                  input.ssrfOptions
                );
              } catch {}

              return {
                live: true,
                requestId,
                traceId,
                url: refreshed.url,
                policy: input.policy,
                httpStatus: 304,
                selectedTier: 'GHOST Conditional 304 (Tier 1)',
                selectedLayer: 'ghost_revalidated',
                tierCode: 'tier_1_feed',
                cacheStatus: 'REVALIDATED_304',
                reason: decision.reason,
                latencyMs: totalMs,
                estimatedCostPer1k: '$0.12',
                browserBaselineCostPer1k: BROWSER_BASELINE_COST,
                savingsPct: 96,
                qualityScore: refreshed.qualityScore,
                fallbackUsed: false,
                retryCount,
                contentHash: refreshed.contentHash,
                contentType: refreshed.contentType,
                cacheControl: liteResult.cacheControl,
                steps,
                decision,
                markdown: refreshed.markdown,
                structuredJson: {
                  ...refreshed.structuredJson,
                  cacheStatus: 'REVALIDATED_304',
                  selectedLayer: 'ghost_revalidated',
                  contentHash: refreshed.contentHash,
                },
              };
            }
          }

          if (!liteResult.extraction) {
            throw new UpstreamHttpError(liteResult.httpStatus);
          }

          let activeExtraction = liteResult.extraction;
          let activeStatus = liteResult.httpStatus;
          let activeFinalUrl = liteResult.finalUrl;
          let activeContentType = liteResult.contentType;
          let activeCacheControl = liteResult.cacheControl;
          let activeEtag = liteResult.etag;
          let activeLastModified = liteResult.lastModified;

          // STAGE 3: EDGE Quality Evaluation
          let liteQuality: QualityReport = evaluateContentQuality(activeExtraction, activeStatus);
          const beforeEscalationQualityScore = liteQuality.score;

          steps.push({
            stage: activeExtraction.isStructuredFeed
              ? 'LITE Structured Feed & JSON Parser'
              : 'LITE Direct HTTP & Readability Extraction',
            outcome: liteQuality.sufficient ? 'hit' : 'escalate',
            durationMs: liteResult.durationMs,
            qualityScore: liteQuality.score,
            detail: activeExtraction.isStructuredFeed
              ? `Parsed native ${activeContentType.split(';')[0]} payload (${liteQuality.wordCount} words, quality ${liteQuality.score}/100).`
              : `Extracted ${liteQuality.wordCount} words via Readability + Turndown (quality ${liteQuality.score}/100${liteQuality.hasAlternateFeed ? ', RSS/Atom feed detected' : ''}).`,
          });

          // STAGE 3a: Optional Offline Secondary HTML Extraction Rescue (borderline/weak extractions only)
          const rawHtmlForRescue = liteResult.rawHtml;
          liteResult.rawHtml = undefined; // Release reference promptly after handoff
          if (rawHtmlForRescue && this.extractionRescue.isAvailable()) {
            const eligibility = shouldAttemptExtractionRescue({
              extraction: activeExtraction,
              quality: liteQuality,
              httpStatus: activeStatus,
              contentType: activeContentType,
              rawHtmlBytes: liteResult.rawBytes,
              policy: input.policy,
            });
            if (eligibility.shouldRescue) {
              try {
                const rescueOut = await withSpan(
                  'originzero.edge.extraction_rescue',
                  {'originzero.hostname': hostname},
                  () =>
                    this.extractionRescue.extract({
                      html: rawHtmlForRescue,
                      finalUrl: activeFinalUrl,
                      contentType: activeContentType,
                      timeoutMs: this.config.extractionRescue.timeoutMs,
                      maxBytes: this.config.request.maxBytes,
                      signal: input.signal,
                      baseline: activeExtraction,
                    })
                );

                if (rescueOut.ok && rescueOut.extraction) {
                  const comparison = selectBetterExtraction({
                    native: activeExtraction,
                    nativeQuality: liteQuality,
                    candidate: rescueOut.extraction,
                    httpStatus: activeStatus,
                  });
                  if (comparison.selected === 'candidate') {
                    activeExtraction = comparison.extraction;
                    liteQuality = comparison.quality;
                    steps.push({
                      stage: 'EDGE Secondary Extraction Rescue',
                      outcome: 'hit',
                      durationMs: rescueOut.durationMs,
                      qualityScore: comparison.quality.score,
                      detail: comparison.reason,
                    });
                  } else {
                    steps.push({
                      stage: 'EDGE Secondary Extraction Rescue',
                      outcome: 'pass',
                      durationMs: rescueOut.durationMs,
                      qualityScore: liteQuality.score,
                      detail: comparison.reason,
                    });
                  }
                } else {
                  steps.push({
                    stage: 'EDGE Secondary Extraction Rescue',
                    outcome: 'skipped',
                    durationMs: rescueOut.durationMs,
                    detail: 'Secondary extraction did not produce a stronger result; primary extraction retained.',
                  });
                }
              } catch {
                steps.push({
                  stage: 'EDGE Secondary Extraction Rescue',
                  outcome: 'skipped',
                  durationMs: 0,
                  detail: 'Secondary extraction unavailable; primary extraction retained.',
                });
              }
            }
          }

          const edgeDecision = decideEdgeAction(
            liteQuality,
            activeStatus,
            input.policy,
            input.allowBrowser,
            this.browserRenderer.mode !== 'disabled',
            activeFinalUrl
          );

          let selectedLayer: RetrievalLayer = activeExtraction.isStructuredFeed ? 'lite_feed' : 'lite_http';
          let tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser' = activeExtraction.isStructuredFeed
            ? 'tier_1_feed'
            : 'tier_2_http';
          let finalQuality = liteQuality;
          let fallbackUsed = false;
          let browserExecuted = false;
          let afterEscalationQualityScore: number | undefined;
          let resultStatus: 'success' | 'access_restricted' | 'rate_limited' | 'failed' = 'success';

          // STAGE 3b: EDGE Selective Alternate Feed Upgrade (when HTML has RSS/Atom alternate link or SIR EDGE hint)
          const hintFeedCandidate =
            activeExtraction.alternateFeedUrl ??
            (sirHintRaw?.recommendedStartLayer === 'edge_feed_upgrade' ? originProfile?.knownFeedUrl ?? null : null);
          const shouldTryFeedWithHint =
            Boolean(hintFeedCandidate) &&
            (edgeDecision.shouldTryFeedUpgrade || sirHintRaw?.recommendedStartLayer === 'edge_feed_upgrade');

          if (shouldTryFeedWithHint && hintFeedCandidate) {
            try {
              const feedAttempt = await executeLiteHttp(hintFeedCandidate, {
                timeoutMs: 3500,
                signal: input.signal,
                ssrfOptions: input.ssrfOptions,
              });
              if (feedAttempt.httpStatus < 400 && feedAttempt.extraction) {
                const feedQuality = evaluateContentQuality(feedAttempt.extraction, feedAttempt.httpStatus);
                if (feedQuality.score > finalQuality.score) {
                  activeExtraction = feedAttempt.extraction;
                  activeStatus = feedAttempt.httpStatus;
                  activeFinalUrl = feedAttempt.finalUrl;
                  activeContentType = feedAttempt.contentType;
                  activeCacheControl = feedAttempt.cacheControl;
                  activeEtag = feedAttempt.etag;
                  activeLastModified = feedAttempt.lastModified;
                  finalQuality = feedQuality;
                  selectedLayer = 'edge_feed_upgrade';
                  tierCode = 'tier_1_feed';
                  afterEscalationQualityScore = feedQuality.score;
                  steps.push({
                    stage: 'EDGE Selective Feed Upgrade',
                    outcome: 'hit',
                    durationMs: feedAttempt.durationMs,
                    qualityScore: feedQuality.score,
                    detail: `Discovered & fetched alternate RSS/Atom feed, raising quality from ${beforeEscalationQualityScore} to ${feedQuality.score}/100 without a browser.`,
                  });
                }
              }
            } catch {
              steps.push({
                stage: 'EDGE Selective Feed Upgrade',
                outcome: 'skipped',
                durationMs: 0,
                detail: 'Alternate feed probe did not improve payload; continuing with LITE/EDGE evaluation.',
              });
            }
          }

          const enforceSkipLive =
            activeRoutingCfg.enabled &&
            activeRoutingCfg.mode === 'enforce' &&
            Boolean(sirHintRaw?.skipLive);

          // STAGE 4: Controlled LIVE Browser Escalation (ONLY when EDGE says LITE is insufficient & policy allows)
          if (edgeDecision.shouldEscalateToLive && selectedLayer !== 'edge_feed_upgrade' && !enforceSkipLive) {
            fallbackUsed = true;
            const liveRes = await withSpan(
              'originzero.live.render',
              {'originzero.hostname': hostname},
              () =>
                this.browserRenderer.render(activeFinalUrl, {
                  timeoutMs: this.config.browserService.timeoutMs,
                  signal: input.signal,
                  ssrfOptions: input.ssrfOptions,
                })
            );

            if (liveRes.executed && liveRes.extraction) {
              browserExecuted = true;
              const liveQuality = evaluateContentQuality(liveRes.extraction, liveRes.httpStatus);
              afterEscalationQualityScore = liveQuality.score;

              if (liveQuality.score >= finalQuality.score) {
                activeExtraction = liveRes.extraction;
                activeStatus = liveRes.httpStatus;
                activeFinalUrl = liveRes.finalUrl;
                finalQuality = liveQuality;
              }

              selectedLayer = 'live_browser';
              tierCode = 'tier_3_browser';
              steps.push({
                stage: `LIVE Isolated Browser (${this.browserRenderer.mode})`,
                outcome: 'hit',
                durationMs: liveRes.durationMs,
                qualityScore: liveQuality.score,
                detail: `Rendered DOM in isolated Chromium context; quality ${beforeEscalationQualityScore}/100 -> ${liveQuality.score}/100.`,
              });
            } else {
              telemetryStore.recordExtractionFailure();
              steps.push({
                stage: `LIVE Isolated Browser (${this.browserRenderer.mode})`,
                outcome: 'skipped',
                durationMs: liveRes.durationMs,
                detail: `Browser execution unavailable (${liveRes.error || 'worker unavailable'}); returning LITE extraction without simulating browser success.`,
              });
            }
          } else if (enforceSkipLive && edgeDecision.shouldEscalateToLive && selectedLayer !== 'edge_feed_upgrade') {
            steps.push({
              stage: 'LIVE Browser Execution (Skipped by SIR Enforce)',
              outcome: 'skipped',
              durationMs: 0,
              detail: sirHintRaw?.reason || 'SIR active routing enforce policy skipped LIVE escalation.',
            });
          } else if (selectedLayer !== 'edge_feed_upgrade') {
            steps.push({
              stage:
                this.browserRenderer.mode === 'disabled'
                  ? 'LIVE Browser Execution (Disabled)'
                  : 'LIVE Headless Browser Execution',
              outcome: 'skipped',
              durationMs: 0,
              detail: edgeDecision.reason,
            });
          }

          // Final authoritative HTTP & content status classification across all execution paths
          if (activeStatus === 401 || activeStatus === 403 || activeStatus === 451 || finalQuality.hasChallengeMarkers) {
            resultStatus = 'access_restricted';
          } else if (activeStatus === 429) {
            resultStatus = 'rate_limited';
          } else if (activeStatus >= 400 || activeStatus < 200) {
            resultStatus = 'failed';
          } else if (activeExtraction.emptyResponse && !activeExtraction.isStructuredFeed && finalQuality.wordCount === 0) {
            resultStatus = 'failed';
          } else {
            resultStatus = 'success';
          }

          const totalMs = Math.max(1, Math.round(performance.now() - startedAt));
          const contentHash = computeContentHash(activeExtraction.markdown);
          const tierPricing = COST_BY_TIER[tierCode];
          const selectedTier =
            tierCode === 'tier_1_feed'
              ? 'Structured Feed & Direct JSON'
              : tierCode === 'tier_2_http'
                ? 'Direct HTTP + Readability'
                : 'Managed Browser Fallback';

          const cacheStatus: CacheStatus =
            input.policy === 'max_freshness' || input.bypassCache ? 'BYPASS' : 'MISS';

          // Store successful sufficient extractions into GHOST cache
          if (
            resultStatus === 'success' &&
            activeStatus >= 200 &&
            activeStatus < 300 &&
            finalQuality.sufficient &&
            cacheStatus !== 'BYPASS'
          ) {
            await this.ghost.store({
              tenantId: input.tenantId,
              url: validatedUrl.toString(),
              httpStatus: activeStatus,
              contentType: activeContentType,
              etag: activeEtag,
              lastModified: activeLastModified,
              cacheControl: activeCacheControl,
              contentHash,
              markdown: activeExtraction.markdown,
              structuredJson: activeExtraction.structuredJson,
              title: activeExtraction.title,
              qualityScore: finalQuality.score,
              selectedTier,
              selectedLayer,
              tierCode,
              steps,
            });
          }

          await this.updateOriginProfile(
            hostname,
            tierCode,
            finalQuality.score,
            totalMs,
            activeStatus,
            activeExtraction.alternateFeedUrl,
            resultStatus === 'success'
          );

          const explainableReason =
            resultStatus === 'access_restricted'
              ? `Origin enforced access restriction (HTTP ${activeStatus} or challenge); OriginZero respected origin boundaries without automated bypass.`
              : resultStatus === 'rate_limited'
                ? `Origin rate-limited the request (HTTP ${activeStatus}); skipped browser escalation.`
                : resultStatus === 'failed'
                  ? activeStatus >= 400
                    ? `Origin returned HTTP ${activeStatus}; retrieval failed without browser escalation or alternate feed hijack.`
                    : `Origin returned an empty or unextractable HTML response (HTTP ${activeStatus}).`
                  : selectedLayer === 'live_browser'
                    ? `LITE scored ${beforeEscalationQualityScore}/100 (${liteQuality.reasons[0] || 'insufficient text'}); LIVE Chromium raised quality to ${finalQuality.score}/100.`
                    : selectedLayer === 'edge_feed_upgrade'
                      ? `EDGE discovered an alternate RSS/Atom feed and upgraded quality from ${beforeEscalationQualityScore} to ${finalQuality.score}/100 without browser overhead.`
                      : activeExtraction.isStructuredFeed
                        ? `Origin exposed native structured ${activeContentType.split(';')[0]}; skipped HTML parsing and Chromium completely.`
                        : `Readability extracted ${finalQuality.wordCount} words (quality ${finalQuality.score}/100) in ${liteResult.durationMs} ms without spinning up Chromium.`;

          if (sirHintTrace && sirHintRaw) {
            const hintAccepted =
              resultStatus === 'success' &&
              finalQuality.sufficient &&
              (!sirHintRaw.skipLive || selectedLayer !== 'live_browser');
            recordSirHintOutcome({
              tenantId: input.tenantId,
              applied: sirHintTrace.applied,
              accepted: hintAccepted,
            });
          }

          const decision: DecisionRecord = {
            selectedLayer,
            reason: explainableReason,
            previousAttempts: steps,
            fallbackUsed,
            resultStatus,
            latencyMs: totalMs,
            qualityScore: finalQuality.score,
            ...(afterEscalationQualityScore !== undefined
              ? {beforeEscalationQualityScore, afterEscalationQualityScore}
              : {}),
            resourceCostPer1k: tierPricing.cost,
            ...(sirHintTrace ? {sirHint: sirHintTrace} : {}),
          };

          await telemetryStore.recordRetrievalAsync({
            requestId,
            traceId,
            tenantId: input.tenantId,
            projectId: input.projectId ?? null,
            apiKeyId: input.apiKeyId ?? null,
            hostname,
            url: redactUrl(activeFinalUrl),
            policy: input.policy,
            httpStatus: activeStatus,
            resultStatus,
            errorCode: resultStatus !== 'success' ? `HTTP_${activeStatus || 0}_${resultStatus.toUpperCase()}` : null,
            errorMessage: resultStatus !== 'success' ? explainableReason : null,
            layer: selectedLayer,
            cacheStatus,
            latencyMs: totalMs,
            qualityScore: finalQuality.score,
            retryCount,
            browserExecuted,
            failed: resultStatus !== 'success',
            timestamp: new Date().toISOString(),
            stepsJson: JSON.stringify(steps),
            decisionJson: JSON.stringify(decision),
            markdownPreview: activeExtraction.markdown.slice(0, 4000),
            contentType: activeContentType,
          });
          await this.registry?.recordRetrievalObservationAsync({
            tenantId: input.tenantId,
            url: activeFinalUrl,
            hostname,
            selectedLayer,
            tierCode,
            cacheStatus,
            httpStatus: activeStatus,
            latencyMs: totalMs,
            qualityScore: finalQuality.score,
            contentHash,
            contentType: activeContentType,
            cacheControl: activeCacheControl,
            etag: activeEtag,
            lastModified: activeLastModified,
            fallbackUsed,
            alternateFeedUrl: activeExtraction.alternateFeedUrl,
            hasJsonLd: activeExtraction.hasJsonLd,
            jsonLdType: (activeExtraction.structuredJson.jsonLdType as string | null) ?? null,
            canonicalUrl: activeExtraction.canonicalUrl,
            failed: resultStatus !== 'success',
          });
          try {
            await this.registry?.consultShadowStrategyAsync(
              input.tenantId,
              activeFinalUrl,
              input.policy,
              selectedLayer,
              resultStatus === 'success',
              finalQuality.score,
              totalMs,
              input.ssrfOptions
            );
          } catch {}

          logStructured('info', 'retrieval_completed', {
            requestId,
            traceId,
            tenantId: input.tenantId,
            url: redactUrl(activeFinalUrl),
            layer: selectedLayer,
            cacheStatus,
            httpStatus: activeStatus,
            latencyMs: totalMs,
            qualityScore: finalQuality.score,
            retryCount,
          });

          return {
            live: true,
            requestId,
            traceId,
            url: activeFinalUrl,
            policy: input.policy,
            httpStatus: activeStatus,
            selectedTier,
            selectedLayer,
            tierCode,
            cacheStatus,
            reason: explainableReason,
            latencyMs: totalMs,
            estimatedCostPer1k: tierPricing.cost,
            browserBaselineCostPer1k: BROWSER_BASELINE_COST,
            savingsPct: tierPricing.savingsPct,
            qualityScore: finalQuality.score,
            ...(afterEscalationQualityScore !== undefined
              ? {beforeEscalationQualityScore, afterEscalationQualityScore}
              : {}),
            fallbackUsed,
            retryCount,
            contentHash,
            contentType: activeContentType,
            cacheControl: activeCacheControl,
            steps,
            decision,
            ...(sirHintTrace ? {sirHint: sirHintTrace} : {}),
            markdown: activeExtraction.markdown,
            structuredJson: {
              ...activeExtraction.structuredJson,
              selectedMethod: selectedLayer,
              policy: input.policy,
              requiresBrowser: tierCode === 'tier_3_browser',
              qualityScore: finalQuality.score,
              cacheStatus,
              contentHash,
              requestId,
            },
          };
        } finally {
          tenantSem.release();
          this.globalSemaphore.release();
        }
      }
    );
  }

  async close(): Promise<void> {
    this.registry?.close();
    await Promise.all([this.ghost.close(), this.browserRenderer.close()]);
  }
}

export function mapRetrievalErrorToHttp(err: unknown): {
  status: number;
  code: string;
  error: string;
  retryable: boolean;
} {
  if (err instanceof BrowserActionsDisabledError) {
    return {status: 400, code: err.code, error: err.message, retryable: false};
  }
  if (err instanceof BrowserActionsSecurityError) {
    return {status: 403, code: err.code, error: err.message, retryable: false};
  }
  if (err instanceof SsrfBlockedError) {
    return {status: 400, code: err.code, error: err.message, retryable: false};
  }
  if (err instanceof ConcurrencyLimitError) {
    return {status: 429, code: err.code, error: err.message, retryable: true};
  }
  if (err instanceof CircuitOpenError) {
    return {status: 503, code: err.code, error: err.message, retryable: true};
  }
  if (err instanceof UpstreamHttpError) {
    return {
      status: err.httpStatus === 429 ? 429 : 502,
      code: `UPSTREAM_HTTP_${err.httpStatus}`,
      error: err.message,
      retryable: err.httpStatus === 429 || err.httpStatus >= 500,
    };
  }
  const cls = classifyRetryableError(err);
  const message = err instanceof Error ? err.message : 'Retrieval failed.';
  return {
    status: cls.retryable ? 502 : 400,
    code: cls.reason.toUpperCase(),
    error: message,
    retryable: cls.retryable,
  };
}
