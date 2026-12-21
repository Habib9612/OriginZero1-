/**
 * OriginZero Model Intelligence — Phase 5 AI Workspace Types.
 */
import type {ProviderId, TokenUsage} from '../models/types.ts';
import type {RetrievalSearchMode} from '../types/retrievalTypes.ts';

export type WorkspaceStatus = 'active' | 'archived' | 'deleted';
export type WorkspaceBehaviorMode =
  | 'grounded_only'
  | 'hybrid_labeled'
  | 'abstain_if_insufficient';

export interface WorkspaceRetrievalConfig {
  mode: RetrievalSearchMode;
  topK: number;
  rerank: boolean;
  exactMatchPriority: boolean;
  maxContextChars: number;
}

export interface WorkspaceBehaviorConfig {
  mode: WorkspaceBehaviorMode;
  systemInstructions: string;
  temperature: number;
  maxOutputTokens: number;
  includeHistoryTurns: number;
}

export interface AiWorkspaceRecord {
  workspaceId: string;
  tenantId: string;
  projectId: string | null;
  name: string;
  description: string;
  status: WorkspaceStatus;
  modelId: string | null;
  spaceIds: string[];
  retrievalConfig: WorkspaceRetrievalConfig;
  behaviorConfig: WorkspaceBehaviorConfig;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspacePermissionRecord {
  permissionId: string;
  tenantId: string;
  workspaceId: string;
  subjectType: 'user' | 'api_key' | 'role';
  subjectId: string;
  accessLevel: 'viewer' | 'editor' | 'admin' | 'owner' | 'deny';
  grantedByUserId: string | null;
  createdAt: string;
}

export interface ConversationRecord {
  conversationId: string;
  tenantId: string;
  workspaceId: string;
  title: string;
  status: 'active' | 'archived';
  createdByActorType: 'user' | 'api_key' | 'system';
  createdByActorId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ValidatedCitation {
  evidenceId: string;
  artifactId: string;
  artifactVersionId: string;
  sourceSha256: string;
  extractionId: string;
  chunkId: string;
  blockIds: string[];
  document: string;
  pageNumber: number | null;
  spaceId: string;
  governanceRepresentation: 'included' | 'redacted';
  isTrainingBlocked: boolean;
  verified: true;
  snippet: string;
}

export interface GroundedConfidence {
  level: 'supported' | 'limited' | 'insufficient';
  reason: string;
  verifiedCitationCount: number;
  retrievedHitCount: number;
  strippedInvalidCitations: string[];
  abstained: boolean;
}

export interface WorkspaceMessageRecord {
  messageId: string;
  tenantId: string;
  workspaceId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  modelId: string | null;
  provider: ProviderId | null;
  modelName: string | null;
  retrievalId: string | null;
  citations: ValidatedCitation[];
  confidence: GroundedConfidence | null;
  usage: (TokenUsage & {estimatedCostUsd?: number | null}) | null;
  status: 'completed' | 'abstained' | 'interrupted' | 'error';
  createdAt: string;
}

export interface GroundedAnswerResponse {
  requestId: string;
  workspaceId: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  answer: string;
  citations: ValidatedCitation[];
  confidence: GroundedConfidence;
  retrievalId: string | null;
  model: {
    modelId: string | null;
    provider: ProviderId | null;
    modelName: string | null;
  };
  usage: TokenUsage;
  estimatedCostUsd: number | null;
  telemetry: {
    retrievalLatencyMs: number;
    inferenceLatencyMs: number;
    totalLatencyMs: number;
    authorizedSpaces: number;
    authorizedDocuments: number;
    excludedDocumentsFiltered: number;
    redactedDocumentsServed: number;
    retrievalResultCount: number;
    hasTrainingBlockedSource: boolean;
    abstained: boolean;
  };
  warnings: string[];
}

export type WorkspaceStreamEvent =
  | {
      type: 'meta';
      requestId: string;
      workspaceId: string;
      conversationId: string;
      retrievalId: string | null;
      authorizedEvidenceIds: string[];
      retrievalLatencyMs: number;
      warnings: string[];
    }
  | {
      type: 'provisional_delta';
      text: string;
    }
  | {
      type: 'final';
      response: GroundedAnswerResponse;
    }
  | {
      type: 'error';
      code: string;
      error: string;
    };

export class WorkspaceError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = 'WORKSPACE_ERROR') {
    super(message);
    this.name = 'WorkspaceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
