/**
 * OriginZero Model Intelligence — Phase 8 Correlation Context & Non-Blocking Telemetry Hook.
 *
 * Uses AsyncLocalStorage to propagate `correlationId` and `parentTraceId` across
 * async boundaries (Connector -> Vault -> Extraction -> Indexing -> Retrieval -> Workspace -> BYOM)
 * without forcing signature changes across existing internal helpers.
 */
import {AsyncLocalStorage} from 'node:async_hooks';
import crypto from 'node:crypto';
import type {
  CostSource,
  ErrorCategory,
  TraceOperationType,
  TraceStatus,
} from './types.ts';

export interface CorrelationContext {
  correlationId: string;
  traceId?: string;
  parentSpanId?: string;
  tenantId?: string;
  projectId?: string | null;
}

export interface TraceEmitPayload {
  correlationId?: string;
  traceId?: string;
  tenantId: string;
  projectId?: string | null;
  actorType?: string;
  actorId?: string;
  operationType: TraceOperationType;
  status: TraceStatus;
  errorCategory?: ErrorCategory | null;
  errorMessage?: string | null;
  provider?: string | null;
  modelName?: string | null;
  modelId?: string | null;
  retrievalStrategy?: string | null;
  connectorId?: string | null;
  spaceId?: string | null;
  workspaceId?: string | null;
  datasetId?: string | null;
  datasetVersionId?: string | null;
  evidenceRefs?: string[];
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number | null;
  costSource?: CostSource;
  durationMs: number;
  metadata?: Record<string, unknown>;
  startedAt: string;
  completedAt: string;
  spans?: Array<{
    spanName: string;
    operationStage: string;
    status: TraceStatus;
    errorCategory?: ErrorCategory | null;
    errorMessage?: string | null;
    durationMs: number;
    attributes?: Record<string, string | number | boolean | null>;
    startedAt: string;
    completedAt: string;
  }>;
}

export type TelemetrySink = (payload: TraceEmitPayload) => Promise<unknown> | unknown;
export type MonitoringEventHook = (input: {
  tenantId: string;
  eventType: 'on_source_update' | 'on_model_change' | 'on_prompt_change' | 'on_retrieval_change';
  resourceId?: string | null;
}) => Promise<unknown> | unknown;

const correlationStorage = new AsyncLocalStorage<CorrelationContext>();

let activeSink: TelemetrySink | null = null;
let activeMonitoringHook: MonitoringEventHook | null = null;

export function registerObservabilitySink(sink: TelemetrySink | null): void {
  activeSink = sink;
}

export function registerMonitoringEventHook(hook: MonitoringEventHook | null): void {
  activeMonitoringHook = hook;
}

export function getActiveCorrelation(): CorrelationContext | undefined {
  return correlationStorage.getStore();
}

export function newCorrelationId(): string {
  return `corr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function runWithCorrelation<T>(
  ctx: Partial<CorrelationContext>,
  fn: () => T
): T {
  const parent = correlationStorage.getStore();
  const merged: CorrelationContext = {
    correlationId: ctx.correlationId || parent?.correlationId || newCorrelationId(),
    traceId: ctx.traceId ?? parent?.traceId,
    parentSpanId: ctx.parentSpanId ?? parent?.parentSpanId,
    tenantId: ctx.tenantId ?? parent?.tenantId,
    projectId: ctx.projectId !== undefined ? ctx.projectId : parent?.projectId,
  };
  return correlationStorage.run(merged, fn);
}

export async function emitObservedTrace(payload: TraceEmitPayload): Promise<void> {
  if (!activeSink) return;
  try {
    const active = getActiveCorrelation();
    const enriched: TraceEmitPayload = {
      ...payload,
      correlationId: payload.correlationId || active?.correlationId || newCorrelationId(),
    };
    await activeSink(enriched);
  } catch {
    // Telemetry emission must never crash or fail primary business operations
  }
}

export async function notifyMonitoringEvent(input: {
  tenantId: string;
  eventType: 'on_source_update' | 'on_model_change' | 'on_prompt_change' | 'on_retrieval_change';
  resourceId?: string | null;
}): Promise<void> {
  if (!activeMonitoringHook) return;
  try {
    await activeMonitoringHook(input);
  } catch {
    // Event-driven monitoring triggers are best-effort and non-blocking
  }
}
