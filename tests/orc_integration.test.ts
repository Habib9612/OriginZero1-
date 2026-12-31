/**
 * ORC integration unit tests — snapshot builder + cycle contract (no HTTP server).
 */
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {buildOrcSnapshot, resolveTrainingCapabilities} from '../server/intelligence/orc/snapshotBuilder.ts';
import {runOrcCycle} from '../server/intelligence/orc/index.ts';

describe('ORC snapshot builder', () => {
  it('defaults missing fields safely', () => {
    const s = buildOrcSnapshot({tenantId: 't1'});
    assert.equal(s.tenantId, 't1');
    assert.equal(s.verifiedMass, 0);
    assert.equal(s.eligibleClaimBackedCount, 0);
    assert.equal(s.finetuningAvailable, false);
  });

  it('clamps risk to 0..1', () => {
    assert.equal(buildOrcSnapshot({tenantId: 't', trainingRiskFraction: 2}).trainingRiskFraction, 1);
    assert.equal(buildOrcSnapshot({tenantId: 't', trainingRiskFraction: -1}).trainingRiskFraction, 0);
  });
});

describe('ORC training capabilities', () => {
  it('reads FT and distill flags', () => {
    const caps = resolveTrainingCapabilities({
      ORIGINZERO_FINETUNING_ENABLED: 'true',
      ORIGINZERO_DISTILLATION_ENABLED: 'false',
    });
    assert.equal(caps.finetuningAvailable, true);
    assert.equal(caps.distillationAvailable, false);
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
    assert.equal(result.selected.action, 'EMIT_CLAIM_BACKED_DATASET');
    assert.equal(result.selected.params.localTrainingCompatible, true);
  });
});
