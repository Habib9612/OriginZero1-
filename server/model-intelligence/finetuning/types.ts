/**
 * OriginZero Model Intelligence — Provider Fine-Tuning Types & Helpers.
 */
import type {ModelConfigRecord, ProviderId} from '../models/types.ts';

export type FinetuneJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export const SUPPORTED_FINETUNE_PROVIDERS = ['openai', 'openai_compatible'] as const;
export type FinetuneProviderId = (typeof SUPPORTED_FINETUNE_PROVIDERS)[number];

export interface FinetuneMetrics {
  trainedTokens?: number | null;
  trainingLoss?: number | null;
  validationLoss?: number | null;
  approvedRecords?: number | null;
  resultFiles?: string[];
  estimatedFinish?: string | null;
  providerStatus?: string | null;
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
  hyperparameters?: FinetuneHyperparameters;
  userId?: string | null;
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
  >
): boolean {
  if (!model.isEnabled) return false;
  if (!isSupportedFinetuneProvider(model.provider as ProviderId)) return false;
  if (model.provider === 'openai') {
    return Boolean(model.credentialId && model.credentialStatus === 'active');
  }
  // openai_compatible requires an endpoint URL; if a credential is attached it must be active
  if (!model.endpointUrl?.trim()) return false;
  if (model.credentialId && model.credentialStatus !== 'active') return false;
  return true;
}

export function mapProviderFinetuneStatus(raw: unknown): FinetuneJobStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'succeeded' || s === 'completed') return 'succeeded';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'running' || s === 'training' || s === 'in_progress') return 'running';
  return 'queued';
}
