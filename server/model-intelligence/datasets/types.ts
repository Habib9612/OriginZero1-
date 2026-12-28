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

export interface DatasetRecord {
  datasetId: string;
  tenantId: string;
  projectId: string | null;
  name: string;
  description: string;
  datasetType: DatasetType;
  status: DatasetStatus;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  latestVersionNumber?: number;
  recordCount?: number;
  approvedCount?: number;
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
