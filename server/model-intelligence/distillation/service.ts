/**
 * OriginZero Model Intelligence — Phase 10 Distillation Bridge Orchestrator.
 *
 * Pipeline:
 *   1. GENERATE  — pull governance-approved source records, call connected teacher
 *                  via modelsService.complete (bounded concurrency, cost tracking)
 *   2. VALIDATE  — score with DatasetQualityEngine, auto-reject below threshold,
 *                  deduplicate by SHA-256 content hash
 *   3. DATASET   — write NEW dataset version with provenance fields; ALL generated
 *                  records enter as 'pending_review' (NEVER auto-approved)
 *   4. TRAIN     — optional (autoTrain:true): delegate to existing FinetuningService
 *                  with provider 'llamafactory' and poll via FinetuningService.getJob
 *   5. EVALUATE  — optional (autoEval:true): run EvaluationService against student
 *                  and teacher on the same dataset version for side-by-side comparison
 *
 * Concurrency:
 *   v1 uses an in-process per-tenant FIFO queue backed by persistent DB status
 *   (ORIGINZERO_DISTILLATION_MAX_CONCURRENT, default 2). This avoids introducing
 *   a mandatory Valkey/BullMQ dependency for single-node deployments.
 */
import crypto from 'node:crypto';
import type {DatasetService} from '../datasets/datasetService.ts';
import type {EvaluationService} from '../evaluation/evaluationService.ts';
import type {FinetuningService} from '../finetuning/finetuningService.ts';
import {isFinetuneProviderEnabled, isTerminalFinetuneStatus} from '../finetuning/types.ts';
import type {ModelsService} from '../models/modelsService.ts';
import {DistillationStore} from './store.ts';
import {
  TEMPLATE_VERSION,
  parseTeacherOutput,
  renderDistillationPrompt,
  validateCustomTemplate,
} from './templates.ts';
import {
  DistillationError,
  deriveTeacherType,
  getDistillationBatchConcurrency,
  getDistillationMaxConcurrent,
  isDistillationEnabled,
  isValidTaskType,
  type CreateDistillationJobInput,
  type DistillationComparisonMetric,
  type DistillationComparisonReport,
  type DistillationJob,
  type DistillationTaskType,
} from './types.ts';

export interface TeacherInvokeResult {
  content: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  actualCostUsd?: number | null;
  estimatedCostUsd?: number | null;
}

export interface DistillationSourceItem {
  sourceRecordId: string;
  context: string;
  artifactId: string;
  artifactVersionId: string;
  spaceId: string;
  sourceFilename: string;
  sourceUrl?: string | null;
  sourceFactId?: string | null;
  governanceState: string;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
}

export interface DistillationServiceDeps {
  store?: DistillationStore;
  datasetService: DatasetService;
  modelsService: ModelsService;
  finetuningService?: FinetuningService;
  evaluationService?: EvaluationService;
  env?: NodeJS.ProcessEnv;
  /** Optional test seam to stub teacher model invocation without touching providers. */
  invokeTeacher?: (input: {
    tenantId: string;
    modelId: string;
    prompt: string;
    signal: AbortSignal;
    source: DistillationSourceItem;
    index: number;
  }) => Promise<TeacherInvokeResult>;
  /** Poll interval (ms) when waiting for FinetuningService jobs; overridable in tests. */
  finetunePollIntervalMs?: number;
  /** Max poll iterations when waiting for FinetuningService jobs. */
  finetuneMaxPolls?: number;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function normalizeForDedup(prompt: string, completion: string): string {
  return `${prompt.toLowerCase().replace(/\s+/g, ' ').trim()}\n---\n${completion
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()}`;
}

function computeInvocationCostCents(result: TeacherInvokeResult): number {
  // 1. Prefer exact LiteLLM / provider response cost (x-litellm-response-cost)
  if (typeof result.actualCostUsd === 'number' && Number.isFinite(result.actualCostUsd) && result.actualCostUsd >= 0) {
    return result.actualCostUsd * 100;
  }
  // 2. Next prefer provider/configured estimated cost
  if (
    typeof result.estimatedCostUsd === 'number' &&
    Number.isFinite(result.estimatedCostUsd) &&
    result.estimatedCostUsd >= 0
  ) {
    return result.estimatedCostUsd * 100;
  }
  // 3. Token-count fallback ($0.002 per 1k tokens = 0.0002 cents per token)
  const inTokens = typeof result.inputTokens === 'number' && result.inputTokens > 0 ? result.inputTokens : 0;
  const outTokens = typeof result.outputTokens === 'number' && result.outputTokens > 0 ? result.outputTokens : 0;
  if (inTokens + outTokens > 0) {
    return (inTokens + outTokens) * 0.0002;
  }
  return 0;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('Cancelled'));
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));

  const runners = Array.from({length: limit}, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

export class DistillationService {
  readonly store: DistillationStore;
  readonly datasetService: DatasetService;
  readonly modelsService: ModelsService;
  readonly finetuningService?: FinetuningService;
  readonly evaluationService?: EvaluationService;
  private readonly env: NodeJS.ProcessEnv;
  private readonly invokeTeacherImpl?: DistillationServiceDeps['invokeTeacher'];
  private readonly finetunePollIntervalMs: number;
  private readonly finetuneMaxPolls: number;

  // In-process per-tenant queue + abort handles for v1 orchestration
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly runningByTenant = new Map<string, Set<string>>();
  private readonly pendingQueueByTenant = new Map<string, Array<{jobId: string; userId?: string | null}>>();
  private readonly jobPromises = new Map<string, Promise<void>>();

  constructor(deps: DistillationServiceDeps) {
    this.store = deps.store ?? new DistillationStore();
    this.datasetService = deps.datasetService;
    this.modelsService = deps.modelsService;
    this.finetuningService = deps.finetuningService;
    this.evaluationService = deps.evaluationService;
    this.env = deps.env ?? process.env;
    this.invokeTeacherImpl = deps.invokeTeacher;
    this.finetunePollIntervalMs = deps.finetunePollIntervalMs ?? 5_000;
    this.finetuneMaxPolls = deps.finetuneMaxPolls ?? 120;
  }

  isEnabled(): boolean {
    return isDistillationEnabled(this.env);
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new DistillationError(
        'Distillation bridge is disabled. Set ORIGINZERO_DISTILLATION_ENABLED=true to enable.',
        404,
        'DISTILLATION_DISABLED'
      );
    }
  }

  async attachLineageStaleness(job: DistillationJob): Promise<DistillationJob> {
    if (!job.datasetId) return job;
    try {
      const summary = await this.datasetService.getStalenessSummary(
        job.tenantId,
        job.datasetId,
        job.datasetVersionId ?? undefined
      );
      if (summary && summary.staleRecords > 0) {
        return {
          ...job,
          staleSourceCount: summary.staleRecords,
          staleMessage: `${summary.staleRecords} source record${summary.staleRecords === 1 ? '' : 's'} changed since this dataset was generated`,
        };
      }
      return {
        ...job,
        staleSourceCount: 0,
        staleMessage: null,
      };
    } catch {
      return job;
    }
  }

  async createJob(input: CreateDistillationJobInput): Promise<DistillationJob> {
    this.assertEnabled();

    const tenantId = input.tenantId?.trim();
    if (!tenantId) {
      throw new DistillationError('Authentication required.', 401, 'UNAUTHENTICATED');
    }

    const teacherModelId = input.teacherModelId?.trim();
    if (!teacherModelId) {
      throw new DistillationError('teacherModelId is required.', 400, 'VALIDATION_ERROR');
    }

    const sourceSpaceId = input.sourceSpaceId?.trim() || null;
    const sourceDatasetId = input.sourceDatasetId?.trim() || null;
    if (!sourceSpaceId && !sourceDatasetId) {
      throw new DistillationError(
        'Either sourceSpaceId or sourceDatasetId is required.',
        400,
        'VALIDATION_ERROR'
      );
    }

    if (!isValidTaskType(input.taskType)) {
      throw new DistillationError(
        `Invalid taskType "${String(input.taskType)}". Expected instruction, chat, or qa.`,
        400,
        'INVALID_TASK_TYPE'
      );
    }

    const targetRecordCount = Math.trunc(Number(input.targetRecordCount));
    if (!Number.isFinite(targetRecordCount) || targetRecordCount < 1 || targetRecordCount > 10_000) {
      throw new DistillationError(
        'targetRecordCount must be an integer between 1 and 10,000.',
        400,
        'VALIDATION_ERROR'
      );
    }

    const qualityThreshold =
      input.qualityThreshold === undefined
        ? 60
        : Math.max(0, Math.min(100, Math.trunc(Number(input.qualityThreshold))));

    let customTemplate: string | null = null;
    if (input.customTemplate !== undefined && input.customTemplate !== null && input.customTemplate.trim() !== '') {
      customTemplate = validateCustomTemplate(input.customTemplate);
    }

    const teacherModel = await this.modelsService.getModel(tenantId, teacherModelId);
    if (!teacherModel) {
      throw new DistillationError(
        'Teacher model not found in this workspace.',
        404,
        'TEACHER_MODEL_NOT_FOUND'
      );
    }

    if (sourceDatasetId) {
      const ds = await this.datasetService.getDataset(tenantId, sourceDatasetId);
      if (!ds) {
        throw new DistillationError('Source dataset not found in this workspace.', 404, 'SOURCE_NOT_FOUND');
      }
    }

    const studentName =
      input.studentName?.trim() ||
      `distilled-${input.taskType}-${new Date().toISOString().slice(0, 10)}`;

    const jobId = `dst_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const job = await this.store.createJob({
      jobId,
      tenantId,
      projectId: input.projectId ?? null,
      teacherModelId,
      teacherType: deriveTeacherType(teacherModel.provider),
      studentName,
      sourceSpaceId,
      sourceDatasetId,
      taskType: input.taskType,
      targetRecordCount,
      qualityThreshold,
      customTemplate,
      templateVersion: TEMPLATE_VERSION,
      autoTrain: Boolean(input.autoTrain),
      autoEval: Boolean(input.autoEval),
      status: 'queued',
      createdByUserId: input.userId ?? null,
    });

    this.enqueueJob(tenantId, jobId, input.userId ?? null);
    return job;
  }

  async listJobs(tenantId: string): Promise<DistillationJob[]> {
    this.assertEnabled();
    const jobs = await this.store.listJobs(tenantId);
    return Promise.all(jobs.map((j) => this.attachLineageStaleness(j)));
  }

  async getJob(tenantId: string, jobId: string): Promise<DistillationJob | null> {
    this.assertEnabled();
    const job = await this.store.getJobById(tenantId, jobId);
    if (!job) return null;
    return this.attachLineageStaleness(job);
  }

  async cancelJob(tenantId: string, jobId: string): Promise<DistillationJob> {
    this.assertEnabled();
    const job = await this.store.getJobById(tenantId, jobId);
    if (!job) {
      throw new DistillationError('Distillation job not found.', 404, 'JOB_NOT_FOUND');
    }

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }

    // Remove from pending queue if not yet started
    const queue = this.pendingQueueByTenant.get(tenantId);
    if (queue) {
      const idx = queue.findIndex((item) => item.jobId === jobId);
      if (idx >= 0) {
        queue.splice(idx, 1);
      }
    }

    // Abort in-flight worker if running
    const controller = this.activeControllers.get(jobId);
    if (controller) {
      controller.abort();
    }

    // Best-effort cancel linked finetune job if in training stage
    if (job.status === 'training' && job.finetuneJobId && this.finetuningService) {
      await this.finetuningService.cancelJob(tenantId, job.finetuneJobId).catch(() => {});
    }

    const updated = await this.store.updateJob(tenantId, jobId, {
      status: 'cancelled',
      completedAt: new Date().toISOString(),
    });
    return updated ?? job;
  }

  async getComparison(tenantId: string, jobId: string): Promise<DistillationComparisonReport> {
    this.assertEnabled();
    const job = await this.store.getJobById(tenantId, jobId);
    if (!job) {
      throw new DistillationError('Distillation job not found.', 404, 'JOB_NOT_FOUND');
    }

    if (!this.evaluationService || !job.evalRunId || !job.teacherEvalRunId) {
      return {
        available: false,
        reason: job.autoEval
          ? 'Evaluation runs have not completed yet for both student and teacher models.'
          : 'Auto-evaluation was not enabled for this distillation job. Run evaluations on both models to compare quality.',
        jobId: job.jobId,
        studentModelId: job.studentModelId,
        teacherModelId: job.teacherModelId,
        evalRunId: job.evalRunId,
        teacherEvalRunId: job.teacherEvalRunId,
        overallRetentionPct: null,
        summaryLine: null,
        metrics: [],
        studentLatencyMs: null,
        teacherLatencyMs: null,
        studentCostUsd: null,
        teacherCostUsd: null,
      };
    }

    const [studentRun, teacherRun] = await Promise.all([
      this.evaluationService.store.getRunById(tenantId, job.evalRunId),
      this.evaluationService.store.getRunById(tenantId, job.teacherEvalRunId),
    ]);

    if (!studentRun || !teacherRun) {
      return {
        available: false,
        reason: 'One or both linked evaluation runs could not be found.',
        jobId: job.jobId,
        studentModelId: job.studentModelId,
        teacherModelId: job.teacherModelId,
        evalRunId: job.evalRunId,
        teacherEvalRunId: job.teacherEvalRunId,
        overallRetentionPct: null,
        summaryLine: null,
        metrics: [],
        studentLatencyMs: null,
        teacherLatencyMs: null,
        studentCostUsd: null,
        teacherCostUsd: null,
      };
    }

    const metricDefs: Array<{key: DistillationComparisonMetric['key']; label: string}> = [
      {key: 'passRatePct', label: 'Pass Rate (%)'},
      {key: 'avgAnswerCorrectness', label: 'Answer Correctness (%)'},
      {key: 'avgFaithfulness', label: 'Faithfulness (%)'},
      {key: 'avgContextRelevance', label: 'Context Relevance (%)'},
      {key: 'avgCitationAccuracy', label: 'Citation Accuracy (%)'},
    ];

    const metrics: DistillationComparisonMetric[] = metricDefs.map(({key, label}) => {
      const teacherScore = Number(teacherRun.metricsSummary?.[key] ?? 0);
      const studentScore = Number(studentRun.metricsSummary?.[key] ?? 0);
      const delta = Number((studentScore - teacherScore).toFixed(2));
      const retentionPct = teacherScore > 0 ? Number(((studentScore / teacherScore) * 100).toFixed(1)) : null;
      return {key, label, teacherScore, studentScore, delta, retentionPct};
    });

    const retentions = metrics
      .map((m) => m.retentionPct)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const overallRetentionPct =
      retentions.length > 0
        ? Number((retentions.reduce((sum, v) => sum + v, 0) / retentions.length).toFixed(1))
        : null;

    return {
      available: true,
      jobId: job.jobId,
      studentModelId: job.studentModelId,
      teacherModelId: job.teacherModelId,
      evalRunId: job.evalRunId,
      teacherEvalRunId: job.teacherEvalRunId,
      overallRetentionPct,
      summaryLine:
        overallRetentionPct !== null
          ? `Student retains ${overallRetentionPct}% of teacher quality`
          : 'Comparison available across completed evaluation runs',
      metrics,
      studentLatencyMs: studentRun.avgLatencyMs,
      teacherLatencyMs: teacherRun.avgLatencyMs,
      studentCostUsd: studentRun.totalCostUsd,
      teacherCostUsd: teacherRun.totalCostUsd,
    };
  }

  /** Wait for a specific job's in-process runner to settle (useful for deterministic tests). */
  async waitForJob(jobId: string): Promise<void> {
    const p = this.jobPromises.get(jobId);
    if (p) await p;
  }

  private enqueueJob(tenantId: string, jobId: string, userId: string | null): void {
    const queue = this.pendingQueueByTenant.get(tenantId) ?? [];
    queue.push({jobId, userId});
    this.pendingQueueByTenant.set(tenantId, queue);
    this.drainQueue(tenantId);
  }

  private drainQueue(tenantId: string): void {
    const maxConcurrent = getDistillationMaxConcurrent(this.env);
    const running = this.runningByTenant.get(tenantId) ?? new Set<string>();
    const queue = this.pendingQueueByTenant.get(tenantId) ?? [];

    while (running.size < maxConcurrent && queue.length > 0) {
      const next = queue.shift()!;
      running.add(next.jobId);
      this.runningByTenant.set(tenantId, running);

      const runner = this.runJobSafely(tenantId, next.jobId, next.userId ?? null).finally(() => {
        running.delete(next.jobId);
        this.activeControllers.delete(next.jobId);
        this.jobPromises.delete(next.jobId);
        this.drainQueue(tenantId);
      });
      this.jobPromises.set(next.jobId, runner);
    }
  }

  private async runJobSafely(tenantId: string, jobId: string, userId: string | null): Promise<void> {
    const current = await this.store.getJobById(tenantId, jobId);
    if (!current || current.status === 'cancelled') {
      return;
    }

    const controller = new AbortController();
    this.activeControllers.set(jobId, controller);

    try {
      await this.executePipeline(current, controller.signal, userId);
    } catch (err) {
      const latest = await this.store.getJobById(tenantId, jobId);
      if (latest?.status === 'cancelled' || controller.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Distillation job failed unexpectedly.';
      await this.store.updateJob(tenantId, jobId, {
        status: 'failed',
        error: message.slice(0, 1000),
        completedAt: new Date().toISOString(),
      });
    }
  }

  private async loadSourceItems(job: DistillationJob): Promise<DistillationSourceItem[]> {
    if (job.sourceDatasetId) {
      const records = await this.datasetService.listRecords(job.tenantId, job.sourceDatasetId, undefined, {
        limit: Math.min(10_000, Math.max(job.targetRecordCount, 100)),
      });
      // Strictly honor platform governance: only INCLUDED, non-blocked, approved records
      const governed = records.filter(
        (r) =>
          !r.sourceMetadata.isTrainingBlocked &&
          r.sourceMetadata.governanceState === 'INCLUDED' &&
          r.validationStatus === 'approved'
      );
      return governed.map((r) => ({
        sourceRecordId: r.recordId,
        context: (r.context && r.context.trim()) || `${r.prompt}\n${r.completion}`.trim(),
        artifactId: r.sourceMetadata.artifactId,
        artifactVersionId: r.sourceMetadata.artifactVersionId,
        spaceId: r.sourceMetadata.spaceId,
        sourceFilename: r.sourceMetadata.sourceFilename,
        sourceUrl: r.sourceUrl ?? r.sourceMetadata.sourceUrl ?? null,
        sourceFactId: r.sourceFactId ?? r.sourceMetadata.sourceFactId ?? null,
        governanceState: r.sourceMetadata.governanceState,
        isRedacted: Boolean(r.sourceMetadata.isRedacted),
        isTrainingBlocked: Boolean(r.sourceMetadata.isTrainingBlocked),
      }));
    }

    if (job.sourceSpaceId) {
      const drafts = await this.datasetService.generator.generateFromSpace({
        tenantId: job.tenantId,
        spaceId: job.sourceSpaceId,
        datasetType: job.taskType === 'qa' ? 'qa' : 'instruction',
        maxRecords: Math.min(10_000, job.targetRecordCount),
      });
      return drafts
        .filter((d) => !d.sourceMetadata.isTrainingBlocked && d.sourceMetadata.governanceState === 'INCLUDED')
        .map((d) => ({
          sourceRecordId: d.externalId,
          context: (d.context && d.context.trim()) || `${d.prompt}\n${d.completion}`.trim(),
          artifactId: d.sourceMetadata.artifactId,
          artifactVersionId: d.sourceMetadata.artifactVersionId,
          spaceId: d.sourceMetadata.spaceId,
          sourceFilename: d.sourceMetadata.sourceFilename,
          sourceUrl: d.sourceUrl ?? d.sourceMetadata.sourceUrl ?? null,
          sourceFactId: d.sourceFactId ?? d.sourceMetadata.sourceFactId ?? null,
          governanceState: d.sourceMetadata.governanceState,
          isRedacted: Boolean(d.sourceMetadata.isRedacted),
          isTrainingBlocked: Boolean(d.sourceMetadata.isTrainingBlocked),
        }));
    }

    return [];
  }

  private async callTeacher(
    job: DistillationJob,
    source: DistillationSourceItem,
    renderedPrompt: string,
    signal: AbortSignal,
    index: number
  ): Promise<TeacherInvokeResult> {
    if (this.invokeTeacherImpl) {
      return this.invokeTeacherImpl({
        tenantId: job.tenantId,
        modelId: job.teacherModelId,
        prompt: renderedPrompt,
        signal,
        source,
        index,
      });
    }

    const {response} = await this.modelsService.complete({
      tenantId: job.tenantId,
      modelId: job.teacherModelId,
      messages: [{role: 'user', content: renderedPrompt}],
      temperature: 0.3,
      signal,
    });
    return {
      content: response.content,
      inputTokens: response.usage?.inputTokens ?? null,
      outputTokens: response.usage?.outputTokens ?? null,
      actualCostUsd: response.actualCostUsd ?? null,
      estimatedCostUsd: response.estimatedCostUsd ?? null,
    };
  }

  private async executePipeline(
    initialJob: DistillationJob,
    signal: AbortSignal,
    userId: string | null
  ): Promise<void> {
    const {tenantId, jobId} = initialJob;

    // ── Stage 1: GENERATE ────────────────────────────────────────────────────
    await this.store.updateJob(tenantId, jobId, {status: 'generating', error: null});

    const sourceItems = await this.loadSourceItems(initialJob);
    if (sourceItems.length === 0) {
      throw new DistillationError(
        'No governance-approved source records found for distillation.',
        400,
        'NO_APPROVED_SOURCES'
      );
    }

    const workItems: DistillationSourceItem[] = [];
    for (let i = 0; i < initialJob.targetRecordCount; i++) {
      workItems.push(sourceItems[i % sourceItems.length]);
    }

    const batchConcurrency = getDistillationBatchConcurrency(this.env);
    let generatedCount = 0;
    let teacherCostCents = 0;

    interface RawCandidate {
      source: DistillationSourceItem;
      templateUsed: string;
      templateVersion: string;
      teacherOutput: string;
      prompt: string;
      completion: string;
    }

    const rawCandidates: Array<RawCandidate | null> = await mapWithConcurrency(
      workItems,
      batchConcurrency,
      async (source, idx) => {
        if (signal.aborted) return null;
        const rendered = renderDistillationPrompt({
          taskType: initialJob.taskType as DistillationTaskType,
          context: source.context,
          customTemplate: initialJob.customTemplate,
        });
        const teacherRes = await this.callTeacher(initialJob, source, rendered.renderedPrompt, signal, idx);
        if (signal.aborted) return null;

        const parsed = parseTeacherOutput(teacherRes.content, initialJob.taskType);
        generatedCount += 1;
        teacherCostCents += computeInvocationCostCents(teacherRes);

        await this.store.updateJob(tenantId, jobId, {
          generatedCount,
          teacherCostCents,
        });

        return {
          source,
          templateUsed: rendered.templateId,
          templateVersion: rendered.templateVersion,
          teacherOutput: teacherRes.content,
          prompt: parsed.prompt,
          completion: parsed.completion,
        };
      }
    );

    if (signal.aborted) return;

    // ── Stage 2: VALIDATE ────────────────────────────────────────────────────
    await this.store.updateJob(tenantId, jobId, {status: 'validating'});

    const seenHashes = new Set<string>();
    const accepted: Array<{
      candidate: RawCandidate;
      qualityScores: ReturnType<DatasetService['qualityEngine']['evaluateRecord']>;
      contentHash: string;
    }> = [];
    let rejectedCount = 0;
    let duplicateCount = 0;

    for (const candidate of rawCandidates) {
      if (!candidate) continue;
      if (!candidate.prompt.trim() || !candidate.completion.trim()) {
        rejectedCount += 1;
        continue;
      }
      const hash = sha256Hex(normalizeForDedup(candidate.prompt, candidate.completion));
      if (seenHashes.has(hash)) {
        duplicateCount += 1;
        continue;
      }

      const sourceMetadata: Record<string, unknown> = {
        artifactId: candidate.source.artifactId,
        artifactVersionId: candidate.source.artifactVersionId,
        spaceId: candidate.source.spaceId,
        blockIds: [],
        chunkIds: [],
        governanceState: candidate.source.governanceState,
        isRedacted: candidate.source.isRedacted,
        isTrainingBlocked: candidate.source.isTrainingBlocked,
        sourceFilename: candidate.source.sourceFilename,
        sourceUrl: candidate.source.sourceUrl ?? null,
        sourceFactId: candidate.source.sourceFactId ?? null,
        sourceRecordId: candidate.source.sourceRecordId,
        sourceRecordIds: [candidate.source.sourceRecordId],
        teacherModelId: initialJob.teacherModelId,
        distillationJobId: jobId,
        templateUsed: candidate.templateUsed,
        templateVersion: candidate.templateVersion,
        teacherOutput: candidate.teacherOutput.slice(0, 4000),
      };

      const qualityScores = this.datasetService.qualityEngine.evaluateRecord({
        prompt: candidate.prompt,
        completion: candidate.completion,
        context: candidate.source.context,
        sourceMetadata,
      });

      if (qualityScores.overallScore < initialJob.qualityThreshold) {
        rejectedCount += 1;
        continue;
      }

      seenHashes.add(hash);
      accepted.push({candidate, qualityScores, contentHash: hash});
    }

    if (signal.aborted) return;

    // ── Stage 3: DATASET ─────────────────────────────────────────────────────
    const generatedAt = new Date().toISOString();
    const dataset = await this.datasetService.createDataset({
      tenantId,
      projectId: initialJob.projectId,
      name: `${initialJob.studentName} (distilled)`,
      description: `Distilled from teacher ${initialJob.teacherModelId} via job ${jobId} (${initialJob.taskType}). Pending human governance review.`,
      datasetType: initialJob.taskType === 'qa' ? 'qa' : 'instruction',
      userId,
    });

    const sourceRecordIds = Array.from(new Set(accepted.map((a) => a.candidate.source.sourceRecordId)));
    const version = await this.datasetService.store.createVersion({
      datasetId: dataset.datasetId,
      tenantId,
      versionNumber: 1,
      recordCount: accepted.length,
      manifest: {
        generator: 'OriginZero Distillation Bridge v1.0',
        distillationJobId: jobId,
        teacherModelId: initialJob.teacherModelId,
        templateVersion: TEMPLATE_VERSION,
        taskType: initialJob.taskType,
        sourceRecordIds,
        qualityThreshold: initialJob.qualityThreshold,
        generatedAt,
        autoApproved: false,
      },
    });

    for (let i = 0; i < accepted.length; i++) {
      const {candidate, qualityScores, contentHash} = accepted[i];
      // Every distilled record MUST enter as pending_review — NEVER auto-approved.
      await this.datasetService.store.saveRecord({
        datasetId: dataset.datasetId,
        versionId: version.versionId,
        tenantId,
        externalId: `dst_${jobId}_${i + 1}_${contentHash.slice(0, 8)}`,
        prompt: candidate.prompt,
        completion: candidate.completion,
        context: candidate.source.context,
        sourceUrl: candidate.source.sourceUrl ?? null,
        sourceFactId: candidate.source.sourceFactId ?? null,
        generationSource: 'synthetic',
        sourceMetadata: {
          artifactId: candidate.source.artifactId,
          artifactVersionId: candidate.source.artifactVersionId,
          spaceId: candidate.source.spaceId,
          blockIds: [],
          chunkIds: [],
          governanceState: candidate.source.governanceState,
          isRedacted: candidate.source.isRedacted,
          isTrainingBlocked: candidate.source.isTrainingBlocked,
          sourceFilename: candidate.source.sourceFilename,
          sourceUrl: candidate.source.sourceUrl ?? null,
          sourceFactId: candidate.source.sourceFactId ?? null,
          sourceRecordId: candidate.source.sourceRecordId,
          sourceRecordIds: [candidate.source.sourceRecordId],
          teacherModelId: initialJob.teacherModelId,
          distillationJobId: jobId,
          templateUsed: candidate.templateUsed,
          templateVersion: candidate.templateVersion,
          teacherOutput: candidate.teacherOutput.slice(0, 4000),
          generatedAt,
          contentHash,
        },
        qualityScores,
        validationStatus: 'pending_review',
        reviewNotes: 'Generated by Distillation Bridge — requires human approval before training export.',
      });
    }

    await this.datasetService.store.updateDatasetStatus(tenantId, dataset.datasetId, 'ready');

    let currentJob =
      (await this.store.updateJob(tenantId, jobId, {
        status: 'dataset_ready',
        generatedCount,
        acceptedCount: accepted.length,
        rejectedCount,
        duplicateCount,
        teacherCostCents,
        datasetId: dataset.datasetId,
        datasetVersionId: version.versionId,
      })) ?? initialJob;

    // ── Stage 4: TRAIN (optional) ────────────────────────────────────────────
    if (!currentJob.autoTrain) {
      await this.store.updateJob(tenantId, jobId, {
        status: 'dataset_ready',
        completedAt: new Date().toISOString(),
      });
      return;
    }

    if (!this.finetuningService || !isFinetuneProviderEnabled('llamafactory', this.env)) {
      await this.store.updateJob(tenantId, jobId, {
        status: 'dataset_ready',
        error:
          'Dataset is ready, but autoTrain was skipped because LLaMA-Factory is disabled (set LLAMAFACTORY_ENABLED=true and approve records before training).',
        completedAt: new Date().toISOString(),
      });
      return;
    }

    // Because distilled records enter as pending_review (human review mandatory),
    // verify whether approved records exist before submitting to FinetuningService.
    const approvedForTrain = await this.datasetService.listRecords(tenantId, dataset.datasetId, version.versionId, {
      status: 'approved',
      limit: 10,
    });
    if (approvedForTrain.length === 0) {
      await this.store.updateJob(tenantId, jobId, {
        status: 'dataset_ready',
        error:
          'Dataset is ready with records pending human review. Approve records in Training Studio before submitting fine-tuning.',
        completedAt: new Date().toISOString(),
      });
      return;
    }

    await this.store.updateJob(tenantId, jobId, {status: 'training'});
    const ftJob = await this.finetuningService.createJob({
      tenantId,
      projectId: currentJob.projectId,
      datasetId: dataset.datasetId,
      versionId: version.versionId,
      provider: 'llamafactory',
      baseModel: currentJob.studentName,
      adapterName: currentJob.studentName,
      datasetFormat: currentJob.taskType === 'chat' ? 'sharegpt' : 'alpaca',
      userId,
    });
    currentJob =
      (await this.store.updateJob(tenantId, jobId, {
        finetuneJobId: ftJob.jobId,
      })) ?? currentJob;

    // Poll existing FinetuningService job-status endpoint (no separate poller engine)
    let polledFt = ftJob;
    for (let attempt = 0; attempt < this.finetuneMaxPolls && !isTerminalFinetuneStatus(polledFt.status); attempt++) {
      await delay(this.finetunePollIntervalMs, signal);
      const next = await this.finetuningService.getJob(tenantId, ftJob.jobId, {sync: true, userId});
      if (!next) break;
      polledFt = next;
    }

    if (polledFt.status !== 'succeeded') {
      throw new DistillationError(
        polledFt.error || `Fine-tuning job ${polledFt.jobId} ended with status "${polledFt.status}".`,
        502,
        'FINETUNE_FAILED'
      );
    }

    currentJob =
      (await this.store.updateJob(tenantId, jobId, {
        studentModelId: polledFt.registeredModelId ?? null,
      })) ?? currentJob;

    // ── Stage 5: EVALUATE (optional) ─────────────────────────────────────────
    if (currentJob.autoEval && this.evaluationService && currentJob.studentModelId) {
      await this.store.updateJob(tenantId, jobId, {status: 'evaluating'});
      const [studentRun, teacherRun] = await Promise.all([
        this.evaluationService.runEvaluation({
          tenantId,
          projectId: currentJob.projectId,
          name: `Distillation Student Eval (${currentJob.studentName})`,
          datasetId: dataset.datasetId,
          versionId: version.versionId,
          modelId: currentJob.studentModelId,
          userId,
        }),
        this.evaluationService.runEvaluation({
          tenantId,
          projectId: currentJob.projectId,
          name: `Distillation Teacher Eval (${currentJob.teacherModelId})`,
          datasetId: dataset.datasetId,
          versionId: version.versionId,
          modelId: currentJob.teacherModelId,
          userId,
        }),
      ]);
      await this.store.updateJob(tenantId, jobId, {
        evalRunId: studentRun.runId,
        teacherEvalRunId: teacherRun.runId,
        status: 'completed',
        completedAt: new Date().toISOString(),
      });
      return;
    }

    await this.store.updateJob(tenantId, jobId, {
      status: 'completed',
      completedAt: new Date().toISOString(),
    });
  }
}
