/**
 * OriginZero Temporal Intelligence — Snapshot, Comparison, Evidence & Monitoring Service.
 *
 * Strictly reuses IntelligenceEngine (GHOST -> LITE -> EDGE -> LIVE) and OriginZero's
 * existing SSRF validation, conditional HTTP revalidation (ETag / Last-Modified),
 * and tenant boundaries. Never introduces an unguarded URL fetcher.
 */
import crypto from 'node:crypto';
import type {IntelligenceEngine} from '../intelligence/routerEngine.ts';
import {logStructured} from '../observability/telemetry.ts';
import {normalizeAndValidateUrlSyntax, SsrfBlockedError} from '../security/ssrf.ts';
import {compareSnapshots, formatComparisonAsMarkdown} from './changeDetector.ts';
import {
  canonicalizeTemporalUrl,
  prepareOptionalRawHtml,
  prepareSnapshotContent,
  sanitizeTemporalMetadata,
  sha256Hex,
} from './normalizer.ts';
import {TemporalStore} from './temporalStore.ts';
import {
  DEFAULT_MAX_SNAPSHOTS_PER_URL,
  DEFAULT_MONITOR_INTERVAL_SEC,
  DEFAULT_RETENTION_DAYS,
  MAX_MONITOR_INTERVAL_SEC,
  MIN_MONITOR_INTERVAL_SEC_PROD,
  MIN_MONITOR_INTERVAL_SEC_TEST,
  TEMPORAL_EXTRACTION_VERSION,
  type TemporalCaptureInput,
  type TemporalCaptureResult,
  type TemporalChangeRecord,
  type TemporalComparisonResult,
  type TemporalMonitorCheckRecord,
  type TemporalMonitorRecord,
  type TemporalRetentionPolicyInput,
  type TemporalRetentionResult,
  type TemporalSeverity,
  type TemporalSnapshot,
  type TemporalSnapshotSummary,
} from './types.ts';

const SEVERITY_ORDER: Record<TemporalSeverity, number> = {
  insignificant: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export interface TemporalServiceOptions {
  engine: IntelligenceEngine;
  store?: TemporalStore;
  allowLoopbackForTests?: boolean;
  archiveRawHtmlEnabled?: boolean;
  onChangeNotification?: (payload: {
    monitor: TemporalMonitorRecord;
    changes: TemporalChangeRecord[];
    snapshot: TemporalSnapshotSummary;
  }) => Promise<void> | void;
}

/**
 * Simple deterministic robots.txt parser supporting User-agent: * / OriginZero
 * and Disallow prefix rules.
 */
export function isPathDisallowedByRobots(robotsTxt: string, pathname: string): boolean {
  if (!robotsTxt || !robotsTxt.trim()) return false;
  const normalized = robotsTxt
    .replace(/\\([*_])/g, '$1')
    .replace(/(^|\s)(User-agent|Disallow|Allow|Sitemap|Crawl-delay)\s*:/gi, '\n$2:');
  const lines = normalized.split(/\r?\n/);
  let appliesToUs = false;
  let sawRuleInGroup = false;
  const disallows: string[] = [];
  const allows: string[] = [];

  for (const rawLine of lines) {
    const clean = rawLine.replace(/#.*$/, '').trim();
    if (!clean) continue;
    const colon = clean.indexOf(':');
    if (colon < 0) continue;
    const directive = clean.slice(0, colon).trim().toLowerCase();
    const value = clean.slice(colon + 1).trim();

    if (directive === 'user-agent') {
      if (sawRuleInGroup) {
        appliesToUs = false;
        sawRuleInGroup = false;
      }
      const ua = value.toLowerCase();
      if (ua === '*' || ua.includes('originzero')) {
        appliesToUs = true;
      }
    } else if (appliesToUs && (directive === 'disallow' || directive === 'allow')) {
      sawRuleInGroup = true;
      if (!value) continue;
      if (directive === 'disallow') disallows.push(value);
      else allows.push(value);
    }
  }

  let longestDisallow = -1;
  for (const rule of disallows) {
    if (pathname.startsWith(rule) && rule.length > longestDisallow) {
      longestDisallow = rule.length;
    }
  }
  if (longestDisallow < 0) return false;

  let longestAllow = -1;
  for (const rule of allows) {
    if (pathname.startsWith(rule) && rule.length > longestAllow) {
      longestAllow = rule.length;
    }
  }
  return longestDisallow > longestAllow;
}

export class TemporalIntelligenceService {
  private readonly engine: IntelligenceEngine;
  readonly store: TemporalStore;
  private readonly allowLoopbackForTests: boolean;
  private readonly archiveRawHtmlEnabled: boolean;
  private readonly onChangeNotification?: TemporalServiceOptions['onChangeNotification'];

  // Coalesce simultaneous captures for the same (tenantId, canonicalUrl)
  private readonly inflightCaptures = new Map<string, Promise<TemporalCaptureResult>>();

  constructor(options: TemporalServiceOptions) {
    this.engine = options.engine;
    this.store = options.store ?? new TemporalStore();
    this.allowLoopbackForTests = Boolean(options.allowLoopbackForTests);
    this.archiveRawHtmlEnabled =
      options.archiveRawHtmlEnabled ??
      process.env.ORIGINZERO_TEMPORAL_ARCHIVE_HTML === 'true';
    this.onChangeNotification = options.onChangeNotification;
  }

  private minIntervalSeconds(): number {
    return this.allowLoopbackForTests
      ? MIN_MONITOR_INTERVAL_SEC_TEST
      : MIN_MONITOR_INTERVAL_SEC_PROD;
  }

  /**
   * Checks robots.txt politely via the existing SSRF-safe retrieval engine.
   * Fails open (allows) if robots.txt returns 404 or is unavailable so legitimate
   * public monitoring still works while honoring explicit Disallow rules.
   */
  async checkRobotsAllowed(
    tenantId: string,
    targetUrl: string,
    allowLoopback = this.allowLoopbackForTests
  ): Promise<boolean> {
    try {
      const parsed = new URL(targetUrl);
      const robotsUrl = `${parsed.protocol}//${parsed.host}/robots.txt`;
      const res = await this.engine.retrieve({
        tenantId,
        tenantConcurrencyLimit: 4,
        url: robotsUrl,
        policy: 'balanced',
        bypassCache: false,
        allowBrowser: false,
        maxAgeSeconds: 3600,
        ssrfOptions: allowLoopback ? {allowLoopbackForTests: true} : undefined,
      });
      if (res.httpStatus !== 200 || !res.markdown) return true;
      return !isPathDisallowedByRobots(res.markdown, parsed.pathname);
    } catch {
      return true;
    }
  }

  /**
   * Captures an immutable snapshot using OriginZero's existing retrieval pipeline.
   * Automatically compares against the tenant's previous snapshot for that canonical URL
   * and records reproducible, evidence-backed changes when substantive differences occur.
   */
  async captureSnapshot(input: TemporalCaptureInput): Promise<TemporalCaptureResult> {
    const allowLoopback = input.allowLoopbackForTests ?? this.allowLoopbackForTests;
    const {canonicalUrl, originalUrl} = canonicalizeTemporalUrl(input.url, {
      allowLoopbackForTests: allowLoopback,
    });

    const lockKey = `${input.tenantId}::${canonicalUrl}`;
    const existingInflight = this.inflightCaptures.get(lockKey);
    if (existingInflight) {
      // Wait briefly for concurrent identical capture so writes serialize cleanly,
      // then run the caller's capture against the updated baseline.
      await existingInflight.catch(() => {});
    }

    const promise = this.executeCapture(input, canonicalUrl, originalUrl, allowLoopback);
    this.inflightCaptures.set(lockKey, promise);
    try {
      return await promise;
    } finally {
      if (this.inflightCaptures.get(lockKey) === promise) {
        this.inflightCaptures.delete(lockKey);
      }
    }
  }

  private async executeCapture(
    input: TemporalCaptureInput,
    canonicalUrl: string,
    originalUrl: string,
    allowLoopback: boolean
  ): Promise<TemporalCaptureResult> {
    const previousSnapshot = await this.store.getLatestSnapshotForUrl(
      input.tenantId,
      canonicalUrl
    );

    const retrieved = await this.engine.retrieve({
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      tenantConcurrencyLimit: Math.max(1, input.concurrencyLimit ?? 4),
      url: originalUrl,
      policy: input.policy ?? 'max_freshness',
      bypassCache: input.bypassCache ?? false,
      allowBrowser: input.allowBrowser ?? true,
      maxAgeSeconds: 0,
      ssrfOptions: allowLoopback ? {allowLoopbackForTests: true} : undefined,
    });

    if (retrieved.decision?.resultStatus === 'access_restricted') {
      throw Object.assign(
        new Error(
          retrieved.reason ||
            'Origin enforced an access restriction; OriginZero respects origin boundaries without bypass.'
        ),
        {statusCode: retrieved.httpStatus || 403, code: 'ACCESS_RESTRICTED'}
      );
    }
    if (retrieved.decision?.resultStatus !== 'success') {
      throw Object.assign(
        new Error(retrieved.reason || `Retrieval failed (HTTP ${retrieved.httpStatus}).`),
        {statusCode: retrieved.httpStatus || 502, code: 'RETRIEVAL_FAILED'}
      );
    }

    // Read conditional HTTP validators (ETag / Last-Modified) from GHOST cache entry if available
    let sourceEtag: string | null = input.sourceEtag ?? null;
    let sourceLastModified: string | null = input.sourceLastModified ?? null;
    try {
      const cached = await this.engine.ghost.lookup(input.tenantId, originalUrl, 'lowest_latency', {
        maxAgeSeconds: 86_400,
      });
      if (cached.kind !== 'miss') {
        sourceEtag = sourceEtag ?? cached.entry.etag ?? null;
        sourceLastModified = sourceLastModified ?? cached.entry.lastModified ?? null;
      }
    } catch {
      // Non-fatal metadata enrichment
    }

    const extractedRaw = String(retrieved.markdown || '');
    const prepared = prepareSnapshotContent(extractedRaw);
    const shouldArchiveHtml =
      Boolean(input.archiveRawHtml) && this.archiveRawHtmlEnabled;
    const rawHtmlSource =
      shouldArchiveHtml && typeof (retrieved as any).rawHtml === 'string'
        ? prepareOptionalRawHtml((retrieved as any).rawHtml)
        : null;
    const rawHtmlHash = rawHtmlSource ? sha256Hex(rawHtmlSource) : null;

    const title =
      typeof retrieved.structuredJson?.title === 'string'
        ? retrieved.structuredJson.title.trim().slice(0, 300)
        : '';

    const metadata = sanitizeTemporalMetadata(
      retrieved.structuredJson,
      prepared.normalizedContent,
      {
        truncated: prepared.truncated,
        originalBytes: prepared.originalBytes,
        rawHtmlArchived: Boolean(rawHtmlSource),
      }
    );

    const capturedAt = new Date().toISOString();
    const snapshotId = `snp_${crypto.randomUUID().slice(0, 12)}`;

    const summary = await this.store.saveSnapshot({
      snapshotId,
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      canonicalUrl,
      originalUrl,
      capturedAt,
      title,
      extractedContent: prepared.extractedContent,
      normalizedContent: prepared.normalizedContent,
      contentHash: prepared.contentHash,
      normalizedHash: prepared.normalizedHash,
      rawHtml: rawHtmlSource,
      rawHtmlHash,
      metadata,
      retrievalStrategy: retrieved.selectedLayer,
      qualityScore: Math.round(retrieved.qualityScore ?? 0),
      httpStatus: retrieved.httpStatus ?? null,
      sourceLastModified,
      sourceEtag,
      extractionVersion: TEMPORAL_EXTRACTION_VERSION,
      truncated: prepared.truncated,
    });

    let changes: TemporalChangeRecord[] = [];
    let unchanged = false;

    if (previousSnapshot) {
      const currentFull: TemporalSnapshot = {
        ...summary,
        extractedContent: prepared.extractedContent,
        normalizedContent: prepared.normalizedContent,
      };
      const comparison = compareSnapshots(previousSnapshot, currentFull, {
        monitorId: input.monitorId ?? null,
        lastObservedUnchangedAt: previousSnapshot.capturedAt,
        ignoredNoiseCount: prepared.ignoredNoiseLines,
        detectedAt: capturedAt,
      });
      unchanged = comparison.identical || comparison.insignificantOnly || comparison.changes.length === 0;
      changes = comparison.changes;
      if (changes.length > 0) {
        await this.store.saveChanges(changes);
      }
    }

    const previousSummary = previousSnapshot
      ? (({extractedContent: _e, normalizedContent: _n, rawHtml: _r, ...rest}) => rest)(previousSnapshot)
      : null;

    return {
      snapshot: summary,
      previousSnapshot: previousSummary,
      deduplicated: summary.deduplicated,
      unchanged,
      changes,
      ignoredNoiseCount: prepared.ignoredNoiseLines,
    };
  }

  async getHistory(input: {
    tenantId: string;
    url?: string;
    projectId?: string | null;
    limit?: number;
    offset?: number;
  }): Promise<{canonicalUrl: string | null; items: TemporalSnapshotSummary[]; total: number}> {
    let canonicalUrl: string | undefined;
    if (input.url && input.url.trim()) {
      canonicalUrl = canonicalizeTemporalUrl(input.url, {
        allowLoopbackForTests: this.allowLoopbackForTests,
      }).canonicalUrl;
    }
    const res = await this.store.listSnapshots({
      tenantId: input.tenantId,
      canonicalUrl,
      projectId: input.projectId,
      limit: input.limit,
      offset: input.offset,
    });
    return {
      canonicalUrl: canonicalUrl ?? null,
      items: res.items,
      total: res.total,
    };
  }

  async getSnapshot(
    tenantId: string,
    snapshotId: string,
    options: {includeRawHtml?: boolean} = {}
  ): Promise<TemporalSnapshot | null> {
    return this.store.getSnapshotById(tenantId, snapshotId, options);
  }

  async compare(input: {
    tenantId: string;
    previousSnapshotId?: string;
    currentSnapshotId?: string;
    url?: string;
    format?: 'json' | 'markdown';
  }): Promise<{comparison: TemporalComparisonResult; markdown?: string}> {
    let prev: TemporalSnapshot | null = null;
    let curr: TemporalSnapshot | null = null;

    if (input.previousSnapshotId && input.currentSnapshotId) {
      prev = await this.store.getSnapshotById(input.tenantId, input.previousSnapshotId);
      curr = await this.store.getSnapshotById(input.tenantId, input.currentSnapshotId);
      if (!prev || !curr) {
        throw Object.assign(new Error('One or both snapshots were not found for this tenant.'), {
          statusCode: 404,
          code: 'SNAPSHOT_NOT_FOUND',
        });
      }
    } else if (input.url) {
      const {canonicalUrl} = canonicalizeTemporalUrl(input.url, {
        allowLoopbackForTests: this.allowLoopbackForTests,
      });
      const list = await this.store.listSnapshots({
        tenantId: input.tenantId,
        canonicalUrl,
        limit: 2,
      });
      if (list.items.length < 2) {
        throw Object.assign(
          new Error('At least two snapshots are required to compare versions for this URL.'),
          {statusCode: 400, code: 'INSUFFICIENT_SNAPSHOTS'}
        );
      }
      curr = await this.store.getSnapshotById(input.tenantId, list.items[0].snapshotId);
      prev = await this.store.getSnapshotById(input.tenantId, list.items[1].snapshotId);
      if (!prev || !curr) {
        throw Object.assign(new Error('Snapshot content could not be loaded.'), {
          statusCode: 500,
          code: 'SNAPSHOT_LOAD_ERROR',
        });
      }
    } else {
      throw Object.assign(
        new Error('Provide either (previousSnapshotId and currentSnapshotId) or url.'),
        {statusCode: 400, code: 'INVALID_REQUEST'}
      );
    }

    const comparison = compareSnapshots(prev, curr, {
      lastObservedUnchangedAt: prev.capturedAt,
    });
    return {
      comparison,
      ...(input.format === 'markdown' ? {markdown: formatComparisonAsMarkdown(comparison)} : {}),
    };
  }

  async getChanges(input: {
    tenantId: string;
    projectId?: string | null;
    url?: string;
    severity?: TemporalSeverity;
    changeType?: string;
    monitorId?: string;
    fromIso?: string;
    toIso?: string;
    limit?: number;
    offset?: number;
  }) {
    let canonicalUrl: string | undefined;
    if (input.url && input.url.trim()) {
      canonicalUrl = canonicalizeTemporalUrl(input.url, {
        allowLoopbackForTests: this.allowLoopbackForTests,
      }).canonicalUrl;
    }
    return this.store.listChanges({
      tenantId: input.tenantId,
      projectId: input.projectId,
      canonicalUrl,
      severity: input.severity,
      changeType: input.changeType,
      monitorId: input.monitorId,
      fromIso: input.fromIso,
      toIso: input.toIso,
      limit: input.limit,
      offset: input.offset,
    });
  }

  async createOrUpdateMonitor(input: {
    tenantId: string;
    projectId?: string | null;
    url: string;
    label?: string | null;
    intervalSeconds?: number;
    respectRobots?: boolean;
    notifyOnSeverity?: TemporalSeverity;
    webhookUrl?: string | null;
    captureImmediately?: boolean;
    allowLoopbackForTests?: boolean;
  }): Promise<{monitor: TemporalMonitorRecord; initialCapture?: TemporalCaptureResult}> {
    const allowLoopback = input.allowLoopbackForTests ?? this.allowLoopbackForTests;
    const {canonicalUrl, originalUrl} = canonicalizeTemporalUrl(input.url, {
      allowLoopbackForTests: allowLoopback,
    });

    if (input.webhookUrl && input.webhookUrl.trim()) {
      normalizeAndValidateUrlSyntax(input.webhookUrl.trim(), {
        allowLoopbackForTests: allowLoopback,
      });
    }

    const minFloor = this.minIntervalSeconds();
    const intervalSeconds = Math.max(
      minFloor,
      Math.min(MAX_MONITOR_INTERVAL_SEC, Math.round(input.intervalSeconds ?? DEFAULT_MONITOR_INTERVAL_SEC))
    );

    const existing = await this.store.getMonitorByUrl(input.tenantId, canonicalUrl);
    const nowIso = new Date().toISOString();
    const nextCheckAt = new Date(Date.now() + intervalSeconds * 1000).toISOString();

    const monitor = await this.store.upsertMonitor({
      monitorId: existing?.monitorId ?? `mon_${crypto.randomUUID().slice(0, 12)}`,
      tenantId: input.tenantId,
      projectId: input.projectId ?? existing?.projectId ?? null,
      canonicalUrl,
      originalUrl,
      label: input.label ?? existing?.label ?? null,
      intervalSeconds,
      status: 'active',
      respectRobots: input.respectRobots ?? existing?.respectRobots ?? true,
      notifyOnSeverity: input.notifyOnSeverity ?? existing?.notifyOnSeverity ?? 'medium',
      webhookUrl: input.webhookUrl !== undefined ? (input.webhookUrl?.trim() || null) : (existing?.webhookUrl ?? null),
      lastEtag: existing?.lastEtag ?? null,
      lastModifiedHeader: existing?.lastModifiedHeader ?? null,
      lastContentHash: existing?.lastContentHash ?? null,
      lastSnapshotId: existing?.lastSnapshotId ?? null,
      lastCheckAt: existing?.lastCheckAt ?? null,
      lastSuccessAt: existing?.lastSuccessAt ?? null,
      nextCheckAt,
      consecutiveFailures: existing?.consecutiveFailures ?? 0,
      lastError: null,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    });

    if (input.captureImmediately) {
      const initialCapture = await this.runMonitorCheck(monitor, {allowLoopbackForTests: allowLoopback});
      const updated = (await this.store.getMonitorById(input.tenantId, monitor.monitorId)) ?? monitor;
      return {monitor: updated, initialCapture: initialCapture.capture};
    }

    return {monitor};
  }

  async runMonitorCheck(
    monitor: TemporalMonitorRecord,
    opts: {allowLoopbackForTests?: boolean; nowMs?: number} = {}
  ): Promise<{check: TemporalMonitorCheckRecord; capture?: TemporalCaptureResult}> {
    const startMs = Date.now();
    const nowMs = opts.nowMs ?? startMs;
    const nowIso = new Date(nowMs).toISOString();
    const allowLoopback = opts.allowLoopbackForTests ?? this.allowLoopbackForTests;

    try {
      if (monitor.respectRobots) {
        const allowed = await this.checkRobotsAllowed(
          monitor.tenantId,
          monitor.originalUrl,
          allowLoopback
        );
        if (!allowed) {
          const nextIso = new Date(nowMs + monitor.intervalSeconds * 1000).toISOString();
          await this.store.upsertMonitor({
            ...monitor,
            status: 'restricted',
            lastCheckAt: nowIso,
            nextCheckAt: nextIso,
            lastError: 'robots.txt disallows automated monitoring of this path.',
            updatedAt: nowIso,
          });
          const check: TemporalMonitorCheckRecord = {
            checkId: `chk_${crypto.randomUUID().slice(0, 12)}`,
            monitorId: monitor.monitorId,
            tenantId: monitor.tenantId,
            checkedAt: nowIso,
            outcome: 'robots_disallowed',
            httpStatus: null,
            snapshotId: null,
            changesDetected: 0,
            latencyMs: Date.now() - startMs,
            errorMessage: 'Disallowed by robots.txt',
          };
          await this.store.recordMonitorCheck(check);
          return {check};
        }
      }

      const capture = await this.captureSnapshot({
        tenantId: monitor.tenantId,
        projectId: monitor.projectId,
        url: monitor.originalUrl,
        monitorId: monitor.monitorId,
        policy: 'max_freshness',
        bypassCache: false,
        allowBrowser: true,
        allowLoopbackForTests: allowLoopback,
      });

      const is304 = capture.snapshot.httpStatus === 304;
      const outcome: TemporalMonitorCheckRecord['outcome'] = !capture.previousSnapshot
        ? 'snapshot_created'
        : capture.changes.length > 0
        ? 'change_detected'
        : is304
        ? 'unchanged_304'
        : 'unchanged_hash';

      const nextIso = new Date(nowMs + monitor.intervalSeconds * 1000).toISOString();
      const updatedMonitor = await this.store.upsertMonitor({
        ...monitor,
        status: 'active',
        lastEtag: capture.snapshot.sourceEtag ?? monitor.lastEtag,
        lastModifiedHeader: capture.snapshot.sourceLastModified ?? monitor.lastModifiedHeader,
        lastContentHash: capture.snapshot.contentHash,
        lastSnapshotId: capture.snapshot.snapshotId,
        lastCheckAt: nowIso,
        lastSuccessAt: nowIso,
        nextCheckAt: nextIso,
        consecutiveFailures: 0,
        lastError: null,
        updatedAt: nowIso,
      });

      const check: TemporalMonitorCheckRecord = {
        checkId: `chk_${crypto.randomUUID().slice(0, 12)}`,
        monitorId: monitor.monitorId,
        tenantId: monitor.tenantId,
        checkedAt: nowIso,
        outcome,
        httpStatus: capture.snapshot.httpStatus,
        snapshotId: capture.snapshot.snapshotId,
        changesDetected: capture.changes.length,
        latencyMs: Date.now() - startMs,
        errorMessage: null,
      };
      await this.store.recordMonitorCheck(check);

      if (capture.changes.length > 0) {
        const threshold = SEVERITY_ORDER[monitor.notifyOnSeverity ?? 'medium'];
        const notable = capture.changes.filter((c) => SEVERITY_ORDER[c.severity] >= threshold);
        if (notable.length > 0) {
          logStructured('info', 'temporal_change_detected', {
            tenantId: monitor.tenantId,
            monitorId: monitor.monitorId,
            canonicalUrl: monitor.canonicalUrl,
            changesCount: notable.length,
            highestSeverity: notable.reduce<TemporalSeverity>(
              (acc, c) => (SEVERITY_ORDER[c.severity] > SEVERITY_ORDER[acc] ? c.severity : acc),
              'insignificant'
            ),
          });
          if (this.onChangeNotification) {
            await this.onChangeNotification({
              monitor: updatedMonitor,
              changes: notable,
              snapshot: capture.snapshot,
            });
          }
        }
      }

      return {check, capture};
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : 'Monitor check failed.';
      const restricted = err?.code === 'ACCESS_RESTRICTED' || err instanceof SsrfBlockedError;
      const failures = monitor.consecutiveFailures + 1;
      const backoffSec = restricted
        ? Math.max(monitor.intervalSeconds, 86_400)
        : Math.min(7 * 86_400, 900 * 2 ** (failures - 1));
      const nextIso = new Date(nowMs + backoffSec * 1000).toISOString();

      await this.store.upsertMonitor({
        ...monitor,
        status: restricted ? 'restricted' : 'backoff',
        lastCheckAt: nowIso,
        nextCheckAt: nextIso,
        consecutiveFailures: failures,
        lastError: msg.slice(0, 300),
        updatedAt: nowIso,
      });

      const check: TemporalMonitorCheckRecord = {
        checkId: `chk_${crypto.randomUUID().slice(0, 12)}`,
        monitorId: monitor.monitorId,
        tenantId: monitor.tenantId,
        checkedAt: nowIso,
        outcome: restricted ? 'access_restricted' : 'failed',
        httpStatus: err?.statusCode ?? null,
        snapshotId: null,
        changesDetected: 0,
        latencyMs: Date.now() - startMs,
        errorMessage: msg.slice(0, 300),
      };
      await this.store.recordMonitorCheck(check);
      return {check};
    }
  }

  async listMonitors(tenantId: string, projectId?: string | null): Promise<TemporalMonitorRecord[]> {
    return this.store.listMonitors(tenantId, {projectId, includeChecks: true});
  }

  async refreshMonitor(
    tenantId: string,
    monitorId: string
  ): Promise<{monitor: TemporalMonitorRecord; check: TemporalMonitorCheckRecord; capture?: TemporalCaptureResult}> {
    const monitor = await this.store.getMonitorById(tenantId, monitorId);
    if (!monitor) {
      throw Object.assign(new Error('Monitor not found.'), {
        statusCode: 404,
        code: 'MONITOR_NOT_FOUND',
      });
    }
    const {check, capture} = await this.runMonitorCheck(monitor);
    const updated = (await this.store.getMonitorById(tenantId, monitorId)) ?? monitor;
    return {monitor: updated, check, capture};
  }

  async deleteMonitor(tenantId: string, monitorId: string): Promise<boolean> {
    return this.store.deleteMonitor(tenantId, monitorId);
  }

  async applyRetentionPolicy(input: TemporalRetentionPolicyInput): Promise<TemporalRetentionResult> {
    return this.store.applyRetentionPolicy({
      tenantId: input.tenantId,
      retentionDays: input.retentionDays ?? DEFAULT_RETENTION_DAYS,
      maxSnapshotsPerUrl: input.maxSnapshotsPerUrl ?? DEFAULT_MAX_SNAPSHOTS_PER_URL,
      nowIso: input.nowIso,
    });
  }
}
