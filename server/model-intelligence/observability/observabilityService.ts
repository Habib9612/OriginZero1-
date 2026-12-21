/**
 * OriginZero Model Intelligence — Phase 8 Unified Observability Service.
 *
 * Bridges OpenTelemetry GenAI / OpenInference span recording with durable
 * SQLite / PostgreSQL trace & metric persistence while enforcing strict
 * tenant isolation, retention settings, and zero credential/PII leakage.
 */
import crypto from 'node:crypto';
import {SpanStatusCode} from '@opentelemetry/api';
import {tracer} from '../../observability/telemetry.ts';
import type {ObservabilityStore} from './observabilityStore.ts';
import {
  newCorrelationId,
  registerObservabilitySink,
  type TraceEmitPayload,
} from './telemetryHook.ts';
import type {
  ErrorCategory,
  ObservabilityMetricRecord,
  ObservabilitySettingsRecord,
  ObservabilitySpanRecord,
  ObservabilityTraceRecord,
  TraceOperationType,
  TraceStatus,
} from './types.ts';

export function classifyErrorCategory(err: unknown): ErrorCategory {
  if (!err) return 'none';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const code = typeof (err as any)?.code === 'string' ? String((err as any).code).toLowerCase() : '';

  if (code.includes('unauth') || code.includes('auth') || msg.includes('unauthorized')) return 'auth_error';
  if (code.includes('forbidden') || code.includes('denied') || code.includes('governance') || msg.includes('access denied')) {
    return 'permission_denied';
  }
  if (code.includes('rate_limit') || code.includes('daily_limit') || code.includes('concurrency') || msg.includes('429')) {
    return 'rate_limit';
  }
  if (code.includes('timeout') || msg.includes('timed out') || msg.includes('aborted')) return 'timeout';
  if (code.includes('connector')) return 'connector_error';
  if (code.includes('extract') || code.includes('parser')) return 'extraction_error';
  if (code.includes('embedding')) return 'embedding_error';
  if (code.includes('citation')) return 'citation_validation_failed';
  if (code.includes('provider') || code.includes('gateway') || msg.includes('502')) return 'upstream_provider_error';
  if (code.includes('invalid') || code.includes('validation')) return 'validation_error';
  return 'internal_error';
}

export class ObservabilityService {
  readonly store: ObservabilityStore;
  private readonly retentionCache = new Map<string, {days: number; expiresAt: number}>();

  constructor(options: {store: ObservabilityStore; registerAsGlobalSink?: boolean}) {
    this.store = options.store;
    if (options.registerAsGlobalSink) {
      registerObservabilitySink((payload) => this.recordTrace(payload));
    }
  }

  private async getRetentionDaysCached(tenantId: string): Promise<number> {
    const now = Date.now();
    const cached = this.retentionCache.get(tenantId);
    if (cached && cached.expiresAt > now) {
      return cached.days;
    }
    const settings = await this.store.getSettings(tenantId);
    this.retentionCache.set(tenantId, {
      days: settings.traceRetentionDays,
      expiresAt: now + 60_000,
    });
    return settings.traceRetentionDays;
  }

  async recordTrace(payload: TraceEmitPayload): Promise<ObservabilityTraceRecord> {
    const retentionDays = await this.getRetentionDaysCached(payload.tenantId);

    // Emit lightweight OTel span so standard OTel collectors see correlated AI pipeline spans
    const span = tracer.startSpan(`originzero.${payload.operationType}`, {
      attributes: {
        'gen_ai.system': payload.provider ?? 'originzero',
        'gen_ai.request.model': payload.modelName ?? 'none',
        'gen_ai.usage.input_tokens': payload.inputTokens ?? 0,
        'gen_ai.usage.output_tokens': payload.outputTokens ?? 0,
        'originzero.correlation_id': payload.correlationId ?? 'none',
        'originzero.operation_type': payload.operationType,
        'originzero.tenant_id': payload.tenantId,
      },
    });
    if (payload.status === 'error') {
      span.setStatus({code: SpanStatusCode.ERROR, message: payload.errorMessage ?? 'error'});
    } else {
      span.setStatus({code: SpanStatusCode.OK});
    }
    span.end();

    const trace = await this.store.insertTraceWithSpans({
      traceId: payload.traceId,
      correlationId: payload.correlationId || newCorrelationId(),
      tenantId: payload.tenantId,
      projectId: payload.projectId,
      actorType: payload.actorType,
      actorId: payload.actorId,
      operationType: payload.operationType,
      status: payload.status,
      errorCategory: payload.errorCategory ?? (payload.status === 'error' ? 'internal_error' : 'none'),
      errorMessage: payload.errorMessage ?? null,
      provider: payload.provider ?? null,
      modelName: payload.modelName ?? null,
      modelId: payload.modelId ?? null,
      retrievalStrategy: payload.retrievalStrategy ?? null,
      connectorId: payload.connectorId ?? null,
      spaceId: payload.spaceId ?? null,
      workspaceId: payload.workspaceId ?? null,
      datasetId: payload.datasetId ?? null,
      datasetVersionId: payload.datasetVersionId ?? null,
      evidenceRefs: payload.evidenceRefs ?? [],
      inputTokens: payload.inputTokens ?? 0,
      outputTokens: payload.outputTokens ?? 0,
      estimatedCostUsd: payload.estimatedCostUsd ?? null,
      costSource: payload.costSource ?? 'unknown',
      durationMs: payload.durationMs,
      metadata: payload.metadata ?? {},
      retentionDays,
      startedAt: payload.startedAt,
      completedAt: payload.completedAt,
      spans: payload.spans,
    });

    return trace;
  }

  async startAndExecuteTrace<T>(
    meta: {
      correlationId?: string;
      tenantId: string;
      projectId?: string | null;
      actorType?: string;
      actorId?: string;
      operationType: TraceOperationType;
      provider?: string | null;
      modelName?: string | null;
      modelId?: string | null;
      retrievalStrategy?: string | null;
      connectorId?: string | null;
      spaceId?: string | null;
      workspaceId?: string | null;
      datasetId?: string | null;
      datasetVersionId?: string | null;
      metadata?: Record<string, unknown>;
    },
    fn: (recorder: {
      traceId: string;
      correlationId: string;
      addSpan: (span: {
        spanName: string;
        operationStage: string;
        status: TraceStatus;
        durationMs: number;
        errorCategory?: ErrorCategory | null;
        errorMessage?: string | null;
        attributes?: Record<string, string | number | boolean | null>;
        startedAt: string;
        completedAt: string;
      }) => void;
      setOutcomeMeta: (extra: Partial<TraceEmitPayload>) => void;
    }) => Promise<T>
  ): Promise<T> {
    const startedAt = new Date().toISOString();
    const t0 = performance.now();
    const traceId = `tr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const correlationId = meta.correlationId || newCorrelationId();
    const spans: NonNullable<TraceEmitPayload['spans']> = [];
    let extraMeta: Partial<TraceEmitPayload> = {};

    try {
      const result = await fn({
        traceId,
        correlationId,
        addSpan: (s) => spans.push(s),
        setOutcomeMeta: (extra) => {
          extraMeta = {...extraMeta, ...extra};
        },
      });
      const completedAt = new Date().toISOString();
      await this.recordTrace({
        ...meta,
        ...extraMeta,
        traceId,
        correlationId,
        status: 'ok',
        errorCategory: 'none',
        durationMs: performance.now() - t0,
        startedAt,
        completedAt,
        spans,
      });
      return result;
    } catch (err) {
      const completedAt = new Date().toISOString();
      await this.recordTrace({
        ...meta,
        ...extraMeta,
        traceId,
        correlationId,
        status: 'error',
        errorCategory: classifyErrorCategory(err),
        errorMessage: err instanceof Error ? err.message : String(err),
        durationMs: performance.now() - t0,
        startedAt,
        completedAt,
        spans,
      });
      throw err;
    }
  }

  async listTraces(
    tenantId: string,
    filters: {
      projectId?: string | null;
      correlationId?: string;
      operationType?: TraceOperationType;
      status?: TraceStatus;
      provider?: string;
      connectorId?: string;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<{traces: ObservabilityTraceRecord[]; total: number}> {
    return this.store.listTraces(tenantId, filters);
  }

  async getTraceDetail(
    tenantId: string,
    traceId: string
  ): Promise<{trace: ObservabilityTraceRecord; spans: ObservabilitySpanRecord[]} | null> {
    const trace = await this.store.getTraceById(tenantId, traceId);
    if (!trace) return null;
    const spans = await this.store.listSpansForTrace(tenantId, traceId);
    return {trace, spans};
  }

  async getSettings(tenantId: string): Promise<ObservabilitySettingsRecord> {
    return this.store.getSettings(tenantId);
  }

  async updateSettings(input: {
    tenantId: string;
    traceRetentionDays?: number;
    metricRetentionDays?: number;
    storePromptPreviews?: boolean;
    notificationPreferences?: Partial<ObservabilitySettingsRecord['notificationPreferences']>;
    updatedByUserId?: string | null;
  }): Promise<ObservabilitySettingsRecord> {
    const updated = await this.store.upsertSettings(input);
    this.retentionCache.set(input.tenantId, {
      days: updated.traceRetentionDays,
      expiresAt: Date.now() + 60_000,
    });
    return updated;
  }

  async pruneExpiredTraces(tenantId: string, nowIso?: string): Promise<{deletedCount: number}> {
    const deletedCount = await this.store.pruneExpiredTraces(tenantId, nowIso);
    return {deletedCount};
  }

  async recordMetric(input: {
    tenantId: string;
    projectId?: string | null;
    metricName: string;
    metricType?: 'counter' | 'gauge' | 'histogram';
    value: number;
    dimensions?: Record<string, string>;
  }): Promise<ObservabilityMetricRecord> {
    return this.store.recordMetric(input);
  }

  async listMetrics(tenantId: string, metricName?: string, limit = 100): Promise<ObservabilityMetricRecord[]> {
    return this.store.listMetrics(tenantId, metricName, limit);
  }
}
