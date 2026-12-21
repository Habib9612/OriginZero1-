/**
 * OriginZero GIE-04 — Relationship Intelligence & Knowledge Graph Types.
 *
 * Explicitly separates:
 *  - Relationship Mention (raw source statement with exact quote & provenance)
 *  - Relationship Candidate (proposed ontology mapping, not yet accepted)
 *  - Relationship Assertion (canonical deduplicated edge connecting GIE-03 entities)
 *  - Evidence (immutable provenance pointer + licence/rights metadata)
 *  - Observation (individual supporting/contradicting sighting with syndication fingerprint)
 *  - Inference (derived relationship, NEVER silently promoted to verified)
 */
import type {ValidationIssue} from '../types.ts';

export type SourceReliabilityTier =
  | 'primary_regulatory'
  | 'peer_reviewed'
  | 'authoritative_api'
  | 'standard'
  | 'weak_unverified';

export type EvidenceKind = 'direct' | 'indirect' | 'structured_api' | 'inferred';

export type EvidencePolarity = 'supports' | 'contradicts';

export type RelationshipCandidateKind = 'direct' | 'inferred' | 'structured';

export type RelationshipCandidateStatus =
  | 'pending'
  | 'accepted'
  | 'needs_review'
  | 'rejected'
  | 'unknown_predicate';

export type AssertionKind = 'direct' | 'inferred' | 'derived_inverse';

export type VerificationStatus =
  | 'unverified'
  | 'corroborated'
  | 'verified'
  | 'contested'
  | 'deprecated';

export type OverallAssessment =
  | 'strong_support'
  | 'moderate_support'
  | 'weak_support'
  | 'insufficient_evidence'
  | 'conflicting';

export type RelationshipReviewKind =
  | 'ambiguous_predicate'
  | 'unknown_predicate'
  | 'ontology_violation'
  | 'conflicting_evidence'
  | 'weak_source_support'
  | 'temporal_uncertainty'
  | 'duplicate_suspect'
  | 'high_impact_assertion'
  | 'unsupported_inference';

export type RelationshipReviewStatus = 'pending' | 'approved' | 'rejected' | 'deferred';

export interface SourceRightsMetadata {
  licenceId?: string;
  commercialReuseAllowed?: boolean;
  aiTrainingEligible?: boolean;
  retentionDays?: number;
  sourceUrl?: string | null;
  copyrightNotice?: string;
  consentScope?: string;
}

export interface SourceProvenanceInput {
  sourceId: string;
  sourceGroupKey?: string; // canonical publisher/wire-service group for syndication dedup
  sourceDocumentId: string;
  rawArtifactId?: string | null;
  rawArtifactVersionId?: string | null;
  evidenceRecordId?: string | null;
  temporalSnapshotId?: string | null;
  sourceReliabilityTier?: SourceReliabilityTier;
  sourceRights?: SourceRightsMetadata;
  observedAt?: string;
}

export interface RelationshipMentionRecord {
  mentionId: string;
  tenantScope: string;
  sourceId: string;
  sourceGroupKey: string;
  sourceDocumentId: string;
  rawArtifactId: string | null;
  rawArtifactVersionId: string | null;
  temporalSnapshotId: string | null;
  blockId: string | null;
  charStart: number | null;
  charEnd: number | null;
  exactQuote: string;
  subjectText: string;
  predicateText: string;
  objectText: string;
  subjectEntityId: string | null;
  objectEntityId: string | null;
  subjectLinkingConfidence: number | null;
  objectLinkingConfidence: number | null;
  language: string;
  script: string;
  extractionMethod: string;
  algorithmVersion: string;
  extractionConfidence: number;
  contentFingerprintSha256: string;
  sourceRights: SourceRightsMetadata;
  isInference: boolean;
  observedAt: string;
  createdAt: string;
}

export interface RelationshipCandidateRecord {
  candidateId: string;
  tenantScope: string;
  mentionId: string;
  subjectEntityId: string | null;
  objectEntityId: string | null;
  subjectTypeUri: string | null;
  objectTypeUri: string | null;
  predicateUri: string | null;
  proposedPredicateKey: string;
  ontologyId: string;
  ontologyVersionId: string;
  candidateKind: RelationshipCandidateKind;
  extractionConfidence: number;
  entityLinkingConfidence: number;
  evidenceQuality: number;
  overallAssessment: OverallAssessment;
  probabilityCalibrated: boolean;
  validationValid: boolean;
  validationIssues: ValidationIssue[];
  properties: Record<string, unknown>;
  validFrom: string | null;
  validUntil: string | null;
  observedAt: string;
  status: RelationshipCandidateStatus;
  assertionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RelationshipSignalBreakdown {
  extractionMethod: string;
  entityResolutionQuality: number;
  sourceReliabilityTier: SourceReliabilityTier;
  evidenceSpecificity: number;
  isDirectEvidence: boolean;
  independentCorroborationCount: number;
  totalObservationCount: number;
  contradictionCount: number;
  temporalConsistent: boolean;
  ontologyCompatible: boolean;
  isSymmetric: boolean;
  isTransitive: boolean;
  hasInverse: boolean;
  probabilityCalibrated: false;
  notes: string[];
}

export interface RelationshipAssertionRecord {
  assertionId: string;
  tenantScope: string;
  assertionKey: string;
  subjectEntityId: string;
  predicateUri: string;
  predicateKey: string;
  objectEntityId: string;
  isSymmetric: boolean;
  isTransitive: boolean;
  inversePredicateUri: string | null;
  ontologyId: string;
  ontologyVersionId: string;
  assertionKind: AssertionKind;
  verificationStatus: VerificationStatus;
  extractionConfidence: number;
  entityLinkingConfidence: number;
  evidenceQuality: number;
  overallAssessment: OverallAssessment;
  probabilityCalibrated: boolean;
  observedAt: string;
  validFrom: string | null;
  validUntil: string | null;
  firstObservedAt: string;
  lastObservedAt: string;
  lastVerifiedAt: string | null;
  independentCorroborationCount: number;
  totalObservationCount: number;
  contradictionCount: number;
  properties: Record<string, unknown>;
  signals: RelationshipSignalBreakdown;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RelationshipEvidenceRecord {
  evidenceId: string;
  tenantScope: string;
  assertionId: string;
  mentionId: string | null;
  sourceId: string;
  sourceGroupKey: string;
  sourceDocumentId: string;
  rawArtifactId: string | null;
  rawArtifactVersionId: string | null;
  evidenceRecordId: string | null;
  temporalSnapshotId: string | null;
  exactQuote: string;
  charStart: number | null;
  charEnd: number | null;
  evidenceKind: EvidenceKind;
  polarity: EvidencePolarity;
  sourceReliabilityTier: SourceReliabilityTier;
  extractionMethod: string;
  algorithmVersion: string;
  sourceRights: SourceRightsMetadata;
  contentFingerprintSha256: string;
  observedAt: string;
  createdAt: string;
}

export interface RelationshipObservationRecord {
  observationId: string;
  tenantScope: string;
  assertionId: string;
  evidenceId: string;
  sourceId: string;
  sourceGroupKey: string;
  contentFingerprintSha256: string;
  polarity: EvidencePolarity;
  isIndependent: boolean;
  dedupReason: string | null;
  validFrom: string | null;
  validUntil: string | null;
  observedAt: string;
  createdAt: string;
}

export interface RelationshipPropertyRecord {
  propertyRowId: string;
  tenantScope: string;
  assertionId: string;
  propertyKey: string;
  dataType: string;
  value: unknown;
  sourceEvidenceId: string | null;
  updatedAt: string;
}

export interface RelationshipHistoryRecord {
  historyId: string;
  tenantScope: string;
  assertionId: string | null;
  candidateId: string | null;
  eventType: string;
  actorType: string;
  actorId: string;
  reason: string;
  previousStatus: string | null;
  newStatus: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RelationshipReviewRecord {
  reviewId: string;
  tenantScope: string;
  reviewKind: RelationshipReviewKind;
  status: RelationshipReviewStatus;
  candidateId: string | null;
  assertionId: string | null;
  reason: string;
  evidence: Record<string, unknown>;
  requestedByUserId: string | null;
  decidedByUserId: string | null;
  decisionNotes: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RelationshipProfile extends RelationshipAssertionRecord {
  evidence: RelationshipEvidenceRecord[];
  observations: RelationshipObservationRecord[];
  propertiesList: RelationshipPropertyRecord[];
}

export interface RelationshipBudgetConfig {
  maxDepth: number;
  maxNodes: number;
  maxRelationships: number;
  queryTimeoutMs: number;
  defaultPageLimit: number;
}

export interface RelationshipAcceptanceConfig {
  probabilityCalibrated: false;
  minExtractionConfidenceForAuto: number;
  minEntityLinkingConfidenceForAuto: number;
  minEvidenceQualityForAuto: number;
  minIndependentSourcesForCorroborated: number;
  weakSourceTiers: SourceReliabilityTier[];
  highImpactPredicateKeys: string[];
  budgets: RelationshipBudgetConfig;
}

export interface GraphEdgeResult {
  assertion: RelationshipAssertionRecord;
  direction: 'outgoing' | 'incoming';
  fromEntityId: string;
  toEntityId: string;
  evidenceCount: number;
  evidence?: RelationshipEvidenceRecord[];
}

export interface GraphPathResult {
  nodes: string[];
  edges: GraphEdgeResult[];
  depth: number;
}

export interface GraphTraversalResult {
  rootEntityId: string;
  visitedNodes: string[];
  edges: GraphEdgeResult[];
  paths: GraphPathResult[];
  truncated: boolean;
  truncationReason: string | null;
  depthReached: number;
  latencyMs: number;
}

export interface StructuredRelationshipInput {
  subjectName?: string;
  subjectEntityId?: string;
  subjectTypeUri?: string;
  predicateKeyOrUri: string;
  objectName?: string;
  objectEntityId?: string;
  objectTypeUri?: string;
  exactQuote: string;
  properties?: Record<string, unknown>;
  validFrom?: string | null;
  validUntil?: string | null;
  polarity?: EvidencePolarity;
  evidenceKind?: EvidenceKind;
  isInference?: boolean;
  extractionConfidence?: number;
  charStart?: number | null;
  charEnd?: number | null;
  blockId?: string | null;
  language?: string;
}
