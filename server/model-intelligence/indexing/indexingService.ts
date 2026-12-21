/**
 * OriginZero Model Intelligence — Incremental Indexing Service.
 */
import {logStructured} from '../../observability/telemetry.ts';
import {IntelligentChunkingEngine} from '../chunking/chunkingEngine.ts';
import {EmbeddingService} from '../embeddings/embeddingService.ts';
import {KnowledgeGraphEngine} from '../knowledge-graph/knowledgeGraphEngine.ts';
import {EvidenceService} from '../evidence/evidenceService.ts';
import type {RetrievalStore} from '../retrieval/retrievalStore.ts';
import {emitObservedTrace} from '../observability/telemetryHook.ts';
import type {IndexingJobRecord} from '../types/retrievalTypes.ts';

export class IndexingService {
  private readonly store: RetrievalStore;
  private readonly chunkingEngine: IntelligentChunkingEngine;
  private readonly embeddingService: EmbeddingService;
  private readonly knowledgeGraphEngine: KnowledgeGraphEngine;
  private readonly evidenceService: EvidenceService;

  constructor(options: {
    store: RetrievalStore;
    embeddingService: EmbeddingService;
    knowledgeGraphEngine: KnowledgeGraphEngine;
    evidenceService: EvidenceService;
  }) {
    this.store = options.store;
    this.chunkingEngine = new IntelligentChunkingEngine();
    this.embeddingService = options.embeddingService;
    this.knowledgeGraphEngine = options.knowledgeGraphEngine;
    this.evidenceService = options.evidenceService;
  }

  async startIndexingJob(params: {
    tenantId: string;
    projectId?: string | null;
    artifactId: string;
    artifactVersionId: string;
    extractionId: string;
    artifactFilename: string;
    artifactCategory?: string;
  }): Promise<IndexingJobRecord> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const job = await this.store.createIndexingJob({
      tenantId: params.tenantId,
      artifactId: params.artifactId,
      artifactVersionId: params.artifactVersionId,
      extractionId: params.extractionId,
    });
    const jobId = job.jobId;

    await this.store.updateIndexingJob(jobId, {
      status: 'running',
      stage: 'chunking',
    });

    try {
      const details = await this.store.getExtractionDetails(params.tenantId, params.extractionId);
      if (!details || !details.extraction || !details.artifact) {
        throw new Error(`Extraction record or artifact not found for artifact ${params.artifactId}`);
      }

      const blocks = details.blocks;
      const documentVersion = details.version.versionNumber;

      const chunks = this.chunkingEngine.chunkDocument({
        tenantId: params.tenantId,
        projectId: params.projectId ?? null,
        artifactId: params.artifactId,
        artifactVersionId: params.artifactVersionId,
        extractionId: params.extractionId,
        documentVersion,
        artifactCreatedAt: details.artifact.createdAt,
        blocks,
      });

      await this.store.upsertChunksForExtraction({
        tenantId: params.tenantId,
        artifactId: params.artifactId,
        extractionId: params.extractionId,
        activateLatest: true,
        chunks,
      });

      await this.store.updateIndexingJob(jobId, {stage: 'embedding'});
      const embeddingOutcome = await this.embeddingService.processChunks(params.tenantId, chunks);

      await this.store.updateIndexingJob(jobId, {stage: 'knowledge_graph'});
      const kgOutcome = await this.knowledgeGraphEngine.indexChunksIntoGraph({
        tenantId: params.tenantId,
        artifactId: params.artifactId,
        artifactVersionId: params.artifactVersionId,
        extractionId: params.extractionId,
        artifactFilename: params.artifactFilename,
        chunks,
      });

      await this.store.updateIndexingJob(jobId, {
        status: 'completed',
        stage: 'completed',
        chunksTotal: chunks.length,
        chunksCreated: chunks.length,
        estimatedCostUsd: embeddingOutcome.estimatedCostUsd,
        completedAt: new Date().toISOString(),
      });

      const updatedJob = await this.store.getIndexingJob(params.tenantId, jobId);

      logStructured('info', 'ModelIntelligenceIndexingCompleted', {
        jobId,
        artifactId: params.artifactId,
        chunksCount: chunks.length,
        entitiesCount: kgOutcome.entitiesCount,
        edgesCount: kgOutcome.edgesCount,
      });

      void emitObservedTrace({
        tenantId: params.tenantId,
        projectId: params.projectId ?? null,
        operationType: 'knowledge_indexing',
        status: 'ok',
        estimatedCostUsd: embeddingOutcome.estimatedCostUsd ?? 0,
        costSource: embeddingOutcome.estimatedCostUsd ? 'estimated' : 'unknown',
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          jobId,
          artifactId: params.artifactId,
          chunksCount: chunks.length,
          entitiesCount: kgOutcome.entitiesCount,
          edgesCount: kgOutcome.edgesCount,
        },
      });

      return updatedJob.job!;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.store.updateIndexingJob(jobId, {
        status: 'failed',
        stage: 'failed',
        errorMessage: msg,
        completedAt: new Date().toISOString(),
      });

      const failedJob = await this.store.getIndexingJob(params.tenantId, jobId);

      logStructured('warn', 'ModelIntelligenceIndexingFailed', {
        jobId,
        artifactId: params.artifactId,
        error: msg,
      });

      void emitObservedTrace({
        tenantId: params.tenantId,
        projectId: params.projectId ?? null,
        operationType: 'knowledge_indexing',
        status: 'error',
        errorCategory: 'embedding_error',
        errorMessage: msg,
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          jobId,
          artifactId: params.artifactId,
        },
      });

      if (failedJob.job) return failedJob.job;
      throw err;
    }
  }

  async getJobStatus(jobId: string, tenantId: string): Promise<IndexingJobRecord | null> {
    const res = await this.store.getIndexingJob(tenantId, jobId);
    return res.job;
  }
}
