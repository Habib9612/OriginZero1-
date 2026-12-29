/**
 * OriginZero Model Intelligence — Phase 7 Dataset Intelligence Types.
 */

export type DatasetType =
  | 'qa'
  | 'instruction'
  | 'retrieval_eval'
  | 'context_qa'
  | 'classification'
  | 'summarization';

export type DatasetStatus = 'draft' | 'generating' | 'ready' | 'archived';

export type ValidationStatus = 'approved' | 'rejected' | 'pending_review' | 'flagged';

export type GenerationSource = 'space' | 'synthetic';

export type DatasetSplit = 'train' | 'val' | 'all';

export type SyntheticMode =
  | 'instruction_augmentation'
  | 'hard_negative_mining'
  | 'claim_backed_qa';

export type LicenseSource = 'declared' | 'inferred' | 'manual' | 'unknown';

export interface DatasetSourceLineage {
  artifactId: string;
  artifactVersionId: string;
  extractionId?: string | null;
  connectorId?: string | null;
  externalResourceId?: string | null;
  spaceId: string;
  blockIds: string[];
  chunkIds: string[];
  governanceState: string;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
  sourceFilename: string;
  sourceOwner?: string | null;
  sourceUrl?: string | null;
  sourceFactId?: string | null;
  retrievedAt?: string | null;
  contentHash?: string | null;
  sourceLicense?: string | null;
  licenseSource?: LicenseSource;
  syntheticMode?: SyntheticMode;
  syntheticEngine?: string;
}

export interface QualityScores {
  completeness: number; // 0-100
  accuracy: number; // 0-100
  evidenceCoverage: number; // 0-100
  diversity: number; // 0-100
  duplicationPenalty: number; // 0-100
  governanceCompliance: number; // 0-100
  freshness: number; // 0-100
  overallScore: number; // 0-100
  explanation: string[];
}

export interface DatasetRecordRecord {
  recordId: string;
  datasetId: string;
  versionId: string;
  tenantId: string;
  externalId: string;
  prompt: string;
  completion: string;
  context: string | null;
  sourceMetadata: DatasetSourceLineage;
  qualityScores: QualityScores;
  validationStatus: ValidationStatus;
  generationSource: GenerationSource;
  sourceUrl?: string | null;
  sourceFactId?: string | null;
  staleAt?: string | null;
  staleDeltaId?: string | null;
  sourceLicense?: string | null;
  licenseSource?: LicenseSource;
  retrievedAt?: string | null;
  contentHash?: string | null;
  reviewNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DatasetVersionRecord {
  versionId: string;
  datasetId: string;
  tenantId: string;
  versionNumber: number;
  recordCount: number;
  manifest: Record<string, unknown>;
  createdAt: string;
}

export interface DatasetFreshnessSummary {
  score: number;
  staleCount: number;
  totalCount: number;
  oldestRecordAge: number | null;
  oldestStaleSince?: string | null;
  lastComputedAt: string;
}

export type DatasetLicenseSummary = Record<string, number> & {
  unknown: number;
};

export interface DatasetVerificationCriterion {
  met: boolean;
  detail: string;
}

export interface DatasetVerificationStatus {
  verified: boolean;
  verifiedAt: string | null;
  qualityThreshold: number;
  criteria: {
    freshness: DatasetVerificationCriterion;
    provenance: DatasetVerificationCriterion;
    licensing: DatasetVerificationCriterion;
    governance: DatasetVerificationCriterion;
    quality: DatasetVerificationCriterion;
  };
}

export interface DatasetRecord {
  datasetId: string;
  tenantId: string;
  projectId: string | null;
  name: string;
  description: string;
  datasetType: DatasetType;
  status: DatasetStatus;
  driftThresholdPct?: number | null;
  freshnessScore?: number | null;
  freshnessComputedAt?: string | null;
  verifiedAt?: string | null;
  freshness?: DatasetFreshnessSummary;
  licenseSummary?: DatasetLicenseSummary;
  verification?: DatasetVerificationStatus;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  latestVersionNumber?: number;
  recordCount?: number;
  approvedCount?: number;
}

export interface DatasetStalenessSummary {
  datasetId: string;
  versionId: string | null;
  versionNumber: number | null;
  totalRecords: number;
  staleRecords: number;
  stalePct: number;
  driftThresholdPct: number | null;
  breached: boolean;
  staleSources: Array<{
    sourceUrl: string;
    staleCount: number;
    staleDeltaIds: string[];
    latestStaleAt: string;
  }>;
}

export class DatasetError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'DATASET_ERROR') {
    super(message);
    this.name = 'DatasetError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
