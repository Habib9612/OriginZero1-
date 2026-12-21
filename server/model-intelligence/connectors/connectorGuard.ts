/**
 * OriginZero Model Intelligence — Connector Security Guard & Outbound Safe Fetch.
 *
 * Defends every connector adapter against:
 *  - SSRF (reuses `server/security/ssrf.ts` `resolveAndPinPublicUrl` + `createPinnedDispatcher`)
 *  - DNS rebinding (pinned IP dispatcher)
 *  - Arbitrary redirect bypass (`redirect: 'error'`)
 *  - Cloud metadata endpoints (blocked even when local opt-in is enabled)
 *  - Unbounded downloads & memory exhaustion (streaming byte cap)
 *  - OAuth redirect URI hijacking & webhook replay / signature forgery
 */
import crypto from 'node:crypto';
import {fetch as undiciFetch, type Dispatcher} from 'undici';
import {
  createPinnedDispatcher,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
} from '../../security/ssrf.ts';
import {ConnectorError} from './types.ts';

export const DEFAULT_CONNECTOR_TIMEOUT_MS = 25_000;
export const DEFAULT_MAX_CONNECTOR_BYTES = 20 * 1024 * 1024; // 20 MB

export interface ConnectorGuardOptions {
  allowLoopbackForTests?: boolean;
  allowedHosts?: string[];
  dnsLookup?: (hostname: string) => Promise<Array<{address: string; family: number}>>;
  apiBaseOverrides?: Partial<Record<string, string>>;
}

function getConfiguredAllowedHosts(extra?: string[]): Set<string> {
  const fromEnv = (process.env.ORIGINZERO_CONNECTOR_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...fromEnv, ...(extra ?? []).map((h) => h.trim().toLowerCase())]);
}

function isMetadataHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    h === '169.254.169.254' ||
    h === 'metadata.google.internal' ||
    h === 'metadata.goog' ||
    h === '169.254.170.2'
  );
}

export async function validateConnectorUrl(
  rawUrl: string,
  options: {
    allowLoopbackForTests?: boolean;
    allowedHosts?: string[];
    requireHttps?: boolean;
    dnsLookup?: (hostname: string) => Promise<Array<{address: string; family: number}>>;
  } = {}
): Promise<{url: URL; dispatcher?: Dispatcher}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ConnectorError('Invalid connector URL.', 400, 'INVALID_URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ConnectorError('Connector URL must use https:// or http://.', 400, 'INVALID_URL');
  }
  if (parsed.username || parsed.password) {
    throw new ConnectorError('Connector URL must not embed credentials.', 400, 'INVALID_URL');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isMetadataHost(host)) {
    throw new ConnectorError('Cloud metadata destinations are strictly blocked.', 403, 'SSRF_BLOCKED');
  }

  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (options.requireHttps !== false && parsed.protocol !== 'https:' && !(isLoopback && options.allowLoopbackForTests)) {
    throw new ConnectorError('Connector URL must use https://.', 400, 'INSECURE_URL');
  }

  if (options.allowedHosts && options.allowedHosts.length > 0 && !options.allowLoopbackForTests) {
    const allowed = new Set([
      ...options.allowedHosts.map((h) => h.toLowerCase()),
      ...Array.from(getConfiguredAllowedHosts()),
    ]);
    if (!allowed.has(host)) {
      throw new ConnectorError(`Host "${host}" is not allowlisted for this connector.`, 403, 'HOST_NOT_ALLOWED');
    }
  }

  try {
    const pinned = await resolveAndPinPublicUrl(parsed.toString(), {
      allowLoopbackForTests: Boolean(options.allowLoopbackForTests),
      dnsLookup: options.dnsLookup,
    });
    return {
      url: pinned.url,
      dispatcher: createPinnedDispatcher(pinned),
    };
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new ConnectorError(err.message, 403, 'SSRF_BLOCKED');
    }
    throw new ConnectorError('Outbound endpoint validation failed.', 403, 'SSRF_BLOCKED');
  }
}

export async function safeConnectorFetch(input: {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  allowedHosts?: string[];
  guardOptions?: ConnectorGuardOptions;
}): Promise<{
  status: number;
  ok: boolean;
  headers: Headers;
  buffer: Buffer;
  text: () => string;
  json: <T = any>() => T;
}> {
  const {url, dispatcher} = await validateConnectorUrl(input.url, {
    allowLoopbackForTests: input.guardOptions?.allowLoopbackForTests,
    allowedHosts: input.allowedHosts,
    dnsLookup: input.guardOptions?.dnsLookup,
  });

  const timeoutMs = Math.max(500, Math.min(120_000, input.timeoutMs ?? DEFAULT_CONNECTOR_TIMEOUT_MS));
  const maxBytes = Math.max(1024, Math.min(100 * 1024 * 1024, input.maxBytes ?? DEFAULT_MAX_CONNECTOR_BYTES));

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (input.signal) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener('abort', onAbort, {once: true});
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await undiciFetch(url, {
      method: input.method ?? 'GET',
      headers: input.headers ?? {},
      body: input.body,
      redirect: 'error',
      signal: controller.signal,
      dispatcher,
    });

    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new ConnectorError(
            `External resource exceeded maximum allowed size (${maxBytes} bytes).`,
            413,
            'RESOURCE_TOO_LARGE',
            false
          );
        }
        chunks.push(value);
      }
    }

    const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    if (res.status === 429) {
      const retryAfterRaw = res.headers.get('retry-after');
      const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
      const retryAfterMs = Number.isFinite(retryAfterSec)
        ? Math.min(60_000, Math.max(500, retryAfterSec * 1000))
        : 2000;
      throw new ConnectorError(
        'External provider rate limit reached.',
        429,
        'RATE_LIMITED',
        true,
        retryAfterMs
      );
    }

    return {
      status: res.status,
      ok: res.ok,
      headers: res.headers as unknown as Headers,
      buffer,
      text: () => buffer.toString('utf8'),
      json: <T = any>() => JSON.parse(buffer.toString('utf8')) as T,
    };
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    if ((err as any)?.name === 'AbortError' || controller.signal.aborted) {
      throw new ConnectorError(
        input.signal?.aborted ? 'Connector request cancelled.' : 'Connector request timed out.',
        input.signal?.aborted ? 499 : 504,
        input.signal?.aborted ? 'REQUEST_CANCELLED' : 'CONNECTOR_TIMEOUT',
        !input.signal?.aborted
      );
    }
    const msg = err instanceof Error ? err.message : '';
    const causeMsg = (err as {cause?: {message?: string}})?.cause?.message ?? '';
    if (/redirect/i.test(msg) || /redirect/i.test(causeMsg)) {
      throw new ConnectorError('Outbound redirect blocked for security.', 403, 'REDIRECT_BLOCKED', false);
    }
    throw new ConnectorError(
      'Unable to reach external connector endpoint.',
      502,
      'CONNECTOR_UNREACHABLE',
      true
    );
  } finally {
    clearTimeout(timer);
    if (input.signal) input.signal.removeEventListener('abort', onAbort);
    if (dispatcher && typeof (dispatcher as any).close === 'function') {
      void (dispatcher as any).close().catch(() => {});
    }
  }
}

export function validateOAuthRedirectUri(redirectUri: string): string {
  let parsed: URL;
  try {
    parsed = new URL(redirectUri.trim());
  } catch {
    throw new ConnectorError('Invalid OAuth redirect URI.', 400, 'INVALID_REDIRECT_URI');
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) {
    throw new ConnectorError('OAuth redirect URI must use https:// (or localhost for local dev).', 400, 'INVALID_REDIRECT_URI');
  }
  if (parsed.hash) {
    throw new ConnectorError('OAuth redirect URI must not contain a URL fragment.', 400, 'INVALID_REDIRECT_URI');
  }

  const configuredRaw = process.env.ORIGINZERO_CONNECTOR_OAUTH_REDIRECT_URIS ?? '';
  if (configuredRaw.trim()) {
    const allowed = new Set(configuredRaw.split(',').map((u) => u.trim()).filter(Boolean));
    if (!allowed.has(parsed.toString())) {
      throw new ConnectorError('OAuth redirect URI is not in the configured allowlist.', 403, 'REDIRECT_URI_NOT_ALLOWED');
    }
  }
  return parsed.toString();
}

export function verifyHmacSha256Signature(input: {
  payload: Buffer;
  secret: string;
  providedHex: string;
  prefix?: string;
}): boolean {
  const clean = input.prefix && input.providedHex.startsWith(input.prefix)
    ? input.providedHex.slice(input.prefix.length)
    : input.providedHex;
  const expected = crypto.createHmac('sha256', input.secret).update(input.payload).digest('hex');
  const a = Buffer.from(clean.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function computeBackoffMs(attempt: number, baseMs = 1000, maxMs = 60_000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  return Math.round(exp * (0.85 + Math.random() * 0.3));
}
