/**
 * Epistemic utility for ORC.
 *
 * U = α·V − β·C − γ·$ + δ·Δ_eval − ε·R
 *
 * All component scores are uncalibrated heuristics. Never treat U as a probability.
 */

import {
  DEFAULT_ORC_WEIGHTS,
  type OrcEpistemicSnapshot,
  type OrcUtilityBreakdown,
  type OrcUtilityWeights,
} from './types.ts';

function finite(n: number, fallback = 0): number {
  return Number.isFinite(n) ? n : fallback;
}

export function mergeWeights(partial?: Partial<OrcUtilityWeights>): OrcUtilityWeights {
  return {
    ...DEFAULT_ORC_WEIGHTS,
    ...(partial ?? {}),
  };
}

/**
 * Compute epistemic utility from a snapshot.
 * V, C, cost, risk are non-negative; eval delta may be negative.
 */
export function computeUtility(
  snapshot: OrcEpistemicSnapshot,
  weights?: Partial<OrcUtilityWeights>
): OrcUtilityBreakdown {
  const w = mergeWeights(weights);
  const V = Math.max(0, finite(snapshot.verifiedMass));
  const C = Math.max(0, finite(snapshot.contradictionMass));
  const cost = Math.max(0, finite(snapshot.recentCostUnits));
  const R = Math.min(1, Math.max(0, finite(snapshot.trainingRiskFraction)));
  const evalDelta = snapshot.lastEvalDelta == null ? 0 : finite(snapshot.lastEvalDelta);

  const termVerified = w.alphaVerified * V;
  const termContradiction = w.betaContradiction * C;
  const termCost = w.gammaCost * cost;
  const termEval = w.deltaEval * evalDelta;
  const termRisk = w.epsilonRisk * R;

  const u = termVerified - termContradiction - termCost + termEval - termRisk;

  return {
    u,
    termVerified,
    termContradiction,
    termCost,
    termEval,
    termRisk,
    formulaNote:
      'U = α·V − β·C − γ·$ + δ·Δ_eval − ε·R (uncalibrated heuristics; not probabilities)',
  };
}

/** Soft normalize for ranking when scales differ across tenants. */
export function relativeImprovement(currentU: number, expectedU: number): number {
  const denom = Math.max(1, Math.abs(currentU));
  return (expectedU - currentU) / denom;
}
