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
  }

  isAvailable(): boolean {
    if (!this.baseUrl) return false;
    if (this.requireApiKey && !this.apiKey) return false;
    return true;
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
          input: texts,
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
        throw Object.assign(
          new Error(`Embedding provider HTTP ${res.status}: ${errBody.slice(0, 200)}`),
          {
            statusCode: 502,
            code: 'EMBEDDING_PROVIDER_ERROR',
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

      const ordered = [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      const vectors = ordered.map((d) => {
        if (!Array.isArray(d.embedding) || d.embedding.length === 0) {
          throw new Error('Empty embedding vector returned by provider.');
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
