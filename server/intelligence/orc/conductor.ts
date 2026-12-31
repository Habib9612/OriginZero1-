/**
 * ORC conductor — one cycle: score utility → enumerate actions → select best allowed.
 * Pure function; no DB, no network. Safe default: dryRun=true.
 */

import {enumerateCandidates, isActionAllowed} from './policy.ts';
import {
  ORC_CONDUCTOR_VERSION,
  type OrcActionCandidate,
  type OrcCycleInput,
  type OrcCycleResult,
} from './types.ts';
import {computeUtility} from './utility.ts';

function rankCandidates(candidates: OrcActionCandidate[]): OrcActionCandidate[] {
  return [...candidates].sort((a, b) => {
    const aOk = isActionAllowed(a) ? 1 : 0;
    const bOk = isActionAllowed(b) ? 1 : 0;
    if (aOk !== bOk) return bOk - aOk;
    return b.expectedDeltaU - a.expectedDeltaU;
  });
}

/**
 * Run one ORC cycle. Never mutates platform state.
 * Callers may enqueue `selected.action` only when ORIGINZERO_ORC_ENABLED and policy allows.
 */
export function runOrcCycle(input: OrcCycleInput): OrcCycleResult {
  const dryRun = input.dryRun !== false;
  const maxRec = Math.max(1, Math.min(12, Math.floor(input.maxRecommendations ?? 5)));

  const currentUtility = computeUtility(input.snapshot, input.weights);
  const candidates = enumerateCandidates({...input, dryRun}, currentUtility.u);
  const ranked = rankCandidates(candidates);
  const allowed = ranked.filter(isActionAllowed);
  const improving = allowed.filter((c) => c.action !== 'NOOP' && c.expectedDeltaU > 1e-9);
  const selected =
    improving[0] ??
    allowed.find((c) => c.action === 'NOOP') ??
    ranked[0];

  return {
    goal: input.goal,
    tenantId: input.snapshot.tenantId,
    domainKey: input.snapshot.domainKey,
    currentUtility,
    selected,
    ranked: ranked.slice(0, maxRec),
    dryRun,
    conductorVersion: ORC_CONDUCTOR_VERSION,
    computedAt: new Date().toISOString(),
  };
}

/**
 * Feature gate helper — ORC is off unless explicit truthy env.
 * Does not import server/config/env.ts (avoids coupling / load order issues).
 */
export function isOrcEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.ORIGINZERO_ORC_ENABLED || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}
