/**
 * Simple per-tenant sliding window rate limiter (in-memory).
 * Returns 429 RATE_LIMITED with X-RateLimit-* headers when exceeded.
 */
export class TenantRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limitPerMin: number;
  private readonly windowMs: number;

  constructor(limitPerMin: number, windowMs = 60_000) {
    this.limitPerMin = limitPerMin;
    this.windowMs = windowMs;
  }

  check(tenantId: string): {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetAt: number;
  } {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    const prev = this.hits.get(tenantId) || [];
    const recent = prev.filter((t) => t > windowStart);
    if (recent.length >= this.limitPerMin) {
      this.hits.set(tenantId, recent);
      const resetAt = (recent[0] || now) + this.windowMs;
      return {allowed: false, limit: this.limitPerMin, remaining: 0, resetAt};
    }
    recent.push(now);
    this.hits.set(tenantId, recent);
    return {
      allowed: true,
      limit: this.limitPerMin,
      remaining: Math.max(0, this.limitPerMin - recent.length),
      resetAt: now + this.windowMs,
    };
  }
}
