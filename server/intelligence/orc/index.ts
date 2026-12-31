/**
 * OriginZero Reflex Core (ORC) — public exports.
 * Verification-first active intelligence conductor.
 */
export {runOrcCycle, isOrcEnabled} from './conductor.ts';
export {computeUtility, mergeWeights, relativeImprovement} from './utility.ts';
export {enumerateCandidates, isActionAllowed} from './policy.ts';
export {
  ORC_CONDUCTOR_VERSION,
  DEFAULT_ORC_WEIGHTS,
  type OrcGoal,
  type OrcActionType,
  type OrcEpistemicSnapshot,
  type OrcUtilityWeights,
  type OrcUtilityBreakdown,
  type OrcActionCandidate,
  type OrcCycleInput,
  type OrcCycleResult,
} from './types.ts';
export {buildOrcSnapshot, resolveTrainingCapabilities} from './snapshotBuilder.ts';
export {buildSnapshotFromGie, aggregateClaimsToSnapshotInput} from './gieSnapshotAdapter.ts';
