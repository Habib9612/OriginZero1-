/**
 * OriginZero GIE-06 — Ontology Alignment & Promotion Types.
 */

export type AlignmentRelation = 'exactMatch' | 'closeMatch' | 'narrowMatch' | 'broadMatch';

export type AlignmentConfidenceBand = 'suggested' | 'recommended';

export type AlignmentProposalStatus = 'pending' | 'accepted' | 'rejected';

export interface AlignmentRationale {
  itemKind: 'type' | 'predicate';
  lexicalScore: number;
  structuralScore: number;
  categoryCompatible?: boolean;
  propertyOverlap?: string;
  domainRangeOverlap?: string;
  summary: string;
}

export interface AlignmentCandidate {
  targetOntologyId: string;
  localUri: string;
  targetUri: string;
  suggestedRelation: AlignmentRelation;
  confidence: number;
  band: AlignmentConfidenceBand;
  rationale: AlignmentRationale;
}

export interface AlignmentProposalRecord {
  proposalId: string;
  tenantScope: string;
  sourceOntologyId: string;
  sourceVersionId: string;
  targetOntologyId: string;
  localUri: string;
  targetUri: string;
  relation: AlignmentRelation;
  confidence: number;
  band: AlignmentConfidenceBand;
  rationale: AlignmentRationale;
  status: AlignmentProposalStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export type PromotionTargetLevel = 'domain' | 'core';

export type PromotionRequestStatus = 'pending' | 'approved' | 'rejected' | 'merged';

export interface PromotionRequestRecord {
  requestId: string;
  tenantScope: string;
  sourceOntologyId: string;
  sourceVersionId: string;
  typeUris: string[];
  targetLevel: PromotionTargetLevel;
  targetDomainKey: string | null;
  justification: string;
  status: PromotionRequestStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  mergedVersionId: string | null;
  createdAt: string;
}
