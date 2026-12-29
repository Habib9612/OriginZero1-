/**
 * OriginZero Phase 8 — Weekly Operations Digest.
 *
 * Feature-flagged via `ORIGINZERO_OPS_DIGEST_ENABLED=true`.
 * Produces a plain-text summary (retrievals, watch checks, deltas, reflex hit
 * rate, 5xx rate, and top errors) and logs it — or optionally emails it via
 * Resend when `ORIGINZERO_OPS_DIGEST_EMAIL` is configured.
 */
import type {ResendEmailService} from '../email/resendService.ts';
import {logStructured, telemetryStore} from './telemetry.ts';

export interface OpsDigestReport {
  generatedAt: string;
  plainText: string;
  metrics: {
    retrievalsTotal: number;
    cacheHitRatePct: number;
    watchChecksTotal: number;
    watchDeltasTotal: number;
    reflexHitRatePct: number;
    error5xxRatePct24h: number;
    topErrors: Array<{code: string; count: number}>;
  };
}

export function buildWeeklyOpsDigest(nowMs = Date.now()): OpsDigestReport {
  const summary = telemetryStore.getSummary();
  const errorBudget = telemetryStore.getErrorBudgetSnapshot(nowMs);
  const w24 = errorBudget.windows['24h'];

  const cacheHitRatePct =
    summary.requestsTotal > 0
      ? Math.round(((summary.cacheHitsTotal + summary.cacheRevalidations304Total) / summary.requestsTotal) * 1000) / 10
      : 0;
  const watchChecksTotal = Object.values(summary.factStream.checksByMethod).reduce(
    (acc, n) => acc + Number(n || 0),
    0
  );
  const watchDeltasTotal = summary.factStream.deltasTotal;
  const reflexHitRatePct = summary.reflex.hitRatePct;

  const errorLines =
    errorBudget.topErrors.length > 0
      ? errorBudget.topErrors.map((e) => `  - ${e.code}: ${e.count}`).join('\n')
      : '  - None recorded';

  const generatedAt = new Date(nowMs).toISOString();
  const plainText = [
    `OriginZero Weekly Operations Digest (${generatedAt})`,
    '------------------------------------------------------------',
    `Retrievals (process): ${summary.requestsTotal} (cache hit/304: ${cacheHitRatePct}%)`,
    `Watch checks:         ${watchChecksTotal} (304 short-circuits: ${summary.factStream.shortcircuits304Total})`,
    `Fact-deltas emitted:  ${watchDeltasTotal}`,
    `Reflex hit rate:      ${reflexHitRatePct}% (${summary.reflex.hitsTotal}/${summary.reflex.lookupsTotal})`,
    `24h HTTP 5xx rate:    ${w24.error5xxRatePct}% (${w24.status5xx}/${w24.totalRequests})`,
    `24h guard triggers:   ${w24.totalGuardTriggers}`,
    'Top errors:',
    errorLines,
  ].join('\n');

  return {
    generatedAt,
    plainText,
    metrics: {
      retrievalsTotal: summary.requestsTotal,
      cacheHitRatePct,
      watchChecksTotal,
      watchDeltasTotal,
      reflexHitRatePct,
      error5xxRatePct24h: w24.error5xxRatePct,
      topErrors: errorBudget.topErrors,
    },
  };
}

export async function emitWeeklyOpsDigest(options: {
  enabled?: boolean;
  emailService?: ResendEmailService | null;
  recipientEmail?: string | null;
}): Promise<{emitted: boolean; sentEmail: boolean; report?: OpsDigestReport}> {
  if (!options.enabled) {
    return {emitted: false, sentEmail: false};
  }

  const report = buildWeeklyOpsDigest();
  logStructured('info', 'weekly_ops_digest', {
    generatedAt: report.generatedAt,
    retrievalsTotal: report.metrics.retrievalsTotal,
    watchChecksTotal: report.metrics.watchChecksTotal,
    watchDeltasTotal: report.metrics.watchDeltasTotal,
    reflexHitRatePct: report.metrics.reflexHitRatePct,
    error5xxRatePct24h: report.metrics.error5xxRatePct24h,
  });

  let sentEmail = false;
  const recipient = options.recipientEmail?.trim();
  if (recipient && options.emailService?.isConfigured()) {
    try {
      const anyEmail = options.emailService as unknown as {
        sendRawEmail?: (args: {to: string; subject: string; text: string}) => Promise<{sent?: boolean}>;
      };
      if (typeof anyEmail.sendRawEmail === 'function') {
        const res = await anyEmail.sendRawEmail({
          to: recipient,
          subject: `OriginZero Ops Digest — ${report.generatedAt.slice(0, 10)}`,
          text: report.plainText,
        });
        sentEmail = Boolean(res?.sent);
      }
    } catch {
      sentEmail = false;
    }
  }

  return {emitted: true, sentEmail, report};
}
