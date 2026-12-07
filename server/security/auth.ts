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

  constructor(authConfig?: OriginZeroConfig['auth']) {
    this.config = authConfig ?? loadOriginZeroConfig().auth;

    if (this.config.adminKey) {
      const keyHash = this.digestApiSecret(this.config.adminKey);
      const existing = persistentDb.getApiKey(keyHash);
      if (!existing) {
        persistentDb.saveApiKey({
          keyHash,
          tenantId: 'admin:root',
          label: 'Configured Admin Key',
          isAdmin: true,
          isRevoked: false,
          concurrencyLimit: 32,
          createdAt: new Date().toISOString(),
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

  private digestApiSecret(secret: string): string {
    return crypto.createHmac('sha256', this.config.apiSigningSecret).update(secret).digest('hex');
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
    const trimmed = rawKey.trim();
    if (!trimmed) return null;
    const candidateHash = this.digestApiSecret(trimmed);
    const record = persistentDb.getApiKey(candidateHash);
    if (!record || record.isRevoked) return null;

    if (constantTimeMatch(candidateHash, record.keyHash)) {
      return {
        tenantId: record.tenantId,
        authMode: record.isAdmin ? 'admin_key' : 'api_key',
        label: record.label,
        concurrencyLimit: record.concurrencyLimit,
      };
    }
    return null;
  }

  listKeySummaries(): Array<{tenantId: string; label: string; isAdmin: boolean; isRevoked: boolean; createdAt: string}> {
    return persistentDb.listApiKeys();
  }

  revokeApiKeyByRaw(rawKey: string): boolean {
    const trimmed = rawKey.trim();
    if (!trimmed) return false;
    const candidateHash = this.digestApiSecret(trimmed);
    return persistentDb.revokeApiKey(candidateHash);
  }

  revokeApiKeyForTenant(
    rawKey: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    const trimmed = rawKey.trim();
    if (!trimmed) return {revoked: false, forbidden: false};
    const candidateHash = this.digestApiSecret(trimmed);
    const record = persistentDb.getApiKey(candidateHash);
    if (!record) return {revoked: false, forbidden: false};
    if (requester.authMode !== 'admin_key' && record.tenantId !== requester.tenantId) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: persistentDb.revokeApiKey(candidateHash),
      forbidden: false,
    };
  }

  hasAdminConfigured(): boolean {
    return Boolean(this.config.adminKey);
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
  // allowAnonymousPreviewFallback is retained for backward compatibility with
  // tests that pass the option, but the silent same-origin path has been removed.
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

      // Preview session tokens are accepted whenever strict API-key mode is off,
      // or when the caller explicitly allowed preview fallback.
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

    // No credential presented.
    if (registry.isStrictApiKeyRequired()) {
      return res.status(401).json({
        error: 'API key required. Provide Authorization: Bearer <key> or X-API-Key.',
        code: 'UNAUTHORIZED',
      });
    }

    // Development convenience: still allow unauthenticated health/metrics only if
    // the route itself does not use this middleware. For protected routes we now
    // require an explicit preview session token.
    return res.status(401).json({
      error:
        'Authentication required. Call POST /api/auth/session to obtain a preview token, or provide an API key.',
      code: 'UNAUTHORIZED',
    });
  };
}
