/**
 * OriginZero pgvector Retrieval Adapter & Migration Tests:
 * (a) Upsert/search round-trip against a mocked pg client verifying tenant_id filter in SQL
 * (b) Fallback to legacy when pgvector extension is missing or SQLite driver is active
 * (c) Dual-write writes embeddings to BOTH legacy and pgvector stores
 * (d) tenant_id appears in every generated SQL query on PgVectorStore
 * (e) Migration 018_pgvector is registered and reversible
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {closeDatabase, initializeDatabase} from '../server/db/index.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {RawVaultService} from '../server/model-intelligence/vault/vaultService.ts';
import {LocalFilesystemBlobAdapter} from '../server/model-intelligence/vault/storageAdapter.ts';
import {loadRawVaultConfig} from '../server/model-intelligence/vault/types.ts';
import {ExtractionService} from '../server/model-intelligence/extraction/extractionService.ts';
import {RetrievalStore} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {EmbeddingService} from '../server/model-intelligence/embeddings/embeddingService.ts';
import {SemanticRetriever} from '../server/model-intelligence/retrieval/semanticRetriever.ts';
import {
  PgVectorStore,
  isVectorDualWriteEnabled,
  parseVectorStoreMode,
  resolveVectorStoreStack,
  type PgQueryFn,
} from '../server/model-intelligence/retrieval/vectorStore.ts';
import type {EmbeddingProviderAdapter} from '../server/model-intelligence/embeddings/types.ts';
import type {IntelligenceChunk} from '../server/model-intelligence/types/retrievalTypes.ts';
import type {TenantContext} from '../server/types.ts';

function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 1;
  return 1 - dot / denom;
}

function parseVectorLiteral(raw: unknown): number[] {
  const s = String(raw ?? '').trim().replace(/^\[|\]$/g, '');
  if (!s) return [];
  return s.split(',').map((n) => Number(n));
}

function createMockPgVectorBackend(extensionPresent = true) {
  const queries: Array<{sql: string; params: unknown[]}> = [];
  const rows: Array<{id: string; tenantId: string; chunkId: string; embedding: number[]; createdAt: string}> = [];

  const queryFn: PgQueryFn = async (sql, params = []) => {
    queries.push({sql, params});

    if (/pg_extension/i.test(sql)) {
      return {rows: extensionPresent ? [{ok: 1}] : []};
    }

    if (/INSERT INTO embedding_vectors/i.test(sql)) {
      const [id, tenantId, chunkId, vecRaw, createdAt] = params;
      const embedding = parseVectorLiteral(vecRaw);
      const existing = rows.find((r) => r.tenantId === String(tenantId) && r.chunkId === String(chunkId));
      if (existing) {
        existing.embedding = embedding;
        existing.createdAt = String(createdAt);
      } else {
        rows.push({
          id: String(id),
          tenantId: String(tenantId),
          chunkId: String(chunkId),
          embedding,
          createdAt: String(createdAt),
        });
      }
      return {rows: []};
    }

    if (/FROM embedding_vectors/i.test(sql)) {
      const [tenantId, queryVecRaw, topKRaw] = params;
      const queryVec = parseVectorLiteral(queryVecRaw);
      const topK = Number(topKRaw ?? 10);
      const matched = rows
        .filter((r) => r.tenantId === String(tenantId))
        .map((r) => {
          const distance = cosineDistance(queryVec, r.embedding);
          return {chunk_id: r.chunkId, distance, score: 1 - distance};
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, topK);
      return {rows: matched};
    }

    throw new Error(`Unexpected SQL in mock pg backend: ${sql}`);
  };

  return {queryFn, queries, rows};
}

test('PgVectorStore: upsert/search round-trip isolates tenants and includes tenant_id in every data query', async () => {
  const mock = createMockPgVectorBackend(true);
  const store = new PgVectorStore({
    queryFn: mock.queryFn,
    driverOverride: 'postgres',
    dimensions: 3,
  });

  const avail = await store.checkAvailability();
  assert.equal(avail.available, true);
  assert.equal(store.isAvailable(), true);

  await store.upsert('tenant_alpha', 'chk_1', [1, 0, 0]);
  await store.upsert('tenant_alpha', 'chk_2', [0, 1, 0]);
  await store.upsert('tenant_beta', 'chk_secret', [1, 0, 0]);

  // Update existing chunk for tenant_alpha via upsert
  await store.upsert('tenant_alpha', 'chk_2', [0.8, 0.2, 0]);

  const alphaHits = await store.search('tenant_alpha', [1, 0, 0], 5);
  assert.equal(alphaHits.length, 2);
  assert.equal(alphaHits[0].chunkId, 'chk_1');
  assert.equal(alphaHits[1].chunkId, 'chk_2');
  assert.ok(!alphaHits.some((h) => h.chunkId === 'chk_secret'), 'Must never leak tenant_beta vectors');

  const betaHits = await store.search('tenant_beta', [1, 0, 0], 5);
  assert.deepEqual(
    betaHits.map((h) => h.chunkId),
    ['chk_secret']
  );

  // Every generated embedding_vectors SQL query must enforce tenant_id filtering
  const dataQueries = mock.queries.filter((q) => /embedding_vectors/i.test(q.sql));
  assert.ok(dataQueries.length >= 6);
  for (const q of dataQueries) {
    assert.match(q.sql, /tenant_id/i, `Expected tenant_id in SQL: ${q.sql}`);
    assert.doesNotMatch(q.sql, /tenant_alpha|tenant_beta|chk_secret/, 'Parameters must not be interpolated');
  }
});

test('PgVectorStore: gracefully falls back when vector extension is missing or SQLite driver is active', async () => {
  const missingExtMock = createMockPgVectorBackend(false);
  const missingExtStore = new PgVectorStore({
    queryFn: missingExtMock.queryFn,
    driverOverride: 'postgres',
    dimensions: 3,
  });
  const extCheck = await missingExtStore.checkAvailability();
  assert.equal(extCheck.available, false);
  assert.equal(missingExtStore.isAvailable(), false);
  assert.match(missingExtStore.getFallbackReason() ?? '', /vector/i);

  const sqliteStore = new PgVectorStore({
    driverOverride: 'sqlite',
    dimensions: 3,
  });
  const sqliteCheck = await sqliteStore.checkAvailability();
  assert.equal(sqliteCheck.available, false);
  assert.equal(sqliteStore.isAvailable(), false);
  assert.match(sqliteStore.getFallbackReason() ?? '', /SQLite/i);

  const stack = resolveVectorStoreStack({
    env: {ORIGINZERO_VECTOR_STORE: 'pgvector', ORIGINZERO_VECTOR_DUAL_WRITE: 'false'},
    pgVectorStore: sqliteStore,
  });
  assert.equal(stack.modeRequested, 'pgvector');
  assert.equal(stack.activeStoreName, 'legacy');
  assert.equal(stack.fallbackActive, true);

  assert.equal(parseVectorStoreMode({}), 'legacy');
  assert.equal(parseVectorStoreMode({ORIGINZERO_VECTOR_STORE: 'pgvector'}), 'pgvector');
  assert.equal(isVectorDualWriteEnabled({}), false);
  assert.equal(isVectorDualWriteEnabled({ORIGINZERO_VECTOR_DUAL_WRITE: 'true'}), true);
});

test('EmbeddingService dual-write persists to both legacy store and PgVectorStore, and SemanticRetriever reads via pgvector', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-pgvec-dual-'));
  const prevSqlitePath = process.env.ORIGINZERO_SQLITE_PATH;
  const prevDriver = process.env.ORIGINZERO_DATABASE_DRIVER;
  process.env.ORIGINZERO_SQLITE_PATH = path.join(tmpDir, 'test.sqlite');
  process.env.ORIGINZERO_DATABASE_DRIVER = 'sqlite';

  try {
    await initializeDatabase(process.env);
    const vaultConfig = {
      ...loadRawVaultConfig({}),
      localRootDir: path.join(tmpDir, 'vault'),
      spoolDir: path.join(tmpDir, 'vault', '.spool'),
    };
    const vaultService = new RawVaultService({
      config: vaultConfig,
      storage: new LocalFilesystemBlobAdapter(vaultConfig.localRootDir),
    });
    const extractionService = new ExtractionService({vaultService});
    const retrievalStore = new RetrievalStore();

    const runSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const tenant: TenantContext = {
      tenantId: `org_pgvec_test_${runSuffix}`,
      orgId: `org_pgvec_test_${runSuffix}`,
      label: 'PgVec Tenant',
      concurrencyLimit: 4,
      authMode: 'api_key',
    };
    const uploaded = await vaultService.ingestStream({
      tenant,
      projectId: null,
      filename: 'handbook.txt',
      declaredMimeType: 'text/plain',
      stream: Readable.from([
        Buffer.from('Alpha deployment playbook for OriginZero pgvector retrieval.'),
      ]),
    });
    const extracted = await extractionService.extractArtifact({
      tenant,
      artifactId: uploaded.artifact.artifactId,
    });

    const chunk: IntelligenceChunk = {
      chunkId: `chk_dual_${runSuffix}`,
      tenantId: tenant.tenantId,
      projectId: null,
      artifactId: uploaded.artifact.artifactId,
      artifactVersionId: extracted.extraction.artifactVersionId,
      extractionId: extracted.extraction.extractionId,
      documentVersion: 1,
      parentChunkId: null,
      chunkType: 'paragraph',
      chunkIndex: 0,
      sectionHeading: 'Overview',
      headingPath: ['Overview'],
      contentText: 'Alpha deployment playbook for OriginZero pgvector retrieval.',
      contentJson: {},
      sourceBlockIds: [],
      pageNumbers: [1],
      crossReferences: [],
      metadata: {},
      contentHash: `hash_dual_${runSuffix}`,
      sourceConfidence: 1,
      isActive: true,
      artifactCreatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    await retrievalStore.upsertChunksForExtraction({
      tenantId: tenant.tenantId,
      artifactId: uploaded.artifact.artifactId,
      extractionId: extracted.extraction.extractionId,
      activateLatest: true,
      chunks: [chunk],
    });

    const fakeAdapter: EmbeddingProviderAdapter = {
      providerName: 'test-fake',
      modelName: 'fake-embed',
      modelVersion: 'v1',
      dimensions: 3,
      supportsBatch: true,
      isAvailable: () => true,
      async embed() {
        return {
          vectors: [[0.9, 0.1, 0]],
          modelName: 'fake-embed',
          modelVersion: 'v1',
          dimensions: 3,
          totalTokens: 8,
          estimatedCostUsd: 0.0001,
        };
      },
      async embedBatch(texts: string[]) {
        return {
          vectors: texts.map(() => [0.9, 0.1, 0]),
          modelName: 'fake-embed',
          modelVersion: 'v1',
          dimensions: 3,
          totalTokens: texts.length * 8,
          estimatedCostUsd: texts.length * 0.0001,
        };
      },
    };

    const pgMock = createMockPgVectorBackend(true);
    const pgVectorStore = new PgVectorStore({
      queryFn: pgMock.queryFn,
      driverOverride: 'postgres',
      dimensions: 3,
      assumeAvailable: true,
    });

    const embeddingService = new EmbeddingService({
      store: retrievalStore,
      adapter: fakeAdapter,
      vectorStore: pgVectorStore,
      vectorStoreMode: 'legacy',
      vectorDualWrite: true,
    });

    const outcome = await embeddingService.processChunks(tenant.tenantId, [chunk]);
    assert.equal(outcome.computed, 1);

    // 1) Legacy SQLite store received the embedding
    const legacyRow = await retrievalStore.getEmbeddingForChunk(
      tenant.tenantId,
      chunk.chunkId,
      'fake-embed',
      'v1'
    );
    assert.ok(legacyRow && legacyRow.status === 'completed');
    assert.deepEqual(legacyRow.vector, [0.9, 0.1, 0]);

    // 2) PgVectorStore ALSO received the embedding via dual-write
    assert.equal(pgMock.rows.length, 1);
    assert.equal(pgMock.rows[0].tenantId, tenant.tenantId);
    assert.equal(pgMock.rows[0].chunkId, chunk.chunkId);
    assert.deepEqual(pgMock.rows[0].embedding, [0.9, 0.1, 0]);

    // 3) SemanticRetriever in pgvector mode reads from PgVectorStore and hydrates tenant-scoped metadata
    const retriever = new SemanticRetriever(retrievalStore, embeddingService, {
      vectorStore: pgVectorStore,
      vectorStoreMode: 'pgvector',
    });
    const searchRes = await retriever.search({
      tenantId: tenant.tenantId,
      query: 'pgvector playbook',
      limit: 5,
    });
    assert.equal(searchRes.available, true);
    assert.equal(searchRes.results.length, 1);
    assert.equal(searchRes.results[0].chunk.chunkId, chunk.chunkId);
    assert.ok(searchRes.results[0].score > 0.99);
    assert.ok(pgMock.queries.some((q) => /SELECT chunk_id/i.test(q.sql) && /WHERE tenant_id = \$1/i.test(q.sql)));
  } finally {
    await closeDatabase().catch(() => {});
    if (prevSqlitePath === undefined) {
      delete process.env.ORIGINZERO_SQLITE_PATH;
    } else {
      process.env.ORIGINZERO_SQLITE_PATH = prevSqlitePath;
    }
    if (prevDriver === undefined) {
      delete process.env.ORIGINZERO_DATABASE_DRIVER;
    } else {
      process.env.ORIGINZERO_DATABASE_DRIVER = prevDriver;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('migration 018_pgvector is registered with guarded extension creation and reversible down SQL', () => {
  const migrations = getDefaultPostgresMigrations();
  const mig = migrations.find((m) => m.version === 18);
  assert.ok(mig, 'Expected migration version 18 to be registered');
  assert.equal(mig.name, '018_pgvector');
  assert.match(mig.sql, /pg_available_extensions/);
  assert.match(mig.sql, /CREATE EXTENSION IF NOT EXISTS vector/i);
  assert.match(mig.sql, /CREATE TABLE IF NOT EXISTS embedding_vectors/i);
  assert.match(mig.sql, /vector_cosine_ops/i);
  assert.match(mig.sql, /UNIQUE \(tenant_id, chunk_id\)/i);
  assert.ok(mig.downSql && /DROP TABLE IF EXISTS embedding_vectors/i.test(mig.downSql));
});
