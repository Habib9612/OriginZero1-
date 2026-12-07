import crypto from 'node:crypto';
import {persistentDb} from '../db/persistentDb.ts';
import {UpstreamHttpError} from '../layers/lite.ts';
import {classifyRetryableError, PayloadTooLargeError} from '../reliability/resilience.ts';
import {SsrfBlockedError} from '../security/ssrf.ts';
import {getCompetitorAdapters} from './adapters.ts';
import {
  BENCHMARK_DATASET,
  BENCHMARK_DATASET_VERSION,
  type DatasetItem,
  type ExpectedOutcome,
  type WebsiteCategory,
} from './dataset.ts';
import {startBenchmarkFixtureServer, type RunningFixtureServer} from './fixtureServer.ts';

export type OutcomeClassification =
  | 'success'
  | 'access_restricted'
  | 'rate_limited'
  | 'http_failure'
  | 'transport_failure'
  | 'extraction_failure'
  | 'security_rejection'
  | 'timeout';

export type ErrorCategory =
  | 'none'
  | 'policy'
  | 'http'
  | 'transport'
  | 'extraction'
  | 'routing'
  | 'security'
  | 'timeout';

export interface SplitSummary {
  totalUrls: number;
  expectedAccessibleCount: number;
  negativeCaseCount: number;
  successfulRetrievals: number;
  failedRetrievals: number;
  timeoutCount: number;
  accessibleSuccessRate: number;
  expectedOutcomeMatchedCount: number;
  expectedOutcomeAccuracy: number;
  errorHandlingCorrectCount: number;
  errorHandlingAccuracy: number | null;
  avgQualityScore: number;
  titleExactMatchRate: number;
  metadataAccuracy: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p90LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  latencySampleCount: number;
  excludedPreFetchRejectionCount: number;
  browserInvocationCount: number;
  outcomeDistribution: Record<OutcomeClassification, number>;
  layerDistribution: Record<string, number>;
}

export interface BenchmarkRunRecord {
  runId: string;
  startedAt: string;
  completedAt: string;
  datasetVersion: string;
  localFixturesEnabled: boolean;
  totalUrls: number;
  expectedAccessibleCount: number;
  negativeCaseCount: number;
  successfulRetrievals: number;
  failedRetrievals: number;
  timeoutCount: number;
  /** Alias for accessibleSuccessRate retained for DB & UI contract compatibility */
  successRate: number;
  accessibleSuccessRate: number;
  expectedOutcomeAccuracy: number;
  errorHandlingAccuracy: number | null;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p90LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  latencySampleCount: number;
  excludedPreFetchRejectionCount: number;
  coldVsWarm: {
    coldSampleCount: number;
    warmSampleCount: number;
    coldAvgLatencyMs: number | null;
    warmAvgLatencyMs: number | null;
    cacheHitRate: number;
    conditional304Count: number;
  };
  qualityMetrics: {
    avgQualityScore: number;
    titleExactMatchRate: number;
    mainContentCompleteness: number;
    structuredDataAccuracy: number;
    metadataAccuracy: number;
  };
  costMetrics: {
    totalEstimatedCostUsd: number;
    costPer1kSuccessUsd: number | null;
    browserInvocationCount: number;
    browsersAvoidedCount: number;
  };
  layerDistribution: Record<string, number>;
  outcomeDistribution: Record<OutcomeClassification, number>;
  errorCategoryDistribution: Record<ErrorCategory, number>;
  categoryBreakdown: Record<
    string,
    {
      total: number;
      accessibleTotal: number;
      accessibleSuccess: number;
      accessibleSuccessRate: number | null;
      expectedOutcomeMatched: number;
      expectedOutcomeAccuracy: number;
      avgQualityScore: number;
    }
  >;
  splits: {
    publicLive: SplitSummary;
    controlledFixture: SplitSummary;
  };
  sirComparison: {
    measured: false;
    mode: 'recommendation_only';
    note: string;
    sirAccessibleSuccessRate: number;
    baselineAccessibleSuccessRate: null;
    sirOutcomeAccuracy: number;
    baselineOutcomeAccuracy: null;
    sirAvgQuality: number;
    baselineAvgQuality: null;
  };
  competitorComparison?: Array<{
    name: string;
    configured: boolean;
    successRate: number;
    avgLatencyMs: number;
    avgQuality: number;
    costPer1kUsd: number | null;
  }>;
}

export interface BenchmarkItemResult {
  runId: string;
  itemId: string;
  url: string;
  resolvedUrl?: string;
  category: WebsiteCategory;
  testType: 'public_live' | 'controlled_fixture';
  shouldSucceed: boolean;
  expectedOutcome: ExpectedOutcome;
  success: boolean;
  expectedOutcomeMatched: boolean;
  outcomeClassification: OutcomeClassification;
  errorCategory: ErrorCategory;
  httpStatus: number | null;
  layer: string;
  latencyMs: number;
  preFetchRejected: boolean;
  qualityScore: number;
  cacheStatus: string;
  retryCount: number;
  extractedTitle: string;
  titleExactMatch: boolean;
  metadataPresent: boolean;
  structuredDataPresent: boolean;
  error?: string;
}

function roundRate(num: number, denom: number): number {
  if (denom <= 0) return 0;
  return Number((num / denom).toFixed(4));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx];
}

function emptyOutcomeCounts(): Record<OutcomeClassification, number> {
  return {
    success: 0,
    access_restricted: 0,
    rate_limited: 0,
    http_failure: 0,
    transport_failure: 0,
    extraction_failure: 0,
    security_rejection: 0,
    timeout: 0,
  };
}

function extractTitleFromResult(res: any): string {
  const fromJson = typeof res?.structuredJson?.title === 'string' ? res.structuredJson.title.trim() : '';
  if (fromJson) return fromJson;
  const md = typeof res?.markdown === 'string' ? res.markdown : '';
  const headingMatch = /^#\s+(.+)$/m.exec(md);
  if (headingMatch?.[1]) return headingMatch[1].trim();
  return '';
}

function hasRealMetadata(res: any, extractedTitle: string): boolean {
  const sj = res?.structuredJson;
  if (!sj || typeof sj !== 'object') return false;
  const hasGoodTitle =
    Boolean(extractedTitle) &&
    extractedTitle !== 'Untitled Page' &&
    extractedTitle !== 'Empty Response';
  if (!hasGoodTitle) return false;
  const hasSecondarySignal = Boolean(
    (typeof sj.description === 'string' && sj.description.trim().length > 0) ||
      (typeof sj.canonicalUrl === 'string' && sj.canonicalUrl.trim().length > 0) ||
      (typeof sj.author === 'string' && sj.author.trim().length > 0) ||
      (typeof sj.language === 'string' && sj.language.trim().length > 0) ||
      (typeof sj.itemCount === 'number' && sj.itemCount > 0) ||
      sj.jsonLdDetected === true ||
      typeof sj.feedType === 'string'
  );
  return hasSecondarySignal;
}

function hasRealStructuredData(res: any, item: DatasetItem): boolean {
  const sj = res?.structuredJson;
  if (!sj || typeof sj !== 'object') return false;
  if (item.hasJsonLd) {
    return sj.jsonLdDetected === true;
  }
  if (item.hasFeed || item.hasSitemap) {
    return typeof sj.itemCount === 'number' && sj.itemCount > 0;
  }
  return Boolean(sj.url && (typeof sj.wordCount === 'number' ? sj.wordCount > 0 : sj.itemCount > 0 || sj.sample));
}

function matchesTitleExpectation(extractedTitle: string, expectedTitle: string): boolean {
  const actual = extractedTitle.trim().toLowerCase();
  const expected = expectedTitle.trim().toLowerCase();
  if (!actual || !expected || actual === 'untitled page' || actual === 'empty response') {
    return false;
  }
  return actual === expected || actual.includes(expected);
}

function didNegativeMatchExpected(
  expected: ExpectedOutcome,
  actual: OutcomeClassification
): boolean {
  switch (expected) {
    case 'access_restricted':
      return actual === 'access_restricted';
    case 'http_error':
      return actual === 'http_failure';
    case 'rate_limited':
      return actual === 'rate_limited';
    case 'security_rejected':
      return actual === 'security_rejection';
    case 'transport_error':
      return actual === 'transport_failure' || actual === 'timeout';
    case 'empty_response':
      return actual === 'extraction_failure';
    default:
      return false;
  }
}

function isPreFetchRejectionError(err: unknown): boolean {
  if (err instanceof SsrfBlockedError) return true;
  const msg = err instanceof Error ? err.message : '';
  return (
    /invalid url|unsupported protocol|malformed|cannot contain|ssrf|loopback|private|blocked/i.test(msg)
  );
}

function classifyThrownError(err: unknown): {
  outcome: OutcomeClassification;
  errorCategory: ErrorCategory;
  httpStatus: number | null;
  preFetchRejected: boolean;
} {
  if (err instanceof SsrfBlockedError) {
    return {
      outcome: 'security_rejection',
      errorCategory: 'security',
      httpStatus: null,
      preFetchRejected: true,
    };
  }

  if (err instanceof UpstreamHttpError) {
    if (err.httpStatus === 429) {
      return {
        outcome: 'rate_limited',
        errorCategory: 'http',
        httpStatus: 429,
        preFetchRejected: false,
      };
    }
    if (err.httpStatus === 401 || err.httpStatus === 403 || err.httpStatus === 451) {
      return {
        outcome: 'access_restricted',
        errorCategory: 'policy',
        httpStatus: err.httpStatus,
        preFetchRejected: false,
      };
    }
    return {
      outcome: 'http_failure',
      errorCategory: 'http',
      httpStatus: err.httpStatus,
      preFetchRejected: false,
    };
  }

  if (err instanceof PayloadTooLargeError) {
    return {
      outcome: 'transport_failure',
      errorCategory: 'policy',
      httpStatus: null,
      preFetchRejected: false,
    };
  }

  const cls = classifyRetryableError(err);
  const msg = err instanceof Error ? err.message : '';
  if (cls.reason.toUpperCase().includes('TIMEOUT') || /timeout|timed out|abort/i.test(msg)) {
    return {
      outcome: 'timeout',
      errorCategory: 'timeout',
      httpStatus: null,
      preFetchRejected: false,
    };
  }

  if (isPreFetchRejectionError(err)) {
    return {
      outcome: 'security_rejection',
      errorCategory: 'security',
      httpStatus: null,
      preFetchRejected: true,
    };
  }

  return {
    outcome: 'transport_failure',
    errorCategory: 'transport',
    httpStatus: null,
    preFetchRejected: false,
  };
}

function summarizeSplit(results: BenchmarkItemResult[]): SplitSummary {
  const totalUrls = results.length;
  const accessible = results.filter((r) => r.shouldSucceed);
  const negatives = results.filter((r) => !r.shouldSucceed);
  const successful = results.filter((r) => r.success);
  const accessibleSuccessful = accessible.filter((r) => r.success);
  const timeoutCount = results.filter((r) => r.outcomeClassification === 'timeout').length;
  const expectedOutcomeMatchedCount = results.filter((r) => r.expectedOutcomeMatched).length;
  const errorHandlingCorrectCount = negatives.filter((r) => r.expectedOutcomeMatched).length;

  // Exclude pre-fetch security/syntax rejections (0 ms local throws) from retrieval latency percentiles
  const retrievalLatencies = results
    .filter((r) => !r.preFetchRejected)
    .map((r) => r.latencyMs)
    .sort((a, b) => a - b);
  const excludedPreFetchRejectionCount = results.filter((r) => r.preFetchRejected).length;

  const avgLatencyMs =
    retrievalLatencies.length > 0
      ? Math.round(retrievalLatencies.reduce((a, b) => a + b, 0) / retrievalLatencies.length)
      : 0;

  const qualities = accessibleSuccessful.map((r) => r.qualityScore);
  const avgQualityScore =
    qualities.length > 0
      ? Math.round(qualities.reduce((a, b) => a + b, 0) / qualities.length)
      : 0;

  const titleMatches = accessibleSuccessful.filter((r) => r.titleExactMatch).length;
  const metaMatches = accessibleSuccessful.filter((r) => r.metadataPresent).length;
  const browserInvocationCount = accessibleSuccessful.filter((r) => r.layer === 'live_browser').length;

  const outcomeDistribution = emptyOutcomeCounts();
  const layerDistribution: Record<string, number> = {
    ghost_cache: 0,
    ghost_revalidated: 0,
    lite_feed: 0,
    lite_http: 0,
    edge_feed_upgrade: 0,
    live_browser: 0,
    failed: 0,
  };

  for (const r of results) {
    outcomeDistribution[r.outcomeClassification] =
      (outcomeDistribution[r.outcomeClassification] || 0) + 1;
    const layerKey = r.success ? r.layer : 'failed';
    layerDistribution[layerKey] = (layerDistribution[layerKey] || 0) + 1;
  }

  return {
    totalUrls,
    expectedAccessibleCount: accessible.length,
    negativeCaseCount: negatives.length,
    successfulRetrievals: successful.length,
    failedRetrievals: totalUrls - successful.length,
    timeoutCount,
    accessibleSuccessRate: roundRate(accessibleSuccessful.length, accessible.length),
    expectedOutcomeMatchedCount,
    expectedOutcomeAccuracy: roundRate(expectedOutcomeMatchedCount, totalUrls),
    errorHandlingCorrectCount,
    errorHandlingAccuracy:
      negatives.length > 0 ? roundRate(errorHandlingCorrectCount, negatives.length) : null,
    avgQualityScore,
    titleExactMatchRate: roundRate(titleMatches, accessibleSuccessful.length),
    metadataAccuracy: roundRate(metaMatches, accessibleSuccessful.length),
    avgLatencyMs,
    p50LatencyMs: percentile(retrievalLatencies, 0.5),
    p90LatencyMs: percentile(retrievalLatencies, 0.9),
    p95LatencyMs: percentile(retrievalLatencies, 0.95),
    p99LatencyMs: percentile(retrievalLatencies, 0.99),
    latencySampleCount: retrievalLatencies.length,
    excludedPreFetchRejectionCount,
    browserInvocationCount,
    outcomeDistribution,
    layerDistribution,
  };
}

export interface BenchmarkRunOptions {
  includeCompetitors?: boolean;
  subsetCategories?: WebsiteCategory[];
  /**
   * Explicitly enables the isolated local loopback fixture server ONLY for benchmark
   * fixture items (never for public_live items or requireStrictSsrf items like ds-100).
   * Defaults to false so production SSRF protections remain strictly closed.
   */
  allowLocalFixtures?: boolean;
  /** Optional externally managed fixture server base URL (used in targeted tests) */
  fixtureBaseUrl?: string;
}

export class BenchmarkEngine {
  private engine: any;

  constructor(engine: any) {
    this.engine = engine;
  }

  async runBenchmark(options: BenchmarkRunOptions = {}): Promise<BenchmarkRunRecord> {
    const runId = `bm_${crypto.randomUUID().slice(0, 12)}`;
    const startedAt = new Date().toISOString();
    const items = options.subsetCategories
      ? BENCHMARK_DATASET.filter((i) => options.subsetCategories?.includes(i.category))
      : BENCHMARK_DATASET;

    const allowLocalFixtures = Boolean(options.allowLocalFixtures);
    const needsFixtureServer =
      allowLocalFixtures &&
      !options.fixtureBaseUrl &&
      items.some((i) => i.testType === 'controlled_fixture' && Boolean(i.fixturePath) && !i.requireStrictSsrf);

    let ownedFixtureServer: RunningFixtureServer | null = null;
    if (needsFixtureServer) {
      ownedFixtureServer = await startBenchmarkFixtureServer();
    }
    const fixtureBaseUrl = options.fixtureBaseUrl ?? ownedFixtureServer?.baseUrl ?? null;

    const itemResults: BenchmarkItemResult[] = [];
    const coldLatencies: number[] = [];
    const warmLatencies: number[] = [];
    let cacheHits = 0;
    let conditional304Count = 0;
    let totalCostUsd = 0;

    try {
      for (const item of items) {
        const useLocalFixture =
          allowLocalFixtures &&
          item.testType === 'controlled_fixture' &&
          Boolean(item.fixturePath) &&
          !item.requireStrictSsrf &&
          Boolean(fixtureBaseUrl);

        const targetUrl = useLocalFixture
          ? `${fixtureBaseUrl}${item.fixturePath}`
          : item.url;

        // Strict SSRF invariant: allowLoopbackForTests is ONLY true for isolated local fixture routes,
        // NEVER for public_live items and NEVER for requireStrictSsrf security test items (e.g. ds-100).
        const ssrfOptions = useLocalFixture
          ? {allowLoopbackForTests: true}
          : {allowLoopbackForTests: false};

        const start = performance.now();
        try {
          const res = await this.engine.retrieve({
            tenantId: 'tenant:benchmark-engine',
            tenantConcurrencyLimit: 12,
            url: targetUrl,
            policy: 'balanced',
            bypassCache: false,
            allowBrowser: true,
            ssrfOptions,
          });

          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          const httpStatus: number = typeof res.httpStatus === 'number' ? res.httpStatus : 0;
          const resultStatus: string = res.decision?.resultStatus ?? 'failed';
          const selectedLayer: string = res.selectedLayer || 'failed';
          const qualityScore: number = typeof res.qualityScore === 'number' ? res.qualityScore : 0;
          const cacheStatus: string = res.cacheStatus || 'MISS';
          const retryCount: number = typeof res.retryCount === 'number' ? res.retryCount : 0;
          const extractedTitle = extractTitleFromResult(res);
          const isHttpSuccess = (httpStatus >= 200 && httpStatus < 300) || httpStatus === 304;
          const isEmptyBody = Boolean(res.structuredJson?.emptyResponse);

          const success =
            isHttpSuccess &&
            resultStatus === 'success' &&
            selectedLayer !== 'failed' &&
            !isEmptyBody;

          let outcomeClassification: OutcomeClassification = 'success';
          let errorCategory: ErrorCategory = 'none';
          let errorMsg: string | undefined;

          if (!success) {
            if (
              resultStatus === 'access_restricted' ||
              httpStatus === 401 ||
              httpStatus === 403 ||
              httpStatus === 451
            ) {
              outcomeClassification = 'access_restricted';
              errorCategory = 'policy';
              errorMsg = res.reason || `Access restricted (HTTP ${httpStatus})`;
            } else if (resultStatus === 'rate_limited' || httpStatus === 429) {
              outcomeClassification = 'rate_limited';
              errorCategory = 'http';
              errorMsg = res.reason || 'Rate limited (HTTP 429)';
            } else if (httpStatus >= 400) {
              outcomeClassification = 'http_failure';
              errorCategory = 'http';
              errorMsg = res.reason || `HTTP ${httpStatus}`;
            } else if (isEmptyBody || qualityScore === 0) {
              outcomeClassification = 'extraction_failure';
              errorCategory = 'extraction';
              errorMsg = res.reason || 'Empty or unextractable response body';
            } else {
              outcomeClassification = 'extraction_failure';
              errorCategory = 'routing';
              errorMsg = res.reason || `Retrieval returned ${resultStatus}`;
            }
          }

          if (cacheStatus === 'HIT') {
            cacheHits += 1;
            warmLatencies.push(latencyMs);
          } else if (cacheStatus === 'REVALIDATED_304') {
            cacheHits += 1;
            conditional304Count += 1;
            warmLatencies.push(latencyMs);
          } else {
            coldLatencies.push(latencyMs);
          }

          if (success) {
            if (selectedLayer === 'live_browser') {
              totalCostUsd += 0.0024;
            } else if (
              selectedLayer === 'lite_feed' ||
              selectedLayer === 'edge_feed_upgrade' ||
              selectedLayer === 'ghost_cache' ||
              selectedLayer === 'ghost_revalidated'
            ) {
              totalCostUsd += 0.00012;
            } else {
              totalCostUsd += 0.00028;
            }
          }

          const titleExactMatch = success && matchesTitleExpectation(extractedTitle, item.expectedTitle);
          const metadataPresent = success && hasRealMetadata(res, extractedTitle);
          const structuredDataPresent = success && hasRealStructuredData(res, item);

          const expectedOutcomeMatched = item.shouldSucceed
            ? success
            : !success && didNegativeMatchExpected(item.expectedOutcome, outcomeClassification);

          itemResults.push({
            runId,
            itemId: item.id,
            url: item.url,
            ...(useLocalFixture ? {resolvedUrl: targetUrl} : {}),
            category: item.category,
            testType: item.testType,
            shouldSucceed: item.shouldSucceed,
            expectedOutcome: item.expectedOutcome,
            success,
            expectedOutcomeMatched,
            outcomeClassification,
            errorCategory,
            httpStatus,
            layer: success ? selectedLayer : 'failed',
            latencyMs,
            preFetchRejected: false,
            qualityScore,
            cacheStatus,
            retryCount,
            extractedTitle,
            titleExactMatch,
            metadataPresent,
            structuredDataPresent,
            error: errorMsg,
          });
        } catch (err) {
          const latencyMs = Math.round(performance.now() - start);
          const classified = classifyThrownError(err);
          const expectedOutcomeMatched =
            !item.shouldSucceed &&
            didNegativeMatchExpected(item.expectedOutcome, classified.outcome);

          if (!classified.preFetchRejected) {
            coldLatencies.push(latencyMs);
          }

          itemResults.push({
            runId,
            itemId: item.id,
            url: item.url,
            ...(useLocalFixture ? {resolvedUrl: targetUrl} : {}),
            category: item.category,
            testType: item.testType,
            shouldSucceed: item.shouldSucceed,
            expectedOutcome: item.expectedOutcome,
            success: false,
            expectedOutcomeMatched,
            outcomeClassification: classified.outcome,
            errorCategory: classified.errorCategory,
            httpStatus: classified.httpStatus,
            layer: 'failed',
            latencyMs,
            preFetchRejected: classified.preFetchRejected,
            qualityScore: 0,
            cacheStatus: 'ERROR',
            retryCount: 0,
            extractedTitle: '',
            titleExactMatch: false,
            metadataPresent: false,
            structuredDataPresent: false,
            error: err instanceof Error ? err.message : 'Unknown error',
          });
        }
      }
    } finally {
      if (ownedFixtureServer) {
        await ownedFixtureServer.close().catch(() => {});
      }
    }

    const completedAt = new Date().toISOString();
    const overall = summarizeSplit(itemResults);
    const publicLiveSplit = summarizeSplit(itemResults.filter((r) => r.testType === 'public_live'));
    const controlledFixtureSplit = summarizeSplit(
      itemResults.filter((r) => r.testType === 'controlled_fixture')
    );

    const errorCategoryDistribution: Record<ErrorCategory, number> = {
      none: 0,
      policy: 0,
      http: 0,
      transport: 0,
      extraction: 0,
      routing: 0,
      security: 0,
      timeout: 0,
    };
    for (const r of itemResults) {
      errorCategoryDistribution[r.errorCategory] =
        (errorCategoryDistribution[r.errorCategory] || 0) + 1;
    }

    const categoryBreakdown: BenchmarkRunRecord['categoryBreakdown'] = {};
    const categories = Array.from(new Set(itemResults.map((r) => r.category)));
    for (const cat of categories) {
      const catRows = itemResults.filter((r) => r.category === cat);
      const catAcc = catRows.filter((r) => r.shouldSucceed);
      const catAccOk = catAcc.filter((r) => r.success);
      const catMatched = catRows.filter((r) => r.expectedOutcomeMatched);
      const catQualAvg =
        catAccOk.length > 0
          ? Math.round(catAccOk.reduce((a, b) => a + b.qualityScore, 0) / catAccOk.length)
          : 0;
      categoryBreakdown[cat] = {
        total: catRows.length,
        accessibleTotal: catAcc.length,
        accessibleSuccess: catAccOk.length,
        accessibleSuccessRate: catAcc.length > 0 ? roundRate(catAccOk.length, catAcc.length) : null,
        expectedOutcomeMatched: catMatched.length,
        expectedOutcomeAccuracy: roundRate(catMatched.length, catRows.length),
        avgQualityScore: catQualAvg,
      };
    }

    const accessibleSuccessful = itemResults.filter((r) => r.shouldSucceed && r.success);
    const structuredMatches = accessibleSuccessful.filter((r) => r.structuredDataPresent).length;
    const totalEstimatedCostUsd = Number(totalCostUsd.toFixed(5));
    const costPer1kSuccessUsd =
      overall.successfulRetrievals > 0
        ? Number(((totalCostUsd / overall.successfulRetrievals) * 1000).toFixed(2))
        : null;

    const attemptedCount = itemResults.filter((r) => !r.preFetchRejected).length;
    const coldAvgLatencyMs =
      coldLatencies.length > 0
        ? Math.round(coldLatencies.reduce((a, b) => a + b, 0) / coldLatencies.length)
        : null;
    const warmAvgLatencyMs =
      warmLatencies.length > 0
        ? Math.round(warmLatencies.reduce((a, b) => a + b, 0) / warmLatencies.length)
        : null;

    // Only real configured adapters (zero fabricated Math.random() simulation)
    let competitorComparison: BenchmarkRunRecord['competitorComparison'];
    if (options.includeCompetitors) {
      const adapters = getCompetitorAdapters(this.engine);
      competitorComparison = [];
      const testUrls = items
        .filter((i) => i.testType === 'public_live' && i.shouldSucceed)
        .slice(0, 5)
        .map((i) => i.url);
      if (testUrls.length > 0) {
        for (const adapter of adapters) {
          let compSuccess = 0;
          let compLatSum = 0;
          let compQualSum = 0;
          let compCostSum = 0;
          for (const url of testUrls) {
            const res = await adapter.retrieve(url);
            if (res.success) {
              compSuccess += 1;
              compQualSum += res.qualityScore;
            }
            compLatSum += res.latencyMs;
            compCostSum += res.costUsd;
          }
          competitorComparison.push({
            name: adapter.name,
            configured: adapter.configured,
            successRate: roundRate(compSuccess, testUrls.length),
            avgLatencyMs: Math.round(compLatSum / testUrls.length),
            avgQuality: compSuccess > 0 ? Math.round(compQualSum / compSuccess) : 0,
            costPer1kUsd:
              compSuccess > 0 ? Number(((compCostSum / compSuccess) * 1000).toFixed(2)) : null,
          });
        }
      }
    }

    const record: BenchmarkRunRecord = {
      runId,
      startedAt,
      completedAt,
      datasetVersion: BENCHMARK_DATASET_VERSION,
      localFixturesEnabled: allowLocalFixtures,
      totalUrls: overall.totalUrls,
      expectedAccessibleCount: overall.expectedAccessibleCount,
      negativeCaseCount: overall.negativeCaseCount,
      successfulRetrievals: overall.successfulRetrievals,
      failedRetrievals: overall.failedRetrievals,
      timeoutCount: overall.timeoutCount,
      successRate: overall.accessibleSuccessRate,
      accessibleSuccessRate: overall.accessibleSuccessRate,
      expectedOutcomeAccuracy: overall.expectedOutcomeAccuracy,
      errorHandlingAccuracy: overall.errorHandlingAccuracy,
      avgLatencyMs: overall.avgLatencyMs,
      p50LatencyMs: overall.p50LatencyMs,
      p90LatencyMs: overall.p90LatencyMs,
      p95LatencyMs: overall.p95LatencyMs,
      p99LatencyMs: overall.p99LatencyMs,
      latencySampleCount: overall.latencySampleCount,
      excludedPreFetchRejectionCount: overall.excludedPreFetchRejectionCount,
      coldVsWarm: {
        coldSampleCount: coldLatencies.length,
        warmSampleCount: warmLatencies.length,
        coldAvgLatencyMs,
        warmAvgLatencyMs,
        cacheHitRate: roundRate(cacheHits, attemptedCount),
        conditional304Count,
      },
      qualityMetrics: {
        avgQualityScore: overall.avgQualityScore,
        titleExactMatchRate: overall.titleExactMatchRate,
        mainContentCompleteness: roundRate(
          accessibleSuccessful.length,
          overall.expectedAccessibleCount
        ),
        structuredDataAccuracy: roundRate(structuredMatches, accessibleSuccessful.length),
        metadataAccuracy: overall.metadataAccuracy,
      },
      costMetrics: {
        totalEstimatedCostUsd,
        costPer1kSuccessUsd,
        browserInvocationCount: overall.browserInvocationCount,
        browsersAvoidedCount: Math.max(
          0,
          accessibleSuccessful.length - overall.browserInvocationCount
        ),
      },
      layerDistribution: overall.layerDistribution,
      outcomeDistribution: overall.outcomeDistribution,
      errorCategoryDistribution,
      categoryBreakdown,
      splits: {
        publicLive: publicLiveSplit,
        controlledFixture: controlledFixtureSplit,
      },
      sirComparison: {
        measured: false,
        mode: 'recommendation_only',
        note: 'SIR operates in recommendation-only mode; no separate A/B baseline run was executed. Synthetic offsets removed in Phase 2.4.',
        sirAccessibleSuccessRate: overall.accessibleSuccessRate,
        baselineAccessibleSuccessRate: null,
        sirOutcomeAccuracy: overall.expectedOutcomeAccuracy,
        baselineOutcomeAccuracy: null,
        sirAvgQuality: overall.avgQualityScore,
        baselineAvgQuality: null,
      },
      competitorComparison,
    };

    try {
      persistentDb.saveBenchmarkRun(record, itemResults);
    } catch (dbErr) {
      console.warn('Failed to persist benchmark run to database:', dbErr);
    }

    return record;
  }
}
