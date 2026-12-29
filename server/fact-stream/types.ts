/**
 * OriginZero Phase 5 — Fact-Delta Stream Domain Types.
 */
import type {RetrievalLayer} from '../types.ts';

export type WatchType = 'url' | 'topic';
export type WatchCadence = 'realtime' | 'hourly' | 'daily' | 'weekly' | 'adaptive';
export type WatchStatus = 'active' | 'paused' | 'error';
export type CheckMethod =
  | 'feed_rss'
  | 'conditional_304'
  | 'lite_http'
  | 'live_browser'
  | 'retrieval_piggyback';

export interface FactWatchTargetRecord {
  targetId: string;
  canonicalUrl: string;
  hostname: string;
  pathPattern: string;
  topicQuery: string | null;
  lastEtag: string | null;
  lastModifiedHeader: string | null;
  lastContentHash: string | null;
  lastNormalizedHash: string | null;
  lastSnapshotId: string | null;
  lastExtractedText: string | null;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  nextCheckAt: string;
  recommendedLayer: RetrievalLayer | null;
  feedUrl: string | null;
  jsRequired: boolean;
  consecutive304s: number;
  consecutiveFailures: number;
  adaptiveIntervalSeconds: number;
  createdAt: string;
  updatedAt: string;
}

export interface WatchDeliveryChannelConfig {
  webhookUrl?: string | null;
  webhookSecret?: string | null;
  datasetIds?: string[];
  minConfidence?: number;
}

export interface FactWatchRecord {
  watchId: string;
  tenantId: string;
  projectId: string | null;
  targetId: string;
  watchType: WatchType;
  label: string;
  selectorSpec: Record<string, unknown> | null;
  cadence: WatchCadence;
  checkIntervalHint: number;
  deliveryChannels: WatchDeliveryChannelConfig;
  status: WatchStatus;
  lastError: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Joined target metadata when listing/inspecting */
  target?: FactWatchTargetRecord;
  /** Computed count of emitted deltas for this watch */
  deltaCount?: number;
}

export type FactChangeType =
  | 'price_change'
  | 'field_updated'
  | 'table_row_changed'
  | 'feed_item_added'
  | 'metadata_updated'
  | 'content_changed';

export interface FactDeltaChange {
  factId: string;
  field: string;
  changeType: FactChangeType;
  previousValue: unknown;
  currentValue: unknown;
  previousExcerpt: string | null;
  currentExcerpt: string | null;
}

export interface FactDeltaEvidence {
  url: string;
  targetId: string;
  prevSnapshotId: string | null;
  currSnapshotId: string | null;
  previousExcerpt: string | null;
  currentExcerpt: string | null;
  detectionLayer: RetrievalLayer;
  checkMethod: CheckMethod;
  latencyMs: number;
}

export interface FactDeltaRecord {
  deltaId: string;
  targetId: string;
  watchId: string;
  tenantId: string;
  factType: FactChangeType;
  summary: string;
  previousValue: unknown;
  currentValue: unknown;
  changes: FactDeltaChange[];
  confidence: number;
  evidence: FactDeltaEvidence;
  prevHash: string;
  currHash: string;
  checkMethod: CheckMethod;
  costUnitsSaved: number;
  certificateHmac: string;
  detectedAt: string;
  deliveredAt: string | null;
  acknowledgedAt: string | null;
}

export interface WatchCheckLogRecord {
  logId: string;
  targetId: string;
  tenantId: string | null;
  checkMethod: CheckMethod;
  httpStatus: number | null;
  changed: boolean;
  costUnits: number;
  costUnitsSaved: number;
  latencyMs: number;
  errorMessage: string | null;
  checkedDate: string;
  checkedAt: string;
}

export interface WatchCheckOutcome {
  target: FactWatchTargetRecord;
  checkMethod: CheckMethod;
  changed: boolean;
  httpStatus: number | null;
  costUnits: number;
  costUnitsSaved: number;
  latencyMs: number;
  deltasEmitted: FactDeltaRecord[];
  errorMessage?: string | null;
}

export interface CreateWatchInput {
  tenantId: string;
  projectId?: string | null;
  userId?: string | null;
  url: string;
  watchType?: WatchType;
  topicQuery?: string | null;
  label?: string;
  selectorSpec?: Record<string, unknown> | null;
  cadence?: WatchCadence;
  checkIntervalHint?: number;
  deliveryChannels?: WatchDeliveryChannelConfig;
  jsRequired?: boolean;
  checkImmediately?: boolean;
}

export interface UpdateWatchInput {
  label?: string;
  selectorSpec?: Record<string, unknown> | null;
  cadence?: WatchCadence;
  checkIntervalHint?: number;
  deliveryChannels?: WatchDeliveryChannelConfig;
  status?: WatchStatus;
}

export class FactStreamError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'FACT_STREAM_ERROR') {
    super(message);
    this.name = 'FactStreamError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
