/**
 * OriginZero Model Intelligence — Provider-Independent Embedding Adapters.
 *
 * Security & Reliability Guarantees:
 *  - Never transmits document contents unless an explicit provider + endpoint is configured.
 *  - Never produces fake or simulated embeddings.
 *  - Supports OpenAI-compatible APIs, local HTTP embedding runtimes (e.g. Ollama/vLLM/TEI),
 *    and custom programmatic adapters.
 */
import {createPinnedDispatcher, resolveAndPinPublicUrl} from '../../security/ssrf.ts';
import type {EmbeddingConfig, EmbeddingProviderAdapter, EmbeddingVectorResult} from './types.ts';

export class NullEmbeddingProvider implements EmbeddingProviderAdapter {
  readonly providerName = 'none';
  readonly modelName = 'disabled';
  readonly modelVersion = '0';
  readonly dimensions = 0;
  readonly supportsBatch = false;

  isAvailable(): boolean {
    return false;
  }

  async embedBatch(): Promise<EmbeddingVectorResult> {
    throw Object.assign(new Error('No embedding provider configured; keyword-only fallback is active.'), {
      statusCode: 503,
      code: 'EMBEDDING_PROVIDER_UNCONFIGURED',
    });
  }
}

export class OpenAICompatibleEmbeddingAdapter implements EmbeddingProviderAdapter {
  readonly providerName: string;
  readonly modelName: string;
  readonly modelVersion: string;
  readonly dimensions: number;
  readonly supportsBatch: boolean;
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly costPer1MTokensUsd: number;
  private readonly timeoutMs: number;
  private readonly requireApiKey: boolean;

  constructor(opts: {
    providerName?: string;
    baseUrl: string;
    apiKey?: string | null;
    modelName: string;
    modelVersion?: string;
    dimensions: number;
    costPer1MTokensUsd?: number;
    timeoutMs?: number;
    requireApiKey?: boolean;
    supportsBatch?: boolean;
  }) {
    this.providerName = opts.providerName ?? 'openai_compatible';
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey ?? null;
    this.modelName = opts.modelName;
    this.modelVersion = opts.modelVersion ?? '1';
    this.dimensions = opts.dimensions;
    this.costPer1MTokensUsd = opts.costPer1MTokensUsd ?? 0;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.requireApiKey = opts.requireApiKey ?? true;
    this.supportsBatch = opts.supportsBatch ?? true;
  }

  isAvailable(): boolean {
    if (!this.baseUrl) return false;
    if (this.requireApiKey && !this.apiKey) return false;
    return true;
  }

  async embed(text: string, signal?: AbortSignal): Promise<EmbeddingVectorResult> {
    return this.embedBatch([text], signal);
  }

  async embedBatch(texts: string[], signal?: AbortSignal): Promise<EmbeddingVectorResult> {
    if (!this.isAvailable()) {
      throw Object.assign(new Error('Embedding provider credentials or endpoint are incomplete.'), {
        statusCode: 503,
        code: 'EMBEDDING_PROVIDER_UNCONFIGURED',
      });
    }
    if (texts.length === 0) {
      return {
        vectors: [],
        modelName: this.modelName,
        modelVersion: this.modelVersion,
        dimensions: this.dimensions,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
    }

    const endpoint = this.baseUrl.endsWith('/embeddings')
      ? this.baseUrl
      : `${this.baseUrl}/embeddings`;

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), this.timeoutMs);
    const onExternalAbort = () => timeoutController.abort();
    signal?.addEventListener('abort', onExternalAbort);

    let pinnedDispatcher: ReturnType<typeof createPinnedDispatcher> | null = null;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }

      const fetchInit: Record<string, unknown> = {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: this.modelName,
          input: texts.length === 1 && !this.supportsBatch ? texts[0] : texts,
        }),
        signal: timeoutController.signal,
      };

      if (this.providerName !== 'local_http') {
        const pinned = await resolveAndPinPublicUrl(endpoint);
        pinnedDispatcher = createPinnedDispatcher(pinned);
        fetchInit.dispatcher = pinnedDispatcher;
      }

      const res = await fetch(endpoint, fetchInit as RequestInit);

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const retryAfterHeader = res.headers?.get?.('retry-after');
        const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        throw Object.assign(
          new Error(`Embedding provider HTTP ${res.status}: ${errBody.slice(0, 200)}`),
          {
            statusCode: res.status === 429 ? 429 : 502,
            httpStatus: res.status,
            retryable: res.status === 429 || res.status >= 500,
            ...(Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? {retryAfterMs: Math.min(10_000, retryAfterSec * 1000)}
              : {}),
            code: res.status === 429 ? 'EMBEDDING_RATE_LIMITED' : 'EMBEDDING_PROVIDER_ERROR',
          }
        );
      }

      const json = (await res.json()) as {
        data?: Array<{embedding: number[]; index?: number}>;
        usage?: {total_tokens?: number; prompt_tokens?: number};
      };

      if (!Array.isArray(json.data) || json.data.length !== texts.length) {
        throw Object.assign(new Error('Embedding provider returned malformed vector batch.'), {
          statusCode: 502,
          code: 'EMBEDDING_MALFORMED_RESPONSE',
        });
      }

      const dataItems = json.data;
      const orderedSlots: Array<{embedding: number[]; index?: number} | undefined> = new Array(
        texts.length
      );
      const hasExplicitIndices = dataItems.every(
        (d) => typeof d.index === 'number' && Number.isInteger(d.index) && d.index >= 0 && d.index < texts.length
      );
      if (hasExplicitIndices) {
        for (const item of dataItems) {
          orderedSlots[item.index!] = item;
        }
      } else {
        const sorted = [...dataItems].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        for (let i = 0; i < texts.length; i++) {
          orderedSlots[i] = sorted[i];
        }
      }

      const vectors = orderedSlots.map((d) => {
        if (!d || !Array.isArray(d.embedding) || d.embedding.length === 0) {
          throw new Error('Empty or missing embedding vector returned by provider.');
        }
        return d.embedding.map((n) => Number(n));
      });

      const approxTokens = texts.reduce((acc, t) => acc + Math.max(1, Math.ceil(t.length / 4)), 0);
      const totalTokens = Number(json.usage?.total_tokens ?? json.usage?.prompt_tokens ?? approxTokens);
      const estimatedCostUsd = Number(((totalTokens / 1_000_000) * this.costPer1MTokensUsd).toFixed(8));
      const dimensions = vectors[0]?.length ?? this.dimensions;

      return {
        vectors,
        modelName: this.modelName,
        modelVersion: this.modelVersion,
        dimensions,
        totalTokens,
        estimatedCostUsd,
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
      await pinnedDispatcher?.close().catch(() => {});
    }
  }
}

export function createEmbeddingAdapterFromConfig(config: EmbeddingConfig): EmbeddingProviderAdapter {
  if (config.provider === 'openai_compatible') {
    if (!config.baseUrl || !config.apiKey) {
      return new NullEmbeddingProvider();
    }
    return new OpenAICompatibleEmbeddingAdapter({
      providerName: 'openai_compatible',
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      modelName: config.modelName,
      modelVersion: config.modelVersion,
      dimensions: config.dimensions,
      costPer1MTokensUsd: config.costPer1MTokensUsd,
      timeoutMs: config.timeoutMs,
      requireApiKey: true,
    });
  }

  if (config.provider === 'local_http') {
    if (!config.baseUrl) {
      return new NullEmbeddingProvider();
    }
    return new OpenAICompatibleEmbeddingAdapter({
      providerName: 'local_http',
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      modelName: config.modelName,
      modelVersion: config.modelVersion,
      dimensions: config.dimensions,
      costPer1MTokensUsd: 0,
      timeoutMs: config.timeoutMs,
      requireApiKey: false,
    });
  }

  return new NullEmbeddingProvider();
}
