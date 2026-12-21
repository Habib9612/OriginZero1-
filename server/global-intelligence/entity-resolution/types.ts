/**
 * OriginZero GIE-03 — Entity Intelligence & Resolution Types.
 *
 * Strictly additive types aligned with GIE-01 research & GIE-02 ontology registry.
 * Preserves full lineage, reversibility, namespace qualification, and explainability.
 */

export type EntityStatus = 'active' | 'merged' | 'deprecated' | 'pending_review';

export type AliasKind =
  | 'canonical'
  | 'legal_name'
  | 'acronym'
  | 'abbreviation'
  | 'historical'
  | 'transliteration'
  | 'localized'
  | 'alternative'
  | 'brand';

export type BlockKind = 'prefix' | 'token' | 'acronym' | 'trigram' | 'translit';

export type MentionStatus = 'unconfirmed' | 'resolved' | 'needs_review' | 'rejected';

export type ResolutionDecision =
  | 'EXACT_MATCH'
  | 'HIGH_CONFIDENCE_MATCH'
  | 'POSSIBLE_MATCH'
  | 'NO_MATCH'
  | 'AMBIGUOUS'
  | 'CONFLICTING_IDENTIFIERS'
  | 'HUMAN_REVIEW_REQUIRED';

export type ReviewKind =
  | 'resolution_disambiguation'
  | 'identifier_conflict'
  | 'merge_approval'
  | 'split_request';

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'deferred';

/**
 * Namespace-qualified external identifier.
 * Never assume uniqueness across namespaces (e.g., `lei:549300...` != `sec_cik:0000320193`).
 */
export interface ExternalIdentifierInput {
  namespace: string;
  value: string;
  isVerified?: boolean;
  sourceRef?: string | null;
  confidence?: number;
}

export interface EntityIdentifierRecord {
  identifierId: string;
  entityId: string;
  tenantScope: string;
  namespace: string;
  rawValue: string;
  normalizedValue: string;
  isVerified: boolean;
  sourceRef: string | null;
  confidence: number;
  createdAt: string;
  updatedAt: string;
}

export interface EntityAliasRecord {
  aliasId: string;
  entityId: string;
  tenantScope: string;
  aliasText: string;
  normalizedAlias: string;
  aliasKind: AliasKind;
  language: string;
  script: string;
  isPrimary: boolean;
  sourceRef: string | null;
  confidence: number;
  createdAt: string;
}

export interface EntityRelationHint {
  predicateKey: string;
  targetEntityId?: string;
  targetName?: string;
  verified?: boolean;
  sourceRef?: string;
}

export interface EntityContextProfile {
  domainKeywords?: string[];
  jurisdictions?: string[];
  countries?: string[];
  industries?: string[];
  summary?: string;
  sourceDocumentIds?: string[];
}

export interface EntityRecord {
  entityId: string;
  tenantScope: string;
  entityTypeUri: string;
  canonicalName: string;
  normalizedName: string;
  language: string;
  script: string;
  description: string;
  ontologyId: string;
  ontologyVersionId: string;
  status: EntityStatus;
  mergedIntoEntityId: string | null;
  contextProfile: EntityContextProfile;
  attributes: Record<string, unknown>;
  knownRelations: EntityRelationHint[];
  embeddingVector: number[] | null;
  embeddingModel: string | null;
  embeddingVersion: string | null;
  embeddingDim: number | null;
  firstObservedAt: string;
  lastObservedAt: string;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EntityProfile extends EntityRecord {
  aliases: EntityAliasRecord[];
  identifiers: EntityIdentifierRecord[];
}

export interface NormalizationStep {
  rule: string;
  before: string;
  after: string;
}

export interface NormalizedNameResult {
  original: string;
  normalized: string;
  strictNormalized: string; // preserves legal suffixes / more tokens for strict checks
  coreTokens: string[];
  removedSuffixes: string[];
  acronym: string | null;
  detectedScript: string;
  detectedLanguage: string;
  transliteration: string | null;
  steps: NormalizationStep[];
}

export interface ExtractedIdentifier {
  namespace: string;
  rawValue: string;
  normalizedValue: string;
  start: number;
  end: number;
}

export interface EntityMentionRecord {
  mentionId: string;
  tenantScope: string;
  mentionText: string;
  normalizedMention: string;
  proposedTypeUri: string;
  sourceDocumentId: string;
  blockId: string | null;
  charStart: number | null;
  charEnd: number | null;
  contextWindow: string;
  language: string;
  script: string;
  extractionMethod: string;
  algorithmVersion: string;
  confidence: number;
  ontologyId: string;
  ontologyVersionId: string;
  extractedIdentifiers: ExtractedIdentifier[];
  resolutionId: string | null;
  resolvedEntityId: string | null;
  status: MentionStatus;
  recognizedAt: string;
  createdAt: string;
}

export interface MatchSignalBreakdown {
  exactVerifiedIdMatch: boolean;
  exactUnverifiedIdMatch: boolean;
  conflictingIdNamespaces: string[];
  canonicalNameSimilarity: number;
  bestAliasSimilarity: number;
  matchedAliasText: string | null;
  matchedAliasKind: AliasKind | null;
  acronymAgreement: boolean;
  transliterationAgreement: boolean;
  lexicalScore: number; // combined RapidFuzz-style score [0,1]
  jaroWinkler: number;
  levenshteinRatio: number;
  tokenSortRatio: number;
  tokenSetRatio: number;
  trigramJaccard: number;
  contextOverlapScore: number;
  contextConflictPenalty: number;
  matchedContextTerms: string[];
  countryAgreement: 'match' | 'conflict' | 'unknown';
  semanticSimilarity: number | null;
  semanticModelUsed: string | null;
  ontologyCompatible: boolean;
  ontologyRelation: 'exact' | 'subtype' | 'supertype' | 'sibling' | 'incompatible' | 'unknown';
  graphSharedRelations: number;
  graphConflictingAttributes: string[];
  logOdds: number;
  calibratedScore: number; // monotonic logistic mapping of logOdds [0,1] (NOT claimed empirical probability unless calibrated)
  probabilityCalibrated: boolean;
}

export interface ResolutionCandidateScore {
  entityId: string;
  canonicalName: string;
  entityTypeUri: string;
  status: EntityStatus;
  retrievalSources: string[];
  signals: MatchSignalBreakdown;
  evidenceLines: string[];
  blockedFromAutoMerge: boolean;
  blockReasons: string[];
}

export interface ResolutionResult {
  resolutionId: string;
  tenantScope: string;
  mentionId: string | null;
  inputName: string;
  normalizedInput: string;
  proposedTypeUri: string | null;
  decision: ResolutionDecision;
  selectedEntityId: string | null;
  selectedEntityName: string | null;
  score: number;
  logOdds: number;
  thresholdProfile: string;
  ontologyId: string;
  ontologyVersionId: string;
  signals: MatchSignalBreakdown | null;
  candidates: ResolutionCandidateScore[];
  explanation: string[];
  latencyMs: number;
  candidateRetrievalMs: number;
  createdByUserId: string | null;
  createdAt: string;
}

export interface MergeSnapshot {
  absorbedEntity: EntityRecord;
  absorbedAliasIds: string[];
  absorbedIdentifierIds: string[];
  copiedAliasIds: string[];
  copiedIdentifierIds: string[];
  previousSurvivingRelations: EntityRelationHint[];
  previousSurvivingContext: EntityContextProfile;
  previousSurvivingUpdatedAt: string;
}

export interface MergeEventRecord {
  mergeId: string;
  tenantScope: string;
  operationKind: 'merge' | 'split';
  survivingEntityId: string;
  absorbedEntityId: string;
  status: 'active' | 'reversed';
  reason: string;
  actorType: string;
  actorId: string;
  snapshot: MergeSnapshot;
  reversedAt: string | null;
  reversedByActorId: string | null;
  reversalReason: string | null;
  createdAt: string;
}

export interface IdentityHistoryRecord {
  historyId: string;
  tenantScope: string;
  entityId: string;
  eventType: string;
  actorType: string;
  actorId: string;
  reason: string;
  previousState: Record<string, unknown> | null;
  newState: Record<string, unknown> | null;
  relatedEntityId: string | null;
  mergeId: string | null;
  createdAt: string;
}

export interface EntityReviewRecord {
  reviewId: string;
  tenantScope: string;
  reviewKind: ReviewKind;
  status: ReviewStatus;
  resolutionId: string | null;
  mentionId: string | null;
  primaryEntityId: string | null;
  candidateEntityId: string | null;
  reason: string;
  evidence: Record<string, unknown>;
  requestedByUserId: string | null;
  decidedByUserId: string | null;
  decisionNotes: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResolutionThresholdConfig {
  profileName: string;
  probabilityCalibrated: boolean;
  /** Logistic score thresholds (prioritizes precision to prevent false merges) */
  exactMatchScore: number;
  highConfidenceScore: number;
  possibleMatchScore: number;
  ambiguityMargin: number; // if top-2 candidates are within this score gap, return AMBIGUOUS
  maxCandidates: number;
  maxBlockingKeys: number;
  /** Fellegi-Sunter log-odds prior & feature weights (log base e) */
  priorLogOdds: number;
  weights: {
    verifiedIdExact: number;
    unverifiedIdExact: number;
    conflictingIdPenalty: number;
    exactNormalizedName: number;
    highLexical: number;
    mediumLexical: number;
    lowLexicalPenalty: number;
    aliasExact: number;
    acronymAgreement: number;
    transliterationAgreement: number;
    contextMatch: number;
    contextConflictPenalty: number;
    countryMatch: number;
    countryConflictPenalty: number;
    semanticHigh: number;
    semanticMedium: number;
    ontologyExact: number;
    ontologyHierarchy: number;
    ontologySiblingPenalty: number;
    ontologyIncompatiblePenalty: number;
    graphRelationPerShared: number;
    graphRelationCap: number;
    attributeConflictPenalty: number;
  };
  /** Guardrails */
  allowAutoMergeOnNameAlone: boolean;
  allowAutoMergeOnEmbeddingAlone: boolean;
  semanticHighThreshold: number;
  semanticMediumThreshold: number;
  lexicalHighThreshold: number;
  lexicalMediumThreshold: number;
}
