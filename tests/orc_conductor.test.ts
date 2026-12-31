/**
 * ORC conductor unit tests — pure logic, no DB/network.
 * Runnable via npm test (node --test).
 */
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {
  computeUtility,
  isOrcEnabled,
  runOrcCycle,
  type OrcEpistemicSnapshot,
} from '../server/intelligence/orc/index.ts';

function snap(over: Partial<OrcEpistemicSnapshot> = {}): OrcEpistemicSnapshot {
  return {
    tenantId: 'tenant_test',
    domainKey: 'tech',
    verifiedMass: 10,
    contradictionMass: 0.2,
    trainingRiskFraction: 0.1,
    recentCostUnits: 2,
    lastEvalDelta: 0.05,
    eligibleClaimBackedCount: 25,
    unverifiedHighImpactCount: 3,
    finetuningAvailable: true,
    distillationAvailable: true,
    ...over,
  };
}

describe('ORC utility', () => {
  it('increases when verified mass rises', () => {
    const low = computeUtility(snap({verifiedMass: 1}));
    const high = computeUtility(snap({verifiedMass: 20}));
    assert.ok(high.u > low.u);
  });

  it('decreases when contradiction mass rises', () => {
    const low = computeUtility(snap({contradictionMass: 0}));
    const high = computeUtility(snap({contradictionMass: 5}));
    assert.ok(high.u < low.u);
  });

  it('penalizes training risk', () => {
    const safe = computeUtility(snap({trainingRiskFraction: 0}));
    const risky = computeUtility(snap({trainingRiskFraction: 0.9}));
    assert.ok(risky.u < safe.u);
  });
});

describe('ORC conductor', () => {
  it('defaults to dryRun and never selects DISTILL_OR_FINETUNE when dryRun', () => {
    const result = runOrcCycle({goal: 'improve_model_eval', snapshot: snap(), maxRecommendations: 10});
    assert.equal(result.dryRun, true);
    assert.notEqual(result.selected.action, 'DISTILL_OR_FINETUNE');
    const distill = result.ranked.find((r) => r.action === 'DISTILL_OR_FINETUNE');
    assert.ok(distill?.blockedReasons.includes('dry_run_disables_training_actions'));
  });

  it('prefers EMIT_CLAIM_BACKED_DATASET when goal is emit_training_data and eligibility ok', () => {
    const result = runOrcCycle({
      goal: 'emit_training_data',
      snapshot: snap({eligibleClaimBackedCount: 40, trainingRiskFraction: 0.05}),
      dryRun: true,
    });
    assert.equal(result.selected.action, 'EMIT_CLAIM_BACKED_DATASET');
    assert.equal(result.selected.params.localTrainingCompatible, true);
  });

  it('blocks emit when no eligible claims', () => {
    const result = runOrcCycle({
      goal: 'emit_training_data',
      snapshot: snap({eligibleClaimBackedCount: 0}),
    });
    const emit = result.ranked.find((r) => r.action === 'EMIT_CLAIM_BACKED_DATASET');
    assert.ok(emit?.blockedReasons.includes('no_eligible_claim_backed_examples'));
  });

  it('selects VERIFY or BLOCK when contradictions dominate', () => {
    const result = runOrcCycle({
      goal: 'reduce_contradictions',
      snapshot: snap({
        contradictionMass: 8,
        verifiedMass: 2,
        trainingRiskFraction: 0.6,
        unverifiedHighImpactCount: 5,
      }),
    });
    assert.ok(
      ['VERIFY_CLAIMS', 'BLOCK_OR_REVIEW', 'RETRIEVE_FOR_GAPS'].includes(result.selected.action)
    );
  });

  it('can select DISTILL_OR_FINETUNE only when dryRun=false and gates pass', () => {
    const blocked = runOrcCycle({
      goal: 'improve_model_eval',
      snapshot: snap({eligibleClaimBackedCount: 50, trainingRiskFraction: 0.1, contradictionMass: 0}),
      dryRun: true,
    });
    assert.notEqual(blocked.selected.action, 'DISTILL_OR_FINETUNE');

    const open = runOrcCycle({
      goal: 'improve_model_eval',
      snapshot: snap({
        eligibleClaimBackedCount: 50,
        trainingRiskFraction: 0.1,
        contradictionMass: 0,
        recentCostUnits: 1,
        lastEvalDelta: -0.2,
      }),
      dryRun: false,
    });
    const distill = open.ranked.find((r) => r.action === 'DISTILL_OR_FINETUNE');
    assert.deepEqual(distill?.blockedReasons, []);
  });

  it('NOOP when healthy and low pressure', () => {
    const result = runOrcCycle({
      goal: 'balanced',
      maxRecommendations: 10,
      snapshot: snap({
        verifiedMass: 50,
        contradictionMass: 0,
        unverifiedHighImpactCount: 0,
        eligibleClaimBackedCount: 0,
        trainingRiskFraction: 0,
        recentCostUnits: 0,
        lastEvalDelta: 0.1,
      }),
    });
    assert.equal(result.selected.action, 'NOOP');
    const evalAction = result.ranked.find((r) => r.action === 'EVAL_MODEL');
    assert.ok(evalAction?.blockedReasons.includes('eval_already_known_non_negative'));
  });

  it('isOrcEnabled defaults false', () => {
    assert.equal(isOrcEnabled({}), false);
    assert.equal(isOrcEnabled({ORIGINZERO_ORC_ENABLED: 'true'}), true);
    assert.equal(isOrcEnabled({ORIGINZERO_ORC_ENABLED: 'false'}), false);
  });

  it('returns conductor version and utility breakdown', () => {
    const result = runOrcCycle({goal: 'balanced', snapshot: snap()});
    assert.match(result.conductorVersion, /^orc-v/);
    assert.ok(result.currentUtility.formulaNote.includes('uncalibrated'));
    assert.ok(result.ranked.length > 0);
  });
});
