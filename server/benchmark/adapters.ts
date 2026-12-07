export interface CompetitorAdapter {
  name: 'OriginZero' | 'Firecrawl' | 'Browserbase' | 'Crawl4AI';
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
      return {
        success: true,
        latencyMs,
        qualityScore: res.qualityScore ?? 80,
        layer: res.selectedLayer,
        costUsd: res.selectedLayer === 'live_browser' ? 0.0035 : 0.0004,
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - start);
      return {
        success: false,
        latencyMs,
        qualityScore: 0,
        layer: 'failed',
        costUsd: 0.0001,
        error: err instanceof Error ? err.message : 'Retrieval failed',
      };
    }
  }
}

export class SimulatedCompetitorAdapter implements CompetitorAdapter {
  name: 'Firecrawl' | 'Browserbase' | 'Crawl4AI';
  private baselineSuccessRate: number;
  private latencyMultiplier: number;
  private costPer1k: number;

  constructor(name: 'Firecrawl' | 'Browserbase' | 'Crawl4AI', profile: {successRate: number; latencyMultiplier: number; costPer1k: number}) {
    this.name = name;
    this.baselineSuccessRate = profile.successRate;
    this.latencyMultiplier = profile.latencyMultiplier;
    this.costPer1k = profile.costPer1k;
  }

  async retrieve(url: string) {
    const start = performance.now();
    // Simulate network delay
    await new Promise((r) => setTimeout(r, 150 + Math.random() * 250 * this.latencyMultiplier));
    const latencyMs = Math.round(performance.now() - start);
    const success = Math.random() < this.baselineSuccessRate;

    return {
      success,
      latencyMs,
      qualityScore: success ? 75 + Math.round(Math.random() * 20) : 0,
      layer: this.name === 'Browserbase' ? 'live_browser' : 'lite_http',
      costUsd: this.costPer1k / 1000,
      error: success ? undefined : `${this.name} extraction timeout or block`,
    };
  }
}

export function getCompetitorAdapters(engine: any): CompetitorAdapter[] {
  return [
    new OriginZeroAdapter(engine),
    new SimulatedCompetitorAdapter('Firecrawl', {successRate: 0.91, latencyMultiplier: 1.2, costPer1k: 2.50}),
    new SimulatedCompetitorAdapter('Browserbase', {successRate: 0.94, latencyMultiplier: 1.8, costPer1k: 6.00}),
    new SimulatedCompetitorAdapter('Crawl4AI', {successRate: 0.88, latencyMultiplier: 1.1, costPer1k: 1.20}),
  ];
}
