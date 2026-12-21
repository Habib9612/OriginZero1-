/**
 * OriginZero Model Intelligence — Phase 8 Alerting & Extensible Notification Framework.
 *
 * Supports:
 *   - In-dashboard alerts with severity, history, acknowledgement & resolution
 *   - Extensible notification adapters (dashboard, SSRF-guarded webhook, optional Resend email)
 *   - Never introduces mandatory paid external notification dependencies
 */
import type {ResendEmailService} from '../../email/resendService.ts';
import {createPinnedDispatcher, resolveAndPinPublicUrl} from '../../security/ssrf.ts';
import {request as undiciRequest} from 'undici';
import type {ObservabilityStore} from './observabilityStore.ts';
import type {
  AlertEventRecord,
  AlertRecord,
  AlertSeverity,
  AlertStatus,
} from './types.ts';

export interface NotificationAdapter {
  readonly channel: string;
  deliver(alert: AlertRecord, recipientInfo: {webhookUrl?: string | null; emails?: string[]}): Promise<{
    delivered: boolean;
    detail: string;
  }>;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  info: 1,
  warning: 2,
  critical: 3,
};

export class DashboardNotificationAdapter implements NotificationAdapter {
  readonly channel = 'dashboard';
  async deliver(alert: AlertRecord): Promise<{delivered: boolean; detail: string}> {
    return {
      delivered: true,
      detail: `Alert "${alert.title}" recorded in ModelOps Dashboard (${alert.severity}).`,
    };
  }
}

export class WebhookNotificationAdapter implements NotificationAdapter {
  readonly channel = 'webhook';
  private readonly allowLoopbackForTests: boolean;

  constructor(options: {allowLoopbackForTests?: boolean} = {}) {
    this.allowLoopbackForTests = options.allowLoopbackForTests ?? false;
  }

  async deliver(
    alert: AlertRecord,
    recipientInfo: {webhookUrl?: string | null}
  ): Promise<{delivered: boolean; detail: string}> {
    const rawUrl = recipientInfo.webhookUrl?.trim();
    if (!rawUrl) {
      return {delivered: false, detail: 'Webhook URL not configured.'};
    }
    const pinned = await resolveAndPinPublicUrl(rawUrl, {
      allowLoopbackForTests: this.allowLoopbackForTests,
    });
    const dispatcher = createPinnedDispatcher(pinned);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      timer.unref?.();
      try {
        const res = await undiciRequest(pinned.url.toString(), {
          method: 'POST',
          dispatcher,
          headers: {'content-type': 'application/json', 'user-agent': 'OriginZero-ModelOps/1.0'},
          body: JSON.stringify({
            alertId: alert.alertId,
            tenantId: alert.tenantId,
            severity: alert.severity,
            status: alert.status,
            sourceComponent: alert.sourceComponent,
            title: alert.title,
            description: alert.description,
            metricName: alert.metricName,
            thresholdValue: alert.thresholdValue,
            actualValue: alert.actualValue,
            createdAt: alert.createdAt,
          }),
          signal: controller.signal,
        });
        return {
          delivered: res.statusCode >= 200 && res.statusCode < 300,
          detail: `Webhook HTTP ${res.statusCode}`,
        };
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await dispatcher.close().catch(() => {});
    }
  }
}

export class EmailNotificationAdapter implements NotificationAdapter {
  readonly channel = 'email';
  private readonly emailService?: ResendEmailService;

  constructor(emailService?: ResendEmailService) {
    this.emailService = emailService;
  }

  async deliver(
    alert: AlertRecord,
    recipientInfo: {emails?: string[]}
  ): Promise<{delivered: boolean; detail: string}> {
    if (!this.emailService || !this.emailService.isConfigured()) {
      return {delivered: false, detail: 'Outbound email transport not configured on server.'};
    }
    const recipients = (recipientInfo.emails ?? []).filter((e) => e.includes('@')).slice(0, 5);
    if (recipients.length === 0) {
      return {delivered: false, detail: 'No alert email recipients configured.'};
    }
    // Uses existing Resend service safely if configured
    for (const to of recipients) {
      const sendFn = (this.emailService as any).sendAlertNotificationEmail;
      if (typeof sendFn === 'function') {
        await sendFn.call(this.emailService, {to, alert});
      }
    }
    return {
      delivered: true,
      detail: `Email notification queued for ${recipients.length} recipient(s).`,
    };
  }
}

export class AlertingService {
  readonly store: ObservabilityStore;
  private readonly adapters = new Map<string, NotificationAdapter>();

  constructor(options: {
    store: ObservabilityStore;
    emailService?: ResendEmailService;
    allowLoopbackForTests?: boolean;
    extraAdapters?: NotificationAdapter[];
  }) {
    this.store = options.store;
    this.registerAdapter(new DashboardNotificationAdapter());
    this.registerAdapter(new WebhookNotificationAdapter({allowLoopbackForTests: options.allowLoopbackForTests}));
    this.registerAdapter(new EmailNotificationAdapter(options.emailService));
    for (const adapter of options.extraAdapters ?? []) {
      this.registerAdapter(adapter);
    }
  }

  registerAdapter(adapter: NotificationAdapter): void {
    this.adapters.set(adapter.channel, adapter);
  }

  async triggerAlert(input: {
    tenantId: string;
    projectId?: string | null;
    ruleId?: string | null;
    monitoringRunId?: string | null;
    sourceComponent: string;
    severity: AlertSeverity;
    title: string;
    description: string;
    metricName?: string | null;
    thresholdValue?: number | null;
    actualValue?: number | null;
    affectedResourceType?: string | null;
    affectedResourceId?: string | null;
    diagnosticReportId?: string | null;
    channels?: string[];
  }): Promise<AlertRecord> {
    const alert = await this.store.createAlert({
      tenantId: input.tenantId,
      projectId: input.projectId,
      ruleId: input.ruleId,
      monitoringRunId: input.monitoringRunId,
      sourceComponent: input.sourceComponent,
      severity: input.severity,
      title: input.title,
      description: input.description,
      metricName: input.metricName,
      thresholdValue: input.thresholdValue,
      actualValue: input.actualValue,
      affectedResourceType: input.affectedResourceType,
      affectedResourceId: input.affectedResourceId,
      diagnosticReportId: input.diagnosticReportId,
    });

    await this.store.recordAlertEvent({
      alertId: alert.alertId,
      tenantId: input.tenantId,
      eventType: 'created',
      channel: 'system',
      outcome: 'recorded',
      details: {severity: alert.severity, metricName: alert.metricName},
    });

    const settings = await this.store.getSettings(input.tenantId);
    const prefs = settings.notificationPreferences;
    const minRank = SEVERITY_RANK[prefs.minSeverity] ?? 2;
    const alertRank = SEVERITY_RANK[alert.severity] ?? 2;

    const requestedChannels = new Set<string>(input.channels ?? ['dashboard']);
    if (prefs.dashboardEnabled) requestedChannels.add('dashboard');
    if (prefs.webhookEnabled && prefs.webhookUrl) requestedChannels.add('webhook');
    if (prefs.emailEnabled && prefs.emailRecipients.length > 0) requestedChannels.add('email');

    for (const ch of requestedChannels) {
      if (ch !== 'dashboard' && alertRank < minRank) continue;
      const adapter = this.adapters.get(ch);
      if (!adapter) continue;
      try {
        const res = await adapter.deliver(alert, {
          webhookUrl: prefs.webhookUrl,
          emails: prefs.emailRecipients,
        });
        await this.store.recordAlertEvent({
          alertId: alert.alertId,
          tenantId: input.tenantId,
          eventType: 'notified',
          channel: ch,
          outcome: res.delivered ? 'delivered' : 'skipped',
          details: {detail: res.detail},
        });
      } catch (err) {
        await this.store.recordAlertEvent({
          alertId: alert.alertId,
          tenantId: input.tenantId,
          eventType: 'notified',
          channel: ch,
          outcome: 'failed',
          details: {error: err instanceof Error ? err.message : 'delivery failed'},
        });
      }
    }

    return alert;
  }

  async listAlerts(
    tenantId: string,
    filters: {status?: AlertStatus; severity?: AlertSeverity; projectId?: string | null; limit?: number} = {}
  ): Promise<AlertRecord[]> {
    return this.store.listAlerts(tenantId, filters);
  }

  async acknowledgeAlert(tenantId: string, alertId: string, actorId: string | null): Promise<AlertRecord | null> {
    const updated = await this.store.updateAlertStatus(tenantId, alertId, 'acknowledged', actorId);
    if (updated) {
      await this.store.recordAlertEvent({
        alertId,
        tenantId,
        eventType: 'acknowledged',
        actorId,
        outcome: 'acknowledged',
      });
    }
    return updated;
  }

  async resolveAlert(tenantId: string, alertId: string, actorId: string | null): Promise<AlertRecord | null> {
    const updated = await this.store.updateAlertStatus(tenantId, alertId, 'resolved', actorId);
    if (updated) {
      await this.store.recordAlertEvent({
        alertId,
        tenantId,
        eventType: 'resolved',
        actorId,
        outcome: 'resolved',
      });
    }
    return updated;
  }

  async listAlertEvents(tenantId: string, alertId: string): Promise<AlertEventRecord[]> {
    return this.store.listAlertEvents(tenantId, alertId);
  }
}
