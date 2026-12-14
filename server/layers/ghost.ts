import crypto from 'node:crypto';
import Redis from 'ioredis';
import {LRUCache} from 'lru-cache';
import {loadOriginZeroConfig} from '../config/env.ts';
import {logStructured} from '../observability/telemetry.ts';
import type {CacheStats, PolicyMode, RetrievalLayer, TraceStep} from '../types.ts';

export interface GhostCacheEntry {
  tenantId: string;
  url: string;
  httpStatus: number;
  contentType: string;
  etag?: string;
  lastModified?: string;
  cacheControl: string;
  maxAgeSeconds: number;
  staleWhileRevalidateSeconds: number;
  cachedAt: number;
  expiresAt: number;
  staleUntil: number;
  contentHash: string;
  markdown: string;
  structuredJson: Record<string, unknown>;
  title: string;
  qualityScore: number;
  selectedTier: string;
  selectedLayer: RetrievalLayer;
  tierCode: 'tier_1_feed' | 'tier_2_http' | 'tier_3_browser';
  steps: TraceStep[];
}

export type GhostLookupResult =
  | {kind: 'miss'}
  | {kind: 'fresh'; entry: GhostCacheEntry}
  | {kind: 'stale_revalidate'; entry: GhostCacheEntry};

export interface CacheDirective {
  noStore: boolean;
  noCache: boolean;
  isPrivate: boolean;
  maxAgeSeconds: number;
  staleWhileRevalidateSeconds: number;
}

export function parseCacheControl(headerValue: string, defaultTtlSeconds: number): CacheDirective {
  const lower = headerValue.toLowerCase();
  const noStore = /\bno-store\b/.test(lower);
  const noCache = /\bno-cache\b/.test(lower);
  const isPrivate = /\bprivate\b/.test(lower);

  const sMaxAgeMatch = lower.match(/\bs-maxage=(\d+)\b/);
  const maxAgeMatch = lower.match(/\bmax-age=(\d+)\b/);
  const swrMatch = lower.match(/\bstale-while-revalidate=(\d+)\b/);

  let maxAgeSeconds = defaultTtlSeconds;
  if (sMaxAgeMatch) {
    maxAgeSeconds = Math.min(3600, Number(sMaxAgeMatch[1]));
  } else if (maxAgeMatch) {
    maxAgeSeconds = Math.min(3600, Number(maxAgeMatch[1]));
  }

  if (noCache) {
    maxAgeSeconds = 0;
  }

  const staleWhileRevalidateSeconds = swrMatch ? Math.min(3600, Number(swrMatch[1])) : 600;

  return {
    noStore,
    noCache,
    isPrivate,
    maxAgeSeconds,
    staleWhileRevalidateSeconds,
  };
}

export function normalizeCacheUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  parsed.hash = '';
  return parsed.toString();
}

export function computeContentHash(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

interface TenantCounters {
  hits: number;
  misses: number;
  revalidations304: number;
  stores: number;
  invalidations: number;
}

export class GhostCache {
  private readonly defaultTtlSeconds: number;
  private readonly valkeyConfigured: boolean;
  private readonly memoryLru: LRUCache<string, GhostCacheEntry>;
  private readonly tenantIndex = new Map<string, Set<string>>();
  private readonly counters = new Map<string, TenantCounters>();
  private valkey: Redis | null = null;
  private valkeyReady = false;
  private fallbackWarned = false;

  constructor(
    options: {
      defaultTtlSeconds?: number;
      maxEntries?: number;
      maxBytes?: number;
      valkeyUrl?: string | null;
    } = {}
  ) {
    const valkeyConfig = loadOriginZeroConfig().valkey;
    this.defaultTtlSeconds = options.defaultTtlSeconds ?? valkeyConfig.cacheTtlSeconds;

    this.memoryLru = new LRUCache<string, GhostCacheEntry>({
      max: options.maxEntries ?? valkeyConfig.maxEntries,
      maxSize: options.maxBytes ?? valkeyConfig.maxBytes,
      sizeCalculation: (entry) => Buffer.byteLength(entry.markdown, 'utf8') + 2048,
      dispose: (entry, key) => {
        const keys = this.tenantIndex.get(entry.tenantId);
        if (keys) {
          keys.delete(key);
          if (keys.size === 0) this.tenantIndex.delete(entry.tenantId);
        }
      },
    });

    const valkeyUrl =
      options.valkeyUrl !== undefined ? options.valkeyUrl : valkeyConfig.url;
    this.valkeyConfigured = Boolean(valkeyUrl);
    if (valkeyUrl) {
      this.initValkey(valkeyUrl);
    }
  }

  getBackendMode(): 'valkey' | 'memory' {
    return this.valkey && this.valkeyReady ? 'valkey' : 'memory';
  }

  isValkeyConfigured(): boolean {
    return this.valkeyConfigured;
  }

  private initValkey(url: string): void {
    try {
      const client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 1500,
        enableReadyCheck: true,
        retryStrategy: () => null,
      });
      client.on('ready', () => {
        this.valkeyReady = true;
        this.fallbackWarned = false;
      });
      client.on('error', (err) => {
        this.valkeyReady = false;
        if (!this.fallbackWarned) {
          this.fallbackWarned = true;
          logStructured('warn', 'valkey_cache_fallback', {
            error: err instanceof Error ? err.message : 'Valkey cache error',
          });
        }
      });
      client.on('close', () => {
        this.valkeyReady = false;
      });
      this.valkey = client;
      client.connect().catch((err) => {
        this.valkeyReady = false;
        if (!this.fallbackWarned) {
          this.fallbackWarned = true;
          logStructured('warn', 'valkey_cache_connect_failed', {
            error: err instanceof Error ? err.message : 'Valkey connect failed',
          });
        }
      });
    } catch (err) {
      this.valkey = null;
      this.valkeyReady = false;
      logStructured('warn', 'valkey_cache_init_failed', {
        error: err instanceof Error ? err.message : 'Valkey init failed',
      });
    }
  }

  private getCounters(tenantId: string): TenantCounters {
    let c = this.counters.get(tenantId);
    if (!c) {
      c = {hits: 0, misses: 0, revalidations304: 0, stores: 0, invalidations: 0};
      this.counters.set(tenantId, c);
    }
    return c;
  }

  private buildKey(tenantId: string, normalizedUrl: string): string {
    const tenantHash = crypto.createHash('sha256').update(tenantId).digest('hex').slice(0, 16);
    const urlHash = crypto.createHash('sha256').update(normalizedUrl).digest('hex');
    return `oz:ghost:v1:${tenantHash}:${urlHash}`;
  }

  async lookup(
    tenantId: string,
    rawUrl: string,
    policy: PolicyMode,
    options: {bypassCache?: boolean; maxAgeSeconds?: number} = {}
  ): Promise<GhostLookupResult> {
    const counters = this.getCounters(tenantId);
    if (options.bypassCache || policy === 'max_freshness') {
      counters.misses += 1;
      return {kind: 'miss'};
    }

    const normalized = normalizeCacheUrl(rawUrl);
    const key = this.buildKey(tenantId, normalized);
    let entry: GhostCacheEntry | undefined;

    if (this.valkey && this.valkeyReady) {
      try {
        const raw = await this.valkey.get(key);
        if (raw) {
          entry = JSON.parse(raw) as GhostCacheEntry;
        }
      } catch {
        this.valkeyReady = false;
      }
    }

    if (!entry) {
      entry = this.memoryLru.get(key);
    }

    if (!entry || entry.tenantId !== tenantId) {
      counters.misses += 1;
      return {kind: 'miss'};
    }

    const now = Date.now();
    const effectiveExpiresAt =
      typeof options.maxAgeSeconds === 'number'
        ? Math.min(entry.expiresAt, entry.cachedAt + options.maxAgeSeconds * 1000)
        : entry.expiresAt;

    if (now < effectiveExpiresAt) {
      counters.hits += 1;
      return {kind: 'fresh', entry};
    }

    if (policy === 'lowest_latency' && now < entry.staleUntil) {
      counters.hits += 1;
      return {kind: 'fresh', entry};
    }

    if (entry.etag || entry.lastModified) {
      return {kind: 'stale_revalidate', entry};
    }

    counters.misses += 1;
    return {kind: 'miss'};
  }

  async store(entry: Omit<GhostCacheEntry, 'cachedAt' | 'expiresAt' | 'staleUntil' | 'maxAgeSeconds' | 'staleWhileRevalidateSeconds'>): Promise<{stored: boolean; ttlSeconds: number}> {
    const directive = parseCacheControl(entry.cacheControl, this.defaultTtlSeconds);
    if (directive.noStore || directive.isPrivate) {
      return {stored: false, ttlSeconds: 0};
    }

    const now = Date.now();
    const ttlSeconds = directive.maxAgeSeconds;
    const swrSeconds = directive.staleWhileRevalidateSeconds;

    // If maxAgeSeconds === 0 (e.g. Cache-Control: no-cache) AND there is no ETag/Last-Modified, skip storing.
    if (ttlSeconds === 0 && !entry.etag && !entry.lastModified) {
      return {stored: false, ttlSeconds: 0};
    }

    const fullEntry: GhostCacheEntry = {
      ...entry,
      maxAgeSeconds: ttlSeconds,
      staleWhileRevalidateSeconds: swrSeconds,
      cachedAt: now,
      expiresAt: now + ttlSeconds * 1000,
      staleUntil: now + (ttlSeconds + swrSeconds) * 1000,
    };

    const normalized = normalizeCacheUrl(entry.url);
    const key = this.buildKey(entry.tenantId, normalized);

    this.memoryLru.set(key, fullEntry);
    let keys = this.tenantIndex.get(entry.tenantId);
    if (!keys) {
      keys = new Set();
      this.tenantIndex.set(entry.tenantId, keys);
    }
    keys.add(key);

    if (this.valkey && this.valkeyReady) {
      const redisTtl = Math.max(60, ttlSeconds + swrSeconds);
      try {
        await this.valkey.set(key, JSON.stringify(fullEntry), 'EX', redisTtl);
      } catch {
        this.valkeyReady = false;
      }
    }

    this.getCounters(entry.tenantId).stores += 1;
    return {stored: true, ttlSeconds};
  }

  async revalidate304(
    tenantId: string,
    rawUrl: string,
    headers: {etag?: string; lastModified?: string; cacheControl?: string}
  ): Promise<GhostCacheEntry | null> {
    const normalized = normalizeCacheUrl(rawUrl);
    const key = this.buildKey(tenantId, normalized);
    let existing = this.memoryLru.get(key);
    if (!existing && this.valkey && this.valkeyReady) {
      try {
        const raw = await this.valkey.get(key);
        if (raw) {
          existing = JSON.parse(raw) as GhostCacheEntry;
        }
      } catch {
        this.valkeyReady = false;
      }
    }
    if (!existing || existing.tenantId !== tenantId) return null;

    const directive = parseCacheControl(
      headers.cacheControl ?? existing.cacheControl,
      this.defaultTtlSeconds
    );
    if (directive.noStore || directive.isPrivate) {
      this.memoryLru.delete(key);
      this.tenantIndex.get(tenantId)?.delete(key);
      if (this.valkey && this.valkeyReady) {
        try {
          await this.valkey.del(key);
        } catch {
          this.valkeyReady = false;
        }
      }
      return null;
    }

    const now = Date.now();
    // parseCacheControl already falls back to defaultTtlSeconds when max-age is absent;
    // do NOT coerce explicit max-age=0 or no-cache (0s) to defaultTtlSeconds.
    const refreshedMaxAge = directive.maxAgeSeconds;
    const refreshedSwr = directive.staleWhileRevalidateSeconds;
    const updated: GhostCacheEntry = {
      ...existing,
      etag: headers.etag ?? existing.etag,
      lastModified: headers.lastModified ?? existing.lastModified,
      cacheControl: headers.cacheControl ?? existing.cacheControl,
      maxAgeSeconds: refreshedMaxAge,
      staleWhileRevalidateSeconds: refreshedSwr,
      cachedAt: now,
      expiresAt: now + refreshedMaxAge * 1000,
      staleUntil: now + (refreshedMaxAge + refreshedSwr) * 1000,
    };

    this.memoryLru.set(key, updated);
    if (this.valkey && this.valkeyReady) {
      try {
        await this.valkey.set(
          key,
          JSON.stringify(updated),
          'EX',
          Math.max(60, updated.maxAgeSeconds + updated.staleWhileRevalidateSeconds)
        );
      } catch {
        this.valkeyReady = false;
      }
    }

    this.getCounters(tenantId).revalidations304 += 1;
    return updated;
  }

  async invalidate(tenantId: string, rawUrl?: string): Promise<number> {
    const counters = this.getCounters(tenantId);
    if (rawUrl) {
      const normalized = normalizeCacheUrl(rawUrl);
      const key = this.buildKey(tenantId, normalized);
      const existed = this.memoryLru.delete(key);
      this.tenantIndex.get(tenantId)?.delete(key);
      if (this.valkey && this.valkeyReady) {
        try {
          await this.valkey.del(key);
        } catch {
          this.valkeyReady = false;
        }
      }
      if (existed) {
        counters.invalidations += 1;
        return 1;
      }
      return 0;
    }

    const keys = Array.from(this.tenantIndex.get(tenantId) ?? []);
    let removed = 0;
    for (const key of keys) {
      if (this.memoryLru.delete(key)) removed += 1;
    }
    this.tenantIndex.delete(tenantId);
    if (this.valkey && this.valkeyReady && keys.length > 0) {
      try {
        await this.valkey.del(...keys);
      } catch {
        this.valkeyReady = false;
      }
    }
    counters.invalidations += removed;
    return removed;
  }

  getStats(tenantId: string): CacheStats {
    const counters = this.getCounters(tenantId);
    const tenantKeys = this.tenantIndex.get(tenantId);
    return {
      backend: this.valkey && this.valkeyReady ? 'valkey' : 'memory',
      tenantId,
      hits: counters.hits,
      misses: counters.misses,
      revalidations304: counters.revalidations304,
      stores: counters.stores,
      invalidations: counters.invalidations,
      tenantEntries: tenantKeys ? tenantKeys.size : 0,
      totalEntries: this.memoryLru.size,
      bytesApprox: this.memoryLru.calculatedSize ?? 0,
    };
  }

  async close(): Promise<void> {
    if (this.valkey) {
      await this.valkey.quit().catch(() => {});
      this.valkey = null;
      this.valkeyReady = false;
    }
  }
}
