/**
 * OriginZero Phase 8 — Watch Scheduler Leader Election (Valkey SET NX + TTL).
 *
 * Ensures exactly one node runs the Fact-Delta watch scheduler loop across
 * horizontally scaled replicas while allowing automatic failover when the
 * leader lock TTL expires.
 *
 * Security / safety note:
 *  - When VALKEY_URL is configured, if Valkey is unreachable the elector returns
 *    `false` (fails safe against duplicate watch firing).
 *  - In single-node mode (no VALKEY_URL), LocalSingleNodeElector always leads.
 */
import crypto from 'node:crypto';
import Redis from 'ioredis';
import {logStructured} from '../observability/telemetry.ts';

export interface LeaderLockClient {
  set: (key: string, value: string, pxMode: 'PX', ttlMs: number, nxMode: 'NX') => Promise<'OK' | null>;
  eval: (script: string, numKeys: number, key: string, token: string, ttlMs?: number) => Promise<number>;
  quit: () => Promise<unknown>;
}

export interface LeaderElector {
  readonly nodeId: string;
  readonly lockKey: string;
  readonly ttlMs: number;
  tryAcquireOrRenew(): Promise<boolean>;
  release(): Promise<void>;
  close(): Promise<void>;
  isLeader(): boolean;
}

const RENEW_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

export class LocalSingleNodeElector implements LeaderElector {
  readonly nodeId: string;
  readonly lockKey = 'local:watch:leader';
  readonly ttlMs = 30_000;
  private leading = true;

  constructor(nodeId?: string) {
    this.nodeId = nodeId || `local-${process.pid}`;
  }

  async tryAcquireOrRenew(): Promise<boolean> {
    this.leading = true;
    return true;
  }

  async release(): Promise<void> {
    this.leading = false;
  }

  async close(): Promise<void> {
    this.leading = false;
  }

  isLeader(): boolean {
    return this.leading;
  }
}

export interface ValkeyLeaderElectorOptions {
  valkeyUrl?: string | null;
  lockKey?: string;
  ttlMs?: number;
  nodeId?: string;
  client?: LeaderLockClient;
}

export class ValkeyLeaderElector implements LeaderElector {
  readonly nodeId: string;
  readonly lockKey: string;
  readonly ttlMs: number;
  private client: LeaderLockClient | null = null;
  private ownsClient = false;
  private leading = false;
  private warned = false;

  constructor(options: ValkeyLeaderElectorOptions = {}) {
    this.nodeId = options.nodeId || `oz-node-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    this.lockKey = options.lockKey || 'oz:watch:leader';
    this.ttlMs = Math.max(5_000, Math.min(300_000, options.ttlMs ?? 30_000));

    if (options.client) {
      this.client = options.client;
      return;
    }

    if (options.valkeyUrl) {
      try {
        const redis = new Redis(options.valkeyUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: 1500,
        });
        redis.on('error', (err) => {
          this.leading = false;
          if (!this.warned) {
            this.warned = true;
            logStructured('warn', 'watch_leader_valkey_error', {
              lockKey: this.lockKey,
              error: err instanceof Error ? err.message : 'Valkey error',
            });
          }
        });
        redis.on('ready', () => {
          this.warned = false;
        });
        this.client = redis as unknown as LeaderLockClient;
        this.ownsClient = true;
        void redis.connect().catch(() => {
          this.leading = false;
        });
      } catch {
        this.client = null;
      }
    }
  }

  async tryAcquireOrRenew(): Promise<boolean> {
    if (!this.client) {
      this.leading = false;
      return false;
    }

    try {
      if (this.leading) {
        const renewed = await this.client.eval(RENEW_SCRIPT, 1, this.lockKey, this.nodeId, this.ttlMs);
        if (Number(renewed) === 1) {
          return true;
        }
        this.leading = false;
      }

      const acquired = await this.client.set(this.lockKey, this.nodeId, 'PX', this.ttlMs, 'NX');
      this.leading = acquired === 'OK';
      return this.leading;
    } catch (err) {
      this.leading = false;
      if (!this.warned) {
        this.warned = true;
        logStructured('warn', 'watch_leader_acquire_failed', {
          lockKey: this.lockKey,
          nodeId: this.nodeId,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
      return false;
    }
  }

  async release(): Promise<void> {
    if (!this.client || !this.leading) {
      this.leading = false;
      return;
    }
    try {
      await this.client.eval(RELEASE_SCRIPT, 1, this.lockKey, this.nodeId);
    } catch {
      // TTL expiry will automatically reclaim the lock
    } finally {
      this.leading = false;
    }
  }

  async close(): Promise<void> {
    await this.release();
    if (this.ownsClient && this.client) {
      try {
        await this.client.quit();
      } catch {}
      this.client = null;
    }
  }

  isLeader(): boolean {
    return this.leading;
  }
}

export function createWatchLeaderElector(valkeyUrl?: string | null): LeaderElector {
  if (valkeyUrl && valkeyUrl.trim()) {
    return new ValkeyLeaderElector({valkeyUrl: valkeyUrl.trim()});
  }
  return new LocalSingleNodeElector();
}
