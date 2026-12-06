export type PolicyMode = 'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness';

export interface TraceStep {
  stage: string;
  outcome: 'hit' | 'pass' | 'escalate' | 'skipped' | 'error';
  durationMs: number;
  detail: string;
  qualityScore?: number;
}

export interface RetrievalResult {
  live: boolean;
  requestId?: string;
  traceId?: string;
  url: string;
  policy: PolicyMode;
  httpStatus: number;
  selectedTier: string;
  selectedLayer?: string;
  tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  cacheStatus?: 'HIT' | 'REVALIDATED_304' | 'MISS' | 'BYPASS';
  reason: string;
  latencyMs: number;
  estimatedCostPer1k: string;
  browserBaselineCostPer1k: string;
  savingsPct: number;
  qualityScore?: number;
  beforeEscalationQualityScore?: number;
  afterEscalationQualityScore?: number;
  fallbackUsed?: boolean;
  retryCount?: number;
  contentHash?: string;
  contentType: string;
  cacheControl: string;
  steps: TraceStep[];
  markdown: string;
  structuredJson: Record<string, unknown>;
}

export interface RouterPreset {
  id: string;
  label: string;
  url: string;
  expectedPath: string;
  fallbackBenchmark: Omit<RetrievalResult, 'policy'>;
}

export const POLICY_OPTIONS: Array<{id: PolicyMode; label: string; summary: string}> = [
  {
    id: 'balanced',
    label: 'Balanced',
    summary: 'Prefer feeds and direct HTTP; escalate to browser only on empty hydration shells.',
  },
  {
    id: 'lowest_cost',
    label: 'Lowest Cost',
    summary: 'Maximize edge cache and direct HTTP extraction; block headless browser escalation.',
  },
  {
    id: 'lowest_latency',
    label: 'Lowest Latency',
    summary: 'Serve warm edge cache immediately or race direct HTTP under 400 ms budget.',
  },
  {
    id: 'max_freshness',
    label: 'Max Freshness',
    summary: 'Bypass stale cache layers and validate origin payload directly before returning.',
  },
];

export const ROUTER_PRESETS: RouterPreset[] = [
  {
    id: 'wikipedia',
    label: 'Wikipedia Article',
    url: 'https://en.wikipedia.org/wiki/Web_crawler',
    expectedPath: 'Direct HTTP',
    fallbackBenchmark: {
      live: false,
      url: 'https://en.wikipedia.org/wiki/Web_crawler',
      httpStatus: 200,
      selectedTier: 'Direct HTTP + Semantic Parser',
      tierCode: 'tier_2_http',
      reason: 'Server-rendered HTML contains complete semantic content; Chromium skipped.',
      latencyMs: 138,
      estimatedCostPer1k: '$0.28',
      browserBaselineCostPer1k: '$2.85',
      savingsPct: 90,
      contentType: 'text/html; charset=utf-8',
      cacheControl: 's-maxage=1200, max-age=0',
      steps: [
        {
          stage: 'Policy & Edge Cache Lookup',
          outcome: 'pass',
          durationMs: 8,
          detail: 'Evaluated routing policy; cache key cold for requested URL.',
        },
        {
          stage: 'Direct HTTP & Readability Extraction',
          outcome: 'hit',
          durationMs: 130,
          detail: 'Extracted 2,840 readable words cleanly from static HTML + structured headings.',
        },
        {
          stage: 'Headless Browser Execution',
          outcome: 'skipped',
          durationMs: 0,
          detail: 'Skipped Chromium allocation — direct HTTP delivered complete semantic content.',
        },
      ],
      markdown:
        '# Web crawler\n\n> A Web crawler, sometimes called a spider or spiderbot, is an Internet bot that systematically browses the World Wide Web.\n\n## Overview\n\nSearch engines and AI retrieval pipelines use web crawling to index updated page structures, resolve canonical links, and extract machine-readable text without rendering full visual layouts.',
      structuredJson: {
        url: 'https://en.wikipedia.org/wiki/Web_crawler',
        status: 200,
        title: 'Web crawler - Wikipedia',
        selectedMethod: 'direct_http',
        requiresBrowser: false,
        wordCount: 2840,
        estimatedTokens: 3834,
      },
    },
  },
  {
    id: 'hn_api',
    label: 'Hacker News JSON',
    url: 'https://hacker-news.firebaseio.com/v0/topstories.json',
    expectedPath: 'Structured Feed',
    fallbackBenchmark: {
      live: false,
      url: 'https://hacker-news.firebaseio.com/v0/topstories.json',
      httpStatus: 200,
      selectedTier: 'Structured Feed & Direct JSON',
      tierCode: 'tier_1_feed',
      reason: 'Origin exposed application/json directly; bypassed HTML parsing and browser execution.',
      latencyMs: 64,
      estimatedCostPer1k: '$0.12',
      browserBaselineCostPer1k: '$2.85',
      savingsPct: 96,
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'no-cache',
      steps: [
        {
          stage: 'Policy & Edge Cache Lookup',
          outcome: 'pass',
          durationMs: 6,
          detail: 'Checked origin profile; JSON endpoint detected.',
        },
        {
          stage: 'Structured Feed & API Discovery',
          outcome: 'hit',
          durationMs: 58,
          detail: 'Detected native structured payload (application/json). Zero DOM parsing required.',
        },
        {
          stage: 'Headless Browser Execution',
          outcome: 'skipped',
          durationMs: 0,
          detail: 'Avoided browser launch entirely — structured source satisfied schema goals.',
        },
      ],
      markdown:
        '# Structured Payload Retrieved\n\nSource: `hacker-news.firebaseio.com`\n\n```json\n[\n  43182910,\n  43182441,\n  43181902,\n  43181120,\n  43180755\n]\n```',
      structuredJson: {
        url: 'https://hacker-news.firebaseio.com/v0/topstories.json',
        status: 200,
        selectedMethod: 'structured_feed',
        requiresBrowser: false,
        itemCount: 500,
      },
    },
  },
  {
    id: 'httpbin',
    label: 'HTTPBin HTML',
    url: 'https://httpbin.org/html',
    expectedPath: 'Direct HTTP',
    fallbackBenchmark: {
      live: false,
      url: 'https://httpbin.org/html',
      httpStatus: 200,
      selectedTier: 'Direct HTTP + Semantic Parser',
      tierCode: 'tier_2_http',
      reason: 'Clean HTML extracted in 112 ms without spinning up a headless browser.',
      latencyMs: 112,
      estimatedCostPer1k: '$0.28',
      browserBaselineCostPer1k: '$2.85',
      savingsPct: 90,
      contentType: 'text/html; charset=utf-8',
      cacheControl: 'none',
      steps: [
        {
          stage: 'Policy & Edge Cache Lookup',
          outcome: 'pass',
          durationMs: 7,
          detail: 'Cache miss on origin key; checking direct HTTP viability.',
        },
        {
          stage: 'Direct HTTP & Readability Extraction',
          outcome: 'hit',
          durationMs: 105,
          detail: 'Extracted 620 readable words cleanly from HTML.',
        },
        {
          stage: 'Headless Browser Execution',
          outcome: 'skipped',
          durationMs: 0,
          detail: 'Skipped Chromium allocation — direct HTTP delivered complete semantic content.',
        },
      ],
      markdown:
        '# Herman Melville - Moby-Dick\n\nAvailing himself of the mild, summer-cool weather that now reigned in these latitudes, and in preparation for the finely-balanced action of his boat...',
      structuredJson: {
        url: 'https://httpbin.org/html',
        status: 200,
        title: 'Herman Melville - Moby-Dick',
        selectedMethod: 'direct_http',
        requiresBrowser: false,
        wordCount: 620,
      },
    },
  },
  {
    id: 'spa_shell',
    label: 'Client-Side SPA',
    url: 'https://react.dev/reference/react',
    expectedPath: 'Browser Fallback',
    fallbackBenchmark: {
      live: false,
      url: 'https://react.dev/reference/react',
      httpStatus: 200,
      selectedTier: 'Managed Browser Fallback',
      tierCode: 'tier_3_browser',
      reason: 'Client-side hydration or interactive DOM state detected; escalated automatically under balanced policy.',
      latencyMs: 1420,
      estimatedCostPer1k: '$2.40',
      browserBaselineCostPer1k: '$2.85',
      savingsPct: 16,
      contentType: 'text/html; charset=utf-8',
      cacheControl: 'public, max-age=0, must-revalidate',
      steps: [
        {
          stage: 'Policy & Edge Cache Lookup',
          outcome: 'pass',
          durationMs: 8,
          detail: 'Cache miss on origin key; probing direct HTTP first.',
        },
        {
          stage: 'Direct HTTP & Readability Extraction',
          outcome: 'escalate',
          durationMs: 144,
          detail: 'Detected hydration markers requiring script execution for complete interactive tables.',
        },
        {
          stage: 'Managed Browser Fallback',
          outcome: 'hit',
          durationMs: 1268,
          detail: 'Executed lightweight Chromium context, waited for network idle, and serialized clean DOM to Markdown.',
        },
      ],
      markdown:
        '# React Reference Overview\n\n> Built-in React APIs let components manage state, effects, refs, and concurrent transitions.\n\n## Hooks\n\n- `useState` declares a state variable that you can update directly.\n- `useEffect` connects a component to an external system.\n- `useTransition` updates the state without blocking the UI.',
      structuredJson: {
        url: 'https://react.dev/reference/react',
        status: 200,
        title: 'React Reference Overview',
        selectedMethod: 'managed_browser_fallback',
        requiresBrowser: true,
        wordCount: 940,
      },
    },
  },
];

export const BOTTLENECKS = [
  {
    number: '01.',
    title: 'Unnecessary browser execution',
    description:
      'Many websites return complete content over plain HTTP requests, yet agent pipelines routinely spin up heavy headless Chromium instances for every URL.',
  },
  {
    number: '02.',
    title: 'Fragmented infrastructure',
    description:
      'Engineering teams stitch together HTTP clients, scraping libraries, browser pools, proxy rotators, caching layers, and custom extraction scripts.',
  },
  {
    number: '03.',
    title: 'Unpredictable reliability',
    description:
      'Every origin behaves differently. Some serve clean semantic HTML, others require JavaScript hydration, and many already expose structured feeds.',
  },
  {
    number: '04.',
    title: 'Cost and performance management',
    description:
      'Teams must manually trade off output fidelity, data freshness, tail latency, and infrastructure compute bills across every agent workflow.',
  },
  {
    number: '05.',
    title: 'Operational complexity',
    description:
      'Maintaining retry loops, fallback chains, DOM cleanup logic, and site-specific edge cases drains engineering time away from core agent reasoning.',
  },
];

export const STACK_COMPARISON = [
  {
    dimension: 'Default execution path',
    naive: 'Launches headless browser for every URL',
    originZero: 'Evaluates feed, cache, and HTTP before launching a browser',
  },
  {
    dimension: 'Integration surface',
    naive: 'HTTP client + Playwright pool + parser + Redis cache',
    originZero: 'Single retrieval endpoint with unified schema',
  },
  {
    dimension: 'Failure & fallback handling',
    naive: 'Custom retry scripts and brittle site-specific rules',
    originZero: 'Automatic tier escalation driven by origin signals',
  },
  {
    dimension: 'Cost governance',
    naive: 'Fixed high compute cost per request regardless of page type',
    originZero: 'Per-request policy controls for cost, latency, and freshness',
  },
];

export const ECONOMICS_ROWS = [
  {
    tier: 'Tier 1 · Structured Feed & Edge Cache',
    share: '32%',
    requests: '32,000',
    latency: '48 ms',
    unitCost: '$0.12 / 1k',
    monthlyTotal: '$3.84',
  },
  {
    tier: 'Tier 2 · Direct HTTP + Semantic Parser',
    share: '53%',
    requests: '53,000',
    latency: '145 ms',
    unitCost: '$0.28 / 1k',
    monthlyTotal: '$14.84',
  },
  {
    tier: 'Tier 3 · Managed Browser Fallback',
    share: '15%',
    requests: '15,000',
    latency: '1,420 ms',
    unitCost: '$2.40 / 1k',
    monthlyTotal: '$36.00',
  },
];
