/**
 * OriginZero Temporal Intelligence — Dual-driver Persistence Store.
 *
 * Supports SQLite (sharing the existing OriginZero WAL connection) and
 * PostgreSQL (via PostgresDatabaseAdapter). Implements:
 *   - Reversible schema migrations (UP/DOWN)
 *   - Content-addressed, gzip-compressed deduplicated blob storage
 *   - Immutable snapshot enforcement
 *   - Strict tenant isolation on every read/write/delete
 *   - Retention policy pruning with orphaned blob garbage collection
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../db/index.ts';
import type {PersistentDatabase} from '../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../db/postgresAdapter.ts';
import {compressText, decompressText} from './normalizer.ts';
import {
  type TemporalChangeEvidence,
  type TemporalChangeRecord,
  type TemporalMetadata,
  type TemporalMonitorCheckRecord,
  type TemporalMonitorRecord,
  type TemporalMonitorStatus,
  type TemporalRetentionResult,
  type TemporalSeverity,
  type TemporalSnapshot,
  type TemporalSnapshotSummary,
} from './types.ts';

export const SQLITE_TEMPORAL_UP_SQL = `
CREATE TABLE IF NOT EXISTS temporal_content_blobs (
  content_hash TEXT PRIMARY KEY,
  encoding TEXT NOT NULL DEFAULT 'identity',
  byte_size INTEGER NOT NULL,
  compressed_bytes INTEGER NOT NULL,
  body BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS temporal_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  canonical_url TEXT NOT NULL,
  original_url TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL REFERENCES temporal_content_blobs(content_hash),
  normalized_hash TEXT NOT NULL REFERENCES temporal_content_blobs(content_hash),
  raw_html_hash TEXT REFERENCES temporal_content_blobs(content_hash),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  retrieval_strategy TEXT NOT NULL,
  quality_score INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  source_last_modified TEXT,
  source_etag TEXT,
  extraction_version TEXT NOT NULL,
  storage_location TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0,
  compressed_bytes INTEGER NOT NULL DEFAULT 0,
  deduplicated INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  has_raw_html INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_tenant_url_time
  ON temporal_snapshots(tenant_id, canonical_url, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_tenant_time
  ON temporal_snapshots(tenant_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_content_hash
  ON temporal_snapshots(content_hash);
CREATE INDEX IF NOT EXISTS idx_temporal_snapshots_normalized_hash
  ON temporal_snapshots(normalized_hash);

CREATE TRIGGER IF NOT EXISTS trg_temporal_snapshots_immutable
BEFORE UPDATE ON temporal_snapshots
BEGIN
  SELECT RAISE(ABORT, 'Temporal snapshots are immutable and cannot be modified.');
END;

CREATE TABLE IF NOT EXISTS temporal_monitors (
  monitor_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  canonical_url TEXT NOT NULL,
  original_url TEXT NOT NULL,
  label TEXT,
  interval_seconds INTEGER NOT NULL DEFAULT 3600,
  status TEXT NOT NULL DEFAULT 'active',
  respect_robots INTEGER NOT NULL DEFAULT 1,
  notify_on_severity TEXT NOT NULL DEFAULT 'medium',
  webhook_url TEXT,
  last_etag TEXT,
  last_modified_header TEXT,
  last_content_hash TEXT,
  last_snapshot_id TEXT,
  last_check_at TEXT,
  last_success_at TEXT,
  next_check_at TEXT NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_temporal_monitors_tenant
  ON temporal_monitors(tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_monitors_due
  ON temporal_monitors(status, next_check_at ASC);

CREATE TABLE IF NOT EXISTS temporal_changes (
  change_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  monitor_id TEXT REFERENCES temporal_monitors(monitor_id) ON DELETE SET NULL,
  canonical_url TEXT NOT NULL,
  previous_snapshot_id TEXT NOT NULL REFERENCES temporal_snapshots(snapshot_id) ON DELETE CASCADE,
  current_snapshot_id TEXT NOT NULL REFERENCES temporal_snapshots(snapshot_id) ON DELETE CASCADE,
  change_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  summary TEXT NOT NULL,
  first_observed_at TEXT NOT NULL,
  last_observed_unchanged_at TEXT,
  estimated_interval_earliest TEXT,
  estimated_interval_latest TEXT NOT NULL,
  similarity_score REAL,
  evidence_json TEXT NOT NULL,
  detected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_temporal_changes_tenant_detected
  ON temporal_changes(tenant_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_changes_tenant_url
  ON temporal_changes(tenant_id, canonical_url, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_changes_monitor
  ON temporal_changes(monitor_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_changes_severity
  ON temporal_changes(tenant_id, severity, detected_at DESC);

CREATE TABLE IF NOT EXISTS temporal_monitor_checks (
  check_id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES temporal_monitors(monitor_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  snapshot_id TEXT,
  changes_detected INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_temporal_monitor_checks_monitor
  ON temporal_monitor_checks(monitor_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_temporal_monitor_checks_tenant
  ON temporal_monitor_checks(tenant_id, checked_at DESC);
`;

export const SQLITE_TEMPORAL_DOWN_SQL = `
DROP TRIGGER IF EXISTS trg_temporal_snapshots_immutable;
DROP TABLE IF EXISTS temporal_monitor_checks;
DROP TABLE IF EXISTS temporal_changes;
DROP TABLE IF EXISTS temporal_monitors;
DROP TABLE IF EXISTS temporal_snapshots;
DROP TABLE IF EXISTS temporal_content_blobs;
`;

export function applySqliteTemporalSchema(db: DatabaseSync): void {
  db.exec(SQLITE_TEMPORAL_UP_SQL);
}

export function rollbackSqliteTemporalSchema(db: DatabaseSync): void {
  db.exec(SQLITE_TEMPORAL_DOWN_SQL);
}

export interface SaveSnapshotRecordInput {
  snapshotId: string;
  tenantId: string;
  projectId: string | null;
  canonicalUrl: string;
  originalUrl: string;
  capturedAt: string;
  title: string;
  extractedContent: string;
  normalizedContent: string;
  contentHash: string;
  normalizedHash: string;
  rawHtml?: string | null;
  rawHtmlHash?: string | null;
  metadata: TemporalMetadata;
  retrievalStrategy: string;
  qualityScore: number;
  httpStatus: number | null;
  sourceLastModified: string | null;
  sourceEtag: string | null;
  extractionVersion: string;
  truncated: boolean;
}

export interface ListChangesFilter {
  tenantId: string;
  projectId?: string | null;
  canonicalUrl?: string;
  severity?: TemporalSeverity;
  changeType?: string;
  monitorId?: string;
  fromIso?: string;
  toIso?: string;
  limit?: number;
  offset?: number;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapSnapshotSummary(row: any): TemporalSnapshotSummary {
  return {
    snapshotId: String(row.snapshot_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    canonicalUrl: String(row.canonical_url),
    originalUrl: String(row.original_url),
    capturedAt: String(row.captured_at),
    title: String(row.title ?? ''),
    contentHash: String(row.content_hash),
    normalizedHash: String(row.normalized_hash),
    retrievalStrategy: String(row.retrieval_strategy),
    qualityScore: Number(row.quality_score ?? 0),
    httpStatus: row.http_status == null ? null : Number(row.http_status),
    sourceLastModified: row.source_last_modified ? String(row.source_last_modified) : null,
    sourceEtag: row.source_etag ? String(row.source_etag) : null,
    extractionVersion: String(row.extraction_version),
    storageLocation: String(row.storage_location),
    byteSize: Number(row.byte_size ?? 0),
    compressedBytes: Number(row.compressed_bytes ?? 0),
    deduplicated: Boolean(row.deduplicated),
    truncated: Boolean(row.truncated),
    hasRawHtml: Boolean(row.has_raw_html),
    metadata: safeJsonParse<TemporalMetadata>(row.metadata_json, {}),
  };
}

function mapChangeRow(row: any): TemporalChangeRecord {
  return {
    changeId: String(row.change_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    monitorId: row.monitor_id ? String(row.monitor_id) : null,
    canonicalUrl: String(row.canonical_url),
    previousSnapshotId: String(row.previous_snapshot_id),
    currentSnapshotId: String(row.current_snapshot_id),
    changeType: String(row.change_type) as TemporalChangeRecord['changeType'],
    severity: String(row.severity) as TemporalSeverity,
    summary: String(row.summary),
    firstObservedAt: String(row.first_observed_at),
    lastObservedUnchangedAt: row.last_observed_unchanged_at ? String(row.last_observed_unchanged_at) : null,
    estimatedIntervalEarliest: row.estimated_interval_earliest ? String(row.estimated_interval_earliest) : null,
    estimatedIntervalLatest: String(row.estimated_interval_latest),
    similarityScore: row.similarity_score == null ? null : Number(row.similarity_score),
    evidence: safeJsonParse<TemporalChangeEvidence>(row.evidence_json, {
      previousSnapshotId: String(row.previous_snapshot_id),
      currentSnapshotId: String(row.current_snapshot_id),
      previousContentHash: '',
      currentContentHash: '',
      previousText: '',
      currentText: '',
      detectionMethod: 'deterministic_diff',
      detectedAt: String(row.detected_at),
      reproducibleFromSnapshots: true,
    }),
    detectedAt: String(row.detected_at),
  };
}

function mapMonitorRow(row: any): TemporalMonitorRecord {
  return {
    monitorId: String(row.monitor_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    canonicalUrl: String(row.canonical_url),
    originalUrl: String(row.original_url),
    label: row.label ? String(row.label) : null,
    intervalSeconds: Number(row.interval_seconds ?? 3600),
    status: String(row.status) as TemporalMonitorStatus,
    respectRobots: Boolean(row.respect_robots),
    notifyOnSeverity: String(row.notify_on_severity || 'medium') as TemporalSeverity,
    webhookUrl: row.webhook_url ? String(row.webhook_url) : null,
    lastEtag: row.last_etag ? String(row.last_etag) : null,
    lastModifiedHeader: row.last_modified_header ? String(row.last_modified_header) : null,
    lastContentHash: row.last_content_hash ? String(row.last_content_hash) : null,
    lastSnapshotId: row.last_snapshot_id ? String(row.last_snapshot_id) : null,
    lastCheckAt: row.last_check_at ? String(row.last_check_at) : null,
    lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
    nextCheckAt: String(row.next_check_at),
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    lastError: row.last_error ? String(row.last_error) : null,
    changeCount: Number(row.change_count ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapCheckRow(row: any): TemporalMonitorCheckRecord {
  return {
    checkId: String(row.check_id),
    monitorId: String(row.monitor_id),
    tenantId: String(row.tenant_id),
    checkedAt: String(row.checked_at),
    outcome: String(row.outcome) as TemporalMonitorCheckRecord['outcome'],
    httpStatus: row.http_status == null ? null : Number(row.http_status),
    snapshotId: row.snapshot_id ? String(row.snapshot_id) : null,
    changesDetected: Number(row.changes_detected ?? 0),
    latencyMs: Number(row.latency_ms ?? 0),
    errorMessage: row.error_message ? String(row.error_message) : null,
  };
}

export class TemporalStore {
  private readonly injectedSqlite?: DatabaseSync;
  private readonly injectedPg?: PostgresDatabaseAdapter;
  private initializedSqliteConnections = new WeakSet<DatabaseSync>();

  constructor(opts: {sqlite?: DatabaseSync; pg?: PostgresDatabaseAdapter} = {}) {
    this.injectedSqlite = opts.sqlite;
    this.injectedPg = opts.pg;
  }

  private resolveBackend():
    | {driver: 'sqlite'; db: DatabaseSync}
    | {driver: 'postgres'; db: PostgresDatabaseAdapter} {
    if (this.injectedPg) {
      return {driver: 'postgres', db: this.injectedPg};
    }
    if (this.injectedSqlite) {
      if (!this.initializedSqliteConnections.has(this.injectedSqlite)) {
        applySqliteTemporalSchema(this.injectedSqlite);
        this.initializedSqliteConnections.add(this.injectedSqlite);
      }
      return {driver: 'sqlite', db: this.injectedSqlite};
    }
    const active = getDatabase();
    if (active.driver === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) {
        throw new Error('PostgreSQL driver is active but adapter is not initialized.');
      }
      return {driver: 'postgres', db: pg};
    }
    const sqlite = (active as unknown as PersistentDatabase).getSqliteConnection();
    if (!this.initializedSqliteConnections.has(sqlite)) {
      applySqliteTemporalSchema(sqlite);
      this.initializedSqliteConnections.add(sqlite);
    }
    return {driver: 'sqlite', db: sqlite};
  }

  async saveSnapshot(input: SaveSnapshotRecordInput): Promise<TemporalSnapshotSummary> {
    const backend = this.resolveBackend();
    const contentBlob = compressText(input.extractedContent);
    const normBlob =
      input.normalizedHash === input.contentHash
        ? contentBlob
        : compressText(input.normalizedContent);
    const rawHtmlBlob =
      input.rawHtml && input.rawHtmlHash ? compressText(input.rawHtml) : null;

    const storageLocation = `${backend.driver}://temporal_content_blobs/${input.contentHash}`;
    const metadataJson = JSON.stringify(input.metadata || {});
    const totalRawBytes = contentBlob.rawBytes + (rawHtmlBlob ? rawHtmlBlob.rawBytes : 0);
    const totalCompressed =
      contentBlob.compressedBytes +
      (input.normalizedHash === input.contentHash ? 0 : normBlob.compressedBytes) +
      (rawHtmlBlob ? rawHtmlBlob.compressedBytes : 0);

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        const existingContent = db
          .prepare(
            'SELECT 1 FROM temporal_snapshots WHERE tenant_id = ? AND content_hash = ? LIMIT 1'
          )
          .get(input.tenantId, input.contentHash);
        const deduplicated = Boolean(existingContent);

        db.prepare(
          `INSERT OR IGNORE INTO temporal_content_blobs
             (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          input.contentHash,
          contentBlob.encoding,
          contentBlob.rawBytes,
          contentBlob.compressedBytes,
          contentBlob.buffer,
          input.capturedAt
        );

        if (input.normalizedHash !== input.contentHash) {
          db.prepare(
            `INSERT OR IGNORE INTO temporal_content_blobs
               (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(
            input.normalizedHash,
            normBlob.encoding,
            normBlob.rawBytes,
            normBlob.compressedBytes,
            normBlob.buffer,
            input.capturedAt
          );
        }

        if (rawHtmlBlob && input.rawHtmlHash) {
          db.prepare(
            `INSERT OR IGNORE INTO temporal_content_blobs
               (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(
            input.rawHtmlHash,
            rawHtmlBlob.encoding,
            rawHtmlBlob.rawBytes,
            rawHtmlBlob.compressedBytes,
            rawHtmlBlob.buffer,
            input.capturedAt
          );
        }

        db.prepare(
          `INSERT INTO temporal_snapshots (
            snapshot_id, tenant_id, project_id, canonical_url, original_url, captured_at,
            title, content_hash, normalized_hash, raw_html_hash, metadata_json,
            retrieval_strategy, quality_score, http_status, source_last_modified, source_etag,
            extraction_version, storage_location, byte_size, compressed_bytes,
            deduplicated, truncated, has_raw_html
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          input.snapshotId,
          input.tenantId,
          input.projectId,
          input.canonicalUrl,
          input.originalUrl,
          input.capturedAt,
          input.title,
          input.contentHash,
          input.normalizedHash,
          rawHtmlBlob && input.rawHtmlHash ? input.rawHtmlHash : null,
          metadataJson,
          input.retrievalStrategy,
          input.qualityScore,
          input.httpStatus,
          input.sourceLastModified,
          input.sourceEtag,
          input.extractionVersion,
          storageLocation,
          totalRawBytes,
          totalCompressed,
          deduplicated ? 1 : 0,
          input.truncated ? 1 : 0,
          rawHtmlBlob ? 1 : 0
        );

        db.exec('COMMIT');
        return {
          snapshotId: input.snapshotId,
          tenantId: input.tenantId,
          projectId: input.projectId,
          canonicalUrl: input.canonicalUrl,
          originalUrl: input.originalUrl,
          capturedAt: input.capturedAt,
          title: input.title,
          contentHash: input.contentHash,
          normalizedHash: input.normalizedHash,
          retrievalStrategy: input.retrievalStrategy,
          qualityScore: input.qualityScore,
          httpStatus: input.httpStatus,
          sourceLastModified: input.sourceLastModified,
          sourceEtag: input.sourceEtag,
          extractionVersion: input.extractionVersion,
          storageLocation,
          byteSize: totalRawBytes,
          compressedBytes: totalCompressed,
          deduplicated,
          truncated: input.truncated,
          hasRawHtml: Boolean(rawHtmlBlob),
          metadata: input.metadata,
        };
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    }

    // PostgreSQL path
    const {db} = backend;
    let deduplicated = false;
    await db.runInTransaction(async () => {
      const existing = await db.executeQuery(
        `SELECT 1 FROM temporal_snapshots WHERE tenant_id = $1 AND content_hash = $2 LIMIT 1`,
        [input.tenantId, input.contentHash]
      );
      deduplicated = existing.rows.length > 0;

      await db.executeQuery(
        `INSERT INTO temporal_content_blobs
           (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (content_hash) DO NOTHING`,
        [
          input.contentHash,
          contentBlob.encoding,
          contentBlob.rawBytes,
          contentBlob.compressedBytes,
          contentBlob.buffer,
          input.capturedAt,
        ]
      );

      if (input.normalizedHash !== input.contentHash) {
        await db.executeQuery(
          `INSERT INTO temporal_content_blobs
             (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (content_hash) DO NOTHING`,
          [
            input.normalizedHash,
            normBlob.encoding,
            normBlob.rawBytes,
            normBlob.compressedBytes,
            normBlob.buffer,
            input.capturedAt,
          ]
        );
      }

      if (rawHtmlBlob && input.rawHtmlHash) {
        await db.executeQuery(
          `INSERT INTO temporal_content_blobs
             (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (content_hash) DO NOTHING`,
          [
            input.rawHtmlHash,
            rawHtmlBlob.encoding,
            rawHtmlBlob.rawBytes,
            rawHtmlBlob.compressedBytes,
            rawHtmlBlob.buffer,
            input.capturedAt,
          ]
        );
      }

      await db.executeQuery(
        `INSERT INTO temporal_snapshots (
          snapshot_id, tenant_id, project_id, canonical_url, original_url, captured_at,
          title, content_hash, normalized_hash, raw_html_hash, metadata_json,
          retrieval_strategy, quality_score, http_status, source_last_modified, source_etag,
          extraction_version, storage_location, byte_size, compressed_bytes,
          deduplicated, truncated, has_raw_html
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
        [
          input.snapshotId,
          input.tenantId,
          input.projectId,
          input.canonicalUrl,
          input.originalUrl,
          input.capturedAt,
          input.title,
          input.contentHash,
          input.normalizedHash,
          rawHtmlBlob && input.rawHtmlHash ? input.rawHtmlHash : null,
          metadataJson,
          input.retrievalStrategy,
          input.qualityScore,
          input.httpStatus,
          input.sourceLastModified,
          input.sourceEtag,
          input.extractionVersion,
          storageLocation,
          totalRawBytes,
          totalCompressed,
          deduplicated ? 1 : 0,
          input.truncated ? 1 : 0,
          rawHtmlBlob ? 1 : 0,
        ]
      );
    });

    return {
      snapshotId: input.snapshotId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      canonicalUrl: input.canonicalUrl,
      originalUrl: input.originalUrl,
      capturedAt: input.capturedAt,
      title: input.title,
      contentHash: input.contentHash,
      normalizedHash: input.normalizedHash,
      retrievalStrategy: input.retrievalStrategy,
      qualityScore: input.qualityScore,
      httpStatus: input.httpStatus,
      sourceLastModified: input.sourceLastModified,
      sourceEtag: input.sourceEtag,
      extractionVersion: input.extractionVersion,
      storageLocation,
      byteSize: totalRawBytes,
      compressedBytes: totalCompressed,
      deduplicated,
      truncated: input.truncated,
      hasRawHtml: Boolean(rawHtmlBlob),
      metadata: input.metadata,
    };
  }

  async getSnapshotById(
    tenantId: string,
    snapshotId: string,
    options: {includeRawHtml?: boolean} = {}
  ): Promise<TemporalSnapshot | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT * FROM temporal_snapshots WHERE snapshot_id = ? AND tenant_id = ? LIMIT 1`
        )
        .get(snapshotId, tenantId) as any;
      if (!row) return null;

      const contentRow = backend.db
        .prepare(`SELECT encoding, body FROM temporal_content_blobs WHERE content_hash = ?`)
        .get(row.content_hash) as any;
      const normRow =
        row.normalized_hash === row.content_hash
          ? contentRow
          : (backend.db
              .prepare(`SELECT encoding, body FROM temporal_content_blobs WHERE content_hash = ?`)
              .get(row.normalized_hash) as any);
      const rawHtmlRow =
        options.includeRawHtml && row.raw_html_hash
          ? (backend.db
              .prepare(`SELECT encoding, body FROM temporal_content_blobs WHERE content_hash = ?`)
              .get(row.raw_html_hash) as any)
          : null;

      return {
        ...mapSnapshotSummary(row),
        extractedContent: contentRow ? decompressText(contentRow.body, contentRow.encoding) : '',
        normalizedContent: normRow ? decompressText(normRow.body, normRow.encoding) : '',
        ...(rawHtmlRow ? {rawHtml: decompressText(rawHtmlRow.body, rawHtmlRow.encoding)} : {}),
      };
    }

    const res = await backend.db.executeQuery(
      `SELECT * FROM temporal_snapshots WHERE snapshot_id = $1 AND tenant_id = $2 LIMIT 1`,
      [snapshotId, tenantId]
    );
    const row = res.rows[0] as any;
    if (!row) return null;

    const cRes = await backend.db.executeQuery(
      `SELECT encoding, body FROM temporal_content_blobs WHERE content_hash = $1`,
      [row.content_hash]
    );
    const contentRow = cRes.rows[0] as any;
    let normRow = contentRow;
    if (row.normalized_hash !== row.content_hash) {
      const nRes = await backend.db.executeQuery(
        `SELECT encoding, body FROM temporal_content_blobs WHERE content_hash = $1`,
        [row.normalized_hash]
      );
      normRow = nRes.rows[0] as any;
    }
    let rawHtmlRow: any = null;
    if (options.includeRawHtml && row.raw_html_hash) {
      const rRes = await backend.db.executeQuery(
        `SELECT encoding, body FROM temporal_content_blobs WHERE content_hash = $1`,
        [row.raw_html_hash]
      );
      rawHtmlRow = rRes.rows[0] as any;
    }

    return {
      ...mapSnapshotSummary(row),
      extractedContent: contentRow ? decompressText(contentRow.body, contentRow.encoding) : '',
      normalizedContent: normRow ? decompressText(normRow.body, normRow.encoding) : '',
      ...(rawHtmlRow ? {rawHtml: decompressText(rawHtmlRow.body, rawHtmlRow.encoding)} : {}),
    };
  }

  async getLatestSnapshotForUrl(
    tenantId: string,
    canonicalUrl: string
  ): Promise<TemporalSnapshot | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT snapshot_id FROM temporal_snapshots
           WHERE tenant_id = ? AND canonical_url = ?
           ORDER BY captured_at DESC, rowid DESC LIMIT 1`
        )
        .get(tenantId, canonicalUrl) as any;
      if (!row) return null;
      return this.getSnapshotById(tenantId, String(row.snapshot_id));
    }
    const res = await backend.db.executeQuery(
      `SELECT snapshot_id FROM temporal_snapshots
       WHERE tenant_id = $1 AND canonical_url = $2
       ORDER BY captured_at DESC LIMIT 1`,
      [tenantId, canonicalUrl]
    );
    const row = res.rows[0] as any;
    if (!row) return null;
    return this.getSnapshotById(tenantId, String(row.snapshot_id));
  }

  async listSnapshots(input: {
    tenantId: string;
    canonicalUrl?: string;
    projectId?: string | null;
    limit?: number;
    offset?: number;
  }): Promise<{items: TemporalSnapshotSummary[]; total: number}> {
    const limit = Math.max(1, Math.min(200, input.limit ?? 50));
    const offset = Math.max(0, input.offset ?? 0);
    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      const conds = ['tenant_id = ?'];
      const params: any[] = [input.tenantId];
      if (input.canonicalUrl) {
        conds.push('canonical_url = ?');
        params.push(input.canonicalUrl);
      }
      if (input.projectId) {
        conds.push('project_id = ?');
        params.push(input.projectId);
      }
      const where = conds.join(' AND ');
      const totalRow = backend.db
        .prepare(`SELECT COUNT(*) AS cnt FROM temporal_snapshots WHERE ${where}`)
        .get(...params) as any;
      const rows = backend.db
        .prepare(
          `SELECT * FROM temporal_snapshots WHERE ${where}
           ORDER BY captured_at DESC, rowid DESC LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];
      return {items: rows.map(mapSnapshotSummary), total: Number(totalRow?.cnt ?? 0)};
    }

    const conds = ['tenant_id = $1'];
    const params: any[] = [input.tenantId];
    if (input.canonicalUrl) {
      params.push(input.canonicalUrl);
      conds.push(`canonical_url = $${params.length}`);
    }
    if (input.projectId) {
      params.push(input.projectId);
      conds.push(`project_id = $${params.length}`);
    }
    const where = conds.join(' AND ');
    const countRes = await backend.db.executeQuery(
      `SELECT COUNT(*)::int AS cnt FROM temporal_snapshots WHERE ${where}`,
      params
    );
    params.push(limit, offset);
    const rowsRes = await backend.db.executeQuery(
      `SELECT * FROM temporal_snapshots WHERE ${where}
       ORDER BY captured_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return {
      items: rowsRes.rows.map(mapSnapshotSummary),
      total: Number((countRes.rows[0] as any)?.cnt ?? 0),
    };
  }

  async saveChanges(changes: TemporalChangeRecord[]): Promise<void> {
    if (changes.length === 0) return;
    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      const stmt = backend.db.prepare(
        `INSERT INTO temporal_changes (
          change_id, tenant_id, project_id, monitor_id, canonical_url,
          previous_snapshot_id, current_snapshot_id, change_type, severity,
          summary, first_observed_at, last_observed_unchanged_at,
          estimated_interval_earliest, estimated_interval_latest,
          similarity_score, evidence_json, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const c of changes) {
        stmt.run(
          c.changeId,
          c.tenantId,
          c.projectId,
          c.monitorId,
          c.canonicalUrl,
          c.previousSnapshotId,
          c.currentSnapshotId,
          c.changeType,
          c.severity,
          c.summary,
          c.firstObservedAt,
          c.lastObservedUnchangedAt,
          c.estimatedIntervalEarliest,
          c.estimatedIntervalLatest,
          c.similarityScore,
          JSON.stringify(c.evidence),
          c.detectedAt
        );
      }
      return;
    }

    for (const c of changes) {
      await backend.db.executeQuery(
        `INSERT INTO temporal_changes (
          change_id, tenant_id, project_id, monitor_id, canonical_url,
          previous_snapshot_id, current_snapshot_id, change_type, severity,
          summary, first_observed_at, last_observed_unchanged_at,
          estimated_interval_earliest, estimated_interval_latest,
          similarity_score, evidence_json, detected_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          c.changeId,
          c.tenantId,
          c.projectId,
          c.monitorId,
          c.canonicalUrl,
          c.previousSnapshotId,
          c.currentSnapshotId,
          c.changeType,
          c.severity,
          c.summary,
          c.firstObservedAt,
          c.lastObservedUnchangedAt,
          c.estimatedIntervalEarliest,
          c.estimatedIntervalLatest,
          c.similarityScore,
          JSON.stringify(c.evidence),
          c.detectedAt,
        ]
      );
    }
  }

  async listChanges(filter: ListChangesFilter): Promise<{items: TemporalChangeRecord[]; total: number}> {
    const limit = Math.max(1, Math.min(200, filter.limit ?? 50));
    const offset = Math.max(0, filter.offset ?? 0);
    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      const conds = ['tenant_id = ?'];
      const params: any[] = [filter.tenantId];
      if (filter.projectId) {
        conds.push('project_id = ?');
        params.push(filter.projectId);
      }
      if (filter.canonicalUrl) {
        conds.push('canonical_url = ?');
        params.push(filter.canonicalUrl);
      }
      if (filter.severity) {
        conds.push('severity = ?');
        params.push(filter.severity);
      }
      if (filter.changeType) {
        conds.push('change_type = ?');
        params.push(filter.changeType);
      }
      if (filter.monitorId) {
        conds.push('monitor_id = ?');
        params.push(filter.monitorId);
      }
      if (filter.fromIso) {
        conds.push('detected_at >= ?');
        params.push(filter.fromIso);
      }
      if (filter.toIso) {
        conds.push('detected_at <= ?');
        params.push(filter.toIso);
      }
      const where = conds.join(' AND ');
      const totalRow = backend.db
        .prepare(`SELECT COUNT(*) AS cnt FROM temporal_changes WHERE ${where}`)
        .get(...params) as any;
      const rows = backend.db
        .prepare(
          `SELECT * FROM temporal_changes WHERE ${where}
           ORDER BY detected_at DESC, rowid DESC LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];
      return {items: rows.map(mapChangeRow), total: Number(totalRow?.cnt ?? 0)};
    }

    const conds = ['tenant_id = $1'];
    const params: any[] = [filter.tenantId];
    const add = (col: string, op: string, val: unknown) => {
      params.push(val);
      conds.push(`${col} ${op} $${params.length}`);
    };
    if (filter.projectId) add('project_id', '=', filter.projectId);
    if (filter.canonicalUrl) add('canonical_url', '=', filter.canonicalUrl);
    if (filter.severity) add('severity', '=', filter.severity);
    if (filter.changeType) add('change_type', '=', filter.changeType);
    if (filter.monitorId) add('monitor_id', '=', filter.monitorId);
    if (filter.fromIso) add('detected_at', '>=', filter.fromIso);
    if (filter.toIso) add('detected_at', '<=', filter.toIso);
    const where = conds.join(' AND ');
    const countRes = await backend.db.executeQuery(
      `SELECT COUNT(*)::int AS cnt FROM temporal_changes WHERE ${where}`,
      params
    );
    params.push(limit, offset);
    const rowsRes = await backend.db.executeQuery(
      `SELECT * FROM temporal_changes WHERE ${where}
       ORDER BY detected_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return {
      items: rowsRes.rows.map(mapChangeRow),
      total: Number((countRes.rows[0] as any)?.cnt ?? 0),
    };
  }

  async upsertMonitor(record: Omit<TemporalMonitorRecord, 'changeCount' | 'recentChecks'>): Promise<TemporalMonitorRecord> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO temporal_monitors (
            monitor_id, tenant_id, project_id, canonical_url, original_url, label,
            interval_seconds, status, respect_robots, notify_on_severity, webhook_url,
            last_etag, last_modified_header, last_content_hash, last_snapshot_id,
            last_check_at, last_success_at, next_check_at, consecutive_failures,
            last_error, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(tenant_id, canonical_url) DO UPDATE SET
            label = COALESCE(excluded.label, temporal_monitors.label),
            project_id = COALESCE(excluded.project_id, temporal_monitors.project_id),
            interval_seconds = excluded.interval_seconds,
            status = excluded.status,
            respect_robots = excluded.respect_robots,
            notify_on_severity = excluded.notify_on_severity,
            webhook_url = excluded.webhook_url,
            last_etag = COALESCE(excluded.last_etag, temporal_monitors.last_etag),
            last_modified_header = COALESCE(excluded.last_modified_header, temporal_monitors.last_modified_header),
            last_content_hash = COALESCE(excluded.last_content_hash, temporal_monitors.last_content_hash),
            last_snapshot_id = COALESCE(excluded.last_snapshot_id, temporal_monitors.last_snapshot_id),
            last_check_at = COALESCE(excluded.last_check_at, temporal_monitors.last_check_at),
            last_success_at = COALESCE(excluded.last_success_at, temporal_monitors.last_success_at),
            next_check_at = excluded.next_check_at,
            consecutive_failures = excluded.consecutive_failures,
            last_error = excluded.last_error,
            updated_at = excluded.updated_at`
        )
        .run(
          record.monitorId,
          record.tenantId,
          record.projectId,
          record.canonicalUrl,
          record.originalUrl,
          record.label,
          record.intervalSeconds,
          record.status,
          record.respectRobots ? 1 : 0,
          record.notifyOnSeverity,
          record.webhookUrl,
          record.lastEtag,
          record.lastModifiedHeader,
          record.lastContentHash,
          record.lastSnapshotId,
          record.lastCheckAt,
          record.lastSuccessAt,
          record.nextCheckAt,
          record.consecutiveFailures,
          record.lastError,
          record.createdAt,
          record.updatedAt
        );
      const saved = await this.getMonitorByUrl(record.tenantId, record.canonicalUrl);
      if (saved) return saved;
      return {...record, changeCount: 0};
    }

    await backend.db.executeQuery(
      `INSERT INTO temporal_monitors (
        monitor_id, tenant_id, project_id, canonical_url, original_url, label,
        interval_seconds, status, respect_robots, notify_on_severity, webhook_url,
        last_etag, last_modified_header, last_content_hash, last_snapshot_id,
        last_check_at, last_success_at, next_check_at, consecutive_failures,
        last_error, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
      ON CONFLICT (tenant_id, canonical_url) DO UPDATE SET
        label = COALESCE(EXCLUDED.label, temporal_monitors.label),
        project_id = COALESCE(EXCLUDED.project_id, temporal_monitors.project_id),
        interval_seconds = EXCLUDED.interval_seconds,
        status = EXCLUDED.status,
        respect_robots = EXCLUDED.respect_robots,
        notify_on_severity = EXCLUDED.notify_on_severity,
        webhook_url = EXCLUDED.webhook_url,
        last_etag = COALESCE(EXCLUDED.last_etag, temporal_monitors.last_etag),
        last_modified_header = COALESCE(EXCLUDED.last_modified_header, temporal_monitors.last_modified_header),
        last_content_hash = COALESCE(EXCLUDED.last_content_hash, temporal_monitors.last_content_hash),
        last_snapshot_id = COALESCE(EXCLUDED.last_snapshot_id, temporal_monitors.last_snapshot_id),
        last_check_at = COALESCE(EXCLUDED.last_check_at, temporal_monitors.last_check_at),
        last_success_at = COALESCE(EXCLUDED.last_success_at, temporal_monitors.last_success_at),
        next_check_at = EXCLUDED.next_check_at,
        consecutive_failures = EXCLUDED.consecutive_failures,
        last_error = EXCLUDED.last_error,
        updated_at = EXCLUDED.updated_at`,
      [
        record.monitorId,
        record.tenantId,
        record.projectId,
        record.canonicalUrl,
        record.originalUrl,
        record.label,
        record.intervalSeconds,
        record.status,
        record.respectRobots ? 1 : 0,
        record.notifyOnSeverity,
        record.webhookUrl,
        record.lastEtag,
        record.lastModifiedHeader,
        record.lastContentHash,
        record.lastSnapshotId,
        record.lastCheckAt,
        record.lastSuccessAt,
        record.nextCheckAt,
        record.consecutiveFailures,
        record.lastError,
        record.createdAt,
        record.updatedAt,
      ]
    );
    const saved = await this.getMonitorByUrl(record.tenantId, record.canonicalUrl);
    return saved ?? {...record, changeCount: 0};
  }

  async getMonitorById(tenantId: string, monitorId: string): Promise<TemporalMonitorRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT m.*,
             (SELECT COUNT(*) FROM temporal_changes c WHERE c.monitor_id = m.monitor_id AND c.tenant_id = m.tenant_id) AS change_count
           FROM temporal_monitors m
           WHERE m.monitor_id = ? AND m.tenant_id = ? LIMIT 1`
        )
        .get(monitorId, tenantId) as any;
      if (!row) return null;
      const checks = backend.db
        .prepare(
          `SELECT * FROM temporal_monitor_checks
           WHERE monitor_id = ? AND tenant_id = ?
           ORDER BY checked_at DESC LIMIT 10`
        )
        .all(monitorId, tenantId) as any[];
      return {...mapMonitorRow(row), recentChecks: checks.map(mapCheckRow)};
    }

    const res = await backend.db.executeQuery(
      `SELECT m.*,
         (SELECT COUNT(*)::int FROM temporal_changes c WHERE c.monitor_id = m.monitor_id AND c.tenant_id = m.tenant_id) AS change_count
       FROM temporal_monitors m
       WHERE m.monitor_id = $1 AND m.tenant_id = $2 LIMIT 1`,
      [monitorId, tenantId]
    );
    if (!res.rows[0]) return null;
    const checksRes = await backend.db.executeQuery(
      `SELECT * FROM temporal_monitor_checks
       WHERE monitor_id = $1 AND tenant_id = $2
       ORDER BY checked_at DESC LIMIT 10`,
      [monitorId, tenantId]
    );
    return {...mapMonitorRow(res.rows[0]), recentChecks: checksRes.rows.map(mapCheckRow)};
  }

  async getMonitorByUrl(tenantId: string, canonicalUrl: string): Promise<TemporalMonitorRecord | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT m.*,
             (SELECT COUNT(*) FROM temporal_changes c WHERE c.monitor_id = m.monitor_id AND c.tenant_id = m.tenant_id) AS change_count
           FROM temporal_monitors m
           WHERE m.tenant_id = ? AND m.canonical_url = ? LIMIT 1`
        )
        .get(tenantId, canonicalUrl) as any;
      return row ? mapMonitorRow(row) : null;
    }
    const res = await backend.db.executeQuery(
      `SELECT m.*,
         (SELECT COUNT(*)::int FROM temporal_changes c WHERE c.monitor_id = m.monitor_id AND c.tenant_id = m.tenant_id) AS change_count
       FROM temporal_monitors m
       WHERE m.tenant_id = $1 AND m.canonical_url = $2 LIMIT 1`,
      [tenantId, canonicalUrl]
    );
    return res.rows[0] ? mapMonitorRow(res.rows[0]) : null;
  }

  async listMonitors(
    tenantId: string,
    opts: {projectId?: string | null; includeChecks?: boolean} = {}
  ): Promise<TemporalMonitorRecord[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const conds = ['m.tenant_id = ?'];
      const params: any[] = [tenantId];
      if (opts.projectId) {
        conds.push('m.project_id = ?');
        params.push(opts.projectId);
      }
      const rows = backend.db
        .prepare(
          `SELECT m.*,
             (SELECT COUNT(*) FROM temporal_changes c WHERE c.monitor_id = m.monitor_id AND c.tenant_id = m.tenant_id) AS change_count
           FROM temporal_monitors m
           WHERE ${conds.join(' AND ')}
           ORDER BY m.updated_at DESC`
        )
        .all(...params) as any[];
      return rows.map((r) => {
        const mapped = mapMonitorRow(r);
        if (opts.includeChecks) {
          const checks = backend.db
            .prepare(
              `SELECT * FROM temporal_monitor_checks
               WHERE monitor_id = ? AND tenant_id = ?
               ORDER BY checked_at DESC LIMIT 5`
            )
            .all(mapped.monitorId, tenantId) as any[];
          mapped.recentChecks = checks.map(mapCheckRow);
        }
        return mapped;
      });
    }

    const conds = ['m.tenant_id = $1'];
    const params: any[] = [tenantId];
    if (opts.projectId) {
      params.push(opts.projectId);
      conds.push(`m.project_id = $${params.length}`);
    }
    const res = await backend.db.executeQuery(
      `SELECT m.*,
         (SELECT COUNT(*)::int FROM temporal_changes c WHERE c.monitor_id = m.monitor_id AND c.tenant_id = m.tenant_id) AS change_count
       FROM temporal_monitors m
       WHERE ${conds.join(' AND ')}
       ORDER BY m.updated_at DESC`,
      params
    );
    const items = res.rows.map(mapMonitorRow);
    if (opts.includeChecks) {
      for (const m of items) {
        const cRes = await backend.db.executeQuery(
          `SELECT * FROM temporal_monitor_checks
           WHERE monitor_id = $1 AND tenant_id = $2
           ORDER BY checked_at DESC LIMIT 5`,
          [m.monitorId, tenantId]
        );
        m.recentChecks = cRes.rows.map(mapCheckRow);
      }
    }
    return items;
  }

  async listDueMonitors(nowIso: string, limit = 10): Promise<TemporalMonitorRecord[]> {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT m.*, 0 AS change_count
           FROM temporal_monitors m
           WHERE m.status IN ('active', 'backoff') AND m.next_check_at <= ?
           ORDER BY m.next_check_at ASC LIMIT ?`
        )
        .all(nowIso, safeLimit) as any[];
      return rows.map(mapMonitorRow);
    }
    const res = await backend.db.executeQuery(
      `SELECT m.*, 0 AS change_count
       FROM temporal_monitors m
       WHERE m.status IN ('active', 'backoff') AND m.next_check_at <= $1
       ORDER BY m.next_check_at ASC LIMIT $2`,
      [nowIso, safeLimit]
    );
    return res.rows.map(mapMonitorRow);
  }

  async deleteMonitor(tenantId: string, monitorId: string): Promise<boolean> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const info = backend.db
        .prepare(`DELETE FROM temporal_monitors WHERE monitor_id = ? AND tenant_id = ?`)
        .run(monitorId, tenantId);
      return Number(info.changes ?? 0) > 0;
    }
    const res = await backend.db.executeQuery(
      `DELETE FROM temporal_monitors WHERE monitor_id = $1 AND tenant_id = $2`,
      [monitorId, tenantId]
    );
    return Number(res.rowCount ?? 0) > 0;
  }

  async recordMonitorCheck(check: TemporalMonitorCheckRecord): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO temporal_monitor_checks (
            check_id, monitor_id, tenant_id, checked_at, outcome,
            http_status, snapshot_id, changes_detected, latency_ms, error_message
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          check.checkId,
          check.monitorId,
          check.tenantId,
          check.checkedAt,
          check.outcome,
          check.httpStatus,
          check.snapshotId,
          check.changesDetected,
          check.latencyMs,
          check.errorMessage
        );
      return;
    }
    await backend.db.executeQuery(
      `INSERT INTO temporal_monitor_checks (
        check_id, monitor_id, tenant_id, checked_at, outcome,
        http_status, snapshot_id, changes_detected, latency_ms, error_message
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        check.checkId,
        check.monitorId,
        check.tenantId,
        check.checkedAt,
        check.outcome,
        check.httpStatus,
        check.snapshotId,
        check.changesDetected,
        check.latencyMs,
        check.errorMessage,
      ]
    );
  }

  /**
   * Applies configurable retention policy for a tenant:
   *  - Deletes snapshots older than `retentionDays` (while always keeping the newest snapshot per URL).
   *  - Enforces `maxSnapshotsPerUrl` cap per canonical URL.
   *  - Cascades related changes and garbage-collects unreferenced content blobs.
   */
  async applyRetentionPolicy(input: {
    tenantId: string;
    retentionDays: number;
    maxSnapshotsPerUrl: number;
    nowIso?: string;
  }): Promise<TemporalRetentionResult> {
    const retentionDays = Math.max(0, input.retentionDays);
    const maxPerUrl = Math.max(1, input.maxSnapshotsPerUrl);
    const nowMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();
    const cutoffIso = new Date(nowMs - retentionDays * 86_400_000).toISOString();

    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      const {db} = backend;
      db.exec('BEGIN IMMEDIATE');
      try {
        const urls = db
          .prepare(`SELECT DISTINCT canonical_url FROM temporal_snapshots WHERE tenant_id = ?`)
          .all(input.tenantId) as Array<{canonical_url: string}>;

        const idsToDelete: string[] = [];
        let preserved = 0;

        for (const u of urls) {
          const rows = db
            .prepare(
              `SELECT snapshot_id, captured_at FROM temporal_snapshots
               WHERE tenant_id = ? AND canonical_url = ?
               ORDER BY captured_at DESC, rowid DESC`
            )
            .all(input.tenantId, u.canonical_url) as Array<{snapshot_id: string; captured_at: string}>;

          rows.forEach((row, idx) => {
            // Always preserve the latest snapshot per URL
            if (idx === 0) {
              preserved += 1;
              return;
            }
            const exceedsCount = idx >= maxPerUrl;
            const exceedsAge = retentionDays > 0 && row.captured_at < cutoffIso;
            if (exceedsCount || exceedsAge) {
              idsToDelete.push(row.snapshot_id);
            } else {
              preserved += 1;
            }
          });
        }

        let deletedChanges = 0;
        let deletedSnapshots = 0;
        for (const id of idsToDelete) {
          const cDel = db
            .prepare(
              `DELETE FROM temporal_changes
               WHERE tenant_id = ? AND (previous_snapshot_id = ? OR current_snapshot_id = ?)`
            )
            .run(input.tenantId, id, id);
          deletedChanges += Number(cDel.changes ?? 0);

          const sDel = db
            .prepare(`DELETE FROM temporal_snapshots WHERE tenant_id = ? AND snapshot_id = ?`)
            .run(input.tenantId, id);
          deletedSnapshots += Number(sDel.changes ?? 0);
        }

        // Garbage-collect orphaned content blobs no longer referenced by any snapshot
        const blobDel = db
          .prepare(
            `DELETE FROM temporal_content_blobs
             WHERE content_hash NOT IN (SELECT content_hash FROM temporal_snapshots)
               AND content_hash NOT IN (SELECT normalized_hash FROM temporal_snapshots)
               AND content_hash NOT IN (SELECT raw_html_hash FROM temporal_snapshots WHERE raw_html_hash IS NOT NULL)`
          )
          .run();

        db.exec('COMMIT');
        return {
          tenantId: input.tenantId,
          deletedSnapshots,
          deletedChanges,
          deletedBlobs: Number(blobDel.changes ?? 0),
          preservedSnapshots: preserved,
        };
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    }

    // PostgreSQL path
    let deletedSnapshots = 0;
    let deletedChanges = 0;
    let deletedBlobs = 0;
    let preserved = 0;

    await backend.db.runInTransaction(async () => {
      const urlsRes = await backend.db.executeQuery<{canonical_url: string}>(
        `SELECT DISTINCT canonical_url FROM temporal_snapshots WHERE tenant_id = $1`,
        [input.tenantId]
      );
      const idsToDelete: string[] = [];
      for (const u of urlsRes.rows) {
        const rowsRes = await backend.db.executeQuery<{snapshot_id: string; captured_at: string}>(
          `SELECT snapshot_id, captured_at FROM temporal_snapshots
           WHERE tenant_id = $1 AND canonical_url = $2
           ORDER BY captured_at DESC`,
          [input.tenantId, u.canonical_url]
        );
        rowsRes.rows.forEach((row, idx) => {
          if (idx === 0) {
            preserved += 1;
            return;
          }
          const exceedsCount = idx >= maxPerUrl;
          const exceedsAge = retentionDays > 0 && row.captured_at < cutoffIso;
          if (exceedsCount || exceedsAge) idsToDelete.push(row.snapshot_id);
          else preserved += 1;
        });
      }
      for (const id of idsToDelete) {
        const cDel = await backend.db.executeQuery(
          `DELETE FROM temporal_changes
           WHERE tenant_id = $1 AND (previous_snapshot_id = $2 OR current_snapshot_id = $2)`,
          [input.tenantId, id]
        );
        deletedChanges += Number(cDel.rowCount ?? 0);
        const sDel = await backend.db.executeQuery(
          `DELETE FROM temporal_snapshots WHERE tenant_id = $1 AND snapshot_id = $2`,
          [input.tenantId, id]
        );
        deletedSnapshots += Number(sDel.rowCount ?? 0);
      }
      const bDel = await backend.db.executeQuery(
        `DELETE FROM temporal_content_blobs
         WHERE content_hash NOT IN (SELECT content_hash FROM temporal_snapshots)
           AND content_hash NOT IN (SELECT normalized_hash FROM temporal_snapshots)
           AND content_hash NOT IN (SELECT raw_html_hash FROM temporal_snapshots WHERE raw_html_hash IS NOT NULL)`
      );
      deletedBlobs = Number(bDel.rowCount ?? 0);
    });

    return {
      tenantId: input.tenantId,
      deletedSnapshots,
      deletedChanges,
      deletedBlobs,
      preservedSnapshots: preserved,
    };
  }
}
