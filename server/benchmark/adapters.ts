export interface CompetitorAdapter {
  name: 'OriginZero' | 'Firecrawl' | 'Browserbase' | 'Crawl4AI';
  readonly configured: boolean;
  retrieve(url: string): Promise<{
    success: boolean;
    latencyMs: number;
    qualityScore: number;
    layer: string;
    costUsd: number;
    error?: string;
  }>;
}

export class OriginZeroAdapter implements CompetitorAdapter {
  name = 'OriginZero' as const;
  readonly configured = true;
  private engine: any;

  constructor(engine: any) {
    this.engine = engine;
  }

  async retrieve(url: string) {
    const start = performance.now();
    try {
      const res = await this.engine.retrieve({
        tenantId: 'tenant:benchmark',
        tenantConcurrencyLimit: 12,
        url,
        policy: 'balanced',
        bypassCache: false,
        allowBrowser: true,
      });
      const latencyMs = Math.round(performance.now() - start);
      const isHttpOk = (res.httpStatus >= 200 && res.httpStatus < 300) || res.httpStatus === 304;
      const success = isHttpOk && res.decision?.resultStatus === 'success';
      return {
        success,
        latencyMs,
        qualityScore: res.qualityScore ?? 0,
        layer: success ? res.selectedLayer : 'failed',
        costUsd: res.selectedLayer === 'live_browser' ? 0.0024 : res.tierCode === 'tier_1_feed' ? 0.00012 : 0.00028,
        ...(success ? {} : {error: res.reason || `HTTP ${res.httpStatus}`}),
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - start);
      return {
        success: false,
        latencyMs,
        qualityScore: 0,
        layer: 'failed',
        costUsd: 0,
        error: err instanceof Error ? err.message : 'Retrieval failed',
      };
    }
  }
}

/**
 * Returns only real, configured adapters. Simulated/Math.random() competitor adapters
 * were intentionally removed in Phase 2.4 so benchmarks never emit fabricated numbers.
 */
export function getCompetitorAdapters(engine: any): CompetitorAdapter[] {
  return [new OriginZeroAdapter(engine)];
}
