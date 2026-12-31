/**
 * Build an OrcEpistemicSnapshot from optional live stats.
 * Pure / fail-soft: missing fields default to safe zeros (no training pressure invented).
 */

import type {OrcEpistemicSnapshot} from './types.ts';

export interface OrcSnapshotSourceInput {
  tenantId: string;
  domainKey?: string | null;
  verifiedMass?: number;
  contradictionMass?: number;
  trainingRiskFraction?: number;
  recentCostUnits?: number;
  lastEvalDelta?: number | null;
  eligibleClaimBackedCount?: number;
  unverifiedHighImpactCount?: number;
  finetuningAvailable?: boolean;
  distillationAvailable?: boolean;
}

function num(n: unknown, fallback = 0): number {
  const v = typeof n === 'number' ? n : Number(n);
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Normalize caller-provided stats into a snapshot.
 * Does not hit the database — callers aggregate GIE/metering/eval first.
 */
export function buildOrcSnapshot(input: OrcSnapshotSourceInput): OrcEpistemicSnapshot {
  const risk = Math.min(1, Math.max(0, num(input.trainingRiskFraction, 0)));
  return {
    tenantId: String(input.tenantId || '').trim() || 'unknown',
    domainKey: input.domainKey ?? null,
    verifiedMass: Math.max(0, num(input.verifiedMass, 0)),
    contradictionMass: Math.max(0, num(input.contradictionMass, 0)),
    trainingRiskFraction: risk,
    recentCostUnits: Math.max(0, num(input.recentCostUnits, 0)),
    lastEvalDelta:
      input.lastEvalDelta === undefined || input.lastEvalDelta === null
        ? null
        : num(input.lastEvalDelta, 0),
    eligibleClaimBackedCount: Math.max(0, Math.floor(num(input.eligibleClaimBackedCount, 0))),
    unverifiedHighImpactCount: Math.max(0, Math.floor(num(input.unverifiedHighImpactCount, 0))),
    finetuningAvailable: Boolean(input.finetuningAvailable),
    distillationAvailable: Boolean(input.distillationAvailable),
  };
}

/**
 * Environment-derived capability flags for FT/distill availability.
 * Read-only; does not enable ORC itself.
 */
export function resolveTrainingCapabilities(env: NodeJS.ProcessEnv = process.env): {
  finetuningAvailable: boolean;
  distillationAvailable: boolean;
} {
  const truthy = (k: string) => {
    const v = (env[k] || '').trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'yes' || v === 'on';
  };
  return {
    finetuningAvailable: truthy('ORIGINZERO_FINETUNING_ENABLED') || truthy('LLAMAFACTORY_ENABLED'),
    distillationAvailable: truthy('ORIGINZERO_DISTILLATION_ENABLED'),
  };
}
