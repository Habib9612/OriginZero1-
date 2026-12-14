import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import {persistentDb} from '../db/persistentDb.ts';
import type {TenantContext} from '../types.ts';
import {
  type CustomerAuthService,
  verifyCsrfForCustomerSession,
} from './customerAuth.ts';

function constantTimeMatch(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function deriveSafeKeyPrefix(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (
    trimmed.length >= 20 &&
    (trimmed.startsWith('oz_live_') ||
      trimmed.startsWith('oz_test_') ||
      trimmed.startsWith('oz_admin_'))
  ) {
    return `${trimmed.slice(0, 12)}...`;
  }
  if (trimmed.length >= 24) {
    return `${trimmed.slice(0, 6)}...`;
  }
  return 'oz_***';
}

function isKeyOwnedByRequester(
  existing: {isAdmin: boolean; tenantId: string; orgId: string | null},
  requester: TenantContext
): boolean {
  if (existing.isAdmin) return false;
  if (requester.authMode === 'admin_key') return true;
  const requesterOrg = requester.orgId || requester.tenantId;
  if (existing.orgId && requesterOrg && existing.orgId === requesterOrg) {
    return true;
  }
  return existing.tenantId === requester.tenantId;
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
          keyPrefix: deriveSafeKeyPrefix(this.config.adminKey),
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
          keyPrefix: deriveSafeKeyPrefix(rawKey),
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

  private digestApiSecret(secret: string, signingSecret?: string): string {
    const key = signingSecret ?? this.config.apiSigningSecret;
    return crypto.createHmac('sha256', key).update(secret).digest('hex');
  }

  /** Candidate hashes under current and previous API signing secrets (rotation safety). */
  private candidateKeyHashes(rawKey: string): string[] {
    const hashes = [this.digestApiSecret(rawKey)];
    const prev = this.config.apiSigningSecretPrevious;
    if (prev) {
      const alt = this.digestApiSecret(rawKey, prev);
      if (alt !== hashes[0]) hashes.push(alt);
    }
    return hashes;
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

  issueTenantApiKey(
    label: string,
    opts?: {
      orgId?: string | null;
      projectId?: string | null;
      userId?: string | null;
      environment?: 'development' | 'production';
      rotatedFromKeyId?: string | null;
      concurrencyLimit?: number;
    }
  ): {
    apiKey: string;
    keyId: string;
    keyPrefix: string;
    tenantId: string;
    orgId: string | null;
    projectId: string | null;
    environment: 'development' | 'production';
    label: string;
    createdAt: string;
  } {
    const environment = opts?.environment === 'development' ? 'development' : 'production';
    const rawPrefix = environment === 'production' ? 'oz_live_' : 'oz_test_';
    const rawSecret = `${rawPrefix}${crypto.randomBytes(24).toString('base64url')}`;
    const keyHash = this.digestApiSecret(rawSecret);
    const keyPrefix = deriveSafeKeyPrefix(rawSecret);
    const keyId = `key_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const orgId = opts?.orgId ?? null;
    const tenantId = orgId ?? `tenant:${keyHash.slice(0, 12)}`;
    const createdAt = new Date().toISOString();
    const concurrencyLimit = opts?.concurrencyLimit ?? this.config.tenantConcurrencyLimit;

    persistentDb.saveApiKey({
      keyHash,
      keyId,
      keyPrefix,
      tenantId,
      orgId,
      projectId: opts?.projectId ?? null,
      userId: opts?.userId ?? null,
      environment,
      label,
      isAdmin: false,
      isRevoked: false,
      concurrencyLimit,
      createdAt,
      rotatedFromKeyId: opts?.rotatedFromKeyId ?? null,
    });

    return {
      apiKey: rawSecret,
      keyId,
      keyPrefix,
      tenantId,
      orgId,
      projectId: opts?.projectId ?? null,
      environment,
      label,
      createdAt,
    };
  }

  rotateTenantApiKey(
    keyId: string,
    requester: TenantContext,
    opts?: {revokeOldImmediately?: boolean}
  ): {
    ok: boolean;
    forbidden?: boolean;
    notFound?: boolean;
    issued?: ReturnType<AuthRegistry['issueTenantApiKey']>;
    revokedPrevious?: boolean;
  } {
    const existing = persistentDb.getApiKeyById(keyId);
    if (!existing) {
      return {ok: false, notFound: true};
    }
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {ok: false, forbidden: true};
    }
    if (existing.isRevoked) {
      return {ok: false, notFound: true};
    }

    const issued = this.issueTenantApiKey(existing.label, {
      orgId: existing.orgId ?? existing.tenantId,
      projectId: existing.projectId,
      userId: requester.userId ?? existing.userId,
      environment: existing.environment,
      rotatedFromKeyId: existing.keyId,
      concurrencyLimit: existing.concurrencyLimit,
    });

    let revokedPrevious = false;
    if (opts?.revokeOldImmediately !== false) {
      revokedPrevious = persistentDb.revokeApiKeyById(existing.keyId);
    }

    return {ok: true, issued, revokedPrevious};
  }

  renameTenantApiKey(
    keyId: string,
    newLabel: string,
    requester: TenantContext
  ): {ok: boolean; forbidden?: boolean; notFound?: boolean} {
    const existing = persistentDb.getApiKeyById(keyId);
    if (!existing) return {ok: false, notFound: true};
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {ok: false, forbidden: true};
    }
    const updated = persistentDb.renameApiKey(keyId, newLabel.trim());
    return {ok: updated};
  }

  verifyApiKey(rawKey: string): TenantContext | null {
    const trimmed = rawKey.trim();
    if (!trimmed) return null;
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      const record = persistentDb.getApiKey(candidateHash);
      if (!record || record.isRevoked) continue;
      if (constantTimeMatch(candidateHash, record.keyHash)) {
        persistentDb.touchApiKeyLastUsed(record.keyHash);
        return {
          tenantId: record.tenantId,
          authMode: record.isAdmin ? 'admin_key' : 'api_key',
          label: record.label,
          concurrencyLimit: record.concurrencyLimit,
          orgId: record.orgId ?? record.tenantId,
          projectId: record.projectId,
          apiKeyId: record.keyId,
          environment: record.environment,
          userId: record.userId,
        };
      }
    }
    return null;
  }

  listKeySummaries(tenantId?: string, projectId?: string) {
    return persistentDb.listApiKeys(tenantId, {projectId});
  }

  revokeApiKeyByRaw(rawKey: string): boolean {
    const trimmed = rawKey.trim();
    if (!trimmed) return false;
    let revoked = false;
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      if (persistentDb.revokeApiKey(candidateHash)) revoked = true;
    }
    return revoked;
  }

  revokeApiKeyByIdForTenant(
    keyId: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean; notFound?: boolean} {
    const existing = persistentDb.getApiKeyById(keyId);
    if (!existing) return {revoked: false, forbidden: false, notFound: true};
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {revoked: false, forbidden: true};
    }
    if (requester.authMode === 'api_key' && requester.apiKeyId !== existing.keyId) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: persistentDb.revokeApiKeyById(keyId),
      forbidden: false,
    };
  }

  revokeApiKeyForTenant(
    rawKey: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    const trimmed = rawKey.trim();
    if (!trimmed) return {revoked: false, forbidden: false};
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      const record = persistentDb.getApiKey(candidateHash);
      if (!record) continue;
      if (!isKeyOwnedByRequester(record, requester)) {
        return {revoked: false, forbidden: true};
      }
      if (requester.authMode === 'api_key' && requester.apiKeyId && record.keyId !== requester.apiKeyId) {
        return {revoked: false, forbidden: true};
      }
      return {
        revoked: persistentDb.revokeApiKey(candidateHash),
        forbidden: false,
      };
    }
    return {revoked: false, forbidden: false};
  }

  revokeApiKeysForTenantId(
    targetTenantId: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    const cleaned = targetTenantId.trim();
    if (!cleaned) return {revoked: false, forbidden: false};
    if (cleaned === 'admin:root') {
      return {revoked: false, forbidden: true};
    }
    if (requester.authMode === 'api_key') {
      return {revoked: false, forbidden: true};
    }
    if (
      requester.authMode !== 'admin_key' &&
      cleaned !== requester.tenantId &&
      cleaned !== requester.orgId
    ) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: persistentDb.revokeApiKeysByTenantId(cleaned),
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
  options: {
    allowAnonymousPreviewFallback?: boolean;
    customerAuth?: CustomerAuthService;
  } = {}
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

    if (options.customerAuth) {
      const custTenant = options.customerAuth.resolveCustomerSessionFromRequest(req);
      if (custTenant) {
        (req as Request & {tenant?: TenantContext}).tenant = custTenant;
        return verifyCsrfForCustomerSession(req, res, next);
      }
    }

    if (registry.isStrictApiKeyRequired()) {
      return res.status(401).json({
        error: 'Authentication required. Sign in to your workspace or provide an API key.',
        code: 'UNAUTHORIZED',
      });
    }

    return res.status(401).json({
      error:
        'Authentication required. Sign in, call POST /api/auth/session, or provide an API key.',
      code: 'UNAUTHORIZED',
    });
  };
}
