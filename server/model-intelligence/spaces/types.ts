/**
 * OriginZero Model Intelligence — Knowledge Spaces, Permissions & Governance Types.
 */
import type {BlockType, DocumentBlock} from '../extraction/types.ts';

export type SpaceStatus = 'active' | 'archived' | 'deleted';

export type GovernanceState = 'INCLUDED' | 'EXCLUDED';

export type ResourceType = 'space' | 'document' | 'block';

export type SubjectType = 'user' | 'role' | 'api_key';

export type ResourceAccessLevel = 'viewer' | 'editor' | 'admin' | 'owner' | 'deny';

export type AccessPurpose = 'retrieval' | 'training' | 'admin' | 'preview';

export type RedactionRuleType =
  | 'email'
  | 'phone'
  | 'credit_card'
  | 'ssn'
  | 'custom_regex'
  | 'sensitive_term';

export interface SpaceConfiguration {
  defaultInclusionState?: GovernanceState;
  defaultTrainingBlocked?: boolean;
  autoRedactOnAdd?: boolean;
  activeRedactionRuleTypes?: RedactionRuleType[];
  tags?: string[];
  [key: string]: unknown;
}

export interface KnowledgeSpace {
  spaceId: string;
  tenantId: string;
  projectId: string | null;
  projectScope: string;
  name: string;
  description: string;
  status: SpaceStatus;
  configuration: SpaceConfiguration;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  documentCount?: number;
  storageUsageBytes?: number;
}

export interface SpaceDocumentMembership {
  id: string;
  spaceId: string;
  tenantId: string;
  artifactId: string;
  artifactVersionId: string;
  extractionId: string | null;
  governanceState: GovernanceState;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
  addedByUserId: string | null;
  addedAt: string;
  updatedAt: string;
  // Enriched presentation fields:
  artifactFilename?: string;
  artifactCategory?: string;
  fileExtension?: string;
  byteSize?: number;
  blockCount?: number;
  extractionStatus?: string;
}

export interface ResourcePermission {
  permissionId: string;
  tenantId: string;
  resourceType: ResourceType;
  resourceId: string;
  subjectType: SubjectType;
  subjectId: string;
  accessLevel: ResourceAccessLevel;
  grantedByUserId: string | null;
  createdAt: string;
}

export interface GovernancePolicy {
  policyId: string;
  tenantId: string;
  spaceId: string | null;
  policyName: string;
  defaultInclusionState: GovernanceState;
  defaultTrainingBlocked: boolean;
  autoRedactionEnabled: boolean;
  rulesConfig: Record<string, unknown>;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GovernanceDecision {
  decisionId: string;
  tenantId: string;
  spaceId: string | null;
  artifactId: string;
  artifactVersionId: string;
  blockId: string | null;
  inclusionState: GovernanceState;
  isRedacted: boolean;
  isTrainingBlocked: boolean;
  reason: string | null;
  decidedByUserId: string | null;
  createdAt: string;
}

export interface RedactionRule {
  ruleId: string;
  tenantId: string;
  spaceId: string | null;
  ruleName: string;
  ruleType: RedactionRuleType;
  pattern: string;
  maskReplacement: string;
  isActive: boolean;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RedactionAppliedSummary {
  ruleId?: string;
  ruleType: string;
  ruleName: string;
  matchesCount: number;
}

export interface RedactedBlock {
  blockId: string;
  blockType: BlockType;
  parentBlockId: string | null;
  contentText: string;
  contentJson: Record<string, unknown>;
  pageNumber: number | null;
  confidence: number;
  redacted: boolean;
  replacementsCount: number;
}

export interface RedactionResultRecord {
  resultId: string;
  tenantId: string;
  spaceId: string;
  artifactVersionId: string;
  extractionId: string;
  transformationVersion: number;
  rulesApplied: RedactionAppliedSummary[];
  redactedBlocks: RedactedBlock[];
  totalReplacements: number;
  createdAt: string;
}

export interface AccessAuditRecord {
  auditId: string;
  tenantId: string;
  spaceId: string | null;
  artifactVersionId: string | null;
  action: string;
  actorType: 'user' | 'api_key' | 'system';
  actorId: string;
  purpose: AccessPurpose;
  decision: 'ALLOWED' | 'DENIED';
  denialReason: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface KnowledgeAccessRequest {
  tenantId: string;
  spaceId: string;
  artifactVersionId?: string;
  blockId?: string;
  userId?: string | null;
  apiKeyId?: string | null;
  orgRole?: string | null;
  authMode?: 'api_key' | 'admin_key' | 'preview_session' | 'customer_session';
  projectId?: string | null;
  purpose: AccessPurpose;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface KnowledgeAuthorizationResult {
  authorized: boolean;
  decision: 'ALLOWED' | 'DENIED';
  reason?: string;
  space?: KnowledgeSpace;
  membership?: SpaceDocumentMembership;
  governanceState?: GovernanceState;
  isRedacted?: boolean;
  isTrainingBlocked?: boolean;
  requiresRedactedView?: boolean;
  auditId?: string;
}

export interface AvailableVaultDocument {
  artifactId: string;
  artifactVersionId: string;
  versionNumber: number;
  originalFilename: string;
  fileCategory: string;
  fileExtension: string;
  byteSize: number;
  projectId: string | null;
  extractionId: string | null;
  extractionStatus: string | null;
  blockCount: number;
  createdAt: string;
}

export class SpacesError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'SPACES_ERROR') {
    super(message);
    this.name = 'SpacesError';
    this.statusCode = statusCode;
    this.code = code;
  }
}
