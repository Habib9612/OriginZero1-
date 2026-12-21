/**
 * OriginZero GIE-04 — Bounded, Cycle-Safe, Tenant-Scoped Graph Query Engine.
 *
 * Uses indexed adjacency lookups over SQLite/PostgreSQL (zero Neo4j/AGE/recursive SQL).
 * Hard guardrails:
 *  - Configurable & hard-clamped `maxDepth`, `maxNodes`, `maxRelationships`, `timeoutMs`
 *  - Cycle detection per path AND global visited expansion guard
 *  - Strict `tenant_scope` enforcement (private tenant graphs never leak)
 *  - Bi-temporal filtering (`asOf`, `windowStart`, `windowEnd`)
 *  - Batched evidence attachment (no N+1 database queries)
 */
import {clampGraphBudget} from './relationshipConfig.ts';
import type {RelationshipStore} from './relationshipStore.ts';
import type {
  GraphEdgeResult,
  GraphPathResult,
  GraphTraversalResult,
  RelationshipAssertionRecord,
  VerificationStatus,
} from './types.ts';

export interface GraphTraversalInput {
  tenantScope: string;
  includeGlobal?: boolean;
  rootEntityId: string;
  targetEntityId?: string;
  direction?: 'outgoing' | 'incoming' | 'both';
  predicateKeys?: string[];
  predicateUris?: string[];
  verificationStatuses?: VerificationStatus[];
  includeDeprecated?: boolean;
  asOf?: string;
  windowStart?: string;
  windowEnd?: string;
  includeEvidence?: boolean;
  maxDepth?: number;
  maxNodes?: number;
  maxRelationships?: number;
  timeoutMs?: number;
}

export function isAssertionValidForTemporalFilter(
  a: RelationshipAssertionRecord,
  filter: {asOf?: string; windowStart?: string; windowEnd?: string}
): boolean {
  const fromMs = a.validFrom ? Date.parse(a.validFrom) : null;
  const untilMs = a.validUntil ? Date.parse(a.validUntil) : null;

  if (filter.asOf) {
    const asOfMs = Date.parse(filter.asOf);
    if (!Number.isNaN(asOfMs)) {
      if (fromMs !== null && !Number.isNaN(fromMs) && asOfMs < fromMs) return false;
      if (untilMs !== null && !Number.isNaN(untilMs) && asOfMs > untilMs) return false;
    }
  }
  if (filter.windowStart) {
    const ws = Date.parse(filter.windowStart);
    if (!Number.isNaN(ws) && untilMs !== null && !Number.isNaN(untilMs) && untilMs < ws) {
      return false;
    }
  }
  if (filter.windowEnd) {
    const we = Date.parse(filter.windowEnd);
    if (!Number.isNaN(we) && fromMs !== null && !Number.isNaN(fromMs) && fromMs > we) {
      return false;
    }
  }
  return true;
}

export class GraphQueryEngine {
  private readonly store: RelationshipStore;

  constructor(store: RelationshipStore) {
    this.store = store;
  }

  async traverse(input: GraphTraversalInput): Promise<GraphTraversalResult> {
    const start = performance.now();
    const budget = clampGraphBudget({
      maxDepth: input.maxDepth,
      maxNodes: input.maxNodes,
      maxRelationships: input.maxRelationships,
      timeoutMs: input.timeoutMs,
    });
    const direction = input.direction ?? 'both';
    const includeGlobal = input.includeGlobal ?? true;

    const visitedNodes = new Set<string>([input.rootEntityId]);
    const collectedEdges = new Map<string, GraphEdgeResult>();
    const paths: GraphPathResult[] = [];
    let frontier: Array<{nodeId: string; pathNodes: string[]; pathEdges: GraphEdgeResult[]}> = [
      {nodeId: input.rootEntityId, pathNodes: [input.rootEntityId], pathEdges: []},
    ];

    let truncated = false;
    let truncationReason: string | null = null;
    let depthReached = 0;

    for (let depth = 1; depth <= budget.maxDepth; depth++) {
      if (frontier.length === 0) break;
      if (performance.now() - start > budget.queryTimeoutMs) {
        truncated = true;
        truncationReason = 'timeout_budget_exceeded';
        break;
      }

      const frontierNodeIds = Array.from(new Set(frontier.map((f) => f.nodeId)));
      const remainingEdgeBudget = budget.maxRelationships - collectedEdges.size;
      if (remainingEdgeBudget <= 0) {
        truncated = true;
        truncationReason = 'max_relationships_reached';
        break;
      }

      const batchAssertions = await this.store.getAdjacentAssertions({
        tenantScope: input.tenantScope,
        includeGlobal,
        entityIds: frontierNodeIds,
        direction,
        predicateKeys: input.predicateKeys,
        predicateUris: input.predicateUris,
        verificationStatuses: input.verificationStatuses,
        includeDeprecated: input.includeDeprecated,
        limit: Math.min(500, remainingEdgeBudget + 20),
      });

      const filtered = batchAssertions.filter((a) =>
        isAssertionValidForTemporalFilter(a, {
          asOf: input.asOf,
          windowStart: input.windowStart,
          windowEnd: input.windowEnd,
        })
      );

      // Index assertions by frontier node for O(1) expansion
      const byNode = new Map<string, GraphEdgeResult[]>();
      for (const a of filtered) {
        const attach = (anchorId: string, dir: 'outgoing' | 'incoming', neighborId: string) => {
          const edgeObj: GraphEdgeResult = {
            assertion: a,
            direction: dir,
            fromEntityId: anchorId,
            toEntityId: neighborId,
            evidenceCount: a.totalObservationCount,
          };
          const list = byNode.get(anchorId) ?? [];
          list.push(edgeObj);
          byNode.set(anchorId, list);
        };

        if ((direction === 'outgoing' || direction === 'both') && frontierNodeIds.includes(a.subjectEntityId)) {
          attach(a.subjectEntityId, 'outgoing', a.objectEntityId);
        }
        if ((direction === 'incoming' || direction === 'both') && frontierNodeIds.includes(a.objectEntityId)) {
          attach(a.objectEntityId, 'incoming', a.subjectEntityId);
        }
        // Symmetric assertions are traversable from either endpoint in outgoing direction
        if (a.isSymmetric && direction === 'outgoing' && frontierNodeIds.includes(a.objectEntityId)) {
          attach(a.objectEntityId, 'outgoing', a.subjectEntityId);
        }
      }

      const nextFrontier: typeof frontier = [];
      let expandedThisDepth = false;

      for (const item of frontier) {
        const edges = byNode.get(item.nodeId) ?? [];
        for (const edge of edges) {
          // Cycle protection within current path
          if (item.pathNodes.includes(edge.toEntityId)) continue;

          if (!collectedEdges.has(edge.assertion.assertionId)) {
            if (collectedEdges.size >= budget.maxRelationships) {
              truncated = true;
              truncationReason = 'max_relationships_reached';
              break;
            }
            collectedEdges.set(edge.assertion.assertionId, edge);
          }

          const newPathNodes = [...item.pathNodes, edge.toEntityId];
          const newPathEdges = [...item.pathEdges, edge];
          expandedThisDepth = true;

          if (input.targetEntityId && edge.toEntityId === input.targetEntityId) {
            paths.push({nodes: newPathNodes, edges: newPathEdges, depth});
          } else if (!input.targetEntityId && depth <= budget.maxDepth && paths.length < budget.maxRelationships) {
            paths.push({nodes: newPathNodes, edges: newPathEdges, depth});
          }

          if (!visitedNodes.has(edge.toEntityId)) {
            if (visitedNodes.size >= budget.maxNodes) {
              truncated = true;
              truncationReason = 'max_nodes_reached';
              continue;
            }
            visitedNodes.add(edge.toEntityId);
            nextFrontier.push({
              nodeId: edge.toEntityId,
              pathNodes: newPathNodes,
              pathEdges: newPathEdges,
            });
          }
        }
        if (truncated && truncationReason === 'max_relationships_reached') break;
      }

      if (expandedThisDepth) depthReached = depth;
      frontier = nextFrontier;
      if (truncated) break;
    }

    const edgeList = Array.from(collectedEdges.values());

    // Batched evidence hydration (zero N+1 queries)
    if (input.includeEvidence && edgeList.length > 0) {
      const evMap = await this.store.listEvidenceForAssertions(
        input.tenantScope,
        edgeList.map((e) => e.assertion.assertionId),
        includeGlobal
      );
      for (const edge of edgeList) {
        const ev = evMap.get(edge.assertion.assertionId) ?? [];
        edge.evidence = ev;
        edge.evidenceCount = ev.length;
      }
      for (const p of paths) {
        for (const pe of p.edges) {
          const ev = evMap.get(pe.assertion.assertionId) ?? [];
          pe.evidence = ev;
          pe.evidenceCount = ev.length;
        }
      }
    }

    return {
      rootEntityId: input.rootEntityId,
      visitedNodes: Array.from(visitedNodes),
      edges: edgeList,
      paths,
      truncated,
      truncationReason,
      depthReached,
      latencyMs: Number((performance.now() - start).toFixed(3)),
    };
  }
}
