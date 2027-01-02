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
import {
  convertToAlpacaJson,
  convertToShareGptJson,
  normalizeSplitRatio,
  splitRecords,
} from '../datasets/datasetExporter.ts';
import type {ModelConfigRecord} from '../models/types.ts';
import type {MeteringService} from '../commercial/meteringService.ts';
import type {QuotaEngine} from '../commercial/quotaEngine.ts';
import {FinetuningStore} from './finetuningStore.ts';
import {pythonServiceClient, type PythonServiceClient, type PythonTrainingJobStatus} from '../../python/pythonClient.ts';
import {
  FinetuneError,
  deriveFinetuneErrorHint,
  isCompatibleFinetuneModel,
  isFinetuneProviderEnabled,
  isFinetuningEnabled,
  isLocalFinetuningEnabled,
  isSupportedFinetuneProvider,
  isTerminalFinetuneStatus,
  mapProviderFinetuneStatus,
  type CreateFinetuneJobInput,
  type FinetuneDatasetFormat,
  type FinetuneHyperparameters,
  type FinetuneJobRecord,
  type FinetuneMetrics,
  type FinetunePreflightResult,
  type FinetuneProviderId,
  type LocalLoraCapabilitiesStatus,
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
  pythonClient?: PythonServiceClient;
  env?: NodeJS.ProcessEnv;
  onJobSucceeded?: (
    job: FinetuneJobRecord,
    userId?: string | null
  ) => Promise<{runId?: string} | void>;
}

function normalizeOpenAiApiBase(
  provider: FinetuneProviderId,
  endpointUrl: string | null,
  env: NodeJS.ProcessEnv = process.env
): string {
  const fallbackBase =
    provider === 'openai'
      ? DEFAULT_OPENAI_API_BASE
      : provider === 'litellm'
        ? env.LITELLM_PROXY_URL?.trim() || ''
        : provider === 'llamafactory'
          ? env.LLAMAFACTORY_API_URL?.trim() || ''
          : '';
  const raw = (endpointUrl?.trim() || fallbackBase).replace(/\/+$/, '');
  if (!raw) {
    const label =
      provider === 'litellm'
        ? 'LITELLM_PROXY_URL'
        : provider === 'llamafactory'
          ? 'LLAMAFACTORY_API_URL'
          : 'endpointUrl';
    throw new FinetuneError(
      `An endpoint URL (${label}) is required for ${provider} fine-tuning.`,
      provider === 'litellm' || provider === 'llamafactory' ? 503 : 400,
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

  const progressPct =
    typeof data.progress === 'number' && Number.isFinite(data.progress)
      ? Math.max(0, Math.min(100, Math.round(data.progress <= 1 ? data.progress * 100 : data.progress)))
      : typeof data.progress_pct === 'number' && Number.isFinite(data.progress_pct)
        ? Math.max(0, Math.min(100, Math.round(data.progress_pct)))
        : existing.progressPct ?? null;

  return {
    ...existing,
    trainedTokens,
    resultFiles,
    trainingLoss,
    validationLoss,
    progressPct,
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

function estimateFinetuneCostUsd(
  provider: FinetuneProviderId,
  trainRecords: number,
  epochs: number,
  avgCharsPerRecord: number
): {estimatedCostUsd: number; costSource: 'litellm' | 'modeled'; costNote: string} {
  const estTokensPerRecord = Math.max(32, Math.round(avgCharsPerRecord / 4));
  const totalTrainTokens = Math.max(0, trainRecords) * estTokensPerRecord * Math.max(1, epochs);
  if (provider === 'llamafactory' || provider === 'local_lora') {
    return {
      estimatedCostUsd: 0,
      costSource: 'modeled',
      costNote:
        provider === 'local_lora'
          ? 'Self-hosted local LoRA training in python-engine ($0.00 API fee; uses local compute).'
          : 'Self-hosted GPU compute via LLaMA-Factory (modeled: $0.00 API fee).',
    };
  }
  const ratePer1k = provider === 'litellm' ? 0.003 : provider === 'openai' ? 0.008 : 0.005;
  const cost = Number(((totalTrainTokens / 1000) * ratePer1k).toFixed(4));
  if (provider === 'litellm') {
    return {
      estimatedCostUsd: cost,
      costSource: 'litellm',
      costNote: `Estimated via LiteLLM routing (${totalTrainTokens.toLocaleString()} est. train tokens @ $${ratePer1k}/1k). Actual spend captured on response.`,
    };
  }
  return {
    estimatedCostUsd: cost,
    costSource: 'modeled',
    costNote: `Modeled estimate (${totalTrainTokens.toLocaleString()} est. train tokens @ $${ratePer1k}/1k). Provider invoice may vary.`,
  };
}

export class FinetuningService {
  readonly store: FinetuningStore;
  readonly datasetService: DatasetService;
  readonly modelsService: ModelsService;
  private readonly vault: CredentialVault;
  private readonly quotaEngine?: QuotaEngine;
  private readonly meteringService?: MeteringService;
  private readonly guardOptions?: EndpointGuardOptions;
  private readonly pythonClient: PythonServiceClient;
  private readonly env: NodeJS.ProcessEnv;
  private readonly onJobSucceeded?: FinetuningServiceDeps['onJobSucceeded'];

  constructor(deps: FinetuningServiceDeps) {
    this.store = deps.store ?? new FinetuningStore();
    this.datasetService = deps.datasetService;
    this.modelsService = deps.modelsService;
    this.vault = deps.vault ?? new CredentialVault();
    this.quotaEngine = deps.quotaEngine;
    this.meteringService = deps.meteringService;
    this.guardOptions = deps.guardOptions;
    this.pythonClient = deps.pythonClient ?? pythonServiceClient;
    this.env = deps.env ?? process.env;
    this.onJobSucceeded = deps.onJobSucceeded;
  }

  isEnabled(): boolean {
    return isFinetuningEnabled(this.env);
  }

  getProviderCapabilities(): {
    finetuning: boolean;
    openai: boolean;
    openai_compatible: boolean;
    litellm: boolean;
    llamafactory: boolean;
    local_lora: boolean;
  } {
    const ft = isFinetuningEnabled(this.env);
    return {
      finetuning: ft,
      openai: ft,
      openai_compatible: ft,
      litellm: isFinetuneProviderEnabled('litellm', this.env),
      llamafactory: isFinetuneProviderEnabled('llamafactory', this.env),
      local_lora: isLocalFinetuningEnabled(this.env),
    };
  }

  async getLocalCapabilities(): Promise<LocalLoraCapabilitiesStatus> {
    const flagEnabled = this.env.ORIGINZERO_LOCAL_FINETUNING_ENABLED?.trim().toLowerCase() === 'true';
    const pythonServiceEnabled = this.env.PYTHON_SERVICE_ENABLED?.trim().toLowerCase() === 'true';
    const enabled = flagEnabled && pythonServiceEnabled;
    if (!enabled) {
      return {
        enabled: false,
        flagEnabled,
        pythonServiceEnabled,
        reachable: false,
        cudaAvailable: false,
        gpuName: null,
        vramGb: 0,
        dependenciesInstalled: false,
        maxFeasibleModelSize: 'none',
        activeJobId: null,
        queueDepth: 0,
        note: !flagEnabled
          ? 'Local LoRA training is disabled. Set ORIGINZERO_LOCAL_FINETUNING_ENABLED=true to enable.'
          : 'Local LoRA training requires PYTHON_SERVICE_ENABLED=true and a configured python-engine sidecar.',
      };
    }

    try {
      const caps = await this.pythonClient.getTrainingCapabilities(3500);
      return {
        enabled: true,
        flagEnabled,
        pythonServiceEnabled,
        reachable: true,
        cudaAvailable: Boolean(caps.cuda_available),
        gpuName: caps.gpu_name ?? null,
        vramGb: Number(caps.vram_gb ?? 0),
        dependenciesInstalled: Boolean(caps.dependencies_installed),
        maxFeasibleModelSize: caps.max_feasible_model_size || 'none',
        activeJobId: caps.active_job_id ?? null,
        queueDepth: Number(caps.queue_depth ?? 0),
        note: caps.note || 'Sidecar reachable.',
      };
    } catch (err) {
      return {
        enabled: true,
        flagEnabled,
        pythonServiceEnabled,
        reachable: false,
        cudaAvailable: false,
        gpuName: null,
        vramGb: 0,
        dependenciesInstalled: false,
        maxFeasibleModelSize: 'none',
        activeJobId: null,
        queueDepth: 0,
        note: err instanceof Error ? err.message : 'Python fine-tuning sidecar is unreachable.',
      };
    }
  }

  private assertProviderEnabled(provider: FinetuneProviderId): void {
    if (provider === 'litellm') {
      if (!isFinetuneProviderEnabled('litellm', this.env)) {
        throw new FinetuneError(
          'LiteLLM fine-tuning is disabled. Set LITELLM_ENABLED=true to enable.',
          503,
          'LITELLM_DISABLED'
        );
      }
      return;
    }
    if (provider === 'llamafactory') {
      if (!isFinetuneProviderEnabled('llamafactory', this.env)) {
        throw new FinetuneError(
          'LLaMA-Factory local training is disabled. Set LLAMAFACTORY_ENABLED=true to enable.',
          503,
          'LLAMAFACTORY_DISABLED'
        );
      }
      return;
    }
    if (provider === 'local_lora') {
      if (!isLocalFinetuningEnabled(this.env)) {
        throw new FinetuneError(
          'Local LoRA training is disabled. Set ORIGINZERO_LOCAL_FINETUNING_ENABLED=true and PYTHON_SERVICE_ENABLED=true to enable.',
          503,
          'LOCAL_LORA_DISABLED'
        );
      }
      return;
    }
    if (!this.isEnabled()) {
      throw new FinetuneError(
        'Provider fine-tuning is disabled. Set ORIGINZERO_FINETUNING_ENABLED=true to enable.',
        503,
        'FINETUNING_DISABLED'
      );
    }
  }

  private assertAnyEnabled(): void {
    const caps = this.getProviderCapabilities();
    if (!caps.finetuning && !caps.litellm && !caps.llamafactory && !caps.local_lora) {
      throw new FinetuneError(
        'Provider fine-tuning is disabled. Set ORIGINZERO_FINETUNING_ENABLED=true (or ORIGINZERO_LOCAL_FINETUNING_ENABLED / LITELLM_ENABLED / LLAMAFACTORY_ENABLED) to enable.',
        503,
        'FINETUNING_DISABLED'
      );
    }
  }

  async listCompatibleModels(tenantId: string): Promise<ModelConfigRecord[]> {
    const models = await this.modelsService.store.listModelConfigs(tenantId, {includeDisabled: false});
    return models.filter((m) => isCompatibleFinetuneModel(m, this.env));
  }

  async runPreflight(
    tenantId: string,
    input: {
      datasetId: string;
      versionId?: string;
      provider?: string;
      modelId?: string;
      baseModel?: string;
      valSplitRatio?: number;
      hyperparameters?: FinetuneHyperparameters;
    }
  ): Promise<FinetunePreflightResult> {
    const datasetId = input.datasetId?.trim();
    if (!datasetId) {
      throw new FinetuneError('datasetId is required for pre-flight check.', 400, 'VALIDATION_ERROR');
    }

    const requestedProvider = input.provider?.trim() || 'openai';
    const provider: FinetuneProviderId = isSupportedFinetuneProvider(requestedProvider)
      ? requestedProvider
      : 'openai';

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

    const records = await this.datasetService.store.listRecords(
      tenantId,
      datasetId,
      targetVersion.versionId,
      {limit: 5000}
    );
    const governed = records.filter(
      (r) => !r.sourceMetadata.isTrainingBlocked && r.sourceMetadata.governanceState === 'INCLUDED'
    );
    const approved = governed.filter((r) => r.validationStatus === 'approved');
    const valSplitRatio = normalizeSplitRatio(input.valSplitRatio);
    const partitioned = splitRecords(approved, 'all', valSplitRatio);

    let high = 0;
    let medium = 0;
    let low = 0;
    let scoreSum = 0;
    let charSum = 0;
    for (const r of approved) {
      const s = Number(r.qualityScores?.overallScore ?? 0);
      scoreSum += s;
      charSum += (r.prompt?.length ?? 0) + (r.completion?.length ?? 0) + (r.context?.length ?? 0);
      if (s >= 80) high += 1;
      else if (s >= 60) medium += 1;
      else low += 1;
    }
    const avgScore = approved.length > 0 ? Math.round((scoreSum / approved.length) * 10) / 10 : 0;
    const avgChars = approved.length > 0 ? Math.round(charSum / approved.length) : 256;
    const epochs =
      typeof input.hyperparameters?.nEpochs === 'number' && input.hyperparameters.nEpochs >= 1
        ? input.hyperparameters.nEpochs
        : 3;

    const costInfo = estimateFinetuneCostUsd(provider, partitioned.train.length, epochs, avgChars);
    const blockingIssues: string[] = [];
    const warnings: string[] = [];

    if (!isSupportedFinetuneProvider(requestedProvider)) {
      blockingIssues.push(`Unsupported provider "${requestedProvider}".`);
    } else if (!isFinetuneProviderEnabled(provider, this.env)) {
      const flag =
        provider === 'litellm'
          ? 'LITELLM_ENABLED'
          : provider === 'llamafactory'
            ? 'LLAMAFACTORY_ENABLED'
            : provider === 'local_lora'
              ? 'ORIGINZERO_LOCAL_FINETUNING_ENABLED and PYTHON_SERVICE_ENABLED'
              : 'ORIGINZERO_FINETUNING_ENABLED';
      blockingIssues.push(`Provider "${provider}" is disabled. Enable ${flag}=true to submit jobs.`);
    }

    if (approved.length === 0) {
      blockingIssues.push('No approved, governance-cleared records found in this dataset version.');
    } else if (approved.length < 10) {
      warnings.push(
        `Only ${approved.length} approved record(s) found. Providers typically recommend at least 10 examples for reliable tuning.`
      );
    }

    if (partitioned.val.length === 0 && approved.length > 0) {
      warnings.push('Need at least 2 approved records to reserve a held-out validation split.');
    }

    const baseModel =
      input.baseModel?.trim() ||
      (provider === 'local_lora'
        ? 'Qwen/Qwen2.5-0.5B-Instruct'
        : provider === 'llamafactory'
          ? 'meta-llama/Llama-3.1-8B-Instruct'
          : 'gpt-4o-mini');
    if (!baseModel) {
      blockingIssues.push('A base model identifier is required.');
    }

    const syntheticPending = records.filter(
      (r) => r.generationSource === 'synthetic' && r.validationStatus === 'pending_review'
    ).length;
    if (syntheticPending > 0) {
      warnings.push(
        `${syntheticPending} synthetic record(s) are still pending human review and excluded from export.`
      );
    }

    if (low > 0) {
      warnings.push(`${low} approved record(s) scored below 60 on quality checks.`);
    }

    return {
      canSubmit: blockingIssues.length === 0,
      datasetId,
      versionId: targetVersion.versionId,
      provider,
      baseModel,
      totalRecordCount: records.length,
      approvedRecordCount: approved.length,
      trainCount: partitioned.train.length,
      valCount: partitioned.val.length,
      valSplitRatio,
      qualityDistribution: {high, medium, low, avgScore},
      estimatedCostUsd: costInfo.estimatedCostUsd,
      costSource: costInfo.costSource,
      costNote: costInfo.costNote,
      warnings,
      blockingIssues,
    };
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
    const requestedProvider = input.provider?.trim();

    if (input.modelId?.trim()) {
      modelConfig = await this.modelsService.store.getModelConfigById(tenantId, input.modelId.trim());
      if (!modelConfig) {
        throw new FinetuneError('Selected BYOM model configuration was not found.', 404, 'MODEL_NOT_FOUND');
      }
      if (!isCompatibleFinetuneModel(modelConfig, this.env)) {
        throw new FinetuneError(
          'Selected model must be an enabled openai, openai_compatible, litellm, or llamafactory model with a valid credential/endpoint.',
          400,
          'INCOMPATIBLE_MODEL'
        );
      }
    } else {
      if (requestedProvider && !isSupportedFinetuneProvider(requestedProvider)) {
        throw new FinetuneError(
          `Provider "${requestedProvider}" does not support fine-tuning yet. Supported: openai, openai_compatible, litellm, llamafactory.`,
          400,
          'UNSUPPORTED_PROVIDER'
        );
      }

      // Allow operator-configured sidecars (litellm / llamafactory) without requiring a BYOM model row first.
      if (requestedProvider === 'litellm' || requestedProvider === 'llamafactory') {
        this.assertProviderEnabled(requestedProvider);
        const compatible = await this.listCompatibleModels(tenantId);
        modelConfig = compatible.find((m) => m.provider === requestedProvider) ?? null;

        if (!modelConfig) {
          const baseModel = input.baseModel?.trim();
          if (!baseModel) {
            throw new FinetuneError('baseModel is required.', 400, 'INVALID_BASE_MODEL');
          }
          const endpointUrl =
            requestedProvider === 'litellm'
              ? this.env.LITELLM_PROXY_URL?.trim() || null
              : this.env.LLAMAFACTORY_API_URL?.trim() || null;
          const apiBase = normalizeOpenAiApiBase(requestedProvider, endpointUrl, this.env);
          const apiKey =
            requestedProvider === 'litellm'
              ? this.env.LITELLM_MASTER_KEY?.trim() || null
              : this.env.LLAMAFACTORY_API_TOKEN?.trim() || null;
          return {
            provider: requestedProvider,
            baseModel,
            credentialId: null,
            endpointUrl,
            apiKey,
            apiBase,
          };
        }
      } else {
        const compatible = await this.listCompatibleModels(tenantId);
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
    }

    const provider = modelConfig.provider as FinetuneProviderId;
    this.assertProviderEnabled(provider);

    const baseModel = input.baseModel?.trim() || modelConfig.modelName;
    if (!baseModel) {
      throw new FinetuneError('baseModel is required.', 400, 'INVALID_BASE_MODEL');
    }

    const apiKey = await this.decryptCredentialForJob(
      tenantId,
      provider,
      modelConfig.credentialId
    );
    const apiBase = normalizeOpenAiApiBase(provider, modelConfig.endpointUrl, this.env);

    return {
      provider,
      baseModel,
      credentialId: modelConfig.credentialId,
      endpointUrl: modelConfig.endpointUrl ?? apiBase,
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
      if (provider === 'litellm') {
        return this.env.LITELLM_MASTER_KEY?.trim() || null;
      }
      if (provider === 'llamafactory') {
        return this.env.LLAMAFACTORY_API_TOKEN?.trim() || null;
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

    const displayName =
      job.provider === 'local_lora'
        ? `${job.adapterName || job.fineTunedModel} (Local LoRA)`
        : job.provider === 'llamafactory'
          ? `${job.adapterName || job.fineTunedModel} (LoRA Adapter)`
          : `${job.fineTunedModel} (Fine-tuned)`;
    const registered = await this.modelsService.store.createModelConfig({
      tenantId: job.tenantId,
      provider: job.provider,
      modelName: job.fineTunedModel,
      displayName,
      endpointUrl: job.provider === 'local_lora' ? null : job.endpointUrl,
      credentialId: job.provider === 'local_lora' ? null : job.credentialId,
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
        type: job.provider === 'local_lora' ? 'lora_adapter' : 'fine_tuned_model',
        baseModel: job.baseModel,
        base_model: job.baseModel,
        fineTunedModel: job.fineTunedModel,
        adapterName: job.adapterName,
        ...(job.metrics?.artifactUri ? {artifact_uri: job.metrics.artifactUri} : {}),
      },
    });

    let updated =
      (await this.store.updateJob(job.tenantId, job.jobId, {
        registeredModelId: registered.modelId,
      })) ?? job;

    if (this.onJobSucceeded && !updated.comparisonEvalRunId) {
      try {
        const hookRes = await this.onJobSucceeded(updated, userId);
        if (hookRes && typeof hookRes === 'object' && hookRes.runId) {
          updated =
            (await this.store.updateJob(updated.tenantId, updated.jobId, {
              comparisonEvalRunId: hookRes.runId,
            })) ?? updated;
        }
      } catch (hookErr) {
        console.warn(
          '[finetuning] onJobSucceeded hook failed for job',
          updated.jobId,
          hookErr instanceof Error ? hookErr.message : 'unknown error'
        );
      }
    }

    return updated;
  }

  async createJob(input: CreateFinetuneJobInput): Promise<FinetuneJobRecord> {
    if (input.provider && isSupportedFinetuneProvider(input.provider.trim())) {
      this.assertProviderEnabled(input.provider.trim() as FinetuneProviderId);
    } else {
      this.assertAnyEnabled();
    }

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

    // 3. Local LoRA path uses server-configured python-engine sidecar (never tenant URLs)
    if (input.provider?.trim() === 'local_lora') {
      this.assertProviderEnabled('local_lora');
      return this.createLocalLoraJob(input, tenantId, datasetId, targetVersion);
    }

    // 3b. Resolve compatible model & decrypt credential in memory only
    const target = await this.resolveModelAndCredential(tenantId, {
      modelId: input.modelId,
      provider: input.provider,
      baseModel: input.baseModel,
    });

    // 4. Export approved records deterministically using train split (reserving val split for comparison eval)
    const valSplitRatio = normalizeSplitRatio(input.valSplitRatio);
    const allRecords = await this.datasetService.store.listRecords(
      tenantId,
      datasetId,
      targetVersion.versionId,
      {limit: 5000}
    );
    const governedApproved = allRecords.filter(
      (r) =>
        !r.sourceMetadata.isTrainingBlocked &&
        r.sourceMetadata.governanceState === 'INCLUDED' &&
        r.validationStatus === 'approved'
    );
    if (governedApproved.length === 0) {
      throw new FinetuneError(
        'Selected dataset version has no approved records eligible for fine-tuning.',
        400,
        'NO_APPROVED_RECORDS'
      );
    }

    const partition = splitRecords(governedApproved, 'train', valSplitRatio);
    const trainRecords = partition.train;

    let uploadFilename = `oz-${datasetId}-${targetVersion.versionNumber}.jsonl`;
    let uploadContentType = 'application/jsonl';
    let uploadBody = '';
    const effectiveFormat: FinetuneDatasetFormat =
      target.provider === 'llamafactory'
        ? input.datasetFormat === 'sharegpt'
          ? 'sharegpt'
          : 'alpaca'
        : 'chat';

    if (target.provider === 'llamafactory') {
      uploadFilename = `oz-${datasetId}-${targetVersion.versionNumber}-${effectiveFormat}.json`;
      uploadContentType = 'application/json';
      uploadBody =
        effectiveFormat === 'sharegpt'
          ? convertToShareGptJson(trainRecords)
          : convertToAlpacaJson(trainRecords);
    } else {
      const exported = await this.datasetService.exportDataset(
        tenantId,
        datasetId,
        targetVersion.versionId,
        'chat',
        {split: 'train', splitRatio: valSplitRatio}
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
      uploadBody = chatEntries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
    }

    const hyperparameters = sanitizeHyperparameters(input.hyperparameters);
    const suffix = sanitizeSuffix(input.suffix);
    const adapterName =
      target.provider === 'llamafactory'
        ? sanitizeSuffix(input.adapterName || suffix || `${datasetId}-v${targetVersion.versionNumber}`) ?? null
        : input.adapterName
          ? sanitizeSuffix(input.adapterName) ?? null
          : null;
    const authHeaders: Record<string, string> = {};
    if (target.apiKey) {
      authHeaders.Authorization = `Bearer ${target.apiKey}`;
    }

    try {
      // 5. Upload training file to /v1/files
      const multipart = buildMultipartBody(
        [
          {name: 'purpose', value: 'fine-tune'},
          ...(target.provider === 'llamafactory' ? [{name: 'format', value: effectiveFormat}] : []),
        ],
        {
          name: 'file',
          filename: uploadFilename,
          contentType: uploadContentType,
          content: uploadBody,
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
      if (target.provider === 'llamafactory') {
        jobPayload.dataset_format = effectiveFormat;
        if (adapterName) jobPayload.adapter_name = adapterName;
      }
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
        approvedRecords: governedApproved.length,
        trainRecords: trainRecords.length,
        valRecords: partition.val.length,
        costSource: target.provider === 'litellm' ? 'litellm' : 'provider',
      });
      const cost = extractCostFromProvider(providerJobData, null);
      const fineTunedModel =
        typeof providerJobData.fine_tuned_model === 'string' && providerJobData.fine_tuned_model.trim()
          ? providerJobData.fine_tuned_model.trim()
          : typeof providerJobData.adapter_name === 'string' && providerJobData.adapter_name.trim()
            ? providerJobData.adapter_name.trim()
            : null;
      const errorMsg = providerJobData.error?.message
        ? sanitizeSecretFromMessage(String(providerJobData.error.message), [target.apiKey])
        : null;
      const errorHint =
        status === 'failed' || errorMsg ? deriveFinetuneErrorHint(errorMsg, target.provider) : null;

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
        adapterName,
        valSplitRatio,
        errorHint,
        metrics,
        hyperparameters,
        cost,
        error: errorMsg,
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
              approvedRecords: governedApproved.length,
              trainRecords: trainRecords.length,
              valRecords: partition.val.length,
              valSplitRatio,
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
          approvedRecords: governedApproved.length,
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
      isFinetuneProviderEnabled(job.provider, this.env);

    if (!shouldSync) {
      return job;
    }

    return this.syncJobFromProvider(job, options.userId);
  }

  private mapLocalSidecarStatusToMetrics(
    sidecar: PythonTrainingJobStatus,
    existing: FinetuneMetrics
  ): FinetuneMetrics {
    return {
      ...existing,
      currentStep: typeof sidecar.step === 'number' ? sidecar.step : existing.currentStep ?? null,
      totalSteps: typeof sidecar.total_steps === 'number' ? sidecar.total_steps : existing.totalSteps ?? null,
      epoch: typeof sidecar.epoch === 'number' ? sidecar.epoch : existing.epoch ?? null,
      trainingLoss: typeof sidecar.loss === 'number' ? sidecar.loss : existing.trainingLoss ?? null,
      progressPct:
        typeof sidecar.progress_pct === 'number'
          ? Math.max(0, Math.min(100, Math.round(sidecar.progress_pct)))
          : existing.progressPct ?? null,
      artifactUri: sidecar.adapter_path ?? existing.artifactUri ?? null,
      warning: sidecar.warning ?? existing.warning ?? null,
      providerStatus: sidecar.status,
      costSource: 'modeled',
    };
  }

  private async createLocalLoraJob(
    input: CreateFinetuneJobInput,
    tenantId: string,
    datasetId: string,
    targetVersion: {versionId: string; versionNumber: number}
  ): Promise<FinetuneJobRecord> {
    const baseModel = input.baseModel?.trim() || 'Qwen/Qwen2.5-0.5B-Instruct';
    const valSplitRatio = normalizeSplitRatio(input.valSplitRatio);
    const allRecords = await this.datasetService.store.listRecords(
      tenantId,
      datasetId,
      targetVersion.versionId,
      {limit: 5000}
    );
    const governedApproved = allRecords.filter(
      (r) =>
        !r.sourceMetadata.isTrainingBlocked &&
        r.sourceMetadata.governanceState === 'INCLUDED' &&
        r.validationStatus === 'approved'
    );
    if (governedApproved.length === 0) {
      throw new FinetuneError(
        'Selected dataset version has no approved records eligible for fine-tuning.',
        400,
        'NO_APPROVED_RECORDS'
      );
    }

    const partition = splitRecords(governedApproved, 'train', valSplitRatio);
    const exported = await this.datasetService.exportDataset(
      tenantId,
      datasetId,
      targetVersion.versionId,
      'chat',
      {split: 'train', splitRatio: valSplitRatio}
    );
    const chatEntries = parseJsonSafe(exported.body);
    const datasetRows = Array.isArray(chatEntries)
      ? chatEntries
      : JSON.parse(exported.body) as unknown[];
    if (!Array.isArray(datasetRows) || datasetRows.length === 0) {
      throw new FinetuneError(
        'Selected dataset version has no approved records eligible for local LoRA fine-tuning.',
        400,
        'NO_APPROVED_RECORDS'
      );
    }
    const datasetJsonl = datasetRows.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
    const hyperparameters = sanitizeHyperparameters(input.hyperparameters);
    const suffix = sanitizeSuffix(input.suffix);
    const adapterName =
      sanitizeSuffix(input.adapterName || suffix || `${datasetId}-v${targetVersion.versionNumber}-lora`) ??
      `lora-${datasetId}`;
    const jobId = `ftj_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

    let sidecarRes: PythonTrainingJobStatus;
    try {
      sidecarRes = await this.pythonClient.startLoraTraining({
        jobId,
        datasetJsonl,
        baseModel,
        hyperparams: {
          ...(typeof hyperparameters.nEpochs === 'number' ? {n_epochs: hyperparameters.nEpochs} : {}),
          ...(typeof hyperparameters.batchSize === 'number' ? {batch_size: hyperparameters.batchSize} : {}),
        },
      });
    } catch (err) {
      const msg = sanitizeSecretFromMessage(
        err instanceof Error ? err.message : 'Failed to reach local LoRA sidecar.'
      );
      const statusCode = (err as {statusCode?: number})?.statusCode;
      throw new FinetuneError(
        msg,
        statusCode === 400 ? 400 : statusCode === 503 ? 503 : 502,
        'LOCAL_LORA_SUBMIT_FAILED'
      );
    }

    const metrics = this.mapLocalSidecarStatusToMetrics(sidecarRes, {
      approvedRecords: governedApproved.length,
      trainRecords: partition.train.length,
      valRecords: partition.val.length,
      costSource: 'modeled',
    });

    let job = await this.store.createJob({
      jobId,
      tenantId,
      datasetId,
      versionId: targetVersion.versionId,
      provider: 'local_lora',
      baseModel,
      credentialId: null,
      endpointUrl: null,
      trainingFileId: null,
      providerJobId: sidecarRes.job_id || jobId,
      status: mapProviderFinetuneStatus(sidecarRes.status),
      fineTunedModel: sidecarRes.status === 'succeeded' ? jobId : null,
      adapterName,
      valSplitRatio,
      errorHint: sidecarRes.error ? deriveFinetuneErrorHint(sidecarRes.error, 'local_lora') : null,
      metrics,
      hyperparameters,
      cost: 0,
      error: sidecarRes.error ? sanitizeSecretFromMessage(sidecarRes.error) : null,
      createdByUserId: input.userId ?? null,
    });

    if (this.meteringService) {
      try {
        await this.meteringService.recordUsageEvent({
          tenantId,
          projectId: input.projectId ?? null,
          usageCategory: 'fine_tuning',
          operationId: job.jobId,
          quantity: 1,
          idempotencyKey: `ft_job:${job.jobId}`,
          providerName: 'local_lora',
          metadata: {
            datasetId,
            versionId: targetVersion.versionId,
            baseModel,
            approvedRecords: governedApproved.length,
          },
        });
      } catch (meterErr) {
        console.warn('[finetuning] local_lora metering failed', job.jobId, meterErr instanceof Error ? meterErr.message : 'unknown');
      }
    }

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
        provider: 'local_lora',
        baseModel,
        approvedRecords: governedApproved.length,
        status: job.status,
      },
    });

    job = await this.registerFineTunedModelIfNeeded(job, input.userId);
    return job;
  }

  private async syncLocalLoraJob(
    job: FinetuneJobRecord,
    userId?: string | null
  ): Promise<FinetuneJobRecord> {
    const sidecarJobId = job.providerJobId || job.jobId;
    const data = await this.pythonClient.getTrainingJobStatus(sidecarJobId);
    const nextStatus = mapProviderFinetuneStatus(data.status);
    const metrics = this.mapLocalSidecarStatusToMetrics(data, job.metrics);
    const fineTunedModel =
      nextStatus === 'succeeded' ? sidecarJobId : job.fineTunedModel;
    const error = data.error
      ? sanitizeSecretFromMessage(String(data.error))
      : nextStatus === 'failed'
        ? job.error || 'Local LoRA training failed.'
        : null;
    const errorHint =
      nextStatus === 'failed' || error ? deriveFinetuneErrorHint(error, 'local_lora') : job.errorHint;

    let updated =
      (await this.store.updateJob(job.tenantId, job.jobId, {
        status: nextStatus,
        fineTunedModel,
        metrics,
        error,
        errorHint,
      })) ?? job;

    if (updated.status === 'succeeded' && updated.fineTunedModel && !updated.registeredModelId) {
      updated = await this.registerFineTunedModelIfNeeded(updated, userId);
    }
    return updated;
  }

  private async syncJobFromProvider(
    job: FinetuneJobRecord,
    userId?: string | null
  ): Promise<FinetuneJobRecord> {
    if (!job.providerJobId) return job;
    if (job.provider === 'local_lora') {
      return this.syncLocalLoraJob(job, userId);
    }

    let apiKey: string | null = null;
    try {
      apiKey = await this.decryptCredentialForJob(job.tenantId, job.provider, job.credentialId);
      const apiBase = normalizeOpenAiApiBase(job.provider, job.endpointUrl, this.env);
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
          : typeof data.adapter_name === 'string' && data.adapter_name.trim()
            ? data.adapter_name.trim()
            : job.fineTunedModel;
      const metrics = extractMetricsFromProvider(data, job.metrics);
      const cost = extractCostFromProvider(data, job.cost);
      const error = data.error?.message
        ? sanitizeSecretFromMessage(String(data.error.message), [apiKey])
        : nextStatus === 'failed'
          ? job.error || 'Provider reported fine-tuning failure.'
          : null;
      const errorHint =
        nextStatus === 'failed' || error
          ? deriveFinetuneErrorHint(error, job.provider)
          : job.errorHint;

      let updated =
        (await this.store.updateJob(job.tenantId, job.jobId, {
          status: nextStatus,
          fineTunedModel,
          metrics,
          cost,
          error,
          errorHint,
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
    const job = await this.store.getJobById(tenantId, jobId);
    if (!job) {
      throw new FinetuneError('Fine-tuning job not found.', 404, 'JOB_NOT_FOUND');
    }
    this.assertProviderEnabled(job.provider);
    if (isTerminalFinetuneStatus(job.status)) {
      return job;
    }

    let apiKey: string | null = null;
    try {
      if (job.provider === 'local_lora') {
        const sidecarId = job.providerJobId || job.jobId;
        const sidecarRes = await this.pythonClient.cancelLoraTraining(sidecarId);
        const updated = await this.store.updateJob(tenantId, job.jobId, {
          status: mapProviderFinetuneStatus(sidecarRes.status) === 'queued' || mapProviderFinetuneStatus(sidecarRes.status) === 'running'
            ? 'cancelled'
            : mapProviderFinetuneStatus(sidecarRes.status),
          metrics: this.mapLocalSidecarStatusToMetrics(sidecarRes, job.metrics),
        });
        await this.modelsService.store.logAudit({
          tenantId,
          resourceType: 'model',
          resourceId: job.jobId,
          action: 'finetune.job_cancelled',
          actorType: userId ? 'user' : 'system',
          actorId: userId ?? 'system',
          outcome: 'ALLOWED',
          metadata: {provider: 'local_lora', providerJobId: sidecarId},
        });
        return updated ?? job;
      }

      if (job.providerJobId) {
        apiKey = await this.decryptCredentialForJob(tenantId, job.provider, job.credentialId);
        const apiBase = normalizeOpenAiApiBase(job.provider, job.endpointUrl, this.env);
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
