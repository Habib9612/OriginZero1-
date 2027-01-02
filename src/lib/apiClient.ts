const SESSION_STORAGE_KEY = 'oz_iframe_sess_token';

let activeCsrfToken: string | null = null;
let activeSessionToken: string | null = (() => {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    }
  } catch {}
  return null;
})();

export function setApiCsrfToken(token: string | null): void {
  activeCsrfToken = token;
}

export function getApiCsrfToken(): string | null {
  return activeCsrfToken;
}

export function setApiSessionToken(token: string | null): void {
  activeSessionToken = token;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (token) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
      } else {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    }
  } catch {}
}

export function getApiSessionToken(): string | null {
  return activeSessionToken;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, status: number, code = 'API_ERROR', retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? {'Content-Type': 'application/json'} : {}),
    ...(activeSessionToken ? {'X-Customer-Session': activeSessionToken} : {}),
    ...(options.headers || {}),
  };

  if (
    activeCsrfToken &&
    method !== 'GET' &&
    method !== 'HEAD' &&
    method !== 'OPTIONS'
  ) {
    headers['X-CSRF-Token'] = activeCsrfToken;
  }

  const serializedBody =
    options.body === undefined
      ? undefined
      : typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body);

  const res = await fetch(path, {
    method,
    headers,
    credentials: 'include',
    ...(serializedBody !== undefined ? {body: serializedBody} : {}),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (HTTP ${res.status}).`,
      res.status,
      data?.code || 'HTTP_ERROR',
      Boolean(data?.retryable)
    );
  }
  return data as T;
}

export async function apiUpload<T = any>(
  path: string,
  formData: FormData,
  headersOverride: Record<string, string> = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(activeSessionToken ? {'X-Customer-Session': activeSessionToken} : {}),
    ...(activeCsrfToken ? {'X-CSRF-Token': activeCsrfToken} : {}),
    ...headersOverride,
  };

  const res = await fetch(path, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: formData,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      data?.error || `Upload failed (HTTP ${res.status}).`,
      res.status,
      data?.code || 'HTTP_ERROR',
      Boolean(data?.retryable)
    );
  }
  return data as T;
}

export async function apiDownload(path: string): Promise<{
  blob: Blob;
  sha256: string | null;
  filename: string | null;
}> {
  const headers: Record<string, string> = {
    ...(activeSessionToken ? {'X-Customer-Session': activeSessionToken} : {}),
  };

  const res = await fetch(path, {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(
      data?.error || `Download failed (HTTP ${res.status}).`,
      res.status,
      data?.code || 'HTTP_ERROR',
      Boolean(data?.retryable)
    );
  }

  const disposition = res.headers.get('content-disposition') || '';
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const asciiMatch = /filename="([^"]+)"/i.exec(disposition);
  let filename: string | null = null;
  if (utf8Match?.[1]) {
    try {
      filename = decodeURIComponent(utf8Match[1]);
    } catch {
      filename = utf8Match[1];
    }
  } else if (asciiMatch?.[1]) {
    filename = asciiMatch[1];
  }

  return {
    blob: await res.blob(),
    sha256: res.headers.get('x-originzero-sha256'),
    filename,
  };
}

export interface ExplorerResponseMeta {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  data: unknown;
  retryAfterSeconds: number | null;
  rateLimit: {
    limit: number | null;
    remaining: number | null;
    resetEpochSec: number | null;
  };
}

export function stripApiKeyFromText(text: string, apiKey?: string | null): string {
  let cleaned = text;
  if (apiKey && apiKey.trim().length > 4) {
    cleaned = cleaned.split(apiKey.trim()).join('[REDACTED_KEY]');
  }
  return cleaned
    .replace(/\b(oz_(?:live|test|admin)_[A-Za-z0-9_-]{6,})/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{10,}/gi, '$1[REDACTED_KEY]');
}

export async function apiExplorerRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    formData?: FormData;
    apiKey?: string | null;
    useSession?: boolean;
  } = {}
): Promise<ExplorerResponseMeta> {
  const method = (options.method || 'GET').toUpperCase();
  const explicitKey = options.apiKey?.trim() || '';
  const headers: Record<string, string> = {};

  if (!options.formData && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (explicitKey) {
    headers['Authorization'] = `Bearer ${explicitKey}`;
  } else if (options.useSession) {
    if (activeSessionToken) {
      headers['X-Customer-Session'] = activeSessionToken;
    }
    if (
      activeCsrfToken &&
      method !== 'GET' &&
      method !== 'HEAD' &&
      method !== 'OPTIONS'
    ) {
      headers['X-CSRF-Token'] = activeCsrfToken;
    }
  }

  const serializedBody = options.formData
    ? options.formData
    : options.body === undefined
      ? undefined
      : typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body);

  const startedAt = performance.now();
  try {
    const res = await fetch(path, {
      method,
      headers,
      // When explicit API key is supplied, omit cookies so bad keys fail closed cleanly
      credentials: explicitKey ? 'omit' : 'include',
      ...(serializedBody !== undefined ? {body: serializedBody} : {}),
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const rawText = await res.text().catch(() => '');
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(stripApiKeyFromText(rawText, explicitKey));
      } catch {
        parsed = {raw: stripApiKeyFromText(rawText, explicitKey)};
      }
    }

    const retryHeader = res.headers.get('retry-after');
    const resetHeader = res.headers.get('x-ratelimit-reset');
    let retryAfterSeconds: number | null = null;
    if (retryHeader && /^\d+$/.test(retryHeader.trim())) {
      retryAfterSeconds = Number(retryHeader.trim());
    } else if (res.status === 429 && resetHeader && /^\d+$/.test(resetHeader.trim())) {
      const diff = Number(resetHeader.trim()) - Math.floor(Date.now() / 1000);
      if (diff > 0) retryAfterSeconds = diff;
    }

    const limitRaw = res.headers.get('x-ratelimit-limit');
    const remRaw = res.headers.get('x-ratelimit-remaining');

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      latencyMs,
      data: parsed ?? {},
      retryAfterSeconds,
      rateLimit: {
        limit: limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : null,
        remaining: remRaw && /^\d+$/.test(remRaw) ? Number(remRaw) : null,
        resetEpochSec: resetHeader && /^\d+$/.test(resetHeader) ? Number(resetHeader) : null,
      },
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const msg = stripApiKeyFromText(
      err instanceof Error ? err.message : 'Network request failed.',
      explicitKey
    );
    return {
      ok: false,
      status: 0,
      statusText: 'NETWORK_ERROR',
      latencyMs,
      data: {error: msg, code: 'NETWORK_ERROR'},
      retryAfterSeconds: null,
      rateLimit: {limit: null, remaining: null, resetEpochSec: null},
    };
  }
}


