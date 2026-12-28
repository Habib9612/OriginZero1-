/**
 * OriginZero Model Intelligence — BYOM Outbound Endpoint Guard & Safe Fetch.
 *
 * Reuses OriginZero's existing SSRF validator and DNS-pinned dispatcher
 * (`server/security/ssrf.ts`), adds official provider host allowlisting,
 * blocks metadata/private IPs by default, enforces request timeouts, and
 * bounds provider response sizes.
 */
import {fetch as undiciFetch, type Dispatcher} from 'undici';
import {
  createPinnedDispatcher,
  resolveAndPinPublicUrl,
  SsrfBlockedError,
} from '../../security/ssrf.ts';
import {ModelGatewayError, type ProviderId} from './types.ts';

const OFFICIAL_PROVIDER_HOSTS: Partial<Record<ProviderId, string[]>> = {
  openai: ['api.openai.com'],
  anthropic: ['api.anthropic.com'],
  gemini: ['generativelanguage.googleapis.com'],
};

export const DEFAULT_PROVIDER_TIMEOUT_MS = 45_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MB

export interface EndpointGuardOptions {
  allowLoopbackForTests?: boolean;
  allowLocalEndpoints?: boolean;
  allowedHosts?: string[];
  dnsLookup?: (hostname: string) => Promise<Array<{address: string; family: number}>>;
}

function getConfiguredAllowedHosts(extra?: string[]): Set<string> {
  const fromEnv = (process.env.ORIGINZERO_BYOM_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...fromEnv, ...(extra ?? []).map((h) => h.trim().toLowerCase())]);
}

function isLocalAllowed(options?: EndpointGuardOptions): boolean {
  return Boolean(
    options?.allowLoopbackForTests ||
      options?.allowLocalEndpoints ||
      process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS === 'true'
  );
}

function getConfiguredTrustedServiceOrigin(provider: ProviderId): string | null {
  const raw =
    provider === 'litellm'
      ? process.env.LITELLM_PROXY_URL
      : provider === 'llamafactory'
        ? process.env.LLAMAFACTORY_API_URL
        : undefined;
  if (!raw?.trim()) return null;
  try {
    return new URL(raw.trim()).origin.toLowerCase();
  } catch {
    return null;
  }
}

export async function validateModelEndpointUrl(
  provider: ProviderId,
  rawUrl: string,
  options: EndpointGuardOptions = {}
): Promise<{url: URL; dispatcher?: Dispatcher}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ModelGatewayError('Invalid model endpoint URL.', 400, 'INVALID_ENDPOINT');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ModelGatewayError(
      'Model endpoint URL must use https:// or http://.',
      400,
      'INVALID_ENDPOINT'
    );
  }
  if (parsed.username || parsed.password) {
    throw new ModelGatewayError(
      'Model endpoint URL must not contain embedded credentials.',
      400,
      'INVALID_ENDPOINT'
    );
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const trustedServiceOrigin = getConfiguredTrustedServiceOrigin(provider);
  const isTrustedConfiguredSidecar = Boolean(
    trustedServiceOrigin && parsed.origin.toLowerCase() === trustedServiceOrigin
  );
  const allowLocal = isLocalAllowed(options) || isTrustedConfiguredSidecar;

  // Cloud official providers: require HTTPS and strict official host allowlist
  // (unless explicitly overridden in loopback tests)
  const officialHosts = OFFICIAL_PROVIDER_HOSTS[provider];
  if (officialHosts && !options.allowLoopbackForTests) {
    if (parsed.protocol !== 'https:') {
      throw new ModelGatewayError(
        `Provider ${provider} requires an https:// endpoint.`,
        400,
        'INSECURE_ENDPOINT'
      );
    }
    const extraAllowed = getConfiguredAllowedHosts(options.allowedHosts);
    if (!officialHosts.includes(host) && !extraAllowed.has(host)) {
      throw new ModelGatewayError(
        `Host "${host}" is not allowlisted for provider ${provider}.`,
        403,
        'ENDPOINT_NOT_ALLOWED'
      );
    }
  }

  // Require HTTPS for custom remote hosts unless loopback/local opt-in or exact configured sidecar is active
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (parsed.protocol === 'http:' && !(isLoopback && allowLocal) && !isTrustedConfiguredSidecar) {
    throw new ModelGatewayError(
      'Custom model endpoints must use https:// unless local endpoints are explicitly enabled.',
      400,
      'INSECURE_ENDPOINT'
    );
  }

  // Always block cloud metadata addresses even if local opt-in is enabled
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog'
  ) {
    throw new ModelGatewayError(
      'Cloud metadata endpoints are strictly blocked.',
      403,
      'SSRF_BLOCKED'
    );
  }

  // Exact operator-configured Docker sidecar URLs (LITELLM_PROXY_URL / LLAMAFACTORY_API_URL)
  // bypass public-IP check only for that exact origin; metadata addresses remain blocked above.
  if (isTrustedConfiguredSidecar) {
    return {url: parsed};
  }

  try {
    const pinned = await resolveAndPinPublicUrl(parsed.toString(), {
      allowLoopbackForTests: allowLocal,
      dnsLookup: options.dnsLookup,
    });
    return {
      url: pinned.url,
      dispatcher: createPinnedDispatcher(pinned),
    };
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new ModelGatewayError(err.message, 403, 'SSRF_BLOCKED');
    }
    throw new ModelGatewayError('Endpoint validation failed.', 403, 'SSRF_BLOCKED');
  }
}

export async function safeProviderFetch(input: {
  provider: ProviderId;
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  guardOptions?: EndpointGuardOptions;
}) {
  const {url, dispatcher} = await validateModelEndpointUrl(
    input.provider,
    input.url,
    input.guardOptions
  );

  const timeoutMs = Math.max(500, Math.min(120_000, input.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS));
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (input.signal) {
    if (input.signal.aborted) {
      controller.abort();
    } else {
      input.signal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await undiciFetch(url, {
      method: input.method,
      headers: input.headers,
      body: input.body,
      signal: controller.signal,
      redirect: 'error',
      dispatcher,
    });
    return {
      response,
      cleanup: () => {
        clearTimeout(timer);
        if (input.signal) {
          input.signal.removeEventListener('abort', onExternalAbort);
        }
        if (dispatcher && typeof (dispatcher as any).close === 'function') {
          void (dispatcher as any).close().catch(() => {});
        }
      },
    };
  } catch (err) {
    clearTimeout(timer);
    if (input.signal) {
      input.signal.removeEventListener('abort', onExternalAbort);
    }
    if (dispatcher && typeof (dispatcher as any).close === 'function') {
      void (dispatcher as any).close().catch(() => {});
    }
    if ((err as any)?.name === 'AbortError' || controller.signal.aborted) {
      throw new ModelGatewayError(
        input.signal?.aborted ? 'Model request was cancelled.' : 'Model request timed out.',
        input.signal?.aborted ? 499 : 504,
        input.signal?.aborted ? 'REQUEST_CANCELLED' : 'PROVIDER_TIMEOUT'
      );
    }
    throw new ModelGatewayError(
      'Unable to reach the configured model provider endpoint.',
      502,
      'PROVIDER_UNREACHABLE'
    );
  }
}

export async function readBoundedText(
  body: ReadableStream<Uint8Array> | null,
  maxBytes = DEFAULT_MAX_RESPONSE_BYTES
): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ModelGatewayError(
        'Model provider response exceeded maximum allowed size.',
        502,
        'RESPONSE_TOO_LARGE'
      );
    }
    text += decoder.decode(value, {stream: true});
  }
  text += decoder.decode();
  return text;
}
