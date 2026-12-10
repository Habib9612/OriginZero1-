import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import {persistentDb} from '../db/persistentDb.ts';
import type {TenantContext} from '../types.ts';

function constantTimeMatch(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export class AuthRegistry {
  private readonly config: OriginZeroConfig['auth'];
  private readonly lastTouchCache = new Map<string, number>();

  constructor(authConfig?: OriginZeroConfig['auth']) {
    this.config = authConfig ?? loadOriginZeroConfig().auth;

    if (this.config.adminKey) {
      const keyHash = this.digestApiSecret(this.config.adminKey);
      persistentDb.revokeStaleAdminKeys(keyHash);
      const existing = persistentDb.getApiKey(keyHash);
      if (!existing || existing.isRevoked) {
        persistentDb.saveApiKey({
          keyHash,
          tenantId: 'admin:root',
          label: 'Configured Admin Key',
          isAdmin: true,
          isRevoked: false,
          concurrencyLimit: 32,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
        });
      }
    }

    this.config.apiKeys.forEach((rawKey, idx) => {
      const keyHash = this.digestApiSecret(rawKey);
      const existing = persistentDb.getApiKey(keyHash);
      if (!existing) {
        persistentDb.saveApiKey({
          keyHash,
          tenantId: `tenant:${keyHash.slice(0, 12)}`,
          label: `Configured Key #${idx + 1}`,
          isAdmin: false,
          isRevoked: false,
          concurrencyLimit: Math.max(this.config.tenantConcurrencyLimit, 16),
          createdAt: new Date().toISOString(),
        });
      }
    });
  }

  private digestApiSecret(secret: string, signingSecret = this.config.apiSigningSecret): string {
    return crypto.createHmac('sha256', signingSecret).update(secret).digest('hex');
  }

  private findMatchingApiKeyRecord(rawKey: string) {
    const trimmed = rawKey.trim();
    if (!trimmed) return null;

    const candidateSecrets = [
      this.config.apiSigningSecret,
      ...(this.config.previousApiSigningSecrets || []),
    ];

    for (const secret of candidateSecrets) {
      const candidateHash = this.digestApiSecret(trimmed, secret);
      const record = persistentDb.getApiKey(candidateHash);
      if (record && constantTimeMatch(candidateHash, record.keyHash)) {
        return record;
      }
    }
    return null;
  }

  derivePreviewFingerprint(ip: string | undefined, userAgent: string | undefined): string {
    return crypto
      .createHmac('sha256', this.config.sessionSecret)
      .update(`${ip || 'local'}|${userAgent || 'ua'}`)
      .digest('hex')
      .slice(0, 12);
  }

  getPreviewConcurrencyLimit(): number {
    return this.config.previewConcurrencyLimit;
  }

  isStrictApiKeyRequired(): boolean {
    return this.config.requireApiKey;
  }

  issuePreviewSessionToken(): {token: string; tenantId: string; expiresInSeconds: number} {
    const sessionId = crypto.randomBytes(16).toString('hex');
    const tenantId = `preview:${sessionId.slice(0, 12)}`;
    const expiresInSeconds = this.config.sessionTtlSeconds;
    const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const payload = Buffer.from(JSON.stringify({tenantId, exp})).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.config.sessionSecret)
      .update(payload)
      .digest('base64url');
    return {
      token: `oz_sess_${payload}.${sig}`,
      tenantId,
      expiresInSeconds,
    };
  }

  verifyPreviewSessionToken(token: string): TenantContext | null {
    if (!token.startsWith('oz_sess_')) return null;
    const raw = token.slice('oz_sess_'.length);
    const dotIdx = raw.indexOf('.');
    if (dotIdx <= 0) return null;
    const payload = raw.slice(0, dotIdx);
    const sig = raw.slice(dotIdx + 1);
    const expectedSig = crypto
      .createHmac('sha256', this.config.sessionSecret)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        tenantId?: string;
        exp?: number;
      };
      if (!parsed.tenantId || typeof parsed.exp !== 'number') return null;
      if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
      return {
        tenantId: parsed.tenantId,
        authMode: 'preview_session',
        label: 'Interactive Preview Session',
        concurrencyLimit: this.config.previewConcurrencyLimit,
      };
    } catch {
      return null;
    }
  }

  issueTenantApiKey(label: string): {apiKey: string; tenantId: string; label: string; createdAt: string} {
    const rawSecret = `oz_live_${crypto.randomBytes(24).toString('base64url')}`;
    const keyHash = this.digestApiSecret(rawSecret);
    const tenantId = `tenant:${keyHash.slice(0, 12)}`;
    const createdAt = new Date().toISOString();
    const concurrencyLimit = this.config.tenantConcurrencyLimit;

    persistentDb.saveApiKey({
      keyHash,
      tenantId,
      label,
      isAdmin: false,
      isRevoked: false,
      concurrencyLimit,
      createdAt,
    });

    return {apiKey: rawSecret, tenantId, label, createdAt};
  }

  verifyApiKey(rawKey: string): TenantContext | null {
    const record = this.findMatchingApiKeyRecord(rawKey);
    if (!record || record.isRevoked) return null;

    const now = Date.now();
    const lastTouch = this.lastTouchCache.get(record.keyHash) ?? 0;
    if (now - lastTouch >= 60_000) {
      this.lastTouchCache.set(record.keyHash, now);
      try {
        persistentDb.touchApiKeyLastUsed(record.keyHash, new Date(now).toISOString());
      } catch {}
    }

    return {
      tenantId: record.tenantId,
      authMode: record.isAdmin ? 'admin_key' : 'api_key',
      label: record.label,
      concurrencyLimit: record.concurrencyLimit,
    };
  }

  listKeySummaries(requester?: TenantContext) {
    if (!requester || requester.authMode === 'admin_key') {
      return persistentDb.listApiKeys();
    }
    if (requester.authMode === 'api_key') {
      return persistentDb.listApiKeys(requester.tenantId);
    }
    return [];
  }

  revokeApiKeyByRaw(rawKey: string): boolean {
    const record = this.findMatchingApiKeyRecord(rawKey);
    if (!record) return false;
    return persistentDb.revokeApiKey(record.keyHash);
  }

  revokeApiKeyForTenant(
    rawKey: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    const record = this.findMatchingApiKeyRecord(rawKey);
    if (!record) return {revoked: false, forbidden: false};
    if (requester.authMode !== 'admin_key' && record.tenantId !== requester.tenantId) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: persistentDb.revokeApiKey(record.keyHash),
      forbidden: false,
    };
  }

  revokeTenantById(
    targetTenantId: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    if (targetTenantId === 'admin:root' && requester.authMode !== 'admin_key') {
      return {revoked: false, forbidden: true};
    }
    if (requester.authMode !== 'admin_key' && targetTenantId !== requester.tenantId) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: persistentDb.revokeApiKeysByTenantId(targetTenantId),
      forbidden: false,
    };
  }

  hasAdminConfigured(): boolean {
    return Boolean(this.config.adminKey);
  }
}

export class TenantRateLimiter {
  private readonly windows = new Map<string, {count: number; resetAtMs: number}>();
  private readonly maxPerMinute: number;

  constructor(maxPerMinute = 120) {
    this.maxPerMinute = Math.max(1, maxPerMinute);
  }

  consume(tenant: TenantContext): {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetEpochSeconds: number;
  } {
    const limit = tenant.authMode === 'admin_key' ? this.maxPerMinute * 5 : this.maxPerMinute;
    const now = Date.now();
    const existing = this.windows.get(tenant.tenantId);
    if (!existing || now >= existing.resetAtMs) {
      const resetAtMs = now + 60_000;
      this.windows.set(tenant.tenantId, {count: 1, resetAtMs});
      return {
        allowed: true,
        limit,
        remaining: Math.max(0, limit - 1),
        resetEpochSeconds: Math.ceil(resetAtMs / 1000),
      };
    }

    if (existing.count >= limit) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetEpochSeconds: Math.ceil(existing.resetAtMs / 1000),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - existing.count),
      resetEpochSeconds: Math.ceil(existing.resetAtMs / 1000),
    };
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const tenant = (req as Request & {tenant?: TenantContext}).tenant;
      if (!tenant) return next();
      const result = this.consume(tenant);
      res.set('X-RateLimit-Limit', String(result.limit));
      res.set('X-RateLimit-Remaining', String(result.remaining));
      res.set('X-RateLimit-Reset', String(result.resetEpochSeconds));
      if (!result.allowed) {
        return res.status(429).json({
          error: 'Tenant rate limit exceeded; retry after the current window resets.',
          code: 'RATE_LIMITED',
          retryable: true,
        });
      }
      return next();
    };
  }
}

export function extractBearerOrApiKey(req: Request): string | null {
  const authHeader = req.header('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const apiKeyHeader = req.header('x-api-key');
  if (apiKeyHeader) {
    return apiKeyHeader.trim();
  }
  return null;
}

/**
 * Authentication middleware.
 *
 * Accepted credentials (in order):
 * 1. Valid API key (Authorization: Bearer oz_live_... or X-API-Key)
 * 2. Valid preview session token (issued by POST /api/auth/session)
 *
 * Anonymous "same-origin" access is no longer granted automatically.
 * Browser UIs must first call /api/auth/session to obtain a short-lived token.
 */
export function createAuthMiddleware(
  registry: AuthRegistry,
  options: {allowAnonymousPreviewFallback?: boolean} = {}
) {
  const _allowFallback =
    options.allowAnonymousPreviewFallback ?? !registry.isStrictApiKeyRequired();

  return (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerOrApiKey(req);
    if (token) {
      const apiTenant = registry.verifyApiKey(token);
      if (apiTenant) {
        (req as Request & {tenant?: TenantContext}).tenant = apiTenant;
        return next();
      }

      if (!registry.isStrictApiKeyRequired() || _allowFallback) {
        const sessTenant = registry.verifyPreviewSessionToken(token);
        if (sessTenant) {
          (req as Request & {tenant?: TenantContext}).tenant = sessTenant;
          return next();
        }
      }

      return res.status(401).json({
        error: 'Invalid, revoked, or expired authentication token.',
        code: 'UNAUTHORIZED',
      });
    }

    if (registry.isStrictApiKeyRequired()) {
      return res.status(401).json({
        error: 'API key required. Provide Authorization: Bearer <key> or X-API-Key.',
        code: 'UNAUTHORIZED',
      });
    }

    return res.status(401).json({
      error:
        'Authentication required. Call POST /api/auth/session to obtain a preview token, or provide an API key.',
      code: 'UNAUTHORIZED',
    });
  };
}
