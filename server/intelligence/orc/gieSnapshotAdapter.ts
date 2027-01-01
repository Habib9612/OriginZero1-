/**
 * Build OrcEpistemicSnapshot from live GIE verification data.
 * Fail-soft: empty/missing GIE → zero masses (never invent pressure).
 */
import type {VerificationService} from '../../global-intelligence/verification/verificationService.ts';
import type {GieActor} from '../../global-intelligence/types.ts';
import {
  isClaimTrainingEligible,
  summarizeClaimBackedEligibility,
} from '../../model-intelligence/datasets/gieClaimBackedGenerator.ts';
import type {ClaimEvidenceRecord, ClaimRecord} from '../../global-intelligence/verification/types.ts';
import {buildOrcSnapshot, resolveTrainingCapabilities, type OrcSnapshotSourceInput} from './snapshotBuilder.ts';
import type {OrcEpistemicSnapshot} from './types.ts';

const CLAIM_SCAN_LIMIT = 200;

function impactWeight(level: string | undefined): number {
  switch ((level || '').toLowerCase()) {
    case 'critical':
      return 3;
    case 'high':
      return 2;
    case 'standard':
      return 1;
    case 'low':
      return 0.5;
    default:
      return 1;
  }
}

export interface BuildGieSnapshotOptions {
  verificationService: VerificationService;
  actor: GieActor;
  domainKey?: string | null;
  overrides?: Partial<OrcSnapshotSourceInput>;
}

export async function buildSnapshotFromGie(options: BuildGieSnapshotOptions): Promise<OrcEpistemicSnapshot> {
  const {verificationService, actor} = options;
  const caps = resolveTrainingCapabilities();

  let claims: ClaimRecord[] = [];
  try {
    claims = await verificationService.listClaims(actor, {limit: CLAIM_SCAN_LIMIT});
  } catch {
    claims = [];
  }

  let contradictions: Awaited<ReturnType<VerificationService['listContradictions']>> = [];
  try {
    contradictions = await verificationService.listContradictions(actor, true, 100);
  } catch {
    contradictions = [];
  }

  const evidenceByClaimId = new Map<string, ClaimEvidenceRecord[]>();
  const EVIDENCE_BATCH_SIZE = 10;
  for (let i = 0; i < claims.length; i += EVIDENCE_BATCH_SIZE) {
    const batch = claims.slice(i, i + EVIDENCE_BATCH_SIZE);
    await Promise.all(
      batch.map(async (c) => {
        try {
          const detail = await verificationService.getClaimDetail(c.claimId, actor);
          const ev = [
            ...(detail.supportingEvidence ?? []),
            ...(detail.contradictingEvidence ?? []),
          ];
          evidenceByClaimId.set(c.claimId, ev);
        } catch {
          evidenceByClaimId.set(c.claimId, []);
        }
      })
    );
  }

  let verifiedMass = 0;
  let unverifiedHighImpactCount = 0;
  let blockedTraining = 0;

  for (const c of claims) {
    const w = impactWeight(c.impactLevel);
    const status = c.verificationStatus;
    if (status === 'VERIFIED' || status === 'CORROBORATED') {
      verifiedMass += w;
    } else if (status === 'SUPPORTED') {
      verifiedMass += w * 0.6;
    } else if (
      status === 'UNASSESSED' ||
      status === 'INSUFFICIENT_EVIDENCE' ||
      status === 'HUMAN_REVIEW_REQUIRED' ||
      status === 'CONTESTED'
    ) {
      if (w >= 2) unverifiedHighImpactCount += 1;
    }

    const ev = evidenceByClaimId.get(c.claimId) ?? [];
    if (ev.length > 0 && !isClaimTrainingEligible(c, ev)) {
      blockedTraining += 1;
    }
  }

  let contradictionMass = 0;
  for (const x of contradictions) {
    contradictionMass += impactWeight((x as {impactLevel?: string}).impactLevel) * 1.5;
  }

  const eligibility = summarizeClaimBackedEligibility(claims, evidenceByClaimId);
  const trainingRiskFraction =
    claims.length === 0 ? 0 : Math.min(1, blockedTraining / Math.max(1, claims.length));

  return buildOrcSnapshot({
    tenantId: actor.tenantId,
    domainKey: options.domainKey ?? null,
    verifiedMass,
    contradictionMass,
    trainingRiskFraction,
    recentCostUnits: options.overrides?.recentCostUnits ?? 0,
    lastEvalDelta: options.overrides?.lastEvalDelta ?? null,
    eligibleClaimBackedCount: eligibility.eligible,
    unverifiedHighImpactCount,
    finetuningAvailable: options.overrides?.finetuningAvailable ?? caps.finetuningAvailable,
    distillationAvailable: options.overrides?.distillationAvailable ?? caps.distillationAvailable,
  });
}

export function aggregateClaimsToSnapshotInput(
  tenantId: string,
  claims: ClaimRecord[],
  evidenceByClaimId: Map<string, ClaimEvidenceRecord[]>,
  contradictionCount = 0
): OrcSnapshotSourceInput {
  let verifiedMass = 0;
  let unverifiedHighImpactCount = 0;
  let blockedTraining = 0;
  for (const c of claims) {
    const w = impactWeight(c.impactLevel);
    if (c.verificationStatus === 'VERIFIED' || c.verificationStatus === 'CORROBORATED') verifiedMass += w;
    else if (c.verificationStatus === 'SUPPORTED') verifiedMass += w * 0.6;
    else if (
      (c.verificationStatus === 'UNASSESSED' ||
        c.verificationStatus === 'INSUFFICIENT_EVIDENCE' ||
        c.verificationStatus === 'HUMAN_REVIEW_REQUIRED' ||
        c.verificationStatus === 'CONTESTED') &&
      w >= 2
    ) {
      unverifiedHighImpactCount += 1;
    }
    const ev = evidenceByClaimId.get(c.claimId) ?? [];
    if (ev.length > 0 && !isClaimTrainingEligible(c, ev)) blockedTraining += 1;
  }
  const eligibility = summarizeClaimBackedEligibility(claims, evidenceByClaimId);
  return {
    tenantId,
    verifiedMass,
    contradictionMass: contradictionCount * 1.5,
    trainingRiskFraction: claims.length === 0 ? 0 : blockedTraining / claims.length,
    eligibleClaimBackedCount: eligibility.eligible,
    unverifiedHighImpactCount,
  };
}
