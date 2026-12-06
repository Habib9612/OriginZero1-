import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import type {TenantContext} from '../types.ts';

interface StoredKeyRecord {
  keyHash: string;
  tenantId: string;
  label: string;
  isAdmin: boolean;
  concurrencyLimit: number;
  createdAt: string;
}

function constantTimeMatch(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export class AuthRegistry {
  private readonly keyRecords = new Map<string, StoredKeyRecord>();
  private readonly config: OriginZeroConfig['auth'];

  constructor(authConfig?: OriginZeroConfig['auth']) {
    this.config = authConfig ?? loadOriginZeroConfig().auth;

    if (this.config.adminKey) {
      const keyHash = this.digestApiSecret(this.config.adminKey);
      this.keyRecords.set(keyHash, {
        keyHash,
        tenantId: 'admin:root',
        label: 'Configured Admin Key',
        isAdmin: true,
        concurrencyLimit: 32,
        createdAt: new Date().toISOString(),
      });
    }

    this.config.apiKeys.forEach((rawKey, idx) => {
      const keyHash = this.digestApiSecret(rawKey);
      this.keyRecords.set(keyHash, {
        keyHash,
        tenantId: `tenant:${keyHash.slice(0, 12)}`,
        label: `Configured Key #${idx + 1}`,
        isAdmin: false,
        concurrencyLimit: Math.max(this.config.tenantConcurrencyLimit, 16),
        createdAt: new Date().toISOString(),
      });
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
    this.keyRecords.set(keyHash, {
      keyHash,
      tenantId,
      label,
      isAdmin: false,
      concurrencyLimit: this.config.tenantConcurrencyLimit,
      createdAt,
    });
    return {apiKey: rawSecret, tenantId, label, createdAt};
  }

  verifyApiKey(rawKey: string): TenantContext | null {
    const trimmed = rawKey.trim();
    if (!trimmed) return null;
    const candidateHash = this.digestApiSecret(trimmed);
    for (const [storedHash, record] of this.keyRecords.entries()) {
      if (constantTimeMatch(candidateHash, storedHash)) {
        return {
          tenantId: record.tenantId,
          authMode: record.isAdmin ? 'admin_key' : 'api_key',
          label: record.label,
          concurrencyLimit: record.concurrencyLimit,
        };
      }
    }
    return null;
  }

  listKeySummaries(): Array<{tenantId: string; label: string; isAdmin: boolean; createdAt: string}> {
    return Array.from(this.keyRecords.values()).map((r) => ({
      tenantId: r.tenantId,
      label: r.label,
      isAdmin: r.isAdmin,
      createdAt: r.createdAt,
    }));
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

export function createAuthMiddleware(
  registry: AuthRegistry,
  options: {allowAnonymousPreviewFallback?: boolean} = {}
) {
  const allowFallback =
    options.allowAnonymousPreviewFallback ?? !registry.isStrictApiKeyRequired();

  return (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerOrApiKey(req);
    if (token) {
      const apiTenant = registry.verifyApiKey(token);
      if (apiTenant) {
        (req as Request & {tenant?: TenantContext}).tenant = apiTenant;
        return next();
      }
      const sessTenant = registry.verifyPreviewSessionToken(token);
      if (sessTenant) {
        (req as Request & {tenant?: TenantContext}).tenant = sessTenant;
        return next();
      }
      return res.status(401).json({
        error: 'Invalid or expired authentication token.',
        code: 'UNAUTHORIZED',
      });
    }

    if (registry.isStrictApiKeyRequired() && !allowFallback) {
      return res.status(401).json({
        error: 'API key required. Provide Authorization: Bearer <key> or X-API-Key.',
        code: 'UNAUTHORIZED',
      });
    }

    // For same-origin browser preview requests when no token was supplied yet,
    // isolate by HMAC fingerprint of IP + User-Agent so preview tenants stay partitioned.
    if (allowFallback) {
      const origin = req.header('origin');
      const secFetchSite = req.header('sec-fetch-site');
      const isSameOriginOrLocal =
        !origin || secFetchSite === 'same-origin' || req.header('x-originzero-preview') === '1';
      if (isSameOriginOrLocal) {
        const fingerprint = registry.derivePreviewFingerprint(req.ip, req.header('user-agent'));
        (req as Request & {tenant?: TenantContext}).tenant = {
          tenantId: `preview:${fingerprint}`,
          authMode: 'preview_session',
          label: 'Preview Browser Client',
          concurrencyLimit: registry.getPreviewConcurrencyLimit(),
        };
        return next();
      }
    }

    return res.status(401).json({
      error: 'Authentication required. Provide Authorization: Bearer <key> or X-API-Key.',
      code: 'UNAUTHORIZED',
    });
  };
}
