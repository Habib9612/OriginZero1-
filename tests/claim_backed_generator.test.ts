/**
 * Unit tests: claim-backed Q&A generator (GIE to Training Studio bridge).
 * Pure functions — no DB, no network.
 */
import {describe, expect, it} from 'vitest';
import {
  CLAIM_BACKED_ELIGIBLE_STATUSES,
  generateClaimBackedExamples,
  isClaimTrainingEligible,
  qualityFromClaim,
  summarizeClaimBackedEligibility,
} from '../server/model-intelligence/datasets/gieClaimBackedGenerator.ts';
import type {ClaimEvidenceRecord, ClaimRecord} from '../server/global-intelligence/verification/types.ts';

function baseClaim(over: Partial<ClaimRecord> = {}): ClaimRecord {
  return {
    claimId: 'claim_001',
    tenantScope: 'tenant:t1',
    claimKey: 'k1',
    claimType: 'entity_to_value',
    epistemicKind: 'direct_observation',
    subjectEntityId: 'ent_1',
    subjectLabel: 'OriginZero',
    subjectTypeUri: null,
    predicateKey: 'FOUNDED_IN',
    predicateUri: null,
    objectKind: 'literal',
    objectEntityId: null,
    objectLabel: null,
    objectTypeUri: null,
    literalValueText: '2024',
    literalNumericValue: 2024,
    literalUnit: null,
    literalCurrency: null,
    literalDataType: 'integer',
    qualifierScope: {},
    normalizedStatement: 'OriginZero was founded in 2024.',
    originalWording: 'OriginZero was founded in 2024.',
    domainKey: 'tech',
    claimCategory: 'corporate',
    impactLevel: 'standard',
    ontologyId: 'ont_1',
    ontologyVersionId: 'ov_1',
    extractionMethod: 'test',
    extractionVersion: '1',
    verificationStatus: 'VERIFIED',
    freshnessStatus: 'CURRENT_RECENTLY_VERIFIED',
    reviewStatus: 'none',
    confidence: {
      extractionConfidence: 0.9,
      entityResolutionConfidence: 0.85,
      sourceQualityAssessment: 0.8,
      evidenceDirectness: 0.9,
      corroborationQuality: 0.7,
      temporalConsistency: 0.85,
      contradictionSeverity: 0.05,
      overallVerificationScore: 0.82,
      probabilityCalibrated: false,
      formulaNote: 'test weighted heuristic',
      limitations: ['uncalibrated'],
    },
    probabilityCalibrated: false,
    sourceRelationshipId: null,
    firstObservedAt: '2024-01-01T00:00:00.000Z',
    lastObservedAt: '2024-06-01T00:00:00.000Z',
    validFrom: null,
    validUntil: null,
    lastVerifiedAt: '2024-06-01T00:00:00.000Z',
    latestAssessmentId: 'assess_1',
    createdByUserId: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-06-01T00:00:00.000Z',
    ...over,
  };
}

function baseEvidence(over: Partial<ClaimEvidenceRecord> = {}): ClaimEvidenceRecord {
  return {
    evidenceId: 'ev_1',
    tenantScope: 'tenant:t1',
    claimId: 'claim_001',
    observationId: null,
    sourceId: 'src_1',
    sourceGroupKey: 'g1',
    sourceDocumentId: 'doc_1',
    sourceOrganization: 'Example Corp',
    sourceRole: 'primary',
    isOriginalPublication: true,
    originSourceId: null,
    derivedFromSourceIds: [],
    rawArtifactId: null,
    rawArtifactVersionId: null,
    evidenceRecordId: null,
    temporalSnapshotId: null,
    relationshipEvidenceId: null,
    exactQuote: 'OriginZero launched in 2024.',
    charStart: 0,
    charEnd: 30,
    evidenceDirectness: 'direct',
    polarity: 'supports',
    isIndependent: true,
    independenceReason: null,
    contentFingerprintSha256: 'abc',
    publishedAt: '2024-01-15T00:00:00.000Z',
    observedAt: '2024-01-16T00:00:00.000Z',
    reportedPeriod: '2024',
    isAudited: null,
    isEstimate: false,
    geographicScope: null,
    definitionNote: null,
    sourceMetadata: {},
    sourceRights: {aiTrainingEligible: true, commercialReuseAllowed: true, licenceId: 'CC-BY-4.0'},
    qualityScore: 0.9,
    createdAt: '2024-01-16T00:00:00.000Z',
    ...over,
  };
}

describe('claimBackedGenerator', () => {
  it('exposes only strong verification statuses as eligible', () => {
    expect(CLAIM_BACKED_ELIGIBLE_STATUSES).toContain('VERIFIED');
    expect(CLAIM_BACKED_ELIGIBLE_STATUSES).toContain('CORROBORATED');
    expect(CLAIM_BACKED_ELIGIBLE_STATUSES).toContain('SUPPORTED');
    expect(CLAIM_BACKED_ELIGIBLE_STATUSES).not.toContain('CONTRADICTED');
  });

  it('rejects claims with aiTrainingEligible=false evidence', () => {
    const claim = baseClaim();
    const evidence = [baseEvidence({sourceRights: {aiTrainingEligible: false}})];
    expect(isClaimTrainingEligible(claim, evidence)).toBe(false);
  });

  it('rejects CONTRADICTED and EXPIRED claims', () => {
    const evidence = [baseEvidence()];
    expect(isClaimTrainingEligible(baseClaim({verificationStatus: 'CONTRADICTED'}), evidence)).toBe(false);
    expect(isClaimTrainingEligible(baseClaim({freshnessStatus: 'EXPIRED'}), evidence)).toBe(false);
  });

  it('accepts VERIFIED claims with supporting training-eligible evidence', () => {
    expect(isClaimTrainingEligible(baseClaim(), [baseEvidence()])).toBe(true);
  });

  it('maps confidence to bounded quality scores', () => {
    const q = qualityFromClaim(baseClaim(), [baseEvidence()]);
    expect(q.overallScore).toBeGreaterThanOrEqual(0);
    expect(q.overallScore).toBeLessThanOrEqual(100);
    expect(q.accuracy).toBeGreaterThan(50);
    expect(q.explanation.length).toBeGreaterThan(0);
  });

  it('penalizes high contradiction severity', () => {
    const low = qualityFromClaim(baseClaim(), [baseEvidence()]);
    const high = qualityFromClaim(
      baseClaim({
        confidence: {
          ...baseClaim().confidence,
          contradictionSeverity: 0.9,
        },
      }),
      [baseEvidence()]
    );
    expect(high.overallScore).toBeLessThan(low.overallScore);
  });

  it('generates deterministic external IDs and stable ordering', () => {
    const claims = [
      baseClaim({claimId: 'claim_b', subjectLabel: 'B'}),
      baseClaim({claimId: 'claim_a', subjectLabel: 'A'}),
    ];
    const map = new Map([
      ['claim_a', [baseEvidence({claimId: 'claim_a'})]],
      ['claim_b', [baseEvidence({claimId: 'claim_b'})]],
    ]);
    const a = generateClaimBackedExamples({tenantId: 't1', claims, evidenceByClaimId: map});
    const b = generateClaimBackedExamples({tenantId: 't1', claims, evidenceByClaimId: map});
    expect(a.map((x) => x.externalId)).toEqual(b.map((x) => x.externalId));
    expect(a[0].claimId <= a[1].claimId).toBe(true);
    expect(a[0].prompt.length).toBeGreaterThan(10);
    expect(a[0].completion).toContain('founded');
    expect(a[0].sourceMetadata.syntheticMode).toBe('claim_backed_qa');
    expect(a[0].sourceMetadata.isTrainingBlocked).toBe(false);
  });

  it('summarizes eligibility counts', () => {
    const claims = [
      baseClaim({claimId: 'c1'}),
      baseClaim({claimId: 'c2', verificationStatus: 'REJECTED'}),
    ];
    const map = new Map<string, ClaimEvidenceRecord[]>([
      ['c1', [baseEvidence({claimId: 'c1'})]],
      ['c2', [baseEvidence({claimId: 'c2'})]],
    ]);
    const s = summarizeClaimBackedEligibility(claims, map);
    expect(s.eligible).toBe(1);
    expect(s.blocked).toBe(1);
  });
});
