import {SpanStatusCode, trace, type Span} from '@opentelemetry/api';
import {BasicTracerProvider} from '@opentelemetry/sdk-trace-base';
import {getDatabase} from '../db/index.ts';
import {redactUrl} from '../security/ssrf.ts';
import type {RetrievalLayer} from '../types.ts';
import {estimateRetrievalCost} from '../billing/costUnits.ts';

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

  return `${lines.join('\n')}\n`;
}

export function reportServerError(
  event: string,
  err: unknown,
  context: Record<string, string | number | boolean | undefined> = {}
): void {
  const message = err instanceof Error ? err.message : String(err);
  logStructured('error', event, {...context, error: message});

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

