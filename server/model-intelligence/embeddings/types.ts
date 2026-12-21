/**
 * OriginZero Model Intelligence — Embedding Infrastructure Types & Config Loader.
 */

export type EmbeddingProviderKind = 'none' | 'openai_compatible' | 'local_http' | 'custom';

export interface EmbeddingConfig {
  provider: EmbeddingProviderKind;
  baseUrl: string | null;
  apiKey: string | null;
  modelName: string;
  modelVersion: string;
  dimensions: number;
  costPer1MTokensUsd: number;
  monthlyTokenLimit: number;
  batchSize: number;
  timeoutMs: number;
  maxRetries: number;
}

export interface EmbeddingVectorResult {
  vectors: number[][];
  modelName: string;
  modelVersion: string;
  dimensions: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface EmbeddingProviderAdapter {
  readonly providerName: string;
  readonly modelName: string;
  readonly modelVersion: string;
  readonly dimensions: number;
  readonly supportsBatch?: boolean;
  isAvailable(): boolean;
  embed?(text: string, signal?: AbortSignal): Promise<EmbeddingVectorResult>;
  embedBatch(texts: string[], signal?: AbortSignal): Promise<EmbeddingVectorResult>;
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function parseBoundedFloat(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadEmbeddingConfig(env: NodeJS.ProcessEnv = process.env): EmbeddingConfig {
  const rawProvider = (env.ORIGINZERO_EMBEDDING_PROVIDER || '').trim().toLowerCase();
  let provider: EmbeddingProviderKind = 'none';
  if (rawProvider === 'openai_compatible' || rawProvider === 'openai') {
    provider = 'openai_compatible';
  } else if (rawProvider === 'local_http' || rawProvider === 'local') {
    provider = 'local_http';
  }

  return {
    provider,
    baseUrl: env.ORIGINZERO_EMBEDDING_BASE_URL?.trim()?.replace(/\/+$/, '') || null,
    apiKey: env.ORIGINZERO_EMBEDDING_API_KEY?.trim() || null,
    modelName: env.ORIGINZERO_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small',
    modelVersion: env.ORIGINZERO_EMBEDDING_MODEL_VERSION?.trim() || '1',
    dimensions: parseBoundedInt(env.ORIGINZERO_EMBEDDING_DIMENSIONS, 1536, 16, 8192),
    costPer1MTokensUsd: parseBoundedFloat(env.ORIGINZERO_EMBEDDING_COST_PER_1M_TOKENS, 0.02, 0, 100),
    monthlyTokenLimit: parseBoundedInt(env.ORIGINZERO_EMBEDDING_MONTHLY_TOKEN_LIMIT, 5_000_000, 1000, 1_000_000_000),
    batchSize: parseBoundedInt(env.ORIGINZERO_EMBEDDING_BATCH_SIZE, 100, 1, 2048),
    timeoutMs: parseBoundedInt(env.ORIGINZERO_EMBEDDING_TIMEOUT_MS, 15_000, 1000, 120_000),
    maxRetries: parseBoundedInt(env.ORIGINZERO_EMBEDDING_MAX_RETRIES, 3, 0, 5),
  };
}
