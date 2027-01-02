/**
 * OriginZero GIE-06 — Ontology Alignment Engine.
 *
 * Computes explainable candidate alignments between a customer (L3) ontology
 * version and its parent chain (L2 domain + L1 core). Nothing is ever applied
 * automatically: human org-admin approval writes accepted alignments into a
 * new published version of the customer ontology's `externalAlignments` array.
 */
import crypto from 'node:crypto';
import {jaroWinklerSimilarity} from '../entity-resolution/lexicalSimilarity.ts';
import {normalizeEntityName} from '../entity-resolution/normalization.ts';
import type {OntologyService} from '../ontologyService.ts';
import {
  GieError,
  type GieActor,
  type OntologyDefinition,
  type OntologyPredicateDefinition,
  type OntologyPropertyDefinition,
  type OntologyRecord,
  type OntologyTypeDefinition,
  type OntologyVersionRecord,
  type ResolvedOntologyChain,
} from '../types.ts';
import {AlignmentStore} from './alignmentStore.ts';
import type {
  AlignmentCandidate,
  AlignmentConfidenceBand,
  AlignmentProposalRecord,
  AlignmentProposalStatus,
  AlignmentRationale,
  AlignmentRelation,
} from './types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function tenantScopeFor(tenantId: string): string {
  return `tenant:${tenantId}`;
}

export function isOrgAdminRole(actor: GieActor): boolean {
  if (actor.isPlatformAdmin || actor.authMode === 'admin_key' || actor.authMode === 'preview_session') {
    return true;
  }
  const role = (actor.orgRole || '').toLowerCase();
  return role === 'owner' || role === 'admin';
}

function splitIdentifier(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function normalizeLabel(raw: string): string {
  const expanded = splitIdentifier(raw);
  return normalizeEntityName(expanded).normalized || expanded.toLowerCase();
}

function computeLexicalSimilarity(aLabel: string, aKey: string, bLabel: string, bKey: string): number {
  const nALabel = normalizeLabel(aLabel);
  const nBLabel = normalizeLabel(bLabel);
  const nAKey = normalizeLabel(aKey);
  const nBKey = normalizeLabel(bKey);

  const labelScore = nALabel && nBLabel ? jaroWinklerSimilarity(nALabel, nBLabel) : 0;
  const keyScore = nAKey && nBKey ? jaroWinklerSimilarity(nAKey, nBKey) : 0;
  const cross1 = nALabel && nBKey ? jaroWinklerSimilarity(nALabel, nBKey) : 0;
  const cross2 = nAKey && nBLabel ? jaroWinklerSimilarity(nAKey, nBLabel) : 0;

  return Math.max(labelScore, keyScore, cross1, cross2);
}

function computePropertyCompatibility(
  localProps: OntologyPropertyDefinition[],
  targetProps: OntologyPropertyDefinition[]
): {
  score: number;
  compatibleCount: number;
  totalCount: number;
  localCoveredByTarget: number;
  targetCoveredByLocal: number;
} {
  const totalCount = Math.max(localProps.length, targetProps.length);
  if (totalCount === 0) {
    return {
      score: 0.7,
      compatibleCount: 0,
      totalCount: 0,
      localCoveredByTarget: 1,
      targetCoveredByLocal: 1,
    };
  }
  if (localProps.length === 0 || targetProps.length === 0) {
    return {
      score: 0.35,
      compatibleCount: 0,
      totalCount,
      localCoveredByTarget: localProps.length === 0 ? 1 : 0,
      targetCoveredByLocal: targetProps.length === 0 ? 1 : 0,
    };
  }

  const usedTarget = new Set<number>();
  let compatibleCount = 0;

  for (const lp of localProps) {
    const lKey = normalizeLabel(lp.key);
    let bestIdx = -1;
    let bestSim = 0;
    for (let j = 0; j < targetProps.length; j++) {
      if (usedTarget.has(j)) continue;
      const tp = targetProps[j];
      if (tp.dataType !== lp.dataType) continue;
      const sim = jaroWinklerSimilarity(lKey, normalizeLabel(tp.key));
      if (sim >= 0.82 && sim > bestSim) {
        bestSim = sim;
        bestIdx = j;
      }
    }
    if (bestIdx >= 0) {
      usedTarget.add(bestIdx);
      compatibleCount++;
    }
  }

  const localCoveredByTarget = compatibleCount / localProps.length;
  const targetCoveredByLocal = compatibleCount / targetProps.length;
  const jaccard = compatibleCount / (localProps.length + targetProps.length - compatibleCount);
  const score = Math.min(1, 0.5 * jaccard + 0.5 * Math.max(localCoveredByTarget, targetCoveredByLocal));

  return {
    score,
    compatibleCount,
    totalCount,
    localCoveredByTarget,
    targetCoveredByLocal,
  };
}

function bandFor(confidence: number): AlignmentConfidenceBand {
  return confidence > 0.85 ? 'recommended' : 'suggested';
}

function roundScore(value: number): number {
  return Number(Math.max(0, Math.min(1, value)).toFixed(4));
}

function inferTypeRelation(
  localType: OntologyTypeDefinition,
  targetType: OntologyTypeDefinition,
  lexicalScore: number,
  propStats: ReturnType<typeof computePropertyCompatibility>
): AlignmentRelation {
  const localCount = localType.properties.length;
  const targetCount = targetType.properties.length;
  if (lexicalScore >= 0.96 && localType.category === targetType.category) {
    if (propStats.totalCount === 0 || (localCount === targetCount && propStats.compatibleCount === propStats.totalCount)) {
      return 'exactMatch';
    }
  }
  if (lexicalScore >= 0.98 && propStats.compatibleCount === propStats.totalCount && propStats.totalCount > 0) {
    return 'exactMatch';
  }
  if (localType.parentTypeUri === targetType.uri) {
    return 'narrowMatch';
  }
  if (localCount > targetCount && targetCount > 0 && propStats.targetCoveredByLocal >= 0.6) {
    return 'narrowMatch';
  }
  if (targetCount > localCount && localCount > 0 && propStats.localCoveredByTarget >= 0.6) {
    return 'broadMatch';
  }
  return 'closeMatch';
}

function isSubtypeOf(
  childUri: string,
  ancestorUri: string,
  typesByUri: Map<string, OntologyTypeDefinition>
): boolean {
  let cursor: string | null = childUri;
  const visited = new Set<string>();
  while (cursor) {
    if (cursor === ancestorUri) return true;
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    cursor = typesByUri.get(cursor)?.parentTypeUri ?? null;
  }
  return false;
}

function computeUriSetOverlap(
  localUris: string[],
  targetUris: string[],
  typesByUri: Map<string, OntologyTypeDefinition>
): {ratio: number; matched: number; total: number} {
  const total = Math.max(localUris.length, targetUris.length);
  if (total === 0) return {ratio: 0, matched: 0, total: 0};
  let matched = 0;
  for (const lu of localUris) {
    if (
      targetUris.some(
        (tu) => lu === tu || isSubtypeOf(lu, tu, typesByUri) || isSubtypeOf(tu, lu, typesByUri)
      )
    ) {
      matched++;
    }
  }
  return {ratio: matched / total, matched, total};
}

export function computeCandidatesFromChain(chain: ResolvedOntologyChain): AlignmentCandidate[] {
  const leafDef = chain.activeVersion.definition;
  const ancestors = chain.chain.slice(0, -1);
  const candidates: AlignmentCandidate[] = [];

  // Type alignments
  for (const localType of leafDef.types) {
    if (localType.deprecated) continue;
    const perLocal: AlignmentCandidate[] = [];

    for (const anc of ancestors) {
      for (const targetType of anc.version.definition.types) {
        if (targetType.deprecated) continue;

        const lexicalScore = computeLexicalSimilarity(
          localType.label,
          localType.typeKey,
          targetType.label,
          targetType.typeKey
        );
        const propStats = computePropertyCompatibility(localType.properties ?? [], targetType.properties ?? []);
        const categoryCompatible =
          localType.category === targetType.category ||
          (localType.category === 'event' && targetType.category === 'domain_entity');

        let confidence = 0.62 * lexicalScore + 0.38 * propStats.score;
        if (!categoryCompatible) {
          confidence *= 0.65;
        }
        // Strong exact label + matching category + compatible schema boost
        if (lexicalScore >= 0.98 && categoryCompatible && propStats.score >= 0.7) {
          confidence = Math.max(confidence, 0.92 + 0.08 * propStats.score);
        }
        const rounded = roundScore(confidence);
        if (rounded < 0.5) continue;

        const suggestedRelation = inferTypeRelation(localType, targetType, lexicalScore, propStats);
        const labelPart =
          lexicalScore >= 0.95
            ? 'labels match'
            : lexicalScore >= 0.75
              ? `similar labels (${lexicalScore.toFixed(2)})`
              : `weak label match (${lexicalScore.toFixed(2)})`;
        const propPart =
          propStats.totalCount === 0
            ? 'no properties declared'
            : `${propStats.compatibleCount}/${propStats.totalCount} properties compatible`;
        const catPart = categoryCompatible ? '' : '; category mismatch';

        const rationale: AlignmentRationale = {
          itemKind: 'type',
          lexicalScore: roundScore(lexicalScore),
          structuralScore: roundScore(propStats.score),
          categoryCompatible,
          propertyOverlap: `${propStats.compatibleCount}/${propStats.totalCount}`,
          summary: `${labelPart}; ${propPart}${catPart}`,
        };

        perLocal.push({
          targetOntologyId: anc.ontology.ontologyId,
          localUri: localType.uri,
          targetUri: targetType.uri,
          suggestedRelation,
          confidence: rounded,
          band: bandFor(rounded),
          rationale,
        });
      }
    }

    perLocal.sort((a, b) => b.confidence - a.confidence);
    candidates.push(...perLocal.slice(0, 5));
  }

  // Predicate alignments
  for (const localPred of leafDef.predicates) {
    if (localPred.deprecated) continue;
    const perLocal: AlignmentCandidate[] = [];

    for (const anc of ancestors) {
      for (const targetPred of anc.version.definition.predicates) {
        if (targetPred.deprecated) continue;

        const lexicalScore = computeLexicalSimilarity(
          localPred.label,
          localPred.predicateKey,
          targetPred.label,
          targetPred.predicateKey
        );
        const domOverlap = computeUriSetOverlap(localPred.domainUris, targetPred.domainUris, chain.typesByUri);
        const ranOverlap = computeUriSetOverlap(localPred.rangeUris, targetPred.rangeUris, chain.typesByUri);
        const kindCompatible = localPred.predicateKind === targetPred.predicateKind;
        const structuralScore = 0.5 * domOverlap.ratio + 0.5 * ranOverlap.ratio;

        let confidence = 0.6 * lexicalScore + 0.4 * structuralScore;
        if (!kindCompatible) {
          confidence *= 0.7;
        }
        if (lexicalScore >= 0.98 && kindCompatible && structuralScore >= 0.8) {
          confidence = Math.max(confidence, 0.92 + 0.08 * structuralScore);
        }
        const rounded = roundScore(confidence);
        if (rounded < 0.5) continue;

        const suggestedRelation: AlignmentRelation =
          lexicalScore >= 0.96 && kindCompatible && structuralScore >= 0.9
            ? 'exactMatch'
            : 'closeMatch';

        const labelPart =
          lexicalScore >= 0.95
            ? 'predicate labels match'
            : `similar predicate labels (${lexicalScore.toFixed(2)})`;
        const rationale: AlignmentRationale = {
          itemKind: 'predicate',
          lexicalScore: roundScore(lexicalScore),
          structuralScore: roundScore(structuralScore),
          domainRangeOverlap: `domain ${domOverlap.matched}/${domOverlap.total}, range ${ranOverlap.matched}/${ranOverlap.total}`,
          summary: `${labelPart}; domain ${domOverlap.matched}/${domOverlap.total}, range ${ranOverlap.matched}/${ranOverlap.total}`,
        };

        perLocal.push({
          targetOntologyId: anc.ontology.ontologyId,
          localUri: localPred.uri,
          targetUri: targetPred.uri,
          suggestedRelation,
          confidence: rounded,
          band: bandFor(rounded),
          rationale,
        });
      }
    }

    perLocal.sort((a, b) => b.confidence - a.confidence);
    candidates.push(...perLocal.slice(0, 5));
  }

  candidates.sort((a, b) => b.confidence - a.confidence);
  return candidates;
}

export function bumpPatchSemver(current: string, existingSemvers: Set<string>): string {
  const clean = current.trim().split('-')[0];
  const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 0;
  let patch = Number.isFinite(parts[2]) ? parts[2] + 1 : 1;

  while (existingSemvers.has(`${major}.${minor}.${patch}`)) {
    patch++;
  }
  return `${major}.${minor}.${patch}`;
}

export class AlignmentService {
  readonly ontologyService: OntologyService;
  readonly store: AlignmentStore;

  constructor(options: {ontologyService: OntologyService; store?: AlignmentStore}) {
    this.ontologyService = options.ontologyService;
    this.store = options.store ?? new AlignmentStore();
  }

  private async assertCustomerOntologyForOrgAdmin(
    ontologyId: string,
    actor: GieActor
  ): Promise<{ontology: OntologyRecord; activeVersion: OntologyVersionRecord; chain: ResolvedOntologyChain}> {
    await this.ontologyService.ensureSeeded();
    const ont = await this.ontologyService.store.getOntologyById(ontologyId);
    if (!ont) {
      throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    }
    const scope = tenantScopeFor(actor.tenantId);
    if (ont.tenantScope !== 'global' && ont.tenantScope !== scope) {
      throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    }
    if (ont.level !== 'customer') {
      throw new GieError(
        'Alignments can only be computed for customer (L3) ontologies.',
        400,
        'CUSTOMER_ONTOLOGY_REQUIRED'
      );
    }
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to manage ontology alignments.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }
    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);
    return {ontology: chain.ontology, activeVersion: chain.activeVersion, chain};
  }

  async computeAlignments(
    ontologyId: string,
    actor: GieActor
  ): Promise<{ontologyId: string; sourceVersionId: string; proposals: AlignmentProposalRecord[]}> {
    const {ontology, activeVersion, chain} = await this.assertCustomerOntologyForOrgAdmin(ontologyId, actor);
    const candidates = computeCandidatesFromChain(chain);
    const now = new Date().toISOString();

    await this.store.deletePendingProposalsForSourceVersion(
      ontology.tenantScope,
      ontology.ontologyId,
      activeVersion.versionId
    );

    const proposals: AlignmentProposalRecord[] = [];
    for (const c of candidates) {
      const record: AlignmentProposalRecord = {
        proposalId: newId('galn'),
        tenantScope: ontology.tenantScope,
        sourceOntologyId: ontology.ontologyId,
        sourceVersionId: activeVersion.versionId,
        targetOntologyId: c.targetOntologyId,
        localUri: c.localUri,
        targetUri: c.targetUri,
        relation: c.suggestedRelation,
        confidence: c.confidence,
        band: c.band,
        rationale: c.rationale,
        status: 'pending',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
      };
      await this.store.insertProposal(record);
      proposals.push(record);
    }

    return {
      ontologyId: ontology.ontologyId,
      sourceVersionId: activeVersion.versionId,
      proposals,
    };
  }

  async listProposals(
    actor: GieActor,
    filters: {ontologyId?: string; status?: AlignmentProposalStatus; limit?: number} = {}
  ): Promise<AlignmentProposalRecord[]> {
    await this.ontologyService.ensureSeeded();
    return this.store.listProposals({
      tenantScope: tenantScopeFor(actor.tenantId),
      ontologyId: filters.ontologyId,
      status: filters.status,
      limit: filters.limit,
    });
  }

  async decideProposal(
    proposalId: string,
    params: {decision: 'accepted' | 'rejected'; reason?: string},
    actor: GieActor
  ): Promise<{
    proposal: AlignmentProposalRecord;
    publishedVersion: OntologyVersionRecord | null;
  }> {
    await this.ontologyService.ensureSeeded();
    const proposal = await this.store.getProposalById(proposalId);
    const scope = tenantScopeFor(actor.tenantId);
    if (!proposal || proposal.tenantScope !== scope) {
      throw new GieError('Alignment proposal not found.', 404, 'PROPOSAL_NOT_FOUND');
    }
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to decide alignment proposals.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }
    if (proposal.status !== 'pending') {
      throw new GieError(
        `Alignment proposal is already "${proposal.status}" and cannot be modified.`,
        409,
        'PROPOSAL_ALREADY_DECIDED'
      );
    }

    const now = new Date().toISOString();
    const reviewedBy = actor.userId || actor.apiKeyId || 'org_admin';

    if (params.decision === 'rejected') {
      await this.store.updateProposalDecision({
        proposalId: proposal.proposalId,
        tenantScope: scope,
        status: 'rejected',
        reviewedBy,
        reviewedAt: now,
      });
      const updated = (await this.store.getProposalById(proposal.proposalId))!;
      return {proposal: updated, publishedVersion: null};
    }

    // Accepted: write into externalAlignments via a NEW draft -> publish version (never mutate published in place)
    const chain = await this.ontologyService.resolveOntologyChain(proposal.sourceOntologyId, actor);
    const currentDef = chain.activeVersion.definition;
    const existingAlignments = Array.isArray(currentDef.externalAlignments)
      ? [...currentDef.externalAlignments]
      : [];

    const alreadyExists = existingAlignments.some(
      (a) =>
        a.localUri === proposal.localUri &&
        a.externalUri === proposal.targetUri &&
        a.relation === proposal.relation
    );
    if (!alreadyExists) {
      existingAlignments.push({
        localUri: proposal.localUri,
        externalUri: proposal.targetUri,
        relation: proposal.relation,
        standard: proposal.targetOntologyId,
      });
    }

    const nextDef: OntologyDefinition = {
      ...currentDef,
      externalAlignments: existingAlignments,
    };

    const existingVersions = await this.ontologyService.listVersions(proposal.sourceOntologyId, actor);
    const semvers = new Set(existingVersions.map((v) => v.semver));
    const nextSemver = bumpPatchSemver(chain.activeVersion.semver, semvers);

    const draftResult = await this.ontologyService.createDraftVersion(
      proposal.sourceOntologyId,
      {
        semver: nextSemver,
        definition: nextDef,
        releaseNotes:
          params.reason?.trim() ||
          `Accepted alignment: ${proposal.localUri} ${proposal.relation} ${proposal.targetUri} (${proposal.targetOntologyId}).`,
      },
      actor
    );

    if (!draftResult.validation.valid) {
      throw new GieError(
        'Cannot publish alignment: resulting ontology version failed validation.',
        422,
        'ONTOLOGY_VALIDATION_FAILED',
        draftResult.validation.issues
      );
    }

    const published = await this.ontologyService.publishVersion(
      proposal.sourceOntologyId,
      draftResult.version.versionId,
      {
        releaseNotes:
          params.reason?.trim() ||
          `Published alignment proposal ${proposal.proposalId}.`,
        manualReviewConfirmed: true,
      },
      actor
    );

    await this.store.updateProposalDecision({
      proposalId: proposal.proposalId,
      tenantScope: scope,
      status: 'accepted',
      reviewedBy,
      reviewedAt: now,
    });

    const updated = (await this.store.getProposalById(proposal.proposalId))!;
    return {proposal: updated, publishedVersion: published.version};
  }
}
