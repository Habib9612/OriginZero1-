import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {loadOriginZeroConfig, type OriginZeroConfig} from '../config/env.ts';
import {getDatabase} from '../db/index.ts';
import type {PersistentDatabase} from '../db/persistentDb.ts';
import {normalizeScopes} from '../db/tenantPurgePlan.ts';
import type {TenantContext} from '../types.ts';
import {
  type CustomerAuthService,
  verifyCsrfForCustomerSession,
} from './customerAuth.ts';

const MUTATING_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isReadOnlyPostEndpoint(reqPath: string): boolean {
  const pathOnly = reqPath.split('?')[0] || '';
  return (
    /^\/api\/model-intelligence\/retrieval\/(search(\/.*)?|context|query)$/.test(pathOnly) ||
    pathOnly === '/api/model-intelligence/spaces/authorize' ||
    pathOnly === '/api/v1/gie/entities/candidates' ||
    pathOnly === '/api/v1/gie/graph/traverse'
  );
}

export function apiKeyHasWriteScope(scopes: string[] | undefined): boolean {
  if (!scopes || scopes.length === 0) return true;
  return scopes.includes('*') || scopes.includes('write');
}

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
  private initialized = false;

  constructor(authConfig?: OriginZeroConfig['auth']) {
    this.config = authConfig ?? loadOriginZeroConfig().auth;

    const db = getDatabase();
    if (db.driver === 'sqlite') {
      const sqliteDb = db as unknown as PersistentDatabase;
      this.seedConfiguredKeysSync(sqliteDb);
      this.initialized = true;
    }
  }

  private getSyncSqliteDb(methodName: string): PersistentDatabase {
    const db = getDatabase();
    if (db.driver !== 'sqlite') {
      throw new Error(
        `AuthRegistry.${methodName}() cannot be called synchronously on driver "${db.driver}". Use ${methodName}Async().`
      );
    }
    return db as unknown as PersistentDatabase;
  }

  private seedConfiguredKeysSync(db: PersistentDatabase): void {
    if (this.config.adminKey) {
      const keyHash = this.digestApiSecret(this.config.adminKey);
      const existing = db.getApiKey(keyHash);
      if (!existing) {
        db.saveApiKey({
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
      const existing = db.getApiKey(keyHash);
      if (!existing) {
        db.saveApiKey({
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

  async init(): Promise<void> {
    if (this.initialized) return;
    const db = getDatabase();
    if (this.config.adminKey) {
      const keyHash = this.digestApiSecret(this.config.adminKey);
      const existing = await db.getApiKey(keyHash);
      if (!existing) {
        await db.saveApiKey({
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

    for (let idx = 0; idx < this.config.apiKeys.length; idx++) {
      const rawKey = this.config.apiKeys[idx];
      const keyHash = this.digestApiSecret(rawKey);
      const existing = await db.getApiKey(keyHash);
      if (!existing) {
        await db.saveApiKey({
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
    }
    this.initialized = true;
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
      scopes?: string[];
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
    scopes: string[];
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
    const scopes = normalizeScopes(opts?.scopes);

    const db = this.getSyncSqliteDb('issueTenantApiKey');
    db.saveApiKey({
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
      scopes,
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
      scopes,
      createdAt,
    };
  }

  async issueTenantApiKeyAsync(
    label: string,
    opts?: {
      orgId?: string | null;
      projectId?: string | null;
      userId?: string | null;
      environment?: 'development' | 'production';
      rotatedFromKeyId?: string | null;
      concurrencyLimit?: number;
      scopes?: string[];
    }
  ): Promise<ReturnType<AuthRegistry['issueTenantApiKey']>> {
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
    const scopes = normalizeScopes(opts?.scopes);

    await getDatabase().saveApiKey({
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
      scopes,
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
      scopes,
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
    const db = this.getSyncSqliteDb('rotateTenantApiKey');
    const existing = db.getApiKeyById(keyId);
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
      scopes: existing.scopes,
    });

    let revokedPrevious = false;
    if (opts?.revokeOldImmediately !== false) {
      revokedPrevious = db.revokeApiKeyById(existing.keyId);
    }

    return {ok: true, issued, revokedPrevious};
  }

  async rotateTenantApiKeyAsync(
    keyId: string,
    requester: TenantContext,
    opts?: {revokeOldImmediately?: boolean}
  ): Promise<{
    ok: boolean;
    forbidden?: boolean;
    notFound?: boolean;
    issued?: ReturnType<AuthRegistry['issueTenantApiKey']>;
    revokedPrevious?: boolean;
  }> {
    const db = getDatabase();
    const existing = await db.getApiKeyById(keyId);
    if (!existing) {
      return {ok: false, notFound: true};
    }
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {ok: false, forbidden: true};
    }
    if (existing.isRevoked) {
      return {ok: false, notFound: true};
    }

    const issued = await this.issueTenantApiKeyAsync(existing.label, {
      orgId: existing.orgId ?? existing.tenantId,
      projectId: existing.projectId,
      userId: requester.userId ?? existing.userId,
      environment: existing.environment,
      rotatedFromKeyId: existing.keyId,
      concurrencyLimit: existing.concurrencyLimit,
      scopes: existing.scopes,
    });

    let revokedPrevious = false;
    if (opts?.revokeOldImmediately !== false) {
      revokedPrevious = await db.revokeApiKeyById(existing.keyId);
    }

    return {ok: true, issued, revokedPrevious};
  }

  renameTenantApiKey(
    keyId: string,
    newLabel: string,
    requester: TenantContext
  ): {ok: boolean; forbidden?: boolean; notFound?: boolean} {
    const db = this.getSyncSqliteDb('renameTenantApiKey');
    const existing = db.getApiKeyById(keyId);
    if (!existing) return {ok: false, notFound: true};
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {ok: false, forbidden: true};
    }
    const updated = db.renameApiKey(keyId, newLabel.trim());
    return {ok: updated};
  }

  async renameTenantApiKeyAsync(
    keyId: string,
    newLabel: string,
    requester: TenantContext
  ): Promise<{ok: boolean; forbidden?: boolean; notFound?: boolean}> {
    const db = getDatabase();
    const existing = await db.getApiKeyById(keyId);
    if (!existing) return {ok: false, notFound: true};
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {ok: false, forbidden: true};
    }
    const updated = await db.renameApiKey(keyId, newLabel.trim());
    return {ok: updated};
  }

  verifyApiKey(rawKey: string): TenantContext | null {
    const db = this.getSyncSqliteDb('verifyApiKey');
    const trimmed = rawKey.trim();
    if (!trimmed) return null;
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      const record = db.getApiKey(candidateHash);
      if (!record || record.isRevoked) continue;
      if (constantTimeMatch(candidateHash, record.keyHash)) {
        db.touchApiKeyLastUsed(record.keyHash);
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
          scopes: record.isAdmin ? ['*'] : record.scopes,
        };
      }
    }
    return null;
  }

  async verifyApiKeyAsync(rawKey: string): Promise<TenantContext | null> {
    const db = getDatabase();
    const trimmed = rawKey.trim();
    if (!trimmed) return null;
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      const record = await db.getApiKey(candidateHash);
      if (!record || record.isRevoked) continue;
      if (constantTimeMatch(candidateHash, record.keyHash)) {
        await db.touchApiKeyLastUsed(record.keyHash);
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
          scopes: record.isAdmin ? ['*'] : record.scopes,
        };
      }
    }
    return null;
  }

  listKeySummaries(tenantId?: string, projectId?: string) {
    return this.getSyncSqliteDb('listKeySummaries').listApiKeys(tenantId, {projectId});
  }

  async listKeySummariesAsync(tenantId?: string, projectId?: string) {
    return await getDatabase().listApiKeys(tenantId, {projectId});
  }

  revokeApiKeyByRaw(rawKey: string): boolean {
    const db = this.getSyncSqliteDb('revokeApiKeyByRaw');
    const trimmed = rawKey.trim();
    if (!trimmed) return false;
    let revoked = false;
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      if (db.revokeApiKey(candidateHash)) revoked = true;
    }
    return revoked;
  }

  async revokeApiKeyByRawAsync(rawKey: string): Promise<boolean> {
    const db = getDatabase();
    const trimmed = rawKey.trim();
    if (!trimmed) return false;
    let revoked = false;
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      if (await db.revokeApiKey(candidateHash)) revoked = true;
    }
    return revoked;
  }

  revokeApiKeyByIdForTenant(
    keyId: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean; notFound?: boolean} {
    const db = this.getSyncSqliteDb('revokeApiKeyByIdForTenant');
    const existing = db.getApiKeyById(keyId);
    if (!existing) return {revoked: false, forbidden: false, notFound: true};
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {revoked: false, forbidden: true};
    }
    if (requester.authMode === 'api_key' && requester.apiKeyId !== existing.keyId) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: db.revokeApiKeyById(keyId),
      forbidden: false,
    };
  }

  async revokeApiKeyByIdForTenantAsync(
    keyId: string,
    requester: TenantContext
  ): Promise<{revoked: boolean; forbidden: boolean; notFound?: boolean}> {
    const db = getDatabase();
    const existing = await db.getApiKeyById(keyId);
    if (!existing) return {revoked: false, forbidden: false, notFound: true};
    if (!isKeyOwnedByRequester(existing, requester)) {
      return {revoked: false, forbidden: true};
    }
    if (requester.authMode === 'api_key' && requester.apiKeyId !== existing.keyId) {
      return {revoked: false, forbidden: true};
    }
    return {
      revoked: await db.revokeApiKeyById(keyId),
      forbidden: false,
    };
  }

  revokeApiKeyForTenant(
    rawKey: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    const db = this.getSyncSqliteDb('revokeApiKeyForTenant');
    const trimmed = rawKey.trim();
    if (!trimmed) return {revoked: false, forbidden: false};
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      const record = db.getApiKey(candidateHash);
      if (!record) continue;
      if (!isKeyOwnedByRequester(record, requester)) {
        return {revoked: false, forbidden: true};
      }
      if (requester.authMode === 'api_key' && requester.apiKeyId && record.keyId !== requester.apiKeyId) {
        return {revoked: false, forbidden: true};
      }
      return {
        revoked: db.revokeApiKey(candidateHash),
        forbidden: false,
      };
    }
    return {revoked: false, forbidden: false};
  }

  async revokeApiKeyForTenantAsync(
    rawKey: string,
    requester: TenantContext
  ): Promise<{revoked: boolean; forbidden: boolean}> {
    const db = getDatabase();
    const trimmed = rawKey.trim();
    if (!trimmed) return {revoked: false, forbidden: false};
    for (const candidateHash of this.candidateKeyHashes(trimmed)) {
      const record = await db.getApiKey(candidateHash);
      if (!record) continue;
      if (!isKeyOwnedByRequester(record, requester)) {
        return {revoked: false, forbidden: true};
      }
      if (requester.authMode === 'api_key' && requester.apiKeyId && record.keyId !== requester.apiKeyId) {
        return {revoked: false, forbidden: true};
      }
      return {
        revoked: await db.revokeApiKey(candidateHash),
        forbidden: false,
      };
    }
    return {revoked: false, forbidden: false};
  }

  revokeApiKeysForTenantId(
    targetTenantId: string,
    requester: TenantContext
  ): {revoked: boolean; forbidden: boolean} {
    const db = this.getSyncSqliteDb('revokeApiKeysForTenantId');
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
      revoked: db.revokeApiKeysByTenantId(cleaned),
      forbidden: false,
    };
  }

  async revokeApiKeysForTenantIdAsync(
    targetTenantId: string,
    requester: TenantContext
  ): Promise<{revoked: boolean; forbidden: boolean}> {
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
      revoked: await getDatabase().revokeApiKeysByTenantId(cleaned),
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

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractBearerOrApiKey(req);
      if (token) {
        const apiTenant = await registry.verifyApiKeyAsync(token);
        if (apiTenant) {
          if (
            apiTenant.authMode === 'api_key' &&
            !apiKeyHasWriteScope(apiTenant.scopes) &&
            MUTATING_HTTP_METHODS.has(req.method.toUpperCase()) &&
            !isReadOnlyPostEndpoint(req.originalUrl || req.path || '')
          ) {
            return res.status(403).json({
              error: 'Read-only API key cannot perform mutating operations.',
              code: 'INSUFFICIENT_SCOPE',
            });
          }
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
        const custTenant = await options.customerAuth.resolveCustomerSessionFromRequest(req);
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
    } catch (err) {
      return next(err);
    }
  };
}
