import {SpanStatusCode, trace, type Span} from '@opentelemetry/api';
import {BasicTracerProvider} from '@opentelemetry/sdk-trace-base';
import {getDatabase} from '../db/index.ts';
import {redactUrl} from '../security/ssrf.ts';
import type {RetrievalLayer} from '../types.ts';
import {estimateRetrievalCost} from '../billing/costUnits.ts';
import {captureSentryException, scrubPiiAndSecrets} from './sentry.ts';

const provider = new BasicTracerProvider();
trace.setGlobalTracerProvider(provider);

export const tracer = trace.getTracer('originzero-backend', '2.0.0');

export interface RecordedRetrievalMetric {
  requestId: string;
  traceId: string;
  tenantId: string;
  projectId?: string | null;
  apiKeyId?: string | null;
  hostname: string;
  url?: string | null;
  policy?: string | null;
  httpStatus?: number | null;
  resultStatus?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  layer: RetrievalLayer;
  cacheStatus: string;
  latencyMs: number;
  qualityScore: number;
  retryCount: number;
  browserExecuted: boolean;
  failed: boolean;
  timestamp: string;
  /** Optional override; otherwise derived from layer + failed */
  costUnits?: number;
  estimatedCostPer1k?: string;
  stepsJson?: string | null;
  decisionJson?: string | null;
  markdownPreview?: string | null;
  contentType?: string | null;
}

class TelemetryStore {
  private requestsTotal = 0;
  private cacheHitsTotal = 0;
  private cacheRevalidations304Total = 0;
  private extractionFailuresTotal = 0;
  private browserExecutionsTotal = 0;
  private retriesTotal = 0;
  private latencySumMs = 0;
  private readonly layerCounts: Record<RetrievalLayer, number> = {
    ghost_cache: 0,
    ghost_revalidated: 0,
    lite_feed: 0,
    lite_http: 0,
    edge_feed_upgrade: 0,
    live_browser: 0,
  };
  private readonly recentEvents: RecordedRetrievalMetric[] = [];
  private readonly latenciesMs: number[] = [];
  private factStreamDeltasTotal = 0;
  private factStream304ShortcircuitsTotal = 0;
  private factStreamCostUnitsSavedTotal = 0;
  private reflexHitsTotal = 0;
  private reflexLookupsTotal = 0;
  private readonly httpStatusEvents: Array<{ts: number; status: number}> = [];
  private readonly guardTriggerEvents: Array<{ts: number; guard: string}> = [];
  private readonly factStreamChecksByMethod: Record<string, number> = {
    feed_rss: 0,
    conditional_304: 0,
    lite_http: 0,
    live_browser: 0,
    retrieval_piggyback: 0,
  };

  private applyInMemoryMetrics(event: RecordedRetrievalMetric): {costUnits: number; estimatedCostPer1k: string} {
    this.requestsTotal += 1;
    this.latencySumMs += event.latencyMs;
    this.retriesTotal += event.retryCount;

    const estimated =
      event.costUnits !== undefined && event.estimatedCostPer1k !== undefined
        ? {costUnits: event.costUnits, estimatedCostPer1k: event.estimatedCostPer1k}
        : estimateRetrievalCost(event.layer, event.failed);

    if (event.cacheStatus === 'HIT') this.cacheHitsTotal += 1;
    if (event.cacheStatus === 'REVALIDATED_304') this.cacheRevalidations304Total += 1;
    if (event.browserExecuted) this.browserExecutionsTotal += 1;
    if (event.failed) this.extractionFailuresTotal += 1;
    this.layerCounts[event.layer] = (this.layerCounts[event.layer] || 0) + 1;

    this.latenciesMs.push(event.latencyMs);
    if (this.latenciesMs.length > 500) {
      this.latenciesMs.shift();
    }

    this.recentEvents.push(event);
    if (this.recentEvents.length > 50) {
      this.recentEvents.shift();
    }
    return estimated;
  }

  recordRetrieval(event: RecordedRetrievalMetric): void {
    const estimated = this.applyInMemoryMetrics(event);
    try {
      const maybePromise = getDatabase().saveRetrievalHistory({
        ...event,
        costUnits: estimated.costUnits,
        estimatedCostPer1k: estimated.estimatedCostPer1k,
      });
      if (maybePromise instanceof Promise) {
        void maybePromise.catch((err) => {
          logStructured('warn', 'retrieval_history_persist_failed', {
            requestId: event.requestId,
            error: err instanceof Error ? err.message : 'Unknown DB error',
          });
        });
      }
    } catch (err) {
      logStructured('warn', 'retrieval_history_persist_failed', {
        requestId: event.requestId,
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
    }
  }

  async recordRetrievalAsync(event: RecordedRetrievalMetric): Promise<void> {
    const estimated = this.applyInMemoryMetrics(event);
    try {
      await getDatabase().saveRetrievalHistory({
        ...event,
        costUnits: estimated.costUnits,
        estimatedCostPer1k: estimated.estimatedCostPer1k,
      });
    } catch (err) {
      logStructured('warn', 'retrieval_history_persist_failed', {
        requestId: event.requestId,
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
    }
  }

  recordRetry(): void {
    this.retriesTotal += 1;
  }

  recordExtractionFailure(): void {
    this.extractionFailuresTotal += 1;
  }

  recordShadowCheck(input: {verifiedCheaper: boolean; latencyMs: number}): void {
    void input;
  }

  recordReflexLookup(hit: boolean): void {
    this.reflexLookupsTotal += 1;
    if (hit) this.reflexHitsTotal += 1;
  }

  recordHttpResponse(status: number, ts = Date.now()): void {
    this.httpStatusEvents.push({ts, status});
    const cutoff = ts - 24 * 60 * 60 * 1000;
    while (this.httpStatusEvents.length > 0 && this.httpStatusEvents[0].ts < cutoff) {
      this.httpStatusEvents.shift();
    }
    if (this.httpStatusEvents.length > 25_000) {
      this.httpStatusEvents.splice(0, this.httpStatusEvents.length - 25_000);
    }
  }

  recordGuardTrigger(guard: string, ts = Date.now()): void {
    this.guardTriggerEvents.push({ts, guard: guard.slice(0, 64)});
    const cutoff = ts - 24 * 60 * 60 * 1000;
    while (this.guardTriggerEvents.length > 0 && this.guardTriggerEvents[0].ts < cutoff) {
      this.guardTriggerEvents.shift();
    }
    if (this.guardTriggerEvents.length > 10_000) {
      this.guardTriggerEvents.splice(0, this.guardTriggerEvents.length - 10_000);
    }
  }

  getErrorBudgetSnapshot(nowMs = Date.now()) {
    const buildWindow = (windowMs: number) => {
      const since = nowMs - windowMs;
      let totalRequests = 0;
      let status5xx = 0;
      let status4xx = 0;
      for (const e of this.httpStatusEvents) {
        if (e.ts < since) continue;
        totalRequests += 1;
        if (e.status >= 500) status5xx += 1;
        else if (e.status >= 400) status4xx += 1;
      }
      const guardTriggers: Record<string, number> = {};
      let totalGuardTriggers = 0;
      for (const g of this.guardTriggerEvents) {
        if (g.ts < since) continue;
        guardTriggers[g.guard] = (guardTriggers[g.guard] ?? 0) + 1;
        totalGuardTriggers += 1;
      }
      return {
        totalRequests,
        status5xx,
        status4xx,
        error5xxRatePct:
          totalRequests > 0 ? Math.round((status5xx / totalRequests) * 10_000) / 100 : 0,
        totalGuardTriggers,
        guardTriggers,
      };
    };

    const topErrorsMap = new Map<string, number>();
    for (const ev of this.recentEvents) {
      if (!ev.failed) continue;
      const key = ev.errorCode || 'UNKNOWN_ERROR';
      topErrorsMap.set(key, (topErrorsMap.get(key) ?? 0) + 1);
    }
    const topErrors = [...topErrorsMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([code, count]) => ({code, count}));

    return {
      generatedAt: new Date(nowMs).toISOString(),
      windows: {
        '1h': buildWindow(60 * 60 * 1000),
        '24h': buildWindow(24 * 60 * 60 * 1000),
      },
      topErrors,
    };
  }

  recordFactStreamCheck(input: {
    method: string;
    deltasEmitted?: number;
    costUnitsSaved?: number;
  }): void {
    const safeMethod = input.method || 'lite_http';
    this.factStreamChecksByMethod[safeMethod] = (this.factStreamChecksByMethod[safeMethod] ?? 0) + 1;
    if (safeMethod === 'conditional_304') {
      this.factStream304ShortcircuitsTotal += 1;
    }
    if (input.deltasEmitted && input.deltasEmitted > 0) {
      this.factStreamDeltasTotal += input.deltasEmitted;
    }
    if (input.costUnitsSaved && input.costUnitsSaved > 0) {
      this.factStreamCostUnitsSavedTotal =
        Math.round((this.factStreamCostUnitsSavedTotal + input.costUnitsSaved) * 100) / 100;
    }
  }

  getSummary(tenantId?: string) {
    const sorted = [...this.latenciesMs].sort((a, b) => a - b);
    const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : 0;
    const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
    const recent = tenantId
      ? this.recentEvents.filter((e) => e.tenantId === tenantId).slice(-15)
      : this.recentEvents.slice(-15);

    return {
      requestsTotal: this.requestsTotal,
      cacheHitsTotal: this.cacheHitsTotal,
      cacheRevalidations304Total: this.cacheRevalidations304Total,
      extractionFailuresTotal: this.extractionFailuresTotal,
      browserExecutionsTotal: this.browserExecutionsTotal,
      retriesTotal: this.retriesTotal,
      avgLatencyMs: this.requestsTotal ? Math.round(this.latencySumMs / this.requestsTotal) : 0,
      p50LatencyMs: p50,
      p95LatencyMs: p95,
      layerSelections: {...this.layerCounts},
      reflex: {
        lookupsTotal: this.reflexLookupsTotal,
        hitsTotal: this.reflexHitsTotal,
        hitRatePct:
          this.reflexLookupsTotal > 0
            ? Math.round((this.reflexHitsTotal / this.reflexLookupsTotal) * 1000) / 10
            : 0,
      },
      factStream: {
        checksByMethod: {...this.factStreamChecksByMethod},
        deltasTotal: this.factStreamDeltasTotal,
        shortcircuits304Total: this.factStream304ShortcircuitsTotal,
        costUnitsSavedTotal: this.factStreamCostUnitsSavedTotal,
      },
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      recentRetrievals: recent.map((e) => ({
        requestId: e.requestId,
        traceId: e.traceId,
        hostname: e.hostname,
        layer: e.layer,
        cacheStatus: e.cacheStatus,
        latencyMs: e.latencyMs,
        qualityScore: e.qualityScore,
        retryCount: e.retryCount,
        browserExecuted: e.browserExecuted,
        timestamp: e.timestamp,
      })),
    };
  }
}

export const telemetryStore = new TelemetryStore();

export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>
): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    for (const [k, v] of Object.entries(attributes)) {
      const safeValue =
        typeof v === 'string' && (k.includes('url') || v.startsWith('http')) ? redactUrl(v) : v;
      span.setAttribute(k, safeValue);
    }
    try {
      const result = await fn(span);
      span.setStatus({code: SpanStatusCode.OK});
      return result;
    } catch (err) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : 'Span error',
      });
      throw err;
    } finally {
      span.end();
    }
  });
}

export function logStructured(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, string | number | boolean | undefined>
): void {
  const sanitized: Record<string, string | number | boolean> = {
    ts: new Date().toISOString(),
    level,
    event,
  };
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (/key|token|secret|cookie|auth|password/i.test(k)) {
      sanitized[k] = '[REDACTED]';
    } else if (typeof v === 'string' && k.toLowerCase().includes('url')) {
      sanitized[k] = redactUrl(v);
    } else {
      sanitized[k] = v;
    }
  }
  const line = JSON.stringify(sanitized);
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

export interface IngestionQueueMetricsSnapshot {
  enabled: boolean;
  counts: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
    delayed: number;
  } | null;
}

const INGESTION_QUEUE_STATES = ['waiting', 'active', 'completed', 'failed', 'delayed'] as const;

let ingestionQueueMetricsProvider: (() => IngestionQueueMetricsSnapshot) | null = null;

/**
 * Registers a synchronous snapshot provider so formatPrometheusMetrics() stays
 * synchronous while reflecting live BullMQ queue counts (maintained via
 * QueueEvents / job-transition hooks or explicit refreshes).
 */
export function setIngestionQueueMetricsProvider(
  provider: (() => IngestionQueueMetricsSnapshot) | null
): void {
  ingestionQueueMetricsProvider = provider;
}

export function formatPrometheusMetrics(): string {
  const s = telemetryStore.getSummary();
  const lines: string[] = [
    '# HELP originzero_requests_total Total retrieval requests processed since boot.',
    '# TYPE originzero_requests_total counter',
    `originzero_requests_total ${s.requestsTotal}`,
    '# HELP originzero_cache_hits_total Total GHOST cache hits.',
    '# TYPE originzero_cache_hits_total counter',
    `originzero_cache_hits_total ${s.cacheHitsTotal}`,
    '# HELP originzero_cache_revalidations_304_total Total conditional HTTP 304 revalidations.',
    '# TYPE originzero_cache_revalidations_304_total counter',
    `originzero_cache_revalidations_304_total ${s.cacheRevalidations304Total}`,
    '# HELP originzero_extraction_failures_total Total failed retrievals or extractions.',
    '# TYPE originzero_extraction_failures_total counter',
    `originzero_extraction_failures_total ${s.extractionFailuresTotal}`,
    '# HELP originzero_browser_executions_total Total LIVE browser executions.',
    '# TYPE originzero_browser_executions_total counter',
    `originzero_browser_executions_total ${s.browserExecutionsTotal}`,
    '# HELP originzero_retries_total Total retry attempts.',
    '# TYPE originzero_retries_total counter',
    `originzero_retries_total ${s.retriesTotal}`,
    '# HELP originzero_latency_avg_ms Average retrieval latency in milliseconds.',
    '# TYPE originzero_latency_avg_ms gauge',
    `originzero_latency_avg_ms ${s.avgLatencyMs}`,
    '# HELP originzero_latency_p50_ms Recent p50 retrieval latency in milliseconds.',
    '# TYPE originzero_latency_p50_ms gauge',
    `originzero_latency_p50_ms ${s.p50LatencyMs}`,
    '# HELP originzero_latency_p95_ms Recent p95 retrieval latency in milliseconds.',
    '# TYPE originzero_latency_p95_ms gauge',
    `originzero_latency_p95_ms ${s.p95LatencyMs}`,
    '# HELP originzero_process_memory_rss_bytes Resident set size of the Node.js process in bytes.',
    '# TYPE originzero_process_memory_rss_bytes gauge',
    `originzero_process_memory_rss_bytes ${process.memoryUsage().rss}`,
    '# HELP originzero_process_uptime_seconds Process uptime in seconds.',
    '# TYPE originzero_process_uptime_seconds gauge',
    `originzero_process_uptime_seconds ${Math.floor(process.uptime())}`,
    '# HELP originzero_layer_requests_total Total requests handled per retrieval layer.',
    '# TYPE originzero_layer_requests_total counter',
  ];
  for (const [layer, count] of Object.entries(s.layerSelections)) {
    const safeLayer = layer.replace(/[^a-z0-9_]/gi, '_');
    lines.push(`originzero_layer_requests_total{layer="${safeLayer}"} ${count}`);
  }

  const queueSnapshot = ingestionQueueMetricsProvider
    ? ingestionQueueMetricsProvider()
    : {enabled: false, counts: null};
  lines.push(
    '# HELP oz_ingestion_queue_enabled Whether the async ingestion queue is enabled and active (1 or 0).',
    '# TYPE oz_ingestion_queue_enabled gauge',
    `oz_ingestion_queue_enabled ${queueSnapshot.enabled ? 1 : 0}`
  );
  if (queueSnapshot.enabled && queueSnapshot.counts) {
    lines.push(
      '# HELP oz_ingestion_queue_jobs Number of jobs in the async ingestion queue by state.',
      '# TYPE oz_ingestion_queue_jobs gauge'
    );
    for (const state of INGESTION_QUEUE_STATES) {
      const value = Math.max(0, Math.trunc(Number(queueSnapshot.counts[state] ?? 0) || 0));
      lines.push(`oz_ingestion_queue_jobs{state="${state}"} ${value}`);
    }
  }

  lines.push(
    '# HELP originzero_fact_stream_checks_total Total Fact-Delta Stream watch checks by method.',
    '# TYPE originzero_fact_stream_checks_total counter'
  );
  for (const [method, count] of Object.entries(s.factStream.checksByMethod)) {
    const safeMethod = method.replace(/[^a-z0-9_]/gi, '_');
    lines.push(`originzero_fact_stream_checks_total{method="${safeMethod}"} ${count}`);
  }
  lines.push(
    '# HELP originzero_fact_stream_deltas_total Total Fact-Delta emissions.',
    '# TYPE originzero_fact_stream_deltas_total counter',
    `originzero_fact_stream_deltas_total ${s.factStream.deltasTotal}`,
    '# HELP originzero_fact_stream_304_shortcircuits_total Total watch checks short-circuited by HTTP 304.',
    '# TYPE originzero_fact_stream_304_shortcircuits_total counter',
    `originzero_fact_stream_304_shortcircuits_total ${s.factStream.shortcircuits304Total}`,
    '# HELP originzero_fact_stream_cost_units_saved_total Cumulative cost units saved by cheap watch tiers.',
    '# TYPE originzero_fact_stream_cost_units_saved_total counter',
    `originzero_fact_stream_cost_units_saved_total ${s.factStream.costUnitsSavedTotal}`
  );

  return `${lines.join('\n')}\n`;
}

export function reportServerError(
  event: string,
  err: unknown,
  context: Record<string, string | number | boolean | undefined> = {}
): void {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = scrubPiiAndSecrets(rawMessage);
  logStructured('error', event, {...context, error: message});
  captureSentryException(err, {
    event,
    path: typeof context.path === 'string' ? context.path : undefined,
    method: typeof context.method === 'string' ? context.method : undefined,
    requestId: typeof context.requestId === 'string' ? context.requestId : undefined,
    tags: context,
  });

  const webhookRaw = process.env.ERROR_REPORTING_WEBHOOK_URL?.trim();
  if (!webhookRaw) return;
  let parsed: URL;
  try {
    parsed = new URL(webhookRaw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
  } catch {
    return;
  }
  const safeContext: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(context)) {
    if (v === undefined) continue;
    if (/key|token|secret|cookie|auth|password/i.test(k)) {
      safeContext[k] = '[REDACTED]';
    } else if (typeof v === 'string' && k.toLowerCase().includes('url')) {
      safeContext[k] = redactUrl(v);
    } else {
      safeContext[k] = v;
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  timer.unref?.();
  void fetch(parsed.toString(), {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      service: 'originzero',
      ts: new Date().toISOString(),
      event,
      error: message.slice(0, 500),
      context: safeContext,
    }),
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));
}

