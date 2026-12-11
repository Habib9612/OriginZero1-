let activeCsrfToken: string | null = null;

export function setApiCsrfToken(token: string | null): void {
  activeCsrfToken = token;
}

export function getApiCsrfToken(): string | null {
  return activeCsrfToken;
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

  const res = await fetch(path, {
    method,
    headers,
    credentials: 'include',
    ...(options.body !== undefined ? {body: JSON.stringify(options.body)} : {}),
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
