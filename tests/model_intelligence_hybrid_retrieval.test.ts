/**
 * OriginZero Model Intelligence — Phase 4 Governed Hybrid Retrieval Test Suite.
 *
 * Uses Node.js built-in test runner + in-memory `node:sqlite` with real Phase 1–4
 * schemas, `authorizeKnowledgeAccess()`, and Express REST routes.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {describe, it} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';

import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import type {DocumentBlock} from '../server/model-intelligence/extraction/types.ts';
import {EvidenceService} from '../server/model-intelligence/evidence/evidenceService.ts';
import {EmbeddingService} from '../server/model-intelligence/embeddings/embeddingService.ts';
import type {EmbeddingProviderAdapter} from '../server/model-intelligence/embeddings/types.ts';
import {IndexingService} from '../server/model-intelligence/indexing/indexingService.ts';
import {KnowledgeGraphEngine} from '../server/model-intelligence/knowledge-graph/knowledgeGraphEngine.ts';
import {SpacesService} from '../server/model-intelligence/spaces/spacesService.ts';
import {SpacesStore, applySqliteSpacesSchema} from '../server/model-intelligence/spaces/spacesStore.ts';
import {ChunkingService, selectStrategyForDocumentType} from '../server/model-intelligence/retrieval/chunkingService.ts';
import {normalizeQuery} from '../server/model-intelligence/retrieval/queryNormalizer.ts';
import {scoreDocumentsBm25} from '../server/model-intelligence/retrieval/bm25Search.ts';
import {fuseWithRrf} from '../server/model-intelligence/retrieval/rankingService.ts';
import {DeterministicReranker} from '../server/model-intelligence/retrieval/reranker.ts';
import {RetrievalCache} from '../server/model-intelligence/retrieval/retrievalCache.ts';
import {HybridRetriever} from '../server/model-intelligence/retrieval/hybridRetriever.ts';
import {KeywordRetriever} from '../server/model-intelligence/retrieval/keywordRetriever.ts';
import {SemanticRetriever} from '../server/model-intelligence/retrieval/semanticRetriever.ts';
import {StructuredRetriever} from '../server/model-intelligence/retrieval/structuredRetriever.ts';
import {RetrievalService} from '../server/model-intelligence/retrieval/retrievalService.ts';
import {
  RetrievalStore,
  applySqliteRetrievalSchema,
} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {createRetrievalRouter} from '../server/model-intelligence/retrieval/routes.ts';

function createTestHarness(opts: {adapter?: EmbeddingProviderAdapter} = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applySqliteRetrievalSchema(db);
  applySqliteSpacesSchema(db);

  const retrievalStore = new RetrievalStore({sqlite: db});
  const spacesStore = new SpacesStore({sqlite: db});
  const spacesService = new SpacesService({store: spacesStore});
  const embeddingService = new EmbeddingService({
    store: retrievalStore,
    adapter: opts.adapter,
  });
  const evidenceService = new EvidenceService(retrievalStore);
  const retrievalService = new RetrievalService({
    store: retrievalStore,
    spacesService,
    embeddingService,
    evidenceService,
  });
  const chunkingService = new ChunkingService();

  return {
    db,
    retrievalStore,
    spacesStore,
    spacesService,
    embeddingService,
    evidenceService,
    retrievalService,
    chunkingService,
  };
}

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

async function seedDocument(
  harness: ReturnType<typeof createTestHarness>,
  input: {
    tenantId: string;
    projectId?: string | null;
    artifactId: string;
    versionId: string;
    extractionId: string;
    filename: string;
    extension?: string;
    category?: string;
    blocks: Array<{
      blockId: string;
      blockType: string;
      contentText: string;
      contentJson?: Record<string, unknown>;
      pageNumber?: number | null;
    }>;
    embed?: boolean;
  }
) {
  const now = new Date().toISOString();
  const ext = input.extension ?? 'md';
  const cat = input.category ?? 'document';
  const contentSha = sha256(`${input.artifactId}|${input.versionId}|${input.filename}`);

  harness.db
    .prepare(
      `INSERT INTO mi_raw_artifacts (
        artifact_id, tenant_id, project_id, source_type, original_filename, sanitized_filename,
        file_extension, file_category, mime_type, byte_size, latest_version_number, latest_version_id,
        latest_sha256, status, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, 'upload', ?, ?, ?, ?, 'text/plain', 512, 1, ?, ?, 'active', '{}', ?, ?)`
    )
    .run(
      input.artifactId,
      input.tenantId,
      input.projectId ?? null,
      input.filename,
      input.filename,
      ext,
      cat,
      input.versionId,
      contentSha,
      now,
      now
    );

  harness.db
    .prepare(
      `INSERT INTO mi_artifact_versions (
        version_id, artifact_id, tenant_id, project_id, version_number, sha256,
        original_filename, mime_type, byte_size, storage_driver, storage_key, deduplicated,
        source_type, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, 'text/plain', 512, 'local_fs', ?, 0, 'upload', ?)`
    )
    .run(
      input.versionId,
      input.artifactId,
      input.tenantId,
      input.projectId ?? null,
      contentSha,
      input.filename,
      `keys/${input.versionId}`,
      now
    );

  harness.db
    .prepare(
      `INSERT INTO mi_extractions (
        extraction_id, tenant_id, artifact_id, artifact_version_id, source_sha256,
        parser_name, parser_version, extraction_version, status, document_metadata,
        block_count, created_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, 'test_parser', '1.0', 1, 'extracted', '{}', ?, ?, ?)`
    )
    .run(
      input.extractionId,
      input.tenantId,
      input.artifactId,
      input.versionId,
      contentSha,
      input.blocks.length,
      now,
      now
    );

  const docBlocks: DocumentBlock[] = input.blocks.map((b, idx) => {
    harness.db
      .prepare(
        `INSERT INTO mi_document_blocks (
          block_id, extraction_id, parent_block_id, block_type, content_text, content_json,
          page_number, source_position, confidence, metadata, created_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 1.0, '{}', ?)`
      )
      .run(
        b.blockId,
        input.extractionId,
        b.blockType,
        b.contentText,
        JSON.stringify(b.contentJson ?? {}),
        b.pageNumber ?? null,
        idx,
        now
      );

    return {
      blockId: b.blockId,
      extractionId: input.extractionId,
      parentBlockId: null,
      blockType: b.blockType as DocumentBlock['blockType'],
      contentText: b.contentText,
      contentJson: b.contentJson ?? {},
      pageNumber: b.pageNumber ?? null,
      sourcePosition: idx,
      boundingBox: null,
      confidence: 1.0,
      metadata: {},
      createdAt: now,
    };
  });

  const {chunks} = harness.chunkingService.chunkDocument(
    {
      tenantId: input.tenantId,
      projectId: input.projectId ?? null,
      artifactId: input.artifactId,
      artifactVersionId: input.versionId,
      extractionId: input.extractionId,
      documentVersion: 1,
      artifactCreatedAt: now,
      blocks: docBlocks,
    },
    {fileCategory: cat, fileExtension: ext}
  );

  await harness.retrievalStore.upsertChunksForExtraction({
    tenantId: input.tenantId,
    artifactId: input.artifactId,
    extractionId: input.extractionId,
    activateLatest: true,
    chunks,
  });

  if (input.embed && harness.embeddingService.isAvailable()) {
    await harness.embeddingService.processChunks(input.tenantId, chunks);
  }

  return {contentSha, chunks};
}

function makeDeterministicVectorAdapter(opts: {
  modelName?: string;
  modelVersion?: string;
  dimensions?: number;
  shouldFail?: boolean;
}): EmbeddingProviderAdapter {
  const modelName = opts.modelName ?? 'test-embed';
  const modelVersion = opts.modelVersion ?? '1.0';
  const dimensions = opts.dimensions ?? 4;

  const embedText = (text: string): number[] => {
    const t = text.toLowerCase();
    // 4-dim semantic toy basis: [finance/revenue, security/auth, legal/contract, infra/latency]
    const v = [
      (t.match(/revenue|margin|ebitda|quarter|forecast|earnings|arr/g) || []).length + 0.05,
      (t.match(/security|encryption|oauth|tenant|audit|permission|zero.?trust|secret/g) || []).length + 0.05,
      (t.match(/contract|liability|indemn|sla|renewal|termination|clause/g) || []).length + 0.05,
      (t.match(/latency|throughput|index|postgres|sqlite|cache|bm25|vector/g) || []).length + 0.05,
    ];
    while (v.length < dimensions) v.push(0.01);
    return v.slice(0, dimensions);
  };

  return {
    providerName: 'test_local',
    modelName,
    modelVersion,
    dimensions,
    isAvailable: () => true,
    embedBatch: async (texts: string[]) => {
      if (opts.shouldFail) {
        throw new Error('Embedding provider unreachable');
      }
      return {
        vectors: texts.map(embedText),
        modelName,
        modelVersion,
        dimensions,
        totalTokens: texts.length * 10,
        estimatedCostUsd: 0,
      };
    },
  };
}

describe('Phase 4 — Native Hybrid Retrieval Engine', () => {
  it('supports all 5 chunking strategies, auto-selection, deterministic IDs, and lineage', () => {
    const svc = new ChunkingService();
    assert.equal(selectStrategyForDocumentType('spreadsheet', 'xlsx'), 'table_aware');
    assert.equal(selectStrategyForDocumentType('document', 'pdf'), 'page_aware');
    assert.equal(selectStrategyForDocumentType('document', 'md'), 'heading_aware');
    assert.equal(selectStrategyForDocumentType('document', 'txt'), 'fixed_size');

    const blocks: DocumentBlock[] = [
      {
        blockId: 'blk_h1',
        extractionId: 'ext_1',
        parentBlockId: null,
        blockType: 'heading',
        contentText: 'Security Architecture',
        contentJson: {level: 1},
        pageNumber: 1,
        sourcePosition: 0,
        boundingBox: null,
        confidence: 1,
        metadata: {},
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        blockId: 'blk_p1',
        extractionId: 'ext_1',
        parentBlockId: null,
        blockType: 'paragraph',
        contentText: 'All customer documents are encrypted at rest and protected by tenant isolation.',
        contentJson: {},
        pageNumber: 1,
        sourcePosition: 1,
        boundingBox: null,
        confidence: 1,
        metadata: {},
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        blockId: 'blk_t1',
        extractionId: 'ext_1',
        parentBlockId: null,
        blockType: 'table',
        contentText: 'Plan | Price\nEnterprise | $999',
        contentJson: {headers: ['Plan', 'Price'], rows: [['Enterprise', '$999']]},
        pageNumber: 2,
        sourcePosition: 2,
        boundingBox: null,
        confidence: 1,
        metadata: {},
        createdAt: '2026-01-01T00:00:00Z',
      },
    ];

    const baseInput = {
      tenantId: 'ten_1',
      projectId: 'proj_1',
      artifactId: 'art_1',
      artifactVersionId: 'ver_1',
      extractionId: 'ext_1',
      documentVersion: 1,
      artifactCreatedAt: '2026-01-01T00:00:00Z',
      blocks,
    };

    for (const strategy of [
      'fixed_size',
      'recursive_structural',
      'heading_aware',
      'table_aware',
      'page_aware',
    ] as const) {
      const r1 = svc.chunkDocument(baseInput, {strategy});
      const r2 = svc.chunkDocument(baseInput, {strategy});
      assert.equal(r1.strategy, strategy);
      assert.ok(r1.chunks.length > 0, `expected chunks for ${strategy}`);
      assert.deepEqual(
        r1.chunks.map((c) => c.chunkId),
        r2.chunks.map((c) => c.chunkId),
        `chunkIds must be deterministic for ${strategy}`
      );
      for (const ch of r1.chunks) {
        assert.equal(ch.artifactVersionId, 'ver_1');
        assert.equal(ch.extractionId, 'ext_1');
        assert.ok(ch.sourceBlockIds.length > 0);
      }
    }

    // Page-aware keeps page 1 and page 2 separated
    const paged = svc.chunkDocument(baseInput, {strategy: 'page_aware'});
    assert.ok(paged.chunks.every((c) => c.pageNumbers.length <= 1));

    // Table-aware preserves structured table headers and rows
    const tabled = svc.chunkDocument(baseInput, {strategy: 'table_aware'});
    const tableChunk = tabled.chunks.find((c) => c.chunkType === 'table');
    assert.ok(tableChunk);
    assert.deepEqual(tableChunk.contentJson.headers, ['Plan', 'Price']);

    // Never invent page numbers when absent
    const noPageBlocks: DocumentBlock[] = [
      {...blocks[1], blockId: 'blk_np', pageNumber: null},
    ];
    const noPageChunks = svc.chunkDocument({...baseInput, blocks: noPageBlocks}, {strategy: 'page_aware'});
    assert.deepEqual(noPageChunks.chunks[0].pageNumbers, []);
  });

  it('normalizes exact phrases/prefixes and produces explainable BM25 scores', () => {
    const q = normalizeQuery('"zero trust" tenant encrypt* the');
    assert.deepEqual(q.exactPhrases, ['zero trust']);
    assert.ok(q.prefixTokens.includes('encrypt'));
    assert.ok(!q.tokens.includes('the'));
    assert.ok(q.ftsQuery.includes('"zero trust"'));
    assert.ok(q.ftsQuery.includes('encrypt*'));

    const scores = scoreDocumentsBm25(q, [
      {
        id: 'd1',
        title: 'Security Policy',
        heading: 'Zero Trust Architecture',
        content: 'We enforce zero trust with tenant encryption everywhere.',
      },
      {
        id: 'd2',
        title: 'Lunch Menu',
        heading: 'Tuesday',
        content: 'Pasta and salad served at noon.',
      },
    ]);

    const s1 = scores.get('d1')!;
    const s2 = scores.get('d2')!;
    assert.ok(s1.score > s2.score);
    assert.equal(s1.exactPhraseMatched, true);
    assert.ok(s1.matchedTerms.some((t) => t.fields.includes('heading')));
    assert.equal(s2.score, 0);
  });

  it('fuses channels with RRF, deduplicates, and runs native deterministic reranker', async () => {
    const fused = fuseWithRrf({
      lexical: [
        {id: 'a', item: 'docA', score: 3.1, exactPhraseMatched: false},
        {id: 'b', item: 'docB', score: 2.2, exactPhraseMatched: true},
      ],
      semantic: [
        {id: 'b', item: 'docB', score: 0.91},
        {id: 'c', item: 'docC', score: 0.8},
      ],
      structured: [],
      exactMatchPriority: true,
    });

    assert.equal(fused.length, 3);
    assert.equal(fused[0].id, 'b'); // Appears in both channels + exact phrase boost
    assert.equal(fused[0].lexicalRank, 2);
    assert.equal(fused[0].semanticRank, 1);
    assert.equal(fused[0].hybridRank, 1);

    const reranker = new DeterministicReranker();
    const reranked = await reranker.rerank(normalizeQuery('"termination clause" liability'), [
      {
        id: 'low',
        baseScore: 1.0,
        text: 'General liability notes.',
        document: 'misc.txt',
        sectionHeading: 'Notes',
        headingPath: ['Notes'],
        chunkType: 'paragraph',
        metadata: {},
        artifactCreatedAt: '2026-01-01T00:00:00Z',
        payload: null,
      },
      {
        id: 'high',
        baseScore: 1.0,
        text: 'The termination clause limits liability to 12 months.',
        document: 'msa_contract.pdf',
        sectionHeading: 'Termination Clause',
        headingPath: ['Legal', 'Termination Clause'],
        chunkType: 'table',
        metadata: {},
        artifactCreatedAt: new Date().toISOString(),
        payload: null,
      },
    ]);
    assert.equal(reranked[0].id, 'high');
    assert.equal(reranked[0].exactPhraseMatched, true);
    assert.equal(reranked[0].headingMatched, true);
  });

  it('enforces EXCLUDED, REDACTED, TRAINING_BLOCKED, and block-level governance fail-closed', async () => {
    const adapter = makeDeterministicVectorAdapter({});
    const h = createTestHarness({adapter});
    const tenantId = 'ten_gov';

    const space = await h.spacesService.createSpace({
      tenantId,
      name: 'Legal & Compliance',
      createdByUserId: 'usr_owner',
    });

    // 1. Included normal doc
    await seedDocument(h, {
      tenantId,
      artifactId: 'art_inc',
      versionId: 'ver_inc',
      extractionId: 'ext_inc',
      filename: 'sla_policy.md',
      blocks: [
        {
          blockId: 'blk_inc_1',
          blockType: 'paragraph',
          contentText: 'AlphaProject SLA guarantees 99.95% uptime and rapid incident response.',
          pageNumber: 3,
        },
      ],
      embed: true,
    });
    await h.spacesService.addDocumentToSpace({
      tenantId,
      spaceId: space.spaceId,
      artifactId: 'art_inc',
      artifactVersionId: 'ver_inc',
      extractionId: 'ext_inc',
      governanceState: 'INCLUDED',
    });

    // 2. EXCLUDED confidential doc containing same keyword + secret sentinel
    await seedDocument(h, {
      tenantId,
      artifactId: 'art_exc',
      versionId: 'ver_exc',
      extractionId: 'ext_exc',
      filename: 'secret_board_deck.md',
      blocks: [
        {
          blockId: 'blk_exc_1',
          blockType: 'paragraph',
          contentText: 'AlphaProject SECRET_EXCLUDED_SENTINEL acquisition valuation confidential.',
          pageNumber: 1,
        },
      ],
      embed: true,
    });
    await h.spacesService.addDocumentToSpace({
      tenantId,
      spaceId: space.spaceId,
      artifactId: 'art_exc',
      artifactVersionId: 'ver_exc',
      extractionId: 'ext_exc',
      governanceState: 'EXCLUDED',
    });

    // 3. REDACTED doc containing PII email & SSN sentinel
    await seedDocument(h, {
      tenantId,
      artifactId: 'art_red',
      versionId: 'ver_red',
      extractionId: 'ext_red',
      filename: 'customer_intake.md',
      blocks: [
        {
          blockId: 'blk_red_1',
          blockType: 'paragraph',
          contentText: 'AlphaProject contact alice.raw@acme.example SSN 123-45-6789 submitted onboarding.',
          pageNumber: 2,
        },
      ],
      embed: true,
    });
    await h.spacesService.addDocumentToSpace({
      tenantId,
      spaceId: space.spaceId,
      artifactId: 'art_red',
      artifactVersionId: 'ver_red',
      extractionId: 'ext_red',
      governanceState: 'INCLUDED',
    });
    await h.spacesService.redactDocument({
      tenantId,
      spaceId: space.spaceId,
      artifactVersionId: 'ver_red',
      extractionId: 'ext_red',
      actorId: 'usr_owner',
    });

    // 4. TRAINING_BLOCKED doc (retrievable & flagged)
    await seedDocument(h, {
      tenantId,
      artifactId: 'art_tb',
      versionId: 'ver_tb',
      extractionId: 'ext_tb',
      filename: 'proprietary_terms.md',
      blocks: [
        {
          blockId: 'blk_tb_1',
          blockType: 'paragraph',
          contentText: 'AlphaProject proprietary licensing terms forbid model fine tuning.',
          pageNumber: 5,
        },
      ],
      embed: true,
    });
    await h.spacesService.addDocumentToSpace({
      tenantId,
      spaceId: space.spaceId,
      artifactId: 'art_tb',
      artifactVersionId: 'ver_tb',
      extractionId: 'ext_tb',
      governanceState: 'INCLUDED',
      isTrainingBlocked: true,
    });

    // 5. Hybrid search must NEVER return EXCLUDED or unredacted PII
    const res = await h.retrievalService.search({
      tenantId,
      userId: 'usr_owner',
      orgRole: 'owner',
      query: 'AlphaProject',
      mode: 'hybrid',
      topK: 10,
    });

    const combinedText = res.results.map((r) => r.text).join('\n');
    assert.ok(!combinedText.includes('SECRET_EXCLUDED_SENTINEL'), 'EXCLUDED content leaked!');
    assert.ok(!combinedText.includes('alice.raw@acme.example'), 'Raw unredacted email leaked!');
    assert.ok(!combinedText.includes('123-45-6789'), 'Raw unredacted SSN leaked!');
    assert.ok(res.telemetry.excludedDocumentsFiltered >= 1);
    assert.ok(res.telemetry.redactedDocumentsServed >= 1);

    const redHit = res.results.find((r) => r.document === 'customer_intake.md');
    assert.ok(redHit, 'Redacted doc should still be retrievable via redacted view');
    assert.equal(redHit.governanceRepresentation, 'redacted');
    assert.equal(redHit.evidence.governanceRepresentation, 'redacted');
    assert.ok(redHit.text.includes('[EMAIL_REDACTED]'), 'Expected email redaction mask token in text');
    assert.ok(redHit.text.includes('[ID_REDACTED]'), 'Expected ID redaction mask token in text');

    const tbHit = res.results.find((r) => r.document === 'proprietary_terms.md');
    assert.ok(tbHit, 'TRAINING_BLOCKED doc must remain retrievable when authorized');
    assert.equal(tbHit.isTrainingBlocked, true);
    assert.equal(tbHit.evidence.isTrainingBlocked, true);

    const incHit = res.results.find((r) => r.document === 'sla_policy.md');
    assert.ok(incHit);
    assert.equal(incHit.page, 3);
    assert.equal(incHit.evidence.verified, true);
    assert.ok(incHit.evidence.sourceSha256.length === 64);

    // Block-level EXCLUDED governance decision hides that chunk
    await h.spacesService.store.recordGovernanceDecision({
      tenantId,
      spaceId: space.spaceId,
      artifactId: 'art_inc',
      artifactVersionId: 'ver_inc',
      blockId: 'blk_inc_1',
      inclusionState: 'EXCLUDED',
      isRedacted: false,
      isTrainingBlocked: false,
      reason: 'Hold back paragraph',
      decidedByUserId: 'usr_owner',
    });

    const afterBlockExclude = await h.retrievalService.search({
      tenantId,
      userId: 'usr_owner',
      orgRole: 'owner',
      query: 'AlphaProject',
      mode: 'hybrid',
      topK: 10,
    });
    assert.ok(
      !afterBlockExclude.results.some((r) => r.document === 'sla_policy.md'),
      'Block-level EXCLUDED must omit chunk immediately (and bust cache!)'
    );

    // Audit log & run history contain metadata only — no raw secrets/content
    const auditRows = await h.spacesService.store.listAccessAudit(tenantId, space.spaceId);
    const serializedAudit = JSON.stringify(auditRows);
    assert.ok(!serializedAudit.includes('SECRET_EXCLUDED_SENTINEL'));
    assert.ok(!serializedAudit.includes('123-45-6789'));
    assert.ok(!serializedAudit.includes('alice.raw@acme.example'));
  });

  it('gracefully falls back to lexical BM25 when embeddings are unconfigured or fail', async () => {
    // 1. Unconfigured adapter
    const hNoEmb = createTestHarness();
    const space = await hNoEmb.spacesService.createSpace({tenantId: 'ten_lex', name: 'Docs'});
    await seedDocument(hNoEmb, {
      tenantId: 'ten_lex',
      artifactId: 'art_l1',
      versionId: 'ver_l1',
      extractionId: 'ext_l1',
      filename: 'runbook.md',
      blocks: [
        {
          blockId: 'blk_l1',
          blockType: 'paragraph',
          contentText: 'Kubernetes pod autoscaling triggers when CPU exceeds 75 percent.',
          pageNumber: null,
        },
      ],
    });
    await hNoEmb.spacesService.addDocumentToSpace({
      tenantId: 'ten_lex',
      spaceId: space.spaceId,
      artifactId: 'art_l1',
      artifactVersionId: 'ver_l1',
      extractionId: 'ext_l1',
      governanceState: 'INCLUDED',
    });

    const semRes = await hNoEmb.retrievalService.search({
      tenantId: 'ten_lex',
      userId: 'u1',
      orgRole: 'owner',
      query: 'autoscaling',
      mode: 'semantic',
    });
    assert.equal(semRes.telemetry.embeddingAvailable, false);
    assert.equal(semRes.telemetry.degradedToLexical, true);
    assert.equal(semRes.modeUsed, 'keyword');
    assert.ok(semRes.warnings.length > 0);
    assert.equal(semRes.results.length, 1);
    assert.equal(semRes.results[0].page, null); // Strictly null when unavailable
    assert.equal(semRes.results[0].retrieval.semanticScore, null); // Never fabricated

    // 2. Failing provider adapter degrades cleanly
    const failingAdapter = makeDeterministicVectorAdapter({shouldFail: true});
    const hFail = createTestHarness({adapter: failingAdapter});
    const sp2 = await hFail.spacesService.createSpace({tenantId: 'ten_fail', name: 'Ops'});
    await seedDocument(hFail, {
      tenantId: 'ten_fail',
      artifactId: 'art_f1',
      versionId: 'ver_f1',
      extractionId: 'ext_f1',
      filename: 'incident.md',
      blocks: [
        {
          blockId: 'blk_f1',
          blockType: 'paragraph',
          contentText: 'Database failover completed in 4 seconds with zero data loss.',
        },
      ],
    });
    await hFail.spacesService.addDocumentToSpace({
      tenantId: 'ten_fail',
      spaceId: sp2.spaceId,
      artifactId: 'art_f1',
      artifactVersionId: 'ver_f1',
      extractionId: 'ext_f1',
      governanceState: 'INCLUDED',
    });

    const failRes = await hFail.retrievalService.search({
      tenantId: 'ten_fail',
      userId: 'u2',
      orgRole: 'owner',
      query: 'failover',
      mode: 'hybrid',
    });
    assert.equal(failRes.telemetry.degradedToLexical, true);
    assert.equal(failRes.results.length, 1);
  });

  it('isolates embedding models/versions/dimensions and never mixes incompatible vectors', async () => {
    const adapterV1 = makeDeterministicVectorAdapter({
      modelName: 'embed-v1',
      modelVersion: '1.0',
      dimensions: 4,
    });
    const h = createTestHarness({adapter: adapterV1});
    const tenantId = 'ten_vec';
    const space = await h.spacesService.createSpace({tenantId, name: 'Vectors'});

    await seedDocument(h, {
      tenantId,
      artifactId: 'art_v1',
      versionId: 'ver_v1',
      extractionId: 'ext_v1',
      filename: 'finance.md',
      blocks: [
        {
          blockId: 'blk_v1',
          blockType: 'paragraph',
          contentText: 'Quarterly revenue margin and EBITDA forecast grew steadily.',
        },
      ],
      embed: true,
    });
    await h.spacesService.addDocumentToSpace({
      tenantId,
      spaceId: space.spaceId,
      artifactId: 'art_v1',
      artifactVersionId: 'ver_v1',
      extractionId: 'ext_v1',
      governanceState: 'INCLUDED',
    });

    const okRes = await h.retrievalService.search({
      tenantId,
      userId: 'u1',
      orgRole: 'owner',
      query: 'arr earnings revenue',
      mode: 'semantic',
    });
    assert.equal(okRes.telemetry.embeddingAvailable, true);
    assert.equal(okRes.modeUsed, 'semantic');
    assert.equal(okRes.results.length, 1);
    assert.ok((okRes.results[0].retrieval.semanticScore ?? 0) > 0);

    // Switch to incompatible model/dimension — must NOT score v1 vectors
    h.embeddingService.setAdapter(
      makeDeterministicVectorAdapter({
        modelName: 'embed-v2',
        modelVersion: '2.0',
        dimensions: 8,
      })
    );
    const mismatchRes = await h.retrievalService.search({
      tenantId,
      userId: 'u1',
      orgRole: 'owner',
      query: 'revenue',
      mode: 'semantic',
      bypassCache: true,
    });
    assert.equal(mismatchRes.telemetry.embeddingAvailable, false);
    assert.equal(mismatchRes.telemetry.degradedToLexical, true);
  });

  it('enforces tenant isolation, project scope, cache isolation, and REST API endpoints', async () => {
    const h = createTestHarness();
    const spA = await h.spacesService.createSpace({
      tenantId: 'ten_a',
      projectId: 'proj_a1',
      name: 'Tenant A Space',
    });
    await seedDocument(h, {
      tenantId: 'ten_a',
      projectId: 'proj_a1',
      artifactId: 'art_a',
      versionId: 'ver_a',
      extractionId: 'ext_a',
      filename: 'roadmap.md',
      blocks: [
        {
          blockId: 'blk_a1',
          blockType: 'paragraph',
          contentText: 'Roadmap milestone Apollo launches in Q3 for enterprise tenants.',
          pageNumber: 1,
        },
      ],
    });
    await h.spacesService.addDocumentToSpace({
      tenantId: 'ten_a',
      spaceId: spA.spaceId,
      artifactId: 'art_a',
      artifactVersionId: 'ver_a',
      extractionId: 'ext_a',
      governanceState: 'INCLUDED',
    });

    // Tenant A cache miss then cache hit
    const first = await h.retrievalService.search({
      tenantId: 'ten_a',
      projectId: 'proj_a1',
      userId: 'usr_a',
      orgRole: 'editor',
      query: 'Apollo',
      mode: 'hybrid',
    });
    assert.equal(first.results.length, 1);
    assert.equal(first.telemetry.cacheHit, false);

    const second = await h.retrievalService.search({
      tenantId: 'ten_a',
      projectId: 'proj_a1',
      userId: 'usr_a',
      orgRole: 'editor',
      query: 'Apollo',
      mode: 'hybrid',
    });
    assert.equal(second.telemetry.cacheHit, true);

    // Different user / wrong project scope MUST miss cache and return empty
    const wrongProj = await h.retrievalService.search({
      tenantId: 'ten_a',
      projectId: 'proj_other',
      userId: 'usr_other',
      orgRole: 'editor',
      query: 'Apollo',
      mode: 'hybrid',
    });
    assert.equal(wrongProj.telemetry.cacheHit, false);
    assert.equal(wrongProj.results.length, 0);

    // Explicit DENY permission immediately invalidates access & cache for usr_a
    await h.spacesService.store.assignPermission({
      tenantId: 'ten_a',
      resourceType: 'space',
      resourceId: spA.spaceId,
      subjectType: 'user',
      subjectId: 'usr_a',
      accessLevel: 'deny',
    });
    const afterDeny = await h.retrievalService.search({
      tenantId: 'ten_a',
      projectId: 'proj_a1',
      userId: 'usr_a',
      orgRole: 'editor',
      query: 'Apollo',
      mode: 'hybrid',
    });
    assert.equal(afterDeny.telemetry.cacheHit, false);
    assert.equal(afterDeny.results.length, 0);

    // Revoke deny so owner can query via REST API
    // Mount real Express app to test all Phase 4 REST endpoints
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const tId = (req.headers['x-test-tenant'] as string) || 'ten_a';
      const role = (req.headers['x-test-role'] as string) || 'owner';
      const uid = (req.headers['x-test-user'] as string) || 'usr_owner';
      (req as any).tenant = {
        tenantId: tId,
        projectId: 'proj_a1',
        userId: uid,
        orgRole: role,
        authMode: role === 'owner' ? 'admin_key' : 'customer_session',
      };
      next();
    });

    const keywordRetriever = new KeywordRetriever(h.retrievalStore);
    const semanticRetriever = new SemanticRetriever(h.retrievalStore, h.embeddingService);
    const structuredRetriever = new StructuredRetriever(h.retrievalStore);
    const hybridRetriever = new HybridRetriever({keywordRetriever, semanticRetriever, structuredRetriever});
    const kg = new KnowledgeGraphEngine(h.retrievalStore);
    const indexingService = new IndexingService({
      store: h.retrievalStore,
      embeddingService: h.embeddingService,
      knowledgeGraphEngine: kg,
      evidenceService: h.evidenceService,
    });

    app.use(
      '/api/model-intelligence',
      createRetrievalRouter({
        store: h.retrievalStore,
        hybridRetriever,
        retrievalService: h.retrievalService,
        indexingService,
      })
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as {port: number};
    const base = `http://127.0.0.1:${addr.port}/api/model-intelligence`;

    try {
      const caps = await fetch(`${base}/retrieval/capabilities`).then((r) => r.json());
      assert.equal(caps.governanceBoundary, 'authorizeKnowledgeAccess');
      assert.equal(caps.chunkingStrategies.length, 5);

      // Untrusted tenantId in body must be ignored!
      const crossTenantAttempt = await fetch(`${base}/retrieval/search/hybrid`, {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-test-tenant': 'ten_b', 'x-test-role': 'owner'},
        body: JSON.stringify({tenantId: 'ten_a', query: 'Apollo'}),
      }).then((r) => r.json());
      assert.equal(crossTenantAttempt.results.length, 0);

      // Owner of ten_a gets result on /hybrid, /lexical, /semantic
      const lexResp = await fetch(`${base}/retrieval/search/lexical`, {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-test-tenant': 'ten_a'},
        body: JSON.stringify({query: 'Apollo'}),
      }).then((r) => r.json());
      assert.equal(lexResp.results.length, 1);
      assert.equal(lexResp.hitsCount, 1); // backward-compat field

      const semResp = await fetch(`${base}/retrieval/search/semantic`, {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-test-tenant': 'ten_a'},
        body: JSON.stringify({query: 'Apollo'}),
      }).then((r) => r.json());
      assert.equal(semResp.telemetry.degradedToLexical, true);

      // History & results/:retrievalId isolation
      const hist = await fetch(`${base}/retrieval/history`, {
        headers: {'x-test-tenant': 'ten_a'},
      }).then((r) => r.json());
      assert.ok(hist.total >= 2);

      const forbiddenRun = await fetch(`${base}/retrieval/results/${lexResp.retrievalId}`, {
        headers: {'x-test-tenant': 'ten_b'},
      });
      assert.equal(forbiddenRun.status, 403);

      const ownRun = await fetch(`${base}/retrieval/results/${lexResp.retrievalId}`, {
        headers: {'x-test-tenant': 'ten_a'},
      }).then((r) => r.json());
      assert.equal(ownRun.retrievalId, lexResp.retrievalId);
      assert.equal(ownRun.resultsSummary.length, 1);

      // Denied user fetching historical run sees 0 summary rows (re-authorized on read!)
      const deniedRun = await fetch(`${base}/retrieval/results/${lexResp.retrievalId}`, {
        headers: {'x-test-tenant': 'ten_a', 'x-test-role': 'editor', 'x-test-user': 'usr_a'},
      }).then((r) => r.json());
      assert.equal(deniedRun.resultsSummary.length, 0);
    } finally {
      server.close();
    }
  });

  it('applies migration 007 UP/DOWN/re-UP cleanly and registers it in postgresMigrations', () => {
    const upSql = fs.readFileSync(
      path.resolve('server/db/migrations/007_model_intelligence_retrieval_runs.up.sql'),
      'utf8'
    );
    const downSql = fs.readFileSync(
      path.resolve('server/db/migrations/007_model_intelligence_retrieval_runs.down.sql'),
      'utf8'
    );

    const db = new DatabaseSync(':memory:');
    db.exec(upSql);
    const tables1 = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mi_retrieval_runs'`)
      .all();
    assert.equal(tables1.length, 1);

    db.exec(downSql);
    const tables2 = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mi_retrieval_runs'`)
      .all();
    assert.equal(tables2.length, 0);

    db.exec(upSql);
    const tables3 = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mi_retrieval_runs'`)
      .all();
    assert.equal(tables3.length, 1);

    const pgMigrations = getDefaultPostgresMigrations();
    const m7 = pgMigrations.find((m) => m.version === 7);
    assert.ok(m7, 'Migration 7 must be registered in getDefaultPostgresMigrations()');
    assert.ok(m7.sql.includes('mi_retrieval_runs'));
    assert.ok((m7.downSql ?? '').includes('DROP TABLE IF EXISTS mi_retrieval_runs'));
  });

  it('maintains bounded cache stats and explicit invalidation', () => {
    const cache = new RetrievalCache({maxEntries: 5, ttlMs: 10_000});
    const fakeResponse = {
      retrievalId: 'ret_1',
      query: 'test',
      normalizedQuery: 'test',
      modeRequested: 'hybrid' as const,
      modeUsed: 'lexical',
      results: [],
      total: 0,
      telemetry: {
        latencyMs: 1,
        embeddingLatencyMs: 0,
        rerankingLatencyMs: 0,
        candidateCount: 0,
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
    };
    const key = cache.buildKey({
      tenantId: 't1',
      projectId: null,
      actorId: 'u1',
      orgRole: 'editor',
      authMode: 'customer_session',
      spaceIds: ['sp1'],
      governanceFingerprint: 'fp1',
      normalizedQuery: 'test',
      mode: 'hybrid',
      topK: 10,
      offset: 0,
      filtersHash: 'none',
      rerank: true,
      exactMatchPriority: false,
    });
    cache.set(key, {tenantId: 't1', spaceIds: ['sp1']}, fakeResponse);
    assert.ok(cache.get(key));
    assert.equal(cache.invalidateSpace('t1', 'sp1'), 1);
    assert.equal(cache.get(key), null);
  });
});
