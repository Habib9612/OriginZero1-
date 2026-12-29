import Redis from 'ioredis';
import {logStructured} from '../observability/telemetry.ts';

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  backend: 'valkey' | 'memory';
}

export interface RateLimitRedisClient {
  multi: () => {
    zremrangebyscore: (key: string, min: number, max: number) => unknown;
    zcard: (key: string) => unknown;
    zadd: (key: string, score: number, member: string) => unknown;
    pexpire: (key: string, ms: number) => unknown;
    exec: () => Promise<Array<[Error | null, unknown]> | null>;
  };
  zrange: (key: string, start: number, stop: number, withScores: 'WITHSCORES') => Promise<string[]>;
  quit: () => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  connect?: () => Promise<void>;
}

/**
 * Sliding-window rate limiter supporting distributed Valkey/Redis sorted sets
 * when VALKEY_URL / REDIS_URL is configured and ORIGINZERO_VALKEY_RATE_LIMIT != false,
 * with automatic fail-OPEN in-memory fallback (never fails closed on Valkey errors).
 */
export class TenantRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limitPerMin: number;
  private readonly windowMs: number;
  private readonly keyPrefix: string;
  private redisClient: RateLimitRedisClient | null = null;
  private redisHealthy = false;
  private fallbackWarned = false;

  constructor(
    limitPerMin: number,
    windowMs = 60_000,
    options: {
      valkeyUrl?: string | null;
      valkeyEnabled?: boolean;
      keyPrefix?: string;
      redisClient?: RateLimitRedisClient | null;
    } = {}
  ) {
    this.limitPerMin = limitPerMin;
    this.windowMs = windowMs;
    this.keyPrefix = options.keyPrefix ?? 'oz:ratelimit:';
    const valkeyEnabled = options.valkeyEnabled !== false;

    if (valkeyEnabled && options.redisClient) {
      this.redisClient = options.redisClient;
      this.redisHealthy = true;
      return;
    }

    if (valkeyEnabled && options.valkeyUrl) {
      try {
        const client = new Redis(options.valkeyUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: 1500,
        });
        client.on('ready', () => {
          this.redisHealthy = true;
          this.fallbackWarned = false;
        });
        client.on('error', (err) => {
          this.redisHealthy = false;
          if (!this.fallbackWarned) {
            this.fallbackWarned = true;
            logStructured('warn', 'valkey_rate_limiter_fallback', {
              keyPrefix: this.keyPrefix,
              error: err instanceof Error ? err.message : 'Valkey connection error',
            });
          }
        });
        client.on('end', () => {
          this.redisHealthy = false;
        });
        this.redisClient = client as unknown as RateLimitRedisClient;
        void client.connect().catch((err) => {
          this.redisHealthy = false;
          if (!this.fallbackWarned) {
            this.fallbackWarned = true;
            logStructured('warn', 'valkey_rate_limiter_connect_failed', {
              keyPrefix: this.keyPrefix,
              error: err instanceof Error ? err.message : 'Valkey connect failed',
            });
          }
        });
      } catch (err) {
        this.redisClient = null;
        logStructured('warn', 'valkey_rate_limiter_init_failed', {
          keyPrefix: this.keyPrefix,
          error: err instanceof Error ? err.message : 'Valkey init failed',
        });
      }
    }
  }

  getBackendMode(): 'valkey' | 'memory' {
    return this.redisClient && this.redisHealthy ? 'valkey' : 'memory';
  }

  check(key: string): RateLimitDecision {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    const prev = this.hits.get(key) || [];
    const recent = prev.filter((t) => t > windowStart);
    if (recent.length >= this.limitPerMin) {
      this.hits.set(key, recent);
      const resetAt = (recent[0] || now) + this.windowMs;
      return {
        allowed: false,
        limit: this.limitPerMin,
        remaining: 0,
        resetAt,
        backend: 'memory',
      };
    }
    recent.push(now);
    this.hits.set(key, recent);
    // Prune stale keys occasionally to prevent unbounded map growth
    if (this.hits.size > 5000) {
      for (const [k, stamps] of this.hits.entries()) {
        if (!stamps.length || stamps[stamps.length - 1] <= windowStart) {
          this.hits.delete(k);
        }
      }
    }
    return {
      allowed: true,
      limit: this.limitPerMin,
      remaining: Math.max(0, this.limitPerMin - recent.length),
      resetAt: now + this.windowMs,
      backend: 'memory',
    };
  }

  async checkAsync(key: string): Promise<RateLimitDecision> {
    if (!this.redisClient || !this.redisHealthy) {
      return this.check(key);
    }

    const now = Date.now();
    const windowStart = now - this.windowMs;
    const redisKey = `${this.keyPrefix}${key}`;
    const member = `${now}:${Math.random().toString(36).slice(2, 10)}`;

    try {
      const pipeline = this.redisClient.multi();
      pipeline.zremrangebyscore(redisKey, 0, windowStart);
      pipeline.zcard(redisKey);
      const preRes = await pipeline.exec();
      const count = Number(preRes?.[1]?.[1] ?? 0);

      if (count >= this.limitPerMin) {
        const oldest = await this.redisClient.zrange(redisKey, 0, 0, 'WITHSCORES');
        const oldestTs = oldest.length >= 2 ? Number(oldest[1]) : now;
        return {
          allowed: false,
          limit: this.limitPerMin,
          remaining: 0,
          resetAt: (Number.isFinite(oldestTs) ? oldestTs : now) + this.windowMs,
          backend: 'valkey',
        };
      }

      const writePipe = this.redisClient.multi();
      writePipe.zadd(redisKey, now, member);
      writePipe.pexpire(redisKey, this.windowMs + 1000);
      await writePipe.exec();

      return {
        allowed: true,
        limit: this.limitPerMin,
        remaining: Math.max(0, this.limitPerMin - (count + 1)),
        resetAt: now + this.windowMs,
        backend: 'valkey',
      };
    } catch {
      this.redisHealthy = false;
      return this.check(key);
    }
  }

  async close(): Promise<void> {
    if (this.redisClient) {
      try {
        await this.redisClient.quit();
      } catch {}
      this.redisClient = null;
      this.redisHealthy = false;
    }
  }
}
