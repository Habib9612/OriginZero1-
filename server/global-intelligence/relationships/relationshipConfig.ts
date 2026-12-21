/**
 * OriginZero GIE-04 — Configurable Acceptance Rules & Graph Query Budgets.
 *
 * Notice:
 * - `probabilityCalibrated` is strictly `false`; confidence dimensions
 *   (extraction, entity linking, evidence quality) are kept separate and are
 *   NOT claimed to be calibrated empirical probabilities.
 * - Weak single sources never auto-verify facts.
 * - Graph traversal is hard-bounded to prevent unbounded recursive queries.
 */
import type {RelationshipAcceptanceConfig, SourceReliabilityTier} from './types.ts';

export const DEFAULT_RELATIONSHIP_CONFIG: RelationshipAcceptanceConfig = {
  probabilityCalibrated: false,
  minExtractionConfidenceForAuto: 0.72,
  minEntityLinkingConfidenceForAuto: 0.80,
  minEvidenceQualityForAuto: 0.65,
  minIndependentSourcesForCorroborated: 2,
  weakSourceTiers: ['weak_unverified'],
  highImpactPredicateKeys: ['ACQUIRES', 'ACQUIRED_BY', 'CAUSES', 'REGULATED_BY', 'VULNERABLE_TO', 'SUPERSEDES', 'HOLDS_STAKE_IN', 'AUDITED_BY'],
  budgets: {
    maxDepth: 4,
    maxNodes: 150,
    maxRelationships: 300,
    queryTimeoutMs: 2500,
    defaultPageLimit: 50,
  },
};

export const RELIABILITY_TIER_SCORE: Record<SourceReliabilityTier, number> = {
  primary_regulatory: 0.96,
  peer_reviewed: 0.92,
  authoritative_api: 0.88,
  standard: 0.62,
  weak_unverified: 0.28,
};

export const HARD_GRAPH_LIMITS = {
  absoluteMaxDepth: 5,
  absoluteMaxNodes: 250,
  absoluteMaxRelationships: 500,
  absoluteMaxTimeoutMs: 5000,
  absoluteMaxPageLimit: 200,
} as const;

export function clampGraphBudget(req: {
  maxDepth?: number;
  maxNodes?: number;
  maxRelationships?: number;
  timeoutMs?: number;
}) {
  const d = DEFAULT_RELATIONSHIP_CONFIG.budgets;
  return {
    maxDepth: Math.min(HARD_GRAPH_LIMITS.absoluteMaxDepth, Math.max(1, Math.trunc(req.maxDepth ?? d.maxDepth))),
    maxNodes: Math.min(HARD_GRAPH_LIMITS.absoluteMaxNodes, Math.max(1, Math.trunc(req.maxNodes ?? d.maxNodes))),
    maxRelationships: Math.min(
      HARD_GRAPH_LIMITS.absoluteMaxRelationships,
      Math.max(1, Math.trunc(req.maxRelationships ?? d.maxRelationships))
    ),
    queryTimeoutMs: Math.min(
      HARD_GRAPH_LIMITS.absoluteMaxTimeoutMs,
      Math.max(50, Math.trunc(req.timeoutMs ?? d.queryTimeoutMs))
    ),
  };
}
