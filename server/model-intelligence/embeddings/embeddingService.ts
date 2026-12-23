/**
 * OriginZero Model Intelligence — Embedding Orchestration Service.
 *
 * Features:
 *  - Provider-independent adapter injection & runtime reconfiguration
 *  - Batch processing (default batchSize=100) with transparent sequential fallback
 *    when provider `supportsBatch === false`
 *  - Strict 1:1 input ordering across batches and recursive half-splits
 *  - Content-hash deduplication & reuse across unchanged chunks
 *  - Rate-limit (429) & transient error retry with exponential backoff, plus
 *    recursive batch halving so one failing chunk never fails its siblings
 *  - Cost tracking & monthly tenant token quota enforcement
 *  - Graceful degradation / transparent fallback when unconfigured
 */
import crypto from 'node:crypto';
import {logStructured} from '../../observability/telemetry.ts';
import type {ChunkEmbeddingRecord, IntelligenceChunk} from '../types/retrievalTypes.ts';
import {createEmbeddingAdapterFromConfig} from './embeddingProviders.ts';
import {loadEmbeddingConfig, type EmbeddingConfig, type EmbeddingProviderAdapter, type EmbeddingVectorResult} from './types.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import type {VectorStoreAdapter, VectorStoreMode} from '../retrieval/vectorStore.ts';

export interface BatchEmbeddingOutcome {
  available: boolean;
  providerName: string;
  modelName: string;
  modelVersion: string;
  totalChunks: number;
  reused: number;
  computed: number;
  failed: number;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  errorMessage?: string;
}

export interface BatchEmbedItemResult {
  index: number;
  vector: number[] | null;
  modelName: string;
  modelVersion: string;
  dimensions: number;
  tokenCount: number;
  estimatedCostUsd: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface BatchEmbedDetailedResult {
  vectors: Array<number[] | null>;
  items: BatchEmbedItemResult[];
  modelName: string;
  modelVersion: string;
  dimensions: number;
  totalTokens: number;
  estimatedCostUsd: number;
  succeeded: number;
  failed: number;
  errors: Array<{index: number; code?: string; message: string}>;
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as {httpStatus?: unknown; statusCode?: unknown; status?: unknown};
  for (const val of [anyErr.httpStatus, anyErr.statusCode, anyErr.status]) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return null;
}

function isRetryableEmbeddingError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const anyErr = err as {retryable?: unknown; code?: unknown; message?: unknown};
  if (anyErr.retryable === false) return false;
  if (anyErr.retryable === true) return true;
  const status = extractHttpStatus(err);
  if (status !== null) {
    return status === 429 || status >= 500;
  }
  const msg = typeof anyErr.message === 'string' ? anyErr.message.toLowerCase() : '';
  if (msg.includes('429') || msg.includes('rate limit') || msg.includes('too many requests')) {
    return true;
  }
  if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('econnreset')) {
    return true;
  }
  return true;
}

export class EmbeddingService {
  readonly store: RetrievalStore;
  private config: EmbeddingConfig;
  private adapter: EmbeddingProviderAdapter;
  private readonly retryBaseDelayMs: number;
  private readonly vectorStore: VectorStoreAdapter | null;
  private readonly vectorStoreMode: VectorStoreMode;
  private readonly vectorDualWrite: boolean;

  constructor(options: {
    store: RetrievalStore;
    config?: EmbeddingConfig;
    adapter?: EmbeddingProviderAdapter;
    batchSize?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    vectorStore?: VectorStoreAdapter | null;
    vectorStoreMode?: VectorStoreMode;
    vectorDualWrite?: boolean;
  }) {
    this.store = options.store;
    const baseConfig = options.config ?? loadEmbeddingConfig();
    this.config = {
      ...baseConfig,
      batchSize:
        options.batchSize !== undefined
          ? Math.max(1, Math.trunc(options.batchSize))
          : options.config
            ? Math.max(1, Math.trunc(options.config.batchSize))
            : Math.max(1, baseConfig.batchSize || 100),
      maxRetries:
        options.maxRetries !== undefined
          ? Math.max(0, Math.trunc(options.maxRetries))
          : baseConfig.maxRetries,
    };
    this.adapter = options.adapter ?? createEmbeddingAdapterFromConfig(this.config);
    this.retryBaseDelayMs = Math.max(0, options.retryBaseDelayMs ?? 150);
    this.vectorStore = options.vectorStore ?? null;
    this.vectorStoreMode = options.vectorStoreMode ?? 'legacy';
    this.vectorDualWrite = Boolean(options.vectorDualWrite);
  }

  private async syncVectorToExternalStore(
    tenantId: string,
    chunkId: string,
    vector: number[]
  ): Promise<void> {
    if (!this.vectorStore || !this.vectorStore.isAvailable()) return;
    const shouldWrite = this.vectorDualWrite || this.vectorStoreMode === 'pgvector';
    if (!shouldWrite) return;
    if (!Array.isArray(vector) || vector.length === 0) return;
    try {
      await this.vectorStore.upsert(tenantId, chunkId, vector);
    } catch (err) {
      logStructured('warn', 'mi_vector_store_write_failed', {
        tenantId,
        chunkId,
        store: this.vectorStore.storeName,
        dualWrite: this.vectorDualWrite,
        error: err instanceof Error ? err.message : 'Unable to upsert vector',
      });
    }
  }

  setAdapter(adapter: EmbeddingProviderAdapter): void {
    this.adapter = adapter;
  }

  getAdapter(): EmbeddingProviderAdapter {
    return this.adapter;
  }

  getBatchSize(): number {
    return Math.max(1, this.config.batchSize);
  }

  isAvailable(): boolean {
    return this.adapter.isAvailable();
  }

  getProviderInfo(): {
    available: boolean;
    provider: string;
    modelName: string;
    modelVersion: string;
    dimensions: number;
    monthlyTokenLimit: number;
    costPer1MTokensUsd: number;
    batchSize: number;
  } {
    return {
      available: this.adapter.isAvailable(),
      provider: this.adapter.providerName,
      modelName: this.adapter.modelName,
      modelVersion: this.adapter.modelVersion,
      dimensions: this.adapter.dimensions,
      monthlyTokenLimit: this.config.monthlyTokenLimit,
      costPer1MTokensUsd: this.config.costPer1MTokensUsd,
      batchSize: this.getBatchSize(),
    };
  }

  async embedQueryText(
    text: string,
    signal?: AbortSignal
  ): Promise<{vector: number[]; tokens: number; costUsd: number} | null> {
    if (!this.adapter.isAvailable()) {
      return null;
    }
    const res = await this.runWithRetries(() => this.callSingleText(text, signal), signal);
    const vec = res.vectors[0];
    if (!vec) return null;
    return {
      vector: vec,
      tokens: res.totalTokens,
      costUsd: res.estimatedCostUsd,
    };
  }

  /**
   * Provider-agnostic batch embedding method preserving strict 1:1 input ordering,
   * transparent sequential fallback when `adapter.supportsBatch === false`, exponential
   * backoff on 429/5xx, and recursive half-split fault isolation.
   */
  async embedBatch(texts: string[], signal?: AbortSignal): Promise<BatchEmbedDetailedResult> {
    if (!this.adapter.isAvailable() || texts.length === 0) {
      return {
        vectors: texts.map(() => null),
        items: texts.map((_, index) => ({
          index,
          vector: null,
          modelName: this.adapter.modelName,
          modelVersion: this.adapter.modelVersion,
          dimensions: this.adapter.dimensions,
          tokenCount: 0,
          estimatedCostUsd: 0,
        })),
        modelName: this.adapter.modelName,
        modelVersion: this.adapter.modelVersion,
        dimensions: this.adapter.dimensions,
        totalTokens: 0,
        estimatedCostUsd: 0,
        succeeded: 0,
        failed: 0,
        errors: [],
      };
    }

    const items: BatchEmbedItemResult[] = new Array(texts.length);
    const batchSize = this.getBatchSize();

    if (this.adapter.supportsBatch === false) {
      for (let i = 0; i < texts.length; i++) {
        await this.embedSliceWithFallback(texts[i], i, items, signal);
      }
    } else {
      for (let start = 0; start < texts.length; start += batchSize) {
        const end = Math.min(texts.length, start + batchSize);
        const slice = texts.slice(start, end);
        await this.runBatchWithRetryAndSplit(slice, start, items, signal);
      }
    }

    let totalTokens = 0;
    let estimatedCostUsd = 0;
    let succeeded = 0;
    let failed = 0;
    let resolvedDimensions = this.adapter.dimensions;
    const errors: Array<{index: number; code?: string; message: string}> = [];

    for (const item of items) {
      totalTokens += item.tokenCount;
      estimatedCostUsd += item.estimatedCostUsd;
      if (item.vector) {
        succeeded++;
        if (item.dimensions > 0) {
          resolvedDimensions = item.dimensions;
        }
      } else {
        failed++;
        errors.push({
          index: item.index,
          code: item.errorCode,
          message: item.errorMessage ?? 'Embedding failed',
        });
      }
    }

    return {
      vectors: items.map((i) => i.vector),
      items,
      modelName: this.adapter.modelName,
      modelVersion: this.adapter.modelVersion,
      dimensions: resolvedDimensions,
      totalTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(8)),
      succeeded,
      failed,
      errors,
    };
  }

  async processChunks(
    tenantId: string,
    chunks: IntelligenceChunk[],
    signal?: AbortSignal
  ): Promise<BatchEmbeddingOutcome> {
    const start = performance.now();
    if (!this.adapter.isAvailable() || chunks.length === 0) {
      return {
        available: this.adapter.isAvailable(),
        providerName: this.adapter.providerName,
        modelName: this.adapter.modelName,
        modelVersion: this.adapter.modelVersion,
        totalChunks: chunks.length,
        reused: 0,
        computed: 0,
        failed: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        durationMs: Math.round(performance.now() - start),
      };
    }

    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const usage = await this.store.getTenantEmbeddingUsage(tenantId, monthStart.toISOString());
    if (usage.totalTokens >= this.config.monthlyTokenLimit) {
      return {
        available: true,
        providerName: this.adapter.providerName,
        modelName: this.adapter.modelName,
        modelVersion: this.adapter.modelVersion,
        totalChunks: chunks.length,
        reused: 0,
        computed: 0,
        failed: chunks.length,
        totalTokens: 0,
        estimatedCostUsd: 0,
        durationMs: Math.round(performance.now() - start),
        errorMessage: 'Monthly embedding token limit exceeded for tenant.',
      };
    }

    let reused = 0;
    let computed = 0;
    let failed = 0;

    const toCompute: IntelligenceChunk[] = [];
    const now = new Date().toISOString();

    for (const chunk of chunks) {
      const existingForChunk = await this.store.getEmbeddingForChunk(
        tenantId,
        chunk.chunkId,
        this.adapter.modelName,
        this.adapter.modelVersion
      );
      if (
        existingForChunk &&
        existingForChunk.status === 'completed' &&
        existingForChunk.contentHash === chunk.contentHash
      ) {
        reused++;
        continue;
      }

      const reusable = await this.store.findReusableEmbeddingByHash(
        tenantId,
        chunk.contentHash,
        this.adapter.modelName,
        this.adapter.modelVersion
      );
      if (reusable && reusable.vector.length > 0) {
        const cloned: ChunkEmbeddingRecord = {
          embeddingId: `emb_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
          tenantId,
          chunkId: chunk.chunkId,
          contentHash: chunk.contentHash,
          provider: reusable.provider,
          modelName: reusable.modelName,
          modelVersion: reusable.modelVersion,
          dimensions: reusable.dimensions,
          vector: reusable.vector,
          tokenCount: 0,
          estimatedCostUsd: 0,
          status: 'completed',
          errorCode: null,
          errorMessage: null,
          createdAt: now,
        };
        await this.store.upsertChunkEmbedding(cloned);
        await this.syncVectorToExternalStore(tenantId, chunk.chunkId, reusable.vector);
        reused++;
        continue;
      }

      toCompute.push(chunk);
    }

    const batchRes = await this.embedBatch(
      toCompute.map((c) => c.contentText),
      signal
    );

    for (let idx = 0; idx < toCompute.length; idx++) {
      const ch = toCompute[idx];
      const item = batchRes.items[idx];
      if (!item || !item.vector) {
        await this.store.upsertChunkEmbedding({
          embeddingId: `emb_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
          tenantId,
          chunkId: ch.chunkId,
          contentHash: ch.contentHash,
          provider: this.adapter.providerName,
          modelName: this.adapter.modelName,
          modelVersion: this.adapter.modelVersion,
          dimensions: this.adapter.dimensions,
          vector: [],
          tokenCount: 0,
          estimatedCostUsd: 0,
          status: 'failed',
          errorCode: item?.errorCode ?? 'EMBEDDING_FAILED',
          errorMessage: (item?.errorMessage ?? 'Embedding failed').slice(0, 500),
          createdAt: new Date().toISOString(),
        });
        failed++;
        continue;
      }

      await this.store.upsertChunkEmbedding({
        embeddingId: `emb_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
        tenantId,
        chunkId: ch.chunkId,
        contentHash: ch.contentHash,
        provider: this.adapter.providerName,
        modelName: item.modelName,
        modelVersion: item.modelVersion,
        dimensions: item.dimensions,
        vector: item.vector,
        tokenCount: item.tokenCount,
        estimatedCostUsd: item.estimatedCostUsd,
        status: 'completed',
        errorCode: null,
        errorMessage: null,
        createdAt: new Date().toISOString(),
      });
      await this.syncVectorToExternalStore(tenantId, ch.chunkId, item.vector);
      computed++;
    }

    if (batchRes.errors.length > 0) {
      logStructured('warn', 'mi_embedding_items_failed', {
        tenantId,
        provider: this.adapter.providerName,
        failedCount: batchRes.failed,
        error: batchRes.errors[0].message,
      });
    }

    return {
      available: true,
      providerName: this.adapter.providerName,
      modelName: this.adapter.modelName,
      modelVersion: this.adapter.modelVersion,
      totalChunks: chunks.length,
      reused,
      computed,
      failed,
      totalTokens: batchRes.totalTokens,
      estimatedCostUsd: batchRes.estimatedCostUsd,
      durationMs: Math.round(performance.now() - start),
      ...(batchRes.errors[0]?.message ? {errorMessage: batchRes.errors[0].message} : {}),
    };
  }

  private async callSingleText(text: string, signal?: AbortSignal): Promise<EmbeddingVectorResult> {
    if (this.adapter.supportsBatch === false && typeof this.adapter.embed === 'function') {
      return this.adapter.embed(text, signal);
    }
    return this.adapter.embedBatch([text], signal);
  }

  private async embedSliceWithFallback(
    text: string,
    targetIndex: number,
    outItems: BatchEmbedItemResult[],
    signal?: AbortSignal
  ): Promise<void> {
    try {
      const res = await this.runWithRetries(() => this.callSingleText(text, signal), signal);
      const vec = res.vectors[0];
      if (!vec) {
        throw new Error('Empty embedding vector returned for chunk.');
      }
      outItems[targetIndex] = {
        index: targetIndex,
        vector: vec,
        modelName: res.modelName,
        modelVersion: res.modelVersion,
        dimensions: res.dimensions || vec.length,
        tokenCount: res.totalTokens,
        estimatedCostUsd: res.estimatedCostUsd,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Embedding failed';
      outItems[targetIndex] = {
        index: targetIndex,
        vector: null,
        modelName: this.adapter.modelName,
        modelVersion: this.adapter.modelVersion,
        dimensions: this.adapter.dimensions,
        tokenCount: 0,
        estimatedCostUsd: 0,
        errorCode: (err as {code?: string})?.code ?? 'EMBEDDING_FAILED',
        errorMessage: message,
      };
    }
  }

  private async runBatchWithRetryAndSplit(
    texts: string[],
    startIndex: number,
    outItems: BatchEmbedItemResult[],
    signal?: AbortSignal
  ): Promise<void> {
    if (texts.length === 0) return;

    try {
      const res = await this.runWithRetries(
        () =>
          texts.length === 1 && typeof this.adapter.embed === 'function' && this.adapter.supportsBatch === false
            ? this.adapter.embed(texts[0], signal)
            : this.adapter.embedBatch(texts, signal),
        signal
      );

      if (!Array.isArray(res.vectors) || res.vectors.length !== texts.length) {
        throw new Error('Embedding provider returned unexpected vector count.');
      }

      const perChunkTokens = Math.max(1, Math.round(res.totalTokens / texts.length));
      const perChunkCost = Number((res.estimatedCostUsd / texts.length).toFixed(8));

      for (let i = 0; i < texts.length; i++) {
        const vec = res.vectors[i];
        const targetIndex = startIndex + i;
        if (!vec || vec.length === 0) {
          outItems[targetIndex] = {
            index: targetIndex,
            vector: null,
            modelName: res.modelName,
            modelVersion: res.modelVersion,
            dimensions: res.dimensions,
            tokenCount: 0,
            estimatedCostUsd: 0,
            errorCode: 'EMBEDDING_EMPTY_VECTOR',
            errorMessage: 'Empty embedding vector returned for item.',
          };
          continue;
        }
        outItems[targetIndex] = {
          index: targetIndex,
          vector: vec,
          modelName: res.modelName,
          modelVersion: res.modelVersion,
          dimensions: res.dimensions || vec.length,
          tokenCount: perChunkTokens,
          estimatedCostUsd: perChunkCost,
        };
      }
      return;
    } catch (err) {
      if (texts.length > 1) {
        const mid = Math.ceil(texts.length / 2);
        await this.runBatchWithRetryAndSplit(texts.slice(0, mid), startIndex, outItems, signal);
        await this.runBatchWithRetryAndSplit(
          texts.slice(mid),
          startIndex + mid,
          outItems,
          signal
        );
        return;
      }

      const message = err instanceof Error ? err.message : 'Embedding batch failed';
      outItems[startIndex] = {
        index: startIndex,
        vector: null,
        modelName: this.adapter.modelName,
        modelVersion: this.adapter.modelVersion,
        dimensions: this.adapter.dimensions,
        tokenCount: 0,
        estimatedCostUsd: 0,
        errorCode: (err as {code?: string})?.code ?? 'EMBEDDING_FAILED',
        errorMessage: message,
      };
    }
  }

  private async runWithRetries<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    let attempt = 0;
    let lastErr: unknown;
    while (attempt <= this.config.maxRetries) {
      if (signal?.aborted) {
        throw new Error('Embedding request aborted.');
      }
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        attempt++;
        if (attempt > this.config.maxRetries || !isRetryableEmbeddingError(err)) {
          break;
        }
        const retryAfterMs =
          typeof (err as {retryAfterMs?: unknown})?.retryAfterMs === 'number'
            ? (err as {retryAfterMs: number}).retryAfterMs
            : null;
        const backoffMs =
          retryAfterMs !== null
            ? Math.min(2000, Math.max(0, retryAfterMs))
            : Math.min(2000, this.retryBaseDelayMs * Math.pow(2, attempt - 1));
        if (backoffMs > 0) {
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }
    }
    throw lastErr;
  }
}
