/**
 * OriginZero GIE-07 — Global Acquisition & Signals Types.
 */

export type AcquisitionSourceType = 'url' | 'document' | 'snapshot';

export type AcquisitionRunStatus = 'queued' | 'running' | 'completed' | 'failed';

export type SignalType = 'entity' | 'relationship' | 'claim';

export type SignalStatus = 'pending' | 'proposed' | 'rejected' | 'accepted';

export type SignalExtractionMethod =
  | 'structured:jsonld'
  | 'structured:opengraph'
  | 'structured:microdata'
  | 'feed:rss_atom'
  | 'pattern:heuristic'
  | 'llm:assisted';

export interface SignalProvenance {
  sourceType: AcquisitionSourceType;
  sourceRef: string;
  sourceUrl?: string | null;
  documentId?: string | null;
  retrievalLayer?: string | null;
  extractionMethod: SignalExtractionMethod;
  extractedAt: string;
  evidenceSpan: string;
  charStart?: number | null;
  charEnd?: number | null;
}

export interface EntitySignalPayload {
  kind: 'entity';
  name: string;
  canonicalName: string;
  entityTypeUri: string;
  entityTypeLabel: string;
  context: string;
  provenance: SignalProvenance;
}

export interface RelationshipSignalPayload {
  kind: 'relationship';
  subjectName: string;
  subjectCanonical: string;
  subjectTypeUri: string;
  predicateKey: string;
  predicateUri?: string | null;
  objectName: string;
  objectCanonical: string;
  objectTypeUri: string;
  provenance: SignalProvenance;
}

export interface ClaimSignalPayload {
  kind: 'claim';
  subjectName: string;
  subjectCanonical: string;
  predicateKey: string;
  literalValueText: string;
  statement: string;
  provenance: SignalProvenance;
}

export type SignalPayload =
  | EntitySignalPayload
  | RelationshipSignalPayload
  | ClaimSignalPayload;

export interface RawExtractedSignal {
  signalType: SignalType;
  confidence: number;
  payload: SignalPayload;
}

export interface NormalizedSignal extends RawExtractedSignal {
  contentHash: string;
}

export interface AcquisitionRunRecord {
  runId: string;
  tenantId: string;
  sourceType: AcquisitionSourceType;
  sourceRef: string;
  status: AcquisitionRunStatus;
  signalsExtracted: number;
  proposalsCreated: number;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface SignalRecord {
  signalId: string;
  runId: string;
  tenantId: string;
  signalType: SignalType;
  payload: SignalPayload;
  contentHash: string;
  confidence: number;
  status: SignalStatus;
  reviewRefId: string | null;
  reviewReason: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export interface AcquisitionStats {
  totalRuns: number;
  totalSignals: number;
  pendingSignals: number;
  proposedSignals: number;
  acceptedSignals: number;
  rejectedSignals: number;
  acceptanceRate: number;
  byType: Record<SignalType, number>;
  byStatus: Record<SignalStatus, number>;
}
