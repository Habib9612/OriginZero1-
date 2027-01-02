import {request} from 'undici';
import {logStructured} from '../observability/telemetry.ts';
import type {LiteExtraction} from '../layers/lite.ts';

export type PythonHealthStatus =
  | 'disabled'
  | 'healthy'
  | 'unhealthy'
  | 'identity_mismatch'
  | 'unknown';

export type PythonFailureKind =
  | 'none'
  | 'disabled'
  | 'auth_unconfigured'
  | 'egress_disabled'
  | 'payload_too_large'
  | 'identity_mismatch'
  | 'auth_failed'
  | 'unavailable'
  | 'extraction_failed'
  | 'timeout';

export interface PythonServiceClientOptions {
  serviceUrl?: string;
  token?: string;
  enabled?: boolean;
  maxHtmlBytes?: number;
}

export interface PythonExtractOptions {
  engine?: 'auto' | 'trafilatura' | 'crawl4ai' | 'scrapling';
  outputFormat?: 'markdown' | 'json';
  freshness?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface PythonExtractResult {
  success: boolean;
  status: 'success' | 'error';
  httpStatus?: number;
  engine: string;
  url: string;
  title: string;
  content: string;
  format: string;
  metadata: Record<string, unknown>;
  latencyMs: number;
  error?: string;
}

export interface PythonClientStatus {
  enabled: boolean;
  configured: boolean;
  serviceUrl: string;
  healthy: boolean;
  healthStatus: PythonHealthStatus;
  lastFailureKind: PythonFailureKind;
  lastError: string | null;
  availableEngines: string[];
  lastHealthCheckTime: number;
}

export interface PythonTrainingCapabilities {
  cuda_available: boolean;
  gpu_count: number;
  gpu_name: string | null;
  vram_bytes: number;
  vram_gb: number;
  dependencies_installed: boolean;
  packages?: Record<string, boolean>;
  max_feasible_model_size: string;
  cpu_only_tiny_models_allowed: boolean;
  note: string;
  active_job_id: string | null;
  queue_depth: number;
}

export interface PythonTrainingJobStatus {
  job_id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  base_model: string;
  method: string;
  record_count?: number;
  step?: number;
  total_steps?: number;
  epoch?: number;
  loss?: number | null;
  progress_pct?: number;
  adapter_path?: string | null;
  metrics?: Record<string, unknown>;
  warning?: string | null;
  error?: string | null;
  updated_at?: string;
}

export interface PythonInferResult {
  job_id: string;
  base_model: string;
  content: string;
  input_tokens: number;
  output_tokens: number;
}

const DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024;

export class PythonServiceClient {
  private readonly serviceUrl: string;
  private readonly token: string;
  private readonly enabled: boolean;
  private readonly maxHtmlBytes: number;
  private healthy = false;
  private healthStatus: PythonHealthStatus;
  private lastFailureKind: PythonFailureKind;
  private lastError: string | null = null;
  private availableEngines: string[] = [];
  private lastHealthCheckTime = 0;

  constructor(options: PythonServiceClientOptions = {}) {
    const rawUrl = options.serviceUrl ?? process.env.PYTHON_SERVICE_URL ?? '';
    const rawToken =
      options.token ??
      process.env.PYTHON_SERVICE_TOKEN ??
      process.env.ORIGINZERO_PYTHON_TOKEN ??
      '';
    const envEnabled = process.env.PYTHON_SERVICE_ENABLED === 'true';

    this.serviceUrl = rawUrl.trim().replace(/\/+$/, '');
    this.token = rawToken.trim();
    this.enabled = options.enabled ?? (envEnabled && Boolean(this.serviceUrl));
    const configuredMax = Number(process.env.PYTHON_MAX_HTML_BYTES);
    this.maxHtmlBytes = Math.max(
      64,
      options.maxHtmlBytes ?? (Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : DEFAULT_MAX_HTML_BYTES)
    );

    if (!this.enabled || !this.serviceUrl) {
      this.healthStatus = 'disabled';
      this.lastFailureKind = 'disabled';
    } else if (!this.token) {
      this.healthStatus = 'unhealthy';
      this.lastFailureKind = 'auth_unconfigured';
      this.lastError = 'PYTHON_SERVICE_TOKEN is required when Python extraction service is enabled.';
    } else {
      this.healthStatus = 'unknown';
      this.lastFailureKind = 'none';
      this.healthy = true;
    }
  }

  isConfiguredAndEnabled(): boolean {
    return this.enabled && Boolean(this.serviceUrl) && Boolean(this.token);
  }

  getStatus(): PythonClientStatus {
    return {
      enabled: this.enabled,
      configured: this.isConfiguredAndEnabled(),
      serviceUrl: this.serviceUrl,
      healthy: this.healthy,
      healthStatus: this.healthStatus,
      lastFailureKind: this.lastFailureKind,
      lastError: this.lastError,
      availableEngines: [...this.availableEngines],
      lastHealthCheckTime: this.lastHealthCheckTime,
    };
  }

  async checkHealth(force = false): Promise<boolean> {
    if (!this.enabled || !this.serviceUrl) {
      this.healthy = false;
      this.healthStatus = 'disabled';
      this.lastFailureKind = 'disabled';
      return false;
    }
    if (!this.token) {
      this.healthy = false;
      this.healthStatus = 'unhealthy';
      this.lastFailureKind = 'auth_unconfigured';
      return false;
    }

    const now = Date.now();
    if (!force && this.lastHealthCheckTime > 0 && now - this.lastHealthCheckTime < 30_000) {
      return this.healthy;
    }

    this.lastHealthCheckTime = now;
    try {
      const res = await request(`${this.serviceUrl}/health`, {
        method: 'GET',
        headers: {'X-OriginZero-Python-Token': this.token},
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

      const payload = (await res.body.json().catch(() => null)) as {
        service?: string;
        status?: string;
        engines?: unknown;
      } | null;

      if (!payload || payload.service !== 'originzero-python-engine' || payload.status !== 'ok') {
        this.healthy = false;
        this.healthStatus = 'identity_mismatch';
        this.lastFailureKind = 'identity_mismatch';
        this.lastError = 'Target port did not report originzero-python-engine service identity.';
        this.availableEngines = [];
        return false;
      }

      this.healthy = true;
      this.healthStatus = 'healthy';
      this.lastFailureKind = 'none';
      this.lastError = null;
      this.availableEngines = Array.isArray(payload.engines)
        ? payload.engines.filter((e): e is string => typeof e === 'string')
        : [];
      return true;
    } catch (err) {
      this.healthy = false;
      this.healthStatus = 'unhealthy';
      this.lastFailureKind = 'unavailable';
      this.lastError = err instanceof Error ? err.message : 'Python health check unreachable';
      return false;
    }
  }

  private assertConfigured(): void {
    if (!this.isConfiguredAndEnabled()) {
      throw new Error('Python sidecar is not enabled or missing PYTHON_SERVICE_URL / PYTHON_SERVICE_TOKEN.');
    }
  }

  private async sidecarJsonRequest<T>(
    method: 'GET' | 'POST',
    routePath: string,
    body?: Record<string, unknown>,
    timeoutMs = 15_000
  ): Promise<T> {
    this.assertConfigured();
    const res = await request(`${this.serviceUrl}${routePath}`, {
      method,
      headers: {
        'X-OriginZero-Python-Token': this.token,
        ...(body ? {'Content-Type': 'application/json'} : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
      signal: AbortSignal.timeout(timeoutMs),
    });

    const rawText = await res.body.text().catch(() => '');
    if (res.statusCode >= 400) {
      let detail = `Sidecar returned HTTP ${res.statusCode}`;
      try {
        const parsed = JSON.parse(rawText) as {detail?: string; error?: string};
        if (parsed.detail) detail = parsed.detail;
        else if (parsed.error) detail = parsed.error;
      } catch {
        if (rawText) detail = rawText.slice(0, 240);
      }
      const err = new Error(detail) as Error & {statusCode?: number};
      err.statusCode = res.statusCode;
      throw err;
    }

    return JSON.parse(rawText) as T;
  }

  async getTrainingCapabilities(timeoutMs = 5_000): Promise<PythonTrainingCapabilities> {
    return this.sidecarJsonRequest<PythonTrainingCapabilities>('GET', '/train/capabilities', undefined, timeoutMs);
  }

  async startLoraTraining(input: {
    jobId: string;
    datasetJsonl: string;
    baseModel: string;
    hyperparams?: Record<string, unknown>;
  }): Promise<PythonTrainingJobStatus> {
    return this.sidecarJsonRequest<PythonTrainingJobStatus>(
      'POST',
      '/train',
      {
        job_id: input.jobId,
        dataset_jsonl: input.datasetJsonl,
        base_model: input.baseModel,
        method: 'lora',
        hyperparams: input.hyperparams ?? {},
      },
      30_000
    );
  }

  async getTrainingJobStatus(jobId: string): Promise<PythonTrainingJobStatus> {
    return this.sidecarJsonRequest<PythonTrainingJobStatus>(
      'GET',
      `/train/${encodeURIComponent(jobId)}`,
      undefined,
      10_000
    );
  }

  async cancelLoraTraining(jobId: string): Promise<PythonTrainingJobStatus> {
    return this.sidecarJsonRequest<PythonTrainingJobStatus>(
      'POST',
      `/train/${encodeURIComponent(jobId)}/cancel`,
      {},
      10_000
    );
  }

  async inferLoraAdapter(input: {
    jobId: string;
    prompt: string;
    maxNewTokens?: number;
    temperature?: number;
    timeoutMs?: number;
  }): Promise<PythonInferResult> {
    return this.sidecarJsonRequest<PythonInferResult>(
      'POST',
      '/infer',
      {
        job_id: input.jobId,
        prompt: input.prompt,
        max_new_tokens: input.maxNewTokens ?? 256,
        temperature: input.temperature ?? 0.2,
      },
      input.timeoutMs ?? 60_000
    );
  }

  /**
   * Direct URL extraction from Python is permanently disabled so Node.js remains the
   * sole DNS-pinned, SSRF-validated outbound HTTP egress plane.
   */
  async extract(_targetUrl: string, _options: PythonExtractOptions = {}): Promise<PythonExtractResult | null> {
    this.lastFailureKind = 'egress_disabled';
    this.lastError = 'Direct URL fetching is disabled in Python; submit Node-fetched HTML via extractHtml().';
    return null;
  }

  /**
   * Pure offline HTML extraction via POST /v1/extract-html.
   */
  async extractHtml(
    html: string,
    targetUrl: string,
    options: PythonExtractOptions = {}
  ): Promise<PythonExtractResult | null> {
    if (!this.isConfiguredAndEnabled()) {
      return null;
    }

    const htmlBytes = Buffer.byteLength(html || '', 'utf8');
    const maxBytes = options.maxBytes ?? this.maxHtmlBytes;
    if (htmlBytes > maxBytes) {
      this.lastFailureKind = 'payload_too_large';
      this.lastError = `HTML payload (${htmlBytes} bytes) exceeds IPC cap (${maxBytes} bytes).`;
      return null;
    }

    const isHealthy = await this.checkHealth();
    if (!isHealthy) {
      return null;
    }

    const timeoutMs = options.timeoutMs ?? 2500;
    const bodyPayload = JSON.stringify({
      url: targetUrl,
      html,
      engine: options.engine ?? 'trafilatura',
      output_format: options.outputFormat ?? 'markdown',
    });

    try {
      const combinedSignal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);

      const res = await request(`${this.serviceUrl}/v1/extract-html`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OriginZero-Python-Token': this.token,
        },
        body: bodyPayload,
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        signal: combinedSignal,
      });

      if (res.statusCode === 401 || res.statusCode === 403) {
        await res.body.dump().catch(() => {});
        this.healthy = false;
        this.healthStatus = 'unhealthy';
        this.lastFailureKind = 'auth_failed';
        this.lastError = `Python service rejected credentials (HTTP ${res.statusCode}).`;
        return null;
      }

      if (res.statusCode === 413) {
        await res.body.dump().catch(() => {});
        this.lastFailureKind = 'payload_too_large';
        this.lastError = 'Python service rejected oversized HTML payload (HTTP 413).';
        return null;
      }

      if (res.statusCode >= 400) {
        const errText = await res.body.text().catch(() => 'Extraction failed');
        this.lastFailureKind = 'extraction_failed';
        this.lastError = `Python extraction failed with HTTP ${res.statusCode}: ${errText.slice(0, 160)}`;
        return null;
      }

      const json = (await res.body.json()) as {
        status?: string;
        engine?: string;
        url?: string;
        title?: string;
        content?: string;
        format?: string;
        metadata?: Record<string, unknown>;
        latency_ms?: number;
      };

      const meta = json.metadata && typeof json.metadata === 'object' ? json.metadata : {};
      const status = json.status === 'error' ? 'error' : 'success';

      if (status === 'error') {
        const mappedHttpStatus = typeof meta.http_status === 'number' ? meta.http_status : undefined;
        const errCode = typeof meta.error === 'string' ? meta.error : json.content || 'Extraction returned error status';
        this.lastFailureKind = 'none';
        this.lastError = null;
        return {
          success: false,
          status: 'error',
          ...(mappedHttpStatus !== undefined ? {httpStatus: mappedHttpStatus} : {}),
          engine: json.engine || options.engine || 'trafilatura',
          url: json.url || targetUrl,
          title: json.title || '',
          content: '',
          format: json.format || 'markdown',
          metadata: meta,
          latencyMs: json.latency_ms || 1,
          error: errCode,
        };
      }

      this.healthy = true;
      this.healthStatus = 'healthy';
      this.lastFailureKind = 'none';
      this.lastError = null;

      return {
        success: true,
        status: 'success',
        engine: json.engine || options.engine || 'trafilatura',
        url: json.url || targetUrl,
        title: json.title || 'Extracted Document',
        content: json.content || '',
        format: json.format || 'markdown',
        metadata: meta,
        latencyMs: json.latency_ms || 1,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Python extraction error';
      const isTimeout = /timeout|abort/i.test(message) || (err instanceof Error && err.name === 'TimeoutError');
      if (isTimeout) {
        this.lastFailureKind = 'timeout';
      } else {
        this.healthy = false;
        this.healthStatus = 'unhealthy';
        this.lastFailureKind = 'unavailable';
      }
      this.lastError = message;
      logStructured('warn', 'python_service_call_failed', {
        url: targetUrl,
        error: message,
      });
      return null;
    }
  }

  convertToLiteExtraction(pyResult: PythonExtractResult, rawHtmlBytes?: number): LiteExtraction {
    const trimmed = pyResult.success ? (pyResult.content || '').trim() : '';
    const isEmpty = !pyResult.success || trimmed.length === 0;
    const wordCount = isEmpty ? 0 : trimmed.split(/\s+/).length;
    const headingMatches = isEmpty ? 0 : (trimmed.match(/^#{1,4}\s+/gm) || []).length;
    const headingCount = isEmpty ? 0 : Math.max(1, headingMatches);
    const sentenceMatches = trimmed.match(/[^.!?]+[.!?]+(\s|$)/g);
    const sentenceCount = isEmpty
      ? 0
      : sentenceMatches
        ? sentenceMatches.length
        : Math.max(1, Math.round(wordCount / 15));
    const language = typeof pyResult.metadata.language === 'string' ? pyResult.metadata.language : null;
    const description = typeof pyResult.metadata.description === 'string' ? pyResult.metadata.description : '';
    const author = typeof pyResult.metadata.author === 'string' ? pyResult.metadata.author : null;
    const textBytes = Buffer.byteLength(trimmed, 'utf8');
    const ratioDenominator = Math.max(1, rawHtmlBytes ?? Math.max(textBytes, 1));
    const textToHtmlRatio = isEmpty ? 0 : Number((textBytes / ratioDenominator).toFixed(3));

    return {
      title: pyResult.title || (isEmpty ? 'Empty Response' : 'Extracted Document'),
      description,
      author,
      canonicalUrl: pyResult.url,
      language,
      markdown: isEmpty ? '' : trimmed,
      structuredJson: {
        ...pyResult.metadata,
        pythonEngine: pyResult.engine,
        selectedMethod: `python_${pyResult.engine}`,
        ...(isEmpty ? {emptyResponse: true} : {}),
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
      ...(rawHtmlBytes !== undefined ? {rawHtmlBytes} : {}),
      emptyResponse: isEmpty,
      extractionFallback: 'none',
    };
  }
}

export const pythonServiceClient = new PythonServiceClient();
