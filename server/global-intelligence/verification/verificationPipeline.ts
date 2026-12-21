/**
 * OriginZero GIE-05 — 10-Stage Modular Verification Pipeline (Stages A–J).
 *
 * Each stage is a pure, independently testable function returning structured
 * diagnostics. Strictly enforces:
 * - LLM self-declaration NEVER verifies a claim.
 * - Syndicated/duplicate articles NEVER count as independent corroboration.
 * - Inferred claims remain `INFERRED` rather than silently promoted to `VERIFIED`.
 * - Historical/expired claims are labeled cleanly without destroying history.
 * - Confidence components stay separate (`probabilityCalibrated: false`).
 */
import crypto from 'node:crypto';
import {detectContradictions} from '../contradictions/contradictionDetector.ts';
import {evaluateFreshness} from '../freshness/freshnessEvaluator.ts';
import {DEFAULT_VERIFICATION_CONFIG} from './config.ts';
import {evaluateSourceIndependence, normalizeSourceGroupKey} from './sourceAssessor.ts';
import type {
  AssessmentExplanation,
  ClaimConfidenceComponents,
  ClaimEvidenceRecord,
  ClaimRecord,
  ClaimVerificationStatus,
  ContradictionRecord,
  ExcludedEvidenceNote,
  FreshnessEvaluation,
  PipelineStageResult,
  VerificationReviewKind,
} from './types.ts';

function clamp01(n: number): number {
  return Number(Math.max(0, Math.min(1, n)).toFixed(4));
}

function sanitizeControlChars(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

/**
 * Stage A — Claim normalization (preserves original wording verbatim).
 */
export function stageNormalizeClaim(input: {
  subjectLabel: string;
  predicateKey: string;
  objectKind: 'entity' | 'literal';
  objectLabel?: string | null;
  literalValueText?: string | null;
  literalNumericValue?: number | null;
  literalUnit?: string | null;
  literalCurrency?: string | null;
  originalWording: string;
}): {
  normalizedStatement: string;
  claimKey: string;
  sanitizedOriginalWording: string;
  stageResult: PipelineStageResult;
} {
  const subj = sanitizeControlChars(input.subjectLabel);
  const pred = sanitizeControlChars(input.predicateKey).toUpperCase().replace(/\s+/g, '_');
  const rawObj =
    input.objectKind === 'entity'
      ? sanitizeControlChars(input.objectLabel ?? '')
      : input.literalNumericValue !== null && input.literalNumericValue !== undefined
        ? `${input.literalNumericValue}${input.literalCurrency ? ` ${input.literalCurrency.toUpperCase()}` : ''}${input.literalUnit ? ` ${input.literalUnit}` : ''}`
        : sanitizeControlChars(input.literalValueText ?? '');

  const normalizedStatement = `${subj} ${pred} ${rawObj}`.trim();
  const keyBase = `${subj.toLowerCase()}|${pred}|${input.objectKind}|${rawObj.toLowerCase()}`;
  const claimKey = `ck_${crypto.createHash('sha256').update(keyBase, 'utf8').digest('hex').slice(0, 24)}`;

  return {
    normalizedStatement,
    claimKey,
    sanitizedOriginalWording: sanitizeControlChars(input.originalWording),
    stageResult: {
      stage: 'A',
      name: 'claim_normalization',
      outcome: subj && pred && rawObj ? 'pass' : 'fail',
      summary: `Normalized claim to "${normalizedStatement}" while preserving original wording verbatim.`,
      details: {claimKey},
    },
  };
}

/**
 * Stage B — Entity & Ontology validation summary.
 */
export function stageValidateEntityAndOntology(params: {
  subjectResolved: boolean;
  objectResolved: boolean;
  objectKind: 'entity' | 'literal';
  ontologyValid: boolean;
  ontologyIssues: string[];
  entityUncertaintyReason?: string | null;
  entityResolutionConfidence: number;
}): PipelineStageResult {
  const ok =
    params.subjectResolved &&
    (params.objectKind === 'literal' || params.objectResolved) &&
    params.ontologyValid &&
    !params.entityUncertaintyReason;

  if (!params.ontologyValid) {
    return {
      stage: 'B',
      name: 'entity_and_ontology_validation',
      outcome: 'fail',
      summary: `Ontology validation failed: ${params.ontologyIssues.join('; ') || 'incompatible type/predicate'}.`,
      details: {issues: params.ontologyIssues, entityResolutionConfidence: params.entityResolutionConfidence},
    };
  }
  if (params.entityUncertaintyReason || !params.subjectResolved || (params.objectKind === 'entity' && !params.objectResolved)) {
    return {
      stage: 'B',
      name: 'entity_and_ontology_validation',
      outcome: 'review',
      summary: params.entityUncertaintyReason || 'One or more referenced entities could not be resolved with confidence.',
      details: {
        subjectResolved: params.subjectResolved,
        objectResolved: params.objectResolved,
        entityResolutionConfidence: params.entityResolutionConfidence,
      },
    };
  }
  return {
    stage: 'B',
    name: 'entity_and_ontology_validation',
    outcome: ok ? 'pass' : 'warn',
    summary: 'Referenced entities and predicate validated against active ontology version.',
    details: {entityResolutionConfidence: params.entityResolutionConfidence},
  };
}

/**
 * Stage C — Evidence retrieval diagnostics.
 */
export function stageEvidenceRetrieval(evidence: ClaimEvidenceRecord[]): PipelineStageResult {
  const valid = evidence.filter((e) => e.exactQuote.trim().length > 0);
  return {
    stage: 'C',
    name: 'evidence_retrieval',
    outcome: valid.length > 0 ? 'pass' : 'warn',
    summary:
      valid.length > 0
        ? `Retrieved ${valid.length} traceable evidence record(s).`
        : 'No supporting or contradicting evidence records attached.',
    details: {count: valid.length},
  };
}

/**
 * Stage D — Evidence quality assessment (directness, completeness, metadata).
 */
export function stageAssessEvidenceQuality(evidence: ClaimEvidenceRecord[]): {
  considered: ClaimEvidenceRecord[];
  excluded: ExcludedEvidenceNote[];
  avgSupportQuality: number;
  maxSupportDirectness: number;
  maxContradictQuality: number;
  stageResult: PipelineStageResult;
} {
  const considered: ClaimEvidenceRecord[] = [];
  const excluded: ExcludedEvidenceNote[] = [];

  for (const ev of evidence) {
    if (!ev.exactQuote || ev.exactQuote.trim().length === 0) {
      excluded.push({evidenceId: ev.evidenceId, sourceId: ev.sourceId, reason: 'missing_exact_quote'});
      continue;
    }
    considered.push(ev);
  }

  const directnessScore = (d: ClaimEvidenceRecord['evidenceDirectness']): number => {
    if (d === 'structured_api') return 0.96;
    if (d === 'direct') return 0.88;
    if (d === 'indirect') return 0.52;
    return 0.30;
  };

  const supports = considered.filter((e) => e.polarity === 'supports');
  const contradicts = considered.filter((e) => e.polarity === 'contradicts');

  const avgSupportQuality =
    supports.length > 0
      ? Number((supports.reduce((acc, e) => acc + e.qualityScore, 0) / supports.length).toFixed(4))
      : 0;
  const maxSupportDirectness =
    supports.length > 0 ? Math.max(...supports.map((e) => directnessScore(e.evidenceDirectness))) : 0;
  const maxContradictQuality =
    contradicts.length > 0 ? Math.max(...contradicts.map((e) => e.qualityScore)) : 0;

  return {
    considered,
    excluded,
    avgSupportQuality,
    maxSupportDirectness,
    maxContradictQuality,
    stageResult: {
      stage: 'D',
      name: 'evidence_quality_assessment',
      outcome:
        supports.length === 0
          ? 'warn'
          : avgSupportQuality >= DEFAULT_VERIFICATION_CONFIG.minSourceQualityForSupported
            ? 'pass'
            : 'warn',
      summary: `Considered ${considered.length} evidence item(s), excluded ${excluded.length}; avgSupportQuality=${avgSupportQuality.toFixed(2)}.`,
      details: {avgSupportQuality, maxSupportDirectness, maxContradictQuality, excludedCount: excluded.length},
    },
  };
}

/**
 * Stage E — Source independence evaluation.
 */
export function stageEvaluateIndependence(evidence: ClaimEvidenceRecord[]) {
  const indep = evaluateSourceIndependence(evidence);
  const stageResult: PipelineStageResult = {
    stage: 'E',
    name: 'source_independence',
    outcome: indep.duplicateOrSyndicatedCount > 0 ? 'warn' : 'pass',
    summary: `Independent support groups=${indep.independentSupportGroups.size}, independent contradict groups=${indep.independentContradictGroups.size}, deduplicated/syndicated=${indep.duplicateOrSyndicatedCount}.`,
    details: {
      independentSupportCount: indep.independentSupportGroups.size,
      independentContradictCount: indep.independentContradictGroups.size,
      duplicateOrSyndicatedCount: indep.duplicateOrSyndicatedCount,
    },
  };
  return {...indep, stageResult};
}

/**
 * Stage F — Contradiction detection delegation.
 */
export function stageDetectContradictions(params: {
  claim: ClaimRecord;
  evidence: ClaimEvidenceRecord[];
  peerClaims: ClaimRecord[];
  entityUncertaintyReason?: string | null;
}): {
  contradictions: ContradictionRecord[];
  trueContradictions: ContradictionRecord[];
  maxSeverityScore: number;
  stageResult: PipelineStageResult;
} {
  const contradictions = detectContradictions({
    primaryClaim: params.claim,
    primaryEvidence: params.evidence,
    peerClaims: params.peerClaims,
    entityUncertaintyReason: params.entityUncertaintyReason,
  });
  const trueContradictions = contradictions.filter((c) => c.isTrueContradiction);
  const sevMap: Record<ContradictionRecord['severity'], number> = {
    none: 0,
    low: 0.25,
    medium: 0.55,
    high: 0.85,
    critical: 1.0,
  };
  const maxSeverityScore =
    trueContradictions.length > 0 ? Math.max(...trueContradictions.map((c) => sevMap[c.severity])) : 0;

  return {
    contradictions,
    trueContradictions,
    maxSeverityScore,
    stageResult: {
      stage: 'F',
      name: 'contradiction_detection',
      outcome: trueContradictions.length > 0 ? 'review' : 'pass',
      summary:
        trueContradictions.length > 0
          ? `Detected ${trueContradictions.length} true contradiction(s) (and ${contradictions.length - trueContradictions.length} explained non-conflict(s)).`
          : `No true contradictions detected (${contradictions.length} explained non-conflict(s) filtered).`,
      details: {
        trueContradictionCount: trueContradictions.length,
        nonConflictCount: contradictions.length - trueContradictions.length,
        maxSeverityScore,
      },
    },
  };
}

/**
 * Stage G — Temporal & Freshness evaluation.
 */
export function stageEvaluateTemporalFreshness(params: {
  claim: ClaimRecord;
  latestPublishedAt?: string | null;
  temporalSnapshotCapturedAt?: string | null;
  now?: string;
}): {
  freshness: FreshnessEvaluation;
  temporalConsistency: number;
  stageResult: PipelineStageResult;
} {
  const freshness = evaluateFreshness({
    claimCategory: params.claim.claimCategory,
    predicateKey: params.claim.predicateKey,
    validFrom: params.claim.validFrom,
    validUntil: params.claim.validUntil,
    lastVerifiedAt: params.claim.lastVerifiedAt,
    lastObservedAt: params.claim.lastObservedAt,
    publishedAt: params.latestPublishedAt,
    temporalSnapshotCapturedAt: params.temporalSnapshotCapturedAt,
    now: params.now,
  });

  const temporalConsistency = freshness.temporalUncertainty
    ? 0.45
    : freshness.status === 'EXPIRED'
      ? 0.50
      : freshness.status === 'HISTORICAL'
        ? 0.90
        : freshness.status === 'CURRENT_RECENTLY_VERIFIED'
          ? 0.95
          : 0.72;

  return {
    freshness,
    temporalConsistency,
    stageResult: {
      stage: 'G',
      name: 'temporal_and_freshness_consistency',
      outcome:
        freshness.status === 'EXPIRED' || freshness.temporalUncertainty
          ? 'warn'
          : 'pass',
      summary: freshness.explanation,
      details: {
        freshnessStatus: freshness.status,
        policyKey: freshness.policyKey,
        temporalConsistency,
        temporalUncertainty: freshness.temporalUncertainty,
      },
    },
  };
}

export interface FullVerificationEvaluation {
  assignedStatus: ClaimVerificationStatus;
  confidence: ClaimConfidenceComponents;
  explanation: AssessmentExplanation;
  reviewRequired: boolean;
  reviewKind: VerificationReviewKind | null;
  reviewReason: string | null;
  stageResults: PipelineStageResult[];
  freshness: FreshnessEvaluation;
  contradictions: ContradictionRecord[];
  independence: ReturnType<typeof stageEvaluateIndependence>;
  evidenceExcluded: ExcludedEvidenceNote[];
}

/**
 * Orchestrates Stages C through J deterministically given a normalized/stored Claim + Evidence + Peers.
 */
export function runVerificationPipeline(params: {
  claim: ClaimRecord;
  evidence: ClaimEvidenceRecord[];
  peerClaims: ClaimRecord[];
  stageA: PipelineStageResult;
  stageB: PipelineStageResult;
  extractionConfidence: number;
  entityResolutionConfidence: number;
  ontologyValid: boolean;
  entityUncertaintyReason?: string | null;
  temporalSnapshotCapturedAt?: string | null;
  llmSelfDeclaredVerified?: boolean;
  now?: string;
}): FullVerificationEvaluation {
  const cfg = DEFAULT_VERIFICATION_CONFIG;
  const stageC = stageEvidenceRetrieval(params.evidence);
  const stageD = stageAssessEvidenceQuality(params.evidence);
  const stageE = stageEvaluateIndependence(stageD.considered);
  const stageF = stageDetectContradictions({
    claim: params.claim,
    evidence: stageD.considered,
    peerClaims: params.peerClaims,
    entityUncertaintyReason: params.entityUncertaintyReason,
  });
  const latestPub = stageD.considered
    .map((e) => e.publishedAt)
    .filter((d): d is string => Boolean(d))
    .sort()
    .pop() ?? null;
  const stageG = stageEvaluateTemporalFreshness({
    claim: params.claim,
    latestPublishedAt: latestPub,
    temporalSnapshotCapturedAt: params.temporalSnapshotCapturedAt,
    now: params.now,
  });

  const indepSup = stageE.independentSupportGroups.size;
  const indepContra = stageE.independentContradictGroups.size;
  const corroborationQuality = clamp01(
    indepSup === 0 ? 0 : indepSup === 1 ? 0.45 : indepSup === 2 ? 0.80 : 0.94
  );

  // Measure support quality per independent source group (best representative per group)
  // so syndicated reprints neither inflate corroboration nor dilute primary sources.
  const bestQualityBySupportGroup = new Map<string, number>();
  for (const ev of stageD.considered) {
    if (ev.polarity !== 'supports') continue;
    const ind = stageE.resultsById.get(ev.evidenceId);
    if (!ind?.isIndependent) continue;
    const groupKey = normalizeSourceGroupKey({
      sourceId: ev.sourceId,
      sourceGroupKey: ev.sourceGroupKey,
      originSourceId: ev.originSourceId,
    });
    const prev = bestQualityBySupportGroup.get(groupKey) ?? -1;
    if (ev.qualityScore > prev) {
      bestQualityBySupportGroup.set(groupKey, ev.qualityScore);
    }
  }
  const effectiveSupportQuality =
    bestQualityBySupportGroup.size > 0
      ? Number(
          (
            Array.from(bestQualityBySupportGroup.values()).reduce((a, b) => a + b, 0) /
            bestQualityBySupportGroup.size
          ).toFixed(4)
        )
      : stageD.avgSupportQuality;

  // Separate confidence dimensions (NEVER claimed to be calibrated probability)
  const w = cfg.weights;
  const rawScore =
    w.sourceQuality * effectiveSupportQuality +
    w.evidenceDirectness * stageD.maxSupportDirectness +
    w.extraction * clamp01(params.extractionConfidence) +
    w.entityResolution * clamp01(params.entityResolutionConfidence) +
    w.corroboration * corroborationQuality -
    w.contradictionPenaltyMax * stageF.maxSeverityScore;
  const overallScore = clamp01(rawScore * (0.7 + 0.3 * stageG.temporalConsistency));

  const limitations: string[] = [
    'Overall verification score is a transparent weighted heuristic, NOT an empirically calibrated probability.',
  ];
  if (params.llmSelfDeclaredVerified) {
    limitations.push('Caller-supplied LLM self-verification assertion was strictly ignored.');
  }
  if (stageE.duplicateOrSyndicatedCount > 0) {
    limitations.push(`${stageE.duplicateOrSyndicatedCount} duplicate or syndicated source(s) excluded from independent corroboration count.`);
  }
  if (stageG.freshness.temporalUncertainty) {
    limitations.push('Temporal metadata is incomplete or uncertain.');
  }

  const confidence: ClaimConfidenceComponents = {
    extractionConfidence: clamp01(params.extractionConfidence),
    entityResolutionConfidence: clamp01(params.entityResolutionConfidence),
    sourceQualityAssessment: clamp01(effectiveSupportQuality),
    evidenceDirectness: clamp01(stageD.maxSupportDirectness),
    corroborationQuality,
    temporalConsistency: clamp01(stageG.temporalConsistency),
    contradictionSeverity: clamp01(stageF.maxSeverityScore),
    overallVerificationScore: overallScore,
    probabilityCalibrated: false,
    formulaNote:
      'clamp01((0.30*sourceQuality + 0.20*directness + 0.15*extraction + 0.15*entityResolution + 0.20*corroboration - 0.45*contradictionSeverity) * (0.70 + 0.30*temporalConsistency))',
    limitations,
  };

  // Stage H — Transparent Status Decision Rules
  const isHighImpact =
    params.claim.impactLevel === 'high' ||
    params.claim.impactLevel === 'critical' ||
    cfg.highImpactPredicateKeys.includes(params.claim.predicateKey.toUpperCase());
  const isInference =
    params.claim.epistemicKind !== 'direct_observation';

  let assignedStatus: ClaimVerificationStatus;
  let statusRationale = '';
  let reviewRequired = false;
  let reviewKind: VerificationReviewKind | null = null;
  let reviewReason: string | null = null;

  if (!params.ontologyValid) {
    assignedStatus = 'REJECTED';
    statusRationale = 'Claim failed GIE-02 ontology validation.';
  } else if (stageF.trueContradictions.some((c) => c.contradictionType === 'ENTITY_RESOLUTION')) {
    assignedStatus = 'HUMAN_REVIEW_REQUIRED';
    statusRationale = 'Entity identity is uncertain or disputed; requires human disambiguation.';
    reviewRequired = true;
    reviewKind = 'uncertain_entity_identity';
    reviewReason = params.entityUncertaintyReason || 'Uncertain entity identity.';
  } else if (indepSup === 0 && indepContra > 0) {
    assignedStatus = 'CONTRADICTED';
    statusRationale = `Claim has ${indepContra} independent contradicting source(s) and zero supporting sources.`;
    reviewRequired = true;
    reviewKind = 'conflicting_evidence';
    reviewReason = 'Claim is contradicted by available evidence without supporting sources.';
  } else if (stageF.trueContradictions.length > 0 && indepSup > 0) {
    assignedStatus = 'CONTESTED';
    statusRationale = `Preserved ${indepSup} independent supporting source(s) alongside ${stageF.trueContradictions.length} unresolved contradiction(s).`;
    reviewRequired = true;
    reviewKind = 'conflicting_evidence';
    reviewReason = 'Conflicting evidence or peer claim detected; requires review without overwriting originals.';
  } else if (isInference) {
    assignedStatus = 'INFERRED';
    statusRationale = `Epistemic kind is "${params.claim.epistemicKind}"; inferences remain distinct from direct verified facts.`;
    if (isHighImpact || params.claim.epistemicKind === 'unverified_hypothesis') {
      reviewRequired = true;
      reviewKind = 'high_risk_inference';
      reviewReason = 'High-impact or hypothetical inference requires human review before operational reliance.';
    }
  } else if (stageG.freshness.status === 'HISTORICAL') {
    assignedStatus = 'HISTORICAL';
    statusRationale = stageG.freshness.explanation;
  } else if (stageG.freshness.status === 'EXPIRED') {
    assignedStatus = 'OUTDATED';
    statusRationale = stageG.freshness.explanation;
    reviewRequired = true;
    reviewKind = 'ambiguous_temporal';
    reviewReason = 'Claim exceeds freshness policy expiration window; re-verification requested.';
  } else if (indepSup === 0 || stageD.considered.length === 0) {
    assignedStatus = 'INSUFFICIENT_EVIDENCE';
    statusRationale = 'No traceable supporting evidence available.';
    reviewRequired = true;
    reviewKind = 'insufficient_evidence';
    reviewReason = 'Claim lacks traceable supporting evidence.';
  } else if (effectiveSupportQuality < cfg.minSourceQualityForSupported) {
    assignedStatus = 'INSUFFICIENT_EVIDENCE';
    statusRationale = `Available source quality (${effectiveSupportQuality.toFixed(2)}) is below minimum support threshold (${cfg.minSourceQualityForSupported}).`;
    reviewRequired = true;
    reviewKind = 'weak_source_quality';
    reviewReason = 'Weak single-source support cannot establish claim without stronger evidence.';
  } else if (
    indepSup >= cfg.minIndependentSourcesForAutoVerified &&
    effectiveSupportQuality >= cfg.minSourceQualityForAutoVerified &&
    params.entityResolutionConfidence >= cfg.minEntityResolutionForAutoVerified &&
    params.extractionConfidence >= cfg.minExtractionForAutoVerified &&
    !stageG.freshness.temporalUncertainty &&
    !isHighImpact
  ) {
    assignedStatus = 'VERIFIED';
    statusRationale = `Verified by ${indepSup} independent sources (avgQuality=${effectiveSupportQuality.toFixed(2)}, entityRes=${params.entityResolutionConfidence.toFixed(2)}, extraction=${params.extractionConfidence.toFixed(2)}) with zero contradictions.`;
  } else if (indepSup >= cfg.minIndependentSourcesForCorroborated) {
    assignedStatus = 'CORROBORATED';
    statusRationale = `Corroborated by ${indepSup} independent source group(s); ${isHighImpact ? 'high-impact claim requires human sign-off for VERIFIED status.' : 'awaiting higher source quality or review for VERIFIED status.'}`;
    if (isHighImpact) {
      reviewRequired = true;
      reviewKind = 'high_impact_claim';
      reviewReason = 'High-impact claim requires authorized human steward review before becoming VERIFIED.';
    }
  } else {
    assignedStatus = 'SUPPORTED';
    statusRationale = 'Supported by 1 credible source; additional independent corroboration is needed for CORROBORATED or VERIFIED status.';
    if (isHighImpact) {
      reviewRequired = true;
      reviewKind = 'high_impact_claim';
      reviewReason = 'High-impact claim with only single-source support requires review.';
    }
  }

  const stageH: PipelineStageResult = {
    stage: 'H',
    name: 'verification_assessment',
    outcome: assignedStatus === 'VERIFIED' || assignedStatus === 'CORROBORATED' ? 'pass' : assignedStatus === 'REJECTED' ? 'fail' : 'warn',
    summary: `Assigned status=${assignedStatus} (overallHeuristic=${overallScore.toFixed(3)}, probabilityCalibrated=false).`,
    details: {assignedStatus, overallVerificationScore: overallScore},
  };

  const stageI: PipelineStageResult = {
    stage: 'I',
    name: 'review_routing',
    outcome: reviewRequired ? 'review' : 'pass',
    summary: reviewRequired
      ? `Routed to human review queue (${reviewKind}): ${reviewReason}`
      : 'No human review gate triggered.',
    details: {reviewRequired, reviewKind},
  };

  const stageJ: PipelineStageResult = {
    stage: 'J',
    name: 'assessment_publication',
    outcome: 'pass',
    summary: 'Prepared immutable assessment record preserving all prior observations and assessments.',
  };

  const remainingUncertainty: string[] = [];
  if (indepSup < 2) remainingUncertainty.push('Fewer than two independent supporting sources.');
  if (stageF.trueContradictions.length > 0) remainingUncertainty.push('Unresolved contradictory evidence or peer claim exists.');
  if (stageG.freshness.temporalUncertainty) remainingUncertainty.push('Missing or ambiguous validity/publication timestamps.');
  if (isInference) remainingUncertainty.push('Derived inference rather than direct primary observation.');

  const recommendedNextEvidence: string[] = [];
  if (indepSup < 2) recommendedNextEvidence.push('Obtain at least one independent primary source with distinct origin.');
  if (stageF.trueContradictions.length > 0) recommendedNextEvidence.push('Collect dated audited/primary documentation reconciling conflicting claims.');
  if (stageG.freshness.status === 'EXPIRED' || stageG.freshness.status === 'UNKNOWN_FRESHNESS') {
    recommendedNextEvidence.push('Capture a current dated snapshot or official filing confirming present validity.');
  }

  const explanation: AssessmentExplanation = {
    evidenceConsideredCount: stageD.considered.length,
    evidenceExcluded: stageD.excluded,
    supportingSources: Array.from(stageE.independentSupportGroups),
    contradictingSources: Array.from(stageE.independentContradictGroups),
    independentSupportCount: indepSup,
    independentContradictCount: indepContra,
    duplicateOrSyndicatedCount: stageE.duplicateOrSyndicatedCount,
    assumptions: [
      'Independent source count groups by originSourceId/sourceGroupKey and normalized quote fingerprint.',
      'Confidence score is an uncalibrated composite heuristic for prioritization only.',
      params.llmSelfDeclaredVerified
        ? 'Any LLM self-verification flag is ignored by policy.'
        : 'Verification relies solely on deterministic checks and authorized human review.',
    ],
    remainingUncertainty,
    recommendedNextEvidence,
    statusRationale,
  };

  return {
    assignedStatus,
    confidence,
    explanation,
    reviewRequired,
    reviewKind,
    reviewReason,
    stageResults: [params.stageA, params.stageB, stageC, stageD.stageResult, stageE.stageResult, stageF.stageResult, stageG.stageResult, stageH, stageI, stageJ],
    freshness: stageG.freshness,
    contradictions: stageF.contradictions,
    independence: stageE,
    evidenceExcluded: stageD.excluded,
  };
}
