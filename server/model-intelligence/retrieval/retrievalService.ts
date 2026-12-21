/**
 * OriginZero Model Intelligence — Governed Native Hybrid Retrieval Service.
 *
 * Enforces fail-closed authorization through `authorizeKnowledgeAccess()` BEFORE
 * any protected document content enters lexical search, BM25 IDF/ranking, vector
 * similarity, structured matching, RRF fusion, reranking, caches, or logs.
 *
 * Governance guarantees:
 *  - `EXCLUDED` documents/blocks are never retrieved, ranked, or embedded.
 *  - `REDACTED` documents serve ONLY their latest authorized redacted blocks.
 *  - `TRAINING_BLOCKED` documents remain retrievable where authorized and carry
 *    `isTrainingBlocked: true` on every hit and evidence reference.
 */
import crypto from 'node:crypto';
import type {EvidenceService} from '../evidence/evidenceService.ts';
import type {EmbeddingService} from '../embeddings/embeddingService.ts';
import {authorizeKnowledgeAccess} from '../spaces/accessControl.ts';
import type {SpacesService} from '../spaces/spacesService.ts';
import type {SpaceDocumentMembership} from '../spaces/types.ts';
import {ChunkingService} from './chunkingService.ts';
import {EvidenceCompiler, type CompilableHit} from './evidenceCompiler.ts';
import {LexicalSearchEngine} from './lexicalSearch.ts';
import {normalizeQuery} from './queryNormalizer.ts';
import {buildQueryPlan} from './queryPlanner.ts';
import {fuseWithRrf, type RankedChannelItem} from './rankingService.ts';
import {DeterministicReranker, type RetrievalReranker} from './reranker.ts';
import {RetrievalCache} from './retrievalCache.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';
import {StructuredRetriever, type StructuredChunkHit} from './structuredRetriever.ts';
import {VectorSearchEngine} from './vectorSearch.ts';
import {emitObservedTrace} from '../observability/telemetryHook.ts';
import type {
  Bm25Explanation,
  GovernedRetrievalRequest,
  GovernedRetrievalResponse,
  GovernedRetrievalResultItem,
  RetrievalCapabilities,
  RetrievalRunRecord,
  StructuredCellMatch,
} from './types.ts';

interface AuthorizedDocEntry {
  spaceId: string;
  membership: SpaceDocumentMembership;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
  redactionVersion: number;
}

interface UnifiedCandidate {
  chunkId: string;
  candidate: ChunkWithArtifactInfo;
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
  matchedCells: StructuredCellMatch[];
  bm25Explanation?: Bm25Explanation;
  exactPhraseMatched: boolean;
}

function sha256Short(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex').slice(0, 24);
}

export class RetrievalService {
  readonly store: RetrievalStore;
  readonly spacesService: SpacesService;
  readonly embeddingService: EmbeddingService;
  readonly evidenceService: EvidenceService;
  readonly chunkingService: ChunkingService;
  readonly lexicalEngine: LexicalSearchEngine;
  readonly vectorEngine: VectorSearchEngine;
  readonly structuredRetriever: StructuredRetriever;
  readonly reranker: RetrievalReranker;
  readonly cache: RetrievalCache;
  readonly evidenceCompiler: EvidenceCompiler;

  constructor(options: {
    store: RetrievalStore;
    spacesService: SpacesService;
    embeddingService: EmbeddingService;
    evidenceService: EvidenceService;
    chunkingService?: ChunkingService;
    reranker?: RetrievalReranker;
    cache?: RetrievalCache;
  }) {
    this.store = options.store;
    this.spacesService = options.spacesService;
    this.embeddingService = options.embeddingService;
    this.evidenceService = options.evidenceService;
    this.chunkingService = options.chunkingService ?? new ChunkingService();
    this.lexicalEngine = new LexicalSearchEngine(this.store);
    this.vectorEngine = new VectorSearchEngine(this.store, this.embeddingService);
    this.structuredRetriever = new StructuredRetriever(this.store);
    this.reranker = options.reranker ?? new DeterministicReranker();
    this.cache = options.cache ?? new RetrievalCache();
    this.evidenceCompiler = new EvidenceCompiler(this.store, this.evidenceService);
  }

  getCapabilities(): RetrievalCapabilities {
    const backend = this.store.resolveBackend();
    return {
      modes: ['hybrid', 'keyword', 'semantic', 'structured'],
      chunkingStrategies: [
        'fixed_size',
        'recursive_structural',
        'heading_aware',
        'table_aware',
        'page_aware',
      ],
      lexicalEngine: {
        driver: backend.driver === 'postgres' ? 'postgres_tsvector' : 'sqlite_fts5',
        bm25Supported: true,
        exactPhraseSupported: true,
        prefixSupported: true,
      },
      semanticEngine: this.vectorEngine.getCapabilities(),
      reranking: {
        defaultReranker: this.reranker.name,
        externalApiRequired: false,
      },
      governanceBoundary: 'authorizeKnowledgeAccess',
      cache: this.cache.getConfig(),
    };
  }

  invalidateCacheForTenant(tenantId: string): number {
    return this.cache.invalidateTenant(tenantId);
  }

  invalidateCacheForSpace(tenantId: string, spaceId: string): number {
    return this.cache.invalidateSpace(tenantId, spaceId);
  }

  async search(request: GovernedRetrievalRequest): Promise<GovernedRetrievalResponse> {
    const startedAtIso = new Date().toISOString();
    const startedAt = performance.now();
    const retrievalId = `ret_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const warnings: string[] = [];

    if (!request.tenantId) {
      throw new Error('Authentication required: tenantId missing.');
    }

    const actorType: 'user' | 'api_key' | 'system' = request.apiKeyId
      ? 'api_key'
      : request.userId
        ? 'user'
        : 'system';
    const actorId = request.apiKeyId || request.userId || 'anonymous';
    const requestedMode = request.mode ?? 'hybrid';
    const topK = Math.min(100, Math.max(1, Math.trunc(request.topK ?? 10)));
    const offset = Math.max(0, Math.trunc(request.offset ?? 0));
    const normalizedQuery = normalizeQuery(request.query);

    // ── Stage 1: Fail-Closed Space & Document Authorization ──────────────────
    const candidateSpaceIds = await this.resolveCandidateSpaceIds(request);
    const authorizedSpaceIds: string[] = [];
    const authorizedDocs: AuthorizedDocEntry[] = [];
    const fingerprintParts: string[] = [];
    let excludedDocumentsFiltered = 0;
    let redactedDocumentsServed = 0;

    for (const spaceId of candidateSpaceIds) {
      const spaceAuth = await authorizeKnowledgeAccess(this.spacesService.store, {
        tenantId: request.tenantId,
        spaceId,
        userId: request.userId,
        apiKeyId: request.apiKeyId,
        orgRole: request.orgRole,
        authMode: request.authMode,
        projectId: request.projectId,
        purpose: 'retrieval',
        ipAddress: request.ipAddress,
        userAgent: request.userAgent,
      });

      if (!spaceAuth.authorized || !spaceAuth.space) {
        continue;
      }

      authorizedSpaceIds.push(spaceId);
      fingerprintParts.push(`s:${spaceId}:${spaceAuth.space.status}:${spaceAuth.space.updatedAt}`);

      const spacePerms = await this.spacesService.store.listPermissionsForResource(
        request.tenantId,
        'space',
        spaceId
      );
      for (const p of spacePerms) {
        fingerprintParts.push(`sp:${p.permissionId}:${p.subjectType}:${p.subjectId}:${p.accessLevel}`);
      }

      const spaceDecisions = await this.spacesService.store.listGovernanceDecisions(
        request.tenantId,
        spaceId
      );
      for (const gd of spaceDecisions) {
        fingerprintParts.push(
          `gd:${gd.decisionId}:${gd.artifactVersionId}:${gd.blockId ?? ''}:${gd.inclusionState}:${gd.isRedacted ? 1 : 0}:${gd.isTrainingBlocked ? 1 : 0}`
        );
      }

      // Fetch all memberships for this space in bounded batches
      let pageOffset = 0;
      const pageSize = 100;
      const docFilterSet =
        request.filters?.documentIds && request.filters.documentIds.length > 0
          ? new Set(request.filters.documentIds)
          : request.filters?.artifactIds && request.filters.artifactIds.length > 0
            ? new Set(request.filters.artifactIds)
            : null;

      while (true) {
        const page = await this.spacesService.store.listSpaceDocuments(request.tenantId, spaceId, {
          limit: pageSize,
          offset: pageOffset,
        });

        for (const mem of page.documents) {
          if (
            docFilterSet &&
            !docFilterSet.has(mem.artifactId) &&
            !docFilterSet.has(mem.artifactVersionId)
          ) {
            continue;
          }

          if (mem.governanceState === 'EXCLUDED') {
            excludedDocumentsFiltered++;
            fingerprintParts.push(`d:${spaceId}:${mem.artifactVersionId}:EXCLUDED:${mem.updatedAt}`);
            continue;
          }

          const docAuth = await authorizeKnowledgeAccess(this.spacesService.store, {
            tenantId: request.tenantId,
            spaceId,
            artifactVersionId: mem.artifactVersionId,
            userId: request.userId,
            apiKeyId: request.apiKeyId,
            orgRole: request.orgRole,
            authMode: request.authMode,
            projectId: request.projectId,
            purpose: 'retrieval',
            ipAddress: request.ipAddress,
            userAgent: request.userAgent,
          });

          if (!docAuth.authorized) {
            excludedDocumentsFiltered++;
            fingerprintParts.push(`d:${spaceId}:${mem.artifactVersionId}:DENIED:${mem.updatedAt}`);
            continue;
          }

          const docPerms = await this.spacesService.store.listPermissionsForResource(
            request.tenantId,
            'document',
            mem.artifactVersionId
          );
          for (const p of docPerms) {
            fingerprintParts.push(`dp:${p.permissionId}:${p.subjectType}:${p.subjectId}:${p.accessLevel}`);
          }

          let redactionVersion = 0;
          if (docAuth.requiresRedactedView || mem.isRedacted) {
            const latestRed = await this.spacesService.store.getLatestRedactionResult(
              request.tenantId,
              spaceId,
              mem.artifactVersionId
            );
            redactionVersion = latestRed?.transformationVersion ?? -1;
            redactedDocumentsServed++;
          }

          fingerprintParts.push(
            `d:${spaceId}:${mem.artifactVersionId}:${mem.governanceState}:${mem.isRedacted ? 1 : 0}:${redactionVersion}:${mem.isTrainingBlocked ? 1 : 0}:${mem.updatedAt}`
          );

          authorizedDocs.push({
            spaceId,
            membership: mem,
            isRedacted: Boolean(docAuth.requiresRedactedView || mem.isRedacted),
            isTrainingBlocked: Boolean(docAuth.isTrainingBlocked || mem.isTrainingBlocked),
            redactionVersion,
          });
        }

        pageOffset += page.documents.length;
        if (pageOffset >= page.total || page.documents.length === 0) break;
      }
    }

    const governanceFingerprint = sha256Short(fingerprintParts.sort().join('|'));
    const embeddingInfo = this.vectorEngine.getCapabilities();
    const hasStructuredFilters = Boolean(
      request.filters?.tableColumns?.length ||
        request.filters?.cellFilters?.length ||
        request.filters?.sectionHeading ||
        request.filters?.pageNumber ||
        (request.filters?.metadata && Object.keys(request.filters.metadata).length > 0)
    );

    const plan = buildQueryPlan({
      normalizedQuery,
      requestedMode,
      embeddingAvailable: embeddingInfo.available,
      topK,
      offset,
      exactMatchPriority: request.exactMatchPriority,
      rerank: request.rerank,
      hasStructuredFilters,
    });

    if (plan.degradedReason) {
      warnings.push(plan.degradedReason);
    }

    // ── Stage 2: Empty Authorized Scope Short-Circuit (Fail-Closed) ──────────
    if (authorizedDocs.length === 0) {
      const response: GovernedRetrievalResponse = {
        retrievalId,
        query: request.query,
        normalizedQuery: normalizedQuery.normalized,
        modeRequested: requestedMode,
        modeUsed: plan.effectiveMode,
        results: [],
        total: 0,
        telemetry: {
          latencyMs: Math.round(performance.now() - startedAt),
          embeddingLatencyMs: 0,
          rerankingLatencyMs: 0,
          candidateCount: 0,
          resultCount: 0,
          authorizedSpaces: authorizedSpaceIds.length,
          authorizedDocuments: 0,
          excludedDocumentsFiltered,
          redactedDocumentsServed: 0,
          cacheHit: false,
          embeddingAvailable: embeddingInfo.available,
          degradedToLexical: requestedMode === 'semantic' && !embeddingInfo.available,
          rerankerUsed: null,
        },
        warnings:
          authorizedSpaceIds.length === 0
            ? [...warnings, 'No authorized Knowledge Spaces are available for this principal.']
            : warnings,
      };
      await this.recordRunAndAudit(request, actorType, actorId, authorizedSpaceIds, normalizedQuery.normalized, plan.effectiveMode, response);
      void emitObservedTrace({
        tenantId: request.tenantId,
        projectId: request.projectId ?? null,
        actorType,
        actorId,
        operationType: 'retrieval',
        status: 'ok',
        retrievalStrategy: plan.effectiveMode,
        spaceId: authorizedSpaceIds[0] ?? null,
        durationMs: response.telemetry.latencyMs,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          retrievalId,
          resultCount: 0,
          authorizedSpaces: authorizedSpaceIds.length,
          excludedDocumentsFiltered,
          cacheHit: false,
        },
      });
      return response;
    }

    // ── Stage 3: Auth-Scoped Cache Check ─────────────────────────────────────
    const cacheKey = this.cache.buildKey({
      tenantId: request.tenantId,
      projectId: request.projectId ?? null,
      actorId,
      orgRole: request.orgRole ?? '',
      authMode: request.authMode ?? '',
      spaceIds: authorizedSpaceIds,
      governanceFingerprint,
      normalizedQuery: normalizedQuery.normalized,
      mode: requestedMode,
      topK,
      offset,
      filtersHash: RetrievalCache.hashFilters(request.filters),
      rerank: plan.useReranker,
      exactMatchPriority: plan.exactMatchPriority,
    });

    if (!request.bypassCache) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        const cacheResponse: GovernedRetrievalResponse = {
          ...cached,
          retrievalId,
          telemetry: {
            ...cached.telemetry,
            cacheHit: true,
            latencyMs: Math.round(performance.now() - startedAt),
          },
        };
        await this.recordRunAndAudit(request, actorType, actorId, authorizedSpaceIds, normalizedQuery.normalized, cacheResponse.modeUsed, cacheResponse);
        void emitObservedTrace({
          tenantId: request.tenantId,
          projectId: request.projectId ?? null,
          actorType,
          actorId,
          operationType: 'retrieval',
          status: 'ok',
          retrievalStrategy: cacheResponse.modeUsed,
          spaceId: authorizedSpaceIds[0] ?? null,
          evidenceRefs: cacheResponse.results.map((r) => r.evidence?.evidenceId).filter(Boolean) as string[],
          durationMs: cacheResponse.telemetry.latencyMs,
          startedAt: startedAtIso,
          completedAt: new Date().toISOString(),
          metadata: {
            retrievalId,
            resultCount: cacheResponse.results.length,
            cacheHit: true,
          },
        });
        return cacheResponse;
      }
    }

    // ── Stage 4: Partition Non-Redacted vs Redacted Authorized Docs ──────────
    const authorizedVersionToScope = new Map<
      string,
      {spaceId: string; isTrainingBlocked: boolean}
    >();
    const redactedChunks: Array<{
      candidate: ChunkWithArtifactInfo;
      spaceId: string;
      isTrainingBlocked: boolean;
    }> = [];

    for (const entry of authorizedDocs) {
      const mem = entry.membership;
      if (entry.isRedacted) {
        const latestRed = await this.spacesService.store.getLatestRedactionResult(
          request.tenantId,
          entry.spaceId,
          mem.artifactVersionId
        );
        if (!latestRed || latestRed.redactedBlocks.length === 0) {
          // Fail-closed: if marked REDACTED but no redacted representation exists, do NOT serve raw content!
          warnings.push(
            `Document ${mem.artifactFilename ?? mem.artifactVersionId} is marked redacted but has no redacted representation; skipped.`
          );
          continue;
        }
        const safeChunks = this.chunkingService.chunkRedactedBlocks({
          tenantId: request.tenantId,
          projectId: request.projectId ?? null,
          spaceId: entry.spaceId,
          artifactId: mem.artifactId,
          artifactVersionId: mem.artifactVersionId,
          extractionId: latestRed.extractionId,
          documentVersion: 1,
          artifactCreatedAt: latestRed.createdAt,
          blocks: latestRed.redactedBlocks,
        });
        for (const ch of safeChunks) {
          redactedChunks.push({
            candidate: {
              chunk: ch,
              artifactFilename: mem.artifactFilename ?? mem.artifactId,
              artifactCategory: mem.artifactCategory ?? 'document',
              artifactFileExtension: mem.fileExtension ?? '',
              artifactMetadata: {redacted: true, transformationVersion: latestRed.transformationVersion},
              score: 0,
            },
            spaceId: entry.spaceId,
            isTrainingBlocked: entry.isTrainingBlocked,
          });
        }
      } else {
        // Deduplicate versionIds preferring strictest training flag
        const existing = authorizedVersionToScope.get(mem.artifactVersionId);
        authorizedVersionToScope.set(mem.artifactVersionId, {
          spaceId: existing?.spaceId ?? entry.spaceId,
          isTrainingBlocked: Boolean(existing?.isTrainingBlocked || entry.isTrainingBlocked),
        });
      }
    }

    // ── Stage 5: Execute Authorized Retrieval Channels ───────────────────────
    const baseFilters = {
      ...(request.filters ?? {}),
    };
    delete (baseFilters as any).documentIds;

    const lexicalPromise = plan.useLexical
      ? this.lexicalEngine.search({
          tenantId: request.tenantId,
          query: normalizedQuery,
          authorizedVersionToScope,
          redactedChunks,
          filters: baseFilters,
          bm25: request.bm25,
          limit: plan.fetchWindow,
        })
      : Promise.resolve([]);

    const semanticPromise = plan.useSemantic
      ? this.executeSemanticWithTimeout({
          tenantId: request.tenantId,
          query: request.query,
          authorizedVersionToScope,
          filters: baseFilters,
          limit: plan.fetchWindow,
          timeoutMs: request.timeoutMs ?? 5000,
        })
      : Promise.resolve({
          available: embeddingInfo.available,
          results: [],
          embeddingLatencyMs: 0,
          estimatedCostUsd: 0,
          degradedReason: plan.degradedReason,
        });

    const structuredPromise = plan.useStructured
      ? this.executeAuthorizedStructuredSearch({
          tenantId: request.tenantId,
          query: normalizedQuery.original,
          authorizedVersionToScope,
          redactedChunks,
          filters: baseFilters,
          limit: plan.fetchWindow,
        })
      : Promise.resolve([]);

    const [lexicalHits, semanticOutcome, structuredHits] = await Promise.all([
      lexicalPromise,
      semanticPromise,
      structuredPromise,
    ]);

    let effectiveMode: string = plan.effectiveMode;
    let degradedToLexical = requestedMode === 'semantic' && !embeddingInfo.available;

    if (plan.useSemantic && !semanticOutcome.available) {
      degradedToLexical = true;
      if (semanticOutcome.degradedReason && !warnings.includes(semanticOutcome.degradedReason)) {
        warnings.push(semanticOutcome.degradedReason);
      }
      if (requestedMode === 'semantic') {
        effectiveMode = 'keyword';
      }
    }

    // Build unified candidate map keyed by chunkId
    const unified = new Map<string, UnifiedCandidate>();
    const lexicalChannel: RankedChannelItem<UnifiedCandidate>[] = [];
    const semanticChannel: RankedChannelItem<UnifiedCandidate>[] = [];
    const structuredChannel: RankedChannelItem<UnifiedCandidate>[] = [];

    for (const hit of lexicalHits) {
      const entry: UnifiedCandidate = {
        chunkId: hit.chunk.chunkId,
        candidate: hit,
        spaceId: hit.spaceId,
        governanceRepresentation: hit.governanceRepresentation,
        isTrainingBlocked: hit.isTrainingBlocked,
        matchedCells: [],
        bm25Explanation: hit.bm25Explanation,
        exactPhraseMatched: hit.exactPhraseMatched,
      };
      unified.set(entry.chunkId, entry);
      lexicalChannel.push({
        id: entry.chunkId,
        item: entry,
        score: hit.score,
        exactPhraseMatched: hit.exactPhraseMatched,
      });
    }

    for (const hit of semanticOutcome.results) {
      let entry = unified.get(hit.chunk.chunkId);
      if (!entry) {
        entry = {
          chunkId: hit.chunk.chunkId,
          candidate: hit,
          spaceId: hit.spaceId,
          governanceRepresentation: 'included',
          isTrainingBlocked: hit.isTrainingBlocked,
          matchedCells: [],
          exactPhraseMatched: false,
        };
        unified.set(entry.chunkId, entry);
      }
      semanticChannel.push({
        id: entry.chunkId,
        item: entry,
        score: hit.score,
      });
    }

    for (const hit of structuredHits) {
      let entry = unified.get(hit.candidate.chunk.chunkId);
      if (!entry) {
        entry = {
          chunkId: hit.candidate.chunk.chunkId,
          candidate: hit.candidate,
          spaceId: hit.spaceId,
          governanceRepresentation: hit.governanceRepresentation,
          isTrainingBlocked: hit.isTrainingBlocked,
          matchedCells: hit.matchedCells,
          exactPhraseMatched: false,
        };
        unified.set(entry.chunkId, entry);
      } else {
        entry.matchedCells = hit.matchedCells;
      }
      structuredChannel.push({
        id: entry.chunkId,
        item: entry,
        score: hit.score,
      });
    }

    // ── Stage 6: Block-Level Fail-Closed Verification ────────────────────────
    const blockedChunkIds = await this.filterBlockLevelDeniedChunks(request, unified);
    if (blockedChunkIds.size > 0) {
      for (const cid of blockedChunkIds) unified.delete(cid);
    }

    const activeLexical = lexicalChannel.filter((x) => !blockedChunkIds.has(x.id));
    const activeSemantic = semanticChannel.filter((x) => !blockedChunkIds.has(x.id));
    const activeStructured = structuredChannel.filter((x) => !blockedChunkIds.has(x.id));

    // ── Stage 7: Hybrid Fusion (RRF) ─────────────────────────────────────────
    const fused = fuseWithRrf({
      lexical: activeLexical,
      semantic: activeSemantic,
      structured: activeStructured,
      config: request.rrf,
      exactMatchPriority: plan.exactMatchPriority,
    });

    // Determine effective mode label accurately
    const activeChannels: string[] = [];
    if (activeLexical.length > 0) activeChannels.push('lexical');
    if (activeSemantic.length > 0) activeChannels.push('semantic');
    if (activeStructured.length > 0) activeChannels.push('structured');
    if (requestedMode === 'hybrid' && activeChannels.length > 0) {
      effectiveMode =
        activeChannels.includes('semantic') && activeChannels.includes('lexical')
          ? 'hybrid'
          : activeChannels.join('+');
    }

    // ── Stage 8: Optional Native Reranking ───────────────────────────────────
    const rerankStart = performance.now();
    let rerankerUsed: string | null = null;
    const rerankMap = new Map<
      string,
      {score: number; signals: Record<string, number>; headingMatched: boolean; exactPhraseMatched: boolean}
    >();

    let ordered = fused;
    if (plan.useReranker && fused.length > 0) {
      rerankerUsed = this.reranker.name;
      const reranked = await this.reranker.rerank(
        normalizedQuery,
        fused.map((f) => ({
          id: f.id,
          baseScore: f.finalScore,
          text: f.item.candidate.chunk.contentText,
          document: f.item.candidate.artifactFilename,
          sectionHeading: f.item.candidate.chunk.sectionHeading,
          headingPath: f.item.candidate.chunk.headingPath,
          chunkType: f.item.candidate.chunk.chunkType,
          metadata: f.item.candidate.artifactMetadata,
          artifactCreatedAt: f.item.candidate.chunk.artifactCreatedAt,
          exactPhraseMatched: f.exactPhraseMatched,
          payload: f,
        }))
      );
      for (const r of reranked) {
        rerankMap.set(r.id, {
          score: r.score,
          signals: r.signals,
          headingMatched: r.headingMatched,
          exactPhraseMatched: r.exactPhraseMatched,
        });
      }
      ordered = reranked.map((r, idx) => ({
        ...r.payload,
        hybridRank: idx + 1,
        finalScore: r.score,
      }));
    }
    const rerankingLatencyMs = plan.useReranker ? Math.round(performance.now() - rerankStart) : 0;

    // ── Stage 9: Thresholding & Pagination ───────────────────────────────────
    const minScore = typeof request.minScore === 'number' ? request.minScore : 0;
    const filteredOrdered = minScore > 0 ? ordered.filter((r) => r.finalScore >= minScore) : ordered;
    const total = filteredOrdered.length;
    const pageSlice = filteredOrdered.slice(offset, offset + topK);

    // ── Stage 10: Evidence Compilation (Zero Fabricated Citations) ───────────
    const compilableHits: CompilableHit[] = pageSlice.map((entry) => ({
      chunk: entry.item.candidate.chunk,
      artifactFilename: entry.item.candidate.artifactFilename,
      artifactCategory: entry.item.candidate.artifactCategory,
      artifactFileExtension: entry.item.candidate.artifactFileExtension,
      artifactMetadata: entry.item.candidate.artifactMetadata,
      matchedCells: entry.item.matchedCells,
      spaceId: entry.item.spaceId,
      governanceRepresentation: entry.item.governanceRepresentation,
      isTrainingBlocked: entry.item.isTrainingBlocked,
      retrievalMethod: entry.methods.join('+') || effectiveMode,
      scores: {
        finalScore: entry.finalScore,
        keywordScore: entry.lexicalScore ?? undefined,
        semanticScore: entry.semanticScore ?? undefined,
        structuredScore: entry.structuredScore ?? undefined,
      },
    }));

    const evidenceRefs = await this.evidenceCompiler.compile({
      tenantId: request.tenantId,
      queryText: request.query,
      hits: compilableHits,
    });

    const results: GovernedRetrievalResultItem[] = pageSlice.map((entry, idx) => {
      const ch = entry.item.candidate.chunk;
      const rr = rerankMap.get(entry.id);
      const firstPage =
        Array.isArray(ch.pageNumbers) &&
        ch.pageNumbers.length > 0 &&
        Number.isFinite(ch.pageNumbers[0])
          ? Number(ch.pageNumbers[0])
          : null;

      const explanationParts: string[] = [];
      if (entry.lexicalRank !== null) {
        explanationParts.push(`lexical #${entry.lexicalRank} (BM25 ${entry.lexicalScore?.toFixed(2)})`);
      }
      if (entry.semanticRank !== null) {
        explanationParts.push(`semantic #${entry.semanticRank} (cos ${entry.semanticScore?.toFixed(3)})`);
      }
      if (entry.structuredRank !== null) {
        explanationParts.push(`structured #${entry.structuredRank}`);
      }
      if (rr?.exactPhraseMatched || entry.exactPhraseMatched) {
        explanationParts.push('exact phrase boost');
      }
      if (rr?.headingMatched) {
        explanationParts.push('heading match');
      }

      return {
        chunkId: ch.chunkId,
        document: entry.item.candidate.artifactFilename,
        fileCategory: entry.item.candidate.artifactCategory,
        fileExtension: entry.item.candidate.artifactFileExtension,
        chunkType: ch.chunkType,
        sectionHeading: ch.sectionHeading,
        headingPath: ch.headingPath,
        page: firstPage,
        pageNumbers: ch.pageNumbers,
        text: ch.contentText,
        matchedCells: entry.item.matchedCells,
        spaceId: entry.item.spaceId,
        governanceRepresentation: entry.item.governanceRepresentation,
        isTrainingBlocked: entry.item.isTrainingBlocked,
        retrieval: {
          lexicalRank: entry.lexicalRank,
          semanticRank: entry.semanticRank,
          structuredRank: entry.structuredRank,
          hybridRank: idx + 1,
          method: entry.methods.join('+') || effectiveMode,
          score: entry.finalScore,
          lexicalScore: entry.lexicalScore,
          semanticScore: entry.semanticScore,
          structuredScore: entry.structuredScore,
          rrfScore: entry.rrfScore,
          rerankScore: rr ? rr.score : null,
        },
        explanation: {
          summary: explanationParts.join(' · ') || effectiveMode,
          bm25: entry.item.bm25Explanation,
          exactPhraseMatched: Boolean(rr?.exactPhraseMatched || entry.exactPhraseMatched),
          headingMatched: Boolean(rr?.headingMatched),
          rerankSignals: rr?.signals,
        },
        evidence: evidenceRefs[idx],
      };
    });

    const response: GovernedRetrievalResponse = {
      retrievalId,
      query: request.query,
      normalizedQuery: normalizedQuery.normalized,
      modeRequested: requestedMode,
      modeUsed: effectiveMode,
      results,
      total,
      telemetry: {
        latencyMs: Math.round(performance.now() - startedAt),
        embeddingLatencyMs: semanticOutcome.embeddingLatencyMs,
        rerankingLatencyMs,
        candidateCount: unified.size,
        resultCount: results.length,
        authorizedSpaces: authorizedSpaceIds.length,
        authorizedDocuments: authorizedDocs.length,
        excludedDocumentsFiltered,
        redactedDocumentsServed,
        cacheHit: false,
        embeddingAvailable: semanticOutcome.available,
        degradedToLexical,
        rerankerUsed,
      },
      warnings,
    };

    // ── Stage 11: Cache Store + Run History + Metadata Audit ─────────────────
    this.cache.set(
      cacheKey,
      {tenantId: request.tenantId, spaceIds: authorizedSpaceIds},
      response
    );
    await this.recordRunAndAudit(
      request,
      actorType,
      actorId,
      authorizedSpaceIds,
      normalizedQuery.normalized,
      effectiveMode,
      response
    );

    void emitObservedTrace({
      tenantId: request.tenantId,
      projectId: request.projectId ?? null,
      actorType,
      actorId,
      operationType: 'retrieval',
      status: 'ok',
      retrievalStrategy: effectiveMode,
      spaceId: authorizedSpaceIds[0] ?? null,
      evidenceRefs: response.results.map((r) => r.evidence?.evidenceId).filter(Boolean) as string[],
      estimatedCostUsd: semanticOutcome.estimatedCostUsd ?? 0,
      costSource: semanticOutcome.estimatedCostUsd ? 'estimated' : 'unknown',
      durationMs: response.telemetry.latencyMs,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        retrievalId,
        resultCount: response.results.length,
        candidateCount: response.telemetry.candidateCount,
        degradedToLexical,
        cacheHit: false,
      },
    });

    return response;
  }

  async listHistory(
    tenantId: string,
    options?: {limit?: number; offset?: number; actorId?: string | null}
  ): Promise<{runs: RetrievalRunRecord[]; total: number}> {
    return this.store.listRetrievalRuns(tenantId, options);
  }

  /**
   * Retrieves a historical retrieval run record after strictly enforcing tenant
   * ownership and re-authorizing referenced Knowledge Spaces so revoked access
   * never leaks past result metadata.
   */
  async getResultByIdAuthorized(input: {
    tenantId: string;
    retrievalId: string;
    userId?: string | null;
    apiKeyId?: string | null;
    orgRole?: string | null;
    authMode?: 'api_key' | 'admin_key' | 'preview_session' | 'customer_session';
    projectId?: string | null;
  }): Promise<{run: RetrievalRunRecord | null; forbidden?: boolean}> {
    const res = await this.store.getRetrievalRunById(input.tenantId, input.retrievalId);
    if (res.forbidden) return {run: null, forbidden: true};
    if (!res.run) return {run: null};

    // Filter resultsSummary strictly to spaces/versions currently authorized
    const allowedSpaces = new Set<string>();
    for (const spId of res.run.spaceIds) {
      const auth = await authorizeKnowledgeAccess(this.spacesService.store, {
        tenantId: input.tenantId,
        spaceId: spId,
        userId: input.userId,
        apiKeyId: input.apiKeyId,
        orgRole: input.orgRole,
        authMode: input.authMode,
        projectId: input.projectId,
        purpose: 'retrieval',
      });
      if (auth.authorized) allowedSpaces.add(spId);
    }

    const authorizedSummary: RetrievalRunRecord['resultsSummary'] = [];
    for (const item of res.run.resultsSummary) {
      if (!allowedSpaces.has(item.spaceId)) continue;
      const docAuth = await authorizeKnowledgeAccess(this.spacesService.store, {
        tenantId: input.tenantId,
        spaceId: item.spaceId,
        artifactVersionId: item.artifactVersionId,
        userId: input.userId,
        apiKeyId: input.apiKeyId,
        orgRole: input.orgRole,
        authMode: input.authMode,
        projectId: input.projectId,
        purpose: 'retrieval',
      });
      if (docAuth.authorized) {
        authorizedSummary.push(item);
      }
    }

    return {
      run: {
        ...res.run,
        resultsSummary: authorizedSummary,
      },
    };
  }

  private async resolveCandidateSpaceIds(request: GovernedRetrievalRequest): Promise<string[]> {
    if (Array.isArray(request.spaceIds) && request.spaceIds.length > 0) {
      return Array.from(new Set(request.spaceIds.filter((s) => typeof s === 'string' && s.trim().length > 0)));
    }
    const spaces = await this.spacesService.listSpaces(request.tenantId, {
      includeArchived: false,
    });
    return spaces.map((s) => s.spaceId);
  }

  private async executeSemanticWithTimeout(input: {
    tenantId: string;
    query: string;
    authorizedVersionToScope: Map<string, {spaceId: string; isTrainingBlocked: boolean}>;
    filters: GovernedRetrievalRequest['filters'];
    limit: number;
    timeoutMs: number;
  }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(250, input.timeoutMs));
    try {
      return await this.vectorEngine.search({
        tenantId: input.tenantId,
        query: input.query,
        authorizedVersionToScope: input.authorizedVersionToScope,
        filters: input.filters,
        limit: input.limit,
        signal: controller.signal,
      });
    } catch (err) {
      return {
        available: false,
        results: [],
        embeddingLatencyMs: 0,
        estimatedCostUsd: 0,
        degradedReason:
          err instanceof Error ? err.message : 'Semantic retrieval timed out or failed.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async executeAuthorizedStructuredSearch(input: {
    tenantId: string;
    query: string;
    authorizedVersionToScope: Map<string, {spaceId: string; isTrainingBlocked: boolean}>;
    redactedChunks: Array<{
      candidate: ChunkWithArtifactInfo;
      spaceId: string;
      isTrainingBlocked: boolean;
    }>;
    filters: GovernedRetrievalRequest['filters'];
    limit: number;
  }): Promise<
    Array<{
      candidate: StructuredChunkHit;
      spaceId: string;
      governanceRepresentation: 'included' | 'redacted';
      isTrainingBlocked: boolean;
      matchedCells: StructuredCellMatch[];
      score: number;
    }>
  > {
    const out: Array<{
      candidate: StructuredChunkHit;
      spaceId: string;
      governanceRepresentation: 'included' | 'redacted';
      isTrainingBlocked: boolean;
      matchedCells: StructuredCellMatch[];
      score: number;
    }> = [];

    const allowedVersions = Array.from(input.authorizedVersionToScope.keys());
    if (allowedVersions.length > 0) {
      const hits = await this.structuredRetriever.search({
        tenantId: input.tenantId,
        query: input.query,
        filters: {
          ...(input.filters ?? {}),
          artifactVersionIds: allowedVersions,
        },
        limit: input.limit,
      });
      for (const h of hits) {
        const scope = input.authorizedVersionToScope.get(h.chunk.artifactVersionId);
        if (!scope) continue;
        out.push({
          candidate: h,
          spaceId: scope.spaceId,
          governanceRepresentation: 'included',
          isTrainingBlocked: scope.isTrainingBlocked,
          matchedCells: h.matchedCells,
          score: h.score,
        });
      }
    }

    // Simple safe table match on redacted in-memory table chunks
    const reqCols = (input.filters?.tableColumns ?? []).map((c) => c.toLowerCase());
    if (input.redactedChunks.length > 0 && (reqCols.length > 0 || input.filters?.cellFilters?.length)) {
      for (const rc of input.redactedChunks) {
        if (rc.candidate.chunk.chunkType !== 'table') continue;
        const headers = Array.isArray(rc.candidate.chunk.contentJson?.headers)
          ? (rc.candidate.chunk.contentJson.headers as unknown[]).map((h) => String(h ?? ''))
          : [];
        if (reqCols.length > 0) {
          const allPresent = reqCols.every((col) =>
            headers.some((h) => h.toLowerCase() === col || h.toLowerCase().includes(col))
          );
          if (!allPresent) continue;
        }
        out.push({
          candidate: {...rc.candidate, score: 0.65, matchedCells: []},
          spaceId: rc.spaceId,
          governanceRepresentation: 'redacted',
          isTrainingBlocked: rc.isTrainingBlocked,
          matchedCells: [],
          score: 0.65,
        });
      }
    }

    out.sort((a, b) => b.score - a.score);
    return out.slice(0, input.limit);
  }

  private async filterBlockLevelDeniedChunks(
    request: GovernedRetrievalRequest,
    unified: Map<string, UnifiedCandidate>
  ): Promise<Set<string>> {
    const blocked = new Set<string>();
    for (const [chunkId, entry] of unified.entries()) {
      const blockIds = entry.candidate.chunk.sourceBlockIds;
      if (!blockIds || blockIds.length === 0) continue;

      for (const blockId of blockIds) {
        // Fast check: only invoke full authorizeKnowledgeAccess when block-level rules or decisions exist
        const blockPerms = await this.spacesService.store.listPermissionsForResource(
          request.tenantId,
          'block',
          blockId
        );
        const blockDecision = await this.spacesService.store.getLatestBlockGovernanceDecision(
          request.tenantId,
          entry.spaceId,
          entry.candidate.chunk.artifactVersionId,
          blockId
        );
        if (blockPerms.length === 0 && !blockDecision) continue;

        const blockAuth = await authorizeKnowledgeAccess(this.spacesService.store, {
          tenantId: request.tenantId,
          spaceId: entry.spaceId,
          artifactVersionId: entry.candidate.chunk.artifactVersionId,
          blockId,
          userId: request.userId,
          apiKeyId: request.apiKeyId,
          orgRole: request.orgRole,
          authMode: request.authMode,
          projectId: request.projectId,
          purpose: 'retrieval',
          ipAddress: request.ipAddress,
          userAgent: request.userAgent,
        });

        if (!blockAuth.authorized) {
          blocked.add(chunkId);
          break;
        }
        if (blockAuth.isTrainingBlocked) {
          entry.isTrainingBlocked = true;
        }
      }
    }
    return blocked;
  }

  private async recordRunAndAudit(
    request: GovernedRetrievalRequest,
    actorType: 'user' | 'api_key' | 'system',
    actorId: string,
    authorizedSpaceIds: string[],
    queryNormalized: string,
    modeUsed: string,
    response: GovernedRetrievalResponse
  ): Promise<void> {
    const now = new Date().toISOString();
    const runRecord: RetrievalRunRecord = {
      retrievalId: response.retrievalId,
      tenantId: request.tenantId,
      projectId: request.projectId ?? null,
      actorType,
      actorId,
      spaceIds: authorizedSpaceIds,
      queryText: request.query.slice(0, 512),
      queryNormalized,
      modeRequested: response.modeRequested,
      modeUsed,
      topK: Math.min(100, Math.max(1, Math.trunc(request.topK ?? 10))),
      candidateCount: response.telemetry.candidateCount,
      resultCount: response.telemetry.resultCount,
      cacheHit: response.telemetry.cacheHit,
      rerankerUsed: response.telemetry.rerankerUsed,
      embeddingAvailable: response.telemetry.embeddingAvailable,
      degradedToLexical: response.telemetry.degradedToLexical,
      latencyMs: response.telemetry.latencyMs,
      embeddingLatencyMs: response.telemetry.embeddingLatencyMs,
      rerankingLatencyMs: response.telemetry.rerankingLatencyMs,
      evidenceIds: response.results.map((r) => r.evidence.evidenceId),
      resultsSummary: response.results.map((r) => ({
        chunkId: r.chunkId,
        spaceId: r.spaceId,
        artifactVersionId: r.evidence.artifactVersionId,
        extractionId: r.evidence.extractionId,
        document: r.document,
        page: r.page,
        hybridRank: r.retrieval.hybridRank,
        lexicalRank: r.retrieval.lexicalRank,
        semanticRank: r.retrieval.semanticRank,
        score: r.retrieval.score,
        method: r.retrieval.method,
        governanceRepresentation: r.governanceRepresentation,
        isTrainingBlocked: r.isTrainingBlocked,
      })),
      errorCode: null,
      createdAt: now,
    };

    try {
      await this.store.saveRetrievalRun(runRecord);
    } catch {
      // Do not fail retrieval response if history write encounters transient issue
    }

    // Metadata-only audit log (never logs raw document text)
    try {
      await this.spacesService.store.logAccessAudit({
        tenantId: request.tenantId,
        spaceId: authorizedSpaceIds.length === 1 ? authorizedSpaceIds[0] : null,
        artifactVersionId: null,
        action: 'retrieval_search',
        actorType,
        actorId,
        purpose: 'retrieval',
        decision: 'ALLOWED',
        metadata: {
          retrievalId: response.retrievalId,
          modeRequested: response.modeRequested,
          modeUsed,
          authorizedSpacesCount: authorizedSpaceIds.length,
          resultCount: response.telemetry.resultCount,
          excludedFiltered: response.telemetry.excludedDocumentsFiltered,
          redactedServed: response.telemetry.redactedDocumentsServed,
          cacheHit: response.telemetry.cacheHit,
          latencyMs: response.telemetry.latencyMs,
        },
        ipAddress: request.ipAddress ?? null,
        userAgent: request.userAgent ?? null,
      });
    } catch {
      // Non-fatal metadata log error
    }
  }
}
