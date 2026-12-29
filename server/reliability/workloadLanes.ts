/**
 * OriginZero Phase 8 — Workload Isolation Lanes.
 *
 * Isolates traffic into three explicit lanes so bulk background work (watch
 * checks, dataset generation, shadow retrieval, eval runs) never starves
 * interactive console/API users, and a single tenant's agent burst cannot
 * exhaust the agent lane.
 *
 * Guarantees:
 *  - `interactive`: reserved capacity; rejects with LaneSaturatedError (429 + Retry-After) only when truly full.
 *  - `agent`: isolated from background + per-tenant concurrency fairness (`tenantMaxConcurrency`).
 *  - `background`: bounded concurrency; queues instead of rejecting until `backgroundQueueLimit` is hit.
 *  - `getSnapshot()` returns counts only — no tenant IDs, URLs, or internal details.
 */

export type WorkloadLane = 'interactive' | 'agent' | 'background';

export interface WorkloadLaneConfig {
  interactiveMaxConcurrent?: number;
  agentMaxConcurrent?: number;
  backgroundMaxConcurrent?: number;
  liveInteractiveAgentRatioPct?: number;
  backgroundQueueLimit?: number;
}

export interface LaneStats {
  active: number;
  queued: number;
}

export interface WorkloadLanesSnapshot {
  interactive: LaneStats;
  agent: LaneStats;
  background: LaneStats;
}

export class LaneSaturatedError extends Error {
  readonly code = 'LANE_SATURATED';
  readonly lane: WorkloadLane;
  readonly retryAfterSeconds: number;
  readonly retryable = true;

  constructor(lane: WorkloadLane, message?: string, retryAfterSeconds = 2) {
    super(
      message ||
        `Workload lane "${lane}" is temporarily saturated. Retry after ${retryAfterSeconds}s.`
    );
    this.name = 'LaneSaturatedError';
    this.lane = lane;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface AcquireOptions {
  tenantId?: string;
  tenantMaxConcurrency?: number;
  signal?: AbortSignal;
}

export class WorkloadLaneController {
  readonly interactiveMax: number;
  readonly agentMax: number;
  readonly backgroundMax: number;
  readonly liveInteractiveAgentRatioPct: number;
  readonly backgroundQueueLimit: number;

  private activeCounts: Record<WorkloadLane, number> = {
    interactive: 0,
    agent: 0,
    background: 0,
  };
  private queuedCounts: Record<WorkloadLane, number> = {
    interactive: 0,
    agent: 0,
    background: 0,
  };
  private readonly agentTenantActive = new Map<string, number>();
  private readonly backgroundWaiters: Array<() => void> = [];

  constructor(config: WorkloadLaneConfig = {}) {
    this.interactiveMax = Math.max(1, config.interactiveMaxConcurrent ?? 24);
    this.agentMax = Math.max(1, config.agentMaxConcurrent ?? 16);
    this.backgroundMax = Math.max(1, config.backgroundMaxConcurrent ?? 8);
    this.liveInteractiveAgentRatioPct = Math.max(
      50,
      Math.min(95, config.liveInteractiveAgentRatioPct ?? 70)
    );
    this.backgroundQueueLimit = Math.max(1, config.backgroundQueueLimit ?? 64);
  }

  /**
   * Computes reserved LIVE-tier browser slot split for a given total browser pool.
   * Defaults to 70% interactive+agent / 30% background (at least 1 slot for interactive+agent).
   */
  getLiveSlotSplit(totalSlots: number): {interactiveAgentSlots: number; backgroundSlots: number} {
    const safeTotal = Math.max(1, Math.trunc(totalSlots));
    if (safeTotal === 1) {
      return {interactiveAgentSlots: 1, backgroundSlots: 0};
    }
    const interactiveAgentSlots = Math.max(
      1,
      Math.min(
        safeTotal - 1,
        Math.round((safeTotal * this.liveInteractiveAgentRatioPct) / 100)
      )
    );
    return {
      interactiveAgentSlots,
      backgroundSlots: Math.max(1, safeTotal - interactiveAgentSlots),
    };
  }

  getMaxForLane(lane: WorkloadLane): number {
    if (lane === 'interactive') return this.interactiveMax;
    if (lane === 'agent') return this.agentMax;
    return this.backgroundMax;
  }

  async acquire(lane: WorkloadLane, options: AcquireOptions = {}): Promise<() => void> {
    if (lane === 'interactive') {
      if (this.activeCounts.interactive >= this.interactiveMax) {
        throw new LaneSaturatedError(
          'interactive',
          'Interactive lane is temporarily saturated. Please retry shortly.',
          2
        );
      }
      this.activeCounts.interactive += 1;
      return this.createReleaser('interactive');
    }

    if (lane === 'agent') {
      const tenantId = options.tenantId?.trim() || 'anonymous';
      const defaultShare = Math.max(1, Math.floor(this.agentMax / 2));
      const tenantCap = Math.max(
        1,
        Math.min(this.agentMax, options.tenantMaxConcurrency ?? defaultShare)
      );
      const currentTenantActive = this.agentTenantActive.get(tenantId) ?? 0;

      if (currentTenantActive >= tenantCap) {
        throw new LaneSaturatedError(
          'agent',
          `Tenant concurrency limit (${tenantCap}) reached in agent lane.`,
          2
        );
      }
      if (this.activeCounts.agent >= this.agentMax) {
        throw new LaneSaturatedError(
          'agent',
          'Agent lane is temporarily saturated. Please retry shortly.',
          2
        );
      }

      this.activeCounts.agent += 1;
      this.agentTenantActive.set(tenantId, currentTenantActive + 1);
      return this.createReleaser('agent', tenantId);
    }

    // Background lane: queues rather than rejecting immediately
    if (this.activeCounts.background < this.backgroundMax) {
      this.activeCounts.background += 1;
      return this.createReleaser('background');
    }

    if (this.backgroundWaiters.length >= this.backgroundQueueLimit) {
      throw new LaneSaturatedError(
        'background',
        'Background work queue is full. Retry after active jobs complete.',
        5
      );
    }

    this.queuedCounts.background += 1;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const idx = this.backgroundWaiters.indexOf(grant);
        if (idx >= 0) {
          this.backgroundWaiters.splice(idx, 1);
          this.queuedCounts.background = Math.max(0, this.queuedCounts.background - 1);
        }
        reject(new Error('Background lane wait aborted.'));
      };
      const grant = () => {
        if (settled) return;
        settled = true;
        options.signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      options.signal?.addEventListener('abort', onAbort, {once: true});
      this.backgroundWaiters.push(grant);
    });

    return this.createReleaser('background');
  }

  async run<T>(
    lane: WorkloadLane,
    fn: () => Promise<T>,
    options: AcquireOptions = {}
  ): Promise<T> {
    const release = await this.acquire(lane, options);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  getSnapshot(): WorkloadLanesSnapshot {
    return {
      interactive: {
        active: this.activeCounts.interactive,
        queued: this.queuedCounts.interactive,
      },
      agent: {
        active: this.activeCounts.agent,
        queued: this.queuedCounts.agent,
      },
      background: {
        active: this.activeCounts.background,
        queued: this.queuedCounts.background,
      },
    };
  }

  private createReleaser(lane: WorkloadLane, tenantId?: string): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      if (lane === 'agent' && tenantId) {
        const current = this.agentTenantActive.get(tenantId) ?? 0;
        if (current <= 1) {
          this.agentTenantActive.delete(tenantId);
        } else {
          this.agentTenantActive.set(tenantId, current - 1);
        }
      }

      if (lane === 'background' && this.backgroundWaiters.length > 0) {
        // Hand the active slot directly to the next queued background job
        const next = this.backgroundWaiters.shift()!;
        this.queuedCounts.background = Math.max(0, this.queuedCounts.background - 1);
        next();
        return;
      }

      this.activeCounts[lane] = Math.max(0, this.activeCounts[lane] - 1);
    };
  }
}

export function classifyAuthModeToLane(authMode?: string | null): WorkloadLane {
  if (authMode === 'api_key') return 'agent';
  return 'interactive';
}
