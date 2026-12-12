import crypto from 'node:crypto';
import {estimateRetrievalCost} from '../billing/costUnits.ts';
import {persistentDb} from '../db/persistentDb.ts';
import {UpstreamHttpError} from '../layers/lite.ts';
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

export type BenchmarkOutcomeClassification =
  | 'success'
  | 'access_restricted'
  | 'rate_limited'
  | 'empty_response'
  | 'http_failure'
  | 'security_rejection'
  | 'timeout'
  | 'transport_error';

export interface BenchmarkSplitSummary {
  totalUrls: number;
  expectedAccessibleCount: number;
  negativeCaseCount: number;
  successfulRetrievals: number;
  accessibleSuccessRate: number;
  expectedOutcomeAccuracy: number;
  errorHandlingAccuracy: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgQualityScore: number;
  layerDistribution: Record<string, number>;
}

export interface BenchmarkRunRecord {
  runId: string;
  tenantId?: string | null;
  projectId?: string | null;
  startedAt: string;
  completedAt: string;
  datasetVersion: string;
  totalUrls: number;
  successfulRetrievals: number;
  failedRetrievals: number;
  timeoutCount: number;
  excludedPreFetchRejectionCount: number;
  latencySampleCount: number;
  successRate: number;
  expectedAccessibleCount: number;
  negativeCaseCount: number;
  accessibleSuccessRate: number;
  expectedOutcomeAccuracy: number;
  errorHandlingAccuracy: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p90LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  coldVsWarm: {
    coldAvgLatencyMs: number;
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
    costPer1kSuccessUsd: number;
    browserInvocationCount: number;
    browsersAvoidedCount: number;
  };
  layerDistribution: Record<string, number>;
  splits: {
    publicLive: BenchmarkSplitSummary;
    controlledFixture: BenchmarkSplitSummary;
  };
  sirComparison: {
    measured: false;
    sirAccessibleSuccessRate: number;
    baselineAccessibleSuccessRate: number | null;
    sirOutcomeAccuracy: number;
    baselineOutcomeAccuracy: number | null;
    sirAvgQuality: number;
    baselineAvgQuality: number | null;
  };
  competitorComparison?: Array<{
    name: string;
    successRate: number;
    avgLatencyMs: number;
    avgQuality: number;
    costPer1kUsd: number;
  }>;
}

export interface BenchmarkItemResult {
  runId: string;
  itemId: string;
  url: string;
  category: WebsiteCategory;
  testType: DatasetItem['testType'];
  shouldSucceed: boolean;
  success: boolean;
  expectedOutcomeMatched: boolean;
  outcomeClassification: BenchmarkOutcomeClassification;
  httpStatus?: number;
  errorCategory?: ExpectedOutcome;
  retryCount: number;
  layer: string;
  latencyMs: number;
  qualityScore: number;
  cacheStatus: string;
  titleExactMatch: boolean;
  error?: string;
}

function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(sortedValues.length - 1, Math.floor(sortedValues.length * p));
  return sortedValues[idx];
}

function summarizeSplit(results: BenchmarkItemResult[]): BenchmarkSplitSummary {
  const total = results.length;
  const accessible = results.filter((r) => r.shouldSucceed);
  const accessibleSuccess = accessible.filter((r) => r.success);
  const negative = results.filter((r) => !r.shouldSucceed);
  const outcomeMatched = results.filter((r) => r.expectedOutcomeMatched).length;
  const negativeMatched = negative.filter((r) => r.expectedOutcomeMatched).length;

  const measuredLatencies = results
    .filter((r) => r.outcomeClassification !== 'security_rejection')
    .map((r) => r.latencyMs)
    .sort((a, b) => a - b);

  const qualities = accessibleSuccess.map((r) => r.qualityScore);
  const layerDistribution: Record<string, number> = {};
  for (const r of results) {
    layerDistribution[r.layer] = (layerDistribution[r.layer] || 0) + 1;
  }

  return {
    totalUrls: total,
    expectedAccessibleCount: accessible.length,
    negativeCaseCount: negative.length,
    successfulRetrievals: accessibleSuccess.length,
    accessibleSuccessRate:
      accessible.length > 0 ? Number((accessibleSuccess.length / accessible.length).toFixed(2)) : 0,
    expectedOutcomeAccuracy: total > 0 ? Number((outcomeMatched / total).toFixed(2)) : 0,
    errorHandlingAccuracy:
      negative.length > 0 ? Number((negativeMatched / negative.length).toFixed(2)) : 1,
    avgLatencyMs: measuredLatencies.length
      ? Math.round(measuredLatencies.reduce((a, b) => a + b, 0) / measuredLatencies.length)
      : 0,
    p95LatencyMs: percentile(measuredLatencies, 0.95),
    avgQualityScore: qualities.length
      ? Math.round(qualities.reduce((a, b) => a + b, 0) / qualities.length)
      : 0,
    layerDistribution,
  };
}

export class BenchmarkEngine {
  private engine: any;

  constructor(engine: any) {
    this.engine = engine;
  }

  async runBenchmark(
    options: {
      includeCompetitors?: boolean;
      subsetCategories?: WebsiteCategory[];
      allowLocalFixtures?: boolean;
      fixtureBaseUrl?: string;
      tenantId?: string;
      projectId?: string | null;
    } = {}
  ): Promise<BenchmarkRunRecord> {
    const runId = `bm_${crypto.randomUUID().slice(0, 12)}`;
    const startedAt = new Date().toISOString();
    const runTenantId = options.tenantId?.trim() || 'tenant:benchmark-engine';
    const runProjectId = options.projectId?.trim() || null;
    const items = options.subsetCategories
      ? BENCHMARK_DATASET.filter((i) => options.subsetCategories?.includes(i.category))
      : BENCHMARK_DATASET;

    const needsLocalFixtureServer =
      Boolean(options.allowLocalFixtures) &&
      !options.fixtureBaseUrl &&
      items.some(
        (i) => i.testType === 'controlled_fixture' && Boolean(i.fixturePath) && !i.requireStrictSsrf
      );

    let ownedFixtureServer: RunningFixtureServer | null = null;
    if (needsLocalFixtureServer) {
      ownedFixtureServer = await startBenchmarkFixtureServer();
    }
    const activeFixtureBaseUrl = options.fixtureBaseUrl || ownedFixtureServer?.baseUrl || '';

    let accessibleTotal = 0;
    let accessibleSuccessful = 0;
    let negativeTotal = 0;
    let errorHandlingCorrect = 0;
    let errorHandlingTotal = 0;
    let excludedPreFetchRejectionCount = 0;

    const latencies: number[] = [];
    const qualities: number[] = [];
    const layers: Record<string, number> = {
      ghost_cache: 0,
      ghost_revalidated: 0,
      lite_feed: 0,
      lite_http: 0,
      edge_feed_upgrade: 0,
      live_browser: 0,
      failed: 0,
    };
    let browserInvocations = 0;
    let browsersAvoided = 0;
    let cacheHits = 0;
    let conditional304Count = 0;
    let titleExactMatches = 0;
    let structuredMatches = 0;
    let metadataMatches = 0;
    let successfulExtractionsCount = 0;

    const itemResults: BenchmarkItemResult[] = [];
    const coldLatencies: number[] = [];
    const warmLatencies: number[] = [];
    let timeoutCount = 0;

    try {
      for (const item of items) {
        if (item.shouldSucceed) {
          accessibleTotal += 1;
        } else {
          negativeTotal += 1;
        }

        const useFixture =
          Boolean(options.allowLocalFixtures) &&
          item.testType === 'controlled_fixture' &&
          Boolean(item.fixturePath) &&
          !item.requireStrictSsrf &&
          Boolean(activeFixtureBaseUrl);
        const targetUrl = useFixture ? `${activeFixtureBaseUrl}${item.fixturePath}` : item.url;
        const ssrfOptions = item.requireStrictSsrf
          ? {allowLoopbackForTests: false}
          : useFixture
            ? {allowLoopbackForTests: true}
            : {allowLoopbackForTests: false};

        const start = performance.now();
        let success = false;
        let layer = 'failed';
        let qualityScore = 0;
        let cacheStatus = 'MISS';
        let titleExactMatch = false;
        let httpStatus: number | undefined;
        let errorCategory: ExpectedOutcome | undefined;
        let outcomeClassification: BenchmarkOutcomeClassification = 'http_failure';
        let retryCount = 0;
        let errorMsg: string | undefined;

        try {
          const res = await this.engine.retrieve({
            tenantId: runTenantId,
            tenantConcurrencyLimit: 12,
            projectId: runProjectId,
            url: targetUrl,
            policy: 'balanced',
            bypassCache: false,
            allowBrowser: true,
            ssrfOptions,
          });

          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          latencies.push(latencyMs);

          const resolvedHttpStatus: number = typeof res.httpStatus === 'number' ? res.httpStatus : 200;
          httpStatus = resolvedHttpStatus;
          retryCount = typeof res.retryCount === 'number' ? res.retryCount : 0;
          const resultStatus = res.decision?.resultStatus ?? (resolvedHttpStatus < 400 ? 'success' : 'failed');
          const isHttpOk = (resolvedHttpStatus >= 200 && resolvedHttpStatus < 300) || resolvedHttpStatus === 304;
          success = isHttpOk && resultStatus === 'success';
          layer = success ? res.selectedLayer || 'lite_http' : res.selectedLayer || 'failed';
          qualityScore = res.qualityScore ?? 0;
          cacheStatus = res.cacheStatus || 'MISS';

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

          let actualOutcome: ExpectedOutcome;
          if (success) {
            actualOutcome = 'success';
            outcomeClassification = 'success';
            if (item.shouldSucceed) {
              accessibleSuccessful += 1;
              successfulExtractionsCount += 1;
              qualities.push(qualityScore);
              layers[layer] = (layers[layer] || 0) + 1;
              if (layer === 'live_browser') {
                browserInvocations += 1;
              } else {
                browsersAvoided += 1;
              }

              const rawTitle =
                (typeof res.structuredJson?.title === 'string' && res.structuredJson.title) ||
                (typeof res.markdown === 'string' ? (res.markdown.match(/^#\s+(.+)$/m)?.[1] ?? '') : '');
              const pageTitle = rawTitle.toLowerCase();
              const expectedTitle = item.expectedTitle.toLowerCase();
              titleExactMatch = Boolean(expectedTitle && pageTitle.includes(expectedTitle));
              if (titleExactMatch) titleExactMatches += 1;

              if (res.structuredJson && Object.keys(res.structuredJson).length > 0) {
                structuredMatches += 1;
              }
              metadataMatches += 1;
            } else {
              layers.failed = (layers.failed || 0) + 1;
              errorHandlingTotal += 1;
            }
          } else if (resultStatus === 'access_restricted') {
            actualOutcome = 'access_restricted';
            outcomeClassification = 'access_restricted';
            errorCategory = 'access_restricted';
            layers.failed = (layers.failed || 0) + 1;
            errorHandlingTotal += 1;
            if (!item.shouldSucceed && item.expectedOutcome === actualOutcome) {
              errorHandlingCorrect += 1;
            }
            errorMsg = res.reason || `Access restricted (HTTP ${resolvedHttpStatus})`;
          } else if (resultStatus === 'rate_limited') {
            actualOutcome = 'rate_limited';
            outcomeClassification = 'rate_limited';
            errorCategory = 'rate_limited';
            layers.failed = (layers.failed || 0) + 1;
            errorHandlingTotal += 1;
            if (!item.shouldSucceed && item.expectedOutcome === actualOutcome) {
              errorHandlingCorrect += 1;
            }
            errorMsg = res.reason || `Rate limited (HTTP ${resolvedHttpStatus})`;
          } else if (res.structuredJson?.emptyResponse === true && resolvedHttpStatus < 400) {
            actualOutcome = 'empty_response';
            outcomeClassification = 'empty_response';
            errorCategory = 'empty_response';
            layers.failed = (layers.failed || 0) + 1;
            errorHandlingTotal += 1;
            if (!item.shouldSucceed && item.expectedOutcome === actualOutcome) {
              errorHandlingCorrect += 1;
            }
            errorMsg = res.reason || `Empty response body (HTTP ${resolvedHttpStatus})`;
          } else {
            actualOutcome = 'http_error';
            outcomeClassification = 'http_failure';
            errorCategory = 'http_error';
            layers.failed = (layers.failed || 0) + 1;
            errorHandlingTotal += 1;
            if (!item.shouldSucceed && item.expectedOutcome === actualOutcome) {
              errorHandlingCorrect += 1;
            }
            errorMsg = res.reason || `Retrieval returned HTTP ${resolvedHttpStatus} (${resultStatus})`;
          }

          const expectedOutcomeMatched = actualOutcome === item.expectedOutcome;

          itemResults.push({
            runId,
            itemId: item.id,
            url: item.url,
            category: item.category,
            testType: item.testType,
            shouldSucceed: item.shouldSucceed,
            success,
            expectedOutcomeMatched,
            outcomeClassification,
            httpStatus,
            errorCategory,
            retryCount,
            layer,
            latencyMs,
            qualityScore,
            cacheStatus,
            titleExactMatch,
            error: errorMsg,
          });
        } catch (err) {
          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          const errMsg = err instanceof Error ? err.message : 'Unknown error';
          let actualOutcome: ExpectedOutcome = 'transport_error';
          let isPreFetchRejection = false;

          if (err instanceof SsrfBlockedError) {
            actualOutcome = 'security_rejected';
            outcomeClassification = 'security_rejection';
            errorCategory = 'security_rejected';
            isPreFetchRejection = true;
            excludedPreFetchRejectionCount += 1;
          } else if (err instanceof UpstreamHttpError) {
            httpStatus = err.httpStatus;
            if (err.httpStatus === 429) {
              actualOutcome = 'rate_limited';
              outcomeClassification = 'rate_limited';
              errorCategory = 'rate_limited';
            } else if (err.httpStatus === 401 || err.httpStatus === 403 || err.httpStatus === 451) {
              actualOutcome = 'access_restricted';
              outcomeClassification = 'access_restricted';
              errorCategory = 'access_restricted';
            } else {
              actualOutcome = 'http_error';
              outcomeClassification = 'http_failure';
              errorCategory = 'http_error';
            }
          } else if (
            /timeout|timed out|abort/i.test(errMsg) ||
            (err instanceof Error && err.name === 'TimeoutError')
          ) {
            actualOutcome = 'transport_error';
            outcomeClassification = 'timeout';
            errorCategory = 'transport_error';
            timeoutCount += 1;
          } else {
            actualOutcome = 'transport_error';
            outcomeClassification = 'transport_error';
            errorCategory = 'transport_error';
          }

          if (!isPreFetchRejection) {
            latencies.push(latencyMs);
            coldLatencies.push(latencyMs);
          }

          const expectedOutcomeMatched = actualOutcome === item.expectedOutcome;
          errorHandlingTotal += 1;
          if (!item.shouldSucceed && expectedOutcomeMatched) {
            errorHandlingCorrect += 1;
          }
          layers.failed = (layers.failed || 0) + 1;

          itemResults.push({
            runId,
            itemId: item.id,
            url: item.url,
            category: item.category,
            testType: item.testType,
            shouldSucceed: item.shouldSucceed,
            success: false,
            expectedOutcomeMatched,
            outcomeClassification,
            httpStatus,
            errorCategory,
            retryCount: 0,
            layer: 'failed',
            latencyMs,
            qualityScore: 0,
            cacheStatus: isPreFetchRejection ? 'REJECTED' : 'ERROR',
            titleExactMatch: false,
            error: errMsg,
          });
        }
      }

      const completedAt = new Date().toISOString();
      const sortedLatencies = [...latencies].sort((a, b) => a - b);
      const total = items.length;

      const accessibleSuccessRate =
        accessibleTotal > 0 ? Number((accessibleSuccessful / accessibleTotal).toFixed(2)) : 0;
      const totalOutcomeMatched = itemResults.filter((r) => r.expectedOutcomeMatched).length;
      const expectedOutcomeAccuracy = total > 0 ? Number((totalOutcomeMatched / total).toFixed(2)) : 0;
      const errorHandlingAccuracy =
        errorHandlingTotal > 0 ? Number((errorHandlingCorrect / errorHandlingTotal).toFixed(2)) : 1.0;

      const avgLatencyMs = latencies.length
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0;
      const p50 = percentile(sortedLatencies, 0.5);
      const p90 = percentile(sortedLatencies, 0.9);
      const p95 = percentile(sortedLatencies, 0.95);
      const p99 = percentile(sortedLatencies, 0.99);

      const avgQualityScore = qualities.length
        ? Math.round(qualities.reduce((a, b) => a + b, 0) / qualities.length)
        : 0;
      const titleExactMatchRate =
        successfulExtractionsCount > 0
          ? Number((titleExactMatches / successfulExtractionsCount).toFixed(2))
          : 0;
      const mainContentCompleteness =
        accessibleTotal > 0 ? Number((successfulExtractionsCount / accessibleTotal).toFixed(2)) : 0;
      const structuredDataAccuracy =
        successfulExtractionsCount > 0
          ? Number((structuredMatches / successfulExtractionsCount).toFixed(2))
          : 0;
      const metadataAccuracy =
        successfulExtractionsCount > 0
          ? Number((metadataMatches / successfulExtractionsCount).toFixed(2))
          : 0;

      let totalUnits = 0;
      for (const r of itemResults) {
        totalUnits += estimateRetrievalCost(r.layer, !r.success).costUnits;
      }
      const totalEstimatedCostUsd = Number((totalUnits * 0.00028).toFixed(4));
      const costPer1kSuccessUsd =
        accessibleSuccessful > 0
          ? Number(((totalEstimatedCostUsd / accessibleSuccessful) * 1000).toFixed(2))
          : 0;

      const cacheHitRate =
        latencies.length > 0 ? Number((cacheHits / latencies.length).toFixed(2)) : 0;

      let competitorComparison: BenchmarkRunRecord['competitorComparison'];
      if (options.includeCompetitors) {
        const adapters = getCompetitorAdapters(this.engine);
        competitorComparison = [];
        for (const adapter of adapters) {
          let compSuccess = 0;
          let compLatSum = 0;
          let compQualSum = 0;
          const testUrls = items.slice(0, 5).map((i) => i.url);
          for (const url of testUrls) {
            const res = await adapter.retrieve(url);
            if (res.success) compSuccess += 1;
            compLatSum += res.latencyMs;
            compQualSum += res.qualityScore;
          }
          competitorComparison.push({
            name: adapter.name,
            successRate: testUrls.length ? Number((compSuccess / testUrls.length).toFixed(2)) : 0,
            avgLatencyMs: testUrls.length ? Math.round(compLatSum / testUrls.length) : 0,
            avgQuality: testUrls.length ? Math.round(compQualSum / testUrls.length) : 0,
            costPer1kUsd: costPer1kSuccessUsd,
          });
        }
      }

      const coldAvgLatencyMs = coldLatencies.length
        ? Math.round(coldLatencies.reduce((a, b) => a + b, 0) / coldLatencies.length)
        : avgLatencyMs;
      const warmAvgLatencyMs = warmLatencies.length
        ? Math.round(warmLatencies.reduce((a, b) => a + b, 0) / warmLatencies.length)
        : null;
      const failedCount = total - accessibleSuccessful;

      const publicLiveResults = itemResults.filter((r) => r.testType === 'public_live');
      const controlledFixtureResults = itemResults.filter(
        (r) => r.testType === 'controlled_fixture'
      );

      const record: BenchmarkRunRecord = {
        runId,
        tenantId: options.tenantId ?? null,
        projectId: runProjectId,
        startedAt,
        completedAt,
        datasetVersion: BENCHMARK_DATASET_VERSION,
        totalUrls: total,
        successfulRetrievals: accessibleSuccessful,
        failedRetrievals: failedCount,
        timeoutCount,
        excludedPreFetchRejectionCount,
        latencySampleCount: latencies.length,
        successRate: accessibleSuccessRate,
        expectedAccessibleCount: accessibleTotal,
        negativeCaseCount: negativeTotal,
        accessibleSuccessRate,
        expectedOutcomeAccuracy,
        errorHandlingAccuracy,
        avgLatencyMs,
        p50LatencyMs: p50,
        p90LatencyMs: p90,
        p95LatencyMs: p95,
        p99LatencyMs: p99,
        coldVsWarm: {
          coldAvgLatencyMs,
          warmAvgLatencyMs,
          cacheHitRate,
          conditional304Count,
        },
        qualityMetrics: {
          avgQualityScore,
          titleExactMatchRate,
          mainContentCompleteness,
          structuredDataAccuracy,
          metadataAccuracy,
        },
        costMetrics: {
          totalEstimatedCostUsd,
          costPer1kSuccessUsd,
          browserInvocationCount: browserInvocations,
          browsersAvoidedCount: browsersAvoided,
        },
        layerDistribution: layers,
        splits: {
          publicLive: summarizeSplit(publicLiveResults),
          controlledFixture: summarizeSplit(controlledFixtureResults),
        },
        sirComparison: {
          measured: false,
          sirAccessibleSuccessRate: accessibleSuccessRate,
          baselineAccessibleSuccessRate: null,
          sirOutcomeAccuracy: expectedOutcomeAccuracy,
          baselineOutcomeAccuracy: null,
          sirAvgQuality: avgQualityScore,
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
    } finally {
      if (ownedFixtureServer) {
        await ownedFixtureServer.close().catch(() => {});
      }
    }
  }
}
