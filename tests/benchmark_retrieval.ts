/**
 * OriginZero Model Intelligence — Synthetic Retrieval Benchmark (SQLite FTS5 Dev Engine).
 *
 * Benchmarks 1,000 and 10,000 indexed chunks in an isolated SQLite database
 * measuring indexing throughput, FTS5 + explainable BM25 latency, memory delta,
 * and auth-scoped cache latency.
 */
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {applySqliteRetrievalSchema, RetrievalStore} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {normalizeQuery} from '../server/model-intelligence/retrieval/queryNormalizer.ts';
import {scoreDocumentsBm25} from '../server/model-intelligence/retrieval/bm25Search.ts';
import {RetrievalCache} from '../server/model-intelligence/retrieval/retrievalCache.ts';

const VOCAB = [
  'revenue', 'margin', 'ebitda', 'forecast', 'enterprise', 'tenant', 'security',
  'encryption', 'governance', 'redaction', 'policy', 'compliance', 'audit',
  'liability', 'indemnity', 'termination', 'sla', 'uptime', 'latency', 'postgres',
  'sqlite', 'vector', 'embedding', 'hybrid', 'ranking', 'cache', 'contract',
  'onboarding', 'billing', 'quota', 'token', 'deployment', 'cluster', 'failover',
];

function buildText(idx: number): string {
  const words: string[] = [];
  for (let w = 0; w < 24; w++) {
    words.push(VOCAB[(idx * 7 + w * 13) % VOCAB.length]);
  }
  return `Document chunk ${idx}. ${words.join(' ')}.`;
}

async function runTier(chunkCount: number) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = OFF;');
  applySqliteRetrievalSchema(db);

  const store = new RetrievalStore({sqlite: db});
  const now = new Date().toISOString();
  const tenantId = 'ten_bench';
  const artId = 'art_bench';
  const verId = 'ver_bench';
  const extId = 'ext_bench';
  const sha = crypto.createHash('sha256').update(String(chunkCount)).digest('hex');

  db.prepare(
    `INSERT INTO mi_raw_artifacts (
      artifact_id, tenant_id, source_type, original_filename, sanitized_filename,
      file_extension, file_category, mime_type, byte_size, latest_version_number, latest_version_id,
      latest_sha256, status, metadata_json, created_at, updated_at
    ) VALUES (?, ?, 'upload', 'corpus.md', 'corpus.md', 'md', 'document', 'text/markdown', 1024, 1, ?, ?, 'active', '{}', ?, ?)`
  ).run(artId, tenantId, verId, sha, now, now);

  db.prepare(
    `INSERT INTO mi_artifact_versions (
      version_id, artifact_id, tenant_id, version_number, sha256, original_filename,
      mime_type, byte_size, storage_driver, storage_key, deduplicated, source_type, created_at
    ) VALUES (?, ?, ?, 1, ?, 'corpus.md', 'text/markdown', 1024, 'local_fs', 'bench/key', 0, 'upload', ?)`
  ).run(verId, artId, tenantId, sha, now);

  db.prepare(
    `INSERT INTO mi_extractions (
      extraction_id, tenant_id, artifact_id, artifact_version_id, source_sha256,
      parser_name, parser_version, extraction_version, status, document_metadata, block_count, created_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, 'bench', '1.0', 1, 'extracted', '{}', ?, ?, ?)`
  ).run(extId, tenantId, artId, verId, sha, chunkCount, now, now);

  const rssBefore = process.memoryUsage().rss;
  const idxStart = performance.now();

  db.exec('BEGIN IMMEDIATE');
  const insChunk = db.prepare(
    `INSERT INTO mi_chunks (
      chunk_id, tenant_id, project_id, artifact_id, artifact_version_id, extraction_id,
      document_version, parent_chunk_id, chunk_type, chunk_index, section_heading, heading_path_json,
      content_text, content_json, source_block_ids_json, page_numbers_json, cross_references_json,
      metadata_json, content_hash, source_confidence, is_active, artifact_created_at, created_at
    ) VALUES (?, ?, NULL, ?, ?, ?, 1, NULL, 'paragraph', ?, ?, '[]', ?, '{}', '["b1"]', '[]', '[]', '{}', ?, 1.0, 1, ?, ?)`
  );
  const insFts = db.prepare(
    `INSERT INTO mi_chunks_fts (chunk_id, tenant_id, section_heading, content_text) VALUES (?, ?, ?, ?)`
  );
  for (let i = 0; i < chunkCount; i++) {
    const cid = `chk_b_${i}`;
    const heading = `Section ${i % 20} ${VOCAB[i % VOCAB.length]}`;
    const text = buildText(i);
    insChunk.run(cid, tenantId, artId, verId, extId, i, heading, text, `h_${i}`, now, now);
    insFts.run(cid, tenantId, heading, text);
  }
  db.exec('COMMIT');

  const indexMs = Math.round(performance.now() - idxStart);
  const rssAfter = process.memoryUsage().rss;
  const memDeltaMb = Number(((rssAfter - rssBefore) / (1024 * 1024)).toFixed(2));

  // Query latency (20 iterations)
  const queries = [
    '"tenant security" encryption',
    'revenue margin forecast',
    'liability termination clause',
    'postgres vector cache',
    'audit compliance redaction',
  ];
  const latencies: number[] = [];
  let lastHits = 0;

  for (let r = 0; r < 20; r++) {
    const qRaw = queries[r % queries.length];
    const nq = normalizeQuery(qRaw);
    const t0 = performance.now();
    const hits = await store.searchKeyword({
      tenantId,
      query: qRaw,
      filters: {artifactVersionIds: [verId]},
      limit: 40,
    });
    scoreDocumentsBm25(
      nq,
      hits.map((h) => ({
        id: h.chunk.chunkId,
        title: h.artifactFilename,
        heading: h.chunk.sectionHeading ?? '',
        content: h.chunk.contentText,
      }))
    );
    latencies.push(performance.now() - t0);
    lastHits = hits.length;
  }

  latencies.sort((a, b) => a - b);
  const avgMs = Number((latencies.reduce((s, v) => s + v, 0) / latencies.length).toFixed(2));
  const p95Ms = Number(latencies[Math.floor(latencies.length * 0.95)].toFixed(2));

  // Cache hit latency
  const cache = new RetrievalCache();
  const cKey = cache.buildKey({
    tenantId,
    projectId: null,
    actorId: 'bench',
    orgRole: 'owner',
    authMode: 'admin_key',
    spaceIds: ['sp1'],
    governanceFingerprint: 'fp1',
    normalizedQuery: 'revenue margin',
    mode: 'hybrid',
    topK: 10,
    offset: 0,
    filtersHash: 'none',
    rerank: true,
    exactMatchPriority: false,
  });
  cache.set(cKey, {tenantId, spaceIds: ['sp1']}, {
    retrievalId: 'ret_b',
    query: 'revenue margin',
    normalizedQuery: 'revenue margin',
    modeRequested: 'hybrid',
    modeUsed: 'lexical',
    results: [],
    total: 0,
    telemetry: {
      latencyMs: avgMs,
      embeddingLatencyMs: 0,
      rerankingLatencyMs: 0,
      candidateCount: lastHits,
      resultCount: 0,
      authorizedSpaces: 1,
      authorizedDocuments: 1,
      excludedDocumentsFiltered: 0,
      redactedDocumentsServed: 0,
      cacheHit: false,
      embeddingAvailable: false,
      degradedToLexical: false,
      rerankerUsed: null,
    },
    warnings: [],
  });
  const c0 = performance.now();
  for (let i = 0; i < 100; i++) cache.get(cKey);
  const cacheHitAvgMs = Number(((performance.now() - c0) / 100).toFixed(4));

  const pageCount = (db.prepare('PRAGMA page_count').get() as any).page_count ?? 0;
  const pageSize = (db.prepare('PRAGMA page_size').get() as any).page_size ?? 4096;
  const dbSizeMb = Number(((pageCount * pageSize) / (1024 * 1024)).toFixed(2));

  db.close();
  console.log(
    JSON.stringify({
      tierChunks: chunkCount,
      indexMs,
      chunksPerSec: Math.round((chunkCount / Math.max(1, indexMs)) * 1000),
      lexicalBm25AvgMs: avgMs,
      lexicalBm25P95Ms: p95Ms,
      cacheHitAvgMs,
      rssDeltaMb: memDeltaMb,
      sqliteSizeMb: dbSizeMb,
      sampleHits: lastHits,
    })
  );
}

async function main() {
  for (const tier of [1000, 10000]) {
    await runTier(tier);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
