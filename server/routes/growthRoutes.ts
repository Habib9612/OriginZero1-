/**
 * OriginZero Growth, Lifecycle, Analytics, Waitlist & Referral Routes.
 *
 * All authenticated routes strictly use `req.tenant.tenantId`.
 * Admin routes strictly enforce `requireAdminKeyOrPlatformAdmin`.
 * Public routes are rate-limited and collect zero cookies or PII.
 */
import express, {type Request, type RequestHandler, type Response} from 'express';
import {z} from 'zod';
import type {OriginZeroConfig} from '../config/env.ts';
import type {NotificationService} from '../email/notificationService.ts';
import {ALL_EMAIL_TYPES, type LifecycleEmailType} from '../email/templates/index.ts';
import {
  getFounderAnalyticsSummary,
  recordPublicPageview,
} from '../analytics/analyticsStore.ts';
import type {WaitlistReferralService} from '../growth/waitlistReferralService.ts';
import {TenantRateLimiter} from '../security/rateLimiter.ts';
import {escapeHtml} from '../email/resendService.ts';
import type {TenantContext} from '../types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

const PageviewSchema = z.object({
  path: z.string().trim().min(1).max(200),
  referrer: z.string().trim().max(300).optional().nullable(),
});

const NotificationPrefSchema = z.object({
  emailType: z.string().trim().min(1).max(64),
  enabled: z.boolean(),
});

export function createGrowthRouter(deps: {
  config: OriginZeroConfig;
  notificationService: NotificationService;
  waitlistReferralService: WaitlistReferralService;
  requireTenantAuth: RequestHandler;
  requireAdmin: RequestHandler;
}): express.Router {
  const router = express.Router();
  const {
    config,
    notificationService,
    waitlistReferralService,
    requireTenantAuth,
    requireAdmin,
  } = deps;

  const publicLimiter = new TenantRateLimiter(60, 60_000, {
    valkeyUrl: config.valkey.url,
    keyPrefix: 'oz:pubgrowth:',
  });

  // Safe public feature flag descriptor (no secrets or internal state)
  router.get('/api/public/config', (_req, res) => {
    return res.json({
      waitlistEnabled: config.growth.waitlistEnabled,
      analyticsEnabled: config.growth.analyticsEnabled,
    });
  });

  // Cookie-free first-party public pageview counter
  router.post('/api/public/pageview', async (req: Request, res: Response) => {
    const rate = await publicLimiter.checkAsync(`pv:${req.ip || 'local'}`);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Too many pageview events. Please slow down and try again.',
        code: 'RATE_LIMITED',
      });
    }
    const parsed = PageviewSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid page path.',
        code: 'VALIDATION_ERROR',
      });
    }
    const recorded = await recordPublicPageview({
      path: parsed.data.path,
      referrer: parsed.data.referrer ?? null,
      enabled: config.growth.analyticsEnabled,
    });
    return res.status(202).json({ok: true, recorded});
  });

  // Signed one-click unsubscribe (no login required, GET & POST per RFC 8058)
  const handleUnsubscribe = async (req: Request, res: Response) => {
    const token =
      typeof req.query.token === 'string'
        ? req.query.token
        : typeof req.body?.token === 'string'
          ? req.body.token
          : '';
    const verified = notificationService.verifyUnsubscribeToken(token);
    if (!verified.ok) {
      const wantsJson = (req.header('accept') || '').includes('application/json') || req.method === 'POST';
      if (wantsJson) {
        return res.status(400).json({
          error: 'This unsubscribe link is invalid or has expired. Manage preferences in Settings instead.',
          code: 'INVALID_UNSUBSCRIBE_TOKEN',
        });
      }
      return res
        .status(400)
        .type('html')
        .send(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Unsubscribe — OriginZero</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:48px auto;padding:24px;color:#111827;"><h2>Invalid or expired link</h2><p>This unsubscribe link is no longer valid. Sign in to your workspace Settings to update notification preferences.</p></body></html>`
        );
    }

    const updated = await notificationService.setPreference(
      verified.tenantId,
      verified.emailType,
      false
    );
    if (!updated.ok) {
      return res.status(400).json({error: updated.error, code: updated.code});
    }

    const wantsJson = (req.header('accept') || '').includes('application/json') || req.method === 'POST';
    if (wantsJson) {
      return res.json({
        ok: true,
        emailType: verified.emailType,
        enabled: false,
      });
    }
    return res
      .status(200)
      .type('html')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Unsubscribed — OriginZero</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:48px auto;padding:24px;color:#111827;border:1px solid #e5e7eb;"><p style="color:#4f46e5;font-weight:700;font-size:12px;letter-spacing:0.1em;text-transform:uppercase;">OriginZero</p><h2 style="margin-top:8px;">You are unsubscribed</h2><p>We turned off <strong>${escapeHtml(verified.emailType)}</strong> emails for your workspace. You can re-enable them anytime in Settings &rarr; Notifications.</p></body></html>`
      );
  };

  router.get('/api/notifications/unsubscribe', handleUnsubscribe);
  router.post('/api/notifications/unsubscribe', handleUnsubscribe);

  // Per-tenant notification preferences
  router.get('/api/notifications/preferences', requireTenantAuth, async (req: RequestWithTenant, res) => {
    const tenant = req.tenant!;
    const preferences = await notificationService.getPreferences(tenant.tenantId);
    return res.json({
      preferences,
      digestFeatureEnabled: config.growth.digestEmailsEnabled,
    });
  });

  router.patch('/api/notifications/preferences', requireTenantAuth, async (req: RequestWithTenant, res) => {
    const tenant = req.tenant!;
    const parsed = NotificationPrefSchema.safeParse(req.body ?? {});
    if (!parsed.success || !ALL_EMAIL_TYPES.has(parsed.data.emailType as LifecycleEmailType)) {
      return res.status(400).json({
        error: 'Select a valid notification preference and try again.',
        code: 'VALIDATION_ERROR',
      });
    }
    const result = await notificationService.setPreference(
      tenant.tenantId,
      parsed.data.emailType as LifecycleEmailType,
      parsed.data.enabled
    );
    if (!result.ok) {
      return res.status(400).json({error: result.error, code: result.code});
    }
    return res.json({
      ok: true,
      preferences: result.preferences,
      digestFeatureEnabled: config.growth.digestEmailsEnabled,
    });
  });

  // Per-tenant referral code & link
  router.get('/api/referrals/me', requireTenantAuth, async (req: RequestWithTenant, res) => {
    const tenant = req.tenant!;
    const referral = await waitlistReferralService.getOrCreateReferralCode(tenant.tenantId);
    return res.json(referral);
  });

  // Admin-only Platform Analytics dashboard endpoint
  router.get('/api/admin/platform-analytics', requireAdmin, async (req, res) => {
    const rawDays = Number(req.query.days ?? 30);
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, Math.trunc(rawDays))) : 30;
    const summary = await getFounderAnalyticsSummary(days);
    return res.json(summary);
  });

  // Admin-only Waitlist management
  router.get('/api/admin/waitlist', requireAdmin, async (req, res) => {
    const rawLimit = Number(req.query.limit ?? 200);
    const entries = await waitlistReferralService.listWaitlist(Number.isFinite(rawLimit) ? rawLimit : 200);
    return res.json({
      waitlistEnabled: config.growth.waitlistEnabled,
      total: entries.length,
      entries,
    });
  });

  router.post('/api/admin/waitlist/:entryId/invite', requireAdmin, async (req, res) => {
    const entryId = String(req.params.entryId || '').trim();
    if (!entryId) {
      return res.status(400).json({error: 'Waitlist entry ID is required.', code: 'VALIDATION_ERROR'});
    }
    const result = await waitlistReferralService.issueWaitlistInvite(entryId);
    if (!result.ok) {
      return res.status(result.code === 'NOT_FOUND' ? 404 : 500).json({
        error: result.error,
        code: result.code,
      });
    }
    return res.status(200).json({
      ok: true,
      entry: result.entry,
      inviteUrl: result.inviteUrl,
      emailSent: result.emailSent,
    });
  });

  return router;
}
