import {request} from 'undici';
import {loadOriginZeroConfig} from '../config/env.ts';
import {logStructured} from '../observability/telemetry.ts';
import {withRetry} from '../reliability/resilience.ts';
import type {LiteExtraction} from '../layers/lite.ts';

export interface PythonExtractOptions {
  engine?: 'auto' | 'trafilatura' | 'crawl4ai' | 'scrapling';
  outputFormat?: 'markdown' | 'json';
  freshness?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface PythonExtractResult {
  success: boolean;
  engine: string;
  url: string;
  title: string;
  content: string;
  format: string;
  metadata: Record<string, unknown>;
  latencyMs: number;
  error?: string;
}

export class PythonServiceClient {
  private readonly serviceUrl: string;
  private readonly token?: string;
  private readonly enabled: boolean;
  private healthy = true;
  private lastHealthCheckTime = 0;

  constructor() {
    this.serviceUrl = (process.env.PYTHON_SERVICE_URL || '').trim().replace(/\/+$/, '');
    this.token = process.env.PYTHON_SERVICE_TOKEN?.trim();
    this.enabled = process.env.PYTHON_SERVICE_ENABLED !== 'false' && Boolean(this.serviceUrl);
  }

  isConfiguredAndEnabled(): boolean {
    return this.enabled && Boolean(this.serviceUrl);
  }

  async checkHealth(force = false): Promise<boolean> {
    if (!this.isConfiguredAndEnabled()) return false;
    const now = Date.now();
    if (!force && now - this.lastHealthCheckTime < 30_000) {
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
        return false;
      }
      const payload = (await res.body.json().catch(() => null)) as {service?: string; status?: string} | null;
      this.healthy = Boolean(payload && payload.service === 'originzero-python-engine' && payload.status === 'ok');
      return this.healthy;
    } catch {
      this.healthy = false;
      return false;
    }
  }

  async extract(targetUrl: string, options: PythonExtractOptions = {}): Promise<PythonExtractResult | null> {
    if (!this.isConfiguredAndEnabled()) {
      return null;
    }

    const isHealthy = await this.checkHealth();
    if (!isHealthy) {
      return null;
    }

    const timeoutMs = options.timeoutMs ?? 7500;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.token) {
      headers['X-OriginZero-Python-Token'] = this.token;
    }

    const bodyPayload = JSON.stringify({
      url: targetUrl,
      engine: options.engine ?? 'auto',
      output_format: options.outputFormat ?? 'markdown',
      freshness: options.freshness ?? null,
    });

    try {
      const retried = await withRetry(
        async () => {
          const res = await request(`${this.serviceUrl}/v1/extract`, {
            method: 'POST',
            headers,
            body: bodyPayload,
            headersTimeout: timeoutMs,
            bodyTimeout: timeoutMs,
            signal: options.signal,
          });

          if (res.statusCode >= 400) {
            const errText = await res.body.text().catch(() => 'Unknown extraction error');
            throw new Error(`Python extraction service returned HTTP ${res.statusCode}: ${errText}`);
          }

          const json = (await res.body.json()) as {
            status: string;
            engine: string;
            url: string;
            title: string;
            content: string;
            format: string;
            metadata: Record<string, unknown>;
            latency_ms: number;
          };

          return {
            success: true,
            engine: json.engine || 'python_service',
            url: json.url || targetUrl,
            title: json.title || 'Extracted Document',
            content: json.content || '',
            format: json.format || 'markdown',
            metadata: json.metadata || {},
            latencyMs: json.latency_ms || 1,
          };
        },
        {
          maxAttempts: 2,
          baseDelayMs: 200,
          signal: options.signal,
        }
      );

      return retried.value;
    } catch (err) {
      logStructured('warn', 'python_service_call_failed', {
        url: targetUrl,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      this.healthy = false;
      return null;
    }
  }

  convertToLiteExtraction(pyResult: PythonExtractResult): LiteExtraction {
    const wordCount = pyResult.content.split(/\s+/).length;
    return {
      title: pyResult.title,
      description: String(pyResult.metadata.description || ''),
      author: (pyResult.metadata.author as string) || null,
      canonicalUrl: pyResult.url,
      language: null,
      markdown: pyResult.content,
      structuredJson: {
        ...pyResult.metadata,
        pythonEngine: pyResult.engine,
        selectedMethod: `python_${pyResult.engine}`,
      },
      wordCount,
      sentenceCount: Math.max(1, Math.round(wordCount / 15)),
      headingCount: (pyResult.content.match(/^#{1,4}\s+/gm) || []).length + 1,
      textToHtmlRatio: 0.15,
      hasSpaMarkers: false,
      hasChallengeMarkers: false,
      hasJsonLd: false,
      alternateFeedUrl: null,
      isStructuredFeed: false,
    };
  }
}

export const pythonServiceClient = new PythonServiceClient();
