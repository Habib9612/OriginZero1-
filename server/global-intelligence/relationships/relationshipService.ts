/**
 * OriginZero GIE-04 — Governed Relationship Intelligence Service.
 *
 * Orchestrates:
 *  - Extraction from raw text (deterministic multilingual EN/FR/AR/KO + optional plugins)
 *    or structured authorized sources, reusing GIE-03 `EntityService` resolution
 *  - Strict separation of Mention -> Candidate -> Assertion -> Evidence -> Observation
 *  - Ontology validation via GIE-02 `OntologyService` + `validateTripleSignature`
 *  - Syndication/echo-chamber-safe deduplication (`contentFingerprintSha256` & `sourceGroupKey`)
 *  - Contradiction preservation (`verification_status='contested'`, never overwritten)
 *  - Non-destructive bi-temporal history (`observed_at`, `valid_from`, `valid_until`, `last_verified_at`)
 *  - Controlled acceptance & auditable human review queue (admin/owner only)
 *  - Bounded tenant-scoped graph query delegation
 */
import crypto from 'node:crypto';
import type {EntityService} from '../entity-resolution/entityService.ts';
import {detectLanguageHint, detectScript} from '../entity-resolution/normalization.ts';
import type {OntologyService} from '../ontologyService.ts';
import {CORE_ONTOLOGY_ID} from '../seedOntologies.ts';
import {GieError, type GieActor} from '../types.ts';
import {GraphQueryEngine, isAssertionValidForTemporalFilter, type GraphTraversalInput} from './graphQueryEngine.ts';
import {DEFAULT_RELATIONSHIP_CONFIG, RELIABILITY_TIER_SCORE} from './relationshipConfig.ts';
import {
  RELATIONSHIP_EXTRACTOR_VERSION,
  extractRelationshipMentionsFromText,
  type RelationshipExtractorPlugin,
} from './relationshipExtractor.ts';
import {RelationshipStore} from './relationshipStore.ts';
import {
  computeAssertionKey,
  computeContentFingerprint,
  validateRelationshipCandidate,
} from './relationshipValidator.ts';
import type {
  AssertionKind,
  EvidenceKind,
  EvidencePolarity,
  GraphEdgeResult,
  GraphTraversalResult,
  OverallAssessment,
  RelationshipAcceptanceConfig,
  RelationshipAssertionRecord,
  RelationshipCandidateRecord,
  RelationshipCandidateStatus,
  RelationshipEvidenceRecord,
  RelationshipHistoryRecord,
  RelationshipMentionRecord,
  RelationshipObservationRecord,
  RelationshipProfile,
  RelationshipReviewKind,
  RelationshipReviewRecord,
  RelationshipReviewStatus,
  RelationshipSignalBreakdown,
  SourceProvenanceInput,
  SourceReliabilityTier,
  StructuredRelationshipInput,
  VerificationStatus,
} from './types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function tenantScopeFor(tenantId: string): string {
  return `tenant:${tenantId}`;
}

function actorMeta(actor: GieActor): {actorType: string; actorId: string} {
  if (actor.isPlatformAdmin && actor.authMode === 'admin_key') {
    return {actorType: 'admin', actorId: actor.userId || 'admin_key'};
  }
  if (actor.apiKeyId) return {actorType: 'api_key', actorId: actor.apiKeyId};
  return {actorType: actor.isPlatformAdmin ? 'admin' : 'user', actorId: actor.userId || 'unknown'};
}

function isOrgAdminRole(actor: GieActor): boolean {
  if (actor.isPlatformAdmin || actor.authMode === 'admin_key' || actor.authMode === 'preview_session') {
    return true;
  }
  const role = (actor.orgRole || '').toLowerCase();
  return role === 'owner' || role === 'admin';
}

function deriveSourceGroupKey(provenance: SourceProvenanceInput): string {
  if (provenance.sourceGroupKey?.trim()) {
    return provenance.sourceGroupKey.trim().toLowerCase();
  }
  // Fallback to sourceId normalized (strip copy/mirror suffixes like "_mirror_2")
  return provenance.sourceId.trim().toLowerCase().replace(/[_-]?(mirror|copy|reprint|synd)[_-]?\d*$/i, '');
}

function computeEvidenceQuality(params: {
  tier: SourceReliabilityTier;
  evidenceKind: EvidenceKind;
  exactQuote: string;
  hasRawVaultRef: boolean;
  isInference: boolean;
}): number {
  let base = RELIABILITY_TIER_SCORE[params.tier] ?? 0.5;
  if (params.evidenceKind === 'indirect') base *= 0.72;
  if (params.evidenceKind === 'inferred' || params.isInference) base *= 0.50;
  if (params.exactQuote.trim().length >= 12) base = Math.min(1, base + 0.04);
  if (params.hasRawVaultRef) base = Math.min(1, base + 0.04);
  return Number(Math.max(0.05, Math.min(0.99, base)).toFixed(4));
}

function classifyOverallAssessment(params: {
  validationValid: boolean;
  evidenceQuality: number;
  entityLinkingConfidence: number;
  extractionConfidence: number;
  hasContradiction: boolean;
  independentCount: number;
  isInference: boolean;
}): OverallAssessment {
  if (params.hasContradiction) return 'conflicting';
  if (!params.validationValid || params.entityLinkingConfidence < 0.5 || params.evidenceQuality < 0.35) {
    return 'insufficient_evidence';
  }
  if (params.isInference) return 'weak_support';
  if (params.independentCount >= 2 && params.evidenceQuality >= 0.7 && params.extractionConfidence >= 0.75) {
    return 'strong_support';
  }
  if (params.evidenceQuality >= 0.65 && params.entityLinkingConfidence >= 0.8 && params.extractionConfidence >= 0.72) {
    return 'moderate_support';
  }
  return 'weak_support';
}

export interface RelationshipServiceOptions {
  store?: RelationshipStore;
  ontologyService: OntologyService;
  entityService: EntityService;
  config?: RelationshipAcceptanceConfig;
  plugins?: RelationshipExtractorPlugin[];
}

export class RelationshipService {
  readonly store: RelationshipStore;
  readonly ontologyService: OntologyService;
  readonly entityService: EntityService;
  readonly graphEngine: GraphQueryEngine;
  readonly config: RelationshipAcceptanceConfig;
  private readonly plugins: RelationshipExtractorPlugin[];

  constructor(options: RelationshipServiceOptions) {
    this.store = options.store ?? new RelationshipStore();
    this.ontologyService = options.ontologyService;
    this.entityService = options.entityService;
    this.graphEngine = new GraphQueryEngine(this.store);
    this.config = options.config ?? DEFAULT_RELATIONSHIP_CONFIG;
    this.plugins = options.plugins ?? [];
  }

  private assertCanReadEntity(entityTenantScope: string, actor: GieActor): void {
    if (entityTenantScope === 'global') return;
    if (entityTenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    }
  }

  private async resolveEndpoint(
    input: {entityId?: string; name?: string; typeUri?: string; contextText?: string; ontologyId: string},
    actor: GieActor
  ): Promise<{entityId: string | null; typeUri: string | null; linkingConfidence: number; entityTenantScope: string | null}> {
    if (input.entityId) {
      try {
        const profile = await this.entityService.getEntityProfile(input.entityId, actor);
        return {
          entityId: profile.entityId,
          typeUri: profile.entityTypeUri,
          linkingConfidence: 1.0,
          entityTenantScope: profile.tenantScope,
        };
      } catch {
        return {entityId: null, typeUri: input.typeUri ?? null, linkingConfidence: 0, entityTenantScope: null};
      }
    }
    if (!input.name || !input.name.trim()) {
      return {entityId: null, typeUri: input.typeUri ?? null, linkingConfidence: 0, entityTenantScope: null};
    }

    const res = await this.entityService.resolveEntity(
      {
        name: input.name,
        proposedTypeUri: input.typeUri ?? null,
        contextText: input.contextText,
        ontologyId: input.ontologyId,
        persist: false,
        autoQueueReview: false,
      },
      actor
    );

    if (
      (res.decision === 'EXACT_MATCH' || res.decision === 'HIGH_CONFIDENCE_MATCH') &&
      res.selectedEntityId
    ) {
      const matched = res.candidates.find((c) => c.entityId === res.selectedEntityId);
      return {
        entityId: res.selectedEntityId,
        typeUri: matched?.entityTypeUri ?? input.typeUri ?? null,
        linkingConfidence: Math.max(0.8, res.score),
        entityTenantScope: null,
      };
    }

    return {
      entityId: null,
      typeUri: input.typeUri ?? res.candidates[0]?.entityTypeUri ?? null,
      linkingConfidence: res.selectedEntityId ? Math.min(0.75, res.score) : 0,
      entityTenantScope: null,
    };
  }

  /**
   * Core pipeline: persists Mention + Candidate, validates against GIE-02 ontology,
   * auto-accepts ONLY if all precision/evidence/rights gates pass, and otherwise
   * routes to `gid_relationship_review_queue`.
   */
  private async processCandidate(params: {
    provenance: SourceProvenanceInput;
    ontologyId: string;
    subjectText: string;
    predicateText: string;
    predicateKeyOrUri: string;
    objectText: string;
    exactQuote: string;
    subjectEntityId?: string;
    subjectTypeUri?: string;
    objectEntityId?: string;
    objectTypeUri?: string;
    properties?: Record<string, unknown>;
    validFrom?: string | null;
    validUntil?: string | null;
    charStart?: number | null;
    charEnd?: number | null;
    blockId?: string | null;
    language?: string;
    extractionMethod: string;
    algorithmVersion: string;
    extractionConfidence: number;
    evidenceKind: EvidenceKind;
    polarity: EvidencePolarity;
    isInference: boolean;
    ambiguous?: boolean;
    autoAccept?: boolean;
    actor: GieActor;
  }): Promise<{
    mention: RelationshipMentionRecord;
    candidate: RelationshipCandidateRecord;
    assertion: RelationshipAssertionRecord | null;
    review: RelationshipReviewRecord | null;
  }> {
    const quote = String(params.exactQuote ?? '').trim();
    if (!quote) {
      throw new GieError('Exact supporting quote/evidence is required (never fabricate evidence).', 400, 'EVIDENCE_REQUIRED');
    }

    const tenantScope = tenantScopeFor(params.actor.tenantId);
    const chain = await this.ontologyService.resolveOntologyChain(params.ontologyId, params.actor);
    const now = new Date().toISOString();
    const observedAt = params.provenance.observedAt ?? now;
    const tier: SourceReliabilityTier = params.provenance.sourceReliabilityTier ?? 'standard';
    const sourceGroupKey = deriveSourceGroupKey(params.provenance);
    const fingerprint = computeContentFingerprint(quote, params.subjectText, params.predicateKeyOrUri, params.objectText);

    const [subj, obj] = await Promise.all([
      this.resolveEndpoint(
        {
          entityId: params.subjectEntityId,
          name: params.subjectText,
          typeUri: params.subjectTypeUri,
          contextText: quote,
          ontologyId: params.ontologyId,
        },
        params.actor
      ),
      this.resolveEndpoint(
        {
          entityId: params.objectEntityId,
          name: params.objectText,
          typeUri: params.objectTypeUri,
          contextText: quote,
          ontologyId: params.ontologyId,
        },
        params.actor
      ),
    ]);

    const mention: RelationshipMentionRecord = {
      mentionId: newId('grmn'),
      tenantScope,
      sourceId: params.provenance.sourceId,
      sourceGroupKey,
      sourceDocumentId: params.provenance.sourceDocumentId,
      rawArtifactId: params.provenance.rawArtifactId ?? null,
      rawArtifactVersionId: params.provenance.rawArtifactVersionId ?? null,
      temporalSnapshotId: params.provenance.temporalSnapshotId ?? null,
      blockId: params.blockId ?? null,
      charStart: params.charStart ?? null,
      charEnd: params.charEnd ?? null,
      exactQuote: quote,
      subjectText: params.subjectText.trim(),
      predicateText: params.predicateText.trim(),
      objectText: params.objectText.trim(),
      subjectEntityId: subj.entityId,
      objectEntityId: obj.entityId,
      subjectLinkingConfidence: subj.entityId ? subj.linkingConfidence : null,
      objectLinkingConfidence: obj.entityId ? obj.linkingConfidence : null,
      language: params.language ?? detectLanguageHint(quote),
      script: detectScript(quote),
      extractionMethod: params.extractionMethod,
      algorithmVersion: params.algorithmVersion,
      extractionConfidence: Number(Math.min(1, Math.max(0.05, params.extractionConfidence)).toFixed(4)),
      contentFingerprintSha256: fingerprint,
      sourceRights: params.provenance.sourceRights ?? {},
      isInference: params.isInference,
      observedAt,
      createdAt: now,
    };

    const validation = validateRelationshipCandidate({
      chain,
      subjectEntityId: subj.entityId,
      subjectTypeUri: subj.typeUri,
      predicateKeyOrUri: params.predicateKeyOrUri,
      objectEntityId: obj.entityId,
      objectTypeUri: obj.typeUri,
      properties: params.properties,
      validFrom: params.validFrom,
      validUntil: params.validUntil,
    });

    const entityLinkingConfidence = Number(
      Math.min(subj.linkingConfidence, obj.linkingConfidence).toFixed(4)
    );
    const evidenceQuality = computeEvidenceQuality({
      tier,
      evidenceKind: params.evidenceKind,
      exactQuote: quote,
      hasRawVaultRef: Boolean(params.provenance.rawArtifactId),
      isInference: params.isInference,
    });

    const overallAssessment = classifyOverallAssessment({
      validationValid: validation.valid,
      evidenceQuality,
      entityLinkingConfidence,
      extractionConfidence: mention.extractionConfidence,
      hasContradiction: params.polarity === 'contradicts',
      independentCount: 1,
      isInference: params.isInference,
    });

    // Determine if candidate qualifies for automatic acceptance or requires review
    let reviewKind: RelationshipReviewKind | null = null;
    let reviewReason = '';

    if (validation.unknownPredicate) {
      reviewKind = 'unknown_predicate';
      reviewReason = `Predicate "${params.predicateKeyOrUri}" is not registered in ontology "${params.ontologyId}".`;
    } else if (!validation.valid) {
      reviewKind = validation.temporalConsistent ? 'ontology_violation' : 'temporal_uncertainty';
      reviewReason = validation.issues.map((i) => i.message).join(' ');
    } else if (params.isInference) {
      reviewKind = 'unsupported_inference';
      reviewReason = 'Inferred or hedged relationship cannot be promoted automatically.';
    } else if (params.ambiguous) {
      reviewKind = 'ambiguous_predicate';
      reviewReason = `Ambiguous predicate "${params.predicateText}" requires human confirmation.`;
    } else if (params.polarity === 'contradicts') {
      reviewKind = 'conflicting_evidence';
      reviewReason = 'Contradictory statement detected; preserved for conflict review.';
    } else if (
      this.config.weakSourceTiers.includes(tier) ||
      evidenceQuality < this.config.minEvidenceQualityForAuto
    ) {
      reviewKind = 'weak_source_support';
      reviewReason = `Single weak source (${tier}, quality=${evidenceQuality}) cannot auto-confirm.`;
    } else if (
      mention.extractionConfidence < this.config.minExtractionConfidenceForAuto ||
      entityLinkingConfidence < this.config.minEntityLinkingConfidenceForAuto
    ) {
      reviewKind = 'ambiguous_predicate';
      reviewReason = 'Extraction or entity-linking confidence below automatic acceptance threshold.';
    } else if (
      validation.predicate &&
      (validation.predicate.requiresVerifiedForAuto ||
        this.config.highImpactPredicateKeys.includes(validation.predicate.predicateKey.toUpperCase())) &&
      tier !== 'primary_regulatory' &&
      tier !== 'peer_reviewed' &&
      tier !== 'authoritative_api'
    ) {
      reviewKind = 'high_impact_assertion';
      reviewReason = `High-impact predicate "${validation.predicate.predicateKey}" requires authoritative evidence or steward approval.`;
    }

    const shouldAutoAccept = params.autoAccept !== false && reviewKind === null && validation.valid;

    const candidateStatus: RelationshipCandidateStatus = validation.unknownPredicate
      ? 'unknown_predicate'
      : shouldAutoAccept
        ? 'accepted'
        : 'needs_review';

    const candidate: RelationshipCandidateRecord = {
      candidateId: newId('grcn'),
      tenantScope,
      mentionId: mention.mentionId,
      subjectEntityId: validation.canonicalSubjectId,
      objectEntityId: validation.canonicalObjectId,
      subjectTypeUri: subj.typeUri,
      objectTypeUri: obj.typeUri,
      predicateUri: validation.predicate?.uri ?? null,
      proposedPredicateKey: validation.predicate?.predicateKey ?? params.predicateKeyOrUri.toUpperCase(),
      ontologyId: chain.ontology.ontologyId,
      ontologyVersionId: chain.activeVersion.versionId,
      candidateKind: params.isInference
        ? 'inferred'
        : params.evidenceKind === 'structured_api'
          ? 'structured'
          : 'direct',
      extractionConfidence: mention.extractionConfidence,
      entityLinkingConfidence,
      evidenceQuality,
      overallAssessment,
      probabilityCalibrated: false,
      validationValid: validation.valid,
      validationIssues: validation.issues,
      properties: params.properties ?? {},
      validFrom: params.validFrom ?? null,
      validUntil: params.validUntil ?? null,
      observedAt,
      status: candidateStatus,
      assertionId: null,
      createdAt: now,
      updatedAt: now,
    };

    let assertion: RelationshipAssertionRecord | null = null;
    let review: RelationshipReviewRecord | null = null;
    const meta = actorMeta(params.actor);

    await this.store.runInTransaction(async () => {
      await this.store.insertMention(mention);
      await this.store.insertCandidate(candidate);

      if (shouldAutoAccept && validation.predicate && validation.canonicalSubjectId && validation.canonicalObjectId) {
        assertion = await this.upsertAssertionWithEvidenceInternal({
          tenantScope,
          subjectEntityId: validation.canonicalSubjectId,
          objectEntityId: validation.canonicalObjectId,
          predicateUri: validation.predicate.uri,
          predicateKey: validation.predicate.predicateKey,
          isSymmetric: validation.isSymmetric,
          isTransitive: validation.isTransitive,
          inversePredicateUri: validation.inversePredicateUri,
          ontologyId: chain.ontology.ontologyId,
          ontologyVersionId: chain.activeVersion.versionId,
          assertionKind: params.isInference ? 'inferred' : 'direct',
          extractionConfidence: mention.extractionConfidence,
          entityLinkingConfidence,
          evidenceQuality,
          properties: params.properties ?? {},
          validFrom: params.validFrom ?? null,
          validUntil: params.validUntil ?? null,
          mention,
          provenance: params.provenance,
          sourceGroupKey,
          tier,
          evidenceKind: params.evidenceKind,
          polarity: params.polarity,
          actor: params.actor,
          now,
        });
        candidate.assertionId = assertion.assertionId;
        await this.store.updateCandidateStatus(candidate.candidateId, 'accepted', assertion.assertionId, now);
      } else if (reviewKind) {
        // Special case: if contradictory observation targets an EXISTING assertion, attach evidence without overwriting!
        let existingAssertionId: string | null = null;
        if (
          params.polarity === 'contradicts' &&
          validation.predicate &&
          validation.canonicalSubjectId &&
          validation.canonicalObjectId
        ) {
          const key = computeAssertionKey(
            validation.canonicalSubjectId,
            validation.predicate.uri,
            validation.canonicalObjectId,
            validation.isSymmetric
          );
          const existing = await this.store.getAssertionByKey(tenantScope, key);
          if (existing) {
            existingAssertionId = existing.assertionId;
            assertion = await this.upsertAssertionWithEvidenceInternal({
              tenantScope,
              subjectEntityId: validation.canonicalSubjectId,
              objectEntityId: validation.canonicalObjectId,
              predicateUri: validation.predicate.uri,
              predicateKey: validation.predicate.predicateKey,
              isSymmetric: validation.isSymmetric,
              isTransitive: validation.isTransitive,
              inversePredicateUri: validation.inversePredicateUri,
              ontologyId: chain.ontology.ontologyId,
              ontologyVersionId: chain.activeVersion.versionId,
              assertionKind: existing.assertionKind,
              extractionConfidence: mention.extractionConfidence,
              entityLinkingConfidence,
              evidenceQuality,
              properties: {},
              validFrom: params.validFrom ?? null,
              validUntil: params.validUntil ?? null,
              mention,
              provenance: params.provenance,
              sourceGroupKey,
              tier,
              evidenceKind: params.evidenceKind,
              polarity: 'contradicts',
              actor: params.actor,
              now,
            });
          }
        }

        review = {
          reviewId: newId('grrv'),
          tenantScope,
          reviewKind,
          status: 'pending',
          candidateId: candidate.candidateId,
          assertionId: existingAssertionId,
          reason: reviewReason,
          evidence: {
            subjectText: mention.subjectText,
            predicateKey: candidate.proposedPredicateKey,
            objectText: mention.objectText,
            exactQuote: quote,
            sourceId: params.provenance.sourceId,
            validationIssues: validation.issues,
          },
          requestedByUserId: params.actor.userId,
          decidedByUserId: null,
          decisionNotes: null,
          decidedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        await this.store.insertReview(review);
        await this.store.recordHistory({
          historyId: newId('grhs'),
          tenantScope,
          assertionId: existingAssertionId,
          candidateId: candidate.candidateId,
          eventType: 'candidate.queued_for_review',
          actorType: meta.actorType,
          actorId: meta.actorId,
          reason: reviewReason,
          previousStatus: 'pending',
          newStatus: candidateStatus,
          metadata: {reviewId: review.reviewId, reviewKind},
          createdAt: now,
        });
      }
    });

    return {mention, candidate, assertion, review};
  }

  private async upsertAssertionWithEvidenceInternal(params: {
    tenantScope: string;
    subjectEntityId: string;
    objectEntityId: string;
    predicateUri: string;
    predicateKey: string;
    isSymmetric: boolean;
    isTransitive: boolean;
    inversePredicateUri: string | null;
    ontologyId: string;
    ontologyVersionId: string;
    assertionKind: AssertionKind;
    extractionConfidence: number;
    entityLinkingConfidence: number;
    evidenceQuality: number;
    properties: Record<string, unknown>;
    validFrom: string | null;
    validUntil: string | null;
    mention: RelationshipMentionRecord;
    provenance: SourceProvenanceInput;
    sourceGroupKey: string;
    tier: SourceReliabilityTier;
    evidenceKind: EvidenceKind;
    polarity: EvidencePolarity;
    actor: GieActor;
    now: string;
  }): Promise<RelationshipAssertionRecord> {
    const meta = actorMeta(params.actor);
    const assertionKey = computeAssertionKey(
      params.subjectEntityId,
      params.predicateUri,
      params.objectEntityId,
      params.isSymmetric
    );
    const existing = await this.store.getAssertionByKey(params.tenantScope, assertionKey);

    if (!existing) {
      const assertionId = newId('gras');
      const isSupport = params.polarity === 'supports';
      const verificationStatus: VerificationStatus = !isSupport
        ? 'contested'
        : params.assertionKind === 'inferred'
          ? 'unverified'
          : 'unverified';
      const signals: RelationshipSignalBreakdown = {
        extractionMethod: params.mention.extractionMethod,
        entityResolutionQuality: params.entityLinkingConfidence,
        sourceReliabilityTier: params.tier,
        evidenceSpecificity: params.mention.exactQuote.length >= 20 ? 0.85 : 0.65,
        isDirectEvidence: params.evidenceKind === 'direct' || params.evidenceKind === 'structured_api',
        independentCorroborationCount: isSupport ? 1 : 0,
        totalObservationCount: 1,
        contradictionCount: isSupport ? 0 : 1,
        temporalConsistent: true,
        ontologyCompatible: true,
        isSymmetric: params.isSymmetric,
        isTransitive: params.isTransitive,
        hasInverse: Boolean(params.inversePredicateUri),
        probabilityCalibrated: false,
        notes: [
          `Initial assertion created from source "${params.provenance.sourceId}" (${params.tier}).`,
          params.assertionKind === 'inferred'
            ? 'Inferred relationship — never auto-promoted to verified.'
            : 'Single-source assertion starts unverified pending independent corroboration or review.',
        ],
      };

      const assertion: RelationshipAssertionRecord = {
        assertionId,
        tenantScope: params.tenantScope,
        assertionKey,
        subjectEntityId: params.subjectEntityId,
        predicateUri: params.predicateUri,
        predicateKey: params.predicateKey,
        objectEntityId: params.objectEntityId,
        isSymmetric: params.isSymmetric,
        isTransitive: params.isTransitive,
        inversePredicateUri: params.inversePredicateUri,
        ontologyId: params.ontologyId,
        ontologyVersionId: params.ontologyVersionId,
        assertionKind: params.assertionKind,
        verificationStatus,
        extractionConfidence: params.extractionConfidence,
        entityLinkingConfidence: params.entityLinkingConfidence,
        evidenceQuality: params.evidenceQuality,
        overallAssessment: classifyOverallAssessment({
          validationValid: true,
          evidenceQuality: params.evidenceQuality,
          entityLinkingConfidence: params.entityLinkingConfidence,
          extractionConfidence: params.extractionConfidence,
          hasContradiction: !isSupport,
          independentCount: isSupport ? 1 : 0,
          isInference: params.assertionKind === 'inferred',
        }),
        probabilityCalibrated: false,
        observedAt: params.mention.observedAt,
        validFrom: params.validFrom,
        validUntil: params.validUntil,
        firstObservedAt: params.mention.observedAt,
        lastObservedAt: params.mention.observedAt,
        lastVerifiedAt: null,
        independentCorroborationCount: isSupport ? 1 : 0,
        totalObservationCount: 1,
        contradictionCount: isSupport ? 0 : 1,
        properties: params.properties,
        signals,
        createdByUserId: params.actor.userId,
        createdAt: params.now,
        updatedAt: params.now,
      };
      await this.store.insertAssertion(assertion);

      const evidence: RelationshipEvidenceRecord = {
        evidenceId: newId('grev'),
        tenantScope: params.tenantScope,
        assertionId,
        mentionId: params.mention.mentionId,
        sourceId: params.provenance.sourceId,
        sourceGroupKey: params.sourceGroupKey,
        sourceDocumentId: params.provenance.sourceDocumentId,
        rawArtifactId: params.provenance.rawArtifactId ?? null,
        rawArtifactVersionId: params.provenance.rawArtifactVersionId ?? null,
        evidenceRecordId: params.provenance.evidenceRecordId ?? null,
        temporalSnapshotId: params.provenance.temporalSnapshotId ?? null,
        exactQuote: params.mention.exactQuote,
        charStart: params.mention.charStart,
        charEnd: params.mention.charEnd,
        evidenceKind: params.evidenceKind,
        polarity: params.polarity,
        sourceReliabilityTier: params.tier,
        extractionMethod: params.mention.extractionMethod,
        algorithmVersion: params.mention.algorithmVersion,
        sourceRights: params.provenance.sourceRights ?? {},
        contentFingerprintSha256: params.mention.contentFingerprintSha256,
        observedAt: params.mention.observedAt,
        createdAt: params.now,
      };
      await this.store.insertEvidence(evidence);

      await this.store.insertObservation({
        observationId: newId('grob'),
        tenantScope: params.tenantScope,
        assertionId,
        evidenceId: evidence.evidenceId,
        sourceId: params.provenance.sourceId,
        sourceGroupKey: params.sourceGroupKey,
        contentFingerprintSha256: params.mention.contentFingerprintSha256,
        polarity: params.polarity,
        isIndependent: true,
        dedupReason: null,
        validFrom: params.validFrom,
        validUntil: params.validUntil,
        observedAt: params.mention.observedAt,
        createdAt: params.now,
      });

      for (const [key, value] of Object.entries(params.properties)) {
        await this.store.upsertProperty({
          propertyRowId: newId('grpr'),
          tenantScope: params.tenantScope,
          assertionId,
          propertyKey: key,
          dataType: typeof value,
          value,
          sourceEvidenceId: evidence.evidenceId,
          updatedAt: params.now,
        });
      }

      await this.store.recordHistory({
        historyId: newId('grhs'),
        tenantScope: params.tenantScope,
        assertionId,
        candidateId: null,
        eventType: 'assertion.created',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: `Created ${params.assertionKind} assertion from source "${params.provenance.sourceId}".`,
        previousStatus: null,
        newStatus: verificationStatus,
        metadata: {sourceId: params.provenance.sourceId, polarity: params.polarity, validFrom: params.validFrom, validUntil: params.validUntil},
        createdAt: params.now,
      });

      return assertion;
    }

    // Deduplication & Syndication / Echo-Chamber Protection on existing logical assertion
    const priorObs = await this.store.listObservations(params.tenantScope, existing.assertionId);
    const sameFingerprint = priorObs.find((o) => o.contentFingerprintSha256 === params.mention.contentFingerprintSha256);
    const sameSourceGroup = priorObs.find(
      (o) => o.sourceGroupKey === params.sourceGroupKey && o.polarity === params.polarity
    );

    const isIndependent = !sameFingerprint && !sameSourceGroup;
    const dedupReason = sameFingerprint
      ? 'duplicate_content_fingerprint_syndicated'
      : sameSourceGroup
        ? 'same_source_group_echo'
        : null;

    const evidence: RelationshipEvidenceRecord = {
      evidenceId: newId('grev'),
      tenantScope: params.tenantScope,
      assertionId: existing.assertionId,
      mentionId: params.mention.mentionId,
      sourceId: params.provenance.sourceId,
      sourceGroupKey: params.sourceGroupKey,
      sourceDocumentId: params.provenance.sourceDocumentId,
      rawArtifactId: params.provenance.rawArtifactId ?? null,
      rawArtifactVersionId: params.provenance.rawArtifactVersionId ?? null,
      evidenceRecordId: params.provenance.evidenceRecordId ?? null,
      temporalSnapshotId: params.provenance.temporalSnapshotId ?? null,
      exactQuote: params.mention.exactQuote,
      charStart: params.mention.charStart,
      charEnd: params.mention.charEnd,
      evidenceKind: params.evidenceKind,
      polarity: params.polarity,
      sourceReliabilityTier: params.tier,
      extractionMethod: params.mention.extractionMethod,
      algorithmVersion: params.mention.algorithmVersion,
      sourceRights: params.provenance.sourceRights ?? {},
      contentFingerprintSha256: params.mention.contentFingerprintSha256,
      observedAt: params.mention.observedAt,
      createdAt: params.now,
    };
    await this.store.insertEvidence(evidence);

    await this.store.insertObservation({
      observationId: newId('grob'),
      tenantScope: params.tenantScope,
      assertionId: existing.assertionId,
      evidenceId: evidence.evidenceId,
      sourceId: params.provenance.sourceId,
      sourceGroupKey: params.sourceGroupKey,
      contentFingerprintSha256: params.mention.contentFingerprintSha256,
      polarity: params.polarity,
      isIndependent,
      dedupReason,
      validFrom: params.validFrom,
      validUntil: params.validUntil,
      observedAt: params.mention.observedAt,
      createdAt: params.now,
    });

    const isSupport = params.polarity === 'supports';
    const nextTotal = existing.totalObservationCount + 1;
    const nextIndependent =
      isSupport && isIndependent
        ? existing.independentCorroborationCount + 1
        : existing.independentCorroborationCount;
    const nextContradictions = isSupport ? existing.contradictionCount : existing.contradictionCount + 1;

    // Non-destructive temporal merge: keep earliest known validFrom, record later validUntil only when closing
    const nextValidFrom = existing.validFrom ?? params.validFrom;
    const nextValidUntil = params.validUntil ?? existing.validUntil;

    const nextStatus: VerificationStatus =
      nextContradictions > 0
        ? 'contested'
        : existing.verificationStatus === 'verified'
          ? 'verified'
          : nextIndependent >= this.config.minIndependentSourcesForCorroborated &&
              existing.assertionKind !== 'inferred'
            ? 'corroborated'
            : existing.verificationStatus;

    const nextQuality = Number(Math.max(existing.evidenceQuality, params.evidenceQuality).toFixed(4));
    const nextAssessment = classifyOverallAssessment({
      validationValid: true,
      evidenceQuality: nextQuality,
      entityLinkingConfidence: Math.max(existing.entityLinkingConfidence, params.entityLinkingConfidence),
      extractionConfidence: Math.max(existing.extractionConfidence, params.extractionConfidence),
      hasContradiction: nextContradictions > 0,
      independentCount: nextIndependent,
      isInference: existing.assertionKind === 'inferred',
    });

    const mergedProps = {...existing.properties, ...params.properties};
    const nextSignals: RelationshipSignalBreakdown = {
      ...existing.signals,
      independentCorroborationCount: nextIndependent,
      totalObservationCount: nextTotal,
      contradictionCount: nextContradictions,
      notes: [
        ...(existing.signals.notes ?? []).slice(-6),
        dedupReason
          ? `Observation from "${params.provenance.sourceId}" recorded but deduplicated (${dedupReason}).`
          : `New ${params.polarity} observation from independent source "${params.provenance.sourceId}".`,
      ],
    };

    const nextLastObserved =
      params.mention.observedAt > existing.lastObservedAt ? params.mention.observedAt : existing.lastObservedAt;

    await this.store.updateAssertionAggregates({
      assertionId: existing.assertionId,
      verificationStatus: nextStatus,
      evidenceQuality: nextQuality,
      overallAssessment: nextAssessment,
      validFrom: nextValidFrom,
      validUntil: nextValidUntil,
      lastObservedAt: nextLastObserved,
      lastVerifiedAt: existing.lastVerifiedAt,
      independentCorroborationCount: nextIndependent,
      totalObservationCount: nextTotal,
      contradictionCount: nextContradictions,
      properties: mergedProps,
      signals: nextSignals,
      updatedAt: params.now,
    });

    for (const [key, value] of Object.entries(params.properties)) {
      await this.store.upsertProperty({
        propertyRowId: newId('grpr'),
        tenantScope: params.tenantScope,
        assertionId: existing.assertionId,
        propertyKey: key,
        dataType: typeof value,
        value,
        sourceEvidenceId: evidence.evidenceId,
        updatedAt: params.now,
      });
    }

    await this.store.recordHistory({
      historyId: newId('grhs'),
      tenantScope: params.tenantScope,
      assertionId: existing.assertionId,
      candidateId: null,
      eventType: !isSupport
        ? 'assertion.contradiction_recorded'
        : isIndependent
          ? 'assertion.corroborated'
          : 'assertion.duplicate_observation_recorded',
      actorType: meta.actorType,
      actorId: meta.actorId,
      reason: dedupReason
        ? `Duplicate/syndicated observation recorded (${dedupReason}).`
        : `${params.polarity} observation added from "${params.provenance.sourceId}".`,
      previousStatus: existing.verificationStatus,
      newStatus: nextStatus,
      metadata: {sourceId: params.provenance.sourceId, isIndependent, nextIndependent, nextContradictions},
      createdAt: params.now,
    });

    return (await this.store.getAssertionById(existing.assertionId))!;
  }

  // ---- Public Extraction & Assertion APIs ----

  async extractFromText(
    input: {
      text: string;
      provenance: SourceProvenanceInput;
      ontologyId?: string;
      language?: string;
      maxMentions?: number;
      autoAccept?: boolean;
      entityHints?: Array<{name: string; entityId?: string; typeUri?: string}>;
    },
    actor: GieActor
  ): Promise<{
    mentions: RelationshipMentionRecord[];
    candidates: RelationshipCandidateRecord[];
    assertions: RelationshipAssertionRecord[];
    reviews: RelationshipReviewRecord[];
  }> {
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    const rawRels = extractRelationshipMentionsFromText(input.text, {
      language: input.language,
      maxMentions: input.maxMentions,
    });

    for (const plugin of this.plugins) {
      try {
        const extra = await plugin.extract(input.text, input.language);
        rawRels.push(...extra);
      } catch {
        // Optional plugin failures must never break deterministic extraction
      }
    }

    const hintMap = new Map<string, {entityId?: string; typeUri?: string}>();
    for (const h of input.entityHints ?? []) {
      if (h.name?.trim()) {
        hintMap.set(h.name.trim().toLowerCase(), {entityId: h.entityId, typeUri: h.typeUri});
      }
    }

    const mentions: RelationshipMentionRecord[] = [];
    const candidates: RelationshipCandidateRecord[] = [];
    const assertions: RelationshipAssertionRecord[] = [];
    const reviews: RelationshipReviewRecord[] = [];

    for (const rel of rawRels) {
      const subjHint = hintMap.get(rel.subjectText.trim().toLowerCase());
      const objHint = hintMap.get(rel.objectText.trim().toLowerCase());
      const outcome = await this.processCandidate({
        provenance: input.provenance,
        ontologyId,
        subjectText: rel.subjectText,
        predicateText: rel.predicateText,
        predicateKeyOrUri: rel.predicateKey,
        objectText: rel.objectText,
        subjectEntityId: subjHint?.entityId,
        subjectTypeUri: subjHint?.typeUri,
        objectEntityId: objHint?.entityId,
        objectTypeUri: objHint?.typeUri,
        exactQuote: rel.exactQuote,
        validFrom: rel.validFrom,
        validUntil: rel.validUntil,
        charStart: rel.charStart,
        charEnd: rel.charEnd,
        language: rel.language,
        extractionMethod: rel.extractionMethod,
        algorithmVersion: RELATIONSHIP_EXTRACTOR_VERSION,
        extractionConfidence: rel.extractionConfidence,
        evidenceKind: rel.evidenceKind,
        polarity: rel.polarity,
        isInference: rel.isInference,
        ambiguous: rel.ambiguous,
        autoAccept: input.autoAccept,
        actor,
      });
      mentions.push(outcome.mention);
      candidates.push(outcome.candidate);
      if (outcome.assertion) assertions.push(outcome.assertion);
      if (outcome.review) reviews.push(outcome.review);
    }

    return {mentions, candidates, assertions, reviews};
  }

  async ingestStructuredRelationship(
    input: {
      relationship: StructuredRelationshipInput;
      provenance: SourceProvenanceInput;
      ontologyId?: string;
      autoAccept?: boolean;
    },
    actor: GieActor
  ) {
    const rel = input.relationship;
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    return this.processCandidate({
      provenance: input.provenance,
      ontologyId,
      subjectText: rel.subjectName ?? rel.subjectEntityId ?? '',
      predicateText: rel.predicateKeyOrUri,
      predicateKeyOrUri: rel.predicateKeyOrUri,
      objectText: rel.objectName ?? rel.objectEntityId ?? '',
      subjectEntityId: rel.subjectEntityId,
      subjectTypeUri: rel.subjectTypeUri,
      objectEntityId: rel.objectEntityId,
      objectTypeUri: rel.objectTypeUri,
      exactQuote: rel.exactQuote,
      properties: rel.properties,
      validFrom: rel.validFrom ?? null,
      validUntil: rel.validUntil ?? null,
      charStart: rel.charStart ?? null,
      charEnd: rel.charEnd ?? null,
      blockId: rel.blockId ?? null,
      language: rel.language,
      extractionMethod: rel.isInference ? 'structured:inferred' : 'structured:api_or_source',
      algorithmVersion: RELATIONSHIP_EXTRACTOR_VERSION,
      extractionConfidence: rel.extractionConfidence ?? 0.94,
      evidenceKind: rel.evidenceKind ?? (rel.isInference ? 'inferred' : 'structured_api'),
      polarity: rel.polarity ?? 'supports',
      isInference: Boolean(rel.isInference),
      autoAccept: input.autoAccept,
      actor,
    });
  }

  // ---- Non-Destructive Temporal Update & Contradiction Flagging ----

  async endRelationship(
    assertionId: string,
    input: {validUntil: string; reason: string; provenance?: SourceProvenanceInput; exactQuote?: string},
    actor: GieActor
  ): Promise<RelationshipAssertionRecord> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role is required to update relationship validity.', 403, 'INSUFFICIENT_ROLE');
    }
    const existing = await this.store.getAssertionById(assertionId);
    if (!existing || existing.tenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Relationship assertion not found.', 404, 'ASSERTION_NOT_FOUND');
    }
    if (Number.isNaN(Date.parse(input.validUntil))) {
      throw new GieError(`Invalid validUntil timestamp "${input.validUntil}".`, 400, 'INVALID_TIMESTAMP');
    }
    if (existing.validFrom && Date.parse(existing.validFrom) > Date.parse(input.validUntil)) {
      throw new GieError('validUntil must not precede validFrom.', 400, 'TEMPORAL_RANGE_INVALID');
    }
    const now = new Date().toISOString();
    const meta = actorMeta(actor);

    await this.store.runInTransaction(async () => {
      await this.store.updateAssertionAggregates({
        assertionId,
        verificationStatus: existing.verificationStatus,
        evidenceQuality: existing.evidenceQuality,
        overallAssessment: existing.overallAssessment,
        validFrom: existing.validFrom,
        validUntil: input.validUntil,
        lastObservedAt: now,
        lastVerifiedAt: existing.lastVerifiedAt,
        independentCorroborationCount: existing.independentCorroborationCount,
        totalObservationCount: existing.totalObservationCount,
        contradictionCount: existing.contradictionCount,
        properties: existing.properties,
        signals: existing.signals,
        updatedAt: now,
      });

      await this.store.recordHistory({
        historyId: newId('grhs'),
        tenantScope: existing.tenantScope,
        assertionId,
        candidateId: null,
        eventType: 'assertion.temporal_ended',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: input.reason.trim(),
        previousStatus: existing.verificationStatus,
        newStatus: existing.verificationStatus,
        metadata: {previousValidUntil: existing.validUntil, newValidUntil: input.validUntil},
        createdAt: now,
      });
    });

    return (await this.store.getAssertionById(assertionId))!;
  }

  async flagContradiction(
    assertionId: string,
    input: {reason: string; exactQuote: string; provenance: SourceProvenanceInput},
    actor: GieActor
  ): Promise<{assertion: RelationshipAssertionRecord; review: RelationshipReviewRecord}> {
    const existing = await this.store.getAssertionById(assertionId);
    if (!existing || existing.tenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Relationship assertion not found.', 404, 'ASSERTION_NOT_FOUND');
    }
    const now = new Date().toISOString();
    const sourceGroupKey = deriveSourceGroupKey(input.provenance);
    const tier: SourceReliabilityTier = input.provenance.sourceReliabilityTier ?? 'standard';
    const fp = computeContentFingerprint(input.exactQuote, existing.subjectEntityId, existing.predicateKey, existing.objectEntityId);

    const fakeMention: RelationshipMentionRecord = {
      mentionId: newId('grmn'),
      tenantScope: existing.tenantScope,
      sourceId: input.provenance.sourceId,
      sourceGroupKey,
      sourceDocumentId: input.provenance.sourceDocumentId,
      rawArtifactId: input.provenance.rawArtifactId ?? null,
      rawArtifactVersionId: input.provenance.rawArtifactVersionId ?? null,
      temporalSnapshotId: input.provenance.temporalSnapshotId ?? null,
      blockId: null,
      charStart: null,
      charEnd: null,
      exactQuote: input.exactQuote,
      subjectText: existing.subjectEntityId,
      predicateText: existing.predicateKey,
      objectText: existing.objectEntityId,
      subjectEntityId: existing.subjectEntityId,
      objectEntityId: existing.objectEntityId,
      subjectLinkingConfidence: 1,
      objectLinkingConfidence: 1,
      language: detectLanguageHint(input.exactQuote),
      script: detectScript(input.exactQuote),
      extractionMethod: 'manual:contradiction_flag',
      algorithmVersion: RELATIONSHIP_EXTRACTOR_VERSION,
      extractionConfidence: 0.9,
      contentFingerprintSha256: fp,
      sourceRights: input.provenance.sourceRights ?? {},
      isInference: false,
      observedAt: input.provenance.observedAt ?? now,
      createdAt: now,
    };

    let updated!: RelationshipAssertionRecord;
    let review!: RelationshipReviewRecord;
    await this.store.runInTransaction(async () => {
      await this.store.insertMention(fakeMention);
      updated = await this.upsertAssertionWithEvidenceInternal({
        tenantScope: existing.tenantScope,
        subjectEntityId: existing.subjectEntityId,
        objectEntityId: existing.objectEntityId,
        predicateUri: existing.predicateUri,
        predicateKey: existing.predicateKey,
        isSymmetric: existing.isSymmetric,
        isTransitive: existing.isTransitive,
        inversePredicateUri: existing.inversePredicateUri,
        ontologyId: existing.ontologyId,
        ontologyVersionId: existing.ontologyVersionId,
        assertionKind: existing.assertionKind,
        extractionConfidence: 0.9,
        entityLinkingConfidence: 1,
        evidenceQuality: computeEvidenceQuality({
          tier,
          evidenceKind: 'direct',
          exactQuote: input.exactQuote,
          hasRawVaultRef: Boolean(input.provenance.rawArtifactId),
          isInference: false,
        }),
        properties: {},
        validFrom: null,
        validUntil: null,
        mention: fakeMention,
        provenance: input.provenance,
        sourceGroupKey,
        tier,
        evidenceKind: 'direct',
        polarity: 'contradicts',
        actor,
        now,
      });

      review = {
        reviewId: newId('grrv'),
        tenantScope: existing.tenantScope,
        reviewKind: 'conflicting_evidence',
        status: 'pending',
        candidateId: null,
        assertionId: existing.assertionId,
        reason: input.reason.trim(),
        evidence: {sourceId: input.provenance.sourceId, exactQuote: input.exactQuote},
        requestedByUserId: actor.userId,
        decidedByUserId: null,
        decisionNotes: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.store.insertReview(review);
    });

    return {assertion: updated, review};
  }

  // ---- Review Workflow ----

  async listCandidates(actor: GieActor, status?: RelationshipCandidateStatus, limit = 50) {
    return this.store.listCandidates(tenantScopeFor(actor.tenantId), {status, limit});
  }

  async listReviews(actor: GieActor, status?: RelationshipReviewStatus, limit = 50) {
    return this.store.listReviews(tenantScopeFor(actor.tenantId), status, limit);
  }

  async decideReview(
    reviewId: string,
    input: {decision: 'approved' | 'rejected' | 'deferred'; notes: string},
    actor: GieActor
  ): Promise<{review: RelationshipReviewRecord; assertion: RelationshipAssertionRecord | null}> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role is required to decide relationship reviews.', 403, 'INSUFFICIENT_ROLE');
    }
    const review = await this.store.getReviewById(reviewId);
    if (!review || review.tenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Relationship review item not found.', 404, 'REVIEW_NOT_FOUND');
    }
    const now = new Date().toISOString();
    const meta = actorMeta(actor);
    let assertion: RelationshipAssertionRecord | null = null;

    await this.store.runInTransaction(async () => {
      await this.store.decideReview(reviewId, input.decision, meta.actorId, input.notes.trim(), now);

      if (review.candidateId) {
        const cand = await this.store.getCandidateById(review.candidateId);
        if (cand && input.decision === 'rejected') {
          await this.store.updateCandidateStatus(cand.candidateId, 'rejected', null, now);
        } else if (cand && input.decision === 'approved') {
          if (!cand.validationValid || !cand.subjectEntityId || !cand.objectEntityId || !cand.predicateUri) {
            throw new GieError(
              'Cannot approve a candidate that fails ontology validation or has unresolved entities.',
              422,
              'CANDIDATE_NOT_APPROVABLE',
              cand.validationIssues
            );
          }
          const mention = await this.store.getMentionById(cand.mentionId);
          if (!mention) throw new GieError('Source mention missing for candidate.', 500, 'MENTION_MISSING');
          const chain = await this.ontologyService.resolveOntologyChain(cand.ontologyId, actor);
          const pred = chain.predicatesByUri.get(cand.predicateUri);
          assertion = await this.upsertAssertionWithEvidenceInternal({
            tenantScope: cand.tenantScope,
            subjectEntityId: cand.subjectEntityId,
            objectEntityId: cand.objectEntityId,
            predicateUri: cand.predicateUri,
            predicateKey: cand.proposedPredicateKey,
            isSymmetric: Boolean(pred?.isSymmetric || pred?.directionality === 'symmetric'),
            isTransitive: Boolean(pred?.isTransitive),
            inversePredicateUri: pred?.inversePredicateUri ?? null,
            ontologyId: cand.ontologyId,
            ontologyVersionId: cand.ontologyVersionId,
            assertionKind: cand.candidateKind === 'inferred' ? 'inferred' : 'direct',
            extractionConfidence: cand.extractionConfidence,
            entityLinkingConfidence: cand.entityLinkingConfidence,
            evidenceQuality: cand.evidenceQuality,
            properties: cand.properties,
            validFrom: cand.validFrom,
            validUntil: cand.validUntil,
            mention,
            provenance: {
              sourceId: mention.sourceId,
              sourceGroupKey: mention.sourceGroupKey,
              sourceDocumentId: mention.sourceDocumentId,
              rawArtifactId: mention.rawArtifactId,
              rawArtifactVersionId: mention.rawArtifactVersionId,
              temporalSnapshotId: mention.temporalSnapshotId,
              sourceRights: mention.sourceRights,
              observedAt: mention.observedAt,
            },
            sourceGroupKey: mention.sourceGroupKey,
            tier: 'standard',
            evidenceKind: cand.candidateKind === 'inferred' ? 'inferred' : 'direct',
            polarity: 'supports',
            actor,
            now,
          });
          await this.store.updateCandidateStatus(cand.candidateId, 'accepted', assertion.assertionId, now);
        }
      }

      if (review.assertionId && input.decision === 'approved') {
        const existing = await this.store.getAssertionById(review.assertionId);
        if (existing) {
          await this.store.updateAssertionAggregates({
            assertionId: existing.assertionId,
            verificationStatus: 'verified',
            evidenceQuality: existing.evidenceQuality,
            overallAssessment: existing.overallAssessment,
            validFrom: existing.validFrom,
            validUntil: existing.validUntil,
            lastObservedAt: existing.lastObservedAt,
            lastVerifiedAt: now,
            independentCorroborationCount: existing.independentCorroborationCount,
            totalObservationCount: existing.totalObservationCount,
            contradictionCount: existing.contradictionCount,
            properties: existing.properties,
            signals: existing.signals,
            updatedAt: now,
          });
          assertion = (await this.store.getAssertionById(existing.assertionId))!;
        }
      }

      await this.store.recordHistory({
        historyId: newId('grhs'),
        tenantScope: review.tenantScope,
        assertionId: assertion?.assertionId ?? review.assertionId,
        candidateId: review.candidateId,
        eventType: `review.${input.decision}`,
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: input.notes.trim() || `Review ${input.decision}.`,
        previousStatus: review.status,
        newStatus: input.decision,
        metadata: {reviewId, reviewKind: review.reviewKind},
        createdAt: now,
      });
    });

    const updatedReview = (await this.store.getReviewById(reviewId))!;
    return {review: updatedReview, assertion};
  }

  // ---- Reads & Graph Queries ----

  async getRelationshipProfile(assertionId: string, actor: GieActor): Promise<RelationshipProfile> {
    const a = await this.store.getAssertionById(assertionId);
    if (!a || (a.tenantScope !== 'global' && a.tenantScope !== tenantScopeFor(actor.tenantId))) {
      throw new GieError('Relationship assertion not found.', 404, 'ASSERTION_NOT_FOUND');
    }
    const [evMap, observations, propertiesList] = await Promise.all([
      this.store.listEvidenceForAssertions(tenantScopeFor(actor.tenantId), [assertionId], a.tenantScope === 'global'),
      this.store.listObservations(a.tenantScope, assertionId),
      this.store.listProperties(assertionId),
    ]);
    return {
      ...a,
      evidence: evMap.get(assertionId) ?? [],
      observations,
      propertiesList,
    };
  }

  async getEntityRelationships(
    entityId: string,
    direction: 'outgoing' | 'incoming' | 'both',
    opts: {
      predicateKeys?: string[];
      asOf?: string;
      includeEvidence?: boolean;
      includeDeprecated?: boolean;
      limit?: number;
      offset?: number;
    },
    actor: GieActor
  ): Promise<GraphEdgeResult[]> {
    const entity = await this.entityService.getEntityProfile(entityId, actor);
    this.assertCanReadEntity(entity.tenantScope, actor);
    const tenantScope = tenantScopeFor(actor.tenantId);

    const rows = await this.store.getAdjacentAssertions({
      tenantScope,
      includeGlobal: true,
      entityIds: [entityId],
      direction,
      predicateKeys: opts.predicateKeys,
      includeDeprecated: opts.includeDeprecated,
      limit: Math.min(200, Math.max(1, opts.limit ?? 50)),
      offset: opts.offset,
    });

    const filtered = rows.filter((a) => isAssertionValidForTemporalFilter(a, {asOf: opts.asOf}));
    const evMap = opts.includeEvidence
      ? await this.store.listEvidenceForAssertions(tenantScope, filtered.map((a) => a.assertionId), true)
      : new Map<string, RelationshipEvidenceRecord[]>();

    return filtered.map((a) => {
      const isOut = a.subjectEntityId === entityId || (a.isSymmetric && direction === 'outgoing');
      const ev = evMap.get(a.assertionId);
      return {
        assertion: a,
        direction: isOut ? 'outgoing' : 'incoming',
        fromEntityId: entityId,
        toEntityId: a.subjectEntityId === entityId ? a.objectEntityId : a.subjectEntityId,
        evidenceCount: ev ? ev.length : a.totalObservationCount,
        ...(ev ? {evidence: ev} : {}),
      };
    });
  }

  async getRelationshipHistory(assertionId: string, actor: GieActor, limit = 100): Promise<RelationshipHistoryRecord[]> {
    const a = await this.store.getAssertionById(assertionId);
    if (!a || (a.tenantScope !== 'global' && a.tenantScope !== tenantScopeFor(actor.tenantId))) {
      throw new GieError('Relationship assertion not found.', 404, 'ASSERTION_NOT_FOUND');
    }
    return this.store.listHistory(a.tenantScope, assertionId, limit);
  }

  async traverseGraph(
    input: Omit<GraphTraversalInput, 'tenantScope'>,
    actor: GieActor
  ): Promise<GraphTraversalResult> {
    // Verify caller is authorized to view the root entity (fail-closed 404 across tenants)
    await this.entityService.getEntityProfile(input.rootEntityId, actor);
    if (input.targetEntityId) {
      await this.entityService.getEntityProfile(input.targetEntityId, actor);
    }
    return this.graphEngine.traverse({
      ...input,
      tenantScope: tenantScopeFor(actor.tenantId),
      includeGlobal: input.includeGlobal ?? true,
    });
  }
}
