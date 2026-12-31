/**
 * Unit tests: claim-backed Q&A generator (GIE to Training Studio bridge).
 * Pure functions — no DB, no network.
 */
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  CLAIM_BACKED_ELIGIBLE_STATUSES,
  generateClaimBackedExamples,
  isClaimTrainingEligible,
  qualityFromClaim,
  summarizeClaimBackedEligibility,
} from '../server/model-intelligence/datasets/gieClaimBackedGenerator.ts';
import * as barrel from '../server/model-intelligence/datasets/claimBackedGenerator.ts';
import {createDatasetsRouter} from '../server/model-intelligence/datasets/routes.ts';
import {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import type {VerificationService} from '../server/global-intelligence/verification/verificationService.ts';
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
  it('re-exports the same functions via the stable claimBackedGenerator.ts entrypoint', () => {
    assert.equal(barrel.CLAIM_BACKED_ELIGIBLE_STATUSES, CLAIM_BACKED_ELIGIBLE_STATUSES);
    assert.equal(barrel.generateClaimBackedExamples, generateClaimBackedExamples);
    assert.equal(barrel.isClaimTrainingEligible, isClaimTrainingEligible);
    assert.equal(barrel.qualityFromClaim, qualityFromClaim);
    assert.equal(barrel.summarizeClaimBackedEligibility, summarizeClaimBackedEligibility);
  });

  it('exposes only strong verification statuses as eligible', () => {
    assert.ok(CLAIM_BACKED_ELIGIBLE_STATUSES.includes('VERIFIED'));
    assert.ok(CLAIM_BACKED_ELIGIBLE_STATUSES.includes('CORROBORATED'));
    assert.ok(CLAIM_BACKED_ELIGIBLE_STATUSES.includes('SUPPORTED'));
    assert.ok(!CLAIM_BACKED_ELIGIBLE_STATUSES.includes('CONTRADICTED'));
  });

  it('rejects claims with aiTrainingEligible=false evidence', () => {
    const claim = baseClaim();
    const evidence = [baseEvidence({sourceRights: {aiTrainingEligible: false}})];
    assert.equal(isClaimTrainingEligible(claim, evidence), false);
  });

  it('rejects CONTRADICTED and EXPIRED claims', () => {
    const evidence = [baseEvidence()];
    assert.equal(isClaimTrainingEligible(baseClaim({verificationStatus: 'CONTRADICTED'}), evidence), false);
    assert.equal(isClaimTrainingEligible(baseClaim({freshnessStatus: 'EXPIRED'}), evidence), false);
  });

  it('accepts VERIFIED claims with supporting training-eligible evidence', () => {
    assert.equal(isClaimTrainingEligible(baseClaim(), [baseEvidence()]), true);
  });

  it('maps confidence to bounded quality scores', () => {
    const q = qualityFromClaim(baseClaim(), [baseEvidence()]);
    assert.ok(q.overallScore >= 0);
    assert.ok(q.overallScore <= 100);
    assert.ok(q.accuracy > 50);
    assert.ok(q.explanation.length > 0);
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
    assert.ok(high.overallScore < low.overallScore);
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
    assert.deepEqual(
      a.map((x) => x.externalId),
      b.map((x) => x.externalId)
    );
    assert.equal(a[0].claimId <= a[1].claimId, true);
    assert.ok(a[0].prompt.length > 10);
    assert.ok(a[0].completion.includes('founded'));
    assert.equal(a[0].sourceMetadata.syntheticMode, 'claim_backed_qa');
    assert.equal(a[0].sourceMetadata.isTrainingBlocked, false);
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
    assert.equal(s.eligible, 1);
    assert.equal(s.blocked, 1);
  });
});

describe('POST /:datasetId/from-claims route integration', () => {
  function createHarness(options: {
    gieEnabled: boolean;
    claims: ClaimRecord[];
    evidenceByClaimId: Map<string, ClaimEvidenceRecord[]>;
  }) {
    const savedRecords: Array<Record<string, unknown>> = [];
    const createdVersions: Array<Record<string, unknown>> = [];
    const fakeStore = {
      async getDatasetById(tenantId: string, datasetId: string) {
        if (tenantId === 't1' && datasetId === 'ds_1') {
          return {datasetId: 'ds_1', tenantId: 't1', projectId: null, name: 'Test DS', datasetType: 'instruction'};
        }
        return null;
      },
      async listVersions() {
        return [];
      },
      async createVersion(v: Record<string, unknown>) {
        const created = {versionId: 'ver_1', ...v};
        createdVersions.push(created);
        return created;
      },
      async saveRecord(r: Record<string, unknown>) {
        const saved = {recordId: `rec_${savedRecords.length + 1}`, ...r};
        savedRecords.push(saved);
        return saved;
      },
      async updateDatasetStatus() {
        return null;
      },
    };
    const datasetService = new DatasetService({
      store: fakeStore as any,
      spacesService: {} as any,
      retrievalStore: {} as any,
    });
    const fakeGieService = {
      async listClaims(_actor: unknown, opts: {status?: string} = {}) {
        return opts.status
          ? options.claims.filter((c) => c.verificationStatus === opts.status)
          : options.claims;
      },
      async getClaimDetail(claimId: string) {
        const ev = options.evidenceByClaimId.get(claimId) ?? [];
        return {
          supportingEvidence: ev.filter((e) => e.polarity === 'supports'),
          contradictingEvidence: ev.filter((e) => e.polarity === 'contradicts'),
        };
      },
    } as unknown as VerificationService;

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).tenant = {tenantId: 't1', userId: 'u1', authMode: 'customer_session'};
      next();
    });
    app.use(
      '/api/model-intelligence/datasets',
      createDatasetsRouter(datasetService, {
        gieVerificationService: fakeGieService,
        isGieEnabled: () => options.gieEnabled,
      })
    );
    return {app, savedRecords, createdVersions};
  }

  async function postJson(app: express.Express, path: string, body: Record<string, unknown>) {
    const server = await new Promise<ReturnType<express.Express['listen']>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address() as {port: number};
      const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      });
      return {status: res.status, json: (await res.json()) as Record<string, any>};
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it('returns 503 GIE_DISABLED when GIE is off', async () => {
    const {app} = createHarness({gieEnabled: false, claims: [], evidenceByClaimId: new Map()});
    const res = await postJson(app, '/api/model-intelligence/datasets/ds_1/from-claims', {});
    assert.equal(res.status, 503);
    assert.equal(res.json.code, 'GIE_DISABLED');
  });

  it('rejects invalid status filters with 400', async () => {
    const {app} = createHarness({gieEnabled: true, claims: [], evidenceByClaimId: new Map()});
    const res = await postJson(app, '/api/model-intelligence/datasets/ds_1/from-claims', {
      status: 'CONTRADICTED',
    });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'INVALID_STATUS_FILTER');
  });

  it('returns 400 NO_ELIGIBLE_CLAIMS without creating an empty version', async () => {
    const claim = baseClaim({claimId: 'c_bad', verificationStatus: 'CONTRADICTED'});
    const {app, createdVersions} = createHarness({
      gieEnabled: true,
      claims: [claim],
      evidenceByClaimId: new Map([['c_bad', [baseEvidence({claimId: 'c_bad'})]]]),
    });
    const res = await postJson(app, '/api/model-intelligence/datasets/ds_1/from-claims', {});
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'NO_ELIGIBLE_CLAIMS');
    assert.equal(createdVersions.length, 0);
  });

  it('creates pending_review records from eligible claims and blocks ineligible ones', async () => {
    const claims = [
      baseClaim({claimId: 'c_ok', subjectLabel: 'OriginZero'}),
      baseClaim({claimId: 'c_blocked', verificationStatus: 'REJECTED'}),
    ];
    const evidenceByClaimId = new Map<string, ClaimEvidenceRecord[]>([
      ['c_ok', [baseEvidence({claimId: 'c_ok'})]],
      ['c_blocked', [baseEvidence({claimId: 'c_blocked'})]],
    ]);
    const {app, savedRecords, createdVersions} = createHarness({
      gieEnabled: true,
      claims,
      evidenceByClaimId,
    });
    const res = await postJson(app, '/api/model-intelligence/datasets/ds_1/from-claims', {
      domainLabel: 'corporate',
      maxRecords: 10,
    });
    assert.equal(res.status, 201);
    assert.equal(res.json.count, 1);
    assert.equal(res.json.summary.eligible, 1);
    assert.equal(res.json.summary.blocked, 1);
    assert.equal(res.json.syntheticEngine, 'originzero-gie-claim-backed-v1');
    assert.equal(createdVersions.length, 1);
    assert.equal(savedRecords.length, 1);
    assert.equal(savedRecords[0].validationStatus, 'pending_review');
    assert.equal(savedRecords[0].generationSource, 'synthetic');
  });
});
