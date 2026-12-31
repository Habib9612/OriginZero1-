/**
 * Action catalog + hard constraint gates for ORC.
 * Fail-closed: blocked actions never selected.
 */

import type {OrcActionCandidate, OrcActionType, OrcCycleInput, OrcEpistemicSnapshot} from './types.ts';

function base(
  action: OrcActionType,
  expectedDeltaU: number,
  rationale: string,
  params: Record<string, unknown> = {},
  blockedReasons: string[] = []
): OrcActionCandidate {
  return {action, expectedDeltaU, rationale, params, blockedReasons};
}

/**
 * Enumerate candidates with heuristic expected ΔU and constraint checks.
 * Does not execute anything — pure recommendation.
 */
export function enumerateCandidates(input: OrcCycleInput, currentU: number): OrcActionCandidate[] {
  const s = input.snapshot;
  const goal = input.goal;
  const dryRun = input.dryRun !== false; // default true for safety
  const out: OrcActionCandidate[] = [];

  out.push(
    base('NOOP', 0, 'No change; hold current epistemic state', {reason: 'baseline'})
  );

  {
    const blocked: string[] = [];
    if (s.unverifiedHighImpactCount <= 0 && s.contradictionMass <= 0) {
      blocked.push('no_unverified_high_impact_or_contradictions');
    }
    const delta =
      0.35 * s.unverifiedHighImpactCount + 0.5 * s.contradictionMass - 0.05 * s.recentCostUnits;
    out.push(
      base(
        'VERIFY_CLAIMS',
        delta,
        'Run GIE verification on fresh/unverified high-impact claims',
        {domainKey: s.domainKey, priority: s.contradictionMass > 0 ? 'contradictions' : 'coverage'},
        blocked
      )
    );
  }

  {
    const blocked: string[] = [];
    const gapPressure = s.unverifiedHighImpactCount + (s.verifiedMass < 1 ? 2 : 0);
    if (gapPressure <= 0) blocked.push('no_retrieval_gaps_detected');
    const delta = 0.25 * gapPressure - 0.1 * s.recentCostUnits;
    out.push(
      base(
        'RETRIEVE_FOR_GAPS',
        delta,
        'Schedule retrieval for domains with low verified coverage',
        {domainKey: s.domainKey, preferLayer: s.recentCostUnits > 10 ? 'LITE' : 'EDGE'},
        blocked
      )
    );
  }

  {
    const blocked: string[] = [];
    if (s.eligibleClaimBackedCount <= 0) blocked.push('no_eligible_claim_backed_examples');
    if (s.trainingRiskFraction >= 0.85) blocked.push('training_risk_too_high');
    const goalBoost = goal === 'emit_training_data' || goal === 'improve_model_eval' ? 1.2 : 1;
    const delta = goalBoost * (0.15 * Math.min(50, s.eligibleClaimBackedCount)) - 0.8 * s.trainingRiskFraction;
    out.push(
      base(
        'EMIT_CLAIM_BACKED_DATASET',
        delta,
        'Emit claim-backed Q&A dataset from GIE-eligible claims only',
        {
          maxRecords: Math.min(200, Math.max(1, s.eligibleClaimBackedCount)),
          syntheticMode: 'claim_backed_qa',
          localTrainingCompatible: true,
        },
        blocked
      )
    );
  }

  {
    const blocked: string[] = [];
    const needsEval =
      goal === 'improve_model_eval' ||
      s.lastEvalDelta == null ||
      (typeof s.lastEvalDelta === 'number' && s.lastEvalDelta < 0);
    if (!needsEval) blocked.push('eval_already_known_non_negative');
    const delta = goal === 'improve_model_eval' ? 0.4 : s.lastEvalDelta == null ? 0.2 : 0.35;
    out.push(
      base(
        'EVAL_MODEL',
        needsEval ? delta : -0.01,
        'Run evaluation of candidate vs base/teacher to update Δ_eval',
        {domainKey: s.domainKey},
        blocked
      )
    );
  }

  {
    const blocked: string[] = [];
    if (dryRun) blocked.push('dry_run_disables_training_actions');
    if (!s.finetuningAvailable && !s.distillationAvailable) {
      blocked.push('no_finetune_or_distill_path_available');
    }
    if (s.eligibleClaimBackedCount < 10) blocked.push('insufficient_eligible_examples_min_10');
    if (s.trainingRiskFraction >= 0.5) blocked.push('training_risk_fraction_ge_0.5');
    if (s.contradictionMass > s.verifiedMass * 0.5 && s.contradictionMass > 1) {
      blocked.push('contradiction_mass_too_high_vs_verified');
    }
    const trainBoost = goal === 'improve_model_eval' ? 1.3 : 1;
    const delta =
      trainBoost * (0.05 * Math.min(100, s.eligibleClaimBackedCount) + (s.lastEvalDelta != null && s.lastEvalDelta < 0 ? 0.5 : 0)) -
      0.2 * s.recentCostUnits;
    out.push(
      base(
        'DISTILL_OR_FINETUNE',
        delta,
        'Enqueue local or cloud FT/distill only after dataset + risk gates pass',
        {
          preferLocal: s.finetuningAvailable,
          minRecords: 10,
          datasetMode: 'claim_backed_qa',
        },
        blocked
      )
    );
  }

  {
    const blocked: string[] = [];
    if (s.trainingRiskFraction < 0.4 && s.contradictionMass <= 0.5) {
      blocked.push('risk_and_contradictions_below_review_threshold');
    }
    const delta =
      0.6 * s.contradictionMass + 0.9 * s.trainingRiskFraction - 0.05 * s.verifiedMass;
    out.push(
      base(
        'BLOCK_OR_REVIEW',
        delta,
        'Route contested or rights-blocked material to human review; block training',
        {domainKey: s.domainKey},
        blocked
      )
    );
  }

  return out.map((c) => {
    let boost = 0;
    if (goal === 'reduce_contradictions' && (c.action === 'VERIFY_CLAIMS' || c.action === 'BLOCK_OR_REVIEW')) boost = 0.25;
    if (goal === 'emit_training_data' && c.action === 'EMIT_CLAIM_BACKED_DATASET') boost = 0.35;
    if (goal === 'improve_verified_coverage' && (c.action === 'VERIFY_CLAIMS' || c.action === 'RETRIEVE_FOR_GAPS')) boost = 0.25;
    if (goal === 'reduce_retrieval_cost' && c.action === 'NOOP') boost = 0.1;
    if (goal === 'improve_model_eval' && (c.action === 'EVAL_MODEL' || c.action === 'DISTILL_OR_FINETUNE')) boost = 0.2;
    return {...c, expectedDeltaU: c.expectedDeltaU + boost};
  });
}

export function isActionAllowed(c: OrcActionCandidate): boolean {
  return c.blockedReasons.length === 0;
}
