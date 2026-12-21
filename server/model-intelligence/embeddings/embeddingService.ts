/**
 * OriginZero Model Intelligence — Embedding Orchestration Service.
 *
 * Features:
 *  - Provider-independent adapter injection & runtime reconfiguration
 *  - Content-hash deduplication & reuse across unchanged chunks
 *  - Batch processing with bounded retry & exponential backoff
 *  - Cost tracking & monthly tenant token quota enforcement
 *  - Graceful degradation / transparent fallback when unconfigured
 */
import crypto from 'node:crypto';
import {logStructured} from '../../observability/telemetry.ts';
import type {ChunkEmbeddingRecord, IntelligenceChunk} from '../types/retrievalTypes.ts';
import {createEmbeddingAdapterFromConfig} from './embeddingProviders.ts';
import {loadEmbeddingConfig, type EmbeddingConfig, type EmbeddingProviderAdapter} from './types.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';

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

export class EmbeddingService {
  readonly store: RetrievalStore;
  private config: EmbeddingConfig;
  private adapter: EmbeddingProviderAdapter;

  constructor(options: {
    store: RetrievalStore;
    config?: EmbeddingConfig;
    adapter?: EmbeddingProviderAdapter;
  }) {
    this.store = options.store;
    this.config = options.config ?? loadEmbeddingConfig();
    this.adapter = options.adapter ?? createEmbeddingAdapterFromConfig(this.config);
  }

  setAdapter(adapter: EmbeddingProviderAdapter): void {
    this.adapter = adapter;
  }

  getAdapter(): EmbeddingProviderAdapter {
    return this.adapter;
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
  } {
    return {
      available: this.adapter.isAvailable(),
      provider: this.adapter.providerName,
      modelName: this.adapter.modelName,
      modelVersion: this.adapter.modelVersion,
      dimensions: this.adapter.dimensions,
      monthlyTokenLimit: this.config.monthlyTokenLimit,
      costPer1MTokensUsd: this.config.costPer1MTokensUsd,
    };
  }

  async embedQueryText(text: string, signal?: AbortSignal): Promise<{vector: number[]; tokens: number; costUsd: number} | null> {
    if (!this.adapter.isAvailable()) {
      return null;
    }
    const res = await this.runWithRetries(() => this.adapter.embedBatch([text], signal));
    const vec = res.vectors[0];
    if (!vec) return null;
    return {
      vector: vec,
      tokens: res.totalTokens,
      costUsd: res.estimatedCostUsd,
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
    let totalTokens = 0;
    let estimatedCostUsd = 0;
    let lastError: string | undefined;

    const toCompute: IntelligenceChunk[] = [];
    const now = new Date().toISOString();

    for (const chunk of chunks) {
      // 1. Already has completed embedding for exact (chunkId, modelName, modelVersion)
      const existingForChunk = await this.store.getEmbeddingForChunk(
        tenantId,
        chunk.chunkId,
        this.adapter.modelName,
        this.adapter.modelVersion
      );
      if (existingForChunk && existingForChunk.status === 'completed' && existingForChunk.contentHash === chunk.contentHash) {
        reused++;
        continue;
      }

      // 2. Content hash match in same tenant & model -> reuse vector without external API call!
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
        reused++;
        continue;
      }

      toCompute.push(chunk);
    }

    const batchSize = Math.max(1, this.config.batchSize);
    for (let i = 0; i < toCompute.length; i += batchSize) {
      const batch = toCompute.slice(i, i + batchSize);
      const texts = batch.map((c) => c.contentText);

      try {
        const res = await this.runWithRetries(() => this.adapter.embedBatch(texts, signal));
        const perChunkTokens = Math.max(1, Math.round(res.totalTokens / batch.length));
        const perChunkCost = Number((res.estimatedCostUsd / batch.length).toFixed(8));
        totalTokens += res.totalTokens;
        estimatedCostUsd += res.estimatedCostUsd;

        for (let idx = 0; idx < batch.length; idx++) {
          const ch = batch[idx];
          const vec = res.vectors[idx];
          if (!vec) {
            failed++;
            continue;
          }
          await this.store.upsertChunkEmbedding({
            embeddingId: `emb_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`,
            tenantId,
            chunkId: ch.chunkId,
            contentHash: ch.contentHash,
            provider: this.adapter.providerName,
            modelName: res.modelName,
            modelVersion: res.modelVersion,
            dimensions: res.dimensions,
            vector: vec,
            tokenCount: perChunkTokens,
            estimatedCostUsd: perChunkCost,
            status: 'completed',
            errorCode: null,
            errorMessage: null,
            createdAt: new Date().toISOString(),
          });
          computed++;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Embedding batch failed';
        lastError = message;
        logStructured('warn', 'mi_embedding_batch_failed', {
          tenantId,
          provider: this.adapter.providerName,
          batchCount: batch.length,
          error: message,
        });
        for (const ch of batch) {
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
            errorCode: (err as any)?.code ?? 'EMBEDDING_FAILED',
            errorMessage: message.slice(0, 500),
            createdAt: new Date().toISOString(),
          });
          failed++;
        }
      }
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
      totalTokens,
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(8)),
      durationMs: Math.round(performance.now() - start),
      ...(lastError ? {errorMessage: lastError} : {}),
    };
  }

  private async runWithRetries<T>(fn: () => Promise<T>): Promise<T> {
    let attempt = 0;
    let lastErr: unknown;
    while (attempt <= this.config.maxRetries) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        attempt++;
        if (attempt > this.config.maxRetries) break;
        const backoffMs = Math.min(2000, 150 * Math.pow(2, attempt - 1));
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }
    throw lastErr;
  }
}
