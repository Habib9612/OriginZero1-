/**
 * OriginZero Phase 5 — Background Watch Scheduler.
 *
 * Uses ConcurrencySemaphore, OriginCircuitBreaker, and unref'd interval timer.
 * Supports deterministic `tick(nowIso)` for tests and never auto-starts unless
 * `ORIGINZERO_WATCH_SCHEDULER_ENABLED=true`.
 */
import {logStructured} from '../observability/telemetry.ts';
import {ConcurrencySemaphore, OriginCircuitBreaker} from '../reliability/resilience.ts';
import type {LeaderElector} from './leaderElection.ts';
import type {WatchService} from './watchService.ts';

export interface WatchSchedulerOptions {
  service: WatchService;
  enabled?: boolean;
  tickMs?: number;
  maxConcurrentChecks?: number;
  leaderElector?: LeaderElector;
}

export class WatchScheduler {
  private readonly service: WatchService;
  private readonly enabled: boolean;
  private readonly tickMs: number;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly circuitBreaker = new OriginCircuitBreaker(3, 60_000);
  private readonly leaderElector?: LeaderElector;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(options: WatchSchedulerOptions) {
    this.service = options.service;
    this.enabled = options.enabled ?? false;
    this.tickMs = Math.max(5_000, options.tickMs ?? 30_000);
    this.semaphore = new ConcurrencySemaphore(
      Math.max(1, Math.min(6, options.maxConcurrentChecks ?? 3))
    );
    this.leaderElector = options.leaderElector;
  }

  start(): void {
    if (!this.enabled || this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.leaderElector) {
      void this.leaderElector.release();
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  async tick(
    nowIso = new Date().toISOString()
  ): Promise<{processed: number; skipped: number; leader: boolean}> {
    if (this.ticking) return {processed: 0, skipped: 0, leader: this.leaderElector?.isLeader() ?? true};
    this.ticking = true;
    let processed = 0;
    let skipped = 0;

    try {
      if (this.leaderElector) {
        const acquired = await this.leaderElector.tryAcquireOrRenew();
        if (!acquired) {
          return {processed: 0, skipped: 0, leader: false};
        }
      }

      const dueTargets = await this.service.store.listDueTargets(nowIso, 15);
      for (const target of dueTargets) {
        if (!this.semaphore.tryAcquire()) {
          skipped += 1;
          break;
        }
        try {
          this.circuitBreaker.assertAllowed(target.hostname);
        } catch {
          skipped += 1;
          this.semaphore.release();
          continue;
        }

        try {
          await this.service.checkTarget(target);
          this.circuitBreaker.recordSuccess(target.hostname);
          processed += 1;
        } catch (err) {
          this.circuitBreaker.recordFailure(target.hostname);
          logStructured('warn', 'fact_stream_scheduler_check_failed', {
            targetId: target.targetId,
            hostname: target.hostname,
            error: err instanceof Error ? err.message : 'Unknown error',
          });
        } finally {
          this.semaphore.release();
        }
      }
    } finally {
      this.ticking = false;
    }

    return {processed, skipped, leader: true};
  }
}
