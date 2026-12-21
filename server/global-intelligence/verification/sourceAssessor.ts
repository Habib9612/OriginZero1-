/**
 * OriginZero GIE-05 — Contextual Source Reliability & Independence Assessor.
 *
 * Design principles:
 * - NO hardcoded absolute reputational rankings ("gov/uni/news is always right").
 * - Reliability is CONTEXTUAL: e.g., a manufacturer's official docs are strong
 *   for its own product specifications, but weaker for comparative performance or
 *   self-congratulatory claims.
 * - Preserves explicit reasons behind every score.
 * - Detects duplicated, syndicated, or commonly derived sources so echo chambers
 *   cannot masquerade as independent corroboration.
 */
import crypto from 'node:crypto';
import type {ClaimEvidenceInput, ClaimEvidenceRecord, SourceAssessmentRecord, SourceRole} from './types.ts';

function clamp01(n: number): number {
  return Number(Math.max(0.05, Math.min(0.98, n)).toFixed(4));
}

export function normalizeSourceGroupKey(input: {
  sourceId: string;
  sourceGroupKey?: string;
  sourceOrganization?: string | null;
  originSourceId?: string | null;
}): string {
  if (input.originSourceId?.trim()) {
    return input.originSourceId.trim().toLowerCase();
  }
  if (input.sourceGroupKey?.trim()) {
    return input.sourceGroupKey.trim().toLowerCase();
  }
  if (input.sourceOrganization?.trim()) {
    return input.sourceOrganization
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_');
  }
  return input.sourceId
    .trim()
    .toLowerCase()
    .replace(/[_-]?(mirror|copy|reprint|synd|syndicated|repub|wire_copy)[_-]?\d*$/i, '');
}

export function computeEvidenceFingerprint(exactQuote: string, normalizedStatement: string): string {
  const norm = `${exactQuote.trim().toLowerCase().replace(/\s+/g, ' ')}|${normalizedStatement.trim().toLowerCase().replace(/\s+/g, ' ')}`;
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex');
}

export function computeQuoteOnlyFingerprint(exactQuote: string): string {
  const norm = exactQuote
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ');
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex');
}

export interface ContextualSourceAssessmentResult {
  assessment: Omit<SourceAssessmentRecord, 'assessmentId' | 'tenantScope' | 'assessedAt'>;
  evidenceQualityScore: number;
}

const ROLE_BASE_SCORE: Record<SourceRole, number> = {
  primary: 0.78,
  internal_customer: 0.72,
  secondary: 0.56,
  aggregator: 0.42,
  syndicated: 0.38,
  user_generated: 0.25,
};

/**
 * Evaluates a single evidence item's source reliability IN THE CONTEXT of the claim being verified.
 */
export function assessSourceContextually(params: {
  evidence: ClaimEvidenceInput;
  domainKey: string;
  predicateKey: string;
  isSelfReported?: boolean;
  subjectLabel?: string;
}): ContextualSourceAssessmentResult {
  const ev = params.evidence;
  const role: SourceRole = ev.sourceRole ?? 'secondary';
  const isOriginal = ev.isOriginalPublication !== false && role !== 'syndicated';
  const identifiableOrg = Boolean(ev.sourceOrganization && ev.sourceOrganization.trim().length >= 2);
  const reasons: string[] = [];

  let score = ROLE_BASE_SCORE[role] ?? 0.5;
  reasons.push(`Source role "${role}" base factor=${score.toFixed(2)} (contextual, not absolute truth).`);

  if (identifiableOrg) {
    score += 0.06;
    reasons.push(`Identifiable publishing organization provided (${ev.sourceOrganization}).`);
  } else {
    score -= 0.12;
    reasons.push('Missing identifiable publishing organization reduces verifiability.');
  }

  if (!isOriginal || ev.originSourceId) {
    score -= 0.14;
    reasons.push('Syndicated or derivative republication; lower standalone weight than original publication.');
  }

  const transparency =
    typeof ev.transparencyScore === 'number' && Number.isFinite(ev.transparencyScore)
      ? clamp01(ev.transparencyScore)
      : identifiableOrg && ev.publishedAt && ev.sourceRights?.sourceUrl
        ? 0.80
        : identifiableOrg && ev.publishedAt
          ? 0.65
          : 0.40;
  if (transparency >= 0.75) {
    score += 0.05;
    reasons.push(`High source transparency metadata (score=${transparency.toFixed(2)}).`);
  } else if (transparency <= 0.45) {
    score -= 0.08;
    reasons.push(`Incomplete source transparency metadata (score=${transparency.toFixed(2)}).`);
  }

  const quoteLen = ev.exactQuote.trim().length;
  const hasStructuredRef = Boolean(ev.rawArtifactId || ev.evidenceRecordId || ev.temporalSnapshotId || ev.relationshipEvidenceId);
  const specificity = clamp01(
    (quoteLen >= 40 ? 0.68 : quoteLen >= 16 ? 0.54 : 0.35) +
      (hasStructuredRef ? 0.22 : 0) +
      (ev.publishedAt ? 0.06 : 0)
  );
  if (hasStructuredRef) {
    score += 0.06;
    reasons.push('Backed by traceable internal provenance pointer (Raw Vault / EvidenceRecord / TemporalSnapshot).');
  }
  if (!ev.publishedAt) {
    score -= 0.05;
    reasons.push('Missing publication date introduces temporal uncertainty.');
  }

  // Historical accuracy (only applied if explicitly measured — never fabricated)
  const histAcc =
    typeof ev.historicalAccuracyScore === 'number' && Number.isFinite(ev.historicalAccuracyScore)
      ? clamp01(ev.historicalAccuracyScore)
      : null;
  if (histAcc !== null) {
    const adj = (histAcc - 0.6) * 0.20;
    score += adj;
    reasons.push(`Measured historical accuracy score=${histAcc.toFixed(2)} (contextual adjustment=${adj >= 0 ? '+' : ''}${adj.toFixed(2)}).`);
  }

  // Contextual conflict of interest assessment
  const pred = params.predicateKey.toUpperCase();
  const isComparativeOrValueClaim =
    pred.includes('COMPETES') || pred.includes('BETTER') || pred.includes('OUTPERFORMS') || pred.includes('BENCHMARK') || pred.includes('CAUSES');
  const isSpecOrIdentityClaim =
    pred.includes('MANUFACTURES') || pred.includes('PRODUCES') || pred.includes('SPEC') || pred.includes('FOUNDED') || pred.includes('PRICE');
  const orgMatchesSubject =
    Boolean(params.subjectLabel && ev.sourceOrganization) &&
    ev.sourceOrganization!.toLowerCase().includes(params.subjectLabel!.toLowerCase().split(/\s+/)[0]);
  const selfInterestDetected = Boolean(ev.hasConflictOfInterest || params.isSelfReported || orgMatchesSubject);

  let coiFlag = Boolean(ev.hasConflictOfInterest);
  let coiNote = ev.conflictOfInterestNote ?? null;

  if (selfInterestDetected && isSpecOrIdentityClaim && !isComparativeOrValueClaim) {
    score += 0.04;
    reasons.push('First-party source is contextually appropriate for its own product specs, pricing, or identity details.');
  } else if (selfInterestDetected && isComparativeOrValueClaim) {
    coiFlag = true;
    score -= 0.18;
    coiNote = coiNote ?? 'Self-interested source making comparative/causal claim requires independent corroboration.';
    reasons.push(`Conflict-of-interest penalty applied: ${coiNote}`);
  } else if (ev.hasConflictOfInterest) {
    score -= 0.15;
    reasons.push(`Declared conflict of interest${coiNote ? `: ${coiNote}` : '.'}`);
  }

  // Evidence directness adjustment
  const directness = ev.evidenceDirectness ?? 'direct';
  let qualityScore = score;
  if (directness === 'structured_api') {
    qualityScore += 0.05;
    reasons.push('Direct structured API/source record evidence.');
  } else if (directness === 'indirect') {
    qualityScore *= 0.72;
    reasons.push('Indirect evidence discounted relative to direct observation.');
  } else if (directness === 'inferred') {
    qualityScore *= 0.45;
    reasons.push('Inferred evidence cannot carry the same weight as direct observation.');
  }

  if (ev.isAudited === true) {
    qualityScore += 0.05;
    reasons.push('Audited figure noted in source metadata.');
  } else if (ev.isEstimate === true) {
    qualityScore -= 0.08;
    reasons.push('Estimated/preliminary figure; lower certainty than audited statement.');
  }

  const finalContextualScore = clamp01(score);
  const finalQualityScore = clamp01(qualityScore);

  return {
    assessment: {
      sourceId: ev.sourceId,
      sourceGroupKey: normalizeSourceGroupKey(ev),
      contextDomain: params.domainKey || 'general',
      claimPredicateKey: params.predicateKey,
      identifiableOrganization: identifiableOrg,
      sourceRole: role,
      isOriginalPublication: isOriginal,
      transparencyScore: transparency,
      specificityScore: specificity,
      historicalAccuracyScore: histAcc,
      conflictOfInterestFlag: coiFlag,
      conflictOfInterestNote: coiNote,
      licenceId: ev.sourceRights?.licenceId ?? null,
      commercialReuseAllowed:
        typeof ev.sourceRights?.commercialReuseAllowed === 'boolean' ? ev.sourceRights.commercialReuseAllowed : null,
      aiTrainingEligible:
        typeof ev.sourceRights?.aiTrainingEligible === 'boolean' ? ev.sourceRights.aiTrainingEligible : null,
      contextualReliabilityScore: finalContextualScore,
      probabilityCalibrated: false,
      reasons,
      metadata: {
        hasPublicationDate: Boolean(ev.publishedAt),
        hasTraceableInternalRef: hasStructuredRef,
        directness,
      },
    },
    evidenceQualityScore: finalQualityScore,
  };
}

/**
 * Stage E — Evaluates source independence across a set of evidence records.
 * Prevents echo chambers (reprints, syndicated wire copies, identical quotes, shared derived origin).
 */
export function evaluateSourceIndependence(
  evidenceList: Array<Pick<ClaimEvidenceRecord, 'evidenceId' | 'sourceId' | 'sourceGroupKey' | 'originSourceId' | 'derivedFromSourceIds' | 'isOriginalPublication' | 'sourceRole' | 'exactQuote' | 'polarity' | 'contentFingerprintSha256'>>
): {
  resultsById: Map<string, {isIndependent: boolean; reason: string | null}>;
  independentSupportGroups: Set<string>;
  independentContradictGroups: Set<string>;
  duplicateOrSyndicatedCount: number;
} {
  const resultsById = new Map<string, {isIndependent: boolean; reason: string | null}>();
  const seenQuoteFingerprints = new Map<string, string>(); // quoteFp -> first sourceGroupKey
  const seenGroupsByPolarity = new Map<string, Set<string>>(); // polarity -> set of group keys
  const seenOriginsByPolarity = new Map<string, Set<string>>(); // polarity -> set of origin/parent IDs
  const independentSupportGroups = new Set<string>();
  const independentContradictGroups = new Set<string>();
  let duplicateOrSyndicatedCount = 0;

  for (const ev of evidenceList) {
    const pol = ev.polarity;
    const groupKey = normalizeSourceGroupKey({
      sourceId: ev.sourceId,
      sourceGroupKey: ev.sourceGroupKey,
      originSourceId: ev.originSourceId,
    });
    const quoteFp = computeQuoteOnlyFingerprint(ev.exactQuote);
    const groups = seenGroupsByPolarity.get(pol) ?? new Set<string>();
    const origins = seenOriginsByPolarity.get(pol) ?? new Set<string>();

    let isIndependent = true;
    let reason: string | null = null;

    if (seenQuoteFingerprints.has(quoteFp)) {
      isIndependent = false;
      reason = `duplicate_quote_syndicated_from_${seenQuoteFingerprints.get(quoteFp)}`;
    } else if (ev.sourceRole === 'syndicated' || ev.isOriginalPublication === false) {
      const originKey = (ev.originSourceId || groupKey).toLowerCase();
      if (origins.has(originKey) || groups.has(originKey)) {
        isIndependent = false;
        reason = `syndicated_republication_of_${originKey}`;
      }
    } else if (
      ev.derivedFromSourceIds.some((src) => origins.has(src.toLowerCase()) || groups.has(src.toLowerCase()))
    ) {
      isIndependent = false;
      reason = 'common_upstream_derivation_detected';
    } else if (groups.has(groupKey)) {
      isIndependent = false;
      reason = `same_source_group_${groupKey}`;
    }

    if (isIndependent) {
      seenQuoteFingerprints.set(quoteFp, groupKey);
      groups.add(groupKey);
      origins.add(ev.sourceId.toLowerCase());
      if (ev.originSourceId) origins.add(ev.originSourceId.toLowerCase());
      for (const d of ev.derivedFromSourceIds) origins.add(d.toLowerCase());
      seenGroupsByPolarity.set(pol, groups);
      seenOriginsByPolarity.set(pol, origins);
      if (pol === 'supports') independentSupportGroups.add(groupKey);
      else independentContradictGroups.add(groupKey);
    } else {
      duplicateOrSyndicatedCount++;
    }

    resultsById.set(ev.evidenceId, {isIndependent, reason});
  }

  return {
    resultsById,
    independentSupportGroups,
    independentContradictGroups,
    duplicateOrSyndicatedCount,
  };
}
