/**
 * OriginZero Reflex Core (ORC) — Verification-First Active Intelligence.
 *
 * Types for the closed-loop conductor. Pure data contracts; no I/O.
 * Integrates with GIE claim stats, metering, evaluation, and training gates.
 */

export type OrcGoal =
  | 'improve_verified_coverage'
  | 'reduce_contradictions'
  | 'emit_training_data'
  | 'improve_model_eval'
  | 'reduce_retrieval_cost'
  | 'balanced';

export type OrcActionType =
  | 'NOOP'
  | 'RETRIEVE_FOR_GAPS'
  | 'VERIFY_CLAIMS'
  | 'EMIT_CLAIM_BACKED_DATASET'
  | 'EVAL_MODEL'
  | 'DISTILL_OR_FINETUNE'
  | 'BLOCK_OR_REVIEW';

/** Snapshot of epistemic state for one tenant/domain (inputs to utility). */
export interface OrcEpistemicSnapshot {
  tenantId: string;
  domainKey: string | null;
  /** Weighted mass of VERIFIED + CORROBORATED claims (0+). */
  verifiedMass: number;
  /** Weighted mass of open contradictions (0+). */
  contradictionMass: number;
  /** Fraction 0–1 of claims/evidence blocked for training (rights/governance). */
  trainingRiskFraction: number;
  /** Recent retrieval + teacher + FT cost in abstract units (0+). */
  recentCostUnits: number;
  /** Last eval delta student vs base/teacher; null if unknown. */
  lastEvalDelta: number | null;
  /** Count of eligible claim-backed examples available to emit. */
  eligibleClaimBackedCount: number;
  /** Count of high-impact claims still unverified. */
  unverifiedHighImpactCount: number;
  /** Whether local or cloud FT path is configured and enabled. */
  finetuningAvailable: boolean;
  /** Whether distillation path is available. */
  distillationAvailable: boolean;
}

/** Tunable weights for epistemic utility (explicitly heuristics, not probabilities). */
export interface OrcUtilityWeights {
  alphaVerified: number;
  betaContradiction: number;
  gammaCost: number;
  deltaEval: number;
  epsilonRisk: number;
}

export const DEFAULT_ORC_WEIGHTS: Readonly<OrcUtilityWeights> = {
  alphaVerified: 1.0,
  betaContradiction: 1.2,
  gammaCost: 0.15,
  deltaEval: 0.8,
  epsilonRisk: 1.5,
};

export interface OrcUtilityBreakdown {
  /** Scalar utility U (higher is better). */
  u: number;
  termVerified: number;
  termContradiction: number;
  termCost: number;
  termEval: number;
  termRisk: number;
  formulaNote: string;
}

export interface OrcActionCandidate {
  action: OrcActionType;
  /** Expected delta-U if this action succeeds (heuristic). */
  expectedDeltaU: number;
  /** Hard constraints that blocked this action (empty = allowed). */
  blockedReasons: string[];
  rationale: string;
  /** Suggested parameters for downstream workers (opaque JSON-safe). */
  params: Record<string, unknown>;
}

export interface OrcCycleInput {
  goal: OrcGoal;
  snapshot: OrcEpistemicSnapshot;
  weights?: Partial<OrcUtilityWeights>;
  /** When true, never select DISTILL_OR_FINETUNE (dry-run safety). */
  dryRun?: boolean;
  /** Max actions to return ranked (default 5). */
  maxRecommendations?: number;
}

export interface OrcCycleResult {
  goal: OrcGoal;
  tenantId: string;
  domainKey: string | null;
  currentUtility: OrcUtilityBreakdown;
  /** Best allowed action (NOOP if nothing improves U safely). */
  selected: OrcActionCandidate;
  ranked: OrcActionCandidate[];
  dryRun: boolean;
  conductorVersion: string;
  computedAt: string;
}

export const ORC_CONDUCTOR_VERSION = 'orc-v1.0.0';
