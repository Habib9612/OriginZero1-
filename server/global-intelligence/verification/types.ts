/**
 * OriginZero GIE-05 — Shared Contracts for Verification, Contradiction Detection,
 * Contextual Source Assessment, Freshness & Constrained Evidence-Based Reasoning.
 *
 * Strictly separates:
 * - Observation (raw sighting from a source)
 * - Claim (structured entity-to-entity or entity-to-value proposition)
 * - Evidence (immutable quote + provenance + licence metadata)
 * - Inference / Derivation (rule-derived conclusion referencing premise IDs)
 * - Assessment (immutable verification decision + explainable confidence components)
 */

export type ClaimType = 'entity_to_entity' | 'entity_to_value';

export type EpistemicKind =
  | 'direct_observation'
  | 'logical_derivation'
  | 'probabilistic_inference'
  | 'unverified_hypothesis';

export type ClaimObjectKind = 'entity' | 'literal';

export type ImpactLevel = 'low' | 'standard' | 'high' | 'critical';

export type ClaimVerificationStatus =
  | 'UNASSESSED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'SUPPORTED'
  | 'CORROBORATED'
  | 'VERIFIED'
  | 'CONTESTED'
  | 'CONTRADICTED'
  | 'OUTDATED'
  | 'HISTORICAL'
  | 'INFERRED'
  | 'REJECTED'
  | 'HUMAN_REVIEW_REQUIRED';

export type FreshnessStatus =
  | 'CURRENT_RECENTLY_VERIFIED'
  | 'CURRENT_STALE_VERIFICATION'
  | 'HISTORICAL'
  | 'EXPIRED'
  | 'UNKNOWN_FRESHNESS';

export type VerificationReviewStatus = 'none' | 'pending' | 'approved' | 'rejected' | 'deferred';

export type SourceRole =
  | 'primary'
  | 'secondary'
  | 'aggregator'
  | 'syndicated'
  | 'user_generated'
  | 'internal_customer';

export type EvidenceDirectness = 'direct' | 'indirect' | 'structured_api' | 'inferred';

export type ClaimEvidencePolarity = 'supports' | 'contradicts';

export type ContradictionType =
  | 'DIRECT'
  | 'TEMPORAL'
  | 'ENTITY_RESOLUTION'
  | 'RELATIONSHIP'
  | 'NUMERIC'
  | 'SEMANTIC'
  | 'NON_CONTRADICTION';

export type ContradictionSeverity = 'none' | 'low' | 'medium' | 'high' | 'critical';

export type ContradictionRecordStatus =
  | 'open'
  | 'explained_non_conflict'
  | 'resolved_by_review'
  | 'superseded';

export type VerificationReviewKind =
  | 'conflicting_evidence'
  | 'high_impact_claim'
  | 'weak_source_quality'
  | 'uncertain_entity_identity'
  | 'high_risk_inference'
  | 'ambiguous_temporal'
  | 'insufficient_evidence';

export interface ClaimQualifierScope {
  geographicScope?: string | null;
  reportedPeriod?: string | null;
  isEstimate?: boolean;
  isAudited?: boolean;
  definitionNote?: string | null;
  contextDomain?: string | null;
  /** Optional explicit flag for claims originating from self-reported manufacturer/issuer docs */
  isSelfReported?: boolean;
}

export interface ClaimConfidenceComponents {
  extractionConfidence: number;
  entityResolutionConfidence: number;
  sourceQualityAssessment: number;
  evidenceDirectness: number;
  corroborationQuality: number;
  temporalConsistency: number;
  contradictionSeverity: number;
  /** Weighted summary heuristic; NEVER described as a calibrated statistical probability. */
  overallVerificationScore: number;
  probabilityCalibrated: false;
  formulaNote: string;
  limitations: string[];
}

export interface ClaimEvidenceRights {
  licenceId?: string;
  commercialReuseAllowed?: boolean;
  aiTrainingEligible?: boolean;
  retentionDays?: number;
  sourceUrl?: string | null;
  copyrightNotice?: string;
  consentScope?: string;
}

export interface ClaimEvidenceInput {
  sourceId: string;
  sourceGroupKey?: string;
  sourceDocumentId: string;
  sourceOrganization?: string | null;
  sourceRole?: SourceRole;
  isOriginalPublication?: boolean;
  originSourceId?: string | null;
  derivedFromSourceIds?: string[];
  rawArtifactId?: string | null;
  rawArtifactVersionId?: string | null;
  evidenceRecordId?: string | null;
  temporalSnapshotId?: string | null;
  relationshipEvidenceId?: string | null;
  exactQuote: string;
  charStart?: number | null;
  charEnd?: number | null;
  evidenceDirectness?: EvidenceDirectness;
  polarity?: ClaimEvidencePolarity;
  publishedAt?: string | null;
  observedAt?: string;
  reportedPeriod?: string | null;
  isAudited?: boolean | null;
  isEstimate?: boolean | null;
  geographicScope?: string | null;
  definitionNote?: string | null;
  hasConflictOfInterest?: boolean;
  conflictOfInterestNote?: string | null;
  historicalAccuracyScore?: number | null;
  transparencyScore?: number | null;
  sourceRights?: ClaimEvidenceRights;
  sourceMetadata?: Record<string, unknown>;
}

export interface ClaimRecord {
  claimId: string;
  tenantScope: string;
  claimKey: string;
  claimType: ClaimType;
  epistemicKind: EpistemicKind;
  subjectEntityId: string | null;
  subjectLabel: string;
  subjectTypeUri: string | null;
  predicateKey: string;
  predicateUri: string | null;
  objectKind: ClaimObjectKind;
  objectEntityId: string | null;
  objectLabel: string | null;
  objectTypeUri: string | null;
  literalValueText: string | null;
  literalNumericValue: number | null;
  literalUnit: string | null;
  literalCurrency: string | null;
  literalDataType: string | null;
  qualifierScope: ClaimQualifierScope;
  normalizedStatement: string;
  originalWording: string;
  domainKey: string;
  claimCategory: string;
  impactLevel: ImpactLevel;
  ontologyId: string;
  ontologyVersionId: string;
  extractionMethod: string;
  extractionVersion: string;
  verificationStatus: ClaimVerificationStatus;
  freshnessStatus: FreshnessStatus;
  reviewStatus: VerificationReviewStatus;
  confidence: ClaimConfidenceComponents;
  probabilityCalibrated: false;
  sourceRelationshipId: string | null;
  firstObservedAt: string;
  lastObservedAt: string;
  validFrom: string | null;
  validUntil: string | null;
  lastVerifiedAt: string | null;
  latestAssessmentId: string | null;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClaimObservationRecord {
  observationId: string;
  tenantScope: string;
  claimId: string;
  sourceId: string;
  sourceGroupKey: string;
  sourceDocumentId: string;
  originFingerprintSha256: string;
  originalWording: string;
  extractionMethod: string;
  extractionVersion: string;
  polarity: 'supports' | 'contradicts' | 'neutral';
  isIndependent: boolean;
  dedupReason: string | null;
  observedAt: string;
  publishedAt: string | null;
  reportedPeriod: string | null;
  createdAt: string;
}

export interface ClaimEvidenceRecord {
  evidenceId: string;
  tenantScope: string;
  claimId: string;
  observationId: string | null;
  sourceId: string;
  sourceGroupKey: string;
  sourceDocumentId: string;
  sourceOrganization: string | null;
  sourceRole: SourceRole;
  isOriginalPublication: boolean;
  originSourceId: string | null;
  derivedFromSourceIds: string[];
  rawArtifactId: string | null;
  rawArtifactVersionId: string | null;
  evidenceRecordId: string | null;
  temporalSnapshotId: string | null;
  relationshipEvidenceId: string | null;
  exactQuote: string;
  charStart: number | null;
  charEnd: number | null;
  evidenceDirectness: EvidenceDirectness;
  polarity: ClaimEvidencePolarity;
  isIndependent: boolean;
  independenceReason: string | null;
  contentFingerprintSha256: string;
  publishedAt: string | null;
  observedAt: string;
  reportedPeriod: string | null;
  isAudited: boolean | null;
  isEstimate: boolean | null;
  geographicScope: string | null;
  definitionNote: string | null;
  sourceMetadata: Record<string, unknown>;
  sourceRights: ClaimEvidenceRights;
  qualityScore: number;
  createdAt: string;
}

export interface SourceAssessmentRecord {
  assessmentId: string;
  tenantScope: string;
  sourceId: string;
  sourceGroupKey: string;
  contextDomain: string;
  claimPredicateKey: string | null;
  identifiableOrganization: boolean;
  sourceRole: SourceRole;
  isOriginalPublication: boolean;
  transparencyScore: number;
  specificityScore: number;
  historicalAccuracyScore: number | null;
  conflictOfInterestFlag: boolean;
  conflictOfInterestNote: string | null;
  licenceId: string | null;
  commercialReuseAllowed: boolean | null;
  aiTrainingEligible: boolean | null;
  contextualReliabilityScore: number;
  probabilityCalibrated: false;
  reasons: string[];
  metadata: Record<string, unknown>;
  assessedAt: string;
}

export interface PipelineStageResult {
  stage: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  name: string;
  outcome: 'pass' | 'warn' | 'fail' | 'review' | 'skip';
  summary: string;
  details?: Record<string, unknown>;
}

export interface ExcludedEvidenceNote {
  evidenceId: string;
  sourceId: string;
  reason: string;
}

export interface AssessmentExplanation {
  evidenceConsideredCount: number;
  evidenceExcluded: ExcludedEvidenceNote[];
  supportingSources: string[];
  contradictingSources: string[];
  independentSupportCount: number;
  independentContradictCount: number;
  duplicateOrSyndicatedCount: number;
  assumptions: string[];
  remainingUncertainty: string[];
  recommendedNextEvidence: string[];
  statusRationale: string;
}

export interface ClaimAssessmentRecord {
  assessmentId: string;
  tenantScope: string;
  claimId: string;
  previousStatus: ClaimVerificationStatus | null;
  assignedStatus: ClaimVerificationStatus;
  freshnessStatus: FreshnessStatus;
  epistemicKind: EpistemicKind;
  confidence: ClaimConfidenceComponents;
  probabilityCalibrated: false;
  explanation: AssessmentExplanation;
  stageResults: PipelineStageResult[];
  evidenceConsideredIds: string[];
  evidenceExcluded: ExcludedEvidenceNote[];
  supportingSourceIds: string[];
  contradictingSourceIds: string[];
  independentSupportCount: number;
  independentContradictCount: number;
  contradictionIds: string[];
  ontologyVersionId: string;
  assessorType: 'deterministic_pipeline' | 'human_reviewer' | 'system_reassessment';
  assessorId: string;
  reason: string;
  assessedAt: string;
}

export interface ContradictionRecord {
  contradictionId: string;
  tenantScope: string;
  primaryClaimId: string;
  conflictingClaimId: string | null;
  primaryEvidenceId: string | null;
  conflictingEvidenceId: string | null;
  contradictionType: ContradictionType;
  isTrueContradiction: boolean;
  severity: ContradictionSeverity;
  resolutionHint: string | null;
  explanation: string;
  factorsConsidered: Record<string, unknown>;
  status: ContradictionRecordStatus;
  detectedAt: string;
  updatedAt: string;
}

export interface FreshnessPolicy {
  policyKey: string;
  label: string;
  recentVerificationDays: number;
  expirationDays: number | null;
  historicallyStable: boolean;
  notes: string;
}

export interface FreshnessEvaluation {
  status: FreshnessStatus;
  policyKey: string;
  ageSinceVerifiedDays: number | null;
  ageSinceObservedDays: number | null;
  isExpired: boolean;
  isHistorical: boolean;
  temporalUncertainty: boolean;
  explanation: string;
}

export interface ReasoningDerivationRecord {
  derivationId: string;
  tenantScope: string;
  outputClaimId: string | null;
  ruleId: string;
  ruleVersion: string;
  epistemicKind: 'logical_derivation' | 'probabilistic_inference' | 'unverified_hypothesis';
  subjectEntityId: string | null;
  predicateKey: string;
  objectEntityId: string | null;
  objectLiteral: string | null;
  conclusionText: string;
  inputClaimIds: string[];
  inputRelationshipIds: string[];
  ontologyVersionId: string;
  assumptions: string[];
  confidence: ClaimConfidenceComponents;
  limitations: string[];
  probabilityCalibrated: false;
  derivedBy: string;
  derivedAt: string;
}

export interface VerificationReviewRecord {
  reviewId: string;
  tenantScope: string;
  claimId: string;
  reviewKind: VerificationReviewKind;
  status: Exclude<VerificationReviewStatus, 'none'>;
  previousStatus: ClaimVerificationStatus;
  newStatus: ClaimVerificationStatus | null;
  reason: string;
  evidenceConsidered: string[];
  requestedByUserId: string | null;
  reviewerId: string | null;
  reviewerOrgId: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubmitClaimInput {
  claimType?: ClaimType;
  epistemicKind?: EpistemicKind;
  subjectEntityId?: string | null;
  subjectName?: string;
  subjectTypeUri?: string | null;
  predicateKey: string;
  predicateUri?: string | null;
  objectKind?: ClaimObjectKind;
  objectEntityId?: string | null;
  objectName?: string;
  objectTypeUri?: string | null;
  literalValueText?: string | null;
  literalNumericValue?: number | null;
  literalUnit?: string | null;
  literalCurrency?: string | null;
  literalDataType?: string | null;
  qualifierScope?: ClaimQualifierScope;
  originalWording: string;
  domainKey?: string;
  claimCategory?: string;
  impactLevel?: ImpactLevel;
  ontologyId?: string;
  extractionMethod?: string;
  extractionVersion?: string;
  extractionConfidence?: number;
  validFrom?: string | null;
  validUntil?: string | null;
  sourceRelationshipId?: string | null;
  /** Optional untrusted assertion that caller claims an LLM says it's verified — strictly ignored! */
  llmSelfDeclaredVerified?: boolean;
  evidence: ClaimEvidenceInput[];
}

export interface ClaimDetail extends ClaimRecord {
  supportingEvidence: ClaimEvidenceRecord[];
  contradictingEvidence: ClaimEvidenceRecord[];
  observations: ClaimObservationRecord[];
  contradictions: ContradictionRecord[];
  latestAssessment: ClaimAssessmentRecord | null;
  freshness: FreshnessEvaluation;
  reviews: VerificationReviewRecord[];
}
