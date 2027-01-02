/**
 * OriginZero Lifecycle Notification Service.
 *
 * - Per-tenant `notification_preferences` table (dual SQLite & PostgreSQL parity)
 * - Transactional emails (`welcome`, `security`) cannot be disabled
 * - Signed one-click unsubscribe tokens (HMAC-SHA256, timingSafeEqual, no login)
 * - Non-blocking queue dispatch (uses injected Valkey/BullMQ queue hook if present,
 *   otherwise async `setImmediate` fallback)
 * - Fail closed: missing Resend key logs a structured skip and never crashes
 */
import crypto from 'node:crypto';
import type {OriginZeroConfig} from '../config/env.ts';
import {getActiveDatabaseDriver, getDatabase, getPostgresAdapter} from '../db/index.ts';
import {logStructured} from '../observability/telemetry.ts';
import type {ResendEmailService, ResendClientLike, EmailSendResult} from './resendService.ts';
import {
  ALL_EMAIL_TYPES,
  EMAIL_TYPE_CATALOG,
  TRANSACTIONAL_EMAIL_TYPES,
  type LifecycleEmailType,
  type RenderedTemplate,
  renderWelcomeEmail,
  renderOnboardingNudgeEmail,
  renderFirstValueEmail,
  renderUsageThresholdEmail,
  renderFinetuneCompletedEmail,
  renderWeeklyDigestEmail,
} from './templates/index.ts';
import type {OnboardingStore} from '../model-intelligence/onboarding/onboardingStore.ts';

export interface NotificationPreferenceView {
  emailType: LifecycleEmailType;
  label: string;
  description: string;
  transactional: boolean;
  enabled: boolean;
}

export interface EmailJobQueue {
  enqueueEmail(jobName: string, payload: () => Promise<void>): Promise<void> | void;
}

type SqliteLike = {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    all: (...args: unknown[]) => unknown[];
    get: (...args: unknown[]) => unknown;
    run: (...args: unknown[]) => {changes: number};
  };
};

let initializedSqliteDbs = new WeakSet<object>();

function getSqliteRaw(): SqliteLike {
  return (getDatabase() as unknown as {db: SqliteLike}).db;
}

function ensureSqliteTable(): void {
  const db = getSqliteRaw();
  if (initializedSqliteDbs.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS notification_preferences (
      tenant_id TEXT NOT NULL,
      email_type TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, email_type)
    );
  `);
  initializedSqliteDbs.add(db);
}

export function resetNotificationSqliteCache(): void {
  initializedSqliteDbs = new WeakSet<object>();
}

export class NotificationService {
  private readonly config: OriginZeroConfig;
  private readonly emailService: ResendEmailService;
  private readonly queue?: EmailJobQueue | null;
  private readonly onboardingStore?: OnboardingStore | null;
  private readonly sentOnceKeys = new Set<string>();

  constructor(deps: {
    config: OriginZeroConfig;
    emailService: ResendEmailService;
    queue?: EmailJobQueue | null;
    onboardingStore?: OnboardingStore | null;
  }) {
    this.config = deps.config;
    this.emailService = deps.emailService;
    this.queue = deps.queue ?? null;
    this.onboardingStore = deps.onboardingStore ?? null;
  }

  private getBaseUrl(): string {
    if (this.config.billing.appPublicUrl) {
      return this.config.billing.appPublicUrl.replace(/\/+$/, '');
    }
    return `http://localhost:${this.config.server.port}`;
  }

  signUnsubscribeToken(tenantId: string, emailType: LifecycleEmailType): string {
    const exp = Math.floor(Date.now() / 1000) + 90 * 86_400; // 90 days
    const payload = Buffer.from(JSON.stringify({t: tenantId, e: emailType, x: exp})).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.config.auth.sessionSecret)
      .update(`unsub:${payload}`)
      .digest('base64url');
    return `${payload}.${sig}`;
  }

  verifyUnsubscribeToken(token: string): {ok: true; tenantId: string; emailType: LifecycleEmailType} | {ok: false; reason: string} {
    if (!token || typeof token !== 'string' || !token.includes('.')) {
      return {ok: false, reason: 'malformed_token'};
    }
    const parts = token.split('.');
    if (parts.length !== 2) return {ok: false, reason: 'malformed_token'};
    const [payload, providedSig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.config.auth.sessionSecret)
      .update(`unsub:${payload}`)
      .digest('base64url');

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return {ok: false, reason: 'invalid_signature'};
    }

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        t?: unknown;
        e?: unknown;
        x?: unknown;
      };
      if (typeof parsed.t !== 'string' || !parsed.t.trim()) {
        return {ok: false, reason: 'invalid_tenant'};
      }
      if (typeof parsed.e !== 'string' || !ALL_EMAIL_TYPES.has(parsed.e as LifecycleEmailType)) {
        return {ok: false, reason: 'invalid_type'};
      }
      if (typeof parsed.x !== 'number' || parsed.x < Math.floor(Date.now() / 1000)) {
        return {ok: false, reason: 'expired_token'};
      }
      return {
        ok: true,
        tenantId: parsed.t.trim(),
        emailType: parsed.e as LifecycleEmailType,
      };
    } catch {
      return {ok: false, reason: 'invalid_payload'};
    }
  }

  buildUnsubscribeUrl(tenantId: string, emailType: LifecycleEmailType): string | null {
    if (TRANSACTIONAL_EMAIL_TYPES.has(emailType)) return null;
    const token = this.signUnsubscribeToken(tenantId, emailType);
    return `${this.getBaseUrl()}/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  async getPreferences(tenantId: string): Promise<NotificationPreferenceView[]> {
    const stored = new Map<string, boolean>();
    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (pg) {
        const res = await pg.executeQuery(
          `SELECT email_type, enabled FROM notification_preferences WHERE tenant_id = $1`,
          [tenantId]
        );
        for (const row of res.rows as Array<{email_type: string; enabled: number | boolean}>) {
          stored.set(String(row.email_type), Boolean(Number(row.enabled)));
        }
      }
    } else {
      ensureSqliteTable();
      const rows = getSqliteRaw()
        .prepare(`SELECT email_type, enabled FROM notification_preferences WHERE tenant_id = ?`)
        .all(tenantId) as Array<{email_type: string; enabled: number}>;
      for (const row of rows) {
        stored.set(String(row.email_type), Boolean(row.enabled));
      }
    }

    return EMAIL_TYPE_CATALOG.map((item) => ({
      emailType: item.emailType,
      label: item.label,
      description: item.description,
      transactional: item.transactional,
      enabled: item.transactional ? true : (stored.has(item.emailType) ? stored.get(item.emailType)! : item.defaultEnabled),
    }));
  }

  async isEmailEnabled(tenantId: string, emailType: LifecycleEmailType): Promise<boolean> {
    if (TRANSACTIONAL_EMAIL_TYPES.has(emailType)) return true;
    if (emailType === 'weekly_digest' && !this.config.growth.digestEmailsEnabled) {
      return false;
    }
    const prefs = await this.getPreferences(tenantId);
    return prefs.find((p) => p.emailType === emailType)?.enabled ?? false;
  }

  async setPreference(
    tenantId: string,
    emailType: LifecycleEmailType,
    enabled: boolean
  ): Promise<{ok: true; preferences: NotificationPreferenceView[]} | {ok: false; code: string; error: string}> {
    if (!ALL_EMAIL_TYPES.has(emailType)) {
      return {ok: false, code: 'INVALID_EMAIL_TYPE', error: 'Unknown email notification type.'};
    }
    if (TRANSACTIONAL_EMAIL_TYPES.has(emailType) && !enabled) {
      return {
        ok: false,
        code: 'TRANSACTIONAL_LOCKED',
        error: 'Transactional welcome and security emails cannot be disabled.',
      };
    }

    const now = new Date().toISOString();
    const numeric = enabled ? 1 : 0;

    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (pg) {
        await pg.executeQuery(
          `INSERT INTO notification_preferences (tenant_id, email_type, enabled, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, email_type)
           DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at`,
          [tenantId, emailType, numeric, now]
        );
      }
    } else {
      ensureSqliteTable();
      getSqliteRaw()
        .prepare(
          `INSERT INTO notification_preferences (tenant_id, email_type, enabled, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(tenant_id, email_type)
           DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`
        )
        .run(tenantId, emailType, numeric, now);
    }

    return {ok: true, preferences: await this.getPreferences(tenantId)};
  }

  async deliverRenderedEmail(
    tenantId: string,
    to: string,
    template: RenderedTemplate,
    idempotencyKey?: string
  ): Promise<EmailSendResult> {
    const allowed = await this.isEmailEnabled(tenantId, template.emailType);
    if (!allowed) {
      return {sent: false, statusCode: 200, reason: 'disabled_by_preference'};
    }
    if (!this.emailService.isConfigured()) {
      logStructured('info', 'email_skipped_unconfigured', {
        tenantId,
        emailType: template.emailType,
      });
      return {sent: false, statusCode: 503, reason: 'resend_unconfigured'};
    }
    return this.emailService.sendRawEmail({
      to,
      subject: template.subject,
      html: template.html,
      text: template.text,
      idempotencyKey,
      unsubscribeUrl: this.buildUnsubscribeUrl(tenantId, template.emailType),
    });
  }

  enqueueLifecycleEmail(
    jobName: string,
    task: () => Promise<void>
  ): void {
    const safeRun = async () => {
      try {
        await task();
      } catch (err) {
        logStructured('warn', 'lifecycle_email_job_failed', {
          jobName,
          error: err instanceof Error ? err.message : 'unknown',
        });
      }
    };
    if (this.queue) {
      void Promise.resolve(this.queue.enqueueEmail(jobName, safeRun)).catch(() => {});
      return;
    }
    setImmediate(() => {
      void safeRun();
    });
  }

  queueWelcomeEmail(input: {tenantId: string; to: string; name: string}): void {
    const key = `welcome:${input.tenantId}`;
    if (this.sentOnceKeys.has(key)) return;
    this.sentOnceKeys.add(key);

    this.enqueueLifecycleEmail('email:welcome', async () => {
      const tpl = renderWelcomeEmail({name: input.name, baseUrl: this.getBaseUrl()});
      await this.deliverRenderedEmail(input.tenantId, input.to, tpl, key);
    });
  }

  queueFirstValueEmail(input: {tenantId: string; to: string; name: string; actionLabel: string}): void {
    const key = `first_value:${input.tenantId}`;
    if (this.sentOnceKeys.has(key)) return;
    this.sentOnceKeys.add(key);

    this.enqueueLifecycleEmail('email:first_value', async () => {
      const tpl = renderFirstValueEmail({
        name: input.name,
        actionLabel: input.actionLabel,
        baseUrl: this.getBaseUrl(),
        unsubscribeUrl: this.buildUnsubscribeUrl(input.tenantId, 'first_value'),
      });
      await this.deliverRenderedEmail(input.tenantId, input.to, tpl, key);
    });
  }

  queueUsageThresholdEmail(input: {
    tenantId: string;
    to: string;
    name: string;
    metricLabel: string;
    usedPct: number;
    usedFormatted: string;
    limitFormatted: string;
    periodKey: string;
  }): void {
    const key = `usage_80:${input.tenantId}:${input.periodKey}:${input.metricLabel}`;
    if (this.sentOnceKeys.has(key)) return;
    this.sentOnceKeys.add(key);

    this.enqueueLifecycleEmail('email:usage_threshold', async () => {
      const tpl = renderUsageThresholdEmail({
        name: input.name,
        metricLabel: input.metricLabel,
        usedPct: input.usedPct,
        usedFormatted: input.usedFormatted,
        limitFormatted: input.limitFormatted,
        baseUrl: this.getBaseUrl(),
        unsubscribeUrl: this.buildUnsubscribeUrl(input.tenantId, 'usage_threshold'),
      });
      await this.deliverRenderedEmail(input.tenantId, input.to, tpl, key);
    });
  }

  queueFinetuneCompletedEmail(input: {
    tenantId: string;
    to: string;
    name: string;
    jobName: string;
    modelId: string;
    jobId: string;
  }): void {
    const key = `finetune_done:${input.tenantId}:${input.jobId}`;
    if (this.sentOnceKeys.has(key)) return;
    this.sentOnceKeys.add(key);

    this.enqueueLifecycleEmail('email:finetune_completed', async () => {
      const tpl = renderFinetuneCompletedEmail({
        name: input.name,
        jobName: input.jobName,
        modelId: input.modelId,
        baseUrl: this.getBaseUrl(),
        unsubscribeUrl: this.buildUnsubscribeUrl(input.tenantId, 'finetune_completed'),
      });
      await this.deliverRenderedEmail(input.tenantId, input.to, tpl, key);
    });
  }

  async sendOnboardingNudgeForTenant(input: {
    tenantId: string;
    to: string;
    name: string;
  }): Promise<EmailSendResult> {
    if (!this.onboardingStore) {
      return {sent: false, statusCode: 200, reason: 'no_onboarding_store'};
    }
    const state = await this.onboardingStore.getOnboardingState(input.tenantId);
    if (state.dismissed) {
      return {sent: false, statusCode: 200, reason: 'checklist_dismissed'};
    }
    const missing = state.items.filter((i) => !i.completedAt);
    if (missing.length === 0) {
      return {sent: false, statusCode: 200, reason: 'checklist_complete'};
    }
    const labelMap: Record<string, string> = {
      api_key: 'Create an API key',
      first_retrieve: 'Run your first web fetch',
      first_document: 'Upload a document',
      first_space: 'Create a Knowledge Space',
      first_search: 'Run your first search',
    };
    const tpl = renderOnboardingNudgeEmail({
      name: input.name,
      remainingSteps: missing.length,
      missingLabels: missing.map((i) => labelMap[i.key] || i.key),
      baseUrl: this.getBaseUrl(),
      unsubscribeUrl: this.buildUnsubscribeUrl(input.tenantId, 'onboarding_nudge'),
    });
    return this.deliverRenderedEmail(input.tenantId, input.to, tpl, `nudge:${input.tenantId}`);
  }

  async sendWeeklyDigestForTenant(input: {
    tenantId: string;
    to: string;
    name: string;
  }): Promise<EmailSendResult> {
    if (!this.config.growth.digestEmailsEnabled) {
      return {sent: false, statusCode: 200, reason: 'digest_flag_disabled'};
    }
    const db = getDatabase();
    const stats = await db.getOverviewAndAnalytics(input.tenantId, {days: 7});
    const tpl = renderWeeklyDigestEmail({
      name: input.name,
      requestsServed: stats.totalRequests,
      cacheHitRatePct: stats.cacheHitRatePct,
      topSources: (stats.domainBreakdown || []).slice(0, 5).map((d) => d.hostname),
      spendFormatted: `$${((stats.costUnitsTotal || 0) * 0.001).toFixed(2)}`,
      baseUrl: this.getBaseUrl(),
      unsubscribeUrl: this.buildUnsubscribeUrl(input.tenantId, 'weekly_digest'),
    });
    return this.deliverRenderedEmail(input.tenantId, input.to, tpl);
  }
}

export type {ResendClientLike};
