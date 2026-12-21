/**
 * OriginZero Model Intelligence — Authorization-Scoped Retrieval Query Cache.
 *
 * Cache keys strictly include tenantId, projectId, actorId, orgRole, authMode,
 * authorized spaceIds, a live governanceFingerprint (capturing memberships,
 * redaction versions, training flags, and resource permissions), normalized query,
 * mode, topK, filters hash, and rerank flag.
 *
 * Stale results are never served after permission or governance changes.
 */
import crypto from 'node:crypto';
import type {GovernedRetrievalResponse} from './types.ts';

export interface RetrievalCacheKeyParts {
  tenantId: string;
  projectId: string | null;
  actorId: string;
  orgRole: string;
  authMode: string;
  spaceIds: string[];
  governanceFingerprint: string;
  normalizedQuery: string;
  mode: string;
  topK: number;
  offset: number;
  filtersHash: string;
  rerank: boolean;
  exactMatchPriority: boolean;
}

interface CacheEntry {
  key: string;
  tenantId: string;
  spaceIds: string[];
  value: GovernedRetrievalResponse;
  expiresAt: number;
  createdAt: number;
}

export class RetrievalCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, CacheEntry>();
  private hits = 0;
  private misses = 0;

  constructor(options: {maxEntries?: number; ttlMs?: number} = {}) {
    this.maxEntries = Math.max(10, options.maxEntries ?? 250);
    this.ttlMs = Math.max(1000, options.ttlMs ?? 30_000);
  }

  getConfig(): {enabled: boolean; ttlMs: number; maxEntries: number} {
    return {
      enabled: true,
      ttlMs: this.ttlMs,
      maxEntries: this.maxEntries,
    };
  }

  getStats(): {entries: number; hits: number; misses: number} {
    return {entries: this.entries.size, hits: this.hits, misses: this.misses};
  }

  buildKey(parts: RetrievalCacheKeyParts): string {
    const sortedSpaces = [...parts.spaceIds].sort();
    const payload = JSON.stringify({
      t: parts.tenantId,
      p: parts.projectId ?? '',
      a: parts.actorId,
      r: parts.orgRole,
      m: parts.authMode,
      s: sortedSpaces,
      g: parts.governanceFingerprint,
      q: parts.normalizedQuery,
      mode: parts.mode,
      k: parts.topK,
      o: parts.offset,
      f: parts.filtersHash,
      rr: parts.rerank,
      ex: parts.exactMatchPriority,
    });
    return `rc_${crypto.createHash('sha256').update(payload).digest('hex')}`;
  }

  static hashFilters(filters: unknown): string {
    if (!filters || typeof filters !== 'object') return 'none';
    const keys = Object.keys(filters as Record<string, unknown>).sort();
    const stable: Record<string, unknown> = {};
    for (const k of keys) {
      stable[k] = (filters as Record<string, unknown>)[k];
    }
    return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 16);
  }

  get(key: string): GovernedRetrievalResponse | null {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      this.misses++;
      return null;
    }
    // LRU touch
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits++;
    return structuredClone(entry.value);
  }

  set(
    key: string,
    meta: {tenantId: string; spaceIds: string[]},
    value: GovernedRetrievalResponse
  ): void {
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      key,
      tenantId: meta.tenantId,
      spaceIds: [...meta.spaceIds],
      value: structuredClone(value),
      expiresAt: Date.now() + this.ttlMs,
      createdAt: Date.now(),
    });
  }

  invalidateTenant(tenantId: string): number {
    let removed = 0;
    for (const [k, entry] of this.entries.entries()) {
      if (entry.tenantId === tenantId) {
        this.entries.delete(k);
        removed++;
      }
    }
    return removed;
  }

  invalidateSpace(tenantId: string, spaceId: string): number {
    let removed = 0;
    for (const [k, entry] of this.entries.entries()) {
      if (entry.tenantId === tenantId && entry.spaceIds.includes(spaceId)) {
        this.entries.delete(k);
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }
}
