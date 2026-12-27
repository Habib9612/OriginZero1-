/**
 * OriginZero Model Intelligence — Async Ingestion Queue & Worker (BullMQ on Valkey/Redis).
 *
 * Feature-flagged via `ORIGINZERO_ASYNC_INGEST=true` AND `VALKEY_URL` (or `REDIS_URL`).
 * When disabled or unconfigured, uploads remain synchronous (HTTP 201).
 */
import crypto from 'node:crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import {Queue, QueueEvents, Worker, type ConnectionOptions, type Job, type JobsOptions} from 'bullmq';
import {logStructured, type IngestionQueueMetricsSnapshot} from '../../observability/telemetry.ts';
import type {TenantContext} from '../../types.ts';
import type {ExtractionService} from '../extraction/extractionService.ts';
import type {IndexingService} from '../indexing/indexingService.ts';
import {IngestionJobStore, type IngestionJobRecord} from './jobStore.ts';

export const INGESTION_QUEUE_NAME = 'oz-ingestion';

export const DEFAULT_INGESTION_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 1000,
  },
  removeOnComplete: 100,
  removeOnFail: 500,
};

export interface IngestionJobPayload {
  tenantId: string;
  fileId: string;
  vaultObjectKey: string;
}

export interface IngestionQueueCounts {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

export interface IngestionQueueLike {
  add(
    name: string,
    data: IngestionJobPayload,
    opts?: JobsOptions
  ): Promise<{id?: string | number | null}>;
  getJobCounts?(...types: string[]): Promise<Record<string, number>>;
  close(): Promise<void>;
}

export interface IngestionWorkerLike {
  close(): Promise<void>;
}

export interface IngestionQueueEventsLike {
  close(): Promise<void>;
}

const JOB_COUNT_STATES = ['waiting', 'active', 'completed', 'failed', 'delayed'] as const;

function zeroCounts(): IngestionQueueCounts {
  return {waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0};
}

function normalizeQueueCounts(raw: Record<string, unknown> | null | undefined): IngestionQueueCounts {
  const counts = zeroCounts();
  if (!raw) return counts;
  for (const state of JOB_COUNT_STATES) {
    const val = Number(raw[state] ?? 0);
    counts[state] = Number.isFinite(val) && val > 0 ? Math.trunc(val) : 0;
  }
  return counts;
}

let activeIngestionQueueService: IngestionQueueService | null = null;

/**
 * Registers the active IngestionQueueService used by standalone
 * getIngestionQueueCounts() calls when no explicit service is supplied.
 */
export function setActiveIngestionQueueService(service: IngestionQueueService | null): void {
  activeIngestionQueueService = service;
}

/**
 * Returns live BullMQ queue counts for the active (or supplied) ingestion queue.
 * Never throws: returns `null` when async ingest is disabled or the queue is uninitialized.
 */
export async function getIngestionQueueCounts(
  service: IngestionQueueService | null | undefined = activeIngestionQueueService
): Promise<IngestionQueueCounts | null> {
  if (!service) return null;
  return service.getJobCounts();
}

export function isAsyncIngestEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ORIGINZERO_ASYNC_INGEST ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function resolveValkeyConnectionUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = (env.VALKEY_URL ?? env.REDIS_URL ?? '').trim();
  return url || null;
}

export function parseBullMqConnectionOptions(redisUrl: string): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'rediss:' ? 6380 : 6379;
  const dbSegment = parsed.pathname.replace(/^\/+/, '');
  const parsedDb = dbSegment ? Number(dbSegment) : undefined;
  return {
    host: parsed.hostname || '127.0.0.1',
    port: Number.isFinite(port) && port > 0 ? port : 6379,
    ...(parsed.username ? {username: decodeURIComponent(parsed.username)} : {}),
    ...(parsed.password ? {password: decodeURIComponent(parsed.password)} : {}),
    ...(parsedDb !== undefined && Number.isInteger(parsedDb) && parsedDb >= 0 ? {db: parsedDb} : {}),
    ...(parsed.protocol === 'rediss:' ? {tls: {}} : {}),
    maxRetriesPerRequest: null,
  };
}

export class IngestionQueueService {
  readonly jobStore: IngestionJobStore;
  private readonly extractionService: ExtractionService;
  private readonly indexingService: IndexingService;
  private readonly enabled: boolean;
  private readonly redisUrl: string | null;
  private readonly queueOverride?: IngestionQueueLike;
  private queue: IngestionQueueLike | null = null;
  private worker: IngestionWorkerLike | null = null;
  private queueEvents: IngestionQueueEventsLike | null = null;
  // Maintained in memory so Prometheus scraping (formatPrometheusMetrics) remains synchronous.
  private cachedCounts: IngestionQueueCounts = zeroCounts();
  private closed = false;

  constructor(options: {
    jobStore?: IngestionJobStore;
    extractionService: ExtractionService;
    indexingService: IndexingService;
    env?: NodeJS.ProcessEnv;
    enabled?: boolean;
    redisUrl?: string | null;
    queueOverride?: IngestionQueueLike;
  }) {
    const env = options.env ?? process.env;
    this.jobStore = options.jobStore ?? new IngestionJobStore();
    this.extractionService = options.extractionService;
    this.indexingService = options.indexingService;
    this.enabled = options.enabled ?? isAsyncIngestEnabled(env);
    this.redisUrl = options.redisUrl !== undefined ? options.redisUrl : resolveValkeyConnectionUrl(env);
    this.queueOverride = options.queueOverride;
  }

  isFlagEnabled(): boolean {
    return this.enabled;
  }

  hasRedisConfigured(): boolean {
    return Boolean(this.redisUrl || this.queueOverride);
  }

  isActive(): boolean {
    return this.enabled && (Boolean(this.redisUrl) || Boolean(this.queueOverride));
  }

  /**
   * Synchronous metrics snapshot for Prometheus exposition (`formatPrometheusMetrics`).
   * Updated by QueueEvents listeners, enqueue/process hooks, and `getJobCounts()`.
   */
  getMetricsSnapshot(): IngestionQueueMetricsSnapshot {
    if (!this.isActive() || this.closed) {
      return {enabled: false, counts: null};
    }
    return {
      enabled: true,
      counts: {...this.cachedCounts},
    };
  }

  /**
   * Fetches queue depth across waiting/active/completed/failed/delayed states.
   * Returns `null` (without throwing) if async ingest is disabled or the queue is unavailable.
   */
  async getJobCounts(): Promise<IngestionQueueCounts | null> {
    if (!this.isActive() || this.closed) {
      return null;
    }
    const queue = this.queue ?? this.queueOverride ?? null;
    if (!queue) {
      return null;
    }
    if (typeof queue.getJobCounts !== 'function') {
      return {...this.cachedCounts};
    }
    try {
      const raw = await queue.getJobCounts(...JOB_COUNT_STATES);
      const normalized = normalizeQueueCounts(raw);
      this.cachedCounts = normalized;
      return {...normalized};
    } catch (err) {
      logStructured('warn', 'mi_async_ingestion_queue_counts_failed', {
        error: err instanceof Error ? err.message : 'Unable to read queue counts',
      });
      return null;
    }
  }

  private async refreshCachedCountsBestEffort(): Promise<void> {
    if (!this.isActive() || this.closed) return;
    await this.getJobCounts();
  }

  private getOrCreateQueue(): IngestionQueueLike {
    if (this.queue) return this.queue;
    if (this.queueOverride) {
      this.queue = this.queueOverride;
      return this.queue;
    }
    if (!this.redisUrl) {
      throw new Error('VALKEY_URL is required to use BullMQ ingestion queue.');
    }
    const connection = parseBullMqConnectionOptions(this.redisUrl);
    this.queue = new Queue<IngestionJobPayload>(INGESTION_QUEUE_NAME, {
      connection,
      defaultJobOptions: DEFAULT_INGESTION_JOB_OPTIONS,
    });
    return this.queue;
  }

  async enqueue(input: {
    tenantId: string;
    fileId: string;
    vaultObjectKey: string;
  }): Promise<{jobId: string; status: 'queued'; record: IngestionJobRecord}> {
    if (!this.isActive()) {
      throw new Error('Async ingestion queue is not active.');
    }
    const jobId = `ing_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const payload: IngestionJobPayload = {
      tenantId: input.tenantId,
      fileId: input.fileId,
      vaultObjectKey: input.vaultObjectKey,
    };

    const record = await this.jobStore.createJob({
      id: jobId,
      tenantId: input.tenantId,
      fileId: input.fileId,
      status: 'queued',
      attempts: 0,
    });

    const queue = this.getOrCreateQueue();
    await queue.add('ingest', payload, {
      ...DEFAULT_INGESTION_JOB_OPTIONS,
      jobId,
    });
    this.cachedCounts.waiting += 1;
    void this.refreshCachedCountsBestEffort();

    return {jobId, status: 'queued', record};
  }

  async processJob(input: {
    jobId: string;
    payload: IngestionJobPayload;
    attemptsMade?: number;
  }): Promise<IngestionJobRecord> {
    const attemptNumber = Math.max(1, Math.trunc((input.attemptsMade ?? 0) + 1));
    await this.jobStore.updateJob(input.jobId, {
      status: 'processing',
      attempts: attemptNumber,
      error: null,
    });

    const tenant: TenantContext = {
      tenantId: input.payload.tenantId,
      orgId: input.payload.tenantId,
      projectId: null,
      label: 'async-ingestion-worker',
      concurrencyLimit: 1,
      authMode: 'admin_key',
    };

    try {
      const artifact = await this.extractionService.vaultService.getArtifact(tenant, input.payload.fileId);
      if (artifact.projectId) {
        tenant.projectId = artifact.projectId;
      }

      const extracted = await this.extractionService.extractArtifact({
        tenant,
        artifactId: input.payload.fileId,
      });

      const indexingJob = await this.indexingService.startIndexingJob({
        tenantId: input.payload.tenantId,
        projectId: artifact.projectId,
        artifactId: input.payload.fileId,
        artifactVersionId: extracted.extraction.artifactVersionId,
        extractionId: extracted.extraction.extractionId,
        artifactFilename: artifact.sanitizedFilename,
        artifactCategory: artifact.fileCategory,
      });

      if (indexingJob.status === 'failed') {
        throw new Error(indexingJob.errorMessage || 'Indexing job failed.');
      }

      const completed = await this.jobStore.updateJob(input.jobId, {
        status: 'completed',
        attempts: attemptNumber,
        error: null,
      });
      this.cachedCounts.completed += 1;
      void this.refreshCachedCountsBestEffort();

      return completed!;
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
      await this.jobStore.updateJob(input.jobId, {
        status: 'failed',
        attempts: attemptNumber,
        error: message,
      });
      this.cachedCounts.failed += 1;
      void this.refreshCachedCountsBestEffort();
      throw err;
    }
  }

  startWorker(): IngestionWorkerLike | null {
    if (!this.enabled || !this.redisUrl || this.worker || this.closed) {
      return this.worker;
    }
    const connection = parseBullMqConnectionOptions(this.redisUrl);
    const worker = new Worker<IngestionJobPayload>(
      INGESTION_QUEUE_NAME,
      async (job: Job<IngestionJobPayload>) => {
        const jobId = String(job.id || '');
        if (!jobId) {
          throw new Error('Missing BullMQ job ID.');
        }
        await this.processJob({
          jobId,
          payload: job.data,
          attemptsMade: job.attemptsMade,
        });
      },
      {
        connection,
        concurrency: 2,
      }
    );

    worker.on('failed', (job, err) => {
      logStructured('warn', 'mi_async_ingestion_job_failed', {
        jobId: job?.id ? String(job.id) : undefined,
        error: err?.message ?? 'Unknown ingestion error',
      });
    });

    worker.on('error', (err) => {
      logStructured('warn', 'mi_async_ingestion_worker_error', {
        error: err?.message ?? 'Worker error',
      });
    });

    this.worker = worker;

    // Attach QueueEvents listener so the synchronous Prometheus snapshot stays accurate
    // across multiple worker processes sharing the same Valkey/Redis instance.
    if (!this.queueEvents) {
      try {
        const events = new QueueEvents(INGESTION_QUEUE_NAME, {connection});
        const refresh = () => {
          void this.refreshCachedCountsBestEffort();
        };
        events.on('waiting', refresh);
        events.on('active', refresh);
        events.on('completed', refresh);
        events.on('failed', refresh);
        events.on('delayed', refresh);
        events.on('error', (err) => {
          logStructured('warn', 'mi_async_ingestion_queue_events_error', {
            error: err?.message ?? 'QueueEvents error',
          });
        });
        this.queueEvents = events;
      } catch (err) {
        logStructured('warn', 'mi_async_ingestion_queue_events_init_failed', {
          error: err instanceof Error ? err.message : 'Unable to attach QueueEvents',
        });
      }
    }

    // Ensure queue handle exists for count queries and seed initial snapshot.
    try {
      this.getOrCreateQueue();
      void this.refreshCachedCountsBestEffort();
    } catch {}

    return this.worker;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const tasks: Promise<void>[] = [];
    if (this.queueEvents) {
      tasks.push(this.queueEvents.close().catch(() => {}));
      this.queueEvents = null;
    }
    if (this.worker) {
      tasks.push(this.worker.close().catch(() => {}));
      this.worker = null;
    }
    if (this.queue) {
      tasks.push(this.queue.close().catch(() => {}));
      this.queue = null;
    }
    if (activeIngestionQueueService === this) {
      activeIngestionQueueService = null;
    }
    await Promise.all(tasks);
  }
}

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

export function createIngestionJobsRouter(
  jobStore: IngestionJobStore,
  options: {
    beforeRead?: (req: Request, res: Response, next: NextFunction) => void;
    isQueueEnabled?: () => boolean;
  } = {}
) {
  const router = express.Router();
  const readGuard = options.beforeRead ?? ((_req, _res, next) => next());

  // GET /api/model-intelligence/ingestion/jobs
  router.get('/jobs', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = req.tenant;
      if (!tenant?.tenantId) {
        return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
      }
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 50;
      const enabled = options.isQueueEnabled ? Boolean(options.isQueueEnabled()) : false;
      const jobs = await jobStore.listJobsForTenant(tenant.tenantId, limit);
      return res.json({enabled, jobs});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to list ingestion jobs.';
      return res.status(500).json({error: msg, code: 'INGESTION_JOB_ERROR'});
    }
  });

  // GET /api/model-intelligence/ingestion/jobs/:jobId
  router.get('/jobs/:jobId', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = req.tenant;
      if (!tenant?.tenantId) {
        return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
      }
      const jobId = String(req.params.jobId || '').trim();
      if (!jobId || jobId.length > 128) {
        return res.status(400).json({error: 'Invalid job ID.', code: 'INVALID_ID'});
      }

      const lookup = await jobStore.getJobForTenant(jobId, tenant.tenantId);
      if (lookup.forbidden) {
        return res.status(403).json({
          error: 'Forbidden: ingestion job belongs to another tenant.',
          code: 'FORBIDDEN',
        });
      }
      if (!lookup.job) {
        return res.status(404).json({
          error: 'Ingestion job not found.',
          code: 'JOB_NOT_FOUND',
        });
      }

      return res.json({
        ...lookup.job,
        job: lookup.job,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch ingestion job.';
      return res.status(500).json({error: msg, code: 'INGESTION_JOB_ERROR'});
    }
  });

  return router;
}
