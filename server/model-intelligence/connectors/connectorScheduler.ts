/**
 * OriginZero Model Intelligence — Connector Polling Scheduler.
 *
 * Mirrors the reliability design of `TemporalMonitorScheduler` using the existing
 * `ConcurrencySemaphore` and `OriginCircuitBreaker` without touching `server/temporal/*`.
 */
import {ConcurrencySemaphore, OriginCircuitBreaker} from '../../reliability/resilience.ts';
import type {ConnectorService} from './connectorService.ts';

export class ConnectorScheduler {
  private readonly service: ConnectorService;
  private readonly pollIntervalMs: number;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly breaker: OriginCircuitBreaker;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(options: {
    service: ConnectorService;
    pollIntervalMs?: number;
    maxConcurrent?: number;
  }) {
    this.service = options.service;
    this.pollIntervalMs = Math.max(5_000, options.pollIntervalMs ?? 60_000);
    this.semaphore = new ConcurrencySemaphore(Math.max(1, options.maxConcurrent ?? 3));
    this.breaker = new OriginCircuitBreaker(3, 60_000);
  }

  start(): void {
    if (this.timer) return;
    if (process.env.ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED === 'false') return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  async tick(nowIso = new Date().toISOString()): Promise<{dueConnectors: number; retriedJobs: number}> {
    if (this.ticking) return {dueConnectors: 0, retriedJobs: 0};
    this.ticking = true;
    let dueConnectors = 0;
    let retriedJobs = 0;

    try {
      const retryJobs = await this.service.store.listDueRetryJobs(nowIso, 10);
      for (const job of retryJobs) {
        if (!this.semaphore.tryAcquire()) break;
        retriedJobs += 1;
        void this.service
          .runSync({
            tenantId: job.tenantId,
            connectorId: job.connectorId,
            triggerType: job.triggerType,
            syncMode: job.syncMode,
            existingJobId: job.jobId,
          })
          .finally(() => this.semaphore.release());
      }

      const due = await this.service.store.listDueConnectors(nowIso, 10);
      for (const c of due) {
        try {
          this.breaker.assertAllowed(c.connectorId);
        } catch {
          continue;
        }
        if (!this.semaphore.tryAcquire()) break;
        dueConnectors += 1;
        void this.service
          .runSync({
            tenantId: c.tenantId,
            connectorId: c.connectorId,
            triggerType: 'scheduled',
          })
          .then((res) => {
            if (res.status === 'failed' || res.status === 'dead_letter') {
              this.breaker.recordFailure(c.connectorId);
            } else {
              this.breaker.recordSuccess(c.connectorId);
            }
          })
          .catch(() => this.breaker.recordFailure(c.connectorId))
          .finally(() => this.semaphore.release());
      }
    } finally {
      this.ticking = false;
    }
    return {dueConnectors, retriedJobs};
  }
}
