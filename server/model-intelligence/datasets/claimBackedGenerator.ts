/**
 * OriginZero Model Intelligence — Claim-Backed Q&A Generator (GIE ↔ Training Studio).
 *
 * Converts verified GIE claims + evidence into training records using ontology-aware
 * templates. Pure TypeScript, no network, no LLM required.
 *
 * Scientific constraints (fail-closed):
 * 1. Only VERIFIED | CORROBORATED | SUPPORTED claims are eligible.
 * 2. Evidence must not declare aiTrainingEligible === false.
 * 3. Contradiction severity heavily penalizes quality.
 * 4. External IDs are deterministic SHA-256 fingerprints (reproducible splits).
 * 5. Confidence components are treated as uncalibrated heuristics (never probabilities).
 *
 * Quality score maps ClaimConfidenceComponents → QualityScores (0–100):
 *   overall ≈ 100 * clamp01(
 *     0.25·extraction + 0.15·entityRes + 0.20·sourceQuality
 *   + 0.15·directness + 0.15·corroboration + 0.10·temporal
 *   − 0.50·contradictionSeverity
 *   )
 */

import crypto from 'node:crypto';
import type {
  ClaimEvidenceRecord,
  ClaimRecord,
  ClaimVerificationStatus,
} from '../../global-intelligence/verification/types.ts';
import type {DatasetSourceLineage, QualityScores, SyntheticMode} from './types.ts';

export const CLAIM_BACKED_ELIGIBLE_STATUSES: readonly ClaimVerificationStatus[] = [
  'VERIFIED',
  'CORROBORATED',
  'SUPPORTED',
] as const;

export interface ClaimBackedExample {
  externalId: string;
  prompt: string;
  completion: string;
  context: string | null;
  sourceMetadata: DatasetSourceLineage;
  qualityScores: QualityScores;
  claimId: string;
  verificationStatus: ClaimVerificationStatus;
}

export interface ClaimBackedGenerateInput {
  tenantId: string;
  claims: ClaimRecord[];
  evidenceByClaimId: Map<string, ClaimEvidenceRecord[]>;
  /** Max examples to emit (1–200). */
  maxRecords?: number;
  /** Optional ontology domain label for system-style framing. */
  domainLabel?: string | null;
  spaceId?: string | null;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function clamp100(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function isTrainingEligibleEvidence(evidence: ClaimEvidenceRecord[]): boolean {
  if (evidence.length === 0) return false;
  for (const e of evidence) {
    if (e.sourceRights?.aiTrainingEligible === false) return false;
    if (e.sourceRights?.commercialReuseAllowed === false && e.sourceRights?.aiTrainingEligible !== true) {
      return false;
    }
  }
  return evidence.some((e) => e.polarity === 'supports' && e.exactQuote.trim().length > 0);
}

export function isClaimTrainingEligible(claim: ClaimRecord, evidence: ClaimEvidenceRecord[]): boolean {
  if (!CLAIM_BACKED_ELIGIBLE_STATUSES.includes(claim.verificationStatus)) return false;
  if (claim.reviewStatus === 'rejected') return false;
  if (claim.freshnessStatus === 'EXPIRED') return false;
  return isTrainingEligibleEvidence(evidence);
}

/**
 * Map uncalibrated GIE confidence components into Training Studio QualityScores.
 * formulaNote from GIE is preserved in explanation[]; never treat scores as probabilities.
 */
export function qualityFromClaim(
  claim: ClaimRecord,
  evidence: ClaimEvidenceRecord[]
): QualityScores {
  const c = claim.confidence;
  const extraction = clamp01(c.extractionConfidence);
  const entityRes = clamp01(c.entityResolutionConfidence);
  const sourceQ = clamp01(c.sourceQualityAssessment);
  const direct = clamp01(c.evidenceDirectness);
  const corr = clamp01(c.corroborationQuality);
  const temporal = clamp01(c.temporalConsistency);
  const contra = clamp01(c.contradictionSeverity);

  const overall01 = clamp01(
    0.25 * extraction +
      0.15 * entityRes +
      0.2 * sourceQ +
      0.15 * direct +
      0.15 * corr +
      0.1 * temporal -
      0.5 * contra
  );

  const supporting = evidence.filter((e) => e.polarity === 'supports').length;
  const evidenceCoverage = clamp100((supporting / Math.max(1, evidence.length)) * 100 * (0.5 + 0.5 * corr));

  const explanation = [
    `GIE status=${claim.verificationStatus}; freshness=${claim.freshnessStatus}`,
    `Heuristic overall=${clamp100(overall01 * 100)} (uncalibrated; ${c.formulaNote || 'weighted components'})`,
    `Evidence: ${supporting} supporting / ${evidence.length} total`,
    ...c.limitations.slice(0, 3),
  ];

  return {
    completeness: clamp100((claim.normalizedStatement ? 80 : 40) + extraction * 20),
    accuracy: clamp100(overall01 * 100),
    evidenceCoverage,
    diversity: clamp100(55 + (claim.claimType === 'entity_to_entity' ? 15 : 5)),
    duplicationPenalty: 0,
    governanceCompliance: claim.reviewStatus === 'approved' || claim.verificationStatus === 'VERIFIED' ? 95 : 80,
    freshness: claim.freshnessStatus === 'CURRENT_RECENTLY_VERIFIED' ? 95 : claim.freshnessStatus === 'CURRENT_STALE_VERIFICATION' ? 70 : 45,
    overallScore: clamp100(overall01 * 100),
    explanation,
  };
}

function buildPrompt(claim: ClaimRecord, domainLabel?: string | null): string {
  const domain = domainLabel?.trim();
  const subject = claim.subjectLabel.trim();
  const predicate = claim.predicateKey.replace(/_/g, ' ').toLowerCase();

  if (claim.claimType === 'entity_to_value') {
    return domain
      ? `In the domain of ${domain}, what is known about ${subject} regarding "${predicate}"?`
      : `What is the verified value of ${subject} for "${predicate}"?`;
  }
  return domain
    ? `In the domain of ${domain}, how is ${subject} related via "${predicate}"?`
    : `What is the verified relationship of ${subject} (${predicate})?`;
}

function buildCompletion(claim: ClaimRecord): string {
  if (claim.normalizedStatement?.trim()) return claim.normalizedStatement.trim();
  if (claim.originalWording?.trim()) return claim.originalWording.trim();
  const object =
    claim.objectKind === 'literal'
      ? [claim.literalValueText, claim.literalNumericValue != null ? String(claim.literalNumericValue) : null, claim.literalUnit, claim.literalCurrency]
          .filter(Boolean)
          .join(' ')
      : (claim.objectLabel ?? '').trim();
  return `${claim.subjectLabel} ${claim.predicateKey.replace(/_/g, ' ').toLowerCase()} ${object}`.trim();
}

function buildContext(claim: ClaimRecord, evidence: ClaimEvidenceRecord[]): string | null {
  const quotes = evidence
    .filter((e) => e.polarity === 'supports' && e.exactQuote.trim())
    .slice(0, 3)
    .map((e) => `"${e.exactQuote.trim()}"`)
    .join('\n');
  if (!quotes) return null;
  const scope = claim.qualifierScope?.geographicScope || claim.qualifierScope?.reportedPeriod;
  return scope ? `Evidence:\n${quotes}\nScope: ${scope}` : `Evidence:\n${quotes}`;
}

/**
 * Deterministic claim → training examples. Stable ordering by claimId.
 */
export function generateClaimBackedExamples(input: ClaimBackedGenerateInput): ClaimBackedExample[] {
  const maxRecords = Math.max(1, Math.min(200, Math.floor(input.maxRecords ?? 50)));
  const spaceId = input.spaceId?.trim() || 'gie_claims';
  const ordered = [...input.claims].sort((a, b) => a.claimId.localeCompare(b.claimId));
  const out: ClaimBackedExample[] = [];

  for (const claim of ordered) {
    if (out.length >= maxRecords) break;
    const evidence = input.evidenceByClaimId.get(claim.claimId) ?? [];
    if (!isClaimTrainingEligible(claim, evidence)) continue;

    const prompt = buildPrompt(claim, input.domainLabel);
    const completion = buildCompletion(claim);
    if (!prompt || !completion) continue;

    const context = buildContext(claim, evidence);
    const qualityScores = qualityFromClaim(claim, evidence);
    const fingerprint = sha256Hex(
      `${input.tenantId}|${claim.claimId}|${claim.verificationStatus}|${prompt}|${completion}`
    );
    const externalId = `claim_${claim.claimId.slice(0, 12)}_${fingerprint.slice(0, 10)}`;

    const sourceMetadata: DatasetSourceLineage = {
      artifactId: `gie_claim_${claim.claimId}`,
      artifactVersionId: claim.ontologyVersionId || claim.latestAssessmentId || claim.claimId,
      spaceId,
      blockIds: [],
      chunkIds: [],
      governanceState: 'INCLUDED',
      isRedacted: false,
      isTrainingBlocked: false,
      sourceFilename: `gie:${claim.predicateKey}`,
      sourceUrl: evidence.find((e) => e.sourceRights?.sourceUrl)?.sourceRights?.sourceUrl ?? null,
      sourceFactId: claim.claimId,
      contentHash: fingerprint,
      sourceLicense: evidence.find((e) => e.sourceRights?.licenceId)?.sourceRights?.licenceId ?? null,
      licenseSource: evidence.some((e) => e.sourceRights?.licenceId) ? 'declared' : 'unknown',
      syntheticMode: 'claim_backed_qa' as SyntheticMode,
      syntheticEngine: 'originzero-gie-claim-backed-v1',
    };

    out.push({
      externalId,
      prompt,
      completion,
      context,
      sourceMetadata,
      qualityScores,
      claimId: claim.claimId,
      verificationStatus: claim.verificationStatus,
    });
  }

  return out;
}

export function summarizeClaimBackedEligibility(
  claims: ClaimRecord[],
  evidenceByClaimId: Map<string, ClaimEvidenceRecord[]>
): {eligible: number; blocked: number; byStatus: Record<string, number>} {
  const byStatus: Record<string, number> = {};
  let eligible = 0;
  let blocked = 0;
  for (const c of claims) {
    byStatus[c.verificationStatus] = (byStatus[c.verificationStatus] ?? 0) + 1;
    const ev = evidenceByClaimId.get(c.claimId) ?? [];
    if (isClaimTrainingEligible(c, ev)) eligible += 1;
    else blocked += 1;
  }
  return {eligible, blocked, byStatus};
}
