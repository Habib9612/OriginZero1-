/**
 * ORC conductor unit tests — pure logic, no DB/network.
 * Runnable via vitest in-repo or the standalone node harness.
 */
import {describe, expect, it} from 'vitest';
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
    expect(high.u).toBeGreaterThan(low.u);
  });

  it('decreases when contradiction mass rises', () => {
    const low = computeUtility(snap({contradictionMass: 0}));
    const high = computeUtility(snap({contradictionMass: 5}));
    expect(high.u).toBeLessThan(low.u);
  });

  it('penalizes training risk', () => {
    const safe = computeUtility(snap({trainingRiskFraction: 0}));
    const risky = computeUtility(snap({trainingRiskFraction: 0.9}));
    expect(risky.u).toBeLessThan(safe.u);
  });
});

describe('ORC conductor', () => {
  it('defaults to dryRun and never selects DISTILL_OR_FINETUNE when dryRun', () => {
    const result = runOrcCycle({goal: 'improve_model_eval', snapshot: snap()});
    expect(result.dryRun).toBe(true);
    expect(result.selected.action).not.toBe('DISTILL_OR_FINETUNE');
    const distill = result.ranked.find((r) => r.action === 'DISTILL_OR_FINETUNE');
    expect(distill?.blockedReasons).toContain('dry_run_disables_training_actions');
  });

  it('prefers EMIT_CLAIM_BACKED_DATASET when goal is emit_training_data and eligibility ok', () => {
    const result = runOrcCycle({
      goal: 'emit_training_data',
      snapshot: snap({eligibleClaimBackedCount: 40, trainingRiskFraction: 0.05}),
      dryRun: true,
    });
    expect(result.selected.action).toBe('EMIT_CLAIM_BACKED_DATASET');
    expect(result.selected.params.localTrainingCompatible).toBe(true);
  });

  it('blocks emit when no eligible claims', () => {
    const result = runOrcCycle({
      goal: 'emit_training_data',
      snapshot: snap({eligibleClaimBackedCount: 0}),
    });
    const emit = result.ranked.find((r) => r.action === 'EMIT_CLAIM_BACKED_DATASET');
    expect(emit?.blockedReasons).toContain('no_eligible_claim_backed_examples');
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
    expect(['VERIFY_CLAIMS', 'BLOCK_OR_REVIEW', 'RETRIEVE_FOR_GAPS']).toContain(result.selected.action);
  });

  it('can select DISTILL_OR_FINETUNE only when dryRun=false and gates pass', () => {
    const blocked = runOrcCycle({
      goal: 'improve_model_eval',
      snapshot: snap({eligibleClaimBackedCount: 50, trainingRiskFraction: 0.1, contradictionMass: 0}),
      dryRun: true,
    });
    expect(blocked.selected.action).not.toBe('DISTILL_OR_FINETUNE');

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
    expect(distill?.blockedReasons).toEqual([]);
  });

  it('NOOP when healthy and low pressure', () => {
    const result = runOrcCycle({
      goal: 'balanced',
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
    expect(result.selected.action).toBe('NOOP');
    const evalAction = result.ranked.find((r) => r.action === 'EVAL_MODEL');
    expect(evalAction?.blockedReasons).toContain('eval_already_known_non_negative');
  });

  it('isOrcEnabled defaults false', () => {
    expect(isOrcEnabled({})).toBe(false);
    expect(isOrcEnabled({ORIGINZERO_ORC_ENABLED: 'true'})).toBe(true);
    expect(isOrcEnabled({ORIGINZERO_ORC_ENABLED: 'false'})).toBe(false);
  });

  it('returns conductor version and utility breakdown', () => {
    const result = runOrcCycle({goal: 'balanced', snapshot: snap()});
    expect(result.conductorVersion).toMatch(/^orc-v/);
    expect(result.currentUtility.formulaNote).toContain('uncalibrated');
    expect(result.ranked.length).toBeGreaterThan(0);
  });
});
