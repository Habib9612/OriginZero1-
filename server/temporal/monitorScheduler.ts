/**
 * OriginZero Temporal Intelligence — Polite Monitoring Scheduler.
 *
 * Mirrors DiscoveryScheduler conventions:
 *  - ConcurrencySemaphore (capped concurrent checks)
 *  - OriginCircuitBreaker (per-host failure isolation)
 *  - Unref'd interval timer (never blocks graceful shutdown)
 *  - Deterministic `tick(nowIso)` method for unit & integration tests
 */
import {logStructured} from '../observability/telemetry.ts';
import {ConcurrencySemaphore, OriginCircuitBreaker} from '../reliability/resilience.ts';
import type {TemporalIntelligenceService} from './snapshotService.ts';

export interface TemporalMonitorSchedulerOptions {
  service: TemporalIntelligenceService;
  enabled?: boolean;
  tickMs?: number;
  maxConcurrentChecks?: number;
}

export class TemporalMonitorScheduler {
  private readonly service: TemporalIntelligenceService;
  private readonly enabled: boolean;
  private readonly tickMs: number;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly circuitBreaker = new OriginCircuitBreaker(3, 60_000);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(options: TemporalMonitorSchedulerOptions) {
    this.service = options.service;
    this.enabled = options.enabled ?? false;
    this.tickMs = Math.max(5_000, options.tickMs ?? 60_000);
    this.semaphore = new ConcurrencySemaphore(
      Math.max(1, Math.min(4, options.maxConcurrentChecks ?? 2))
    );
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

  async tick(nowIso = new Date().toISOString()): Promise<{processed: number; skipped: number}> {
    if (this.running) return {processed: 0, skipped: 0};
    this.running = true;
    let processed = 0;
    let skipped = 0;

    try {
      const due = await this.service.store.listDueMonitors(nowIso, 10);
      for (const monitor of due) {
        if (!this.semaphore.tryAcquire()) {
          skipped += 1;
          break;
        }
        let host = monitor.canonicalUrl;
        try {
          host = new URL(monitor.canonicalUrl).hostname;
        } catch {}

        try {
          this.circuitBreaker.assertAllowed(host);
        } catch {
          skipped += 1;
          this.semaphore.release();
          continue;
        }

        try {
          const {check} = await this.service.runMonitorCheck(monitor, {
            nowMs: Date.parse(nowIso) || Date.now(),
          });
          if (check.outcome === 'failed') {
            this.circuitBreaker.recordFailure(host);
          } else {
            this.circuitBreaker.recordSuccess(host);
          }
          processed += 1;
        } catch (err) {
          this.circuitBreaker.recordFailure(host);
          logStructured('warn', 'temporal_monitor_tick_failed', {
            monitorId: monitor.monitorId,
            error: err instanceof Error ? err.message : 'Unknown error',
          });
        } finally {
          this.semaphore.release();
        }
      }
    } finally {
      this.running = false;
    }

    return {processed, skipped};
  }
}
