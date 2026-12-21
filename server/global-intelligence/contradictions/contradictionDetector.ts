/**
 * OriginZero GIE-05 — Multi-Type Contradiction Detection Engine.
 *
 * Identifies:
 * - DIRECT contradictions (incompatible explicit values/facts)
 * - TEMPORAL contradictions (conflicting timelines / overlapping exclusive roles)
 * - ENTITY_RESOLUTION contradictions (uncertain/disputed entity identity)
 * - RELATIONSHIP contradictions (opposing polarity on the same entity relationship)
 * - NUMERIC contradictions (incompatible measurements/prices/figures after unit/currency checks)
 * - SEMANTIC contradictions (opposing meaning predicates or explicit negation markers)
 *
 * Crucially guards against FALSE CONTRADICTIONS:
 * - Different reporting dates / periods -> NON_CONTRADICTION
 * - Different currencies -> NON_CONTRADICTION
 * - Different measurement units -> NON_CONTRADICTION
 * - Different geographic scope -> NON_CONTRADICTION
 * - Different definition notes -> NON_CONTRADICTION
 * - Different entity identities -> NON_CONTRADICTION
 * - Historical vs current values (non-overlapping windows) -> NON_CONTRADICTION
 * - Estimated vs audited values -> NON_CONTRADICTION
 */
import crypto from 'node:crypto';
import {DEFAULT_VERIFICATION_CONFIG} from '../verification/config.ts';
import type {
  ClaimEvidenceRecord,
  ClaimRecord,
  ContradictionRecord,
  ContradictionSeverity,
} from '../verification/types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

const ANTONYM_PREDICATE_PAIRS: Array<[string, string]> = [
  ['ACQUIRES', 'DIVESTS'],
  ['SUPPLIES', 'NO_LONGER_SUPPLIES'],
  ['SUPPORTS', 'CONTRADICTS'],
  ['COMPATIBLE_WITH', 'INCOMPATIBLE_WITH'],
  ['APPROVED_BY', 'REJECTED_BY'],
  ['TREATS', 'CONTRAINDICATED_FOR'],
  ['EMPLOYS', 'TERMINATED'],
  ['OWNS', 'SOLD'],
];

function areAntonymPredicates(a: string, b: string): boolean {
  const ua = a.toUpperCase();
  const ub = b.toUpperCase();
  return ANTONYM_PREDICATE_PAIRS.some(
    ([x, y]) => (ua === x && ub === y) || (ua === y && ub === x)
  );
}

const NEGATION_PATTERN = /\b(not|never|no longer|denied|false|refuted|disputed|does not|did not|no active|ceased|terminated|revoked|cancelled|canceled)\b/i;

function parseDateMs(s?: string | null): number | null {
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

function windowsOverlap(
  aFrom?: string | null,
  aUntil?: string | null,
  bFrom?: string | null,
  bUntil?: string | null
): 'overlap' | 'disjoint' | 'unknown' {
  const af = parseDateMs(aFrom);
  const au = parseDateMs(aUntil);
  const bf = parseDateMs(bFrom);
  const bu = parseDateMs(bUntil);

  if (af === null && au === null && bf === null && bu === null) return 'unknown';
  if (au !== null && bf !== null && au < bf) return 'disjoint';
  if (bu !== null && af !== null && bu < af) return 'disjoint';
  return 'overlap';
}

function normUnit(u?: string | null): string | null {
  if (!u) return null;
  const s = u.trim().toLowerCase();
  if (s === 'kg' || s === 'kilogram' || s === 'kilograms') return 'kg';
  if (s === 'g' || s === 'gram' || s === 'grams') return 'g';
  if (s === 'km' || s === 'kilometer' || s === 'kilometers') return 'km';
  if (s === 'm' || s === 'meter' || s === 'meters') return 'm';
  if (s === '%' || s === 'pct' || s === 'percent' || s === 'percentage') return '%';
  return s;
}

function normalizeScope(s?: string | null): string | null {
  if (!s || !s.trim()) return null;
  return s.trim().toLowerCase();
}

export interface ContradictionCheckInput {
  primaryClaim: ClaimRecord;
  primaryEvidence: ClaimEvidenceRecord[];
  peerClaims: ClaimRecord[];
  entityUncertaintyReason?: string | null;
  numericTolerance?: number;
}

export function detectContradictions(input: ContradictionCheckInput): ContradictionRecord[] {
  const {primaryClaim, primaryEvidence, peerClaims} = input;
  const now = new Date().toISOString();
  const tolerance = input.numericTolerance ?? DEFAULT_VERIFICATION_CONFIG.numericRelativeTolerance;
  const results: ContradictionRecord[] = [];

  // 1) Entity resolution contradiction (uncertain or disputed entity identity)
  if (input.entityUncertaintyReason) {
    results.push({
      contradictionId: newId('gcon'),
      tenantScope: primaryClaim.tenantScope,
      primaryClaimId: primaryClaim.claimId,
      conflictingClaimId: null,
      primaryEvidenceId: primaryEvidence[0]?.evidenceId ?? null,
      conflictingEvidenceId: null,
      contradictionType: 'ENTITY_RESOLUTION',
      isTrueContradiction: true,
      severity: 'high',
      resolutionHint: 'Resolve disputed entity identity in GIE-03 review queue before verifying this claim.',
      explanation: `Entity identity uncertainty prevents reliable verification: ${input.entityUncertaintyReason}`,
      factorsConsidered: {entityUncertaintyReason: input.entityUncertaintyReason},
      status: 'open',
      detectedAt: now,
      updatedAt: now,
    });
  }

  // 2) Within-claim evidence contradictions (opposing polarity evidence attached to the same claim)
  const supports = primaryEvidence.filter((e) => e.polarity === 'supports');
  const contradicts = primaryEvidence.filter((e) => e.polarity === 'contradicts');
  if (contradicts.length > 0) {
    const firstSup = supports[0] ?? null;
    for (const cEv of contradicts) {
      const severity: ContradictionSeverity =
        cEv.qualityScore >= 0.72 ? 'high' : cEv.qualityScore >= 0.50 ? 'medium' : 'low';
      results.push({
        contradictionId: newId('gcon'),
        tenantScope: primaryClaim.tenantScope,
        primaryClaimId: primaryClaim.claimId,
        conflictingClaimId: null,
        primaryEvidenceId: firstSup?.evidenceId ?? null,
        conflictingEvidenceId: cEv.evidenceId,
        contradictionType:
          primaryClaim.claimType === 'entity_to_entity' ? 'RELATIONSHIP' : 'DIRECT',
        isTrueContradiction: true,
        severity,
        resolutionHint: 'Compare source reliability, publication dates, and directness; preserve both evidence records.',
        explanation: `Source "${cEv.sourceId}" directly contradicts this claim ("${cEv.exactQuote.slice(0, 140)}").`,
        factorsConsidered: {
          supportingCount: supports.length,
          contradictingSourceId: cEv.sourceId,
          contradictingQuality: cEv.qualityScore,
          negationDetected: NEGATION_PATTERN.test(cEv.exactQuote),
        },
        status: 'open',
        detectedAt: now,
        updatedAt: now,
      });
    }
  }

  // 3) Cross-claim contradiction detection against peer claims sharing same subject entity/label
  for (const peer of peerClaims) {
    if (peer.claimId === primaryClaim.claimId) continue;

    // Must refer to the same subject identity
    const sameSubjectId =
      primaryClaim.subjectEntityId &&
      peer.subjectEntityId &&
      primaryClaim.subjectEntityId === peer.subjectEntityId;
    const differentSubjectIds =
      primaryClaim.subjectEntityId &&
      peer.subjectEntityId &&
      primaryClaim.subjectEntityId !== peer.subjectEntityId;
    const sameSubjectLabel =
      primaryClaim.subjectLabel.trim().toLowerCase() === peer.subjectLabel.trim().toLowerCase();

    if (differentSubjectIds) {
      // Different resolved entity identities -> never a contradiction
      continue;
    }
    if (!sameSubjectId && !sameSubjectLabel) continue;

    const samePred = primaryClaim.predicateKey.toUpperCase() === peer.predicateKey.toUpperCase();
    const antonymPred = areAntonymPredicates(primaryClaim.predicateKey, peer.predicateKey);
    if (!samePred && !antonymPred) continue;

    // Check semantic/antonym predicate disagreement on same object
    if (antonymPred) {
      const sameObject =
        (primaryClaim.objectEntityId && peer.objectEntityId && primaryClaim.objectEntityId === peer.objectEntityId) ||
        (primaryClaim.objectLabel &&
          peer.objectLabel &&
          primaryClaim.objectLabel.trim().toLowerCase() === peer.objectLabel.trim().toLowerCase());
      if (!sameObject) continue;

      const overlap = windowsOverlap(primaryClaim.validFrom, primaryClaim.validUntil, peer.validFrom, peer.validUntil);
      if (overlap === 'disjoint') {
        results.push({
          contradictionId: newId('gcon'),
          tenantScope: primaryClaim.tenantScope,
          primaryClaimId: primaryClaim.claimId,
          conflictingClaimId: peer.claimId,
          primaryEvidenceId: supports[0]?.evidenceId ?? null,
          conflictingEvidenceId: null,
          contradictionType: 'NON_CONTRADICTION',
          isTrueContradiction: false,
          severity: 'none',
          resolutionHint: 'Historical change across non-overlapping time windows.',
          explanation: `Opposite predicates (${primaryClaim.predicateKey} vs ${peer.predicateKey}) occur in disjoint time periods and may both be true.`,
          factorsConsidered: {overlap, primaryWindow: [primaryClaim.validFrom, primaryClaim.validUntil], peerWindow: [peer.validFrom, peer.validUntil]},
          status: 'explained_non_conflict',
          detectedAt: now,
          updatedAt: now,
        });
        continue;
      }

      results.push({
        contradictionId: newId('gcon'),
        tenantScope: primaryClaim.tenantScope,
        primaryClaimId: primaryClaim.claimId,
        conflictingClaimId: peer.claimId,
        primaryEvidenceId: supports[0]?.evidenceId ?? null,
        conflictingEvidenceId: null,
        contradictionType: 'SEMANTIC',
        isTrueContradiction: true,
        severity: 'high',
        resolutionHint: 'Verify whether the statements reflect a temporal state change or genuine disagreement.',
        explanation: `Semantically incompatible predicates "${primaryClaim.predicateKey}" and "${peer.predicateKey}" for the same subject and object.`,
        factorsConsidered: {primaryPredicate: primaryClaim.predicateKey, peerPredicate: peer.predicateKey, overlap},
        status: 'open',
        detectedAt: now,
        updatedAt: now,
      });
      continue;
    }

    // Same predicate — check non-contradiction contextual differentiators FIRST
    const pScope = primaryClaim.qualifierScope ?? {};
    const qScope = peer.qualifierScope ?? {};

    const pPeriod = normalizeScope(pScope.reportedPeriod);
    const qPeriod = normalizeScope(qScope.reportedPeriod);
    if (pPeriod && qPeriod && pPeriod !== qPeriod) {
      results.push({
        contradictionId: newId('gcon'),
        tenantScope: primaryClaim.tenantScope,
        primaryClaimId: primaryClaim.claimId,
        conflictingClaimId: peer.claimId,
        primaryEvidenceId: null,
        conflictingEvidenceId: null,
        contradictionType: 'NON_CONTRADICTION',
        isTrueContradiction: false,
        severity: 'none',
        resolutionHint: null,
        explanation: `Different reporting periods (${pScope.reportedPeriod} vs ${qScope.reportedPeriod}); not a contradiction.`,
        factorsConsidered: {differentiator: 'reported_period', primary: pPeriod, peer: qPeriod},
        status: 'explained_non_conflict',
        detectedAt: now,
        updatedAt: now,
      });
      continue;
    }

    const pGeo = normalizeScope(pScope.geographicScope);
    const qGeo = normalizeScope(qScope.geographicScope);
    if (pGeo && qGeo && pGeo !== qGeo) {
      results.push({
        contradictionId: newId('gcon'),
        tenantScope: primaryClaim.tenantScope,
        primaryClaimId: primaryClaim.claimId,
        conflictingClaimId: peer.claimId,
        primaryEvidenceId: null,
        conflictingEvidenceId: null,
        contradictionType: 'NON_CONTRADICTION',
        isTrueContradiction: false,
        severity: 'none',
        resolutionHint: null,
        explanation: `Different geographic scopes (${pScope.geographicScope} vs ${qScope.geographicScope}); not a contradiction.`,
        factorsConsidered: {differentiator: 'geographic_scope', primary: pGeo, peer: qGeo},
        status: 'explained_non_conflict',
        detectedAt: now,
        updatedAt: now,
      });
      continue;
    }

    const pDef = normalizeScope(pScope.definitionNote);
    const qDef = normalizeScope(qScope.definitionNote);
    if (pDef && qDef && pDef !== qDef) {
      results.push({
        contradictionId: newId('gcon'),
        tenantScope: primaryClaim.tenantScope,
        primaryClaimId: primaryClaim.claimId,
        conflictingClaimId: peer.claimId,
        primaryEvidenceId: null,
        conflictingEvidenceId: null,
        contradictionType: 'NON_CONTRADICTION',
        isTrueContradiction: false,
        severity: 'none',
        resolutionHint: null,
        explanation: `Different metric definitions (${pScope.definitionNote} vs ${qScope.definitionNote}); not a contradiction.`,
        factorsConsidered: {differentiator: 'definition_note', primary: pDef, peer: qDef},
        status: 'explained_non_conflict',
        detectedAt: now,
        updatedAt: now,
      });
      continue;
    }

    if (
      (pScope.isEstimate === true && qScope.isAudited === true) ||
      (pScope.isAudited === true && qScope.isEstimate === true)
    ) {
      results.push({
        contradictionId: newId('gcon'),
        tenantScope: primaryClaim.tenantScope,
        primaryClaimId: primaryClaim.claimId,
        conflictingClaimId: peer.claimId,
        primaryEvidenceId: null,
        conflictingEvidenceId: null,
        contradictionType: 'NON_CONTRADICTION',
        isTrueContradiction: false,
        severity: 'none',
        resolutionHint: 'Prefer audited figure for official reporting while retaining prior estimate.',
        explanation: 'Estimated/preliminary value compared against audited value; difference is expected and not a direct contradiction.',
        factorsConsidered: {differentiator: 'estimate_vs_audited'},
        status: 'explained_non_conflict',
        detectedAt: now,
        updatedAt: now,
      });
      continue;
    }

    // Check currency / unit differences for numeric literal claims
    if (primaryClaim.objectKind === 'literal' && peer.objectKind === 'literal') {
      const pCur = normalizeScope(primaryClaim.literalCurrency);
      const qCur = normalizeScope(peer.literalCurrency);
      if (pCur && qCur && pCur !== qCur) {
        results.push({
          contradictionId: newId('gcon'),
          tenantScope: primaryClaim.tenantScope,
          primaryClaimId: primaryClaim.claimId,
          conflictingClaimId: peer.claimId,
          primaryEvidenceId: null,
          conflictingEvidenceId: null,
          contradictionType: 'NON_CONTRADICTION',
          isTrueContradiction: false,
          severity: 'none',
          resolutionHint: 'Convert currencies using dated FX rates before comparing values.',
          explanation: `Values reported in different currencies (${primaryClaim.literalCurrency} vs ${peer.literalCurrency}); not a direct contradiction.`,
          factorsConsidered: {differentiator: 'currency', primary: pCur, peer: qCur},
          status: 'explained_non_conflict',
          detectedAt: now,
          updatedAt: now,
        });
        continue;
      }

      const pUnit = normUnit(primaryClaim.literalUnit);
      const qUnit = normUnit(peer.literalUnit);
      if (pUnit && qUnit && pUnit !== qUnit) {
        results.push({
          contradictionId: newId('gcon'),
          tenantScope: primaryClaim.tenantScope,
          primaryClaimId: primaryClaim.claimId,
          conflictingClaimId: peer.claimId,
          primaryEvidenceId: null,
          conflictingEvidenceId: null,
          contradictionType: 'NON_CONTRADICTION',
          isTrueContradiction: false,
          severity: 'none',
          resolutionHint: 'Normalize units before comparing numeric figures.',
          explanation: `Values reported in different units (${primaryClaim.literalUnit} vs ${peer.literalUnit}); not a direct contradiction.`,
          factorsConsidered: {differentiator: 'unit', primary: pUnit, peer: qUnit},
          status: 'explained_non_conflict',
          detectedAt: now,
          updatedAt: now,
        });
        continue;
      }

      // Check temporal window disjointness (historical vs current)
      const overlap = windowsOverlap(primaryClaim.validFrom, primaryClaim.validUntil, peer.validFrom, peer.validUntil);
      if (overlap === 'disjoint') {
        results.push({
          contradictionId: newId('gcon'),
          tenantScope: primaryClaim.tenantScope,
          primaryClaimId: primaryClaim.claimId,
          conflictingClaimId: peer.claimId,
          primaryEvidenceId: null,
          conflictingEvidenceId: null,
          contradictionType: 'NON_CONTRADICTION',
          isTrueContradiction: false,
          severity: 'none',
          resolutionHint: 'Both statements reflect valid observations in separate time periods.',
          explanation: 'Non-overlapping validity windows (historical vs current); not a contradiction.',
          factorsConsidered: {differentiator: 'disjoint_time_windows', primaryWindow: [primaryClaim.validFrom, primaryClaim.validUntil], peerWindow: [peer.validFrom, peer.validUntil]},
          status: 'explained_non_conflict',
          detectedAt: now,
          updatedAt: now,
        });
        continue;
      }

      // Numeric comparison
      if (
        primaryClaim.literalNumericValue !== null &&
        peer.literalNumericValue !== null
      ) {
        const a = primaryClaim.literalNumericValue;
        const b = peer.literalNumericValue;
        const denom = Math.max(Math.abs(a), Math.abs(b), 1e-9);
        const relDiff = Math.abs(a - b) / denom;
        if (relDiff > tolerance) {
          const isTemporal = overlap === 'overlap' && (Boolean(primaryClaim.validFrom) || Boolean(peer.validFrom));
          const severity: ContradictionSeverity =
            relDiff >= 0.25 ? 'high' : relDiff >= 0.08 ? 'medium' : 'low';
          results.push({
            contradictionId: newId('gcon'),
            tenantScope: primaryClaim.tenantScope,
            primaryClaimId: primaryClaim.claimId,
            conflictingClaimId: peer.claimId,
            primaryEvidenceId: supports[0]?.evidenceId ?? null,
            conflictingEvidenceId: null,
            contradictionType: isTemporal ? 'TEMPORAL' : 'NUMERIC',
            isTrueContradiction: true,
            severity,
            resolutionHint: 'Compare primary filings, audit status, and exact effective dates.',
            explanation: `Incompatible numeric values for ${primaryClaim.predicateKey}: ${a} vs ${b} (${(relDiff * 100).toFixed(1)}% difference).`,
            factorsConsidered: {
              primaryValue: a,
              peerValue: b,
              relativeDifference: Number(relDiff.toFixed(4)),
              tolerance,
              unit: pUnit,
              currency: pCur,
              overlap,
            },
            status: 'open',
            detectedAt: now,
            updatedAt: now,
          });
        }
        continue;
      }

      // Non-numeric literal disagreement (e.g., founded year strings, headquarters, CEO name)
      const pVal = (primaryClaim.literalValueText ?? '').trim().toLowerCase();
      const qVal = (peer.literalValueText ?? '').trim().toLowerCase();
      if (pVal && qVal && pVal !== qVal) {
        const isExclusive = DEFAULT_VERIFICATION_CONFIG.exclusiveSingleValuePredicates.includes(
          primaryClaim.predicateKey.toUpperCase()
        );
        if (isExclusive) {
          results.push({
            contradictionId: newId('gcon'),
            tenantScope: primaryClaim.tenantScope,
            primaryClaimId: primaryClaim.claimId,
            conflictingClaimId: peer.claimId,
            primaryEvidenceId: supports[0]?.evidenceId ?? null,
            conflictingEvidenceId: null,
            contradictionType: overlap === 'overlap' ? 'TEMPORAL' : 'DIRECT',
            isTrueContradiction: true,
            severity: 'high',
            resolutionHint: 'Check whether one statement is historical or from an unreliable source.',
            explanation: `Conflicting values for exclusive predicate ${primaryClaim.predicateKey}: "${primaryClaim.literalValueText}" vs "${peer.literalValueText}".`,
            factorsConsidered: {primaryValue: primaryClaim.literalValueText, peerValue: peer.literalValueText, overlap},
            status: 'open',
            detectedAt: now,
            updatedAt: now,
          });
        }
      }
    }

    // Entity-to-entity exclusive role conflict (e.g. two different CEOs overlapping in time)
    if (
      primaryClaim.objectKind === 'entity' &&
      peer.objectKind === 'entity' &&
      primaryClaim.objectEntityId &&
      peer.objectEntityId &&
      primaryClaim.objectEntityId !== peer.objectEntityId &&
      DEFAULT_VERIFICATION_CONFIG.exclusiveSingleValuePredicates.includes(
        primaryClaim.predicateKey.toUpperCase()
      )
    ) {
      const overlap = windowsOverlap(primaryClaim.validFrom, primaryClaim.validUntil, peer.validFrom, peer.validUntil);
      if (overlap === 'disjoint') {
        results.push({
          contradictionId: newId('gcon'),
          tenantScope: primaryClaim.tenantScope,
          primaryClaimId: primaryClaim.claimId,
          conflictingClaimId: peer.claimId,
          primaryEvidenceId: null,
          conflictingEvidenceId: null,
          contradictionType: 'NON_CONTRADICTION',
          isTrueContradiction: false,
          severity: 'none',
          resolutionHint: 'Sequential leadership or role change across non-overlapping dates.',
          explanation: `Different ${primaryClaim.predicateKey} entities hold non-overlapping validity windows; both may be correct.`,
          factorsConsidered: {differentiator: 'disjoint_time_windows', overlap},
          status: 'explained_non_conflict',
          detectedAt: now,
          updatedAt: now,
        });
      } else {
        results.push({
          contradictionId: newId('gcon'),
          tenantScope: primaryClaim.tenantScope,
          primaryClaimId: primaryClaim.claimId,
          conflictingClaimId: peer.claimId,
          primaryEvidenceId: supports[0]?.evidenceId ?? null,
          conflictingEvidenceId: null,
          contradictionType: 'TEMPORAL',
          isTrueContradiction: true,
          severity: 'high',
          resolutionHint: 'Confirm effective start/end dates to distinguish succession from genuine conflict.',
          explanation: `Overlapping or undated conflict on exclusive role/predicate ${primaryClaim.predicateKey}: "${primaryClaim.objectLabel}" vs "${peer.objectLabel}".`,
          factorsConsidered: {overlap, primaryObject: primaryClaim.objectLabel, peerObject: peer.objectLabel},
          status: 'open',
          detectedAt: now,
          updatedAt: now,
        });
      }
    }
  }

  return results;
}
