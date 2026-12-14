import type {IDatabase} from '../db/databaseTypes.ts';
import {getDatabase} from '../db/index.ts';
import type {PersistentDatabase} from '../db/persistentDb.ts';
import {logStructured} from '../observability/telemetry.ts';
import {ConcurrencySemaphore, OriginCircuitBreaker} from '../reliability/resilience.ts';
import {sanitizeRegistryErrorMessage} from './pathMatcher.ts';
import type {DiscoveryScheduleRecord} from './types.ts';

const DEFAULT_PROBE_INTERVAL_SEC = 86_400; // 24 hours
const MIN_PROBE_INTERVAL_SEC = 3_600; // 1 hour floor
const MAX_BACKOFF_SEC = 7 * 86_400; // 7 days
const BASE_BACKOFF_SEC = 900; // 15 minutes

export interface DiscoverySchedulerOptions {
  db?: IDatabase;
  runDiscoveryForHost: (hostname: string) => Promise<{crawlDelaySec: number | null}>;
  enabled?: boolean;
  tickMs?: number;
  maxConcurrentProbes?: number;
  defaultIntervalSec?: number;
}

export class DiscoveryScheduler {
  private readonly injectedDb?: IDatabase;
  private readonly runDiscoveryForHost: (hostname: string) => Promise<{crawlDelaySec: number | null}>;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly circuitBreaker = new OriginCircuitBreaker(3, 60_000);
  private readonly defaultIntervalSec: number;
  private readonly tickMs: number;
  private readonly enabled: boolean;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(options: DiscoverySchedulerOptions) {
    this.injectedDb = options.db;
    this.runDiscoveryForHost = options.runDiscoveryForHost;
    this.enabled = options.enabled ?? false;
    this.tickMs = Math.max(5000, options.tickMs ?? 60_000);
    this.semaphore = new ConcurrencySemaphore(Math.max(1, Math.min(4, options.maxConcurrentProbes ?? 2)));
    this.defaultIntervalSec = Math.max(
      MIN_PROBE_INTERVAL_SEC,
      options.defaultIntervalSec ?? DEFAULT_PROBE_INTERVAL_SEC
    );
  }

  private getDb(): IDatabase {
    return this.injectedDb ?? getDatabase();
  }

  private getSyncSqliteDb(methodName: string): PersistentDatabase {
    const db = this.getDb();
    if (db.driver !== 'sqlite') {
      throw new Error(
        `DiscoveryScheduler.${methodName}() cannot run synchronously on driver "${db.driver}". Use ${methodName}Async().`
      );
    }
    return db as unknown as PersistentDatabase;
  }

  start(): void {
    if (!this.enabled || this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  ensureScheduled(hostname: string, crawlDelaySec: number | null = null): DiscoveryScheduleRecord {
    const db = this.getSyncSqliteDb('ensureScheduled');
    const existing = db.getSirSchedule(hostname);
    if (existing) return existing;

    const now = Date.now();
    const record: DiscoveryScheduleRecord = {
      hostname,
      state: 'idle',
      probeIntervalSec: this.defaultIntervalSec,
      crawlDelaySec,
      consecutiveFailures: 0,
      lastProbeAt: null,
      nextProbeAt: new Date(now + this.defaultIntervalSec * 1000).toISOString(),
      backoffUntil: null,
      lastError: null,
    };
    db.upsertSirSchedule(record);
    return record;
  }

  async ensureScheduledAsync(hostname: string, crawlDelaySec: number | null = null): Promise<DiscoveryScheduleRecord> {
    const db = this.getDb();
    const existing = await db.getSirSchedule(hostname);
    if (existing) return existing;

    const now = Date.now();
    const record: DiscoveryScheduleRecord = {
      hostname,
      state: 'idle',
      probeIntervalSec: this.defaultIntervalSec,
      crawlDelaySec,
      consecutiveFailures: 0,
      lastProbeAt: null,
      nextProbeAt: new Date(now + this.defaultIntervalSec * 1000).toISOString(),
      backoffUntil: null,
      lastError: null,
    };
    await db.upsertSirSchedule(record);
    return record;
  }

  recordProbeSuccess(hostname: string, crawlDelaySec: number | null): DiscoveryScheduleRecord {
    const db = this.getSyncSqliteDb('recordProbeSuccess');
    const existing = db.getSirSchedule(hostname);
    const intervalSec = Math.max(MIN_PROBE_INTERVAL_SEC, existing?.probeIntervalSec ?? this.defaultIntervalSec);
    const now = Date.now();
    const record: DiscoveryScheduleRecord = {
      hostname,
      state: 'idle',
      probeIntervalSec: intervalSec,
      crawlDelaySec: crawlDelaySec ?? existing?.crawlDelaySec ?? null,
      consecutiveFailures: 0,
      lastProbeAt: new Date(now).toISOString(),
      nextProbeAt: new Date(now + intervalSec * 1000).toISOString(),
      backoffUntil: null,
      lastError: null,
    };
    this.circuitBreaker.recordSuccess(hostname);
    db.upsertSirSchedule(record);
    return record;
  }

  async recordProbeSuccessAsync(hostname: string, crawlDelaySec: number | null): Promise<DiscoveryScheduleRecord> {
    const db = this.getDb();
    const existing = await db.getSirSchedule(hostname);
    const intervalSec = Math.max(MIN_PROBE_INTERVAL_SEC, existing?.probeIntervalSec ?? this.defaultIntervalSec);
    const now = Date.now();
    const record: DiscoveryScheduleRecord = {
      hostname,
      state: 'idle',
      probeIntervalSec: intervalSec,
      crawlDelaySec: crawlDelaySec ?? existing?.crawlDelaySec ?? null,
      consecutiveFailures: 0,
      lastProbeAt: new Date(now).toISOString(),
      nextProbeAt: new Date(now + intervalSec * 1000).toISOString(),
      backoffUntil: null,
      lastError: null,
    };
    this.circuitBreaker.recordSuccess(hostname);
    await db.upsertSirSchedule(record);
    return record;
  }

  recordProbeFailure(hostname: string, errorMessage: string, nowMs = Date.now()): DiscoveryScheduleRecord {
    const db = this.getSyncSqliteDb('recordProbeFailure');
    const existing = db.getSirSchedule(hostname);
    const failures = (existing?.consecutiveFailures ?? 0) + 1;
    const backoffSec = Math.min(MAX_BACKOFF_SEC, BASE_BACKOFF_SEC * 2 ** (failures - 1));
    const nextIso = new Date(nowMs + backoffSec * 1000).toISOString();

    const record: DiscoveryScheduleRecord = {
      hostname,
      state: 'backoff',
      probeIntervalSec: existing?.probeIntervalSec ?? this.defaultIntervalSec,
      crawlDelaySec: existing?.crawlDelaySec ?? null,
      consecutiveFailures: failures,
      lastProbeAt: new Date(nowMs).toISOString(),
      nextProbeAt: nextIso,
      backoffUntil: nextIso,
      lastError: sanitizeRegistryErrorMessage(errorMessage),
    };
    this.circuitBreaker.recordFailure(hostname);
    db.upsertSirSchedule(record);
    return record;
  }

  async recordProbeFailureAsync(
    hostname: string,
    errorMessage: string,
    nowMs = Date.now()
  ): Promise<DiscoveryScheduleRecord> {
    const db = this.getDb();
    const existing = await db.getSirSchedule(hostname);
    const failures = (existing?.consecutiveFailures ?? 0) + 1;
    const backoffSec = Math.min(MAX_BACKOFF_SEC, BASE_BACKOFF_SEC * 2 ** (failures - 1));
    const nextIso = new Date(nowMs + backoffSec * 1000).toISOString();

    const record: DiscoveryScheduleRecord = {
      hostname,
      state: 'backoff',
      probeIntervalSec: existing?.probeIntervalSec ?? this.defaultIntervalSec,
      crawlDelaySec: existing?.crawlDelaySec ?? null,
      consecutiveFailures: failures,
      lastProbeAt: new Date(nowMs).toISOString(),
      nextProbeAt: nextIso,
      backoffUntil: nextIso,
      lastError: sanitizeRegistryErrorMessage(errorMessage),
    };
    this.circuitBreaker.recordFailure(hostname);
    await db.upsertSirSchedule(record);
    return record;
  }

  async tick(nowIso = new Date().toISOString()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let processed = 0;

    try {
      const db = this.getDb();
      const due = await db.listDueSirSchedules(nowIso, 4);
      for (const item of due) {
        if (!this.semaphore.tryAcquire()) break;

        try {
          this.circuitBreaker.assertAllowed(item.hostname);
        } catch {
          this.semaphore.release();
          continue;
        }

        processed += 1;
        await db.upsertSirSchedule({...item, state: 'running'});

        try {
          if (item.crawlDelaySec && item.crawlDelaySec > 0 && item.lastProbeAt) {
            const elapsedMs = Date.now() - Date.parse(item.lastProbeAt);
            const minDelayMs = item.crawlDelaySec * 1000;
            if (elapsedMs < minDelayMs) {
              await db.upsertSirSchedule({...item, state: 'idle'});
              continue;
            }
          }

          const res = await this.runDiscoveryForHost(item.hostname);
          await this.recordProbeSuccessAsync(item.hostname, res.crawlDelaySec);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Scheduled discovery failed';
          await this.recordProbeFailureAsync(item.hostname, msg);
          logStructured('warn', 'sir_scheduled_discovery_failed', {
            hostname: item.hostname,
            error: msg,
          });
        } finally {
          this.semaphore.release();
        }
      }
    } finally {
      this.running = false;
    }

    return processed;
  }
}
