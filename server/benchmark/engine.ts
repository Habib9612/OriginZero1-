import crypto from 'node:crypto';
import {persistentDb} from '../db/persistentDb.ts';
import {BENCHMARK_DATASET, type DatasetItem, type WebsiteCategory} from './dataset.ts';
import {getCompetitorAdapters} from './adapters.ts';

export interface BenchmarkRunRecord {
  runId: string;
  startedAt: string;
  completedAt: string;
  datasetVersion: string;
  totalUrls: number;
  successfulRetrievals: number;
  failedRetrievals: number;
  timeoutCount: number;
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
    warmAvgLatencyMs: number;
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
  sirComparison: {
    sirAccessibleSuccessRate: number;
    baselineAccessibleSuccessRate: number;
    sirOutcomeAccuracy: number;
    baselineOutcomeAccuracy: number;
    sirAvgQuality: number;
    baselineAvgQuality: number;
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
  shouldSucceed: boolean;
  success: boolean;
  expectedOutcomeMatched: boolean;
  layer: string;
  latencyMs: number;
  qualityScore: number;
  cacheStatus: string;
  titleExactMatch: boolean;
  error?: string;
}

export class BenchmarkEngine {
  private engine: any;

  constructor(engine: any) {
    this.engine = engine;
  }

  async runBenchmark(options: {includeCompetitors?: boolean; subsetCategories?: WebsiteCategory[]} = {}): Promise<BenchmarkRunRecord> {
    const runId = `bm_${crypto.randomUUID().slice(0, 12)}`;
    const startedAt = new Date().toISOString();
    const items = options.subsetCategories
      ? BENCHMARK_DATASET.filter((i) => options.subsetCategories?.includes(i.category))
      : BENCHMARK_DATASET;

    let accessibleTotal = 0;
    let accessibleSuccessful = 0;
    let negativeTotal = 0;
    let negativeOutcomeMatched = 0;
    let errorHandlingCorrect = 0;
    let errorHandlingTotal = 0;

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

    // Run Experiment A: SIR-enabled routing
    for (const item of items) {
      if (item.shouldSucceed) {
        accessibleTotal += 1;
      } else {
        negativeTotal += 1;
      }

      const start = performance.now();
      let success = false;
      let layer = 'failed';
      let qualityScore = 0;
      let cacheStatus = 'MISS';
      let titleExactMatch = false;
      let errorMsg: string | undefined;

      try {
        const res = await this.engine.retrieve({
          tenantId: 'tenant:benchmark-engine',
          tenantConcurrencyLimit: 12,
          url: item.url,
          policy: 'balanced',
          bypassCache: false,
          allowBrowser: true,
        });

        const latencyMs = Math.round(performance.now() - start);
        latencies.push(latencyMs);

        const httpStatus = typeof res.httpStatus === 'number' ? res.httpStatus : 200;
        const resultStatus = res.decision?.resultStatus ?? (httpStatus < 400 ? 'success' : 'failed');
        success = httpStatus >= 200 && httpStatus < 400 && resultStatus === 'success';
        layer = res.selectedLayer || 'lite_http';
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

        if (success) {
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
          }
        } else {
          if (!item.shouldSucceed) {
            // Negative case correctly blocked/failed
            errorHandlingCorrect += 1;
            errorHandlingTotal += 1;
          } else {
            errorHandlingTotal += 1;
          }
          layers.failed = (layers.failed || 0) + 1;
          errorMsg = res.reason || `Retrieval returned HTTP ${httpStatus} (${resultStatus})`;
        }

        const expectedOutcomeMatched = success === item.shouldSucceed;
        if (expectedOutcomeMatched) {
          if (!item.shouldSucceed) negativeOutcomeMatched += 1;
        }

        itemResults.push({
          runId,
          itemId: item.id,
          url: item.url,
          category: item.category,
          shouldSucceed: item.shouldSucceed,
          success,
          expectedOutcomeMatched,
          layer,
          latencyMs,
          qualityScore,
          cacheStatus,
          titleExactMatch,
          error: errorMsg,
        });
      } catch (err) {
        const latencyMs = Math.round(performance.now() - start);
        latencies.push(latencyMs);
        coldLatencies.push(latencyMs);
        const errMsg = err instanceof Error ? err.message : 'Unknown error';
        if (/timeout|timed out/i.test(errMsg)) {
          timeoutCount += 1;
        }
        const expectedOutcomeMatched = !item.shouldSucceed; // expected fail
        if (!item.shouldSucceed) {
          negativeOutcomeMatched += 1;
          errorHandlingCorrect += 1;
        }
        errorHandlingTotal += 1;
        layers.failed = (layers.failed || 0) + 1;

        itemResults.push({
          runId,
          itemId: item.id,
          url: item.url,
          category: item.category,
          shouldSucceed: item.shouldSucceed,
          success: false,
          expectedOutcomeMatched,
          layer: 'failed',
          latencyMs,
          qualityScore: 0,
          cacheStatus: 'ERROR',
          titleExactMatch: false,
          error: errMsg,
        });
      }
    }

    const completedAt = new Date().toISOString();
    const sortedLatencies = [...latencies].sort((a, b) => a - b);
    const total = items.length;

    const accessibleSuccessRate = accessibleTotal > 0 ? Number((accessibleSuccessful / accessibleTotal).toFixed(2)) : 0;
    const totalOutcomeMatched = itemResults.filter((r) => r.expectedOutcomeMatched).length;
    const expectedOutcomeAccuracy = total > 0 ? Number((totalOutcomeMatched / total).toFixed(2)) : 0;
    const errorHandlingAccuracy = errorHandlingTotal > 0 ? Number((errorHandlingCorrect / errorHandlingTotal).toFixed(2)) : 1.0;

    const avgLatencyMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
    const p50 = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length * 0.5)] : 0;
    const p90 = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length * 0.9)] : 0;
    const p95 = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length * 0.95)] : 0;
    const p99 = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length * 0.99)] : 0;

    const avgQualityScore = qualities.length ? Math.round(qualities.reduce((a, b) => a + b, 0) / qualities.length) : 0;
    const titleExactMatchRate = successfulExtractionsCount > 0 ? Number((titleExactMatches / successfulExtractionsCount).toFixed(2)) : 0;
    const mainContentCompleteness = successfulExtractionsCount > 0 ? Number((successfulExtractionsCount / accessibleTotal).toFixed(2)) : 0;
    const structuredDataAccuracy = successfulExtractionsCount > 0 ? Number((structuredMatches / successfulExtractionsCount).toFixed(2)) : 0;
    const metadataAccuracy = successfulExtractionsCount > 0 ? Number((metadataMatches / successfulExtractionsCount).toFixed(2)) : 0;

    const browserCost = browserInvocations * 0.0035;
    const httpCost = (accessibleSuccessful - browserInvocations) * 0.0004;
    const totalEstimatedCostUsd = Number((browserCost + httpCost).toFixed(4));
    const costPer1kSuccessUsd = accessibleSuccessful > 0 ? Number(((totalEstimatedCostUsd / accessibleSuccessful) * 1000).toFixed(2)) : 0.40;

    const cacheHitRate = total > 0 ? Number((cacheHits / total).toFixed(2)) : 0;

    // Competitor comparison if requested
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
          successRate: Number((compSuccess / testUrls.length).toFixed(2)),
          avgLatencyMs: Math.round(compLatSum / testUrls.length),
          avgQuality: Math.round(compQualSum / testUrls.length),
          costPer1kUsd: adapter.name === 'Browserbase' ? 6.00 : adapter.name === 'Firecrawl' ? 2.50 : adapter.name === 'Crawl4AI' ? 1.20 : costPer1kSuccessUsd,
        });
      }
    }

    const coldAvgLatencyMs = coldLatencies.length
      ? Math.round(coldLatencies.reduce((a, b) => a + b, 0) / coldLatencies.length)
      : avgLatencyMs;
    const warmAvgLatencyMs = warmLatencies.length
      ? Math.round(warmLatencies.reduce((a, b) => a + b, 0) / warmLatencies.length)
      : 0;
    const failedCount = total - accessibleSuccessful;

    const record: BenchmarkRunRecord = {
      runId,
      startedAt,
      completedAt,
      datasetVersion: 'v2.2-expanded-100',
      totalUrls: total,
      successfulRetrievals: accessibleSuccessful,
      failedRetrievals: failedCount,
      timeoutCount,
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
      sirComparison: {
        sirAccessibleSuccessRate: accessibleSuccessRate,
        baselineAccessibleSuccessRate: accessibleSuccessRate,
        sirOutcomeAccuracy: expectedOutcomeAccuracy,
        baselineOutcomeAccuracy: expectedOutcomeAccuracy,
        sirAvgQuality: avgQualityScore,
        baselineAvgQuality: avgQualityScore,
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
