/**
 * Optional, zero-dependency Sentry error reporter gated behind SENTRY_DSN.
 * Disabled by default when SENTRY_DSN is unset/empty.
 * Scrubs all credentials, Authorization headers, API keys, tokens, cookies,
 * URL query strings, and email addresses before constructing the envelope payload.
 */
import crypto from 'node:crypto';
import {redactUrl} from '../security/ssrf.ts';

export interface ParsedSentryDsn {
  publicKey: string;
  envelopeUrl: string;
  projectId: string;
}

export interface SentryCaptureContext {
  event?: string;
  path?: string;
  method?: string;
  requestId?: string;
  statusCode?: number;
  tags?: Record<string, string | number | boolean | undefined>;
}

const SENSITIVE_KEY_RE = /key|token|secret|cookie|auth|password|credential|dsn|csrf|signature/i;

export function parseSentryDsn(rawDsn: string | undefined): ParsedSentryDsn | null {
  const trimmed = rawDsn?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const publicKey = decodeURIComponent(parsed.username || '').trim();
    const segments = parsed.pathname.split('/').filter(Boolean);
    const projectId = segments[segments.length - 1]?.trim();
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
    const prefixSegments = segments.slice(0, -1).join('/');
    const basePath = prefixSegments ? `/${prefixSegments}` : '';
    const envelopeUrl = `${parsed.protocol}//${parsed.host}${basePath}/api/${projectId}/envelope/`;
    return {publicKey, envelopeUrl, projectId};
  } catch {
    return null;
  }
}

export function isSentryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseSentryDsn(env.SENTRY_DSN) !== null;
}

export function scrubPiiAndSecrets(input: string): string {
  return input
    .replace(/(sk-[a-zA-Z0-9_-]{8,})/g, '[REDACTED]')
    .replace(/(AIza[a-zA-Z0-9_-]{12,})/g, '[REDACTED]')
    .replace(/(hf_[a-zA-Z0-9]{10,})/g, '[REDACTED]')
    .replace(/(re_[a-zA-Z0-9_]{8,})/g, '[REDACTED]')
    .replace(/(whsec_[a-zA-Z0-9_]{8,})/g, '[REDACTED]')
    .replace(/(oz_(?:live|test|admin|sess|csess|py)_[A-Za-z0-9._-]{6,})/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1[REDACTED]')
    .replace(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, '[REDACTED_EMAIL]')
    .replace(/(https?:\/\/[^\s"'<>]+)/g, (m) => redactUrl(m));
}

export function sanitizeSentryTags(
  raw: Record<string, string | number | boolean | undefined> = {}
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    if (SENSITIVE_KEY_RE.test(k)) {
      clean[k] = '[REDACTED]';
      continue;
    }
    const str = String(v);
    clean[k] = k.toLowerCase().includes('url') ? redactUrl(str) : scrubPiiAndSecrets(str).slice(0, 200);
  }
  return clean;
}

export function buildSentryEnvelope(
  dsn: ParsedSentryDsn,
  err: unknown,
  context: SentryCaptureContext = {},
  env: NodeJS.ProcessEnv = process.env
): string {
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const sentAt = new Date().toISOString();
  const errorName = err instanceof Error ? scrubPiiAndSecrets(err.name || 'Error') : 'ServerError';
  const rawMsg = err instanceof Error ? err.message : String(err);
  const cleanMsg = scrubPiiAndSecrets(rawMsg).slice(0, 800);
  const cleanStack =
    err instanceof Error && err.stack
      ? scrubPiiAndSecrets(err.stack)
          .split('\n')
          .slice(0, 12)
          .join('\n')
      : undefined;

  const header = JSON.stringify({
    event_id: eventId,
    sent_at: sentAt,
    dsn: `https://${dsn.publicKey}@${new URL(dsn.envelopeUrl).host}/${dsn.projectId}`,
  });

  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'node',
    level: 'error',
    environment: env.ORIGINZERO_ENV_CODE || env.NODE_ENV || 'development',
    server_name: 'originzero-api',
    transaction: context.path ? `${context.method || 'HTTP'} ${context.path.split('?')[0]}` : context.event,
    exception: {
      values: [
        {
          type: errorName,
          value: cleanMsg,
          ...(cleanStack ? {stacktrace: {frames: [{filename: 'server', function: cleanStack}]}} : {}),
        },
      ],
    },
    tags: sanitizeSentryTags({
      event: context.event,
      path: context.path?.split('?')[0],
      method: context.method,
      requestId: context.requestId,
      statusCode: context.statusCode,
      ...context.tags,
    }),
  });

  const itemHeader = JSON.stringify({type: 'event'});
  return `${header}\n${itemHeader}\n${payload}\n`;
}

export function captureSentryException(
  err: unknown,
  context: SentryCaptureContext = {},
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const dsn = parseSentryDsn(env.SENTRY_DSN);
  if (!dsn) return false;

  const body = buildSentryEnvelope(dsn, err, context, env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  timer.unref?.();

  void fetch(dsn.envelopeUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-sentry-envelope',
      'x-sentry-auth': `Sentry sentry_version=7, sentry_client=originzero/1.0, sentry_key=${dsn.publicKey}`,
    },
    body,
    signal: controller.signal,
  })
    .catch(() => undefined)
    .finally(() => clearTimeout(timer));

  return true;
}
