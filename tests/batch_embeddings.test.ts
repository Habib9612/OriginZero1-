/**
 * OriginZero Batch Embeddings Tests:
 * 1) 250 chunks -> 3 provider batch calls [100, 100, 50]
 * 2) Strict 1:1 input ordering preserved (including out-of-order OpenAI response indices)
 * 3) Sequential fallback when adapter.supportsBatch === false produces identical vectors
 * 4) 429 rate-limit triggers exponential backoff retry and succeeds
 * 5) Persistent batch failure recursively splits in half to isolate single bad chunk
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {EmbeddingService} from '../server/model-intelligence/embeddings/embeddingService.ts';
import {OpenAICompatibleEmbeddingAdapter} from '../server/model-intelligence/embeddings/embeddingProviders.ts';
import type {
  EmbeddingProviderAdapter,
  EmbeddingVectorResult,
} from '../server/model-intelligence/embeddings/types.ts';
import type {RetrievalStore} from '../server/model-intelligence/retrieval/retrievalStore.ts';

function createStubStore(): RetrievalStore {
  return {
    async getTenantEmbeddingUsage() {
      return {totalTokens: 0, totalCostUsd: 0};
    },
    async getEmbeddingForChunk() {
      return null;
    },
    async findReusableEmbeddingByHash() {
      return null;
    },
    async upsertChunkEmbedding() {},
  } as unknown as RetrievalStore;
}

function deterministicVec(text: string): number[] {
  const num = Number(text.replace(/[^0-9]/g, '')) || text.length;
  return [num, num * 0.1, 1];
}

test('Batch Embeddings: 250 inputs batch into [100, 100, 50] with default batchSize=100 and preserve order', async () => {
  const batchSizes: number[] = [];
  const adapter: EmbeddingProviderAdapter = {
    providerName: 'mock_batch',
    modelName: 'test-embed',
    modelVersion: '1',
    dimensions: 3,
    supportsBatch: true,
    isAvailable: () => true,
    async embedBatch(texts: string[]): Promise<EmbeddingVectorResult> {
      batchSizes.push(texts.length);
      return {
        vectors: texts.map(deterministicVec),
        modelName: 'test-embed',
        modelVersion: '1',
        dimensions: 3,
        totalTokens: texts.length * 4,
        estimatedCostUsd: 0,
      };
    },
  };

  const service = new EmbeddingService({
    store: createStubStore(),
    adapter,
    retryBaseDelayMs: 1,
  });

  assert.strictEqual(service.getBatchSize(), 100);
  const inputs = Array.from({length: 250}, (_, i) => `chunk-${i}`);
  const result = await service.embedBatch(inputs);

  assert.deepStrictEqual(batchSizes, [100, 100, 50]);
  assert.strictEqual(result.succeeded, 250);
  assert.strictEqual(result.failed, 0);
  assert.strictEqual(result.vectors.length, 250);
  for (let i = 0; i < 250; i++) {
    assert.deepStrictEqual(result.vectors[i], deterministicVec(`chunk-${i}`));
  }
});

test('Batch Embeddings: OpenAICompatibleEmbeddingAdapter reorders out-of-order response indices 1:1', async () => {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body) as {input: string[]};
      // Return vectors in reverse order with explicit index field
      const data = parsed.input
        .map((txt, idx) => ({
          index: idx,
          embedding: deterministicVec(txt),
        }))
        .reverse();
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({data, usage: {total_tokens: parsed.input.length * 5}}));
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const adapter = new OpenAICompatibleEmbeddingAdapter({
      providerName: 'local_http',
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      modelName: 'local-embed',
      dimensions: 3,
      requireApiKey: false,
    });
    const out = await adapter.embedBatch(['item-10', 'item-20', 'item-30']);
    assert.deepStrictEqual(out.vectors, [
      deterministicVec('item-10'),
      deterministicVec('item-20'),
      deterministicVec('item-30'),
    ]);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('Batch Embeddings: Transparent sequential fallback when supportsBatch === false', async () => {
  const singleCalls: string[] = [];
  let batchCalls = 0;
  const sequentialAdapter: EmbeddingProviderAdapter = {
    providerName: 'seq_only',
    modelName: 'seq-model',
    modelVersion: '1',
    dimensions: 3,
    supportsBatch: false,
    isAvailable: () => true,
    async embed(text: string): Promise<EmbeddingVectorResult> {
      singleCalls.push(text);
      return {
        vectors: [deterministicVec(text)],
        modelName: 'seq-model',
        modelVersion: '1',
        dimensions: 3,
        totalTokens: 2,
        estimatedCostUsd: 0,
      };
    },
    async embedBatch(): Promise<EmbeddingVectorResult> {
      batchCalls++;
      throw new Error('Should not call embedBatch when supportsBatch === false');
    },
  };

  const service = new EmbeddingService({
    store: createStubStore(),
    adapter: sequentialAdapter,
    retryBaseDelayMs: 1,
  });

  const texts = ['item-1', 'item-2', 'item-3', 'item-4'];
  const res = await service.embedBatch(texts);

  assert.strictEqual(batchCalls, 0);
  assert.deepStrictEqual(singleCalls, texts);
  assert.strictEqual(res.succeeded, 4);
  assert.deepStrictEqual(
    res.vectors,
    texts.map(deterministicVec)
  );
});

test('Batch Embeddings: Retries 429 rate-limit with exponential backoff and succeeds', async () => {
  let attempts = 0;
  const adapter: EmbeddingProviderAdapter = {
    providerName: 'rate_limited',
    modelName: 'test-embed',
    modelVersion: '1',
    dimensions: 3,
    isAvailable: () => true,
    async embedBatch(texts: string[]): Promise<EmbeddingVectorResult> {
      attempts++;
      if (attempts <= 2) {
        throw Object.assign(new Error('HTTP 429 Too Many Requests'), {
          httpStatus: 429,
          statusCode: 429,
          retryable: true,
        });
      }
      return {
        vectors: texts.map(deterministicVec),
        modelName: 'test-embed',
        modelVersion: '1',
        dimensions: 3,
        totalTokens: texts.length,
        estimatedCostUsd: 0,
      };
    },
  };

  const service = new EmbeddingService({
    store: createStubStore(),
    adapter,
    maxRetries: 3,
    retryBaseDelayMs: 2,
  });

  const res = await service.embedBatch(['item-1', 'item-2']);
  assert.strictEqual(attempts, 3);
  assert.strictEqual(res.succeeded, 2);
  assert.strictEqual(res.failed, 0);
});

test('Batch Embeddings: Recursive split isolates a single bad chunk without failing siblings', async () => {
  const seenBatches: string[][] = [];
  const adapter: EmbeddingProviderAdapter = {
    providerName: 'split_isolation',
    modelName: 'test-embed',
    modelVersion: '1',
    dimensions: 3,
    isAvailable: () => true,
    async embedBatch(texts: string[]): Promise<EmbeddingVectorResult> {
      seenBatches.push([...texts]);
      if (texts.includes('item-BAD')) {
        throw Object.assign(new Error('Token length exceeds limit for malformed input'), {
          httpStatus: 400,
          statusCode: 400,
          retryable: false,
        });
      }
      return {
        vectors: texts.map(deterministicVec),
        modelName: 'test-embed',
        modelVersion: '1',
        dimensions: 3,
        totalTokens: texts.length * 2,
        estimatedCostUsd: 0,
      };
    },
  };

  const service = new EmbeddingService({
    store: createStubStore(),
    adapter,
    retryBaseDelayMs: 1,
  });

  const texts = ['item-1', 'item-2', 'item-BAD', 'item-4', 'item-5'];
  const res = await service.embedBatch(texts);

  assert.strictEqual(res.succeeded, 4);
  assert.strictEqual(res.failed, 1);
  assert.deepStrictEqual(res.vectors[0], deterministicVec('item-1'));
  assert.deepStrictEqual(res.vectors[1], deterministicVec('item-2'));
  assert.strictEqual(res.vectors[2], null);
  assert.deepStrictEqual(res.vectors[3], deterministicVec('item-4'));
  assert.deepStrictEqual(res.vectors[4], deterministicVec('item-5'));
  assert.strictEqual(res.errors.length, 1);
  assert.strictEqual(res.errors[0].index, 2);
  assert.ok(seenBatches.length > 1, 'Expected recursive halving calls');
});
