/**
 * OriginZero GIE-05 — Constrained Deterministic Evidence-Based Reasoning Engine.
 *
 * Security & Epistemic Guarantees:
 * - Read-only, deterministic rule evaluation ONLY.
 * - Zero autonomous tool execution, zero secret access, zero permission bypass,
 *   zero external system mutation.
 * - NEVER overwrites source claims or source relationships.
 * - Strictly distinguishes `logical_derivation`, `probabilistic_inference`, and
 *   `unverified_hypothesis` from `direct_observation`.
 * - Every derived conclusion carries full provenance: inputClaimIds,
 *   inputRelationshipIds, ruleId, ruleVersion, ontologyVersionId, derivedAt,
 *   assumptions, confidence breakdown (`probabilityCalibrated: false`), and limitations.
 */
import crypto from 'node:crypto';
import type {RelationshipAssertionRecord} from '../relationships/types.ts';
import type {ClaimConfidenceComponents, ClaimRecord, ReasoningDerivationRecord} from '../verification/types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function clamp01(n: number): number {
  return Number(Math.max(0.05, Math.min(0.95, n)).toFixed(4));
}

export interface ReasoningRuleSpec {
  ruleId: string;
  version: string;
  epistemicKind: 'logical_derivation' | 'probabilistic_inference' | 'unverified_hypothesis';
  description: string;
}

export const REGISTERED_REASONING_RULES: Record<string, ReasoningRuleSpec> = {
  supply_chain_tier_relevance: {
    ruleId: 'supply_chain_tier_relevance',
    version: '1.0.0',
    epistemicKind: 'probabilistic_inference',
    description:
      'If A MANUFACTURES B and B PART_OF or USES C (reversed: C USES B), infer A MAY_SUPPLY_COMPONENT_FOR C.',
  },
  corporate_indirect_ownership: {
    ruleId: 'corporate_indirect_ownership',
    version: '1.0.0',
    epistemicKind: 'logical_derivation',
    description: 'If A OWNS B and B OWNS C, derive A INDIRECTLY_OWNS C (preserving both premise links).',
  },
  inverse_relationship_derivation: {
    ruleId: 'inverse_relationship_derivation',
    version: '1.0.0',
    epistemicKind: 'logical_derivation',
    description:
      'Derive explicit inverse predicate (ACQUIRES<->ACQUIRED_BY, FOUNDED<->FOUNDED_BY, SUPPLIES<->SUPPLIED_BY).',
  },
  symmetric_compatibility: {
    ruleId: 'symmetric_compatibility',
    version: '1.0.0',
    epistemicKind: 'logical_derivation',
    description: 'If A COMPATIBLE_WITH B, derive symmetric B COMPATIBLE_WITH A.',
  },
};

const INVERSE_MAP: Record<string, string> = {
  ACQUIRES: 'ACQUIRED_BY',
  ACQUIRED_BY: 'ACQUIRES',
  FOUNDED: 'FOUNDED_BY',
  FOUNDED_BY: 'FOUNDED',
  SUPPLIES: 'SUPPLIED_BY',
  SUPPLIED_BY: 'SUPPLIES',
};

function derivedConfidence(
  inputs: ClaimConfidenceComponents[],
  discountFactor: number,
  limitation: string
): ClaimConfidenceComponents {
  const minOr = (fn: (c: ClaimConfidenceComponents) => number) =>
    inputs.length > 0 ? clamp01(Math.min(...inputs.map(fn)) * discountFactor) : 0.3;

  const extractionConfidence = minOr((c) => c.extractionConfidence);
  const entityResolutionConfidence = minOr((c) => c.entityResolutionConfidence);
  const sourceQualityAssessment = minOr((c) => c.sourceQualityAssessment);
  const evidenceDirectness = clamp01(minOr((c) => c.evidenceDirectness) * 0.65); // always discounted vs direct fact
  const corroborationQuality = minOr((c) => c.corroborationQuality);
  const temporalConsistency = minOr((c) => c.temporalConsistency);
  const contradictionSeverity =
    inputs.length > 0 ? Math.max(...inputs.map((c) => c.contradictionSeverity)) : 0;
  const overall = clamp01(
    (0.30 * sourceQualityAssessment +
      0.20 * evidenceDirectness +
      0.15 * extractionConfidence +
      0.15 * entityResolutionConfidence +
      0.20 * corroborationQuality -
      0.45 * contradictionSeverity) *
      (0.7 + 0.3 * temporalConsistency)
  );

  return {
    extractionConfidence,
    entityResolutionConfidence,
    sourceQualityAssessment,
    evidenceDirectness,
    corroborationQuality,
    temporalConsistency,
    contradictionSeverity,
    overallVerificationScore: overall,
    probabilityCalibrated: false,
    formulaNote: 'Conservative weakest-premise composition discounted for derived inference.',
    limitations: [
      limitation,
      'Derived conclusion MUST NOT overwrite or masquerade as a directly observed fact.',
      'Heuristic score is NOT empirically calibrated.',
    ],
  };
}

function relationConfidenceProxy(r: RelationshipAssertionRecord): ClaimConfidenceComponents {
  return {
    extractionConfidence: r.extractionConfidence,
    entityResolutionConfidence: r.entityLinkingConfidence,
    sourceQualityAssessment: r.evidenceQuality,
    evidenceDirectness: r.assertionKind === 'direct' ? 0.85 : 0.45,
    corroborationQuality: r.independentCorroborationCount >= 2 ? 0.8 : 0.45,
    temporalConsistency: r.validUntil && Date.parse(r.validUntil) < Date.now() ? 0.5 : 0.85,
    contradictionSeverity: r.contradictionCount > 0 ? 0.75 : 0,
    overallVerificationScore: clamp01(r.evidenceQuality * 0.7),
    probabilityCalibrated: false,
    formulaNote: 'Adapted from GIE-04 relationship assertion signals.',
    limitations: ['Adapted from GIE-04 edge signals; not calibrated.'],
  };
}

export interface RunReasoningInput {
  tenantScope: string;
  ruleIds?: string[];
  claims: ClaimRecord[];
  relationships?: RelationshipAssertionRecord[];
  ontologyVersionId: string;
  maxDerivations?: number;
  derivedBy?: string;
}

export interface RunReasoningResult {
  derivations: ReasoningDerivationRecord[];
  rejectedRules: string[];
}

export function runDeterministicReasoning(input: RunReasoningInput): RunReasoningResult {
  const now = new Date().toISOString();
  const maxOut = Math.min(50, Math.max(1, input.maxDerivations ?? 25));
  const requestedRules =
    input.ruleIds && input.ruleIds.length > 0 ? input.ruleIds : Object.keys(REGISTERED_REASONING_RULES);

  const rejectedRules: string[] = [];
  const activeRules = new Set<string>();
  for (const r of requestedRules) {
    if (REGISTERED_REASONING_RULES[r]) activeRules.add(r);
    else rejectedRules.push(r);
  }

  // Only allow non-rejected, non-contradicted premises to feed derivations
  const usableClaims = input.claims.filter(
    (c) =>
      c.verificationStatus !== 'REJECTED' &&
      c.verificationStatus !== 'CONTRADICTED' &&
      c.verificationStatus !== 'INSUFFICIENT_EVIDENCE'
  );
  const usableRels = (input.relationships ?? []).filter(
    (r) => r.verificationStatus !== 'deprecated' && r.verificationStatus !== 'contested'
  );

  // Build unified premise edges
  type PremiseEdge = {
    sourceClaimId: string | null;
    sourceRelId: string | null;
    subjectEntityId: string;
    subjectLabel: string;
    predicateKey: string;
    objectEntityId: string;
    objectLabel: string;
    confidence: ClaimConfidenceComponents;
    ontologyVersionId: string;
  };

  const edges: PremiseEdge[] = [];
  for (const c of usableClaims) {
    if (c.claimType === 'entity_to_entity' && c.subjectEntityId && c.objectEntityId) {
      edges.push({
        sourceClaimId: c.claimId,
        sourceRelId: c.sourceRelationshipId,
        subjectEntityId: c.subjectEntityId,
        subjectLabel: c.subjectLabel,
        predicateKey: c.predicateKey.toUpperCase(),
        objectEntityId: c.objectEntityId,
        objectLabel: c.objectLabel ?? c.objectEntityId,
        confidence: c.confidence,
        ontologyVersionId: c.ontologyVersionId,
      });
    }
  }
  for (const r of usableRels) {
    edges.push({
      sourceClaimId: null,
      sourceRelId: r.assertionId,
      subjectEntityId: r.subjectEntityId,
      subjectLabel: r.subjectEntityId,
      predicateKey: r.predicateKey.toUpperCase(),
      objectEntityId: r.objectEntityId,
      objectLabel: r.objectEntityId,
      confidence: relationConfidenceProxy(r),
      ontologyVersionId: r.ontologyVersionId,
    });
  }

  const seenDerivationKey = new Set<string>();
  const derivations: ReasoningDerivationRecord[] = [];
  const push = (d: ReasoningDerivationRecord) => {
    if (derivations.length >= maxOut) return;
    const k = `${d.ruleId}|${d.subjectEntityId}|${d.predicateKey}|${d.objectEntityId}|${[...d.inputClaimIds, ...d.inputRelationshipIds].sort().join(',')}`;
    if (seenDerivationKey.has(k)) return;
    seenDerivationKey.add(k);
    derivations.push(d);
  };

  // Rule 1: supply_chain_tier_relevance
  if (activeRules.has('supply_chain_tier_relevance')) {
    const rule = REGISTERED_REASONING_RULES.supply_chain_tier_relevance;
    const manufacturers = edges.filter((e) => e.predicateKey === 'MANUFACTURES' || e.predicateKey === 'PRODUCES');
    for (const m of manufacturers) {
      for (const e2 of edges) {
        const partOfMatch = e2.predicateKey === 'PART_OF' && e2.subjectEntityId === m.objectEntityId;
        const usesMatch = e2.predicateKey === 'USES' && e2.objectEntityId === m.objectEntityId;
        if (!partOfMatch && !usesMatch) continue;

        const targetId = partOfMatch ? e2.objectEntityId : e2.subjectEntityId;
        const targetLabel = partOfMatch ? e2.objectLabel : e2.subjectLabel;
        if (targetId === m.subjectEntityId) continue;

        push({
          derivationId: newId('gdrv'),
          tenantScope: input.tenantScope,
          outputClaimId: null,
          ruleId: rule.ruleId,
          ruleVersion: rule.version,
          epistemicKind: rule.epistemicKind,
          subjectEntityId: m.subjectEntityId,
          predicateKey: 'MAY_SUPPLY_COMPONENT_FOR',
          objectEntityId: targetId,
          objectLiteral: null,
          conclusionText: `${m.subjectLabel} may be a relevant manufacturer/supplier for ${targetLabel} via component ${m.objectLabel}.`,
          inputClaimIds: [m.sourceClaimId, e2.sourceClaimId].filter((x): x is string => Boolean(x)),
          inputRelationshipIds: [m.sourceRelId, e2.sourceRelId].filter((x): x is string => Boolean(x)),
          ontologyVersionId: input.ontologyVersionId,
          assumptions: [
            `Assumes component "${m.objectLabel}" is actively used in "${targetLabel}" during the same period.`,
            'Does not prove a direct commercial contract between manufacturer and final product owner.',
          ],
          confidence: derivedConfidence(
            [m.confidence, e2.confidence],
            0.78,
            'Two-hop supply-chain relevance is an inference and requires direct confirmation.'
          ),
          limitations: [
            'Indirect supply-chain link; component could be sourced from alternate manufacturers.',
            'Check temporal overlap of both premises before treating as current.',
          ],
          probabilityCalibrated: false,
          derivedBy: input.derivedBy ?? 'gie05:deterministic_reasoner',
          derivedAt: now,
        });
      }
    }
  }

  // Rule 2: corporate_indirect_ownership
  if (activeRules.has('corporate_indirect_ownership')) {
    const rule = REGISTERED_REASONING_RULES.corporate_indirect_ownership;
    const owns = edges.filter((e) => e.predicateKey === 'OWNS');
    for (const o1 of owns) {
      for (const o2 of owns) {
        if (o1.objectEntityId !== o2.subjectEntityId) continue;
        if (o1.subjectEntityId === o2.objectEntityId) continue;
        push({
          derivationId: newId('gdrv'),
          tenantScope: input.tenantScope,
          outputClaimId: null,
          ruleId: rule.ruleId,
          ruleVersion: rule.version,
          epistemicKind: rule.epistemicKind,
          subjectEntityId: o1.subjectEntityId,
          predicateKey: 'INDIRECTLY_OWNS',
          objectEntityId: o2.objectEntityId,
          objectLiteral: null,
          conclusionText: `${o1.subjectLabel} indirectly owns ${o2.objectLabel} through ${o1.objectLabel}.`,
          inputClaimIds: [o1.sourceClaimId, o2.sourceClaimId].filter((x): x is string => Boolean(x)),
          inputRelationshipIds: [o1.sourceRelId, o2.sourceRelId].filter((x): x is string => Boolean(x)),
          ontologyVersionId: input.ontologyVersionId,
          assumptions: ['Assumes ownership stakes are concurrent and controlling.'],
          confidence: derivedConfidence(
            [o1.confidence, o2.confidence],
            0.88,
            'Transitive ownership does not imply 100% beneficial ownership without stake percentages.'
          ),
          limitations: ['Minority stakes or holding structures may limit actual control.'],
          probabilityCalibrated: false,
          derivedBy: input.derivedBy ?? 'gie05:deterministic_reasoner',
          derivedAt: now,
        });
      }
    }
  }

  // Rule 3: inverse_relationship_derivation
  if (activeRules.has('inverse_relationship_derivation')) {
    const rule = REGISTERED_REASONING_RULES.inverse_relationship_derivation;
    for (const e of edges) {
      const inv = INVERSE_MAP[e.predicateKey];
      if (!inv) continue;
      push({
        derivationId: newId('gdrv'),
        tenantScope: input.tenantScope,
        outputClaimId: null,
        ruleId: rule.ruleId,
        ruleVersion: rule.version,
        epistemicKind: rule.epistemicKind,
        subjectEntityId: e.objectEntityId,
        predicateKey: inv,
        objectEntityId: e.subjectEntityId,
        objectLiteral: null,
        conclusionText: `${e.objectLabel} ${inv} ${e.subjectLabel} (logical inverse of ${e.predicateKey}).`,
        inputClaimIds: e.sourceClaimId ? [e.sourceClaimId] : [],
        inputRelationshipIds: e.sourceRelId ? [e.sourceRelId] : [],
        ontologyVersionId: input.ontologyVersionId,
        assumptions: [`Assumes ${inv} is strictly the inverse of ${e.predicateKey} in ontology ${input.ontologyVersionId}.`],
        confidence: derivedConfidence(
          [e.confidence],
          0.95,
          'Logical inverse inherits uncertainty and contradictions of its premise.'
        ),
        limitations: ['If the premise claim is contested or outdated, this inverse is equally affected.'],
        probabilityCalibrated: false,
        derivedBy: input.derivedBy ?? 'gie05:deterministic_reasoner',
        derivedAt: now,
      });
    }
  }

  // Rule 4: symmetric_compatibility
  if (activeRules.has('symmetric_compatibility')) {
    const rule = REGISTERED_REASONING_RULES.symmetric_compatibility;
    for (const e of edges) {
      if (e.predicateKey !== 'COMPATIBLE_WITH') continue;
      push({
        derivationId: newId('gdrv'),
        tenantScope: input.tenantScope,
        outputClaimId: null,
        ruleId: rule.ruleId,
        ruleVersion: rule.version,
        epistemicKind: rule.epistemicKind,
        subjectEntityId: e.objectEntityId,
        predicateKey: 'COMPATIBLE_WITH',
        objectEntityId: e.subjectEntityId,
        objectLiteral: null,
        conclusionText: `${e.objectLabel} is compatible with ${e.subjectLabel} (symmetry of COMPATIBLE_WITH).`,
        inputClaimIds: e.sourceClaimId ? [e.sourceClaimId] : [],
        inputRelationshipIds: e.sourceRelId ? [e.sourceRelId] : [],
        ontologyVersionId: input.ontologyVersionId,
        assumptions: ['Assumes compatibility is bidirectional under identical version/standard conditions.'],
        confidence: derivedConfidence(
          [e.confidence],
          0.94,
          'Symmetric derivation inherits premise limitations.'
        ),
        limitations: ['Some vendor specs define asymmetric backward compatibility.'],
        probabilityCalibrated: false,
        derivedBy: input.derivedBy ?? 'gie05:deterministic_reasoner',
        derivedAt: now,
      });
    }
  }

  return {derivations, rejectedRules};
}
