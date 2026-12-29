/**
 * OriginZero Phase 5 — Fact-Delta Stream Service.
 *
 * Implements:
 *  - Watch CRUD with SSRF protection, QuotaEngine checks, and canonical target deduplication
 *  - 4-tier Cost-Optimal Change Detection Ladder:
 *      1. SIR Verified RSS / Atom Feed check
 *      2. SSRF-pinned Conditional HTTP (If-None-Match / If-Modified-Since -> 304 short-circuit)
 *      3. LITE HTTP retrieval (allowBrowser: false) + normalized SHA-256 comparison
 *      4. Gated LIVE Browser fallback (ONLY when jsRequired && earlier tiers fail && daily live quota allows)
 *  - Retrieval Piggyback Hook (`onRetrievalObserved`) for zero-cost passive change detection
 *  - Signed Fact-Delta emission & N-subscriber fan-out + SIR freshness feedback
 */
import crypto from 'node:crypto';
import {request as undiciRequest} from 'undici';
import type {OriginZeroConfig} from '../config/env.ts';
import {getDatabase} from '../db/index.ts';
import type {IntelligenceEngine} from '../intelligence/routerEngine.ts';
import type {MeteringService} from '../model-intelligence/commercial/meteringService.ts';
import type {QuotaEngine} from '../model-intelligence/commercial/quotaEngine.ts';
import {logStructured, telemetryStore} from '../observability/telemetry.ts';
import type {SourceIntelligenceRegistry} from '../registry/service.ts';
import {
  assertSafeRedirectTarget,
  createPinnedDispatcher,
  getEffectivePort,
  normalizeAndValidateUrlSyntax,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
  type SsrfValidationOptions,
} from '../security/ssrf.ts';
import {prepareSnapshotContent} from '../temporal/normalizer.ts';
import type {TemporalIntelligenceService} from '../temporal/snapshotService.ts';
import type {RetrievalLayer} from '../types.ts';
import {
  canonicalizeWatchUrl,
  extractFeedEntries,
  extractStructuredFactDeltas,
  signFactDeltaCertificate,
  verifyFactDeltaCertificate,
} from './factExtractor.ts';
import {
  FactStreamError,
  type CheckMethod,
  type CreateWatchInput,
  type FactDeltaRecord,
  type FactWatchRecord,
  type FactWatchTargetRecord,
  type UpdateWatchInput,
  type WatchCheckOutcome,
} from './types.ts';
import {WatchStore} from './watchStore.ts';

const LIVE_BASELINE_COST_UNITS = 5.0;
const METHOD_COST_UNITS: Record<CheckMethod, number> = {
  retrieval_piggyback: 0,
  conditional_304: 0.05,
  feed_rss: 0.2,
  lite_http: 1.0,
  live_browser: 5.0,
};

export interface WatchServiceOptions {
  store?: WatchStore;
  config: OriginZeroConfig;
  engine: IntelligenceEngine;
  registry?: SourceIntelligenceRegistry;
  temporalService?: TemporalIntelligenceService;
  quotaEngine?: QuotaEngine;
  meteringService?: MeteringService;
  allowLoopbackForTests?: boolean;
  onFactDelta?: (payload: {
    delta: FactDeltaRecord;
    watch: FactWatchRecord;
    target: FactWatchTargetRecord;
  }) => Promise<void> | void;
}

export function computeAdaptiveCadenceSeconds(input: {
  baseHintSeconds: number;
  currentIntervalSeconds: number;
  consecutive304s: number;
  changed: boolean;
  observedChangeIntervalsSec?: number[];
}): number {
  const minInterval = Math.max(60, Math.min(30 * 86400, input.baseHintSeconds));
  const maxInterval = 30 * 86400;

  if (input.changed) {
    if (input.observedChangeIntervalsSec && input.observedChangeIntervalsSec.length >= 2) {
      const sorted = [...input.observedChangeIntervalsSec].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      return Math.max(minInterval, Math.min(maxInterval, Math.round(median * 0.85)));
    }
    return minInterval;
  }

  if (input.observedChangeIntervalsSec && input.observedChangeIntervalsSec.length >= 3) {
    const sorted = [...input.observedChangeIntervalsSec].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return Math.max(minInterval, Math.min(maxInterval, Math.round(median)));
  }

  const multiplier = input.consecutive304s >= 3 ? 2.0 : input.consecutive304s >= 1 ? 1.5 : 1.25;
  return Math.max(minInterval, Math.min(maxInterval, Math.round(input.currentIntervalSeconds * multiplier)));
}

export class WatchService {
  readonly store: WatchStore;
  private readonly config: OriginZeroConfig;
  private readonly engine: IntelligenceEngine;
  private readonly registry?: SourceIntelligenceRegistry;
  private readonly temporalService?: TemporalIntelligenceService;
  private readonly quotaEngine?: QuotaEngine;
  private readonly meteringService?: MeteringService;
  private readonly allowLoopbackForTests: boolean;
  private readonly onFactDelta?: WatchServiceOptions['onFactDelta'];
  private readonly inflightChecks = new Map<string, Promise<WatchCheckOutcome>>();

  constructor(options: WatchServiceOptions) {
    this.store = options.store ?? new WatchStore();
    this.config = options.config;
    this.engine = options.engine;
    this.registry = options.registry;
    this.temporalService = options.temporalService;
    this.quotaEngine = options.quotaEngine;
    this.meteringService = options.meteringService;
    this.allowLoopbackForTests = Boolean(options.allowLoopbackForTests);
    this.onFactDelta = options.onFactDelta;
  }

  private ssrfOpts(): SsrfValidationOptions {
    return this.allowLoopbackForTests ? {allowLoopbackForTests: true} : {};
  }

  private signingSecrets(): [string, string | null] {
    return [this.config.auth.apiSigningSecret, this.config.auth.apiSigningSecretPrevious];
  }

  async createWatch(input: CreateWatchInput): Promise<{
    watch: FactWatchRecord;
    initialCheck?: WatchCheckOutcome | null;
  }> {
    if (!input.url?.trim()) {
      throw new FactStreamError('Target URL is required.', 400, 'INVALID_URL');
    }

    // Strict SSRF validation before touching network or DB
    normalizeAndValidateUrlSyntax(input.url, this.ssrfOpts());
    await resolveAndPinPublicUrl(input.url, this.ssrfOpts());
    const canon = canonicalizeWatchUrl(input.url, this.ssrfOpts());

    if (this.quotaEngine) {
      const q = await this.quotaEngine.checkQuota({
        tenantId: input.tenantId,
        resourceCountType: 'watches',
      });
      if (!q.allowed) {
        throw new FactStreamError(
          q.reason || 'Active watch limit reached for current subscription plan.',
          402,
          'WATCH_QUOTA_EXCEEDED'
        );
      }
    }

    // Check SIR for known verified feed capability or recommended layer
    let feedUrl: string | null = null;
    try {
      const caps = await Promise.resolve(getDatabase().listSirCapabilities(canon.hostname, 'global'));
      const verifiedFeed = caps.find(
        (c) =>
          (c.capabilityType === 'rss' || c.capabilityType === 'atom') &&
          c.status === 'verified' &&
          (c.targetUrl === canon.canonicalUrl || canon.pathPattern === '/' || input.watchType === 'topic')
      );
      if (verifiedFeed) {
        feedUrl = verifiedFeed.targetUrl;
      }
    } catch {
      // Best-effort SIR lookup
    }

    const hintSeconds = Math.max(
      60,
      Math.min(
        30 * 86400,
        input.checkIntervalHint ??
          (input.cadence === 'realtime'
            ? 300
            : input.cadence === 'hourly'
              ? 3600
              : input.cadence === 'daily'
                ? 86400
                : input.cadence === 'weekly'
                  ? 604800
                  : 3600)
      )
    );

    const {target} = await this.store.findOrCreateTarget({
      canonicalUrl: canon.canonicalUrl,
      hostname: canon.hostname,
      pathPattern: canon.pathPattern,
      topicQuery: input.topicQuery ?? null,
      checkIntervalSeconds: hintSeconds,
      jsRequired: Boolean(input.jsRequired),
      feedUrl,
    });

    const watch = await this.store.createWatch({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      targetId: target.targetId,
      watchType: input.watchType ?? 'url',
      label: input.label || canon.canonicalUrl,
      selectorSpec: input.selectorSpec ?? null,
      cadence: input.cadence ?? 'adaptive',
      checkIntervalHint: hintSeconds,
      deliveryChannels: input.deliveryChannels ?? {},
      createdByUserId: input.userId ?? null,
    });

    let initialCheck: WatchCheckOutcome | null = null;
    if (input.checkImmediately && !target.lastCheckedAt) {
      initialCheck = await this.checkTarget(target, {triggeredByTenantId: input.tenantId});
    }

    return {
      watch: (await this.store.getWatchById(input.tenantId, watch.watchId)) ?? watch,
      initialCheck,
    };
  }

  async listWatches(tenantId: string, projectId?: string | null): Promise<FactWatchRecord[]> {
    return this.store.listWatches(tenantId, projectId);
  }

  async getWatch(tenantId: string, watchId: string): Promise<FactWatchRecord | null> {
    return this.store.getWatchById(tenantId, watchId);
  }

  async updateWatch(
    tenantId: string,
    watchId: string,
    patch: UpdateWatchInput
  ): Promise<FactWatchRecord | null> {
    return this.store.updateWatch(tenantId, watchId, patch);
  }

  async deleteWatch(tenantId: string, watchId: string): Promise<boolean> {
    return this.store.deleteWatch(tenantId, watchId);
  }

  async listDeltasForWatch(
    tenantId: string,
    watchId: string,
    options?: {since?: string; limit?: number}
  ): Promise<FactDeltaRecord[]> {
    const watch = await this.store.getWatchById(tenantId, watchId);
    if (!watch) {
      throw new FactStreamError('Watch not found.', 404, 'WATCH_NOT_FOUND');
    }
    return this.store.listDeltasForWatch(tenantId, watchId, options);
  }

  async triggerWatchCheck(tenantId: string, watchId: string): Promise<WatchCheckOutcome> {
    const watch = await this.store.getWatchById(tenantId, watchId);
    if (!watch || !watch.target) {
      throw new FactStreamError('Watch not found.', 404, 'WATCH_NOT_FOUND');
    }
    return this.checkTarget(watch.target, {
      triggeredByTenantId: tenantId,
      forceCheck: true,
    });
  }

  verifyDelta(delta: Pick<FactDeltaRecord, 'watchId' | 'prevHash' | 'currHash' | 'detectedAt' | 'certificateHmac'>): boolean {
    return verifyFactDeltaCertificate(
      {
        watchId: delta.watchId,
        prevHash: delta.prevHash,
        currHash: delta.currHash,
        detectedAt: delta.detectedAt,
        certificateHmac: delta.certificateHmac,
      },
      this.signingSecrets()
    );
  }

  private async fetchWithPinnedSsrf(
    rawUrl: string,
    headers: Record<string, string>
  ): Promise<{
    statusCode: number;
    etag: string | null;
    lastModified: string | null;
    contentType: string;
    body: string;
  }> {
    let currentUrl = rawUrl;
    for (let hops = 0; hops <= 3; hops += 1) {
      const pinned = await resolveAndPinPublicUrl(currentUrl, this.ssrfOpts());
      const dispatcher = createPinnedDispatcher(pinned);
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.min(8000, this.config.request.timeoutMs));
        timer.unref?.();
        try {
          const res = await undiciRequest(pinned.url.toString(), {
            method: 'GET',
            dispatcher,
            headers: {
              'user-agent': this.config.request.userAgent,
              accept: 'application/rss+xml, application/atom+xml, application/xml, text/html, text/plain, */*;q=0.8',
              ...headers,
            },
            signal: controller.signal,
          });
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const loc = Array.isArray(res.headers.location)
              ? res.headers.location[0]
              : res.headers.location;
            await res.body.dump().catch(() => {});
            const fromUrl = new URL(currentUrl);
            const toUrl = new URL(loc, fromUrl);
            assertSafeRedirectTarget(fromUrl, toUrl, getEffectivePort(fromUrl));
            currentUrl = toUrl.toString();
            continue;
          }
          const text = await res.body.text();
          const etag = typeof res.headers.etag === 'string' ? res.headers.etag : null;
          const lastModified =
            typeof res.headers['last-modified'] === 'string' ? res.headers['last-modified'] : null;
          const contentType =
            typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : 'text/plain';
          return {statusCode: res.statusCode, etag, lastModified, contentType, body: text};
        } finally {
          clearTimeout(timer);
        }
      } finally {
        await dispatcher.close().catch(() => {});
      }
    }
    throw new FactStreamError('Too many redirects while checking target.', 502, 'TOO_MANY_REDIRECTS');
  }

  private async deliverWebhookIfConfigured(
    watch: FactWatchRecord,
    delta: FactDeltaRecord
  ): Promise<void> {
    const webhookUrl = watch.deliveryChannels?.webhookUrl?.trim();
    if (!webhookUrl) return;
    const minConfidence =
      typeof watch.deliveryChannels?.minConfidence === 'number'
        ? watch.deliveryChannels.minConfidence
        : 0;
    if (delta.confidence < minConfidence) return;

    try {
      const pinned = await resolveAndPinPublicUrl(webhookUrl, this.ssrfOpts());
      const dispatcher = createPinnedDispatcher(pinned);
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        timer.unref?.();
        const bodyStr = JSON.stringify({
          event: 'fact_delta',
          watchId: watch.watchId,
          deltaId: delta.deltaId,
          factType: delta.factType,
          summary: delta.summary,
          confidence: delta.confidence,
          previousValue: delta.previousValue,
          currentValue: delta.currentValue,
          certificateHmac: delta.certificateHmac,
          detectedAt: delta.detectedAt,
          evidence: delta.evidence,
        });
        const sig = crypto
          .createHmac('sha256', watch.deliveryChannels.webhookSecret || this.config.auth.apiSigningSecret)
          .update(bodyStr)
          .digest('hex');

        await undiciRequest(pinned.url.toString(), {
          method: 'POST',
          dispatcher,
          headers: {
            'content-type': 'application/json',
            'x-originzero-signature': `sha256=${sig}`,
          },
          body: bodyStr,
          signal: controller.signal,
        });
        clearTimeout(timer);
      } finally {
        await dispatcher.close().catch(() => {});
      }
    } catch (err) {
      logStructured('warn', 'fact_delta_webhook_failed', {
        watchId: watch.watchId,
        deltaId: delta.deltaId,
        error: err instanceof Error ? err.message : 'webhook delivery error',
      });
    }
  }

  private async fanOutDeltasForTarget(input: {
    target: FactWatchTargetRecord;
    subscribers: FactWatchRecord[];
    prevContent: string;
    currContent: string;
    prevHash: string;
    currHash: string;
    prevSnapshotId: string | null;
    currSnapshotId: string | null;
    detectionLayer: RetrievalLayer;
    checkMethod: CheckMethod;
    costUnitsSaved: number;
    latencyMs: number;
    isFeed?: boolean;
  }): Promise<FactDeltaRecord[]> {
    const detectedAt = new Date().toISOString();
    const emitted: FactDeltaRecord[] = [];
    const primarySecret = this.config.auth.apiSigningSecret;

    for (const watch of input.subscribers) {
      const extracted = extractStructuredFactDeltas({
        targetUrl: input.target.canonicalUrl,
        prevContent: input.prevContent,
        currContent: input.currContent,
        prevSnapshotId: input.prevSnapshotId,
        currSnapshotId: input.currSnapshotId,
        selectorSpec: watch.selectorSpec,
        isFeed: input.isFeed,
      });

      const certificateHmac = signFactDeltaCertificate(
        {
          watchId: watch.watchId,
          prevHash: input.prevHash,
          currHash: input.currHash,
          detectedAt,
        },
        primarySecret
      );

      const delta = await this.store.recordDelta({
        targetId: input.target.targetId,
        watchId: watch.watchId,
        tenantId: watch.tenantId,
        factType: extracted.factType,
        summary: extracted.summary,
        previousValue: extracted.previousValue,
        currentValue: extracted.currentValue,
        changes: extracted.changes,
        confidence: extracted.confidence,
        evidence: {
          url: input.target.canonicalUrl,
          targetId: input.target.targetId,
          prevSnapshotId: input.prevSnapshotId,
          currSnapshotId: input.currSnapshotId,
          previousExcerpt: extracted.previousExcerpt,
          currentExcerpt: extracted.currentExcerpt,
          detectionLayer: input.detectionLayer,
          checkMethod: input.checkMethod,
          latencyMs: Math.round(input.latencyMs),
        },
        prevHash: input.prevHash,
        currHash: input.currHash,
        checkMethod: input.checkMethod,
        costUnitsSaved: input.costUnitsSaved,
        certificateHmac,
        detectedAt,
        deliveredAt: detectedAt,
      });

      emitted.push(delta);

      if (this.meteringService) {
        await this.meteringService
          .recordUsageEvent({
            tenantId: watch.tenantId,
            projectId: watch.projectId || '',
            usageCategory: 'delta_delivery',
            operationId: delta.deltaId,
            meterCode: 'delta_delivery',
            quantity: 1,
            idempotencyKey: `fd_${delta.deltaId}`,
            metadata: {
              watchId: watch.watchId,
              factType: delta.factType,
              checkMethod: input.checkMethod,
            },
          })
          .catch(() => {});
      }

      void this.deliverWebhookIfConfigured(watch, delta);

      if (this.onFactDelta) {
        try {
          await this.onFactDelta({delta, watch, target: input.target});
        } catch (err) {
          logStructured('warn', 'fact_delta_downstream_hook_failed', {
            deltaId: delta.deltaId,
            error: err instanceof Error ? err.message : 'hook failed',
          });
        }
      }
    }

    return emitted;
  }

  /**
   * Executes the cost-tiered change detection ladder on a shared target and fans out
   * signed FactDeltas to all active subscriber watches.
   */
  async checkTarget(
    targetInput: FactWatchTargetRecord,
    options: {triggeredByTenantId?: string; forceCheck?: boolean} = {}
  ): Promise<WatchCheckOutcome> {
    const existingInflight = this.inflightChecks.get(targetInput.targetId);
    if (existingInflight) {
      return existingInflight;
    }

    const runPromise = (async (): Promise<WatchCheckOutcome> => {
      const target = (await this.store.getTargetById(targetInput.targetId)) ?? targetInput;
      const subscribers = await this.store.listActiveWatchesForTarget(target.targetId);
      const billingTenantId =
        options.triggeredByTenantId ?? subscribers[0]?.tenantId ?? null;
      const started = performance.now();
      const nowIso = new Date().toISOString();
      const todayDate = nowIso.slice(0, 10);

      // Quota guard on daily checks per tenant
      let dailyCounts = {totalChecks: 0, liveChecks: 0};
      let dailyTotalLimit = 1000;
      let dailyLiveLimit = 50;
      if (billingTenantId && this.quotaEngine) {
        dailyCounts = await this.store.countDailyChecks(billingTenantId, todayDate);
        const { limits } = await this.quotaEngine.resolveEffectiveLimits(billingTenantId);
        dailyTotalLimit = limits.maxWatchChecksPerDay;
        dailyLiveLimit = limits.maxLiveChecksPerDay;
        if (dailyCounts.totalChecks >= dailyTotalLimit) {
          throw new FactStreamError(
            `Daily watch check quota (${dailyTotalLimit}/day) reached for this workspace.`,
            429,
            'DAILY_WATCH_CHECKS_EXCEEDED'
          );
        }
      }

      // Compute SIR freshness hint for adaptive scheduling
      let observedChangeIntervalsSec: number[] = [];
      try {
        const sirFresh = await Promise.resolve(
          getDatabase().getSirFreshness('global', target.hostname, target.pathPattern)
        );
        if (sirFresh?.changeIntervalsSec) {
          observedChangeIntervalsSec = sirFresh.changeIntervalsSec;
        }
      } catch {}

      let checkMethod: CheckMethod = 'lite_http';
      let httpStatus: number | null = null;
      let detectedLayer: RetrievalLayer = 'lite_http';
      let nextEtag = target.lastEtag;
      let nextLastModified = target.lastModifiedHeader;
      let extractedContent = '';
      let isFeed = false;
      let shortCircuited304 = false;

      // STEP 1: SIR Verified Feed Check (cheapest full-content check if feed configured)
      let candidateFeedUrl = target.feedUrl;
      if (!candidateFeedUrl) {
        try {
          const caps = await Promise.resolve(
            getDatabase().listSirCapabilities(target.hostname, 'global')
          );
          const cap = caps.find(
            (c) =>
              (c.capabilityType === 'rss' || c.capabilityType === 'atom') &&
              c.status === 'verified' &&
              (c.targetUrl === target.canonicalUrl || target.pathPattern === '/')
          );
          if (cap) candidateFeedUrl = cap.targetUrl;
        } catch {}
      }

      if (candidateFeedUrl) {
        try {
          const conditionalHeaders: Record<string, string> = {};
          if (target.lastEtag) conditionalHeaders['if-none-match'] = target.lastEtag;
          if (target.lastModifiedHeader) {
            conditionalHeaders['if-modified-since'] = target.lastModifiedHeader;
          }
          const feedRes = await this.fetchWithPinnedSsrf(candidateFeedUrl, conditionalHeaders);
          if (feedRes.statusCode === 304) {
            checkMethod = 'conditional_304';
            httpStatus = 304;
            detectedLayer = 'ghost_revalidated';
            shortCircuited304 = true;
          } else if (feedRes.statusCode >= 200 && feedRes.statusCode < 300 && /<(rss|feed)\b/i.test(feedRes.body)) {
            checkMethod = 'feed_rss';
            httpStatus = feedRes.statusCode;
            detectedLayer = 'lite_feed';
            isFeed = true;
            const entries = extractFeedEntries(feedRes.body);
            extractedContent =
              entries.length > 0
                ? feedRes.body
                : feedRes.body;
            if (feedRes.etag) nextEtag = feedRes.etag;
            if (feedRes.lastModified) nextLastModified = feedRes.lastModified;
          }
        } catch (err) {
          if (err instanceof SsrfBlockedError) throw err;
          // Fall through cleanly to Conditional GET / LITE
        }
      }

      // STEP 2: Conditional HTTP Revalidation (If-None-Match / If-Modified-Since)
      if (!shortCircuited304 && !extractedContent && (target.lastEtag || target.lastModifiedHeader)) {
        try {
          const condHeaders: Record<string, string> = {};
          if (target.lastEtag) condHeaders['if-none-match'] = target.lastEtag;
          if (target.lastModifiedHeader) {
            condHeaders['if-modified-since'] = target.lastModifiedHeader;
          }
          const condRes = await this.fetchWithPinnedSsrf(target.canonicalUrl, condHeaders);
          httpStatus = condRes.statusCode;
          if (condRes.statusCode === 304) {
            checkMethod = 'conditional_304';
            detectedLayer = 'ghost_revalidated';
            shortCircuited304 = true;
          } else if (condRes.statusCode >= 200 && condRes.statusCode < 300 && condRes.body.trim()) {
            // We got the updated body right from this single conditional HTTP response!
            checkMethod = 'lite_http';
            detectedLayer = 'lite_http';
            extractedContent = condRes.body;
            if (condRes.etag) nextEtag = condRes.etag;
            if (condRes.lastModified) nextLastModified = condRes.lastModified;
          }
        } catch (err) {
          if (err instanceof SsrfBlockedError) throw err;
        }
      }

      // STEP 3: LITE HTTP via IntelligenceEngine (allowBrowser: false)
      if (!shortCircuited304 && !extractedContent) {
        const liteResult = await this.engine.retrieve({
          tenantId: billingTenantId || 'fact_stream_system',
          url: target.canonicalUrl,
          policy: 'max_freshness',
          bypassCache: true,
          allowBrowser: false,
          ssrfOptions: this.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
        });
        httpStatus = liteResult.httpStatus ?? httpStatus;
        if (
          liteResult.decision?.resultStatus === 'success' &&
          liteResult.markdown &&
          liteResult.markdown.trim().length >= (target.jsRequired ? 80 : 10)
        ) {
          checkMethod = 'lite_http';
          detectedLayer = liteResult.selectedLayer;
          extractedContent = liteResult.markdown;
          nextEtag = liteResult.headers?.etag ?? nextEtag;
          nextLastModified = liteResult.headers?.['last-modified'] ?? nextLastModified;
        }
      }

      // STEP 4: Gated LIVE Browser Fallback ONLY if jsRequired AND earlier tiers insufficient AND quota allows
      if (!shortCircuited304 && !extractedContent && target.jsRequired) {
        if (dailyCounts.liveChecks < dailyLiveLimit) {
          const liveResult = await this.engine.retrieve({
            tenantId: billingTenantId || 'fact_stream_system',
            url: target.canonicalUrl,
            policy: 'max_freshness',
            bypassCache: true,
            allowBrowser: true,
            ssrfOptions: this.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });
          httpStatus = liveResult.httpStatus ?? httpStatus;
          checkMethod = 'live_browser';
          detectedLayer = liveResult.selectedLayer;
          extractedContent = liveResult.markdown || '';
          nextEtag = liveResult.headers?.etag ?? nextEtag;
          nextLastModified = liveResult.headers?.['last-modified'] ?? nextLastModified;
        } else {
          const latencyMs = Math.round(performance.now() - started);
          await this.store.recordCheckLog({
            targetId: target.targetId,
            tenantId: billingTenantId,
            checkMethod: 'lite_http',
            httpStatus,
            changed: false,
            costUnits: METHOD_COST_UNITS.lite_http,
            costUnitsSaved: Math.max(0, LIVE_BASELINE_COST_UNITS - METHOD_COST_UNITS.lite_http),
            latencyMs,
            errorMessage: `Skipped LIVE browser fallback: daily live check cap (${dailyLiveLimit}/day) reached.`,
            checkedAt: nowIso,
          });
          telemetryStore.recordFactStreamCheck({
            method: 'lite_http',
            deltasEmitted: 0,
            costUnitsSaved: Math.max(0, LIVE_BASELINE_COST_UNITS - METHOD_COST_UNITS.lite_http),
          });
          throw new FactStreamError(
            `Daily LIVE browser watch check limit (${dailyLiveLimit}/day) reached.`,
            429,
            'DAILY_LIVE_CHECKS_EXCEEDED'
          );
        }
      }

      const latencyMs = Math.round(performance.now() - started);
      const costUnits = METHOD_COST_UNITS[checkMethod];
      const costUnitsSaved = Math.max(
        0,
        Math.round((LIVE_BASELINE_COST_UNITS - costUnits) * 100) / 100
      );

      // Handle HTTP 304 short-circuit immediately
      if (shortCircuited304) {
        const baseHint = subscribers[0]?.checkIntervalHint ?? target.adaptiveIntervalSeconds;
        const nextConsec304 = target.consecutive304s + 1;
        const nextInterval = computeAdaptiveCadenceSeconds({
          baseHintSeconds: baseHint,
          currentIntervalSeconds: target.adaptiveIntervalSeconds,
          consecutive304s: nextConsec304,
          changed: false,
          observedChangeIntervalsSec,
        });
        const updatedTarget =
          (await this.store.updateTargetState(target.targetId, {
            lastCheckedAt: nowIso,
            nextCheckAt: new Date(Date.now() + nextInterval * 1000).toISOString(),
            consecutive304s: nextConsec304,
            consecutiveFailures: 0,
            adaptiveIntervalSeconds: nextInterval,
          })) ?? target;

        await this.store.recordCheckLog({
          targetId: target.targetId,
          tenantId: billingTenantId,
          checkMethod: 'conditional_304',
          httpStatus: 304,
          changed: false,
          costUnits,
          costUnitsSaved,
          latencyMs,
          checkedAt: nowIso,
        });
        telemetryStore.recordFactStreamCheck({
          method: 'conditional_304',
          deltasEmitted: 0,
          costUnitsSaved,
        });

        if (billingTenantId && this.meteringService) {
          await this.meteringService
            .recordUsageEvent({
              tenantId: billingTenantId,
              usageCategory: 'watch_check',
              operationId: `chk_${crypto.randomUUID().slice(0, 12)}`,
              idempotencyKey: `chk_${crypto.randomUUID()}`,
              meterCode: 'watch_check',
              quantity: 1,
              metadata: {checkMethod: 'conditional_304', changed: false},
            })
            .catch(() => {});
        }

        return {
          target: updatedTarget,
          checkMethod: 'conditional_304',
          changed: false,
          httpStatus: 304,
          costUnits,
          costUnitsSaved,
          latencyMs,
          deltasEmitted: [],
        };
      }

      // Normalize extracted text for deterministic noise-free hashing
      const prep = prepareSnapshotContent(extractedContent || '');
      const hasPrev = Boolean(target.lastNormalizedHash);
      const changed = hasPrev && prep.normalizedHash !== target.lastNormalizedHash && Boolean(extractedContent);

      // Persist immutable temporal snapshot if Temporal store available & content present
      let newSnapshotId = target.lastSnapshotId;
      if (this.temporalService && extractedContent && (!hasPrev || changed)) {
        try {
          const snap = await this.temporalService.store.saveSnapshot({
            snapshotId: `snp_${crypto.randomUUID().slice(0, 12)}`,
            tenantId: billingTenantId || 'fact_stream_system',
            projectId: subscribers[0]?.projectId ?? null,
            canonicalUrl: target.canonicalUrl,
            originalUrl: target.canonicalUrl,
            capturedAt: nowIso,
            title: subscribers[0]?.label || target.hostname,
            extractedContent: prep.extractedContent,
            normalizedContent: prep.normalizedContent,
            contentHash: prep.contentHash,
            normalizedHash: prep.normalizedHash,
            rawHtml: null,
            rawHtmlHash: null,
            metadata: {watchTargetId: target.targetId, checkMethod},
            retrievalStrategy: detectedLayer,
            qualityScore: 1,
            httpStatus: httpStatus ?? 200,
            sourceLastModified: nextLastModified,
            sourceEtag: nextEtag,
            extractionVersion: '1.0',
            truncated: prep.truncated,
          });
          newSnapshotId = snap.snapshotId;
        } catch {
          // Best-effort snapshot archive
        }
      }

      let deltasEmitted: FactDeltaRecord[] = [];
      if (changed && subscribers.length > 0) {
        deltasEmitted = await this.fanOutDeltasForTarget({
          target,
          subscribers,
          prevContent: target.lastExtractedText || '',
          currContent: prep.extractedContent,
          prevHash: target.lastNormalizedHash!,
          currHash: prep.normalizedHash,
          prevSnapshotId: target.lastSnapshotId,
          currSnapshotId: newSnapshotId,
          detectionLayer: detectedLayer,
          checkMethod,
          costUnitsSaved,
          latencyMs,
          isFeed,
        });
      }

      // Feed freshness observation back to SIR asynchronously
      if (this.registry) {
        await this.registry
          .recordRetrievalObservationAsync({
            tenantId: billingTenantId || 'global',
            url: target.canonicalUrl,
            hostname: target.hostname,
            selectedLayer: detectedLayer,
            tierCode:
              detectedLayer === 'live_browser'
                ? 'tier_3_browser'
                : detectedLayer === 'lite_feed'
                  ? 'tier_1_feed'
                  : 'tier_2_http',
            cacheStatus: changed ? 'MISS' : 'HIT',
            httpStatus: httpStatus ?? 200,
            latencyMs,
            qualityScore: 0.9,
            etag: nextEtag ?? undefined,
            lastModified: nextLastModified ?? undefined,
            cacheControl: '',
            contentType: 'text/html',
            contentHash: prep.normalizedHash,
            fallbackUsed: false,
            failed: false,
          })
          .catch(() => {});
      }

      const baseHint = subscribers[0]?.checkIntervalHint ?? target.adaptiveIntervalSeconds;
      const nextConsec304 = changed ? 0 : target.consecutive304s + 1;
      const nextInterval = computeAdaptiveCadenceSeconds({
        baseHintSeconds: baseHint,
        currentIntervalSeconds: target.adaptiveIntervalSeconds,
        consecutive304s: nextConsec304,
        changed,
        observedChangeIntervalsSec,
      });

      const updatedTarget =
        (await this.store.updateTargetState(target.targetId, {
          lastEtag: nextEtag,
          lastModifiedHeader: nextLastModified,
          lastContentHash: prep.contentHash,
          lastNormalizedHash: prep.normalizedHash,
          lastSnapshotId: newSnapshotId,
          lastExtractedText: prep.extractedContent.slice(0, 64_000),
          lastCheckedAt: nowIso,
          lastChangedAt: changed || !target.lastChangedAt ? nowIso : target.lastChangedAt,
          nextCheckAt: new Date(Date.now() + nextInterval * 1000).toISOString(),
          recommendedLayer: detectedLayer,
          feedUrl: candidateFeedUrl ?? target.feedUrl,
          consecutive304s: nextConsec304,
          consecutiveFailures: extractedContent ? 0 : target.consecutiveFailures + 1,
          adaptiveIntervalSeconds: nextInterval,
        })) ?? target;

      await this.store.recordCheckLog({
        targetId: target.targetId,
        tenantId: billingTenantId,
        checkMethod,
        httpStatus,
        changed,
        costUnits,
        costUnitsSaved,
        latencyMs,
        checkedAt: nowIso,
      });

      telemetryStore.recordFactStreamCheck({
        method: checkMethod,
        deltasEmitted: deltasEmitted.length,
        costUnitsSaved,
      });

      if (billingTenantId && this.meteringService) {
        await this.meteringService
          .recordUsageEvent({
            tenantId: billingTenantId,
            usageCategory: 'watch_check',
            operationId: `chk_${crypto.randomUUID().slice(0, 12)}`,
            idempotencyKey: `chk_${crypto.randomUUID()}`,
            meterCode: 'watch_check',
            quantity: 1,
            metadata: {checkMethod, changed},
          })
          .catch(() => {});
      }

      return {
        target: updatedTarget,
        checkMethod,
        changed,
        httpStatus,
        costUnits,
        costUnitsSaved,
        latencyMs,
        deltasEmitted,
      };
    })();

    this.inflightChecks.set(targetInput.targetId, runPromise);
    try {
      return await runPromise;
    } finally {
      this.inflightChecks.delete(targetInput.targetId);
    }
  }

  /**
   * Retrieval Piggyback Hook:
   * Called after a successful live/lite retrieval in `/api/retrieve` or MCP `retrieve_url`/`extract_content`.
   * Checks if any watch target monitors that canonical URL and emits FactDeltas at zero extra fetch cost.
   */
  async onRetrievalObserved(input: {
    url: string;
    extractedContent: string;
    selectedLayer: RetrievalLayer;
    etag?: string | null;
    lastModified?: string | null;
    latencyMs?: number;
  }): Promise<{matched: boolean; changed: boolean; deltasEmitted: FactDeltaRecord[]}> {
    if (!input.url || !input.extractedContent) {
      return {matched: false, changed: false, deltasEmitted: []};
    }

    let canonUrl: string;
    try {
      canonUrl = canonicalizeWatchUrl(input.url, this.ssrfOpts()).canonicalUrl;
    } catch {
      return {matched: false, changed: false, deltasEmitted: []};
    }

    const target = await this.store.getTargetByCanonicalUrl(canonUrl);
    if (!target) {
      return {matched: false, changed: false, deltasEmitted: []};
    }

    const subscribers = await this.store.listActiveWatchesForTarget(target.targetId);
    if (subscribers.length === 0) {
      return {matched: true, changed: false, deltasEmitted: []};
    }

    const prep = prepareSnapshotContent(input.extractedContent);
    const nowIso = new Date().toISOString();
    const hasPrev = Boolean(target.lastNormalizedHash);
    const changed = hasPrev && prep.normalizedHash !== target.lastNormalizedHash;

    let deltasEmitted: FactDeltaRecord[] = [];
    if (changed) {
      deltasEmitted = await this.fanOutDeltasForTarget({
        target,
        subscribers,
        prevContent: target.lastExtractedText || '',
        currContent: prep.extractedContent,
        prevHash: target.lastNormalizedHash!,
        currHash: prep.normalizedHash,
        prevSnapshotId: target.lastSnapshotId,
        currSnapshotId: null,
        detectionLayer: input.selectedLayer,
        checkMethod: 'retrieval_piggyback',
        costUnitsSaved: LIVE_BASELINE_COST_UNITS,
        latencyMs: input.latencyMs ?? 0,
      });
    }

    const nextInterval = computeAdaptiveCadenceSeconds({
      baseHintSeconds: subscribers[0]?.checkIntervalHint ?? target.adaptiveIntervalSeconds,
      currentIntervalSeconds: target.adaptiveIntervalSeconds,
      consecutive304s: changed ? 0 : target.consecutive304s + 1,
      changed,
    });

    await this.store.updateTargetState(target.targetId, {
      lastEtag: input.etag ?? target.lastEtag,
      lastModifiedHeader: input.lastModified ?? target.lastModifiedHeader,
      lastContentHash: prep.contentHash,
      lastNormalizedHash: prep.normalizedHash,
      lastExtractedText: prep.extractedContent.slice(0, 64_000),
      lastCheckedAt: nowIso,
      lastChangedAt: changed || !target.lastChangedAt ? nowIso : target.lastChangedAt,
      nextCheckAt: new Date(Date.now() + nextInterval * 1000).toISOString(),
      adaptiveIntervalSeconds: nextInterval,
    });

    await this.store.recordCheckLog({
      targetId: target.targetId,
      tenantId: subscribers[0]?.tenantId ?? null,
      checkMethod: 'retrieval_piggyback',
      httpStatus: 200,
      changed,
      costUnits: 0,
      costUnitsSaved: LIVE_BASELINE_COST_UNITS,
      latencyMs: input.latencyMs ?? 0,
      checkedAt: nowIso,
    });

    telemetryStore.recordFactStreamCheck({
      method: 'retrieval_piggyback',
      deltasEmitted: deltasEmitted.length,
      costUnitsSaved: LIVE_BASELINE_COST_UNITS,
    });

    return {matched: true, changed, deltasEmitted};
  }
}
