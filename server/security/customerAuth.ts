import crypto from 'node:crypto';
import type {NextFunction, Request, Response, RequestHandler} from 'express';
import type {OriginZeroConfig} from '../config/env.ts';
import type {UserRecord} from '../db/databaseTypes.ts';
import {getDatabase} from '../db/index.ts';
import type {ResendEmailService} from '../email/resendService.ts';
import type {TenantContext} from '../types.ts';
import {TenantRateLimiter} from './rateLimiter.ts';

export const CUSTOMER_SESSION_COOKIE = 'oz_customer_sess';
const SCRYPT_KEY_LEN = 64;
const TOKEN_TTL_VERIFY_MS = 24 * 60 * 60 * 1000;
const TOKEN_TTL_RESET_MS = 30 * 60 * 1000;

export interface CustomerPublicUser {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
  defaultOrgId: string | null;
  termsAcceptedAt: string | null;
  createdAt: string;
}

export interface DispatchTokenHookPayload {
  email: string;
  purpose: 'email_verification' | 'password_reset';
  token: string;
  url: string;
}

function hashPasswordScrypt(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, SCRYPT_KEY_LEN, {N: 16384, r: 8, p: 1}, (err, derived) => {
      if (err) return reject(err);
      resolve(`scrypt$${salt}$${derived.toString('hex')}`);
    });
  });
}

function verifyPasswordScrypt(password: string, storedHash: string | null): Promise<boolean> {
  return new Promise((resolve) => {
    if (!storedHash) return resolve(false);
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return resolve(false);
    const [, salt, hexDigest] = parts;
    if (!salt || !hexDigest) return resolve(false);
    crypto.scrypt(password, salt, SCRYPT_KEY_LEN, {N: 16384, r: 8, p: 1}, (err, derived) => {
      if (err) return resolve(false);
      const a = Buffer.from(hexDigest, 'hex');
      if (a.length !== derived.length) return resolve(false);
      resolve(crypto.timingSafeEqual(a, derived));
    });
  });
}

function slugifyOrgName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${base || 'workspace'}-${crypto.randomBytes(3).toString('hex')}`;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.header('x-forwarded-proto');
  if (proto && proto.split(',')[0].trim().toLowerCase() === 'https') return true;
  return false;
}

export function serializeSessionCookie(
  token: string,
  maxAgeSec: number,
  req: Request
): string {
  const attrs = [
    `${CUSTOMER_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export function serializeClearSessionCookie(req: Request): string {
  const attrs = [
    `${CUSTOMER_SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export class CustomerAuthService {
  private readonly config: OriginZeroConfig;
  private readonly emailService: ResendEmailService;
  private readonly authRateLimiter: TenantRateLimiter;
  private readonly onDispatchToken?: (payload: DispatchTokenHookPayload) => void;

  constructor(options: {
    config: OriginZeroConfig;
    emailService: ResendEmailService;
    onDispatchToken?: (payload: DispatchTokenHookPayload) => void;
  }) {
    this.config = options.config;
    this.emailService = options.emailService;
    this.onDispatchToken = options.onDispatchToken;
    this.authRateLimiter = new TenantRateLimiter(20, 60_000, {
      valkeyUrl: options.config.valkey.url,
      keyPrefix: 'oz:authlimit:',
    });
  }

  private hashToken(rawToken: string): string {
    return crypto
      .createHmac('sha256', this.config.auth.sessionSecret)
      .update(rawToken)
      .digest('hex');
  }

  private resolveBaseUrl(req?: Request): string {
    if (this.config.billing.appPublicUrl) {
      return this.config.billing.appPublicUrl;
    }
    if (req) {
      const rawHost = (req.header('host') || '').split(',')[0].trim();
      const safeHost = /^[a-z0-9.\[\]-]+(:\d+)?$/i.test(rawHost) ? rawHost : '';
      const proto = req.protocol === 'https' ? 'https' : 'http';
      if (safeHost) return `${proto}://${safeHost}`;
    }
    return `http://localhost:${this.config.server.port}`;
  }

  async checkAuthRateLimit(key: string) {
    return this.authRateLimiter.checkAsync(key);
  }

  async close(): Promise<void> {
    await this.authRateLimiter.close();
  }

  async registerCustomer(input: {
    email: string;
    password: string;
    name: string;
    organizationName?: string;
    productIntent?: 'agents' | 'models' | null;
    acceptedTerms?: boolean;
    req?: Request;
  }): Promise<
    | {
        ok: true;
        user: CustomerPublicUser;
        organization: {
          orgId: string;
          name: string;
          slug: string;
          productIntent: 'agents' | 'models' | null;
        };
        sessionToken: string;
        sessionId: string;
        csrfToken: string;
        expiresInSeconds: number;
        verificationEmailSent: boolean;
      }
    | {ok: false; code: 'EMAIL_EXISTS' | 'WEAK_PASSWORD'; error: string}
  > {
    const db = getDatabase();
    const email = input.email.trim().toLowerCase();
    const existing = await db.getUserByEmail(email);
    if (existing) {
      return {
        ok: false,
        code: 'EMAIL_EXISTS',
        error: 'An account with this email address already exists.',
      };
    }

    const passwordHash = await hashPasswordScrypt(input.password);
    const userId = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const orgId = `org_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const orgName = (input.organizationName || `${input.name.trim()}'s Workspace`).trim();
    const orgSlug = slugifyOrgName(orgName);

    const termsAcceptedAt = input.acceptedTerms === true ? new Date().toISOString() : null;

    await db.runInTransaction(async () => {
      await db.createUser({
        id: userId,
        email,
        name: input.name.trim(),
        passwordHash,
        role: 'customer',
        emailVerified: false,
        defaultOrgId: orgId,
        termsAcceptedAt,
      });

      const productIntent = input.productIntent ?? null;

      await db.createOrganizationWithOwner({
        orgId,
        name: orgName,
        slug: orgSlug,
        ownerUserId: userId,
        productIntent,
      });

      const periodStart = new Date();
      const periodEnd = new Date(periodStart.getTime() + 30 * 86_400_000);
      await db.upsertSubscription({
        orgId,
        planCode: 'FREE',
        status: 'active',
        monthlyRequestLimit: 10_000,
        monthlyCreditLimit: 5_000,
        maxProjects: 3,
        maxApiKeys: 10,
        retentionDays: 30,
        currentPeriodStart: periodStart.toISOString(),
        currentPeriodEnd: periodEnd.toISOString(),
      });

      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId,
        userId,
        action: 'customer.registered',
        resourceType: 'user',
        resourceId: userId,
        metadata: {orgId, productIntent, termsAcceptedAt},
        ipAddress: input.req?.ip ?? null,
      });
    });

    const verificationEmailSent = await this.issueAndSendVerificationEmail({
      userId,
      email,
      name: input.name.trim(),
      req: input.req,
    });

    const sess = await this.createSession({
      userId,
      activeOrgId: orgId,
      userAgent: input.req?.header('user-agent') ?? null,
      ipAddress: input.req?.ip ?? null,
    });

    const createdUser = (await db.getUserById(userId))!;
    return {
      ok: true,
      user: toPublicUser(createdUser),
      organization: {
        orgId,
        name: orgName,
        slug: orgSlug,
        productIntent: input.productIntent ?? null,
      },
      sessionToken: sess.rawToken,
      sessionId: sess.sessionId,
      csrfToken: sess.csrfToken,
      expiresInSeconds: sess.expiresInSeconds,
      verificationEmailSent,
    };
  }

  async issueAndSendVerificationEmail(input: {
    userId: string;
    email: string;
    name: string;
    req?: Request;
  }): Promise<boolean> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_VERIFY_MS).toISOString();
    await getDatabase().saveAuthToken({
      tokenHash,
      userId: input.userId,
      purpose: 'email_verification',
      expiresAt,
    });

    const baseUrl = this.resolveBaseUrl(input.req);
    const verifyUrl = `${baseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
    this.onDispatchToken?.({
      email: input.email,
      purpose: 'email_verification',
      token: rawToken,
      url: verifyUrl,
    });

    if (!this.emailService.isConfigured()) {
      return false;
    }
    const res = await this.emailService.sendEmailVerification({
      to: input.email,
      name: input.name,
      verifyUrl,
      token: rawToken,
    });
    return res.sent;
  }

  async verifyEmailToken(rawToken: string): Promise<{ok: boolean; user?: CustomerPublicUser}> {
    const db = getDatabase();
    const tokenHash = this.hashToken(rawToken.trim());
    const consumed = await db.consumeAuthToken(tokenHash, 'email_verification');
    if (!consumed) return {ok: false};
    await db.markUserEmailVerified(consumed.userId);
    const user = await db.getUserById(consumed.userId);
    if (!user) return {ok: false};
    await db.recordAuditLog({
      auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      orgId: user.defaultOrgId,
      userId: user.id,
      action: 'customer.email_verified',
      resourceType: 'user',
      resourceId: user.id,
    });
    return {ok: true, user: toPublicUser(user)};
  }

  async loginCustomer(input: {
    email: string;
    password: string;
    req?: Request;
  }): Promise<
    | {
        ok: true;
        user: CustomerPublicUser;
        sessionToken: string;
        sessionId: string;
        csrfToken: string;
        expiresInSeconds: number;
      }
    | {ok: false; code: 'INVALID_CREDENTIALS'; error: string}
  > {
    const db = getDatabase();
    const email = input.email.trim().toLowerCase();
    const user = await db.getUserByEmail(email);
    const valid = user ? await verifyPasswordScrypt(input.password, user.passwordHash) : false;
    if (!user || !valid) {
      return {
        ok: false,
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid email address or password.',
      };
    }

    const orgs = await db.listOrganizationsForUser(user.id);
    const activeOrgId = user.defaultOrgId || orgs[0]?.orgId || '';
    const sess = await this.createSession({
      userId: user.id,
      activeOrgId,
      userAgent: input.req?.header('user-agent') ?? null,
      ipAddress: input.req?.ip ?? null,
    });

    await db.recordAuditLog({
      auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      orgId: activeOrgId || null,
      userId: user.id,
      action: 'customer.login',
      resourceType: 'session',
      resourceId: sess.sessionId,
      ipAddress: input.req?.ip ?? null,
    });

    return {
      ok: true,
      user: toPublicUser(user),
      sessionToken: sess.rawToken,
      sessionId: sess.sessionId,
      csrfToken: sess.csrfToken,
      expiresInSeconds: sess.expiresInSeconds,
    };
  }

  async requestPasswordReset(input: {email: string; req?: Request}): Promise<{sent: boolean}> {
    const db = getDatabase();
    const user = await db.getUserByEmail(input.email.trim().toLowerCase());
    if (!user) {
      // Do not reveal account existence
      return {sent: false};
    }

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_RESET_MS).toISOString();
    await db.saveAuthToken({
      tokenHash,
      userId: user.id,
      purpose: 'password_reset',
      expiresAt,
    });

    const baseUrl = this.resolveBaseUrl(input.req);
    const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    this.onDispatchToken?.({
      email: user.email,
      purpose: 'password_reset',
      token: rawToken,
      url: resetUrl,
    });

    if (!this.emailService.isConfigured()) {
      return {sent: false};
    }
    const res = await this.emailService.sendPasswordReset({
      to: user.email,
      name: user.name || 'Developer',
      resetUrl,
    });
    return {sent: res.sent};
  }

  async resetPasswordWithToken(input: {
    token: string;
    newPassword: string;
  }): Promise<{ok: boolean}> {
    const db = getDatabase();
    const tokenHash = this.hashToken(input.token.trim());
    const consumed = await db.consumeAuthToken(tokenHash, 'password_reset');
    if (!consumed) return {ok: false};

    const newHash = await hashPasswordScrypt(input.newPassword);
    await db.updateUserPasswordHash(consumed.userId, newHash);
    // Revoke all active sessions after password reset
    await db.revokeAllCustomerSessionsForUser(consumed.userId);
    const user = await db.getUserById(consumed.userId);
    await db.recordAuditLog({
      auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      orgId: user?.defaultOrgId ?? null,
      userId: consumed.userId,
      action: 'customer.password_reset',
      resourceType: 'user',
      resourceId: consumed.userId,
    });
    return {ok: true};
  }

  async changePassword(input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
    currentSessionId?: string;
    orgId?: string | null;
    ipAddress?: string | null;
  }): Promise<
    | {ok: true; revokedOtherSessions: number}
    | {ok: false; code: 'INVALID_CURRENT_PASSWORD' | 'USER_NOT_FOUND'; error: string}
  > {
    const db = getDatabase();
    const user = await db.getUserById(input.userId);
    if (!user) {
      return {ok: false, code: 'USER_NOT_FOUND', error: 'Account not found.'};
    }
    const valid = await verifyPasswordScrypt(input.currentPassword, user.passwordHash);
    if (!valid) {
      return {
        ok: false,
        code: 'INVALID_CURRENT_PASSWORD',
        error: 'Current password is incorrect.',
      };
    }

    const newHash = await hashPasswordScrypt(input.newPassword);
    await db.updateUserPasswordHash(user.id, newHash);
    const revokedOtherSessions = await db.revokeAllCustomerSessionsForUser(
      user.id,
      input.currentSessionId
    );
    await db.recordAuditLog({
      auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      orgId: input.orgId ?? user.defaultOrgId ?? null,
      userId: user.id,
      action: 'customer.password_changed',
      resourceType: 'user',
      resourceId: user.id,
      metadata: {revokedOtherSessions},
      ipAddress: input.ipAddress ?? null,
    });
    return {ok: true, revokedOtherSessions};
  }

  async createSession(input: {
    userId: string;
    activeOrgId: string;
    userAgent: string | null;
    ipAddress: string | null;
  }): Promise<{rawToken: string; sessionId: string; csrfToken: string; expiresInSeconds: number}> {
    const rawToken = `oz_csess_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = this.hashToken(rawToken);
    const sessionId = `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const csrfToken = crypto.randomBytes(24).toString('base64url');
    const expiresInSeconds = this.config.auth.sessionTtlSeconds;
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();

    await getDatabase().saveCustomerSession({
      sessionId,
      userId: input.userId,
      tokenHash,
      activeOrgId: input.activeOrgId,
      csrfToken,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
      expiresAt,
    });

    return {rawToken, sessionId, csrfToken, expiresInSeconds};
  }

  private extractCustomerSessionToken(req: Request): string | null {
    const cookies = parseCookieHeader(req.header('cookie'));
    const cookieToken = cookies[CUSTOMER_SESSION_COOKIE];
    if (cookieToken && cookieToken.startsWith('oz_csess_')) {
      return cookieToken;
    }
    const headerToken = req.header('x-customer-session')?.trim();
    if (headerToken && headerToken.startsWith('oz_csess_')) {
      return headerToken;
    }
    return null;
  }

  async resolveCustomerSessionFromRequest(req: Request): Promise<TenantContext | null> {
    const rawToken = this.extractCustomerSessionToken(req);
    if (!rawToken) return null;

    const db = getDatabase();
    const tokenHash = this.hashToken(rawToken);
    const session = await db.getCustomerSessionByTokenHash(tokenHash);
    if (!session) return null;
    if (session.revokedAt) return null;
    if (session.expiresAt <= new Date().toISOString()) return null;

    const user = await db.getUserById(session.userId);
    if (!user) return null;
    const orgId = session.activeOrgId || user.defaultOrgId;
    if (!orgId) return null;

    const membership = await db.getOrganizationMember(orgId, user.id);
    if (!membership) return null;

    return {
      tenantId: orgId,
      authMode: 'customer_session',
      label: user.name || user.email,
      concurrencyLimit: this.config.auth.tenantConcurrencyLimit,
      orgId,
      userId: user.id,
      orgRole: membership.role,
      sessionId: session.sessionId,
      csrfToken: session.csrfToken,
      emailVerified: user.emailVerified,
    };
  }

  async revokeSessionFromRequest(req: Request): Promise<boolean> {
    const rawToken = this.extractCustomerSessionToken(req);
    if (!rawToken) return false;
    const db = getDatabase();
    const session = await db.getCustomerSessionByTokenHash(this.hashToken(rawToken));
    if (!session) return false;
    return await db.revokeCustomerSessionById(session.sessionId, session.userId);
  }

  async deleteCustomerAccount(input: {
    userId: string;
    orgId: string;
    password?: string;
    onPurgeExternalAssets?: (summary: {
      deletedOrgIds: string[];
      storageTargets: Array<{storageDriver: string; storageKey: string}>;
    }) => Promise<void> | void;
  }): Promise<
    | {
        ok: true;
        deletedOrgIds: string[];
        purgedTables: string[];
        deletedBlobsCount: number;
      }
    | {ok: false; status: number; code: string; error: string}
  > {
    const db = getDatabase();
    const user = await db.getUserById(input.userId);
    if (!user) {
      return {ok: false, status: 404, code: 'NOT_FOUND', error: 'Account not found.'};
    }

    if (user.passwordHash) {
      if (!input.password || !(await verifyPasswordScrypt(input.password, user.passwordHash))) {
        return {
          ok: false,
          status: 403,
          code: 'INVALID_PASSWORD',
          error: 'Password confirmation failed. Account was not deleted.',
        };
      }
    }

    const deletion = await db.deleteTenantAccount({
      orgId: input.orgId,
      userId: input.userId,
    });

    if (input.onPurgeExternalAssets) {
      await input.onPurgeExternalAssets({
        deletedOrgIds: deletion.deletedOrgIds,
        storageTargets: deletion.storageTargets,
      });
    }

    return {
      ok: true,
      deletedOrgIds: deletion.deletedOrgIds,
      purgedTables: deletion.purgedTables,
      deletedBlobsCount: deletion.storageTargets.length,
    };
  }
}

export function verifyCsrfForCustomerSession(
  req: Request,
  res: Response,
  next: NextFunction
): void | Response {
  const tenant = (req as Request & {tenant?: TenantContext}).tenant;
  if (!tenant || tenant.authMode !== 'customer_session') {
    return next();
  }
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  const provided = req.header('x-csrf-token')?.trim() || '';
  const expected = tenant.csrfToken || '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({
      error: 'CSRF token mismatch or missing X-CSRF-Token header.',
      code: 'CSRF_FORBIDDEN',
    });
  }
  return next();
}

export function toPublicUser(user: UserRecord): CustomerPublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name || user.email.split('@')[0] || 'Developer',
    role: user.role,
    emailVerified: user.emailVerified,
    defaultOrgId: user.defaultOrgId,
    termsAcceptedAt: user.termsAcceptedAt ?? null,
    createdAt: user.createdAt,
  };
}

export function requireVerifiedEmail(config: OriginZeroConfig): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void | Response => {
    const tenant = (req as Request & {tenant?: TenantContext}).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    if (tenant.authMode === 'admin_key' || tenant.authMode === 'api_key') return next();
    if (tenant.authMode === 'preview_session' && !config.isProduction) return next();
    if (tenant.emailVerified) return next();
    if (!config.isProduction && config.auth.allowUnverifiedDev) return next();


    return res.status(403).json({
      error: 'Email verification required to perform this action. Please verify your email address.',
      code: 'EMAIL_NOT_VERIFIED',
    });
  };
}

export function assertAuthMode(allowedModes: Array<TenantContext['authMode']>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void | Response => {
    const tenant = (req as Request & {tenant?: TenantContext}).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    if (tenant.authMode === 'admin_key') return next();
    if (allowedModes.includes(tenant.authMode)) {
      return next();
    }
    return res.status(403).json({
      error: `Access forbidden for auth mode "${tenant.authMode}".`,
      code: 'FORBIDDEN',
    });
  };
}

export function requireOrgRole(allowedRoles: string[]): RequestHandler {
  const allowed = new Set(allowedRoles.map((r) => r.toLowerCase()));
  return (req: Request, res: Response, next: NextFunction): void | Response => {
    const tenant = (req as Request & {tenant?: TenantContext}).tenant;
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    if (tenant.authMode === 'admin_key') return next();
    if (tenant.authMode === 'preview_session') return next();
    if (tenant.authMode === 'customer_session') {
      const role = (tenant.orgRole || '').toLowerCase();
      if (role && allowed.has(role)) {
        return next();
      }
      return res.status(403).json({
        error: 'Insufficient workspace permissions for this action.',
        code: 'FORBIDDEN',
      });
    }
    return res.status(403).json({
      error: 'Workspace role required for this action.',
      code: 'FORBIDDEN',
    });
  };
}
