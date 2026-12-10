export class ConcurrencyLimitError extends Error {
  readonly code = 'CONCURRENCY_LIMIT_EXCEEDED';
  readonly retryable = true;
  constructor(message = 'Too many concurrent retrieval requests. Please retry shortly.') {
    super(message);
    this.name = 'ConcurrencyLimitError';
  }
}

export class CircuitOpenError extends Error {
  readonly code = 'ORIGIN_CIRCUIT_OPEN';
  readonly retryable = true;
  constructor(hostname: string, retryAfterMs: number) {
    super(
      `Upstream circuit breaker open for ${hostname}; retry after ${Math.ceil(retryAfterMs / 1000)}s.`
    );
    this.name = 'CircuitOpenError';
  }
}

export class PayloadTooLargeError extends Error {
  readonly code = 'PAYLOAD_TOO_LARGE';
  readonly retryable = false;
  constructor(maxBytes: number) {
    super(`Response exceeded maximum allowed size of ${maxBytes} bytes.`);
    this.name = 'PayloadTooLargeError';
  }
}

export class RequestCancelledError extends Error {
  readonly code = 'REQUEST_CANCELLED';
  readonly retryable = false;
  constructor(message = 'Request was cancelled by client or timed out.') {
    super(message);
    this.name = 'RequestCancelledError';
  }
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export function classifyRetryableError(err: unknown): {retryable: boolean; retryAfterMs?: number; reason: string} {
  if (!err || typeof err !== 'object') {
    return {retryable: false, reason: 'unknown_error'};
  }

  const e = err as {
    name?: string;
    code?: string;
    message?: string;
    retryable?: boolean;
    httpStatus?: number;
    retryAfterMs?: number;
  };

  if (e.name === 'SsrfBlockedError' || e.code === 'SSRF_BLOCKED') {
    return {retryable: false, reason: 'ssrf_blocked'};
  }
  if (e.name === 'PayloadTooLargeError' || e.code === 'PAYLOAD_TOO_LARGE') {
    return {retryable: false, reason: 'payload_too_large'};
  }
  if (e.name === 'RequestCancelledError' || e.name === 'AbortError') {
    return {retryable: false, reason: 'aborted'};
  }
  if (typeof e.httpStatus === 'number') {
    return {
      retryable: isRetryableHttpStatus(e.httpStatus),
      retryAfterMs: e.retryAfterMs,
      reason: `http_${e.httpStatus}`,
    };
  }
  if (e.retryable === false) {
    return {retryable: false, reason: e.code || 'non_retryable'};
  }

  const msg = (typeof e.message === 'string' ? e.message : '').toLowerCase();
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  const isTimeout =
    e.name === 'TimeoutError' ||
    (e.name === 'DOMException' && (msg.includes('timeout') || msg.includes('timed out'))) ||
    msg.includes('timeout') ||
    msg.includes('timed out');

  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'EAI_AGAIN' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'UND_ERR_SOCKET' ||
    isTimeout ||
    msg.includes('socket') ||
    msg.includes('econnreset')
  ) {
    return {retryable: true, reason: code || (isTimeout ? 'TIMEOUT' : 'transient_network')};
  }

  return {retryable: false, reason: code || 'permanent_error'};
}

export async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new RequestCancelledError();
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new RequestCancelledError());
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<{value: T; retryCount: number}> {
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 3, 5));
  const baseDelayMs = options.baseDelayMs ?? 120;
  const maxDelayMs = options.maxDelayMs ?? 1500;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options.signal?.aborted) {
      throw new RequestCancelledError();
    }
    try {
      const value = await fn(attempt);
      return {value, retryCount: attempt - 1};
    } catch (err) {
      lastError = err;
      const classification = classifyRetryableError(err);
      if (!classification.retryable || attempt >= maxAttempts) {
        throw err;
      }
      const expBackoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitter = Math.round(expBackoff * (0.5 + Math.random() * 0.5));
      const delayMs = classification.retryAfterMs
        ? Math.min(maxDelayMs, Math.max(jitter, classification.retryAfterMs))
        : jitter;
      options.onRetry?.(attempt, delayMs, err);
      await sleepWithSignal(delayMs, options.signal);
    }
  }
  throw lastError;
}

interface BreakerState {
  consecutiveFailures: number;
  openedAt: number | null;
  halfOpenInFlight: boolean;
}

export class OriginCircuitBreaker {
  private readonly states = new Map<string, BreakerState>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(failureThreshold = 4, cooldownMs = 30_000) {
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
  }

  assertAllowed(hostname: string): void {
    const state = this.states.get(hostname);
    if (!state || state.openedAt === null) return;

    const elapsed = Date.now() - state.openedAt;
    if (elapsed < this.cooldownMs) {
      throw new CircuitOpenError(hostname, this.cooldownMs - elapsed);
    }
    if (state.halfOpenInFlight) {
      throw new CircuitOpenError(hostname, 1000);
    }
    state.halfOpenInFlight = true;
  }

  recordSuccess(hostname: string): void {
    this.states.delete(hostname);
  }

  recordFailure(hostname: string): void {
    const current = this.states.get(hostname) ?? {
      consecutiveFailures: 0,
      openedAt: null,
      halfOpenInFlight: false,
    };
    current.consecutiveFailures += 1;
    current.halfOpenInFlight = false;
    if (current.consecutiveFailures >= this.failureThreshold) {
      current.openedAt = Date.now();
    }
    this.states.set(hostname, current);
  }
}

export class ConcurrencySemaphore {
  private active = 0;
  private readonly maxConcurrent: number;

  constructor(maxConcurrent: number) {
    this.maxConcurrent = maxConcurrent;
  }

  tryAcquire(): boolean {
    if (this.active >= this.maxConcurrent) {
      return false;
    }
    this.active += 1;
    return true;
  }

  release(): void {
    if (this.active > 0) {
      this.active -= 1;
    }
  }

  getActiveCount(): number {
    return this.active;
  }
}
