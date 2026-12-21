/**
 * OriginZero Model Intelligence — Retrieval & Indexing REST API Router (`/api/model-intelligence`).
 *
 * All search endpoints route through the fail-closed Phase 4 `RetrievalService`,
 * strictly using authenticated `req.tenant` (never trusting body `tenantId`).
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import type {HybridRetriever} from './hybridRetriever.ts';
import type {RetrievalService} from './retrievalService.ts';
import type {RetrievalStore} from './retrievalStore.ts';
import type {IndexingService} from '../indexing/indexingService.ts';
import type {RetrievalEvaluationService} from '../evaluation/evaluationService.ts';
import type {GovernedRetrievalRequest, RetrievalSearchMode} from './types.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant?.tenantId) {
    throw new Error('Authentication required.');
  }
  return req.tenant;
}

function buildGovernedRequest(
  req: RequestWithTenant,
  tenant: TenantContext,
  forcedMode?: RetrievalSearchMode
): GovernedRetrievalRequest {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
  // Never accept tenantId from untrusted request bodies
  const query = typeof body.query === 'string' ? body.query : '';
  const requestedMode: RetrievalSearchMode =
    forcedMode ??
    (body.mode === 'keyword' || body.mode === 'semantic' || body.mode === 'structured' || body.mode === 'hybrid'
      ? body.mode
      : 'hybrid');

  const rawSpaceIds = Array.isArray(body.spaceIds)
    ? body.spaceIds.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
    : typeof body.spaceId === 'string' && body.spaceId.trim().length > 0
      ? [body.spaceId.trim()]
      : undefined;

  const rawTopK = typeof body.topK === 'number' ? body.topK : typeof body.limit === 'number' ? body.limit : 10;
  const rawOffset = typeof body.offset === 'number' ? body.offset : 0;

  return {
    tenantId: tenant.tenantId,
    projectId: tenant.projectId ?? null,
    userId: tenant.userId ?? null,
    apiKeyId: tenant.apiKeyId ?? null,
    orgRole: (tenant as any).orgRole ?? (tenant as any).role ?? null,
    authMode: tenant.authMode,
    query,
    spaceIds: rawSpaceIds,
    mode: requestedMode,
    topK: Math.min(100, Math.max(1, Math.trunc(rawTopK))),
    offset: Math.max(0, Math.trunc(rawOffset)),
    filters: body.filters && typeof body.filters === 'object' ? body.filters : {},
    minScore: typeof body.minScore === 'number' ? body.minScore : undefined,
    exactMatchPriority:
      typeof body.exactMatchPriority === 'boolean' ? body.exactMatchPriority : undefined,
    rerank: typeof body.rerank === 'boolean' ? body.rerank : undefined,
    bm25: body.bm25 && typeof body.bm25 === 'object' ? body.bm25 : undefined,
    rrf: body.rrf && typeof body.rrf === 'object' ? body.rrf : undefined,
    bypassCache: body.bypassCache === true,
    ipAddress: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function sendSafeError(res: Response, err: unknown, fallbackCode: string, fallbackMessage: string) {
  const status = typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 500;
  const message =
    status >= 500
      ? fallbackMessage
      : err instanceof Error
        ? err.message
        : fallbackMessage;
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : fallbackCode;
  return res.status(status).json({error: message, code});
}

export function createRetrievalRouter(options: {
  store: RetrievalStore;
  hybridRetriever: HybridRetriever;
  retrievalService?: RetrievalService;
  indexingService: IndexingService;
  evaluationService?: RetrievalEvaluationService;
  beforeSearch?: Middleware;
}) {
  const router = express.Router();
  const {store, hybridRetriever, retrievalService, indexingService, evaluationService, beforeSearch} =
    options;

  const searchGuard: Middleware = beforeSearch ?? ((_req, _res, next) => next());

  // GET /api/model-intelligence/retrieval/capabilities
  router.get('/retrieval/capabilities', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      resolveTenant(req);
      if (retrievalService) {
        return res.json(retrievalService.getCapabilities());
      }
      return res.json({
        modes: ['hybrid', 'keyword', 'semantic', 'structured'],
        chunkingStrategies: [
          'fixed_size',
          'recursive_structural',
          'heading_aware',
          'table_aware',
          'page_aware',
        ],
        lexicalEngine: {
          driver: store.resolveBackend().driver === 'postgres' ? 'postgres_tsvector' : 'sqlite_fts5',
          bm25Supported: true,
          exactPhraseSupported: true,
          prefixSupported: true,
        },
        semanticEngine: {
          available: false,
          provider: 'none',
          modelName: 'unconfigured',
          modelVersion: '0',
          dimensions: 0,
          storageBackend: 'sqlite_in_process_scan',
          notes: 'RetrievalService not configured.',
        },
        reranking: {
          defaultReranker: 'deterministic_native_v1',
          externalApiRequired: false,
        },
        governanceBoundary: 'authorizeKnowledgeAccess',
        cache: {enabled: false, ttlMs: 0, maxEntries: 0},
      });
    } catch (err) {
      return sendSafeError(res, err, 'CAPABILITIES_ERROR', 'Unable to fetch retrieval capabilities.');
    }
  });

  const handleGovernedSearch = (forcedMode?: RetrievalSearchMode) =>
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        const query = req.body?.query;
        if (typeof query !== 'string' || query.trim().length === 0) {
          return res.status(400).json({error: 'Query string is required.', code: 'INVALID_QUERY'});
        }

        if (retrievalService) {
          const governedReq = buildGovernedRequest(req, tenant, forcedMode);
          const response = await retrievalService.search(governedReq);

          // Include backward-compatible `hits` / `hitsCount` alongside Phase 4 `results`
          const compatHits = response.results.map((item) => ({
            candidate: {
              chunk: {
                chunkId: item.chunkId,
                artifactId: item.evidence.artifactId,
                artifactVersionId: item.evidence.artifactVersionId,
                extractionId: item.evidence.extractionId,
                chunkType: item.chunkType,
                sectionHeading: item.sectionHeading,
                headingPath: item.headingPath,
                pageNumbers: item.pageNumbers,
                contentText: item.text,
                sourceBlockIds: item.evidence.blockIds,
              },
              artifactFilename: item.document,
              artifactCategory: item.fileCategory,
              artifactFileExtension: item.fileExtension,
              score: item.retrieval.score,
            },
            matchedCells: item.matchedCells,
            retrievalMethod: item.retrieval.method,
            scores: {
              finalScore: item.retrieval.score,
              keywordScore: item.retrieval.lexicalScore ?? undefined,
              semanticScore: item.retrieval.semanticScore ?? undefined,
              structuredScore: item.retrieval.structuredScore ?? undefined,
              rrfScore: item.retrieval.rrfScore ?? undefined,
            },
          }));

          return res.json({
            ...response,
            hitsCount: compatHits.length,
            hits: compatHits,
          });
        }

        // Legacy fallback only when retrievalService wasn't injected
        const {topK, filters, mode, weights} = req.body || {};
        const searchResult = await hybridRetriever.search({
          tenantId: tenant.tenantId,
          query,
          mode: forcedMode ?? mode ?? 'hybrid',
          limit: typeof topK === 'number' ? topK : 5,
          offset: 0,
          filters: filters ?? {},
          weights: weights ?? undefined,
        });

        return res.json({
          query,
          hitsCount: searchResult.hits.length,
          total: searchResult.total,
          modeUsed: searchResult.modeUsed,
          hits: searchResult.hits,
        });
      } catch (err) {
        return sendSafeError(res, err, 'SEARCH_ERROR', 'Retrieval request failed.');
      }
    };

  // POST /api/model-intelligence/retrieval/search (and specialized mode routes)
  router.post('/retrieval/search', searchGuard, handleGovernedSearch());
  router.post('/retrieval/search/hybrid', searchGuard, handleGovernedSearch('hybrid'));
  router.post('/retrieval/search/lexical', searchGuard, handleGovernedSearch('keyword'));
  router.post('/retrieval/search/semantic', searchGuard, handleGovernedSearch('semantic'));

  // POST /api/model-intelligence/retrieval/context
  router.post('/retrieval/context', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const {query} = req.body || {};
      if (!query || typeof query !== 'string' || !query.trim()) {
        return res.status(400).json({error: 'Query string is required.', code: 'INVALID_QUERY'});
      }

      if (retrievalService) {
        const response = await retrievalService.search(buildGovernedRequest(req, tenant));
        return res.json({
          retrievalId: response.retrievalId,
          query,
          contextText: response.results.map((r) => r.text).join('\n\n---\n\n'),
          hitsCount: response.results.length,
          results: response.results,
          telemetry: response.telemetry,
          warnings: response.warnings,
          hits: response.results.map((item) => ({
            candidate: {
              chunk: {
                chunkId: item.chunkId,
                artifactId: item.evidence.artifactId,
                artifactVersionId: item.evidence.artifactVersionId,
                extractionId: item.evidence.extractionId,
                contentText: item.text,
              },
              artifactFilename: item.document,
              score: item.retrieval.score,
            },
            matchedCells: item.matchedCells,
            retrievalMethod: item.retrieval.method,
            scores: {finalScore: item.retrieval.score},
          })),
        });
      }

      const {topK} = req.body || {};
      const searchResult = await hybridRetriever.search({
        tenantId: tenant.tenantId,
        query,
        mode: 'hybrid',
        limit: typeof topK === 'number' ? topK : 5,
        offset: 0,
      });

      return res.json({
        query,
        contextText: searchResult.hits.map((h) => h.candidate.chunk.contentText).join('\n\n---\n\n'),
        hitsCount: searchResult.hits.length,
        hits: searchResult.hits,
      });
    } catch (err) {
      return sendSafeError(res, err, 'CONTEXT_ERROR', 'Unable to build retrieval context.');
    }
  });

  // GET /api/model-intelligence/retrieval/history
  router.get('/retrieval/history', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
      const actorId =
        typeof req.query.actorId === 'string' && req.query.actorId.trim()
          ? req.query.actorId.trim()
          : null;

      if (retrievalService) {
        const result = await retrievalService.listHistory(tenant.tenantId, {
          limit,
          offset,
          actorId,
        });
        return res.json(result);
      }
      const result = await store.listRetrievalRuns(tenant.tenantId, {limit, offset, actorId});
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, 'HISTORY_ERROR', 'Unable to load retrieval history.');
    }
  });

  // GET /api/model-intelligence/retrieval/results/:retrievalId
  router.get('/retrieval/results/:retrievalId', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const {retrievalId} = req.params;
      if (!retrievalId || typeof retrievalId !== 'string') {
        return res.status(400).json({error: 'retrievalId is required.', code: 'INVALID_ID'});
      }

      if (retrievalService) {
        const result = await retrievalService.getResultByIdAuthorized({
          tenantId: tenant.tenantId,
          retrievalId,
          userId: tenant.userId ?? null,
          apiKeyId: tenant.apiKeyId ?? null,
          orgRole: (tenant as any).orgRole ?? (tenant as any).role ?? null,
          authMode: tenant.authMode,
          projectId: tenant.projectId ?? null,
        });
        if (result.forbidden) {
          return res.status(403).json({error: 'Forbidden: retrieval run belongs to another workspace.', code: 'FORBIDDEN'});
        }
        if (!result.run) {
          return res.status(404).json({error: 'Retrieval run not found.', code: 'NOT_FOUND'});
        }
        return res.json(result.run);
      }

      const result = await store.getRetrievalRunById(tenant.tenantId, retrievalId);
      if (result.forbidden) {
        return res.status(403).json({error: 'Forbidden: retrieval run belongs to another workspace.', code: 'FORBIDDEN'});
      }
      if (!result.run) {
        return res.status(404).json({error: 'Retrieval run not found.', code: 'NOT_FOUND'});
      }
      return res.json(result.run);
    } catch (err) {
      return sendSafeError(res, err, 'RESULT_ERROR', 'Unable to load retrieval run.');
    }
  });

  // GET /api/model-intelligence/retrieval/evidence/:id
  router.get('/retrieval/evidence/:id', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const evidenceId = req.params.id;
      const resRecord = await store.getEvidenceById(tenant.tenantId, evidenceId);
      if (resRecord.forbidden) {
        return res.status(403).json({error: 'Forbidden: evidence belongs to another workspace.', code: 'FORBIDDEN'});
      }
      if (!resRecord || !resRecord.evidence) {
        return res.status(404).json({error: 'Evidence record not found.', code: 'NOT_FOUND'});
      }
      return res.json(resRecord.evidence);
    } catch (err) {
      return sendSafeError(res, err, 'EVIDENCE_ERROR', 'Unable to load evidence record.');
    }
  });

  // GET /api/model-intelligence/retrieval/chunks/:id
  router.get('/retrieval/chunks/:id', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const chunkId = req.params.id;
      const details = await store.getChunkById(tenant.tenantId, chunkId);
      if (details.forbidden) {
        return res.status(403).json({error: 'Forbidden: chunk belongs to another workspace.', code: 'FORBIDDEN'});
      }
      if (!details || !details.chunk) {
        return res.status(404).json({error: 'Chunk not found.', code: 'NOT_FOUND'});
      }
      return res.json(details);
    } catch (err) {
      return sendSafeError(res, err, 'CHUNK_ERROR', 'Unable to load chunk details.');
    }
  });

  // POST /api/model-intelligence/indexing/run
  router.post('/indexing/run', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const {artifactId, artifactVersionId, extractionId, artifactFilename, artifactCategory} = req.body || {};
      if (!artifactId || !artifactVersionId || !extractionId || !artifactFilename) {
        return res.status(400).json({
          error: 'artifactId, artifactVersionId, extractionId, and artifactFilename are required.',
          code: 'MISSING_PARAMETERS',
        });
      }

      const job = await indexingService.startIndexingJob({
        tenantId: tenant.tenantId,
        projectId: tenant.projectId ?? null,
        artifactId,
        artifactVersionId,
        extractionId,
        artifactFilename,
        artifactCategory,
      });

      return res.json(job);
    } catch (err) {
      return sendSafeError(res, err, 'INDEXING_ERROR', 'Unable to start indexing job.');
    }
  });

  // GET /api/model-intelligence/indexing/status/:id
  router.get('/indexing/status/:id', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const jobId = req.params.id;
      const job = await indexingService.getJobStatus(jobId, tenant.tenantId);
      if (!job) {
        return res.status(404).json({error: 'Indexing job not found.', code: 'NOT_FOUND'});
      }
      return res.json(job);
    } catch (err) {
      return sendSafeError(res, err, 'STATUS_ERROR', 'Unable to load indexing status.');
    }
  });

  // POST /api/model-intelligence/evaluation/run
  router.post('/evaluation/run', searchGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      if (!evaluationService) {
        return res.status(501).json({error: 'Evaluation service not configured.', code: 'NOT_IMPLEMENTED'});
      }
      const {testCases, topK} = req.body || {};
      if (!Array.isArray(testCases) || testCases.length === 0) {
        return res.status(400).json({error: 'testCases array is required.', code: 'INVALID_REQUEST'});
      }

      const suiteResult = await evaluationService.runSuite(
        tenant.tenantId,
        testCases,
        typeof topK === 'number' ? topK : 5
      );

      return res.json(suiteResult);
    } catch (err) {
      return sendSafeError(res, err, 'EVALUATION_ERROR', 'Unable to run retrieval evaluation.');
    }
  });

  return router;
}
