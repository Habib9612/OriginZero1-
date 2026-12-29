/**
 * OriginZero Model Intelligence — Phase 10 Distillation Bridge Types & Feature Flags.
 */
import type {ProviderId} from '../models/types.ts';

export type DistillationTaskType = 'instruction' | 'chat' | 'qa';

export type DistillationStatus =
  | 'queued'
  | 'generating'
  | 'validating'
  | 'dataset_ready'
  | 'training'
  | 'evaluating'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TeacherType = 'open_weight' | 'provider_api' | 'local' | 'custom';

export interface DistillationJob {
  jobId: string;
  tenantId: string;
  projectId: string | null;
  teacherModelId: string;
  teacherType: TeacherType;
  studentName: string;
  sourceSpaceId: string | null;
  sourceDatasetId: string | null;
  taskType: DistillationTaskType;
  targetRecordCount: number;
  qualityThreshold: number;
  customTemplate: string | null;
  templateVersion: string;
  autoTrain: boolean;
  autoEval: boolean;
  status: DistillationStatus;
  generatedCount: number;
  acceptedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  teacherCostCents: number;
  datasetId: string | null;
  datasetVersionId: string | null;
  finetuneJobId: string | null;
  studentModelId: string | null;
  evalRunId: string | null;
  teacherEvalRunId: string | null;
  error: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  // Optional Phase 5 informational lineage hook (populated on read)
  staleSourceCount?: number;
  staleMessage?: string | null;
}

export interface CreateDistillationJobInput {
  tenantId: string;
  projectId?: string | null;
  teacherModelId: string;
  studentName?: string;
  sourceSpaceId?: string | null;
  sourceDatasetId?: string | null;
  taskType: DistillationTaskType;
  targetRecordCount: number;
  qualityThreshold?: number;
  customTemplate?: string | null;
  autoTrain?: boolean;
  autoEval?: boolean;
  userId?: string | null;
}

export interface DistillationComparisonMetric {
  key: 'passRatePct' | 'avgAnswerCorrectness' | 'avgFaithfulness' | 'avgContextRelevance' | 'avgCitationAccuracy';
  label: string;
  teacherScore: number;
  studentScore: number;
  delta: number;
  retentionPct: number | null;
}

export interface DistillationComparisonReport {
  available: boolean;
  reason?: string;
  jobId: string;
  studentModelId: string | null;
  teacherModelId: string;
  evalRunId: string | null;
  teacherEvalRunId: string | null;
  overallRetentionPct: number | null;
  summaryLine: string | null;
  metrics: DistillationComparisonMetric[];
  studentLatencyMs: number | null;
  teacherLatencyMs: number | null;
  studentCostUsd: number | null;
  teacherCostUsd: number | null;
}

export class DistillationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'DISTILLATION_ERROR') {
    super(message);
    this.name = 'DistillationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const ACTIVE_DISTILLATION_STATUSES: readonly DistillationStatus[] = [
  'generating',
  'validating',
  'training',
  'evaluating',
];

export const TERMINAL_DISTILLATION_STATUSES: readonly DistillationStatus[] = [
  'dataset_ready',
  'completed',
  'failed',
  'cancelled',
];

export function isDistillationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_DISTILLATION_ENABLED?.trim().toLowerCase() === 'true';
}

export function getDistillationMaxConcurrent(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.ORIGINZERO_DISTILLATION_MAX_CONCURRENT;
  if (!raw) return 2;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 2;
  return Math.min(20, parsed);
}

export function getDistillationBatchConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.ORIGINZERO_DISTILLATION_BATCH_CONCURRENCY;
  if (!raw) return 4;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 4;
  return Math.min(16, parsed);
}

/**
 * Display-only classification derived from the connected model's provider.
 * The platform accepts ANY connected model as teacher (ToS-neutral).
 */
export function deriveTeacherType(provider: ProviderId | string): TeacherType {
  switch (provider) {
    case 'ollama':
    case 'llamafactory':
      return 'local';
    case 'openai_compatible':
      return 'open_weight';
    case 'custom_http':
      return 'custom';
    case 'openai':
    case 'anthropic':
    case 'gemini':
    case 'litellm':
    default:
      return 'provider_api';
  }
}

export function isValidTaskType(value: string): value is DistillationTaskType {
  return value === 'instruction' || value === 'chat' || value === 'qa';
}
