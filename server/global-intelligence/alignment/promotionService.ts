/**
 * OriginZero GIE-06 — Ontology Promotion Pipeline.
 *
 * Allows tenant org-admins to request promotion of customer-defined (L3) types
 * and predicates into shared domain (L2) or core (L1) ontologies.
 *
 * Safety invariants:
 * - Duplicate prevention: rejects (409) promotion of a type/predicate that has a
 *   high-confidence (>0.85) exactMatch/closeMatch alignment unless explicitly
 *   accepted first.
 * - Platform-admin gate: only platform admins may approve/reject/merge promotions.
 * - Contradiction protection: conflicts with existing canonical terms fail with
 *   422 PROMOTION_CONFLICT and never silently overwrite.
 * - Immutable versioning: target merges and customer L3 deprecations are always
 *   published as new semver versions with provenance in releaseNotes.
 */
import crypto from 'node:crypto';
import type {OntologyService} from '../ontologyService.ts';
import {CORE_ONTOLOGY_ID} from '../seedOntologies.ts';
import {
  GieError,
  type GieActor,
  type OntologyDefinition,
  type OntologyPredicateDefinition,
  type OntologyPropertyDefinition,
  type OntologyRecord,
  type OntologyTypeCategory,
  type OntologyTypeDefinition,
  type OntologyVersionRecord,
} from '../types.ts';
import {
  AlignmentService,
  bumpPatchSemver,
  computeCandidatesFromChain,
  isOrgAdminRole,
  tenantScopeFor,
} from './alignmentService.ts';
import {AlignmentStore} from './alignmentStore.ts';
import type {PromotionRequestRecord, PromotionRequestStatus, PromotionTargetLevel} from './types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function propertySignatureList(props: OntologyPropertyDefinition[]): string[] {
  return [...props]
    .map((p) => `${p.key}:${p.dataType}:${Boolean(p.required)}`)
    .sort();
}

function typesSemanticallyEqual(a: OntologyTypeDefinition, b: OntologyTypeDefinition): boolean {
  if (a.category !== b.category) return false;
  if ((a.parentTypeUri ?? null) !== (b.parentTypeUri ?? null)) return false;
  const sigA = propertySignatureList(a.properties ?? []);
  const sigB = propertySignatureList(b.properties ?? []);
  return sigA.length === sigB.length && sigA.every((val, idx) => val === sigB[idx]);
}

function predicatesSemanticallyEqual(
  a: OntologyPredicateDefinition,
  b: OntologyPredicateDefinition
): boolean {
  if (a.predicateKind !== b.predicateKind) return false;
  if (a.cardinality !== b.cardinality) return false;
  if (a.isTemporal !== b.isTemporal) return false;
  if (a.requiresVerifiedForAuto !== b.requiresVerifiedForAuto) return false;
  const domA = [...a.domainUris].sort();
  const domB = [...b.domainUris].sort();
  const ranA = [...a.rangeUris].sort();
  const ranB = [...b.rangeUris].sort();
  if (domA.length !== domB.length || !domA.every((v, i) => v === domB[i])) return false;
  if (ranA.length !== ranB.length || !ranA.every((v, i) => v === ranB[i])) return false;
  return true;
}

function findFallbackParentUri(
  category: OntologyTypeCategory,
  targetTypesByUri: Map<string, OntologyTypeDefinition>
): string | null {
  const preferred: Record<OntologyTypeCategory, string[]> = {
    domain_entity: ['urn:oz:core:v1#Entity'],
    event: ['urn:oz:core:v1#Event'],
    artifact: ['urn:oz:core:v1#Artifact'],
    epistemic_meta: ['urn:oz:core:v1#Claim', 'urn:oz:core:v1#Observation'],
    analytical_meta: ['urn:oz:core:v1#Signal', 'urn:oz:core:v1#Trend'],
  };
  for (const uri of preferred[category] ?? []) {
    if (targetTypesByUri.has(uri)) return uri;
  }
  for (const t of targetTypesByUri.values()) {
    if (t.category === category && t.isAbstract) return t.uri;
  }
  for (const t of targetTypesByUri.values()) {
    if (t.category === category) return t.uri;
  }
  return null;
}

export class PromotionService {
  readonly ontologyService: OntologyService;
  readonly alignmentStore: AlignmentStore;
  readonly alignmentService: AlignmentService;

  constructor(options: {
    ontologyService: OntologyService;
    alignmentStore?: AlignmentStore;
    alignmentService?: AlignmentService;
  }) {
    this.ontologyService = options.ontologyService;
    this.alignmentStore = options.alignmentStore ?? new AlignmentStore();
    this.alignmentService =
      options.alignmentService ??
      new AlignmentService({ontologyService: options.ontologyService, store: this.alignmentStore});
  }

  async createPromotionRequest(
    ontologyId: string,
    input: {
      typeUris: string[];
      targetLevel: PromotionTargetLevel;
      targetDomainKey?: string | null;
      justification: string;
    },
    actor: GieActor
  ): Promise<PromotionRequestRecord> {
    await this.ontologyService.ensureSeeded();
    const ont = await this.ontologyService.store.getOntologyById(ontologyId);
    const scope = tenantScopeFor(actor.tenantId);
    if (!ont || (ont.tenantScope !== 'global' && ont.tenantScope !== scope)) {
      throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    }
    if (ont.level !== 'customer') {
      throw new GieError(
        'Only customer (L3) ontologies can submit promotion requests.',
        400,
        'CUSTOMER_ONTOLOGY_REQUIRED'
      );
    }
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to submit promotion requests.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }
    if (input.targetLevel === 'domain' && !input.targetDomainKey?.trim()) {
      throw new GieError(
        'targetDomainKey is required when promoting to a domain (L2) ontology.',
        400,
        'TARGET_DOMAIN_KEY_REQUIRED'
      );
    }

    const uniqueUris = Array.from(new Set(input.typeUris.map((u) => u.trim()).filter(Boolean)));
    if (uniqueUris.length === 0) {
      throw new GieError('At least one type or predicate URI is required.', 400, 'EMPTY_PROMOTION_LIST');
    }

    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);
    const activeDef = chain.activeVersion.definition;
    const localTypeUris = new Set(activeDef.types.map((t) => t.uri));
    const localPredUris = new Set(activeDef.predicates.map((p) => p.uri));

    for (const uri of uniqueUris) {
      if (!localTypeUris.has(uri) && !localPredUris.has(uri)) {
        throw new GieError(
          `URI "${uri}" does not exist in active version ${chain.activeVersion.semver} of "${ontologyId}".`,
          400,
          'UNKNOWN_LOCAL_URI'
        );
      }
    }

    // Check accepted alignments and guard against unaligned near-duplicates (>0.85)
    const existingProposals = await this.alignmentStore.listProposals({
      tenantScope: scope,
      ontologyId,
      limit: 200,
    });
    const acceptedLocalUris = new Set(
      existingProposals.filter((p) => p.status === 'accepted').map((p) => p.localUri)
    );
    const computedCandidates = computeCandidatesFromChain(chain);

    for (const uri of uniqueUris) {
      if (acceptedLocalUris.has(uri)) continue;

      const highProposal = existingProposals.find(
        (p) =>
          p.localUri === uri &&
          (p.relation === 'exactMatch' || p.relation === 'closeMatch') &&
          p.confidence > 0.85
      );
      const highComputed = computedCandidates.find(
        (c) =>
          c.localUri === uri &&
          (c.suggestedRelation === 'exactMatch' || c.suggestedRelation === 'closeMatch') &&
          c.confidence > 0.85
      );
      const hit = highProposal
        ? {
            targetUri: highProposal.targetUri,
            targetOntologyId: highProposal.targetOntologyId,
            relation: highProposal.relation,
            confidence: highProposal.confidence,
          }
        : highComputed
          ? {
              targetUri: highComputed.targetUri,
              targetOntologyId: highComputed.targetOntologyId,
              relation: highComputed.suggestedRelation,
              confidence: highComputed.confidence,
            }
          : null;

      if (hit) {
        throw new GieError(
          `Cannot promote "${uri}": it closely matches existing canonical term "${hit.targetUri}" (${(hit.confidence * 100).toFixed(0)}% ${hit.relation}). Accept an alignment instead.`,
          409,
          'DUPLICATE_TYPE_DETECTED',
          {
            localUri: uri,
            existingCanonicalUri: hit.targetUri,
            targetOntologyId: hit.targetOntologyId,
            relation: hit.relation,
            confidence: hit.confidence,
          }
        );
      }
    }

    const now = new Date().toISOString();
    const record: PromotionRequestRecord = {
      requestId: newId('gprm'),
      tenantScope: scope,
      sourceOntologyId: ont.ontologyId,
      sourceVersionId: chain.activeVersion.versionId,
      typeUris: uniqueUris,
      targetLevel: input.targetLevel,
      targetDomainKey:
        input.targetLevel === 'domain' ? input.targetDomainKey!.trim().toLowerCase() : null,
      justification: input.justification.trim(),
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      mergedVersionId: null,
      createdAt: now,
    };

    await this.alignmentStore.insertPromotionRequest(record);
    return record;
  }

  async listPromotionRequests(
    actor: GieActor,
    filters: {status?: PromotionRequestStatus; limit?: number} = {}
  ): Promise<PromotionRequestRecord[]> {
    await this.ontologyService.ensureSeeded();
    return this.alignmentStore.listPromotionRequests({
      tenantScope: actor.isPlatformAdmin ? null : tenantScopeFor(actor.tenantId),
      status: filters.status,
      limit: filters.limit,
    });
  }

  async getPromotionRequest(requestId: string, actor: GieActor): Promise<PromotionRequestRecord> {
    await this.ontologyService.ensureSeeded();
    const req = await this.alignmentStore.getPromotionRequestById(requestId);
    if (!req) {
      throw new GieError('Promotion request not found.', 404, 'PROMOTION_NOT_FOUND');
    }
    if (!actor.isPlatformAdmin && req.tenantScope !== tenantScopeFor(actor.tenantId)) {
      // Fail-closed 404 across tenants
      throw new GieError('Promotion request not found.', 404, 'PROMOTION_NOT_FOUND');
    }
    return req;
  }

  private async resolveTargetOntology(
    req: PromotionRequestRecord,
    targetOntologyIdOverride?: string
  ): Promise<OntologyRecord> {
    if (targetOntologyIdOverride) {
      const explicit = await this.ontologyService.store.getOntologyById(targetOntologyIdOverride);
      if (!explicit || explicit.tenantScope !== 'global' || explicit.level !== req.targetLevel) {
        throw new GieError(
          `Target ontology "${targetOntologyIdOverride}" does not match level "${req.targetLevel}".`,
          400,
          'INVALID_TARGET_ONTOLOGY'
        );
      }
      return explicit;
    }

    if (req.targetLevel === 'core') {
      const core = await this.ontologyService.store.getOntologyById(CORE_ONTOLOGY_ID);
      if (!core) {
        throw new GieError('Core canonical ontology not found.', 404, 'TARGET_ONTOLOGY_NOT_FOUND');
      }
      return core;
    }

    const globalOnts = await this.ontologyService.store.listOntologiesForTenant('global', false);
    const domainMatch = globalOnts.find(
      (o) => o.level === 'domain' && o.domainKey === req.targetDomainKey
    );
    if (!domainMatch) {
      throw new GieError(
        `No domain (L2) ontology found for domainKey "${req.targetDomainKey}".`,
        404,
        'TARGET_ONTOLOGY_NOT_FOUND'
      );
    }
    return domainMatch;
  }

  async reviewPromotionRequest(
    requestId: string,
    params: {decision: 'approved' | 'rejected'; targetOntologyId?: string; reason?: string},
    actor: GieActor
  ): Promise<{
    request: PromotionRequestRecord;
    targetOntologyId?: string;
    mergedVersionId?: string | null;
    customerDeprecatedVersionId?: string | null;
    uriMap?: Record<string, string>;
  }> {
    await this.ontologyService.ensureSeeded();
    if (!actor.isPlatformAdmin) {
      throw new GieError(
        'Platform administrator approval is required to review ontology promotions.',
        403,
        'PLATFORM_ADMIN_REQUIRED'
      );
    }

    const req = await this.alignmentStore.getPromotionRequestById(requestId);
    if (!req) {
      throw new GieError('Promotion request not found.', 404, 'PROMOTION_NOT_FOUND');
    }
    if (req.status !== 'pending') {
      throw new GieError(
        `Promotion request is already "${req.status}" and cannot be reviewed again.`,
        409,
        'PROMOTION_ALREADY_REVIEWED'
      );
    }

    const now = new Date().toISOString();
    const reviewedBy = actor.userId || actor.apiKeyId || 'platform_admin';

    if (params.decision === 'rejected') {
      await this.alignmentStore.updatePromotionRequest({
        requestId: req.requestId,
        status: 'rejected',
        reviewedBy,
        reviewedAt: now,
        mergedVersionId: null,
      });
      return {request: (await this.alignmentStore.getPromotionRequestById(req.requestId))!};
    }

    // Approve & merge into target L2/L1 ontology
    const sourceOnt = await this.ontologyService.store.getOntologyById(req.sourceOntologyId);
    if (!sourceOnt) {
      throw new GieError('Source customer ontology not found.', 404, 'SOURCE_ONTOLOGY_NOT_FOUND');
    }
    const sourceVer = await this.ontologyService.store.getVersionById(req.sourceVersionId);
    if (!sourceVer) {
      throw new GieError('Source ontology version not found.', 404, 'SOURCE_VERSION_NOT_FOUND');
    }

    const sourceTenantId = req.tenantScope.startsWith('tenant:')
      ? req.tenantScope.slice(7)
      : req.tenantScope;
    const sourceScopedAdmin: GieActor = {
      ...actor,
      tenantId: sourceTenantId,
      isPlatformAdmin: true,
    };

    const targetOnt = await this.resolveTargetOntology(req, params.targetOntologyId);
    const targetChain = await this.ontologyService.resolveOntologyChain(targetOnt.ontologyId, actor);
    const targetDef = targetChain.activeVersion.definition;

    const promotedSet = new Set(req.typeUris);
    const promotedTypes = sourceVer.definition.types.filter((t) => promotedSet.has(t.uri));
    const promotedPreds = sourceVer.definition.predicates.filter((p) => promotedSet.has(p.uri));

    if (promotedTypes.length === 0 && promotedPreds.length === 0) {
      throw new GieError(
        'None of the requested URIs exist in the source ontology version.',
        400,
        'NO_PROMOTABLE_TERMS'
      );
    }

    // Build rewrite URI map for promoted terms
    const uriMap = new Map<string, string>();
    for (const t of promotedTypes) {
      uriMap.set(t.uri, `${targetOnt.namespaceUri}${t.typeKey}`);
    }
    for (const p of promotedPreds) {
      uriMap.set(p.uri, `${targetOnt.namespaceUri}${p.predicateKey}`);
    }

    // Check contradictions/conflicts against target ontology and its parent chain
    const targetTypeByKey = new Map(targetDef.types.map((t) => [t.typeKey, t]));
    const targetPredByKey = new Map(targetDef.predicates.map((p) => [p.predicateKey, p]));
    const conflicts: Array<{kind: 'type' | 'predicate'; key: string; targetUri: string; message: string}> = [];

    for (const t of promotedTypes) {
      const canonicalUri = uriMap.get(t.uri)!;
      const existingByUri = targetChain.typesByUri.get(canonicalUri);
      const existingByKey = targetTypeByKey.get(t.typeKey);
      const existing = existingByUri ?? existingByKey;
      if (existing) {
        const diff = !typesSemanticallyEqual(existing, t);
        conflicts.push({
          kind: 'type',
          key: t.typeKey,
          targetUri: existing.uri,
          message: diff
            ? `Type "${t.typeKey}" conflicts semantically with existing canonical type "${existing.uri}".`
            : `Type "${t.typeKey}" already exists in target ontology as "${existing.uri}".`,
        });
      }
    }

    for (const p of promotedPreds) {
      const canonicalUri = uriMap.get(p.uri)!;
      const existingByUri = targetChain.predicatesByUri.get(canonicalUri);
      const existingByKey = targetPredByKey.get(p.predicateKey);
      const existing = existingByUri ?? existingByKey;
      if (existing) {
        const diff = !predicatesSemanticallyEqual(existing, p);
        conflicts.push({
          kind: 'predicate',
          key: p.predicateKey,
          targetUri: existing.uri,
          message: diff
            ? `Predicate "${p.predicateKey}" conflicts semantically with existing canonical predicate "${existing.uri}".`
            : `Predicate "${p.predicateKey}" already exists in target ontology as "${existing.uri}".`,
        });
      }
    }

    if (conflicts.length > 0) {
      throw new GieError(
        `Promotion blocked due to ${conflicts.length} conflict(s) with existing canonical definition(s).`,
        422,
        'PROMOTION_CONFLICT',
        conflicts
      );
    }

    const sourceTypesByUri = new Map(sourceVer.definition.types.map((t) => [t.uri, t]));
    const rewriteTypeRef = (origUri: string | null, fallbackCategory: OntologyTypeCategory): string | null => {
      if (!origUri) {
        return targetOnt.level === 'core'
          ? null
          : findFallbackParentUri(fallbackCategory, targetChain.typesByUri);
      }
      const mapped = uriMap.get(origUri);
      if (mapped) return mapped;
      if (targetChain.typesByUri.has(origUri)) return origUri;

      // Walk up unpromoted L3-local ancestors until finding a promoted sibling or canonical anchor
      let cursor = sourceTypesByUri.get(origUri)?.parentTypeUri ?? null;
      const visited = new Set<string>([origUri]);
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor);
        if (uriMap.has(cursor)) return uriMap.get(cursor)!;
        if (targetChain.typesByUri.has(cursor)) return cursor;
        cursor = sourceTypesByUri.get(cursor)?.parentTypeUri ?? null;
      }
      return targetOnt.level === 'core'
        ? null
        : findFallbackParentUri(fallbackCategory, targetChain.typesByUri);
    };

    const rewrittenTypes: OntologyTypeDefinition[] = promotedTypes.map((t) => ({
      ...t,
      uri: uriMap.get(t.uri)!,
      parentTypeUri: rewriteTypeRef(t.parentTypeUri, t.category),
      deprecated: false,
      successorUri: null,
    }));

    const rewrittenPreds: OntologyPredicateDefinition[] = promotedPreds.map((p) => {
      const domainUris = Array.from(
        new Set(
          p.domainUris
            .map((u) => rewriteTypeRef(u, sourceTypesByUri.get(u)?.category ?? 'domain_entity'))
            .filter((u): u is string => Boolean(u))
        )
      );
      const rangeUris = Array.from(
        new Set(
          p.rangeUris
            .map((u) => rewriteTypeRef(u, sourceTypesByUri.get(u)?.category ?? 'domain_entity'))
            .filter((u): u is string => Boolean(u))
        )
      );
      return {
        ...p,
        uri: uriMap.get(p.uri)!,
        domainUris,
        rangeUris,
        deprecated: false,
        successorUri: null,
      };
    });

    const nextTargetDef: OntologyDefinition = {
      ...targetDef,
      types: [...targetDef.types, ...rewrittenTypes],
      predicates: [...targetDef.predicates, ...rewrittenPreds],
    };

    const existingTargetVersions = await this.ontologyService.listVersions(targetOnt.ontologyId, actor);
    const nextTargetSemver = bumpPatchSemver(
      targetChain.activeVersion.semver,
      new Set(existingTargetVersions.map((v) => v.semver))
    );

    const provenanceNote = `promoted from ${req.tenantScope} ontology:${req.sourceOntologyId} v${sourceVer.semver}${params.reason?.trim() ? ` — ${params.reason.trim()}` : ''}`;

    const draftRes = await this.ontologyService.createDraftVersion(
      targetOnt.ontologyId,
      {
        semver: nextTargetSemver,
        definition: nextTargetDef,
        releaseNotes: provenanceNote,
        automatedProposal: false,
      },
      actor
    );

    if (!draftRes.validation.valid) {
      throw new GieError(
        'Promoted ontology draft failed validation and cannot be merged.',
        422,
        'PROMOTION_VALIDATION_FAILED',
        draftRes.validation.issues
      );
    }

    const publishedTarget = await this.ontologyService.publishVersion(
      targetOnt.ontologyId,
      draftRes.version.versionId,
      {releaseNotes: provenanceNote, manualReviewConfirmed: true},
      actor
    );

    // Deprecate promoted terms in the customer L3 ontology with successorUri pointing to canonical URIs
    let deprecatedVersion: OntologyVersionRecord | null = null;
    const sourceChain = await this.ontologyService.resolveOntologyChain(
      req.sourceOntologyId,
      sourceScopedAdmin
    );
    const nextSourceDef: OntologyDefinition = {
      ...sourceChain.activeVersion.definition,
      types: sourceChain.activeVersion.definition.types.map((t) => {
        const canonical = uriMap.get(t.uri);
        if (!canonical) return t;
        return {...t, deprecated: true, successorUri: canonical};
      }),
      predicates: sourceChain.activeVersion.definition.predicates.map((p) => {
        const canonical = uriMap.get(p.uri);
        if (!canonical) return p;
        return {...p, deprecated: true, successorUri: canonical};
      }),
    };

    const existingSourceVersions = await this.ontologyService.listVersions(
      req.sourceOntologyId,
      sourceScopedAdmin
    );
    const nextSourceSemver = bumpPatchSemver(
      sourceChain.activeVersion.semver,
      new Set(existingSourceVersions.map((v) => v.semver))
    );

    const deprecationNote = `Deprecated promoted terms after merge into ${targetOnt.ontologyId} v${publishedTarget.version.semver} (${req.requestId}).`;
    const depDraft = await this.ontologyService.createDraftVersion(
      req.sourceOntologyId,
      {
        semver: nextSourceSemver,
        definition: nextSourceDef,
        releaseNotes: deprecationNote,
      },
      sourceScopedAdmin
    );
    if (depDraft.validation.valid) {
      const depPub = await this.ontologyService.publishVersion(
        req.sourceOntologyId,
        depDraft.version.versionId,
        {releaseNotes: deprecationNote, manualReviewConfirmed: true},
        sourceScopedAdmin
      );
      deprecatedVersion = depPub.version;
    }

    await this.alignmentStore.updatePromotionRequest({
      requestId: req.requestId,
      status: 'merged',
      reviewedBy,
      reviewedAt: now,
      mergedVersionId: publishedTarget.version.versionId,
    });

    const updatedReq = (await this.alignmentStore.getPromotionRequestById(req.requestId))!;
    return {
      request: updatedReq,
      targetOntologyId: targetOnt.ontologyId,
      mergedVersionId: publishedTarget.version.versionId,
      customerDeprecatedVersionId: deprecatedVersion?.versionId ?? null,
      uriMap: Object.fromEntries(uriMap.entries()),
    };
  }
}
