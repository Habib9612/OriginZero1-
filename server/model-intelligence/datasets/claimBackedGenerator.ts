/**
 * Stable entrypoint — implementation lives in gieClaimBackedGenerator.ts
 * (avoids a corrupted placeholder blob on this path from an earlier push).
 */
export {
  CLAIM_BACKED_ELIGIBLE_STATUSES,
  generateClaimBackedExamples,
  isClaimTrainingEligible,
  qualityFromClaim,
  summarizeClaimBackedEligibility,
  type ClaimBackedExample,
  type ClaimBackedGenerateInput,
} from './gieClaimBackedGenerator.ts';
