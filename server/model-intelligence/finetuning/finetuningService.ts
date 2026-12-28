/**
 * OriginZero Model Intelligence — Provider Fine-Tuning Service.
 *
 * Exports approved Training Studio dataset versions via DatasetExporter (chat format -> JSONL),
 * uploads training files and submits fine-tuning jobs to OpenAI / OpenAI-compatible APIs
 * using AES-256-GCM encrypted BYOM credentials decrypted strictly in memory, polls job status,
 * supports cancellation, meters usage idempotently, and registers succeeded fine-tuned models
 * in the tenant's model registry (without duplicating or exposing secrets).
 */
import crypto from 'node:crypto';
import type {DatasetService} from '../datasets/datasetService.ts';
import type {ModelsService} from '../models/modelsService.ts';
import {CredentialVault, sanitizeSecretFromMessage} from '../models/credentialVault.ts';
import {
  readBoundedText,
  safeProviderFetch,
  type EndpointGuardOptions,
} from '../models/endpointGuard.ts';
import type {ModelConfigRecord} from '../models/types.ts';
import type {MeteringService} from '../commercial/meteringService.ts';
import type {QuotaEngine} from '../commercial/quotaEngine.ts';
import {FinetuningStore} from './finetuningStore.ts';
import {
  FinetuneError,
  isCompatibleFinetuneModel,
  isFinetuningEnabled,
  isSupportedFinetuneProvider,
  isTerminalFinetuneStatus,
  mapProviderFinetuneStatus,
  type CreateFinetuneJobInput,
  type FinetuneHyperparameters,
  type FinetuneJobRecord,
  type FinetuneMetrics,
  type FinetuneProviderId,
} from './types.ts';

const DEFAULT_OPENAI_API_BASE = 'https://api.openai.com/v1';

export interface FinetuningServiceDeps {
  store?: FinetuningStore;
  datasetService: DatasetService;
  modelsService: ModelsService;
  vault?: CredentialVault;
  quotaEngine?: QuotaEngine;
  meteringService?: MeteringService;
  guardOptions?: EndpointGuardOptions;
  env?: NodeJS.ProcessEnv;
}

function normalizeOpenAiApiBase(provider: FinetuneProviderId, endpointUrl: string | null): string {
  const raw = (endpointUrl?.trim() || (provider === 'openai' ? DEFAULT_OPENAI_API_BASE : '')).replace(
    /\/+$/,
    ''
  );
  if (!raw) {
    throw new FinetuneError(
      'An endpoint URL is required for openai_compatible fine-tuning providers.',
      400,
      'INVALID_ENDPOINT'
    );
  }
  const withoutChat = raw.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  if (/\/v\d+$/i.test(withoutChat)) {
    return withoutChat;
  }
  return `${withoutChat}/v1`;
}

function buildMultipartBody(
  fields: Array<{name: string; value: string}>,
  file: {name: string; filename: string; contentType: string; content: string}
): {boundary: string; body: string} {
  const boundary = `----ozft${crypto.randomBytes(16).toString('hex')}`;
  const chunks: string[] = [];

  for (const field of fields) {
    chunks.push(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${field.name}"\r\n\r\n` +
        `${field.value}\r\n`
    );
  }

  chunks.push(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\n` +
      `Content-Type: ${file.contentType}\r\n\r\n` +
      `${file.content}\r\n`
  );

  chunks.push(`--${boundary}--\r\n`);
  return {boundary, body: chunks.join('')};
}

function parseJsonSafe(raw: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

function sanitizeSuffix(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
  return cleaned || undefined;
}

function sanitizeHyperparameters(raw?: FinetuneHyperparameters): FinetuneHyperparameters {
  if (!raw || typeof raw !== 'object') return {};
  const out: FinetuneHyperparameters = {};
  if (raw.nEpochs === 'auto' || (typeof raw.nEpochs === 'number' && Number.isInteger(raw.nEpochs) && raw.nEpochs >= 1 && raw.nEpochs <= 50)) {
    out.nEpochs = raw.nEpochs;
  }
  if (raw.batchSize === 'auto' || (typeof raw.batchSize === 'number' && Number.isInteger(raw.batchSize) && raw.batchSize >= 1 && raw.batchSize <= 256)) {
    out.batchSize = raw.batchSize;
  }
  if (
    raw.learningRateMultiplier === 'auto' ||
    (typeof raw.learningRateMultiplier === 'number' &&
      Number.isFinite(raw.learningRateMultiplier) &&
      raw.learningRateMultiplier > 0 &&
      raw.learningRateMultiplier <= 10)
  ) {
    out.learningRateMultiplier = raw.learningRateMultiplier;
  }
  return out;
}

function toProviderHyperparameters(hp: FinetuneHyperparameters): Record<string, unknown> | undefined {
  const mapped: Record<string, unknown> = {};
  if (hp.nEpochs !== undefined) mapped.n_epochs = hp.nEpochs;
  if (hp.batchSize !== undefined) mapped.batch_size = hp.batchSize;
  if (hp.learningRateMultiplier !== undefined) {
    mapped.learning_rate_multiplier = hp.learningRateMultiplier;
  }
  return Object.keys(mapped).length > 0 ? mapped : undefined;
}

function extractProviderErrorMessage(rawText: string, apiKey: string | null): string {
  const parsed = parseJsonSafe(rawText);
  const msg =
    parsed?.error?.message ||
    parsed?.error ||
    parsed?.message ||
    rawText.slice(0, 280) ||
    'Provider request failed.';
  return sanitizeSecretFromMessage(String(msg), [apiKey]);
}

function extractMetricsFromProvider(
  data: Record<string, any>,
  existing: FinetuneMetrics
): FinetuneMetrics {
  const trainedTokens =
    typeof data.trained_tokens === 'number' && Number.isFinite(data.trained_tokens)
      ? data.trained_tokens
      : existing.trainedTokens ?? null;
  const resultFiles = Array.isArray(data.result_files)
    ? data.result_files.filter((x: unknown) => typeof x === 'string')
    : existing.resultFiles;
  const trainingLoss =
    typeof data.metrics?.training_loss === 'number'
      ? data.metrics.training_loss
      : existing.trainingLoss ?? null;
  const validationLoss =
    typeof data.metrics?.validation_loss === 'number'
      ? data.metrics.validation_loss
      : existing.validationLoss ?? null;
  const estimatedFinish =
    data.estimated_finish !== undefined && data.estimated_finish !== null
      ? String(data.estimated_finish)
      : existing.estimatedFinish ?? null;
  const providerStatus = data.status ? String(data.status) : existing.providerStatus ?? null;

  return {
    ...existing,
    trainedTokens,
    resultFiles,
    trainingLoss,
    validationLoss,
    estimatedFinish,
    providerStatus,
  };
}

function extractCostFromProvider(data: Record<string, any>, existing: number | null): number | null {
  if (typeof data.cost === 'number' && Number.isFinite(data.cost) && data.cost >= 0) {
    return Number(data.cost.toFixed(6));
  }
  if (
    typeof data.estimated_cost_usd === 'number' &&
    Number.isFinite(data.estimated_cost_usd) &&
    data.estimated_cost_usd >= 0
  ) {
    return Number(data.estimated_cost_usd.toFixed(6));
  }
  return existing;
}

export class FinetuningService {
  readonly store: FinetuningStore;
  readonly datasetService: DatasetService;
  readonly modelsService: ModelsService;
  private readonly vault: CredentialVault;
  private readonly quotaEngine?: QuotaEngine;
  private readonly meteringService?: MeteringService;
  private readonly guardOptions?: EndpointGuardOptions;
  private readonly env: NodeJS.ProcessEnv;

  constructor(deps: FinetuningServiceDeps) {
    this.store = deps.store ?? new FinetuningStore();
    this.datasetService = deps.datasetService;
    this.modelsService = deps.modelsService;
    this.vault = deps.vault ?? new CredentialVault();
    this.quotaEngine = deps.quotaEngine;
    this.meteringService = deps.meteringService;
    this.guardOptions = deps.guardOptions;
    this.env = deps.env ?? process.env;
  }

  isEnabled(): boolean {
    return isFinetuningEnabled(this.env);
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new FinetuneError(
        'Provider fine-tuning is disabled. Set ORIGINZERO_FINETUNING_ENABLED=true to enable.',
        503,
        'FINETUNING_DISABLED'
      );
    }
  }

  async listCompatibleModels(tenantId: string): Promise<ModelConfigRecord[]> {
    const models = await this.modelsService.store.listModelConfigs(tenantId, {includeDisabled: false});
    return models.filter(isCompatibleFinetuneModel);
  }

  private async resolveModelAndCredential(
    tenantId: string,
    input: {modelId?: string; provider?: string; baseModel?: string}
  ): Promise<{
    provider: FinetuneProviderId;
    baseModel: string;
    credentialId: string | null;
    endpointUrl: string | null;
    apiKey: string | null;
    apiBase: string;
  }> {
    let modelConfig: ModelConfigRecord | null = null;
    if (input.modelId?.trim()) {
      modelConfig = await this.modelsService.store.getModelConfigById(tenantId, input.modelId.trim());
      if (!modelConfig) {
        throw new FinetuneError('Selected BYOM model configuration was not found.', 404, 'MODEL_NOT_FOUND');
      }
      if (!isCompatibleFinetuneModel(modelConfig)) {
        throw new FinetuneError(
          'Selected model must be an enabled openai or openai_compatible model with a valid credential/endpoint.',
          400,
          'INCOMPATIBLE_MODEL'
        );
      }
    } else {
      const compatible = await this.listCompatibleModels(tenantId);
      const requestedProvider = input.provider?.trim();
      if (requestedProvider && !isSupportedFinetuneProvider(requestedProvider)) {
        throw new FinetuneError(
          `Provider "${requestedProvider}" does not support fine-tuning yet. Supported: openai, openai_compatible.`,
          400,
          'UNSUPPORTED_PROVIDER'
        );
      }
      modelConfig =
        (requestedProvider
          ? compatible.find((m) => m.provider === requestedProvider)
          : compatible[0]) ?? null;
      if (!modelConfig) {
        throw new FinetuneError(
          'No compatible BYOM provider key is configured. Add an active OpenAI or OpenAI-compatible model in Connected AI Models first.',
          400,
          'NO_COMPATIBLE_MODEL'
        );
      }
    }

    const provider = modelConfig.provider as FinetuneProviderId;
    const baseModel = input.baseModel?.trim() || modelConfig.modelName;
    if (!baseModel) {
      throw new FinetuneError('baseModel is required.', 400, 'INVALID_BASE_MODEL');
    }

    const apiKey = await this.decryptCredentialForJob(
      tenantId,
      provider,
      modelConfig.credentialId
    );
    const apiBase = normalizeOpenAiApiBase(provider, modelConfig.endpointUrl);

    return {
      provider,
      baseModel,
      credentialId: modelConfig.credentialId,
      endpointUrl: modelConfig.endpointUrl,
      apiKey,
      apiBase,
    };
  }

  private async decryptCredentialForJob(
    tenantId: string,
    provider: FinetuneProviderId,
    credentialId: string | null
  ): Promise<string | null> {
    if (!credentialId) {
      if (provider === 'openai') {
        throw new FinetuneError(
          'An active OpenAI API key credential is required for fine-tuning.',
          400,
          'MISSING_PROVIDER_KEY'
        );
      }
      return null;
    }

    const enc = await this.modelsService.store.getEncryptedCredentialInternal(tenantId, credentialId);
    if (!enc || enc.status !== 'active') {
      throw new FinetuneError(
        'The BYOM credential associated with this model is missing or revoked.',
        400,
        'CREDENTIAL_REVOKED'
      );
    }

    return this.vault.decrypt({
      tenantId,
      provider: enc.provider,
      ciphertextB64: enc.ciphertextB64,
      ivB64: enc.ivB64,
      authTagB64: enc.authTagB64,
    });
  }

  private async registerFineTunedModelIfNeeded(
    job: FinetuneJobRecord,
    userId?: string | null
  ): Promise<FinetuneJobRecord> {
    if (job.status !== 'succeeded' || !job.fineTunedModel || job.registeredModelId) {
      return job;
    }

    const displayName = `${job.fineTunedModel} (Fine-tuned)`;
    const registered = await this.modelsService.store.createModelConfig({
      tenantId: job.tenantId,
      provider: job.provider,
      modelName: job.fineTunedModel,
      displayName,
      endpointUrl: job.endpointUrl,
      credentialId: job.credentialId,
      isDefault: false,
      isEnabled: true,
      createdByUserId: userId ?? job.createdByUserId,
    });

    await this.modelsService.store.logAudit({
      tenantId: job.tenantId,
      resourceType: 'model',
      resourceId: registered.modelId,
      action: 'finetune.model_registered',
      actorType: userId ? 'user' : 'system',
      actorId: userId ?? 'system',
      outcome: 'ALLOWED',
      metadata: {
        finetuneJobId: job.jobId,
        provider: job.provider,
        baseModel: job.baseModel,
        fineTunedModel: job.fineTunedModel,
      },
    });

    const updated = await this.store.updateJob(job.tenantId, job.jobId, {
      registeredModelId: registered.modelId,
    });
    return updated ?? job;
  }

  async createJob(input: CreateFinetuneJobInput): Promise<FinetuneJobRecord> {
    this.assertEnabled();

    const tenantId = input.tenantId?.trim();
    const datasetId = input.datasetId?.trim();
    if (!tenantId) {
      throw new FinetuneError('Tenant context is required.', 401, 'UNAUTHORIZED');
    }
    if (!datasetId) {
      throw new FinetuneError('datasetId is required.', 400, 'VALIDATION_ERROR');
    }

    // 1. Server-side workspace quota check
    if (this.quotaEngine) {
      const quota = await this.quotaEngine.checkQuota({
        tenantId,
        projectedRequests: 1,
      });
      if (!quota.allowed) {
        const status = quota.statusCode ?? (quota.code === 'SPENDING_LIMIT_EXCEEDED' ? 402 : 429);
        throw new FinetuneError(
          quota.reason || 'Workspace usage limit exceeded.',
          status,
          quota.code ?? 'QUOTA_EXCEEDED'
        );
      }
    }

    // 2. Resolve dataset version and verify ownership
    const versions = await this.datasetService.store.listVersions(tenantId, datasetId);
    if (versions.length === 0) {
      throw new FinetuneError('Dataset not found or has no versions.', 404, 'VERSION_NOT_FOUND');
    }
    const targetVersion = input.versionId?.trim()
      ? versions.find((v) => v.versionId === input.versionId?.trim())
      : versions[0];
    if (!targetVersion) {
      throw new FinetuneError('Dataset version not found.', 404, 'VERSION_NOT_FOUND');
    }

    // 3. Resolve compatible BYOM model & decrypt credential in memory only
    const target = await this.resolveModelAndCredential(tenantId, {
      modelId: input.modelId,
      provider: input.provider,
      baseModel: input.baseModel,
    });

    // 4. Export approved records via DatasetExporter ('chat' format) and convert to JSONL
    const exported = await this.datasetService.exportDataset(
      tenantId,
      datasetId,
      targetVersion.versionId,
      'chat'
    );
    let chatEntries: unknown;
    try {
      chatEntries = JSON.parse(exported.body);
    } catch {
      throw new FinetuneError('Failed to serialize dataset export for fine-tuning.', 500, 'EXPORT_ERROR');
    }
    if (!Array.isArray(chatEntries) || chatEntries.length === 0) {
      throw new FinetuneError(
        'Selected dataset version has no approved records eligible for fine-tuning.',
        400,
        'NO_APPROVED_RECORDS'
      );
    }
    const jsonlBody = chatEntries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';

    const hyperparameters = sanitizeHyperparameters(input.hyperparameters);
    const suffix = sanitizeSuffix(input.suffix);
    const authHeaders: Record<string, string> = {};
    if (target.apiKey) {
      authHeaders.Authorization = `Bearer ${target.apiKey}`;
    }

    try {
      // 5. Upload JSONL training file to /v1/files
      const multipart = buildMultipartBody(
        [{name: 'purpose', value: 'fine-tune'}],
        {
          name: 'file',
          filename: `oz-${datasetId}-${targetVersion.versionNumber}.jsonl`,
          contentType: 'application/jsonl',
          content: jsonlBody,
        }
      );
      const uploadCall = await safeProviderFetch({
        provider: target.provider,
        url: `${target.apiBase}/files`,
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': `multipart/form-data; boundary=${multipart.boundary}`,
        },
        body: multipart.body,
        timeoutMs: 60_000,
        guardOptions: this.guardOptions,
      });

      let trainingFileId: string;
      try {
        const raw = await readBoundedText(uploadCall.response.body as ReadableStream<Uint8Array> | null);
        if (!uploadCall.response.ok) {
          throw new FinetuneError(
            `Training file upload failed: ${extractProviderErrorMessage(raw, target.apiKey)}`,
            502,
            'PROVIDER_FILE_UPLOAD_FAILED'
          );
        }
        const parsed = parseJsonSafe(raw);
        if (!parsed?.id || typeof parsed.id !== 'string') {
          throw new FinetuneError(
            'Provider file upload response did not include a file ID.',
            502,
            'PROVIDER_FILE_UPLOAD_FAILED'
          );
        }
        trainingFileId = parsed.id;
      } finally {
        uploadCall.cleanup();
      }

      // 6. Submit fine-tuning job to /v1/fine_tuning/jobs
      const jobPayload: Record<string, unknown> = {
        training_file: trainingFileId,
        model: target.baseModel,
      };
      if (suffix) jobPayload.suffix = suffix;
      const providerHp = toProviderHyperparameters(hyperparameters);
      if (providerHp) jobPayload.hyperparameters = providerHp;

      const createCall = await safeProviderFetch({
        provider: target.provider,
        url: `${target.apiBase}/fine_tuning/jobs`,
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(jobPayload),
        timeoutMs: 45_000,
        guardOptions: this.guardOptions,
      });

      let providerJobData: Record<string, any>;
      try {
        const raw = await readBoundedText(createCall.response.body as ReadableStream<Uint8Array> | null);
        if (!createCall.response.ok) {
          throw new FinetuneError(
            `Fine-tuning job submission failed: ${extractProviderErrorMessage(raw, target.apiKey)}`,
            502,
            'PROVIDER_JOB_CREATE_FAILED'
          );
        }
        const parsed = parseJsonSafe(raw);
        if (!parsed?.id || typeof parsed.id !== 'string') {
          throw new FinetuneError(
            'Provider fine-tuning response did not include a job ID.',
            502,
            'PROVIDER_JOB_CREATE_FAILED'
          );
        }
        providerJobData = parsed;
      } finally {
        createCall.cleanup();
      }

      const jobId = `ftj_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
      const status = mapProviderFinetuneStatus(providerJobData.status);
      const metrics = extractMetricsFromProvider(providerJobData, {
        approvedRecords: chatEntries.length,
      });
      const cost = extractCostFromProvider(providerJobData, null);
      const fineTunedModel =
        typeof providerJobData.fine_tuned_model === 'string' && providerJobData.fine_tuned_model.trim()
          ? providerJobData.fine_tuned_model.trim()
          : null;

      let job = await this.store.createJob({
        jobId,
        tenantId,
        datasetId,
        versionId: targetVersion.versionId,
        provider: target.provider,
        baseModel: target.baseModel,
        credentialId: target.credentialId,
        endpointUrl: target.endpointUrl,
        trainingFileId,
        providerJobId: String(providerJobData.id),
        status,
        fineTunedModel,
        metrics,
        hyperparameters,
        cost,
        error: providerJobData.error?.message
          ? sanitizeSecretFromMessage(String(providerJobData.error.message), [target.apiKey])
          : null,
        createdByUserId: input.userId ?? null,
      });

      // 7. Record idempotent usage metering event (do not fail an already-submitted provider job)
      if (this.meteringService) {
        try {
          await this.meteringService.recordUsageEvent({
            tenantId,
            projectId: input.projectId ?? null,
            usageCategory: 'fine_tuning',
            operationId: job.jobId,
            quantity: 1,
            idempotencyKey: `ft_job:${job.jobId}`,
            providerName: target.provider,
            metadata: {
              datasetId,
              versionId: targetVersion.versionId,
              baseModel: target.baseModel,
              approvedRecords: chatEntries.length,
              providerJobId: job.providerJobId,
            },
          });
        } catch (meterErr) {
          console.warn(
            '[finetuning] usage metering failed for job',
            job.jobId,
            meterErr instanceof Error ? meterErr.message : 'unknown error'
          );
        }
      }

      // 8. Metadata-only audit log
      await this.modelsService.store.logAudit({
        tenantId,
        resourceType: 'model',
        resourceId: job.jobId,
        action: 'finetune.job_created',
        actorType: input.userId ? 'user' : 'system',
        actorId: input.userId ?? 'system',
        outcome: 'ALLOWED',
        metadata: {
          datasetId,
          versionId: targetVersion.versionId,
          provider: target.provider,
          baseModel: target.baseModel,
          approvedRecords: chatEntries.length,
          status: job.status,
        },
      });

      // 9. Register immediately if provider completed synchronously
      job = await this.registerFineTunedModelIfNeeded(job, input.userId);
      return job;
    } catch (err) {
      if (err instanceof FinetuneError) throw err;
      const msg = sanitizeSecretFromMessage(
        err instanceof Error ? err.message : 'Fine-tuning submission failed.',
        [target.apiKey]
      );
      throw new FinetuneError(msg, 502, 'PROVIDER_ERROR');
    }
  }

  async listJobs(tenantId: string, datasetId?: string): Promise<FinetuneJobRecord[]> {
    return this.store.listJobs(tenantId, {datasetId});
  }

  async getJob(
    tenantId: string,
    jobId: string,
    options: {sync?: boolean; userId?: string | null} = {}
  ): Promise<FinetuneJobRecord | null> {
    const job = await this.store.getJobById(tenantId, jobId);
    if (!job) return null;

    if (job.status === 'succeeded' && job.fineTunedModel && !job.registeredModelId) {
      return this.registerFineTunedModelIfNeeded(job, options.userId);
    }

    const shouldSync =
      options.sync !== false &&
      !isTerminalFinetuneStatus(job.status) &&
      Boolean(job.providerJobId) &&
      this.isEnabled();

    if (!shouldSync) {
      return job;
    }

    return this.syncJobFromProvider(job, options.userId);
  }

  private async syncJobFromProvider(
    job: FinetuneJobRecord,
    userId?: string | null
  ): Promise<FinetuneJobRecord> {
    if (!job.providerJobId) return job;

    let apiKey: string | null = null;
    try {
      apiKey = await this.decryptCredentialForJob(job.tenantId, job.provider, job.credentialId);
      const apiBase = normalizeOpenAiApiBase(job.provider, job.endpointUrl);
      const headers: Record<string, string> = {};
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const call = await safeProviderFetch({
        provider: job.provider,
        url: `${apiBase}/fine_tuning/jobs/${encodeURIComponent(job.providerJobId)}`,
        method: 'GET',
        headers,
        timeoutMs: 20_000,
        guardOptions: this.guardOptions,
      });

      let data: Record<string, any> | null = null;
      try {
        const raw = await readBoundedText(call.response.body as ReadableStream<Uint8Array> | null);
        if (!call.response.ok) {
          throw new FinetuneError(
            `Failed to sync fine-tuning job status: ${extractProviderErrorMessage(raw, apiKey)}`,
            502,
            'PROVIDER_SYNC_FAILED'
          );
        }
        data = parseJsonSafe(raw);
      } finally {
        call.cleanup();
      }

      if (!data) return job;

      const nextStatus = mapProviderFinetuneStatus(data.status);
      const fineTunedModel =
        typeof data.fine_tuned_model === 'string' && data.fine_tuned_model.trim()
          ? data.fine_tuned_model.trim()
          : job.fineTunedModel;
      const metrics = extractMetricsFromProvider(data, job.metrics);
      const cost = extractCostFromProvider(data, job.cost);
      const error = data.error?.message
        ? sanitizeSecretFromMessage(String(data.error.message), [apiKey])
        : nextStatus === 'failed'
          ? job.error || 'Provider reported fine-tuning failure.'
          : null;

      let updated =
        (await this.store.updateJob(job.tenantId, job.jobId, {
          status: nextStatus,
          fineTunedModel,
          metrics,
          cost,
          error,
        })) ?? job;

      if (updated.status === 'succeeded' && updated.fineTunedModel && !updated.registeredModelId) {
        updated = await this.registerFineTunedModelIfNeeded(updated, userId);
      }

      return updated;
    } catch (err) {
      if (err instanceof FinetuneError) throw err;
      throw new FinetuneError(
        sanitizeSecretFromMessage(
          err instanceof Error ? err.message : 'Unable to sync fine-tuning job status.',
          [apiKey]
        ),
        502,
        'PROVIDER_SYNC_FAILED'
      );
    }
  }

  async cancelJob(
    tenantId: string,
    jobId: string,
    userId?: string | null
  ): Promise<FinetuneJobRecord> {
    this.assertEnabled();

    const job = await this.store.getJobById(tenantId, jobId);
    if (!job) {
      throw new FinetuneError('Fine-tuning job not found.', 404, 'JOB_NOT_FOUND');
    }
    if (isTerminalFinetuneStatus(job.status)) {
      return job;
    }

    let apiKey: string | null = null;
    try {
      if (job.providerJobId) {
        apiKey = await this.decryptCredentialForJob(tenantId, job.provider, job.credentialId);
        const apiBase = normalizeOpenAiApiBase(job.provider, job.endpointUrl);
        const headers: Record<string, string> = {};
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

        const call = await safeProviderFetch({
          provider: job.provider,
          url: `${apiBase}/fine_tuning/jobs/${encodeURIComponent(job.providerJobId)}/cancel`,
          method: 'POST',
          headers,
          timeoutMs: 20_000,
          guardOptions: this.guardOptions,
        });

        let providerStatus: FinetuneJobRecord['status'] = 'cancelled';
        try {
          const raw = await readBoundedText(call.response.body as ReadableStream<Uint8Array> | null);
          if (!call.response.ok) {
            throw new FinetuneError(
              `Provider cancel request failed: ${extractProviderErrorMessage(raw, apiKey)}`,
              502,
              'PROVIDER_CANCEL_FAILED'
            );
          }
          const parsed = parseJsonSafe(raw);
          if (parsed?.status) {
            providerStatus = mapProviderFinetuneStatus(parsed.status);
          }
        } finally {
          call.cleanup();
        }

        const updated = await this.store.updateJob(tenantId, job.jobId, {
          status: providerStatus === 'queued' || providerStatus === 'running' ? 'cancelled' : providerStatus,
        });

        await this.modelsService.store.logAudit({
          tenantId,
          resourceType: 'model',
          resourceId: job.jobId,
          action: 'finetune.job_cancelled',
          actorType: userId ? 'user' : 'system',
          actorId: userId ?? 'system',
          outcome: 'ALLOWED',
          metadata: {
            provider: job.provider,
            providerJobId: job.providerJobId,
          },
        });

        return updated ?? job;
      }

      const updated = await this.store.updateJob(tenantId, job.jobId, {status: 'cancelled'});
      return updated ?? job;
    } catch (err) {
      if (err instanceof FinetuneError) throw err;
      throw new FinetuneError(
        sanitizeSecretFromMessage(
          err instanceof Error ? err.message : 'Unable to cancel fine-tuning job.',
          [apiKey]
        ),
        502,
        'PROVIDER_CANCEL_FAILED'
      );
    }
  }
}
