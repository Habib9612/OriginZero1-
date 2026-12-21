/**
 * OriginZero GIE-05 — Knowledge Freshness Evaluator.
 *
 * Applies configurable freshness policies by claim category / predicate and
 * distinguishes:
 * - CURRENT_RECENTLY_VERIFIED
 * - CURRENT_STALE_VERIFICATION
 * - HISTORICAL (closed validUntil, still preserved — never auto-deleted)
 * - EXPIRED (past policy expiration window without re-verification)
 * - UNKNOWN_FRESHNESS (missing usable timestamps)
 */
import {DEFAULT_FRESHNESS_POLICIES, resolveFreshnessPolicyKey} from '../verification/config.ts';
import type {FreshnessEvaluation, FreshnessPolicy} from '../verification/types.ts';

const MS_PER_DAY = 86_400_000;

function parseMs(ts?: string | null): number | null {
  if (!ts) return null;
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? null : ms;
}

export function evaluateFreshness(params: {
  claimCategory: string;
  predicateKey: string;
  validFrom?: string | null;
  validUntil?: string | null;
  lastVerifiedAt?: string | null;
  lastObservedAt?: string | null;
  publishedAt?: string | null;
  temporalSnapshotCapturedAt?: string | null;
  now?: string;
  customPolicies?: Record<string, FreshnessPolicy>;
}): FreshnessEvaluation {
  const nowMs = parseMs(params.now) ?? Date.now();
  const policies = {...DEFAULT_FRESHNESS_POLICIES, ...(params.customPolicies ?? {})};
  const policyKey = resolveFreshnessPolicyKey(params.claimCategory, params.predicateKey);
  const policy = policies[policyKey] ?? DEFAULT_FRESHNESS_POLICIES.general;

  const validFromMs = parseMs(params.validFrom);
  const validUntilMs = parseMs(params.validUntil);
  const verifiedMs = parseMs(params.lastVerifiedAt);
  const observedMs =
    parseMs(params.temporalSnapshotCapturedAt) ??
    parseMs(params.lastObservedAt) ??
    parseMs(params.publishedAt);

  const ageSinceVerifiedDays =
    verifiedMs !== null ? Number(Math.max(0, (nowMs - verifiedMs) / MS_PER_DAY).toFixed(2)) : null;
  const ageSinceObservedDays =
    observedMs !== null ? Number(Math.max(0, (nowMs - observedMs) / MS_PER_DAY).toFixed(2)) : null;

  const temporalUncertainty =
    (Boolean(params.validFrom) && validFromMs === null) ||
    (Boolean(params.validUntil) && validUntilMs === null) ||
    (validFromMs !== null && validUntilMs !== null && validFromMs > validUntilMs) ||
    (verifiedMs === null && observedMs === null);

  // 1) Explicit validity window closed in the past -> HISTORICAL (valid for its period, not current)
  if (validUntilMs !== null && validUntilMs < nowMs) {
    return {
      status: 'HISTORICAL',
      policyKey: policy.policyKey,
      ageSinceVerifiedDays,
      ageSinceObservedDays,
      isExpired: false,
      isHistorical: true,
      temporalUncertainty,
      explanation: `Claim validity ended on ${params.validUntil}; preserved as historical record (policy: ${policy.label}).`,
    };
  }

  // 2) No usable timestamps -> UNKNOWN_FRESHNESS
  if (verifiedMs === null && observedMs === null) {
    return {
      status: 'UNKNOWN_FRESHNESS',
      policyKey: policy.policyKey,
      ageSinceVerifiedDays: null,
      ageSinceObservedDays: null,
      isExpired: false,
      isHistorical: false,
      temporalUncertainty: true,
      explanation: `No usable observation or verification timestamp available (policy: ${policy.label}).`,
    };
  }

  const effectiveAge = ageSinceVerifiedDays ?? ageSinceObservedDays ?? 0;

  // 3) Policy expiration threshold exceeded (for mutable/volatile facts)
  if (policy.expirationDays !== null && effectiveAge > policy.expirationDays) {
    return {
      status: 'EXPIRED',
      policyKey: policy.policyKey,
      ageSinceVerifiedDays,
      ageSinceObservedDays,
      isExpired: true,
      isHistorical: policy.historicallyStable,
      temporalUncertainty,
      explanation: `Claim age (${effectiveAge}d) exceeds ${policy.label} expiration threshold (${policy.expirationDays}d); re-verification required.`,
    };
  }

  // 4) Recently verified within policy window
  if (ageSinceVerifiedDays !== null && ageSinceVerifiedDays <= policy.recentVerificationDays) {
    return {
      status: 'CURRENT_RECENTLY_VERIFIED',
      policyKey: policy.policyKey,
      ageSinceVerifiedDays,
      ageSinceObservedDays,
      isExpired: false,
      isHistorical: false,
      temporalUncertainty,
      explanation: `Verified ${ageSinceVerifiedDays}d ago, within ${policy.label} window (${policy.recentVerificationDays}d).`,
    };
  }

  // 5) Current, not yet expired, but not recently verified
  return {
    status: 'CURRENT_STALE_VERIFICATION',
    policyKey: policy.policyKey,
    ageSinceVerifiedDays,
    ageSinceObservedDays,
    isExpired: false,
    isHistorical: false,
    temporalUncertainty,
    explanation: `Claim is not expired but lacks verification within ${policy.label} window (${policy.recentVerificationDays}d). Age=${effectiveAge}d.`,
  };
}
