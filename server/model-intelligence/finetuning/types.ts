/**
 * OriginZero Model Intelligence — Provider Fine-Tuning Types & Helpers.
 */
import type {ModelConfigRecord, ProviderId} from '../models/types.ts';

export type FinetuneJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export const SUPPORTED_FINETUNE_PROVIDERS = [
  'openai',
  'openai_compatible',
  'litellm',
  'llamafactory',
  'local_lora',
] as const;
export type FinetuneProviderId = (typeof SUPPORTED_FINETUNE_PROVIDERS)[number];

export type FinetuneDatasetFormat = 'chat' | 'alpaca' | 'sharegpt';

export interface FinetuneMetrics {
  trainedTokens?: number | null;
  trainingLoss?: number | null;
  validationLoss?: number | null;
  approvedRecords?: number | null;
  trainRecords?: number | null;
  valRecords?: number | null;
  progressPct?: number | null;
  currentStep?: number | null;
  totalSteps?: number | null;
  epoch?: number | null;
  artifactUri?: string | null;
  warning?: string | null;
  resultFiles?: string[];
  estimatedFinish?: string | null;
  providerStatus?: string | null;
  costSource?: 'litellm' | 'provider' | 'modeled' | null;
}

export interface LocalLoraCapabilitiesStatus {
  enabled: boolean;
  flagEnabled: boolean;
  pythonServiceEnabled: boolean;
  reachable: boolean;
  cudaAvailable: boolean;
  gpuName: string | null;
  vramGb: number;
  dependenciesInstalled: boolean;
  maxFeasibleModelSize: string;
  activeJobId: string | null;
  queueDepth: number;
  note: string;
}

export interface FinetuneHyperparameters {
  nEpochs?: number | 'auto';
  batchSize?: number | 'auto';
  learningRateMultiplier?: number | 'auto';
}

export interface FinetuneJobRecord {
  jobId: string;
  tenantId: string;
  datasetId: string;
  versionId: string;
  provider: FinetuneProviderId;
  baseModel: string;
  credentialId: string | null;
  endpointUrl: string | null;
  trainingFileId: string | null;
  providerJobId: string | null;
  status: FinetuneJobStatus;
  fineTunedModel: string | null;
  registeredModelId: string | null;
  adapterName: string | null;
  valSplitRatio: number | null;
  comparisonEvalRunId: string | null;
  errorHint: string | null;
  metrics: FinetuneMetrics;
  hyperparameters: FinetuneHyperparameters;
  cost: number | null;
  error: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFinetuneJobInput {
  tenantId: string;
  projectId?: string | null;
  datasetId: string;
  versionId?: string;
  modelId?: string;
  provider?: string;
  baseModel?: string;
  suffix?: string;
  displayName?: string;
  adapterName?: string;
  valSplitRatio?: number;
  datasetFormat?: FinetuneDatasetFormat;
  hyperparameters?: FinetuneHyperparameters;
  userId?: string | null;
}

export interface FinetunePreflightResult {
  canSubmit: boolean;
  datasetId: string;
  versionId: string;
  provider: FinetuneProviderId;
  baseModel: string;
  totalRecordCount: number;
  approvedRecordCount: number;
  trainCount: number;
  valCount: number;
  valSplitRatio: number;
  qualityDistribution: {
    high: number;
    medium: number;
    low: number;
    avgScore: number;
  };
  estimatedCostUsd: number;
  costSource: 'litellm' | 'modeled';
  costNote: string;
  warnings: string[];
  blockingIssues: string[];
}

export class FinetuneError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'FINETUNE_ERROR') {
    super(message);
    this.name = 'FinetuneError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isFinetuningEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_FINETUNING_ENABLED?.trim().toLowerCase() === 'true';
}

export function isLocalFinetuningEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.ORIGINZERO_LOCAL_FINETUNING_ENABLED?.trim().toLowerCase() === 'true' &&
    env.PYTHON_SERVICE_ENABLED?.trim().toLowerCase() === 'true'
  );
}

export function isFinetuneProviderEnabled(
  provider: FinetuneProviderId,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (provider === 'litellm') {
    return env.LITELLM_ENABLED?.trim().toLowerCase() === 'true';
  }
  if (provider === 'llamafactory') {
    return env.LLAMAFACTORY_ENABLED?.trim().toLowerCase() === 'true';
  }
  if (provider === 'local_lora') {
    return isLocalFinetuningEnabled(env);
  }
  return isFinetuningEnabled(env);
}

export function isTerminalFinetuneStatus(status: FinetuneJobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

export function isSupportedFinetuneProvider(provider: string): provider is FinetuneProviderId {
  return (SUPPORTED_FINETUNE_PROVIDERS as readonly string[]).includes(provider);
}

export function isCompatibleFinetuneModel(
  model: Pick<
    ModelConfigRecord,
    'provider' | 'isEnabled' | 'credentialId' | 'credentialStatus' | 'endpointUrl'
  >,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!model.isEnabled) return false;
  if (!isSupportedFinetuneProvider(model.provider as ProviderId)) return false;
  if (model.provider === 'local_lora') {
    return isLocalFinetuningEnabled(env);
  }
  if (model.provider === 'openai') {
    return Boolean(model.credentialId && model.credentialStatus === 'active');
  }
  if (model.provider === 'litellm') {
    const hasEndpoint = Boolean(model.endpointUrl?.trim() || env.LITELLM_PROXY_URL?.trim());
    if (!hasEndpoint) return false;
    if (model.credentialId && model.credentialStatus !== 'active') return false;
    return true;
  }
  if (model.provider === 'llamafactory') {
    const hasEndpoint = Boolean(model.endpointUrl?.trim() || env.LLAMAFACTORY_API_URL?.trim());
    if (!hasEndpoint) return false;
    if (model.credentialId && model.credentialStatus !== 'active') return false;
    return true;
  }
  // openai_compatible requires an endpoint URL; if a credential is attached it must be active
  if (!model.endpointUrl?.trim()) return false;
  if (model.credentialId && model.credentialStatus !== 'active') return false;
  return true;
}

export function mapProviderFinetuneStatus(raw: unknown): FinetuneJobStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'succeeded' || s === 'completed' || s === 'finished') return 'succeeded';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'running' || s === 'training' || s === 'in_progress' || s === 'validating_files') {
    return 'running';
  }
  return 'queued';
}

export function deriveFinetuneErrorHint(
  errorMessage: string | null | undefined,
  provider: FinetuneProviderId
): string | null {
  if (!errorMessage || !errorMessage.trim()) return null;
  const msg = errorMessage.toLowerCase();
  if (msg.includes('out of memory') || msg.includes('cuda oom') || msg.includes('oom')) {
    return 'GPU memory exhausted. Reduce batch size, enable LoRA/QLoRA, or shorten max sequence length and retry.';
  }
  if (msg.includes('no cuda gpu') || msg.includes('refusing to train')) {
    return 'This sidecar host has no CUDA GPU. Use a GPU host or choose a tiny model (<1B parameters).';
  }
  if (msg.includes('401') || msg.includes('403') || msg.includes('unauthorized') || msg.includes('invalid api key')) {
    if (provider === 'litellm') {
      return 'Check LITELLM_MASTER_KEY or the attached workspace credential and retry.';
    }
    if (provider === 'llamafactory') {
      return 'Check LLAMAFACTORY_API_TOKEN matches the sidecar token and retry.';
    }
    if (provider === 'local_lora') {
      return 'Check PYTHON_SERVICE_TOKEN matches the python-engine sidecar token and retry.';
    }
    return 'Verify the provider API key is active, has fine-tuning permissions, and retry.';
  }
  if (msg.includes('econnrefused') || msg.includes('fetch failed') || msg.includes('enotfound') || msg.includes('unreachable')) {
    if (provider === 'llamafactory') {
      return 'LLaMA-Factory sidecar is unreachable. Confirm the GPU profile container is running on LLAMAFACTORY_API_URL.';
    }
    if (provider === 'local_lora') {
      return 'Python fine-tuning sidecar is unreachable. Confirm python-engine is running at PYTHON_SERVICE_URL.';
    }
    if (provider === 'litellm') {
      return 'LiteLLM proxy is unreachable. Confirm the litellm Compose profile is running on LITELLM_PROXY_URL.';
    }
    return 'Provider endpoint could not be reached. Verify the endpoint URL and network access.';
  }
  if (msg.includes('429') || msg.includes('rate limit') || msg.includes('quota')) {
    return 'Provider rate limit or billing quota reached. Wait briefly or check your provider account quota.';
  }
  if (msg.includes('timeout') || msg.includes('timed out')) {
    return 'Request timed out waiting for the training provider. Retry or inspect provider logs.';
  }
  if (msg.includes('format') || msg.includes('jsonl') || (msg.includes('invalid') && msg.includes('file'))) {
    return 'Training dataset format was rejected by the provider. Re-export approved records and inspect for malformed entries.';
  }
  return 'Inspect the provider error details, verify dataset quality and credentials, and resubmit.';
}
