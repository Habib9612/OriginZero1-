import {request} from 'undici';
import {logStructured} from '../observability/telemetry.ts';
import {withRetry} from '../reliability/resilience.ts';
import {redactUrl} from '../security/ssrf.ts';
import type {LiteExtraction} from '../layers/lite.ts';

export interface PythonExtractOptions {
  engine?: 'auto' | 'trafilatura';
  outputFormat?: 'markdown' | 'json';
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface PythonExtractResult {
  success: boolean;
  status: 'success' | 'error';
  engine: string;
  url: string;
  title: string;
  content: string;
  format: string;
  metadata: Record<string, unknown>;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export type PythonHealthStatus = 'disabled' | 'unknown' | 'healthy' | 'unhealthy' | 'identity_mismatch';
export type PythonFailureKind =
  | 'none'
  | 'unavailable'
  | 'identity_mismatch'
  | 'auth_unconfigured'
  | 'payload_too_large'
  | 'egress_disabled'
  | 'extraction_failed';

const EXPECTED_PYTHON_SERVICE_ID = 'originzero-python-engine';
const HEALTH_TTL_OK_MS = 30_000;
const HEALTH_TTL_FAIL_MS = 60_000;
const DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024;

interface RawPythonResponse {
  status?: string;
  engine?: string;
  url?: string;
  title?: string;
  content?: string;
  format?: string;
  metadata?: Record<string, unknown>;
  latency_ms?: number;
}

export class PythonServiceClient {
  private readonly serviceUrl: string;
  private readonly token?: string;
  private readonly enabled: boolean;
  private readonly maxHtmlBytes: number;
  private healthy = false;
  private healthStatus: PythonHealthStatus = 'disabled';
  private availableEngines: string[] = [];
  private lastFailureKind: PythonFailureKind = 'none';
  private lastError: string | null = null;
  private lastHealthCheckTime = 0;

  constructor(options?: {serviceUrl?: string; token?: string; enabled?: boolean; maxHtmlBytes?: number}) {
    const rawUrl = (options?.serviceUrl ?? process.env.PYTHON_SERVICE_URL ?? '').trim();
    this.serviceUrl = rawUrl.replace(/\/+$/, '');
    const rawToken = (options?.token ?? process.env.PYTHON_SERVICE_TOKEN ?? '').trim();
    this.token = rawToken || undefined;
    const rawMaxBytes = process.env.ORIGINZERO_REQUEST_MAX_BYTES?.trim();
    const envMaxBytes = rawMaxBytes ? Number(rawMaxBytes) : Number.NaN;
    const resolvedEnvMaxBytes = Number.isFinite(envMaxBytes)
      ? Math.min(5 * 1024 * 1024, Math.max(64 * 1024, Math.trunc(envMaxBytes)))
      : DEFAULT_MAX_HTML_BYTES;
    this.maxHtmlBytes = options?.maxHtmlBytes ?? resolvedEnvMaxBytes;

    const explicitEnabled =
      options?.enabled !== undefined
        ? options.enabled
        : process.env.PYTHON_SERVICE_ENABLED?.trim().toLowerCase() === 'true';

    // Fail closed: require explicit opt-in, explicit URL, AND non-empty internal auth token.
    if (explicitEnabled && this.serviceUrl && !this.token) {
      this.enabled = false;
      this.healthStatus = 'disabled';
      this.lastFailureKind = 'auth_unconfigured';
      this.lastError = 'PYTHON_SERVICE_TOKEN is required when PYTHON_SERVICE_ENABLED=true (fail-closed).';
    } else {
      this.enabled = explicitEnabled && Boolean(this.serviceUrl) && Boolean(this.token);
      this.healthStatus = this.enabled ? 'unknown' : 'disabled';
    }
  }

  isConfiguredAndEnabled(): boolean {
    return this.enabled && Boolean(this.serviceUrl) && Boolean(this.token);
  }

  getStatus(): {
    enabled: boolean;
    healthy: boolean;
    healthStatus: PythonHealthStatus;
    availableEngines: string[];
    lastFailureKind: PythonFailureKind;
    lastError: string | null;
  } {
    return {
      enabled: this.enabled,
      healthy: this.healthy,
      healthStatus: this.healthStatus,
      availableEngines: [...this.availableEngines],
      lastFailureKind: this.lastFailureKind,
      lastError: this.lastError,
    };
  }

  async checkHealth(force = false): Promise<boolean> {
    if (!this.isConfiguredAndEnabled()) {
      this.healthy = false;
      this.healthStatus = 'disabled';
      if (this.lastFailureKind !== 'auth_unconfigured') {
        this.lastFailureKind = 'unavailable';
      }
      return false;
    }
    const now = Date.now();
    const ttl = this.healthy ? HEALTH_TTL_OK_MS : HEALTH_TTL_FAIL_MS;
    if (!force && this.lastHealthCheckTime > 0 && now - this.lastHealthCheckTime < ttl) {
      return this.healthy;
    }

    this.lastHealthCheckTime = now;
    try {
      const headers: Record<string, string> = {};
      if (this.token) {
        headers['X-OriginZero-Python-Token'] = this.token;
      }
      const res = await request(`${this.serviceUrl}/health`, {
        method: 'GET',
        headers,
        headersTimeout: 2000,
        bodyTimeout: 2000,
      });
      if (res.statusCode !== 200) {
        await res.body.dump().catch(() => {});
        this.healthy = false;
        this.healthStatus = 'unhealthy';
        this.lastFailureKind = 'unavailable';
        this.lastError = `Health check returned HTTP ${res.statusCode}`;
        return false;
      }
      const payload = (await res.body.json().catch(() => null)) as Record<string, unknown> | null;
      const validIdentity =
        Boolean(payload) &&
        payload?.status === 'ok' &&
        payload?.service === EXPECTED_PYTHON_SERVICE_ID &&
        Array.isArray(payload?.engines);
      if (!validIdentity) {
        this.healthy = false;
        this.healthStatus = 'identity_mismatch';
        this.lastFailureKind = 'identity_mismatch';
        this.lastError = `Service at ${this.serviceUrl} did not identify as ${EXPECTED_PYTHON_SERVICE_ID}`;
        logStructured('warn', 'python_service_identity_mismatch', {
          serviceUrl: this.serviceUrl,
          reportedService: typeof payload?.service === 'string' ? payload.service : 'unknown',
        });
        return false;
      }
      this.availableEngines = (payload.engines as unknown[]).filter(
        (e): e is string => typeof e === 'string' && e.length > 0
      );
      this.healthy = true;
      this.healthStatus = 'healthy';
      this.lastFailureKind = 'none';
      this.lastError = null;
      return true;
    } catch (err) {
      this.healthy = false;
      this.healthStatus = 'unhealthy';
      this.lastFailureKind = 'unavailable';
      this.lastError = err instanceof Error ? err.message : 'Health check failed';
      return false;
    }
  }

  /**
   * Direct URL fetching via Python is intentionally disabled.
   * Node.js LITE is the sole controlled HTTP egress path.
   */
  async extract(_targetUrl: string, _options: PythonExtractOptions = {}): Promise<PythonExtractResult | null> {
    this.lastFailureKind = 'egress_disabled';
    this.lastError = 'Direct URL fetching via Python is disabled; pass Node-fetched HTML to extractHtml().';
    return null;
  }

  /**
   * Submit already-fetched, size-limited HTML to POST /v1/extract-html.
   * Properly distinguishes application-level `status: "error"` from `status: "success"`
   * and preserves any reported `metadata.http_status` without fabricating HTTP 200.
   */
  async extractHtml(
    html: string,
    targetUrl: string,
    options: PythonExtractOptions = {}
  ): Promise<PythonExtractResult | null> {
    if (!this.isConfiguredAndEnabled()) {
      if (this.lastFailureKind !== 'auth_unconfigured') {
        this.lastFailureKind = 'unavailable';
      }
      return null;
    }

    const limitBytes = options.maxBytes ?? this.maxHtmlBytes;
    const htmlBytes = Buffer.byteLength(html, 'utf8');
    if (htmlBytes > limitBytes) {
      this.lastFailureKind = 'payload_too_large';
      this.lastError = `HTML payload (${htmlBytes} bytes) exceeds limit of ${limitBytes} bytes.`;
      return null;
    }

    const isHealthy = await this.checkHealth();
    if (!isHealthy) {
      return null;
    }

    const timeoutMs = options.timeoutMs ?? 6000;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-OriginZero-Python-Token': this.token!,
    };

    const bodyPayload = JSON.stringify({
      url: targetUrl,
      html,
      engine: options.engine ?? 'auto',
      output_format: options.outputFormat ?? 'markdown',
    });

    try {
      const retried = await withRetry(
        async () => {
          const res = await request(`${this.serviceUrl}/v1/extract-html`, {
            method: 'POST',
            headers,
            body: bodyPayload,
            headersTimeout: timeoutMs,
            bodyTimeout: timeoutMs,
            signal: options.signal,
          });

          if (res.statusCode >= 400) {
            const errText = await res.body.text().catch(() => 'Unknown extraction error');
            const err = new Error(`Python extraction service returned HTTP ${res.statusCode}: ${errText}`) as Error & {
              statusCode?: number;
            };
            err.statusCode = res.statusCode;
            throw err;
          }

          const json = (await res.body.json()) as RawPythonResponse;
          return this.mapResponse(json, targetUrl);
        },
        {
          maxAttempts: 2,
          baseDelayMs: 150,
          signal: options.signal,
        }
      );

      if (!retried.value.success) {
        this.lastFailureKind = 'extraction_failed';
        this.lastError = retried.value.error || 'Python extraction returned error status.';
        return retried.value;
      }

      this.lastFailureKind = 'none';
      this.lastError = null;
      return retried.value;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      const statusCode = (err as {statusCode?: number})?.statusCode;
      logStructured('warn', 'python_service_call_failed', {
        url: redactUrl(targetUrl),
        statusCode: statusCode ?? 0,
        failureKind: statusCode === 413 ? 'payload_too_large' : 'extraction_failed',
      });
      this.lastFailureKind = statusCode === 413 ? 'payload_too_large' : 'extraction_failed';
      this.lastError = msg;
      // Only trip the health cache on transport failures, auth errors, or 5xx.
      if (!statusCode || statusCode === 401 || statusCode === 403 || statusCode >= 500) {
        this.healthy = false;
        this.healthStatus = 'unhealthy';
        this.lastHealthCheckTime = Date.now();
      }
      return null;
    }
  }

  mapResponse(json: RawPythonResponse, fallbackUrl: string): PythonExtractResult {
    const metadata = json.metadata && typeof json.metadata === 'object' ? json.metadata : {};
    const reportedHttpStatus =
      typeof metadata.http_status === 'number' && Number.isFinite(metadata.http_status)
        ? metadata.http_status
        : undefined;
    const isSuccess =
      json.status === 'success' && (reportedHttpStatus === undefined || (reportedHttpStatus >= 200 && reportedHttpStatus < 400));

    if (!isSuccess) {
      const errorReason =
        typeof metadata.error === 'string' && metadata.error.trim()
          ? metadata.error.trim()
          : reportedHttpStatus && reportedHttpStatus >= 400
            ? `Upstream error HTTP ${reportedHttpStatus}`
            : typeof json.content === 'string' && json.content.trim()
              ? json.content.trim()
              : `Python extraction status: ${String(json.status || 'unknown')}`;
      return {
        success: false,
        status: 'error',
        engine: json.engine || 'none',
        url: json.url || fallbackUrl,
        title: json.title || '',
        content: '',
        format: json.format || 'markdown',
        metadata,
        latencyMs: typeof json.latency_ms === 'number' ? json.latency_ms : 0,
        ...(reportedHttpStatus !== undefined ? {httpStatus: reportedHttpStatus} : {}),
        error: errorReason,
      };
    }

    return {
      success: true,
      status: 'success',
      engine: json.engine || 'python_service',
      url: json.url || fallbackUrl,
      title: json.title || '',
      content: json.content || '',
      format: json.format || 'markdown',
      metadata,
      latencyMs: typeof json.latency_ms === 'number' ? json.latency_ms : 1,
      ...(reportedHttpStatus !== undefined ? {httpStatus: reportedHttpStatus} : {}),
    };
  }

  convertToLiteExtraction(pyResult: PythonExtractResult, rawHtmlLength?: number): LiteExtraction {
    const trimmed = pyResult.content.trim();
    const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;
    const sentenceMatches = trimmed.match(/[.!?]+(?:\s|$)/g);
    const sentenceCount = wordCount === 0 ? 0 : Math.max(1, sentenceMatches ? sentenceMatches.length : Math.round(wordCount / 15));
    const headingCount = (trimmed.match(/^#{1,6}\s+/gm) || []).length;
    const textToHtmlRatio =
      rawHtmlLength && rawHtmlLength > 0
        ? Math.min(1, Number((trimmed.length / rawHtmlLength).toFixed(4)))
        : wordCount === 0
          ? 0
          : 0.15;

    return {
      title: pyResult.title,
      description: typeof pyResult.metadata.description === 'string' ? pyResult.metadata.description : '',
      author: typeof pyResult.metadata.author === 'string' ? pyResult.metadata.author : null,
      canonicalUrl:
        typeof pyResult.metadata.canonical_url === 'string' ? pyResult.metadata.canonical_url : pyResult.url,
      language: typeof pyResult.metadata.language === 'string' ? pyResult.metadata.language : null,
      markdown: trimmed,
      structuredJson: {
        ...pyResult.metadata,
        title: pyResult.title,
        pythonEngine: pyResult.engine,
        selectedMethod: `python_${pyResult.engine}`,
      },
      wordCount,
      sentenceCount,
      headingCount,
      textToHtmlRatio,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: false,
      emptyResponse: wordCount === 0,
    };
  }
}

export const pythonServiceClient = new PythonServiceClient();
