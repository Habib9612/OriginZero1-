/**
 * Estimated billing units and display cost — NOT actual provider expenditure.
 * Derived only from selected layer + failure flag. Safe to call from telemetry
 * without touching routing decisions.
 */
import type {RetrievalLayer} from '../types.ts';

export interface EstimatedRetrievalCost {
  /** Relative customer/billing units for this retrieval */
  costUnits: number;
  /** Display string aligned with existing tier pricing in routerEngine */
  estimatedCostPer1k: string;
}

const LAYER_COST: Record<RetrievalLayer, EstimatedRetrievalCost> = {
  ghost_cache: {costUnits: 0.05, estimatedCostPer1k: '$0.12'},
  ghost_revalidated: {costUnits: 0.08, estimatedCostPer1k: '$0.12'},
  lite_feed: {costUnits: 0.8, estimatedCostPer1k: '$0.12'},
  lite_http: {costUnits: 1.0, estimatedCostPer1k: '$0.28'},
  edge_feed_upgrade: {costUnits: 1.2, estimatedCostPer1k: '$0.28'},
  live_browser: {costUnits: 25, estimatedCostPer1k: '$2.40'},
};

export function estimateRetrievalCost(
  layer: string,
  failed: boolean
): EstimatedRetrievalCost {
  if (failed) {
    return {costUnits: 0, estimatedCostPer1k: '$0.00'};
  }
  const known = LAYER_COST[layer as RetrievalLayer];
  if (known) return known;
  return {costUnits: 1.0, estimatedCostPer1k: '$0.28'};
}
