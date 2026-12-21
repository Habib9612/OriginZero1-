/**
 * OriginZero Temporal Intelligence — shared contracts.
 *
 * Keeps historical snapshots immutable, deterministic, tenant-isolated,
 * and backed by reproducible content hashes and text evidence.
 */

export const TEMPORAL_EXTRACTION_VERSION = 'temporal-v1.0.0';

export const DEFAULT_MAX_NORMALIZED_BYTES = 512 * 1024; // 512 KB
export const DEFAULT_MAX_EXTRACTED_BYTES = 512 * 1024; // 512 KB
export const DEFAULT_MAX_RAW_HTML_BYTES = 1024 * 1024; // 1 MB (optional archival)
export const DEFAULT_MONITOR_INTERVAL_SEC = 3600; // 1 hour
export const MIN_MONITOR_INTERVAL_SEC_PROD = 300; // 5 minutes floor in production
export const MIN_MONITOR_INTERVAL_SEC_TEST = 1; // deterministic test floor
export const MAX_MONITOR_INTERVAL_SEC = 30 * 86_400; // 30 days
export const DEFAULT_RETENTION_DAYS = 90;
export const DEFAULT_MAX_SNAPSHOTS_PER_URL = 200;

export type TemporalChangeType =
  | 'content_added'
  | 'content_removed'
  | 'paragraph_modified'
  | 'title_changed'
  | 'metadata_changed'
  | 'structured_data_changed'
  | 'pricing_changed'
  | 'feature_changed'
  | 'insignificant';

export type TemporalSeverity =
  | 'critical'
  | 'high'
  | 'medium'
  | 'low'
  | 'insignificant';

export type TemporalDetectionMethod =
  | 'deterministic_diff'
  | 'deterministic_title'
  | 'deterministic_metadata'
  | 'deterministic_structured_data'
  | 'deterministic_pricing'
  | 'deterministic_feature'
  | 'deterministic_normalizer';

export interface TemporalMetadata {
  description?: string | null;
  author?: string | null;
  canonicalUrl?: string | null;
  language?: string | null;
  publishedTime?: string | null;
  modifiedTime?: string | null;
  siteName?: string | null;
  keywords?: string[] | null;
  structuredDataTypes?: string[];
  structuredDataDigest?: string | null;
  prices?: ExtractedPrice[];
  features?: string[];
  truncated?: boolean;
  originalBytes?: number;
  rawHtmlArchived?: boolean;
  [key: string]: unknown;
}

export interface ExtractedPrice {
  raw: string;
  currency: string;
  amount: number;
  period: string | null;
  context: string;
}

export interface TemporalSnapshotSummary {
  snapshotId: string;
  tenantId: string;
  projectId: string | null;
  canonicalUrl: string;
  originalUrl: string;
  capturedAt: string;
  title: string;
  contentHash: string;
  normalizedHash: string;
  retrievalStrategy: string;
  qualityScore: number;
  httpStatus: number | null;
  sourceLastModified: string | null;
  sourceEtag: string | null;
  extractionVersion: string;
  storageLocation: string;
  byteSize: number;
  compressedBytes: number;
  deduplicated: boolean;
  truncated: boolean;
  hasRawHtml: boolean;
  metadata: TemporalMetadata;
}

export interface TemporalSnapshot extends TemporalSnapshotSummary {
  extractedContent: string;
  normalizedContent: string;
  rawHtml?: string | null;
}

export interface TemporalChangeEvidence {
  previousSnapshotId: string;
  currentSnapshotId: string;
  previousContentHash: string;
  currentContentHash: string;
  previousText: string;
  currentText: string;
  detectionMethod: TemporalDetectionMethod;
  detectedAt: string;
  reproducibleFromSnapshots: true;
  field?: string;
}

export interface TemporalChangeRecord {
  changeId: string;
  tenantId: string;
  projectId: string | null;
  monitorId: string | null;
  canonicalUrl: string;
  previousSnapshotId: string;
  currentSnapshotId: string;
  changeType: TemporalChangeType;
  severity: TemporalSeverity;
  summary: string;
  firstObservedAt: string;
  lastObservedUnchangedAt: string | null;
  estimatedIntervalEarliest: string | null;
  estimatedIntervalLatest: string;
  similarityScore: number | null;
  evidence: TemporalChangeEvidence;
  detectedAt: string;
}

export interface TemporalObservationWindow {
  firstObservedAt: string;
  lastObservedUnchangedAt: string | null;
  estimatedChangeInterval: {
    earliestPossibleAt: string | null;
    latestObservedAt: string;
    exactTimestampKnown: false;
    note: string;
  };
}

export interface TemporalPassageDiff {
  kind: 'added' | 'removed' | 'modified';
  previousIndex: number | null;
  currentIndex: number | null;
  previousText: string;
  currentText: string;
}

export interface TemporalMetadataDiff {
  field: string;
  previousValue: string | null;
  currentValue: string | null;
}

export interface TemporalComparisonResult {
  canonicalUrl: string;
  previousSnapshot: TemporalSnapshotSummary;
  currentSnapshot: TemporalSnapshotSummary;
  identical: boolean;
  insignificantOnly: boolean;
  overallSeverity: TemporalSeverity;
  similarityScore: number;
  observationWindow: TemporalObservationWindow;
  addedPassages: TemporalPassageDiff[];
  removedPassages: TemporalPassageDiff[];
  modifiedPassages: TemporalPassageDiff[];
  metadataDifferences: TemporalMetadataDiff[];
  pricingChanges: Array<{
    kind: 'added' | 'removed' | 'modified';
    previous: ExtractedPrice | null;
    current: ExtractedPrice | null;
    evidenceText: string;
  }>;
  featureChanges: Array<{
    kind: 'added' | 'removed';
    text: string;
  }>;
  structuredDataChanged: boolean;
  changes: TemporalChangeRecord[];
  ignoredNoiseCount: number;
  comparedAt: string;
}

export type TemporalMonitorStatus = 'active' | 'paused' | 'backoff' | 'restricted';

export interface TemporalMonitorCheckRecord {
  checkId: string;
  monitorId: string;
  tenantId: string;
  checkedAt: string;
  outcome: 'snapshot_created' | 'unchanged_304' | 'unchanged_hash' | 'change_detected' | 'robots_disallowed' | 'access_restricted' | 'failed';
  httpStatus: number | null;
  snapshotId: string | null;
  changesDetected: number;
  latencyMs: number;
  errorMessage: string | null;
}

export interface TemporalMonitorRecord {
  monitorId: string;
  tenantId: string;
  projectId: string | null;
  canonicalUrl: string;
  originalUrl: string;
  label: string | null;
  intervalSeconds: number;
  status: TemporalMonitorStatus;
  respectRobots: boolean;
  notifyOnSeverity: TemporalSeverity;
  webhookUrl: string | null;
  lastEtag: string | null;
  lastModifiedHeader: string | null;
  lastContentHash: string | null;
  lastSnapshotId: string | null;
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  nextCheckAt: string;
  consecutiveFailures: number;
  lastError: string | null;
  changeCount: number;
  createdAt: string;
  updatedAt: string;
  recentChecks?: TemporalMonitorCheckRecord[];
}

export interface TemporalCaptureInput {
  tenantId: string;
  projectId?: string | null;
  url: string;
  concurrencyLimit?: number;
  policy?: 'balanced' | 'lowest_cost' | 'lowest_latency' | 'max_freshness';
  bypassCache?: boolean;
  allowBrowser?: boolean;
  archiveRawHtml?: boolean;
  monitorId?: string | null;
  sourceEtag?: string | null;
  sourceLastModified?: string | null;
  /** Optional internal override used by deterministic unit tests with local fixtures */
  allowLoopbackForTests?: boolean;
}

export interface TemporalCaptureResult {
  snapshot: TemporalSnapshotSummary;
  previousSnapshot: TemporalSnapshotSummary | null;
  deduplicated: boolean;
  unchanged: boolean;
  changes: TemporalChangeRecord[];
  ignoredNoiseCount: number;
}

export interface TemporalRetentionPolicyInput {
  tenantId: string;
  retentionDays?: number;
  maxSnapshotsPerUrl?: number;
  nowIso?: string;
}

export interface TemporalRetentionResult {
  tenantId: string;
  deletedSnapshots: number;
  deletedChanges: number;
  deletedBlobs: number;
  preservedSnapshots: number;
}
