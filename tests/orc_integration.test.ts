/**
 * ORC integration unit tests — snapshot builder + cycle contract (no HTTP server).
 */
import {describe, expect, it} from 'vitest';
import {buildOrcSnapshot, resolveTrainingCapabilities} from '../server/intelligence/orc/snapshotBuilder.ts';
import {runOrcCycle} from '../server/intelligence/orc/index.ts';

describe('ORC snapshot builder', () => {
  it('defaults missing fields safely', () => {
    const s = buildOrcSnapshot({tenantId: 't1'});
    expect(s.tenantId).toBe('t1');
    expect(s.verifiedMass).toBe(0);
    expect(s.eligibleClaimBackedCount).toBe(0);
    expect(s.finetuningAvailable).toBe(false);
  });

  it('clamps risk to 0..1', () => {
    expect(buildOrcSnapshot({tenantId: 't', trainingRiskFraction: 2}).trainingRiskFraction).toBe(1);
    expect(buildOrcSnapshot({tenantId: 't', trainingRiskFraction: -1}).trainingRiskFraction).toBe(0);
  });
});

describe('ORC training capabilities', () => {
  it('reads FT and distill flags', () => {
    const caps = resolveTrainingCapabilities({
      ORIGINZERO_FINETUNING_ENABLED: 'true',
      ORIGINZERO_DISTILLATION_ENABLED: 'false',
    });
    expect(caps.finetuningAvailable).toBe(true);
    expect(caps.distillationAvailable).toBe(false);
  });
});

describe('ORC integrated cycle for local training path', () => {
  it('recommends claim-backed dataset with localTrainingCompatible', () => {
    const snapshot = buildOrcSnapshot({
      tenantId: 't1',
      domainKey: 'robotics',
      verifiedMass: 12,
      eligibleClaimBackedCount: 30,
      trainingRiskFraction: 0.05,
      finetuningAvailable: true,
      distillationAvailable: false,
      unverifiedHighImpactCount: 1,
    });
    const result = runOrcCycle({goal: 'emit_training_data', snapshot, dryRun: true});
    expect(result.selected.action).toBe('EMIT_CLAIM_BACKED_DATASET');
    expect(result.selected.params.localTrainingCompatible).toBe(true);
  });
});
