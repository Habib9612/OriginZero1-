/**
 * OriginZero GIE Unit Tests — Entity Normalization (EN/AR/FR/KO), Lexical Similarity,
 * Entity Recognizer, Resolution Pipeline Guards, and Multi-Type Contradiction Detection.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeEntityName,
  normalizeExternalIdentifier,
  romanizeHangul,
  transliterateArabic,
  buildTransliterationSkeleton,
} from '../server/global-intelligence/entity-resolution/normalization.ts';
import {
  charTrigrams,
  computeLexicalScores,
  jaroWinklerSimilarity,
  levenshteinDistance,
  levenshteinRatio,
  tokenSetRatio,
  tokenSortRatio,
  trigramJaccard,
} from '../server/global-intelligence/entity-resolution/lexicalSimilarity.ts';
import {recognizeEntityMentions} from '../server/global-intelligence/entity-resolution/entityRecognizer.ts';
import {
  decideResolution,
  scoreCandidate,
  type ResolveInputPayload,
} from '../server/global-intelligence/entity-resolution/resolutionPipeline.ts';
import {DEFAULT_RESOLUTION_CONFIG} from '../server/global-intelligence/entity-resolution/config.ts';
import type {EntityProfile} from '../server/global-intelligence/entity-resolution/types.ts';
import {detectContradictions} from '../server/global-intelligence/contradictions/contradictionDetector.ts';
import {
  CORE_NAMESPACE_URI,
  CORE_ONTOLOGY_ID,
  CORE_V1_DEFINITION,
} from '../server/global-intelligence/seedOntologies.ts';
import type {
  OntologyTypeDefinition,
  ResolvedOntologyChain,
} from '../server/global-intelligence/types.ts';
import type {
  ClaimEvidenceRecord,
  ClaimRecord,
} from '../server/global-intelligence/verification/types.ts';

function buildSeedCoreChain(): ResolvedOntologyChain {
  const typesByUri = new Map<string, OntologyTypeDefinition>();
  for (const t of CORE_V1_DEFINITION.types) {
    typesByUri.set(t.uri, t);
  }
  const now = new Date().toISOString();
  return {
    ontology: {
      ontologyId: CORE_ONTOLOGY_ID,
      level: 'core',
      tenantScope: 'global',
      domainKey: 'core',
      namespaceUri: CORE_NAMESPACE_URI,
      displayName: 'OriginZero Core Ontology',
      description: 'Seed core',
      parentOntologyId: null,
      activeVersionId: 'ontv_core_1',
      isActive: true,
      createdByUserId: null,
      createdAt: now,
      updatedAt: now,
    },
    activeVersion: {
      versionId: 'ontv_core_1',
      ontologyId: CORE_ONTOLOGY_ID,
      semver: '1.0.0',
      status: 'published',
      definition: CORE_V1_DEFINITION,
      shaclShapesTtl: '',
      contentHashSha256: 'seed_hash',
      releaseNotes: 'Seed v1',
      parentVersionId: null,
      rolledBackFromVersionId: null,
      createdByUserId: null,
      publishedByUserId: null,
      publishedAt: now,
      createdAt: now,
    },
    chain: [],
    typesByUri,
    predicatesByUri: new Map(),
  };
}

function makeEntityProfile(overrides: Partial<EntityProfile> = {}): EntityProfile {
  const now = '2026-01-01T00:00:00.000Z';
  const base: EntityProfile = {
    entityId: 'gent_1',
    tenantScope: 'tenant:org_test',
    entityTypeUri: `${CORE_NAMESPACE_URI}Company`,
    canonicalName: 'Acme Corporation',
    normalizedName: 'acme',
    language: 'en',
    script: 'Latn',
    description: 'Industrial manufacturer',
    ontologyId: CORE_ONTOLOGY_ID,
    ontologyVersionId: 'ontv_core_1',
    status: 'active',
    mergedIntoEntityId: null,
    contextProfile: {
      domainKeywords: ['semiconductors', 'lithography', 'wafer'],
      countries: ['nl'],
    },
    attributes: {},
    knownRelations: [],
    embeddingVector: null,
    embeddingModel: null,
    embeddingVersion: null,
    embeddingDim: null,
    firstObservedAt: now,
    lastObservedAt: now,
    createdByUserId: 'usr_1',
    createdAt: now,
    updatedAt: now,
    aliases: [],
    identifiers: [],
  };
  return {...base, ...overrides};
}

function makeClaim(overrides: Partial<ClaimRecord> = {}): ClaimRecord {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    claimId: 'gclm_1',
    tenantScope: 'tenant:org_test',
    claimKey: 'gent_1:ANNUAL_REVENUE',
    claimType: 'entity_to_value',
    epistemicKind: 'direct_observation',
    subjectEntityId: 'gent_1',
    subjectLabel: 'Acme Corp',
    subjectTypeUri: `${CORE_NAMESPACE_URI}Company`,
    predicateKey: 'ANNUAL_REVENUE',
    predicateUri: null,
    objectKind: 'literal',
    objectEntityId: null,
    objectLabel: null,
    objectTypeUri: null,
    literalValueText: '1000000',
    literalNumericValue: 1_000_000,
    literalUnit: 'USD',
    literalCurrency: 'USD',
    literalDataType: 'xsd:decimal',
    qualifierScope: {},
    normalizedStatement: 'Acme Corp ANNUAL_REVENUE 1000000 USD',
    originalWording: 'Acme Corp revenue was $1,000,000',
    domainKey: 'finance',
    claimCategory: 'financial_metric',
    impactLevel: 'standard',
    ontologyId: CORE_ONTOLOGY_ID,
    ontologyVersionId: 'ontv_core_1',
    extractionMethod: 'structured_parser',
    extractionVersion: '1.0.0',
    verificationStatus: 'UNASSESSED',
    freshnessStatus: 'UNKNOWN_FRESHNESS',
    reviewStatus: 'none',
    confidence: {
      extractionConfidence: 0.9,
      entityResolutionConfidence: 0.9,
      sourceQualityAssessment: 0.8,
      evidenceDirectness: 0.9,
      corroborationQuality: 0.5,
      temporalConsistency: 0.9,
      contradictionSeverity: 0,
      overallVerificationScore: 0.8,
      probabilityCalibrated: false,
      formulaNote: 'Deterministic weighted heuristic',
      limitations: [],
    },
    probabilityCalibrated: false,
    sourceRelationshipId: null,
    firstObservedAt: now,
    lastObservedAt: now,
    validFrom: '2025-01-01T00:00:00.000Z',
    validUntil: '2025-12-31T23:59:59.000Z',
    lastVerifiedAt: null,
    latestAssessmentId: null,
    createdByUserId: 'usr_1',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<ClaimEvidenceRecord> = {}): ClaimEvidenceRecord {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    evidenceId: 'gevd_1',
    tenantScope: 'tenant:org_test',
    claimId: 'gclm_1',
    observationId: null,
    sourceId: 'sec_edgar',
    sourceGroupKey: 'grp_sec',
    sourceDocumentId: 'doc_10k',
    sourceOrganization: 'SEC',
    sourceRole: 'primary',
    isOriginalPublication: true,
    originSourceId: null,
    derivedFromSourceIds: [],
    rawArtifactId: null,
    rawArtifactVersionId: null,
    evidenceRecordId: null,
    temporalSnapshotId: null,
    relationshipEvidenceId: null,
    exactQuote: 'Annual revenue totaled $1,000,000 in FY2025.',
    charStart: 0,
    charEnd: 44,
    contentFingerprintSha256: 'a'.repeat(64),
    evidenceDirectness: 'direct',
    polarity: 'supports',
    isIndependent: true,
    independenceReason: null,
    qualityScore: 0.92,
    publishedAt: '2026-01-15T00:00:00.000Z',
    observedAt: now,
    reportedPeriod: 'FY2025',
    isAudited: true,
    isEstimate: false,
    geographicScope: 'global',
    definitionNote: null,
    sourceMetadata: {},
    sourceRights: {},
    createdAt: now,
    ...overrides,
  };
}

test('GIE Normalization: Multilingual EN / FR / AR / KO rules preserve trace and detect scripts', () => {
  const en = normalizeEntityName('U.S.A. Semiconductors Inc.');
  assert.strictEqual(en.detectedScript, 'Latn');
  assert.strictEqual(en.detectedLanguage, 'en');
  assert.strictEqual(en.normalized, 'usa semiconductors');
  assert.ok(en.removedSuffixes.includes('inc'));
  assert.ok(en.steps.length >= 2);

  const fr = normalizeEntityName("Société Générale d'Électricité S.A.S.");
  assert.strictEqual(fr.detectedScript, 'Latn');
  assert.strictEqual(fr.detectedLanguage, 'fr');
  assert.ok(!fr.normalized.includes('é'), 'French accents should fold');
  assert.ok(fr.removedSuffixes.includes('societe'));
  assert.ok(fr.removedSuffixes.includes('sas'));

  const ar = normalizeEntityName('شركة أرامكو السعوديّة');
  assert.strictEqual(ar.detectedScript, 'Arab');
  assert.strictEqual(ar.detectedLanguage, 'ar');
  assert.ok(ar.transliteration && ar.transliteration.length > 0);
  // Word-final ta-marbuta inside standalone tokens should fold cleanly to ه
  const arCity = normalizeEntityName('الدوحة');
  assert.strictEqual(arCity.strictNormalized, 'الدوحه');

  const ko = normalizeEntityName('삼성전자 주식회사');
  assert.strictEqual(ko.detectedScript, 'Hang');
  assert.strictEqual(ko.detectedLanguage, 'ko');
  assert.strictEqual(ko.normalized, '삼성전자');
  assert.ok(romanizeHangul('삼성').includes('samseong'));

  assert.strictEqual(transliterateArabic('الجزيرة'), 'aljzyra');
  assert.strictEqual(buildTransliterationSkeleton('Al-Jazeera'), buildTransliterationSkeleton('Aljazeera'));
});

test('GIE Normalization: Namespace-qualified external identifiers canonicalize edge cases', () => {
  const gh = normalizeExternalIdentifier('github_repo', 'https://github.com/OriginZero/Core.git/');
  assert.strictEqual(gh.namespace, 'github_repo');
  assert.strictEqual(gh.normalizedValue, 'originzero/core');

  const cik = normalizeExternalIdentifier('SEC_CIK', '320193');
  assert.strictEqual(cik.namespace, 'sec_cik');
  assert.strictEqual(cik.normalizedValue, '0000320193');

  const doi = normalizeExternalIdentifier('DOI', 'https://dx.doi.org/10.1000/ABC-123');
  assert.strictEqual(doi.normalizedValue, '10.1000/abc-123');

  const lei = normalizeExternalIdentifier('lei', '5493 001k jtiigc8y1r 12');
  assert.strictEqual(lei.normalizedValue, '5493001KJTIIGC8Y1R12');
});

test('GIE Lexical Similarity: Jaro-Winkler, Levenshtein, Token Sort/Set, Trigram edge cases', () => {
  assert.strictEqual(jaroWinklerSimilarity('', ''), 1);
  assert.strictEqual(jaroWinklerSimilarity('abc', ''), 0);
  assert.strictEqual(jaroWinklerSimilarity('asml', 'asml'), 1);

  assert.strictEqual(levenshteinDistance('kitten', 'sitting'), 3);
  assert.strictEqual(levenshteinRatio('', ''), 1);
  assert.ok(levenshteinRatio('alphabet', 'alphabeta') > 0.85);

  assert.strictEqual(tokenSortRatio('holdings alpha beta', 'beta alpha holdings'), 1);
  assert.strictEqual(tokenSetRatio('apple inc cupertino', 'apple'), 1);
  assert.strictEqual(tokenSetRatio('', 'apple'), 0);

  assert.strictEqual(charTrigrams('ab').size, 2); // ' ab' and 'ab '
  assert.strictEqual(trigramJaccard('originzero', 'originzero'), 1);
  assert.strictEqual(trigramJaccard('', 'originzero'), 0);

  const bundle = computeLexicalScores('asml holding', 'asml holdings');
  assert.ok(bundle.combined >= 0.8);
});

test('GIE Entity Recognizer: Extracts identifiers and keeps every mention unconfirmed', () => {
  const chain = buildSeedCoreChain();
  const text = 'Security advisory CVE-2025-12345 issued for Acme Corp (ACME). See doi:10.1234/oz-test.';
  const mentions = recognizeEntityMentions({
    tenantScope: 'tenant:org_test',
    sourceDocumentId: 'doc_security_1',
    text,
    ontologyChain: chain,
  });

  assert.ok(mentions.length >= 2);
  assert.ok(mentions.every((m) => m.status === 'unconfirmed'));
  assert.ok(mentions.some((m) => m.extractedIdentifiers.some((id) => id.namespace === 'cve' && id.normalizedValue === 'CVE-2025-12345')));
  assert.ok(mentions.some((m) => m.extractedIdentifiers.some((id) => id.namespace === 'doi' && id.normalizedValue === '10.1234/oz-test')));
});

test('GIE Resolution Pipeline: Blocks name-only auto-merge, flags ID conflicts, confirms verified ID match', () => {
  const chain = buildSeedCoreChain();
  const candidate = makeEntityProfile({
    entityId: 'gent_asml',
    canonicalName: 'ASML Holding N.V.',
    normalizedName: 'asml',
    identifiers: [
      {
        identifierId: 'gidn_1',
        entityId: 'gent_asml',
        tenantScope: 'tenant:org_test',
        namespace: 'lei',
        rawValue: '724500Y6DUVHQD6OXN27',
        normalizedValue: '724500Y6DUVHQD6OXN27',
        isVerified: true,
        sourceRef: 'gleif',
        confidence: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  });

  // 1) Name-only match without corroborating ID/context/ontology compatibility blocks auto-merge
  const nameOnlyPayload: ResolveInputPayload = {name: 'ASML Holding'};
  const nameOnlyScored = scoreCandidate(
    nameOnlyPayload,
    normalizeEntityName(nameOnlyPayload.name),
    [],
    candidate,
    ['blocking_prefix'],
    chain,
    DEFAULT_RESOLUTION_CONFIG
  );
  assert.strictEqual(nameOnlyScored.blockedFromAutoMerge, true);
  const nameOnlyDecision = decideResolution([nameOnlyScored], DEFAULT_RESOLUTION_CONFIG);
  assert.notStrictEqual(nameOnlyDecision.decision, 'EXACT_MATCH');
  assert.notStrictEqual(nameOnlyDecision.decision, 'HIGH_CONFIDENCE_MATCH');

  // 2) Conflicting identifier ALWAYS routes to CONFLICTING_IDENTIFIERS
  const conflictPayload: ResolveInputPayload = {
    name: 'ASML Holding',
    identifiers: [{namespace: 'lei', value: '999900Y6DUVHQD6OXN99', isVerified: true}],
  };
  const conflictScored = scoreCandidate(
    conflictPayload,
    normalizeEntityName(conflictPayload.name),
    [{namespace: 'lei', normalizedValue: '999900Y6DUVHQD6OXN99', isVerified: true}],
    candidate,
    ['exact_name'],
    chain,
    DEFAULT_RESOLUTION_CONFIG
  );
  const conflictDecision = decideResolution([conflictScored], DEFAULT_RESOLUTION_CONFIG);
  assert.strictEqual(conflictDecision.decision, 'CONFLICTING_IDENTIFIERS');

  // 3) Matching verified LEI + compatible ontology type confirms EXACT_MATCH
  const exactPayload: ResolveInputPayload = {
    name: 'ASML Holding N.V.',
    proposedTypeUri: `${CORE_NAMESPACE_URI}Company`,
    identifiers: [{namespace: 'lei', value: '724500Y6DUVHQD6OXN27', isVerified: true}],
    contextText: 'semiconductors lithography wafer',
    country: 'NL',
  };
  const exactScored = scoreCandidate(
    exactPayload,
    normalizeEntityName(exactPayload.name),
    [{namespace: 'lei', normalizedValue: '724500Y6DUVHQD6OXN27', isVerified: true}],
    candidate,
    ['verified_id'],
    chain,
    DEFAULT_RESOLUTION_CONFIG
  );
  const exactDecision = decideResolution([exactScored], DEFAULT_RESOLUTION_CONFIG);
  assert.strictEqual(exactDecision.decision, 'EXACT_MATCH');
  assert.strictEqual(exactDecision.selected?.entityId, 'gent_asml');

  // 4) Close competing homonyms return AMBIGUOUS
  const candidateFruit = makeEntityProfile({
    entityId: 'gent_apple_fruit',
    canonicalName: 'Apple',
    normalizedName: 'apple',
    entityTypeUri: `${CORE_NAMESPACE_URI}Product`,
    contextProfile: {domainKeywords: ['cupertino', 'harvest', 'global'], countries: ['us']},
  });
  const candidateTech = makeEntityProfile({
    entityId: 'gent_apple_tech',
    canonicalName: 'Apple',
    normalizedName: 'apple',
    entityTypeUri: `${CORE_NAMESPACE_URI}Company`,
    contextProfile: {domainKeywords: ['cupertino', 'harvest', 'global'], countries: ['us']},
  });
  const homonymInput: ResolveInputPayload = {
    name: 'Apple',
    contextText: 'cupertino harvest global supply',
    country: 'us',
  };
  const normApple = normalizeEntityName('Apple');
  const s1 = scoreCandidate(homonymInput, normApple, [], candidateFruit, ['exact_name'], chain, DEFAULT_RESOLUTION_CONFIG);
  const s2 = scoreCandidate(homonymInput, normApple, [], candidateTech, ['exact_name'], chain, DEFAULT_RESOLUTION_CONFIG);
  const ambigDecision = decideResolution([s1, s2], DEFAULT_RESOLUTION_CONFIG);
  assert.strictEqual(ambigDecision.decision, 'AMBIGUOUS');
});

test('GIE Contradiction Detector: Flags true numeric/role/evidence conflicts and suppresses false positives', () => {
  const baseClaim = makeClaim();
  const supEvidence = makeEvidence();

  // True contradiction: conflicting annual revenue in same period, currency, and window
  const conflictingNumericPeer = makeClaim({
    claimId: 'gclm_2',
    literalValueText: '2500000',
    literalNumericValue: 2_500_000,
  });
  const trueConflicts = detectContradictions({
    primaryClaim: baseClaim,
    primaryEvidence: [supEvidence],
    peerClaims: [conflictingNumericPeer],
  });
  assert.strictEqual(trueConflicts.some((c) => c.isTrueContradiction && (c.contradictionType === 'TEMPORAL' || c.contradictionType === 'NUMERIC')), true);

  // False contradiction suppression: different currency -> NON_CONTRADICTION
  const eurPeer = makeClaim({
    claimId: 'gclm_eur',
    literalCurrency: 'EUR',
    literalUnit: 'EUR',
    literalNumericValue: 920_000,
  });
  const currencyResult = detectContradictions({
    primaryClaim: baseClaim,
    primaryEvidence: [supEvidence],
    peerClaims: [eurPeer],
  });
  assert.strictEqual(currencyResult.every((c) => !c.isTrueContradiction && c.contradictionType === 'NON_CONTRADICTION'), true);

  // False contradiction suppression: disjoint validity windows (historical vs current)
  const historicalPeer = makeClaim({
    claimId: 'gclm_hist',
    literalNumericValue: 600_000,
    validFrom: '2023-01-01T00:00:00.000Z',
    validUntil: '2023-12-31T23:59:59.000Z',
  });
  const windowResult = detectContradictions({
    primaryClaim: baseClaim,
    primaryEvidence: [supEvidence],
    peerClaims: [historicalPeer],
  });
  assert.strictEqual(windowResult.every((c) => !c.isTrueContradiction && c.contradictionType === 'NON_CONTRADICTION'), true);

  // Entity resolution uncertainty + contradicting evidence polarity
  const negEvidence = makeEvidence({
    evidenceId: 'gevd_neg',
    sourceId: 'auditor_report',
    polarity: 'contradicts',
    qualityScore: 0.85,
    exactQuote: 'Company no longer holds any active license.',
  });
  const combined = detectContradictions({
    primaryClaim: baseClaim,
    primaryEvidence: [supEvidence, negEvidence],
    peerClaims: [],
    entityUncertaintyReason: 'Two homonymous legal entities share name Acme',
  });
  assert.ok(combined.some((c) => c.contradictionType === 'ENTITY_RESOLUTION' && c.isTrueContradiction));
  assert.ok(combined.some((c) => c.contradictionType === 'DIRECT' && c.isTrueContradiction));
});
