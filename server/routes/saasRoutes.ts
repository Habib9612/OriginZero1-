import crypto from 'node:crypto';
import express, {type Request, type Response, type RequestHandler} from 'express';
import {z} from 'zod';
import {
  checkProjectAllowance,
  checkRetrievalAllowance,
  getBillingSummaryForTenant,
  processVerifiedBillingWebhookEvent,
  verifyStripeWebhookSignature,
} from '../billing/billingService.ts';
import type {OriginZeroConfig} from '../config/env.ts';
import {getDatabase} from '../db/index.ts';
import type {IntelligenceEngine} from '../intelligence/routerEngine.ts';
import {
  type CustomerAuthService,
  assertAuthMode,
  requireOrgRole,
  requireVerifiedEmail,
  serializeClearSessionCookie,
  serializeSessionCookie,
  toPublicUser,
  verifyCsrfForCustomerSession,
} from '../security/customerAuth.ts';
import type {TenantRateLimiter} from '../security/rateLimiter.ts';
import {SsrfBlockedError} from '../security/ssrf.ts';
import type {TemporalIntelligenceService} from '../temporal/snapshotService.ts';
import type {TemporalSeverity} from '../temporal/types.ts';
import type {WatchService} from '../fact-stream/watchService.ts';
import {fireAndForgetFunnelEvent} from '../observability/activationFunnel.ts';
import {fireAndForgetAnalyticsEvent} from '../analytics/analyticsStore.ts';
import type {NotificationService} from '../email/notificationService.ts';
import type {WaitlistReferralService} from '../growth/waitlistReferralService.ts';
import type {TenantContext} from '../types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

const RegisterSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80),
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128),
  organizationName: z.string().trim().min(2).max(80).optional(),
  productIntent: z.enum(['agents', 'models']).optional(),
  acceptedTerms: z.boolean().optional(),
  referralCode: z.string().trim().max(32).optional(),
  inviteToken: z.string().trim().max(128).optional(),
});

const LoginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Password is required.').max(128),
});

const ForgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
});

const ResetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Invalid reset token.').max(256),
  password: z
    .string()
    .min(8, 'New password must be at least 8 characters.')
    .max(128),
});

const VerifyEmailSchema = z.object({
  token: z.string().trim().min(16, 'Invalid verification token.').max(256),
});

const CreateProjectSchema = z.object({
  name: z.string().trim().min(2, 'Project name must be at least 2 characters.').max(64),
  environment: z.enum(['development', 'production']).default('development'),
});

const UpdateProjectSchema = z.object({
  name: z.string().trim().min(2).max(64).optional(),
  environment: z.enum(['development', 'production']).optional(),
});

const UpdateSettingsSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  organizationName: z.string().trim().min(2).max(80).optional(),
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.').max(128),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters.')
    .max(128),
});

const CheckoutIntentSchema = z.object({
  planCode: z.enum(['FREE', 'PRO', 'SCALE', 'ENTERPRISE']),
});

function wrapAsyncHandler(fn: RequestHandler): RequestHandler {
  if (fn.length >= 4) return fn;
  return (req, res, next) => {
    try {
      const maybePromise = (fn as (...args: any[]) => unknown)(req, res, next);
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        (maybePromise as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

function withAsyncSafety(router: express.Router): express.Router {
  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const orig = router[method].bind(router);
    router[method] = ((path: any, ...handlers: any[]) =>
      orig(
        path,
        ...handlers.map((h) => (typeof h === 'function' ? wrapAsyncHandler(h) : h))
      )) as typeof router[typeof method];
  }
  return router;
}

export function createSaasRouter(deps: {
  config: OriginZeroConfig;
  customerAuth: CustomerAuthService;
  requireTenantAuth: RequestHandler;
  engine: IntelligenceEngine;
  tenantRateLimiter?: TenantRateLimiter;
  allowLoopbackForTests?: boolean;
  getActiveSessionsCount?: () => number;
  temporalService?: TemporalIntelligenceService;
  watchService?: WatchService;
  factStreamEnabled?: boolean;
  notificationService?: NotificationService;
  waitlistReferralService?: WaitlistReferralService;
  onPurgeTenantData?: (summary: {
    deletedOrgIds: string[];
    storageTargets: Array<{storageDriver: string; storageKey: string}>;
  }) => Promise<void> | void;
}) {
  const router = withAsyncSafety(express.Router());
  const {
    config,
    customerAuth,
    requireTenantAuth,
    engine,
    tenantRateLimiter,
    allowLoopbackForTests,
    getActiveSessionsCount,
    temporalService,
    watchService,
    factStreamEnabled,
    notificationService,
    waitlistReferralService,
    onPurgeTenantData,
  } = deps;

  // =========================================================================
  // Phase B: Customer Authentication
  // =========================================================================

  router.post('/api/auth/register', async (req, res) => {
    const ipKey = `reg:${req.ip || 'local'}`;
    const rate = await customerAuth.checkAuthRateLimit(ipKey);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Too many registration attempts. Please wait a minute and retry.',
        code: 'RATE_LIMITED',
      });
    }

    const parsed = RegisterSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid registration fields.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (parsed.data.acceptedTerms === false) {
      return res.status(400).json({
        error: 'You must accept the Terms of Service and Privacy Policy to create an account.',
        code: 'TERMS_NOT_ACCEPTED',
      });
    }

    let consumedReferralCode = parsed.data.referralCode || null;

    if (config.growth.waitlistEnabled && waitlistReferralService) {
      if (!parsed.data.inviteToken) {
        const joined = await waitlistReferralService.joinWaitlist({
          email: parsed.data.email,
          referralCode: consumedReferralCode,
        });
        return res.status(202).json({
          waitlisted: true,
          alreadyJoined: joined.alreadyJoined,
          position: joined.entry.position,
          message: `You're #${joined.entry.position} in line on the OriginZero waitlist.`,
        });
      }
      const tokenCheck = await waitlistReferralService.consumeWaitlistInviteToken(
        parsed.data.inviteToken,
        parsed.data.email
      );
      if (!tokenCheck.ok) {
        return res.status(403).json({
          error: tokenCheck.error,
          code: tokenCheck.code,
        });
      }
      if (!consumedReferralCode && tokenCheck.referralCode) {
        consumedReferralCode = tokenCheck.referralCode;
      }
    }

    const result = await customerAuth.registerCustomer({
      name: parsed.data.name,
      email: parsed.data.email,
      password: parsed.data.password,
      organizationName: parsed.data.organizationName,
      productIntent: parsed.data.productIntent,
      acceptedTerms: parsed.data.acceptedTerms,
      req,
    });

    if (!result.ok) {
      return res.status(409).json({
        error: result.error,
        code: result.code,
      });
    }

    fireAndForgetFunnelEvent(result.organization.orgId, 'signup');
    fireAndForgetAnalyticsEvent(
      result.organization.orgId,
      'signup',
      {productIntent: parsed.data.productIntent || 'default'},
      config.growth.analyticsEnabled
    );

    if (consumedReferralCode && waitlistReferralService) {
      void waitlistReferralService
        .resolveReferrerTenantId(consumedReferralCode)
        .then((referrerTenantId) => {
          if (referrerTenantId && referrerTenantId !== result.organization.orgId) {
            fireAndForgetAnalyticsEvent(
              referrerTenantId,
              'referral_signup',
              {productIntent: parsed.data.productIntent || 'default'},
              config.growth.analyticsEnabled
            );
          }
        })
        .catch(() => {});
    }

    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(result.sessionToken, result.expiresInSeconds, req)
    );
    return res.status(201).json({
      user: result.user,
      organization: result.organization,
      csrfToken: result.csrfToken,
      sessionToken: result.sessionToken,
      verificationEmailSent: result.verificationEmailSent,
      expiresInSeconds: result.expiresInSeconds,
    });
  });

  router.post('/api/auth/login', async (req, res) => {
    const ipRate = await customerAuth.checkAuthRateLimit(`login:ip:${req.ip || 'local'}`);
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: 'Too many login attempts. Retry after 60 seconds.',
        code: 'RATE_LIMITED',
      });
    }

    const parsed = LoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid login fields.',
        code: 'VALIDATION_ERROR',
      });
    }

    const emailNormalized = parsed.data.email.toLowerCase();
    const acctRate = await customerAuth.checkAuthRateLimit(`login:acct:${emailNormalized}`);
    const ipEmailRate = await customerAuth.checkAuthRateLimit(`login:${req.ip || 'local'}:${emailNormalized}`);
    if (!acctRate.allowed || !ipEmailRate.allowed) {
      return res.status(429).json({
        error: 'Too many login attempts. Retry after 60 seconds.',
        code: 'RATE_LIMITED',
      });
    }

    const result = await customerAuth.loginCustomer({
      email: parsed.data.email,
      password: parsed.data.password,
      req,
    });

    if (!result.ok) {
      return res.status(401).json({
        error: result.error,
        code: result.code,
      });
    }

    const orgs = await getDatabase().listOrganizationsForUser(result.user.id);
    res.setHeader(
      'Set-Cookie',
      serializeSessionCookie(result.sessionToken, result.expiresInSeconds, req)
    );
    return res.json({
      user: result.user,
      organizations: orgs,
      csrfToken: result.csrfToken,
      sessionToken: result.sessionToken,
      expiresInSeconds: result.expiresInSeconds,
    });
  });

  router.post(
    '/api/auth/logout',
    async (req, res, next) => {
      try {
        const tenant = await customerAuth.resolveCustomerSessionFromRequest(req);
        if (tenant) {
          (req as RequestWithTenant).tenant = tenant;
        }
        return verifyCsrfForCustomerSession(req, res, next);
      } catch (err) {
        return next(err);
      }
    },
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant;
      if (tenant) {
        await customerAuth.revokeSessionFromRequest(req);
      }
      res.setHeader('Set-Cookie', serializeClearSessionCookie(req));
      return res.json({ok: true});
    }
  );

  router.post('/api/auth/verify-email', async (req, res) => {
    const rate = await customerAuth.checkAuthRateLimit(`verify:${req.ip || 'local'}`);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Too many verification attempts. Please wait a minute and retry.',
        code: 'RATE_LIMITED',
      });
    }
    const parsed = VerifyEmailSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid verification token.',
        code: 'VALIDATION_ERROR',
      });
    }
    const outcome = await customerAuth.verifyEmailToken(parsed.data.token);
    if (!outcome.ok) {
      return res.status(400).json({
        error: 'Verification link is invalid or has expired.',
        code: 'INVALID_TOKEN',
      });
    }
    const verifiedUser = outcome.user;
    if (verifiedUser?.defaultOrgId) {
      fireAndForgetAnalyticsEvent(
        verifiedUser.defaultOrgId,
        'email_verified',
        {},
        config.growth.analyticsEnabled
      );
      notificationService?.queueWelcomeEmail({
        tenantId: verifiedUser.defaultOrgId,
        to: verifiedUser.email,
        name: verifiedUser.name || 'Developer',
      });
    }
    return res.json({ok: true, user: outcome.user});
  });

  router.post('/api/auth/resend-verification', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if (tenant.authMode !== 'customer_session' || !tenant.userId) {
      return res.status(403).json({
        error: 'Customer session required.',
        code: 'FORBIDDEN',
      });
    }
    const rate = await customerAuth.checkAuthRateLimit(`resend:${tenant.userId}`);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Verification email requested too recently. Please wait before resending.',
        code: 'RATE_LIMITED',
      });
    }
    const user = await getDatabase().getUserById(tenant.userId);
    if (!user) {
      return res.status(404).json({error: 'User not found.', code: 'NOT_FOUND'});
    }
    if (user.emailVerified) {
      return res.json({ok: true, alreadyVerified: true, sent: false});
    }
    const sent = await customerAuth.issueAndSendVerificationEmail({
      userId: user.id,
      email: user.email,
      name: user.name || 'Developer',
      req,
    });
    return res.json({ok: true, sent});
  });

  router.post('/api/auth/forgot-password', async (req, res) => {
    const rate = await customerAuth.checkAuthRateLimit(`forgot:${req.ip || 'local'}`);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Too many password reset requests. Wait a minute before retrying.',
        code: 'RATE_LIMITED',
      });
    }
    const parsed = ForgotPasswordSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Enter a valid email address.',
        code: 'VALIDATION_ERROR',
      });
    }
    await customerAuth.requestPasswordReset({email: parsed.data.email, req});
    return res.json({
      ok: true,
      message: 'If an account matches that email address, password reset instructions have been queued.',
    });
  });

  router.post('/api/auth/reset-password', async (req, res) => {
    const rate = await customerAuth.checkAuthRateLimit(`reset:${req.ip || 'local'}`);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Too many password reset attempts. Please wait a minute and retry.',
        code: 'RATE_LIMITED',
      });
    }
    const parsed = ResetPasswordSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid password reset request.',
        code: 'VALIDATION_ERROR',
      });
    }
    const outcome = await customerAuth.resetPasswordWithToken({
      token: parsed.data.token,
      newPassword: parsed.data.password,
    });
    if (!outcome.ok) {
      return res.status(400).json({
        error: 'Password reset token is invalid or has expired.',
        code: 'INVALID_TOKEN',
      });
    }
    res.setHeader('Set-Cookie', serializeClearSessionCookie(req));
    return res.json({ok: true});
  });

  router.post(
    '/api/auth/change-password',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      if (!tenant.userId) {
        return res.status(403).json({error: 'Customer workspace session required.', code: 'FORBIDDEN'});
      }
      const rate = await customerAuth.checkAuthRateLimit(`chpwd:${tenant.userId}`);
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Too many password update attempts. Please wait a minute.',
          code: 'RATE_LIMITED',
        });
      }
      const parsed = ChangePasswordSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid password payload.',
          code: 'VALIDATION_ERROR',
        });
      }
      const outcome = await customerAuth.changePassword({
        userId: tenant.userId,
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword,
        currentSessionId: tenant.sessionId ?? undefined,
        orgId: tenant.orgId ?? null,
        ipAddress: req.ip ?? null,
      });
      if (!outcome.ok) {
        return res.status(outcome.code === 'USER_NOT_FOUND' ? 404 : 403).json({
          error: outcome.error,
          code: outcome.code,
        });
      }
      return res.json({
        ok: true,
        revokedOtherSessions: outcome.revokedOtherSessions,
      });
    }
  );

  router.get('/api/auth/me', async (req, res) => {
    const tenant = await customerAuth.resolveCustomerSessionFromRequest(req);
    if (!tenant || !tenant.userId) {
      return res.status(401).json({
        authenticated: false,
        code: 'UNAUTHORIZED',
      });
    }
    const db = getDatabase();
    const user = await db.getUserById(tenant.userId);
    if (!user) {
      return res.status(401).json({authenticated: false, code: 'UNAUTHORIZED'});
    }
    const orgId = tenant.orgId || tenant.tenantId;
    const orgs = await db.listOrganizationsForUser(user.id);
    const activeOrg = orgs.find((o) => o.orgId === orgId) || orgs[0] || null;
    const projectCount = await db.countProjectsForOrg(orgId);
    const keyCount = await db.countActiveApiKeysForOrg(orgId);
    const overview = await db.getOverviewAndAnalytics(orgId, {days: 30});

    return res.json({
      authenticated: true,
      user: toPublicUser(user),
      organizations: orgs,
      activeOrg,
      csrfToken: tenant.csrfToken,
      onboarding: {
        hasProject: projectCount > 0,
        hasApiKey: keyCount > 0,
        hasSuccessfulRequest: overview.successfulRequests > 0,
        completed: projectCount > 0 && keyCount > 0 && overview.successfulRequests > 0,
      },
    });
  });

  router.post('/api/auth/sessions/revoke-all', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if (tenant.authMode !== 'customer_session' || !tenant.userId) {
      return res.status(403).json({
        error: 'Customer session required to manage browser sessions.',
        code: 'FORBIDDEN',
      });
    }
    const keepCurrent = req.body?.keepCurrent !== false;
    const revokedCount = await getDatabase().revokeAllCustomerSessionsForUser(
      tenant.userId,
      keepCurrent ? tenant.sessionId ?? undefined : undefined
    );
    return res.json({ok: true, revokedCount});
  });

  router.delete('/api/auth/sessions/:sessionId', requireTenantAuth, async (req, res) => {
    const tenant = (req as RequestWithTenant).tenant!;
    if (tenant.authMode !== 'customer_session' || !tenant.userId) {
      return res.status(403).json({
        error: 'Customer session required.',
        code: 'FORBIDDEN',
      });
    }
    const revoked = await getDatabase().revokeCustomerSessionById(req.params.sessionId, tenant.userId);
    return res.json({ok: true, revoked});
  });

  // =========================================================================
  // Phase C & D: Projects CRUD
  // =========================================================================

  router.get(
    '/api/projects',
    requireTenantAuth,
    assertAuthMode(['customer_session', 'preview_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const orgId = tenant.orgId || tenant.tenantId;
      const projects = await getDatabase().listProjectsForOrg(orgId);
      return res.json({orgId, projects});
    }
  );

  router.post(
    '/api/projects',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const orgId = tenant.orgId || tenant.tenantId;
      const parsed = CreateProjectSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid project details.',
          code: 'VALIDATION_ERROR',
        });
      }

      const allowance = await checkProjectAllowance(orgId);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.reason,
          code: 'PLAN_LIMIT_REACHED',
        });
      }

      const db = getDatabase();
      const projectId = `proj_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const project = await db.createProject({
        projectId,
        orgId,
        name: parsed.data.name,
        environment: parsed.data.environment,
        createdByUserId: tenant.userId ?? null,
      });

      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId,
        userId: tenant.userId ?? null,
        action: 'project.created',
        resourceType: 'project',
        resourceId: project.projectId,
        metadata: {name: project.name, environment: project.environment},
        ipAddress: req.ip ?? null,
      });

      return res.status(201).json({project});
    }
  );

  router.patch(
    '/api/projects/:projectId',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const orgId = tenant.orgId || tenant.tenantId;
      const db = getDatabase();
      const existing = await db.getProject(req.params.projectId);
      if (!existing) {
        return res.status(404).json({error: 'Project not found.', code: 'NOT_FOUND'});
      }
      if (existing.orgId !== orgId && tenant.authMode !== 'admin_key') {
        return res.status(403).json({error: 'Forbidden: project belongs to another workspace.', code: 'FORBIDDEN'});
      }

      const parsed = UpdateProjectSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid update payload.',
          code: 'VALIDATION_ERROR',
        });
      }

      await db.updateProject(existing.projectId, existing.orgId, parsed.data);
      const updated = await db.getProject(existing.projectId);
      return res.json({project: updated});
    }
  );

  // =========================================================================
  // Phase D: Overview, Requests Explorer & Analytics
  // =========================================================================

  router.get(
    '/api/overview',
    requireTenantAuth,
    assertAuthMode(['customer_session', 'api_key', 'preview_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const tenantId = tenant.tenantId;
      const orgId = tenant.orgId || tenantId;
      const days = Number(req.query.days) || 30;
      const db = getDatabase();

      let projectId: string | undefined;
      try {
        const rawProj =
          typeof req.query.projectId === 'string' && req.query.projectId.trim()
            ? req.query.projectId.trim()
            : undefined;
        if (tenant.projectId) {
          if (rawProj && rawProj !== tenant.projectId) {
            return res.status(403).json({error: 'Forbidden: project-scoped API key cannot access another project.', code: 'FORBIDDEN'});
          }
          projectId = tenant.projectId;
        } else {
          projectId = rawProj;
        }
      } catch {
        return res.status(403).json({error: 'Forbidden project scope.', code: 'FORBIDDEN'});
      }

      if (projectId) {
        const proj = await db.getProject(projectId);
        if (!proj || (proj.orgId !== orgId && tenant.authMode !== 'admin_key')) {
          return res.status(403).json({error: 'Project access forbidden.', code: 'FORBIDDEN'});
        }
      }

      const analytics = await db.getOverviewAndAnalytics(tenantId, {projectId, days});
      const recent = await db.queryRetrievalHistory({
        tenantId,
        projectId,
        limit: 10,
        offset: 0,
      });

      const isCustomerSession = tenant.authMode === 'customer_session';
      if (!isCustomerSession) {
        return res.json({
          tenantId,
          projectId: projectId ?? null,
          kpis: {
            totalRequests: analytics.totalRequests,
            successfulRequests: analytics.successfulRequests,
            failedRequests: analytics.failedRequests,
            successRatePct: analytics.successRatePct,
            cacheHitRatePct: analytics.cacheHitRatePct,
            avgLatencyMs: analytics.avgLatencyMs,
            p95LatencyMs: analytics.p95LatencyMs,
            costUnitsUsed: analytics.costUnitsTotal,
          },
          layerDistribution: analytics.layerDistribution,
          recentRequests: recent.items,
          runtime: {
            cacheBackend: engine.ghost.getBackendMode(),
            browserMode: engine.browserRenderer.mode,
          },
        });
      }

      const projects = await db.listProjectsForOrg(orgId);
      const activeKeys = await db.listApiKeys(tenantId, {projectId, includeRevoked: false});
      const billing = await getBillingSummaryForTenant(tenantId, config);

      return res.json({
        tenantId,
        orgId,
        kpis: {
          totalRequests: analytics.totalRequests,
          successfulRequests: analytics.successfulRequests,
          failedRequests: analytics.failedRequests,
          successRatePct: analytics.successRatePct,
          cacheHitRatePct: analytics.cacheHitRatePct,
          avgLatencyMs: analytics.avgLatencyMs,
          p95LatencyMs: analytics.p95LatencyMs,
          activeProjects: projectId ? projects.filter((p) => p.projectId === projectId).length : projects.length,
          activeApiKeys: activeKeys.length,
          costUnitsUsed: analytics.costUnitsTotal,
          monthlyRequestLimit: billing.subscription.monthlyRequestLimit,
          monthlyCreditLimit: billing.subscription.monthlyCreditLimit,
        },
        layerDistribution: analytics.layerDistribution,
        recentRequests: recent.items,
        runtime: {
          cacheBackend: engine.ghost.getBackendMode(),
          browserMode: engine.browserRenderer.mode,
        },
        onboarding: {
          hasProject: projects.length > 0,
          hasApiKey: activeKeys.length > 0,
          hasSuccessfulRequest: analytics.successfulRequests > 0,
        },
      });
    }
  );

  router.get(
    '/api/requests',
    requireTenantAuth,
    assertAuthMode(['customer_session', 'api_key', 'preview_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const tenantId = tenant.tenantId;
      const orgId = tenant.orgId || tenantId;
      const db = getDatabase();

      let projectId: string | undefined;
      try {
        const rawProj =
          typeof req.query.projectId === 'string' && req.query.projectId.trim()
            ? req.query.projectId.trim()
            : undefined;
        if (tenant.projectId) {
          if (rawProj && rawProj !== tenant.projectId) {
            return res.status(403).json({error: 'Forbidden: project-scoped API key cannot access another project.', code: 'FORBIDDEN'});
          }
          projectId = tenant.projectId;
        } else {
          projectId = rawProj;
        }
      } catch {
        return res.status(403).json({error: 'Forbidden project scope.', code: 'FORBIDDEN'});
      }

      if (projectId) {
        const proj = await db.getProject(projectId);
        if (!proj || (proj.orgId !== orgId && tenant.authMode !== 'admin_key')) {
          return res.status(403).json({error: 'Project access forbidden.', code: 'FORBIDDEN'});
        }
      }

      const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 25));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const result = await db.queryRetrievalHistory({
        tenantId,
        projectId,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        layer: typeof req.query.layer === 'string' ? req.query.layer : undefined,
        cacheStatus: typeof req.query.cacheStatus === 'string' ? req.query.cacheStatus : undefined,
        domain: typeof req.query.domain === 'string' ? req.query.domain : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        errorType: typeof req.query.errorType === 'string' ? req.query.errorType : undefined,
        fromIso: typeof req.query.from === 'string' ? req.query.from : undefined,
        toIso: typeof req.query.to === 'string' ? req.query.to : undefined,
        limit,
        offset,
      });

      return res.json({
        tenantId,
        items: result.items,
        total: result.total,
        limit,
        offset,
      });
    }
  );

  router.get(
    '/api/requests/:requestId',
    requireTenantAuth,
    assertAuthMode(['customer_session', 'api_key', 'preview_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const detail = await getDatabase().getRetrievalDetail(tenant.tenantId, req.params.requestId);
      if (!detail) {
        return res.status(404).json({
          error: 'Request trace not found in this workspace.',
          code: 'NOT_FOUND',
        });
      }
      if (tenant.projectId && detail.projectId !== tenant.projectId) {
        return res.status(403).json({error: 'Forbidden trace belongs to another project.', code: 'FORBIDDEN'});
      }
      return res.json({request: detail});
    }
  );

  router.get(
    '/api/analytics',
    requireTenantAuth,
    assertAuthMode(['customer_session', 'api_key', 'preview_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const tenantId = tenant.tenantId;
      const orgId = tenant.orgId || tenantId;
      const db = getDatabase();

      let projectId: string | undefined;
      try {
        const rawProj =
          typeof req.query.projectId === 'string' && req.query.projectId.trim()
            ? req.query.projectId.trim()
            : undefined;
        if (tenant.projectId) {
          if (rawProj && rawProj !== tenant.projectId) {
            return res.status(403).json({error: 'Forbidden: project-scoped API key cannot access another project.', code: 'FORBIDDEN'});
          }
          projectId = tenant.projectId;
        } else {
          projectId = rawProj;
        }
      } catch {
        return res.status(403).json({error: 'Forbidden project scope.', code: 'FORBIDDEN'});
      }

      const days = Math.max(1, Math.min(90, Number(req.query.days) || 30));

      if (projectId) {
        const proj = await db.getProject(projectId);
        if (!proj || (proj.orgId !== orgId && tenant.authMode !== 'admin_key')) {
          return res.status(403).json({error: 'Project access forbidden.', code: 'FORBIDDEN'});
        }
      }

      const analytics = await db.getOverviewAndAnalytics(tenantId, {projectId, days});
      return res.json({tenantId, projectId: projectId ?? null, ...analytics});
    }
  );

  // =========================================================================
  // Phase E: Subscriptions, Quotas & Billing
  // =========================================================================

  router.get(
    '/api/billing/summary',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const summary = await getBillingSummaryForTenant(tenant.tenantId, config);
      return res.json(summary);
    }
  );

  router.post(
    '/api/billing/checkout-intent',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const orgId = tenant.orgId || tenant.tenantId;
      const parsed = CheckoutIntentSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid plan selection.',
          code: 'VALIDATION_ERROR',
        });
      }
      if (!config.billing.stripeSecretKey || !config.billing.stripeWebhookSecret) {
        return res.status(503).json({
          error:
            'Live payment provider credentials (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET) are not configured on this server. Plan upgrades are only activated via verified billing webhooks.',
          code: 'BILLING_NOT_CONFIGURED',
        });
      }
      if (parsed.data.planCode === 'FREE') {
        return res.status(400).json({
          error: 'The FREE plan does not require Stripe Checkout. Manage downgrades from the Billing Portal.',
          code: 'INVALID_PLAN',
        });
      }
      const priceId = config.billing.stripePriceIds[parsed.data.planCode];
      if (!priceId) {
        return res.status(503).json({
          error: `Stripe price ID for plan ${parsed.data.planCode} (STRIPE_PRICE_ID_${parsed.data.planCode}) is not configured on this server.`,
          code: 'STRIPE_PRICE_ID_UNCONFIGURED',
        });
      }
      const baseUrl = config.billing.appPublicUrl?.replace(/\/+$/, '');
      if (!baseUrl) {
        return res.status(503).json({
          error:
            'Public application URL (ORIGINZERO_PUBLIC_URL or APP_URL) must be configured before starting Stripe Checkout.',
          code: 'PUBLIC_URL_UNCONFIGURED',
        });
      }

      const db = getDatabase();
      const sub = await db.getSubscription(tenant.tenantId);
      const user = tenant.userId ? await db.getUserById(tenant.userId) : null;

      const form = new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': priceId,
        'line_items[0][quantity]': '1',
        success_url: `${baseUrl}/console/billing?checkout=success&plan=${encodeURIComponent(parsed.data.planCode)}`,
        cancel_url: `${baseUrl}/console/billing?checkout=cancel`,
        client_reference_id: orgId,
        'metadata[org_id]': orgId,
        'metadata[tenant_id]': tenant.tenantId,
        'metadata[plan_code]': parsed.data.planCode,
        'subscription_data[metadata][org_id]': orgId,
        'subscription_data[metadata][tenant_id]': tenant.tenantId,
        'subscription_data[metadata][plan_code]': parsed.data.planCode,
      });
      if (sub?.providerCustomerId) {
        form.set('customer', sub.providerCustomerId);
      } else if (user?.email) {
        form.set('customer_email', user.email);
      }

      let stripeRes: globalThis.Response;
      try {
        stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.billing.stripeSecretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        return res.status(502).json({
          error: 'Unable to reach Stripe to create a checkout session. Please try again.',
          code: 'STRIPE_UNAVAILABLE',
        });
      }

      const payload = (await stripeRes.json().catch(() => null)) as {
        id?: string;
        url?: string;
        error?: {message?: string};
      } | null;
      if (!stripeRes.ok || !payload?.url || !payload.url.startsWith('https://') || !payload?.id) {
        return res.status(502).json({
          error: payload?.error?.message || 'Stripe rejected checkout session creation.',
          code: 'STRIPE_CHECKOUT_FAILED',
        });
      }

      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId,
        userId: tenant.userId ?? null,
        action: 'billing.checkout_session_created',
        resourceType: 'subscription',
        resourceId: payload.id,
        metadata: {planCode: parsed.data.planCode},
        ipAddress: req.ip ?? null,
      });

      return res.status(200).json({
        checkoutUrl: payload.url,
        sessionId: payload.id,
        planCode: parsed.data.planCode,
      });
    }
  );

  router.post(
    '/api/billing/portal-intent',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const orgId = tenant.orgId || tenant.tenantId;
      if (!config.billing.stripeSecretKey || !config.billing.stripeWebhookSecret) {
        return res.status(503).json({
          error:
            'Customer Billing Portal is unavailable until STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are configured on the server.',
          code: 'BILLING_NOT_CONFIGURED',
        });
      }
      const db = getDatabase();
      const sub = await db.getSubscription(tenant.tenantId);
      if (!sub?.providerCustomerId) {
        return res.status(409).json({
          error:
            'No external Stripe customer profile is attached to this workspace yet. Complete an upgrade checkout first.',
          code: 'NO_BILLING_CUSTOMER',
        });
      }
      const baseUrl = config.billing.appPublicUrl?.replace(/\/+$/, '');
      if (!baseUrl) {
        return res.status(503).json({
          error:
            'Public application URL (ORIGINZERO_PUBLIC_URL or APP_URL) must be configured before opening the Stripe Billing Portal.',
          code: 'PUBLIC_URL_UNCONFIGURED',
        });
      }

      const form = new URLSearchParams({
        customer: sub.providerCustomerId,
        return_url: `${baseUrl}/console/billing`,
      });

      let stripeRes: globalThis.Response;
      try {
        stripeRes = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.billing.stripeSecretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        return res.status(502).json({
          error: 'Unable to reach Stripe to open the billing portal. Please try again.',
          code: 'STRIPE_UNAVAILABLE',
        });
      }

      const payload = (await stripeRes.json().catch(() => null)) as {
        id?: string;
        url?: string;
        error?: {message?: string};
      } | null;
      if (!stripeRes.ok || !payload?.url || !payload.url.startsWith('https://') || !payload?.id) {
        return res.status(502).json({
          error: payload?.error?.message || 'Stripe rejected billing portal session creation.',
          code: 'STRIPE_PORTAL_FAILED',
        });
      }

      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId,
        userId: tenant.userId ?? null,
        action: 'billing.portal_session_created',
        resourceType: 'subscription',
        resourceId: payload.id,
        metadata: {},
        ipAddress: req.ip ?? null,
      });

      return res.status(200).json({
        portalUrl: payload.url,
        sessionId: payload.id,
      });
    }
  );

  // =========================================================================
  // Settings & Audit Trail
  // =========================================================================

  router.get(
    '/api/settings',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      const orgId = tenant.orgId || tenant.tenantId;
      const db = getDatabase();
      const user = tenant.userId ? await db.getUserById(tenant.userId) : null;
      const org = await db.getOrganization(orgId);
      const rawSessions = tenant.userId
        ? await db.listCustomerSessionsForUser(tenant.userId)
        : [];
      const sessions = rawSessions.map((s) => ({
        sessionId: s.sessionId,
        deviceLabel: s.userAgent
          ? s.userAgent.slice(0, 80)
          : 'Browser session',
        expiresAt: s.expiresAt,
        revokedAt: s.revokedAt,
        createdAt: s.createdAt,
      }));
      const auditLogs = await db.listAuditLogsForOrg(orgId, 40);

      return res.json({
        user: user ? toPublicUser(user) : null,
        organization: org,
        orgRole: tenant.orgRole || 'member',
        currentSessionId: tenant.sessionId ?? null,
        sessions,
        auditLogs,
        securitySummary: {
          passwordHashing: 'scrypt',
          sessionCookieHttpOnly: true,
          csrfProtected: true,
          apiKeyHashing: 'hmac-sha256',
          emailVerified: Boolean(user?.emailVerified),
        },
      });
    }
  );

  router.patch(
    '/api/settings',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    requireOrgRole(['owner', 'admin']),
    async (req, res) => {
      const tenant = (req as RequestWithTenant).tenant!;
      if (!tenant.userId) {
        return res.status(403).json({
          error: 'Customer workspace session required to update workspace settings.',
          code: 'FORBIDDEN',
        });
      }
      const parsed = UpdateSettingsSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid settings payload.',
          code: 'VALIDATION_ERROR',
        });
      }

      const db = getDatabase();
      const orgId = tenant.orgId || tenant.tenantId;
      if (parsed.data.name) {
        await db.updateUserProfile(tenant.userId, {name: parsed.data.name});
      }
      if (parsed.data.organizationName) {
        await db.updateOrganizationName(orgId, parsed.data.organizationName);
      }

      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId,
        userId: tenant.userId,
        action: 'workspace.settings_updated',
        resourceType: 'organization',
        resourceId: orgId,
        metadata: parsed.data,
        ipAddress: req.ip ?? null,
      });

      const user = await db.getUserById(tenant.userId);
      const org = await db.getOrganization(orgId);
      return res.json({
        ok: true,
        user: user ? toPublicUser(user) : null,
        organization: org,
      });
    }
  );

  const DeleteAccountSchema = z.object({
    confirmDelete: z.literal('DELETE'),
    password: z.string().min(1, 'Password is required to confirm account deletion.').max(128).optional(),
  });

  router.delete(
    '/api/account',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireOrgRole(['owner']),
    async (req: RequestWithTenant, res: Response) => {
      const tenant = req.tenant!;
      if (!tenant.userId) {
        return res.status(403).json({
          error: 'Customer workspace session required to delete an account.',
          code: 'FORBIDDEN',
        });
      }

      const parsed = DeleteAccountSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Confirm deletion by sending { "confirmDelete": "DELETE", "password": "..." }.',
          code: 'VALIDATION_ERROR',
        });
      }

      const orgId = tenant.orgId || tenant.tenantId;
      const outcome = await customerAuth.deleteCustomerAccount({
        userId: tenant.userId,
        orgId,
        password: parsed.data.password,
        onPurgeExternalAssets: async (summary) => {
          for (const oid of summary.deletedOrgIds) {
            engine.ghost.invalidate(oid);
          }
          if (onPurgeTenantData) {
            await onPurgeTenantData(summary);
          }
        },
      });

      if (!outcome.ok) {
        return res.status(outcome.status).json({
          error: outcome.error,
          code: outcome.code,
        });
      }

      res.setHeader('Set-Cookie', serializeClearSessionCookie(req));
      return res.json({
        ok: true,
        deletedUserId: tenant.userId,
        deletedOrgIds: outcome.deletedOrgIds,
        deletedBlobsCount: outcome.deletedBlobsCount,
        purgedTablesCount: outcome.purgedTables.length,
      });
    }
  );

  const FeedbackSchema = z.object({
    category: z.enum(['bug', 'extraction', 'feature', 'integration']),
    message: z.string().trim().min(5, 'Feedback message must be at least 5 characters.').max(1000),
    url: z.string().trim().url('Enter a valid URL if applicable.').max(500).optional().or(z.literal('')),
  });

  router.post(
    '/api/feedback',
    requireTenantAuth,
    assertAuthMode(['customer_session']),
    requireVerifiedEmail(config),
    verifyCsrfForCustomerSession,
    async (req: RequestWithTenant, res: Response) => {
      const tenant = req.tenant;
      if (!tenant || !tenant.orgId || !tenant.userId) {
        return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
      }
    const parsed = FeedbackSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid feedback payload.',
        code: 'VALIDATION_ERROR',
      });
    }
    const feedbackId = `fb_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await getDatabase().saveBetaFeedback({
      feedbackId,
      orgId: tenant.orgId,
      userId: tenant.userId,
      category: parsed.data.category,
      message: parsed.data.message,
      url: parsed.data.url || null,
    });
    return res.status(201).json({ok: true, feedbackId});
  });

  // =========================================================================
  // MCP Server Dashboard Integration (Status, Tools & Live Playground)
  // =========================================================================

  router.get('/api/mcp/status', (req, res) => {
    const rawHost = (req.header('host') || '').split(',')[0].trim();
    const safeHost = /^[a-z0-9.\[\]-]+(:\d+)?$/i.test(rawHost) ? rawHost : '';
    const proto = req.protocol === 'https' ? 'https' : 'http';
    const baseUrl = config.billing.appPublicUrl || (safeHost ? `${proto}://${safeHost}` : '');

    const baseTools = [
        {
          name: 'retrieve_url',
          description:
            'Retrieve information from a website using the OriginZero intelligent pipeline (GHOST -> LITE -> EDGE -> LIVE).',
          parameters: [
            {name: 'url', type: 'string', required: true, description: 'Target URL to retrieve'},
            {name: 'freshness', type: 'string', required: false, description: 'Freshness policy (1h, 1d, 7d, auto)'},
            {name: 'mode', type: 'string', required: false, description: 'Retrieval mode (auto, lite, live)'},
            {name: 'include_metadata', type: 'boolean', required: false, description: 'Include execution steps'},
          ],
        },
        {
          name: 'extract_content',
          description: 'Extract clean readable website content, title, and clean markdown from a URL.',
          parameters: [
            {name: 'url', type: 'string', required: true, description: 'Target URL to extract content from'},
            {name: 'include_links', type: 'boolean', required: false, description: 'Include discovered links'},
            {name: 'include_metadata', type: 'boolean', required: false, description: 'Include metadata & quality score'},
          ],
        },
        {
          name: 'extract_structured_data',
          description: 'Extract structured information (JSON-LD, OpenGraph, Schema.org) discovered on a webpage.',
          parameters: [
            {name: 'url', type: 'string', required: true, description: 'Target URL to inspect'},
            {name: 'format', type: 'string', required: false, description: 'Desired format (auto, jsonld, metadata)'},
          ],
        },
        {
          name: 'check_freshness',
          description: 'Check available freshness indicators, cache age, and HTTP Last-Modified / ETag headers for a URL.',
          parameters: [{name: 'url', type: 'string', required: true, description: 'Target URL to check'}],
        },
        {
          name: 'inspect_source',
          description: 'Expose Source Intelligence Registry (SIR) domain intelligence and historical reliability.',
          parameters: [{name: 'url', type: 'string', required: true, description: 'Target URL or hostname to inspect'}],
        },
        {
          name: 'get_retrieval_trace',
          description:
            'Return the complete execution trace, timing, routing decisions, and quality report for a retrieval request ID.',
          parameters: [{name: 'request_id', type: 'string', required: true, description: 'OriginZero request ID (oz_...)'}],
        },
        {
          name: 'temporal_get_history',
          description: 'List immutable historical snapshots captured for a URL in OriginZero Temporal Intelligence.',
          parameters: [
            {name: 'url', type: 'string', required: false, description: 'Optional target URL filter'},
            {name: 'limit', type: 'number', required: false, description: 'Maximum snapshots (default 20)'},
          ],
        },
        {
          name: 'temporal_compare_versions',
          description: 'Deterministically compare two historical snapshots with exact evidence and observation intervals.',
          parameters: [
            {name: 'previous_snapshot_id', type: 'string', required: false, description: 'Earlier snapshot ID'},
            {name: 'current_snapshot_id', type: 'string', required: false, description: 'Newer snapshot ID'},
            {name: 'url', type: 'string', required: false, description: 'URL to compare latest two versions'},
            {name: 'format', type: 'string', required: false, description: 'json or markdown'},
          ],
        },
        {
          name: 'temporal_get_changes',
          description: 'Query evidence-backed historical website changes filtered by URL, severity, or type.',
          parameters: [
            {name: 'url', type: 'string', required: false, description: 'Optional target URL filter'},
            {name: 'severity', type: 'string', required: false, description: 'critical, high, medium, low, or insignificant'},
            {name: 'change_type', type: 'string', required: false, description: 'Change type filter'},
            {name: 'limit', type: 'number', required: false, description: 'Maximum changes (default 25)'},
          ],
        },
        {
          name: 'temporal_monitor_url',
          description: 'Create or update a polite URL monitor respecting robots.txt and rate limits.',
          parameters: [
            {name: 'url', type: 'string', required: true, description: 'Target URL to monitor'},
            {name: 'label', type: 'string', required: false, description: 'Optional label'},
            {name: 'interval_seconds', type: 'number', required: false, description: 'Check interval in seconds'},
            {name: 'notify_on_severity', type: 'string', required: false, description: 'Notification severity threshold'},
            {name: 'capture_immediately', type: 'boolean', required: false, description: 'Capture baseline now'},
          ],
        },
        {
          name: 'temporal_get_snapshot',
          description: 'Retrieve full immutable details, hashes, metadata, and content for a snapshot ID.',
          parameters: [{name: 'snapshot_id', type: 'string', required: true, description: 'Snapshot ID (snp_...)'}],
        },
      ];

    const watchTools = factStreamEnabled && watchService
      ? [
          {
            name: 'watch_source',
            description: 'Subscribe to a URL or topic in the Fact-Delta Stream to receive signed fact deltas.',
            parameters: [
              {name: 'url', type: 'string', required: true, description: 'Target URL to watch'},
              {name: 'label', type: 'string', required: false, description: 'Optional label'},
              {name: 'cadence', type: 'string', required: false, description: 'realtime, hourly, daily, weekly, or adaptive'},
              {name: 'selector', type: 'string', required: false, description: 'Optional field/regex selector'},
            ],
          },
          {
            name: 'list_watches',
            description: 'List active Fact-Delta Stream watches for the workspace.',
            parameters: [],
          },
          {
            name: 'get_fact_deltas',
            description: 'Fetch signed FactDelta updates for a watch ID.',
            parameters: [
              {name: 'watch_id', type: 'string', required: true, description: 'Watch ID (fw_...)'},
              {name: 'since', type: 'string', required: false, description: 'ISO timestamp cursor'},
              {name: 'limit', type: 'number', required: false, description: 'Max deltas (default 25)'},
            ],
          },
        ]
      : [];

    const tools = [...baseTools, ...watchTools];

    return res.json({
      status: 'operational',
      endpoint: '/mcp',
      fullEndpoint: `${baseUrl}/mcp`,
      protocolVersion: '2024-11-05',
      transport: 'streamable_http',
      transportsSupported: ['streamable_http', 'http_jsonrpc'],
      activeSessions: getActiveSessionsCount ? getActiveSessionsCount() : 0,
      toolsCount: tools.length,
      tools,
    });
  });

  router.post(
    '/api/mcp/test',
    requireTenantAuth,
    assertAuthMode(['customer_session', 'api_key']),
    requireVerifiedEmail(config),
    verifyCsrfForCustomerSession,
    async (req: RequestWithTenant, res: Response) => {
      const tenant = req.tenant;
      if (!tenant) {
        return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
      }
      const tenantId = tenant.tenantId;
      const body = req.body || {};
      const toolName = String(body.toolName || '').trim();
      const args = (body.arguments && typeof body.arguments === 'object' ? body.arguments : {}) as Record<string, unknown>;
      const startTime = performance.now();

      const requestedProjectId =
        typeof body.projectId === 'string' && body.projectId.trim()
          ? body.projectId.trim()
          : null;
      let effectiveProjectId: string | null = tenant.projectId ?? null;
      if (tenant.projectId) {
        if (requestedProjectId && requestedProjectId !== tenant.projectId) {
          return res.status(403).json({
            error: 'Forbidden: project-scoped API key cannot override projectId.',
            code: 'FORBIDDEN',
          });
        }
        effectiveProjectId = tenant.projectId;
      } else if (requestedProjectId) {
        const proj = await getDatabase().getProject(requestedProjectId);
        const allowedOrg = tenant.orgId || tenant.tenantId;
        if (!proj || proj.orgId !== allowedOrg) {
          return res.status(403).json({
            error: 'Forbidden: projectId does not belong to this workspace.',
            code: 'FORBIDDEN',
          });
        }
        effectiveProjectId = proj.projectId;
      }

      const validateHttpUrlInput = (raw: string, allowImplicitHttps = false): URL => {
        if (raw.length > 2048) {
          throw new Error('Invalid URL format. Maximum length is 2048 characters.');
        }
        const candidate =
          allowImplicitHttps && !raw.includes('://') ? `https://${raw}` : raw;
        let parsed: URL;
        try {
          parsed = new URL(candidate);
        } catch {
          throw new Error('Invalid URL format. Enter a valid http:// or https:// URL.');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('Only http:// and https:// URLs are supported.');
        }
        return parsed;
      };

      const checkQuotaAndRateLimit = async () => {
        const tenantScope = tenant.orgId || tenantId;
        const quota = await checkRetrievalAllowance(tenantScope);
        if (!quota.allowed) {
          res.status(402).json({
            ok: false,
            toolName,
            error: quota.reason || 'Monthly quota reached.',
            code: 'QUOTA_EXCEEDED',
          });
          return false;
        }
        if (tenantRateLimiter) {
          const rate = await tenantRateLimiter.checkAsync(tenantScope);
          res.setHeader('X-RateLimit-Limit', String(rate.limit));
          res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
          res.setHeader('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
          if (!rate.allowed) {
            res.status(429).json({
              ok: false,
              toolName,
              error: 'Rate limit exceeded. Retry after the reset window.',
              code: 'RATE_LIMITED',
            });
            return false;
          }
        }
        return true;
      };

      try {
        if (toolName === 'retrieve_url') {
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          const parsedUrl = validateHttpUrlInput(url, false);
          if (!(await checkQuotaAndRateLimit())) return;

          const freshness = typeof args.freshness === 'string' ? args.freshness : 'auto';
          const maxAgeSeconds =
            freshness === '1h'
              ? 3600
              : freshness === '1d'
                ? 86400
                : freshness === '7d'
                  ? 604800
                  : undefined;

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: tenant.concurrencyLimit,
            projectId: effectiveProjectId,
            apiKeyId: tenant.apiKeyId ?? null,
            url: parsedUrl.toString(),
            policy: freshness === '1h' ? 'max_freshness' : 'balanced',
            maxAgeSeconds,
            allowBrowser: args.mode !== 'lite',
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            requestId: result.requestId,
            result: {
              requestId: result.requestId,
              url: result.url,
              selectedLayer: result.selectedLayer,
              cacheStatus: result.cacheStatus,
              qualityScore: result.qualityScore,
              latencyMs: result.latencyMs,
              reason: result.reason,
              markdown: result.markdown,
              metadata: args.include_metadata ? result.decision : undefined,
            },
          });
        }

        if (toolName === 'extract_content') {
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          const parsedUrl = validateHttpUrlInput(url, false);
          if (!(await checkQuotaAndRateLimit())) return;

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: tenant.concurrencyLimit,
            projectId: effectiveProjectId,
            apiKeyId: tenant.apiKeyId ?? null,
            url: parsedUrl.toString(),
            policy: 'balanced',
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });
          const structuredRecord =
            result.structuredJson && typeof result.structuredJson === 'object'
              ? (result.structuredJson as Record<string, unknown>)
              : undefined;
          const structuredLinks =
            Boolean(args.include_links) && Array.isArray(structuredRecord?.links)
              ? structuredRecord.links
              : undefined;
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            requestId: result.requestId,
            result: {
              title: result.structuredJson?.title || 'Extracted Document',
              url: result.url,
              content: result.markdown,
              contentType: result.contentType,
              qualityScore: result.qualityScore,
              links: structuredLinks,
              metadata: args.include_metadata ? result.structuredJson : undefined,
            },
          });
        }

        if (toolName === 'extract_structured_data') {
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          const parsedUrl = validateHttpUrlInput(url, false);
          if (!(await checkQuotaAndRateLimit())) return;

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: tenant.concurrencyLimit,
            projectId: effectiveProjectId,
            apiKeyId: tenant.apiKeyId ?? null,
            url: parsedUrl.toString(),
            policy: 'balanced',
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });
          const requestedFormat =
            args.format === 'jsonld' || args.format === 'metadata' ? args.format : 'auto';
          const structuredRecord =
            result.structuredJson && typeof result.structuredJson === 'object'
              ? (result.structuredJson as Record<string, unknown>)
              : {};
          const formattedResult =
            requestedFormat === 'jsonld'
              ? {
                  url: result.url,
                  format: 'jsonld',
                  jsonLdDetected: Boolean(structuredRecord.jsonLdDetected),
                  jsonLdType: structuredRecord.jsonLdType ?? null,
                  jsonLd: Array.isArray(structuredRecord.jsonLd) ? structuredRecord.jsonLd : [],
                }
              : requestedFormat === 'metadata'
                ? {
                    url: result.url,
                    format: 'metadata',
                    metadata: {
                      title: structuredRecord.title ?? null,
                      description: structuredRecord.description ?? null,
                      author: structuredRecord.author ?? null,
                      canonicalUrl: structuredRecord.canonicalUrl ?? null,
                      language: structuredRecord.language ?? null,
                      rssFeedDetected: Boolean(structuredRecord.rssFeedDetected),
                      alternateFeedUrl: structuredRecord.alternateFeedUrl ?? null,
                      ...((structuredRecord.metadata && typeof structuredRecord.metadata === 'object'
                        ? structuredRecord.metadata
                        : {}) as Record<string, unknown>),
                    },
                  }
                : {
                    url: result.url,
                    format: 'auto',
                    structuredData: structuredRecord,
                  };
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            requestId: result.requestId,
            result: formattedResult,
          });
        }

        if (toolName === 'check_freshness') {
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          const parsedUrl = validateHttpUrlInput(url, true);
          const profile = engine.getOriginProfile(parsedUrl.hostname);
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            result: {
              url,
              hostname: parsedUrl.hostname,
              lastObservedAt: profile?.lastUpdatedAt ? new Date(profile.lastUpdatedAt).toISOString() : null,
              lastStatus: profile?.lastStatus || null,
              avgQualityScore: profile?.avgQualityScore || null,
              recommendedTier: profile?.recommendedTier || 'tier_2_http',
              confidence: profile ? 'observed' : 'unobserved',
            },
          });
        }

        if (toolName === 'inspect_source') {
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          const parsedUrl = validateHttpUrlInput(url, true);
          const profile = engine.getOriginProfile(parsedUrl.hostname);
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            result: {
              hostname: parsedUrl.hostname,
              profile: profile || {
                recommendedTier: 'tier_2_http',
                successCount: 0,
                failureCount: 0,
                avgQualityScore: 0,
              },
              mode: 'shadow_recommendation',
              note: 'Source Intelligence Registry currently operates in shadow observation mode.',
            },
          });
        }

        if (toolName === 'get_retrieval_trace') {
          const requestId = String(args.request_id || '').trim();
          if (!requestId) return res.status(400).json({error: 'request_id is required', code: 'INVALID_ARGUMENT'});
          const trace = await getDatabase().getRetrievalTrace(requestId, {
            tenantId,
            orgId: tenant.orgId,
            projectId: effectiveProjectId,
          });
          if (!trace) {
            return res.status(404).json({error: 'Retrieval request trace not found or access denied.'});
          }
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            requestId: trace.requestId,
            result: {
              requestId: trace.requestId,
              traceId: trace.traceId,
              projectId: trace.projectId,
              hostname: trace.hostname,
              url: trace.url,
              layer: trace.layer,
              cacheStatus: trace.cacheStatus,
              latencyMs: trace.latencyMs,
              qualityScore: trace.qualityScore,
              retryCount: trace.retryCount,
              failed: trace.failed,
              timestamp: trace.timestamp,
              steps: trace.steps,
              decision: trace.decision,
            },
          });
        }

        if (toolName === 'temporal_get_history') {
          if (!temporalService) {
            return res.status(503).json({
              ok: false,
              toolName,
              error: 'Temporal Intelligence service is not enabled on this deployment.',
              code: 'TEMPORAL_DISABLED',
            });
          }
          const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
          if (rawUrl) validateHttpUrlInput(rawUrl, false);
          const rawLimit = args.limit !== undefined && args.limit !== '' ? Number(args.limit) : 20;
          if (!Number.isFinite(rawLimit) || rawLimit < 1 || rawLimit > 100) {
            return res.status(400).json({error: 'limit must be an integer between 1 and 100.', code: 'INVALID_ARGUMENT'});
          }
          const result = await temporalService.getHistory({
            tenantId,
            projectId: effectiveProjectId,
            url: rawUrl || undefined,
            limit: Math.trunc(rawLimit),
          });
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result});
        }

        if (toolName === 'temporal_compare_versions') {
          if (!temporalService) {
            return res.status(503).json({
              ok: false,
              toolName,
              error: 'Temporal Intelligence service is not enabled on this deployment.',
              code: 'TEMPORAL_DISABLED',
            });
          }
          const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
          if (rawUrl) validateHttpUrlInput(rawUrl, false);
          const previousSnapshotId =
            typeof args.previous_snapshot_id === 'string' && args.previous_snapshot_id.trim()
              ? args.previous_snapshot_id.trim()
              : undefined;
          const currentSnapshotId =
            typeof args.current_snapshot_id === 'string' && args.current_snapshot_id.trim()
              ? args.current_snapshot_id.trim()
              : undefined;
          const format = args.format === 'markdown' ? 'markdown' : 'json';

          const result = await temporalService.compare({
            tenantId,
            previousSnapshotId,
            currentSnapshotId,
            url: rawUrl || undefined,
            format,
          });
          if (effectiveProjectId) {
            const p = result.comparison.previousSnapshot.projectId;
            const c = result.comparison.currentSnapshot.projectId;
            if ((p && p !== effectiveProjectId) || (c && c !== effectiveProjectId)) {
              return res.status(403).json({
                ok: false,
                toolName,
                error: 'Forbidden: snapshots do not belong to the active project scope.',
                code: 'FORBIDDEN',
              });
            }
          }
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({
            ok: true,
            toolName,
            durationMs,
            result:
              format === 'markdown' && result.markdown
                ? {markdown: result.markdown, comparison: result.comparison}
                : result.comparison,
          });
        }

        if (toolName === 'temporal_get_changes') {
          if (!temporalService) {
            return res.status(503).json({
              ok: false,
              toolName,
              error: 'Temporal Intelligence service is not enabled on this deployment.',
              code: 'TEMPORAL_DISABLED',
            });
          }
          const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
          if (rawUrl) validateHttpUrlInput(rawUrl, false);
          const severityRaw = typeof args.severity === 'string' ? args.severity.trim() : '';
          const allowedSeverities: TemporalSeverity[] = ['critical', 'high', 'medium', 'low', 'insignificant'];
          if (severityRaw && !allowedSeverities.includes(severityRaw as TemporalSeverity)) {
            return res.status(400).json({
              error: 'severity must be one of: critical, high, medium, low, insignificant.',
              code: 'INVALID_ARGUMENT',
            });
          }
          const rawLimit = args.limit !== undefined && args.limit !== '' ? Number(args.limit) : 25;
          if (!Number.isFinite(rawLimit) || rawLimit < 1 || rawLimit > 100) {
            return res.status(400).json({error: 'limit must be an integer between 1 and 100.', code: 'INVALID_ARGUMENT'});
          }
          const changeType =
            typeof args.change_type === 'string' && args.change_type.trim()
              ? args.change_type.trim()
              : undefined;
          const result = await temporalService.getChanges({
            tenantId,
            projectId: effectiveProjectId,
            url: rawUrl || undefined,
            severity: severityRaw ? (severityRaw as TemporalSeverity) : undefined,
            changeType,
            limit: Math.trunc(rawLimit),
          });
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result});
        }

        if (toolName === 'temporal_monitor_url') {
          if (!temporalService) {
            return res.status(503).json({
              ok: false,
              toolName,
              error: 'Temporal Intelligence service is not enabled on this deployment.',
              code: 'TEMPORAL_DISABLED',
            });
          }
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          const parsedUrl = validateHttpUrlInput(url, false);
          if (!(await checkQuotaAndRateLimit())) return;

          const intervalRaw =
            args.interval_seconds !== undefined && args.interval_seconds !== ''
              ? Number(args.interval_seconds)
              : undefined;
          if (intervalRaw !== undefined && (!Number.isFinite(intervalRaw) || intervalRaw < 60 || intervalRaw > 2592000)) {
            return res.status(400).json({
              error: 'interval_seconds must be between 60 and 2592000.',
              code: 'INVALID_ARGUMENT',
            });
          }
          const notifyRaw = typeof args.notify_on_severity === 'string' ? args.notify_on_severity.trim() : '';
          const allowedSeverities: TemporalSeverity[] = ['critical', 'high', 'medium', 'low', 'insignificant'];
          if (notifyRaw && !allowedSeverities.includes(notifyRaw as TemporalSeverity)) {
            return res.status(400).json({
              error: 'notify_on_severity must be one of: critical, high, medium, low, insignificant.',
              code: 'INVALID_ARGUMENT',
            });
          }
          const captureImmediately =
            args.capture_immediately === undefined
              ? true
              : args.capture_immediately === true || args.capture_immediately === 'true';

          const result = await temporalService.createOrUpdateMonitor({
            tenantId,
            projectId: effectiveProjectId,
            url: parsedUrl.toString(),
            label: typeof args.label === 'string' && args.label.trim() ? args.label.trim().slice(0, 120) : null,
            intervalSeconds: intervalRaw !== undefined ? Math.trunc(intervalRaw) : undefined,
            notifyOnSeverity: notifyRaw ? (notifyRaw as TemporalSeverity) : undefined,
            captureImmediately,
            allowLoopbackForTests,
          });
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result});
        }

        if (toolName === 'temporal_get_snapshot') {
          if (!temporalService) {
            return res.status(503).json({
              ok: false,
              toolName,
              error: 'Temporal Intelligence service is not enabled on this deployment.',
              code: 'TEMPORAL_DISABLED',
            });
          }
          const snapshotId = String(args.snapshot_id || '').trim();
          if (!snapshotId) {
            return res.status(400).json({error: 'snapshot_id is required', code: 'INVALID_ARGUMENT'});
          }
          const snapshot = await temporalService.getSnapshot(tenantId, snapshotId);
          if (!snapshot) {
            return res.status(404).json({
              ok: false,
              toolName,
              error: 'Snapshot not found or access denied for this workspace.',
              code: 'SNAPSHOT_NOT_FOUND',
            });
          }
          if (effectiveProjectId && snapshot.projectId && snapshot.projectId !== effectiveProjectId) {
            return res.status(403).json({
              ok: false,
              toolName,
              error: 'Forbidden: snapshot access denied for this project scope.',
              code: 'FORBIDDEN',
            });
          }
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result: snapshot});
        }

        if (factStreamEnabled && watchService && toolName === 'watch_source') {
          const url = String(args.url || '').trim();
          if (!url) return res.status(400).json({error: 'url parameter is required', code: 'INVALID_ARGUMENT'});
          validateHttpUrlInput(url, false);
          const tenantScope = tenant.orgId || tenantId;
          const result = await watchService.createWatch({
            tenantId: tenantScope,
            projectId: effectiveProjectId,
            url,
            label: typeof args.label === 'string' && args.label.trim() ? args.label.trim() : undefined,
            cadence:
              typeof args.cadence === 'string' &&
              ['realtime', 'hourly', 'daily', 'weekly', 'adaptive'].includes(args.cadence)
                ? (args.cadence as any)
                : 'adaptive',
            selectorSpec:
              typeof args.selector === 'string' && args.selector.trim()
                ? {regex: args.selector.trim()}
                : null,
            checkImmediately: args.check_immediately !== false,
          });
          fireAndForgetFunnelEvent(tenantScope, 'first_watch');
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result});
        }

        if (factStreamEnabled && watchService && toolName === 'list_watches') {
          const tenantScope = tenant.orgId || tenantId;
          const watches = await watchService.listWatches(tenantScope, effectiveProjectId);
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result: {watches}});
        }

        if (factStreamEnabled && watchService && toolName === 'get_fact_deltas') {
          const watchId = String(args.watch_id || '').trim();
          if (!watchId) {
            return res.status(400).json({error: 'watch_id is required', code: 'INVALID_ARGUMENT'});
          }
          const tenantScope = tenant.orgId || tenantId;
          const since = typeof args.since === 'string' && args.since.trim() ? args.since.trim() : undefined;
          const limit = args.limit !== undefined ? Math.max(1, Math.min(100, Number(args.limit))) : 25;
          const deltas = await watchService.listDeltasForWatch(tenantScope, watchId, {since, limit});
          const durationMs = Math.round(performance.now() - startTime);
          return res.json({ok: true, toolName, durationMs, result: {deltas}});
        }

        return res.status(400).json({error: `Unknown tool: ${toolName}`, code: 'UNKNOWN_TOOL'});
      } catch (err) {
        const durationMs = Math.round(performance.now() - startTime);
        if (err instanceof SsrfBlockedError) {
          return res.status(403).json({
            ok: false,
            toolName,
            durationMs,
            error: err.message,
            code: 'SSRF_BLOCKED',
          });
        }
        const safeMessage =
          err instanceof Error ? err.message.split('\n')[0].slice(0, 300) : 'Tool test failed.';
        const errStatus =
          typeof (err as {statusCode?: unknown})?.statusCode === 'number' &&
          (err as {statusCode: number}).statusCode >= 400 &&
          (err as {statusCode: number}).statusCode < 500
            ? (err as {statusCode: number}).statusCode
            : safeMessage.startsWith('Invalid URL') || safeMessage.startsWith('Only http')
              ? 400
              : 500;
        const errCode =
          typeof (err as {code?: unknown})?.code === 'string'
            ? (err as {code: string}).code
            : errStatus === 400
              ? 'INVALID_ARGUMENT'
              : 'TOOL_ERROR';
        return res.status(errStatus).json({
          ok: false,
          toolName,
          durationMs,
          error: errStatus < 500 ? safeMessage : 'Tool test failed.',
          code: errCode,
        });
      }
    }
  );

  return router;
}

/**
 * Raw-body verified webhook route handler (must receive unparsed JSON buffer for HMAC check).
 */
export function createBillingWebhookHandler(config: OriginZeroConfig): express.RequestHandler {
  return async (req: Request, res: Response) => {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? req.body
        : '';

    if (!rawBody || rawBody.length === 0) {
      return res.status(400).json({
        error: 'Empty webhook payload.',
        code: 'INVALID_WEBHOOK',
      });
    }

    const sigHeader = req.header('stripe-signature');
    const check = verifyStripeWebhookSignature(
      rawBody,
      sigHeader,
      config.billing.stripeWebhookSecret
    );
    if (!check.valid) {
      return res.status(401).json({
        error: check.reason || 'Webhook signature verification failed.',
        code: 'WEBHOOK_SIGNATURE_INVALID',
      });
    }

    let event: any;
    try {
      event = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody);
    } catch {
      return res.status(400).json({error: 'Invalid JSON payload.', code: 'INVALID_JSON'});
    }

    if (!event?.id || !event?.type) {
      return res.status(400).json({error: 'Malformed webhook event.', code: 'INVALID_EVENT'});
    }

    const outcome = await processVerifiedBillingWebhookEvent(event);
    return res.json({received: true, ...outcome});
  };
}
