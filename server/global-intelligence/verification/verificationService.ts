/**
 * OriginZero GIE-05 — Verification, Contradiction Detection & Evidence-Based Reasoning Service.
 *
 * Reuses:
 * - GIE-02 `OntologyService` + `validateTripleSignature`
 * - GIE-03 `EntityService` (preserving strict anti-false-merge & merged tombstone checks)
 * - GIE-04 `RelationshipService` (read-only assertions & evidence grounding)
 * - Optional OriginZero `EvidenceService` (read-only lookup of existing evidence records)
 *
 * Strict guarantees:
 * - Tenant isolation (`tenant_scope = 'tenant:<tenantId>'`), fail-closed 404 cross-tenant.
 * - Admin/owner role checks on human review decisions (`403 INSUFFICIENT_ROLE` for viewers).
 * - Automated systems & LLM flags CANNOT self-approve or bypass review.
 * - Immutable append-only assessment history; original observations & conflicts are preserved.
 * - Zero writes to `mi_kg_entities`, `mi_kg_edges`, `mi_chunk_embeddings`, Raw Vault, or `IntelligenceEngine.retrieve()`.
 */
import crypto from 'node:crypto';
import type {EvidenceService} from '../../model-intelligence/evidence/evidenceService.ts';
import type {EntityService} from '../entity-resolution/entityService.ts';
import type {OntologyService} from '../ontologyService.ts';
import {validateTripleSignature} from '../ontologyValidator.ts';
import {runDeterministicReasoning} from '../reasoning/reasoningEngine.ts';
import type {RelationshipService} from '../relationships/relationshipService.ts';
import {CORE_ONTOLOGY_ID} from '../seedOntologies.ts';
import {GieError, type GieActor} from '../types.ts';
import {VERIFICATION_ALGORITHM_VERSION, VERIFICATION_LIMITS} from './config.ts';
import {
  assessSourceContextually,
  computeEvidenceFingerprint,
  normalizeSourceGroupKey,
} from './sourceAssessor.ts';
import {evaluateFreshness} from '../freshness/freshnessEvaluator.ts';
import {
  runVerificationPipeline,
  stageNormalizeClaim,
  stageValidateEntityAndOntology,
} from './verificationPipeline.ts';
import {VerificationStore} from './verificationStore.ts';
import type {
  ClaimAssessmentRecord,
  ClaimDetail,
  ClaimEvidenceInput,
  ClaimEvidenceRecord,
  ClaimObservationRecord,
  ClaimRecord,
  ClaimVerificationStatus,
  ContradictionRecord,
  FreshnessEvaluation,
  ReasoningDerivationRecord,
  SourceAssessmentRecord,
  SubmitClaimInput,
  VerificationReviewKind,
  VerificationReviewRecord,
  VerificationReviewStatus,
} from './types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function tenantScopeFor(tenantId: string): string {
  return `tenant:${tenantId}`;
}

function isOrgReviewerRole(actor: GieActor): boolean {
  if (actor.isPlatformAdmin || actor.authMode === 'admin_key' || actor.authMode === 'preview_session') {
    return true;
  }
  const role = (actor.orgRole || '').toLowerCase();
  return role === 'owner' || role === 'admin';
}

function actorId(actor: GieActor): string {
  if (actor.apiKeyId) return `api_key:${actor.apiKeyId}`;
  return actor.userId || (actor.isPlatformAdmin ? 'admin_key' : 'unknown');
}

export interface VerificationServiceOptions {
  store?: VerificationStore;
  ontologyService: OntologyService;
  entityService: EntityService;
  relationshipService?: RelationshipService;
  evidenceService?: EvidenceService;
}

export class VerificationService {
  readonly store: VerificationStore;
  readonly ontologyService: OntologyService;
  readonly entityService: EntityService;
  readonly relationshipService?: RelationshipService;
  readonly evidenceService?: EvidenceService;

  constructor(options: VerificationServiceOptions) {
    this.store = options.store ?? new VerificationStore();
    this.ontologyService = options.ontologyService;
    this.entityService = options.entityService;
    this.relationshipService = options.relationshipService;
    this.evidenceService = options.evidenceService;
  }

  private async resolveEntityEndpoint(
    input: {entityId?: string | null; name?: string; typeUri?: string | null; contextText: string; ontologyId: string},
    actor: GieActor
  ): Promise<{
    entityId: string | null;
    label: string;
    typeUri: string | null;
    resolved: boolean;
    confidence: number;
    uncertaintyReason: string | null;
  }> {
    if (input.entityId) {
      try {
        const profile = await this.entityService.getEntityProfile(input.entityId, actor);
        const isMerged = profile.status === 'merged';
        return {
          entityId: profile.entityId,
          label: input.name?.trim() || profile.canonicalName,
          typeUri: profile.entityTypeUri,
          resolved: true,
          confidence: isMerged ? 0.65 : 1.0,
          uncertaintyReason: isMerged
            ? `Entity "${profile.canonicalName}" has merged status (merged into ${profile.mergedIntoEntityId ?? 'unknown'}).`
            : null,
        };
      } catch {
        return {
          entityId: null,
          label: input.name?.trim() || input.entityId,
          typeUri: input.typeUri ?? null,
          resolved: false,
          confidence: 0,
          uncertaintyReason: `Referenced entity ID "${input.entityId}" not found or inaccessible in tenant scope.`,
        };
      }
    }

    if (!input.name?.trim()) {
      return {
        entityId: null,
        label: '',
        typeUri: input.typeUri ?? null,
        resolved: false,
        confidence: 0,
        uncertaintyReason: 'Missing entity identifier and name.',
      };
    }

    const res = await this.entityService.resolveEntity(
      {
        name: input.name.trim(),
        proposedTypeUri: input.typeUri ?? null,
        contextText: input.contextText,
        ontologyId: input.ontologyId,
        persist: false,
        autoQueueReview: false,
      },
      actor
    );

    if ((res.decision === 'EXACT_MATCH' || res.decision === 'HIGH_CONFIDENCE_MATCH') && res.selectedEntityId) {
      const matched = res.candidates.find((c) => c.entityId === res.selectedEntityId);
      return {
        entityId: res.selectedEntityId,
        label: matched?.canonicalName ?? input.name.trim(),
        typeUri: matched?.entityTypeUri ?? input.typeUri ?? null,
        resolved: true,
        confidence: Math.max(0.85, res.score),
        uncertaintyReason: null,
      };
    }

    const uncertainty =
      res.decision === 'AMBIGUOUS' || res.decision === 'CONFLICTING_IDENTIFIERS' || res.decision === 'HUMAN_REVIEW_REQUIRED'
        ? `Entity resolution decision for "${input.name}" was ${res.decision}.`
        : null;

    return {
      entityId: null,
      label: input.name.trim(),
      typeUri: input.typeUri ?? res.candidates[0]?.entityTypeUri ?? null,
      resolved: false,
      confidence: res.selectedEntityId ? Math.min(0.75, res.score) : 0.2,
      uncertaintyReason: uncertainty,
    };
  }

  private async persistEvidenceAndSourceAssessments(params: {
    tenantScope: string;
    claim: ClaimRecord;
    evidenceInputs: ClaimEvidenceInput[];
    now: string;
    existingEvidence: ClaimEvidenceRecord[];
  }): Promise<{inserted: ClaimEvidenceRecord[]; sourceAssessments: SourceAssessmentRecord[]}> {
    const inserted: ClaimEvidenceRecord[] = [];
    const sourceAssessments: SourceAssessmentRecord[] = [];
    const existingFingerprints = new Set(params.existingEvidence.map((e) => `${e.sourceId}|${e.contentFingerprintSha256}`));

    for (const evIn of params.evidenceInputs.slice(0, VERIFICATION_LIMITS.maxEvidencePerClaim)) {
      const quote = String(evIn.exactQuote ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
      if (!quote) continue;

      const fp = computeEvidenceFingerprint(quote, params.claim.normalizedStatement);
      const dedupKey = `${evIn.sourceId}|${fp}`;
      if (existingFingerprints.has(dedupKey)) {
        // Record duplicate observation for audit without duplicating evidence row
        await this.store.insertObservation({
          observationId: newId('gobs'),
          tenantScope: params.tenantScope,
          claimId: params.claim.claimId,
          sourceId: evIn.sourceId,
          sourceGroupKey: normalizeSourceGroupKey(evIn),
          sourceDocumentId: evIn.sourceDocumentId,
          originFingerprintSha256: fp,
          originalWording: params.claim.originalWording,
          extractionMethod: params.claim.extractionMethod,
          extractionVersion: params.claim.extractionVersion,
          polarity: evIn.polarity ?? 'supports',
          isIndependent: false,
          dedupReason: 'duplicate_source_quote_observation',
          observedAt: evIn.observedAt ?? params.now,
          publishedAt: evIn.publishedAt ?? null,
          reportedPeriod: evIn.reportedPeriod ?? null,
          createdAt: params.now,
        });
        continue;
      }
      existingFingerprints.add(dedupKey);

      const assessed = assessSourceContextually({
        evidence: {...evIn, exactQuote: quote},
        domainKey: params.claim.domainKey,
        predicateKey: params.claim.predicateKey,
        isSelfReported: params.claim.qualifierScope?.isSelfReported,
        subjectLabel: params.claim.subjectLabel,
      });

      const srcRecord: SourceAssessmentRecord = {
        assessmentId: newId('gsra'),
        tenantScope: params.tenantScope,
        ...assessed.assessment,
        assessedAt: params.now,
      };
      await this.store.insertSourceAssessment(srcRecord);
      sourceAssessments.push(srcRecord);

      const obs: ClaimObservationRecord = {
        observationId: newId('gobs'),
        tenantScope: params.tenantScope,
        claimId: params.claim.claimId,
        sourceId: evIn.sourceId,
        sourceGroupKey: srcRecord.sourceGroupKey,
        sourceDocumentId: evIn.sourceDocumentId,
        originFingerprintSha256: fp,
        originalWording: quote,
        extractionMethod: params.claim.extractionMethod,
        extractionVersion: params.claim.extractionVersion,
        polarity: evIn.polarity ?? 'supports',
        isIndependent: evIn.isOriginalPublication !== false && evIn.sourceRole !== 'syndicated',
        dedupReason: evIn.isOriginalPublication === false ? 'syndicated_republication' : null,
        observedAt: evIn.observedAt ?? params.now,
        publishedAt: evIn.publishedAt ?? null,
        reportedPeriod: evIn.reportedPeriod ?? params.claim.qualifierScope?.reportedPeriod ?? null,
        createdAt: params.now,
      };
      await this.store.insertObservation(obs);

      const evRecord: ClaimEvidenceRecord = {
        evidenceId: newId('gcev'),
        tenantScope: params.tenantScope,
        claimId: params.claim.claimId,
        observationId: obs.observationId,
        sourceId: evIn.sourceId,
        sourceGroupKey: srcRecord.sourceGroupKey,
        sourceDocumentId: evIn.sourceDocumentId,
        sourceOrganization: evIn.sourceOrganization ?? null,
        sourceRole: evIn.sourceRole ?? 'secondary',
        isOriginalPublication: evIn.isOriginalPublication !== false && evIn.sourceRole !== 'syndicated',
        originSourceId: evIn.originSourceId ?? null,
        derivedFromSourceIds: evIn.derivedFromSourceIds ?? [],
        rawArtifactId: evIn.rawArtifactId ?? null,
        rawArtifactVersionId: evIn.rawArtifactVersionId ?? null,
        evidenceRecordId: evIn.evidenceRecordId ?? null,
        temporalSnapshotId: evIn.temporalSnapshotId ?? null,
        relationshipEvidenceId: evIn.relationshipEvidenceId ?? null,
        exactQuote: quote,
        charStart: evIn.charStart ?? null,
        charEnd: evIn.charEnd ?? null,
        evidenceDirectness: evIn.evidenceDirectness ?? 'direct',
        polarity: evIn.polarity ?? 'supports',
        isIndependent: true,
        independenceReason: null,
        contentFingerprintSha256: fp,
        publishedAt: evIn.publishedAt ?? null,
        observedAt: evIn.observedAt ?? params.now,
        reportedPeriod: evIn.reportedPeriod ?? params.claim.qualifierScope?.reportedPeriod ?? null,
        isAudited: evIn.isAudited ?? null,
        isEstimate: evIn.isEstimate ?? null,
        geographicScope: evIn.geographicScope ?? params.claim.qualifierScope?.geographicScope ?? null,
        definitionNote: evIn.definitionNote ?? params.claim.qualifierScope?.definitionNote ?? null,
        sourceMetadata: evIn.sourceMetadata ?? {},
        sourceRights: evIn.sourceRights ?? {},
        qualityScore: assessed.evidenceQualityScore,
        createdAt: params.now,
      };
      await this.store.insertEvidence(evRecord);
      inserted.push(evRecord);
    }

    return {inserted, sourceAssessments};
  }

  /**
   * Submits a structured claim (entity-to-entity or entity-to-value), runs the 10-stage
   * verification pipeline, preserves all observations & contradictions, and optionally
   * queues human review.
   */
  async submitAndAssessClaim(
    input: SubmitClaimInput,
    actor: GieActor
  ): Promise<{
    claim: ClaimRecord;
    assessment: ClaimAssessmentRecord;
    contradictions: ContradictionRecord[];
    sourceAssessments: SourceAssessmentRecord[];
    review: VerificationReviewRecord | null;
  }> {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const now = new Date().toISOString();
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);

    const objectKind =
      input.objectKind ??
      (input.objectEntityId || input.objectName ? 'entity' : 'literal');
    const claimType =
      input.claimType ?? (objectKind === 'entity' ? 'entity_to_entity' : 'entity_to_value');

    if (objectKind === 'entity' && !input.objectEntityId && !input.objectName?.trim()) {
      throw new GieError('Entity-to-entity claims require objectEntityId or objectName.', 400, 'VALIDATION_ERROR');
    }
    if (
      objectKind === 'literal' &&
      !input.literalValueText?.trim() &&
      (input.literalNumericValue === null || input.literalNumericValue === undefined)
    ) {
      throw new GieError('Entity-to-value claims require literalValueText or literalNumericValue.', 400, 'VALIDATION_ERROR');
    }

    // Stage B — Entity & Ontology validation
    const subj = await this.resolveEntityEndpoint(
      {
        entityId: input.subjectEntityId,
        name: input.subjectName,
        typeUri: input.subjectTypeUri,
        contextText: input.originalWording,
        ontologyId,
      },
      actor
    );
    const obj =
      objectKind === 'entity'
        ? await this.resolveEntityEndpoint(
            {
              entityId: input.objectEntityId,
              name: input.objectName,
              typeUri: input.objectTypeUri,
              contextText: input.originalWording,
              ontologyId,
            },
            actor
          )
        : null;

    const normPredKey = input.predicateKey.trim().toUpperCase().replace(/\s+/g, '_');
    let predicate = input.predicateUri ? (chain.predicatesByUri.get(input.predicateUri) ?? null) : null;
    if (!predicate) {
      for (const p of chain.predicatesByUri.values()) {
        if (p.predicateKey.toUpperCase() === normPredKey) {
          predicate = p;
          break;
        }
      }
    }

    let ontologyValid = true;
    const ontologyIssues: string[] = [];
    if (objectKind === 'entity') {
      if (!predicate) {
        ontologyValid = false;
        ontologyIssues.push(`Predicate "${normPredKey}" is not registered in ontology "${ontologyId}".`);
      } else if (subj.typeUri && obj?.typeUri) {
        const tripleCheck = validateTripleSignature(chain, {
          subjectTypeUri: subj.typeUri,
          predicateUri: predicate.uri,
          objectTypeUri: obj.typeUri,
        });
        if (!tripleCheck.valid) {
          ontologyValid = false;
          for (const issue of tripleCheck.issues) ontologyIssues.push(issue.message);
        }
      }
    }

    // Stage A — Normalization
    const norm = stageNormalizeClaim({
      subjectLabel: subj.label || input.subjectName || input.subjectEntityId || '',
      predicateKey: normPredKey,
      objectKind,
      objectLabel: obj?.label ?? null,
      literalValueText: input.literalValueText ?? null,
      literalNumericValue: input.literalNumericValue ?? null,
      literalUnit: input.literalUnit ?? null,
      literalCurrency: input.literalCurrency ?? null,
      originalWording: input.originalWording,
    });

    const entityUncertaintyReason = subj.uncertaintyReason || obj?.uncertaintyReason || null;
    const entityResolutionConfidence =
      objectKind === 'entity'
        ? Math.min(subj.confidence, obj?.confidence ?? 0)
        : subj.confidence;

    const stageB = stageValidateEntityAndOntology({
      subjectResolved: subj.resolved,
      objectResolved: objectKind === 'entity' ? Boolean(obj?.resolved) : true,
      objectKind,
      ontologyValid,
      ontologyIssues,
      entityUncertaintyReason,
      entityResolutionConfidence,
    });

    // If GIE-04 relationship is referenced, pull its existing evidence read-only
    let relEvidenceInputs: ClaimEvidenceInput[] = [];
    if (input.sourceRelationshipId && this.relationshipService) {
      try {
        const relProfile = await this.relationshipService.getRelationshipProfile(input.sourceRelationshipId, actor);
        relEvidenceInputs = relProfile.evidence.map((re) => ({
          sourceId: re.sourceId,
          sourceGroupKey: re.sourceGroupKey,
          sourceDocumentId: re.sourceDocumentId,
          rawArtifactId: re.rawArtifactId,
          rawArtifactVersionId: re.rawArtifactVersionId,
          evidenceRecordId: re.evidenceRecordId,
          temporalSnapshotId: re.temporalSnapshotId,
          relationshipEvidenceId: re.evidenceId,
          exactQuote: re.exactQuote,
          charStart: re.charStart,
          charEnd: re.charEnd,
          evidenceDirectness: re.evidenceKind,
          polarity: re.polarity,
          observedAt: re.observedAt,
          sourceRole:
            re.sourceReliabilityTier === 'primary_regulatory' || re.sourceReliabilityTier === 'peer_reviewed'
              ? 'primary'
              : re.sourceReliabilityTier === 'weak_unverified'
                ? 'user_generated'
                : 'secondary',
          sourceRights: re.sourceRights,
        }));
      } catch {
        // Ignore if relationship is missing/inaccessible — never leak cross-tenant data
      }
    }

    const allEvidenceInputs = [...(input.evidence ?? []), ...relEvidenceInputs];

    // Check existing claim with identical normalized key (preserve history!)
    const scopeSuffix =
      input.qualifierScope?.reportedPeriod || input.qualifierScope?.geographicScope || input.validFrom || ''
        ? `|${input.qualifierScope?.reportedPeriod ?? ''}|${input.qualifierScope?.geographicScope ?? ''}|${input.validFrom ?? ''}|${input.validUntil ?? ''}`
        : '';
    const fullClaimKey = scopeSuffix
      ? `ck_${crypto.createHash('sha256').update(`${norm.claimKey}${scopeSuffix}`, 'utf8').digest('hex').slice(0, 24)}`
      : norm.claimKey;

    let claim = await this.store.getClaimByKey(tenantScope, fullClaimKey);
    const isNewClaim = !claim;
    const previousStatus: ClaimVerificationStatus | null = claim ? claim.verificationStatus : null;

    if (!claim) {
      claim = {
        claimId: newId('gclm'),
        tenantScope,
        claimKey: fullClaimKey,
        claimType,
        epistemicKind: input.epistemicKind ?? 'direct_observation',
        subjectEntityId: subj.entityId,
        subjectLabel: subj.label || input.subjectName || input.subjectEntityId || 'unknown',
        subjectTypeUri: subj.typeUri,
        predicateKey: normPredKey,
        predicateUri: predicate?.uri ?? input.predicateUri ?? null,
        objectKind,
        objectEntityId: obj?.entityId ?? null,
        objectLabel: obj?.label ?? null,
        objectTypeUri: obj?.typeUri ?? null,
        literalValueText: input.literalValueText ?? null,
        literalNumericValue:
          input.literalNumericValue !== undefined && input.literalNumericValue !== null
            ? Number(input.literalNumericValue)
            : null,
        literalUnit: input.literalUnit ?? null,
        literalCurrency: input.literalCurrency ?? null,
        literalDataType: input.literalDataType ?? null,
        qualifierScope: input.qualifierScope ?? {},
        normalizedStatement: norm.normalizedStatement,
        originalWording: norm.sanitizedOriginalWording,
        domainKey: input.domainKey ?? 'general',
        claimCategory: input.claimCategory ?? 'general',
        impactLevel: input.impactLevel ?? 'standard',
        ontologyId: chain.ontology.ontologyId,
        ontologyVersionId: chain.activeVersion.versionId,
        extractionMethod: input.extractionMethod ?? 'structured:api',
        extractionVersion: input.extractionVersion ?? VERIFICATION_ALGORITHM_VERSION,
        verificationStatus: 'UNASSESSED',
        freshnessStatus: 'UNKNOWN_FRESHNESS',
        reviewStatus: 'none',
        confidence: {
          extractionConfidence: input.extractionConfidence ?? 0.85,
          entityResolutionConfidence,
          sourceQualityAssessment: 0,
          evidenceDirectness: 0,
          corroborationQuality: 0,
          temporalConsistency: 0.5,
          contradictionSeverity: 0,
          overallVerificationScore: 0,
          probabilityCalibrated: false,
          formulaNote: 'Pending initial assessment.',
          limitations: [],
        },
        probabilityCalibrated: false,
        sourceRelationshipId: input.sourceRelationshipId ?? null,
        firstObservedAt: now,
        lastObservedAt: now,
        validFrom: input.validFrom ?? null,
        validUntil: input.validUntil ?? null,
        lastVerifiedAt: null,
        latestAssessmentId: null,
        createdByUserId: actor.userId,
        createdAt: now,
        updatedAt: now,
      };
    }

    let sourceAssessments: SourceAssessmentRecord[] = [];
    let assessment!: ClaimAssessmentRecord;
    let contradictions: ContradictionRecord[] = [];
    let review: VerificationReviewRecord | null = null;

    await this.store.runInTransaction(async () => {
      if (isNewClaim) {
        await this.store.insertClaim(claim!);
      }

      const existingEv = await this.store.listEvidenceForClaim(tenantScope, claim!.claimId);
      const persisted = await this.persistEvidenceAndSourceAssessments({
        tenantScope,
        claim: claim!,
        evidenceInputs: allEvidenceInputs,
        now,
        existingEvidence: existingEv,
      });
      sourceAssessments = persisted.sourceAssessments;

      const fullEvidence = [...existingEv, ...persisted.inserted];
      const peerClaims = await this.store.findPeerClaims(tenantScope, claim!.subjectEntityId, claim!.subjectLabel);

      const evaluated = runVerificationPipeline({
        claim: claim!,
        evidence: fullEvidence,
        peerClaims,
        stageA: norm.stageResult,
        stageB,
        extractionConfidence: input.extractionConfidence ?? 0.85,
        entityResolutionConfidence,
        ontologyValid,
        entityUncertaintyReason,
        llmSelfDeclaredVerified: Boolean(input.llmSelfDeclaredVerified),
        now,
      });

      // Persist updated independence flags on evidence items
      for (const ev of fullEvidence) {
        const ind = evaluated.independence.resultsById.get(ev.evidenceId);
        if (ind && (ind.isIndependent !== ev.isIndependent || ind.reason !== ev.independenceReason)) {
          await this.store.updateEvidenceIndependence(ev.evidenceId, ind.isIndependent, ind.reason);
        }
      }

      // Persist newly detected contradictions (avoid exact duplicate pairs)
      const existingContras = await this.store.listContradictionsForClaim(tenantScope, claim!.claimId);
      const existingKeys = new Set(
        existingContras.map((ec) => `${ec.contradictionType}|${ec.conflictingClaimId ?? ''}|${ec.conflictingEvidenceId ?? ''}`)
      );
      for (const c of evaluated.contradictions) {
        const ck = `${c.contradictionType}|${c.conflictingClaimId ?? ''}|${c.conflictingEvidenceId ?? ''}`;
        if (!existingKeys.has(ck)) {
          await this.store.insertContradiction(c);
          contradictions.push(c);
          existingKeys.add(ck);
        } else {
          contradictions.push(c);
        }
      }

      const assessmentId = newId('gasm');
      const nextVerifiedAt =
        evaluated.assignedStatus === 'VERIFIED' ? now : claim!.lastVerifiedAt;

      assessment = {
        assessmentId,
        tenantScope,
        claimId: claim!.claimId,
        previousStatus,
        assignedStatus: evaluated.assignedStatus,
        freshnessStatus: evaluated.freshness.status,
        epistemicKind: claim!.epistemicKind,
        confidence: evaluated.confidence,
        probabilityCalibrated: false,
        explanation: evaluated.explanation,
        stageResults: evaluated.stageResults,
        evidenceConsideredIds: fullEvidence.map((e) => e.evidenceId),
        evidenceExcluded: evaluated.evidenceExcluded,
        supportingSourceIds: evaluated.explanation.supportingSources,
        contradictingSourceIds: evaluated.explanation.contradictingSources,
        independentSupportCount: evaluated.explanation.independentSupportCount,
        independentContradictCount: evaluated.explanation.independentContradictCount,
        contradictionIds: contradictions.map((c) => c.contradictionId),
        ontologyVersionId: claim!.ontologyVersionId,
        assessorType: 'deterministic_pipeline',
        assessorId: VERIFICATION_ALGORITHM_VERSION,
        reason: evaluated.explanation.statusRationale,
        assessedAt: now,
      };
      await this.store.insertAssessment(assessment);

      const nextReviewStatus: VerificationReviewStatus = evaluated.reviewRequired ? 'pending' : claim!.reviewStatus;
      await this.store.updateClaimState({
        claimId: claim!.claimId,
        verificationStatus: evaluated.assignedStatus,
        freshnessStatus: evaluated.freshness.status,
        reviewStatus: nextReviewStatus,
        confidence: evaluated.confidence,
        lastObservedAt: now,
        lastVerifiedAt: nextVerifiedAt,
        latestAssessmentId: assessmentId,
        updatedAt: now,
      });

      if (evaluated.reviewRequired && evaluated.reviewKind) {
        review = {
          reviewId: newId('gvrv'),
          tenantScope,
          claimId: claim!.claimId,
          reviewKind: evaluated.reviewKind,
          status: 'pending',
          previousStatus: evaluated.assignedStatus,
          newStatus: null,
          reason: evaluated.reviewReason || 'Human verification required.',
          evidenceConsidered: fullEvidence.map((e) => e.evidenceId),
          requestedByUserId: actor.userId,
          reviewerId: null,
          reviewerOrgId: null,
          decisionReason: null,
          decidedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        await this.store.insertReview(review);
      }

      claim = {
        ...claim!,
        verificationStatus: evaluated.assignedStatus,
        freshnessStatus: evaluated.freshness.status,
        reviewStatus: nextReviewStatus,
        confidence: evaluated.confidence,
        lastObservedAt: now,
        lastVerifiedAt: nextVerifiedAt,
        latestAssessmentId: assessmentId,
        updatedAt: now,
      };
    });

    return {claim: claim!, assessment, contradictions, sourceAssessments, review};
  }

  async reassessClaim(
    claimId: string,
    input: {additionalEvidence?: ClaimEvidenceInput[]; reason?: string; now?: string},
    actor: GieActor
  ) {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const existing = await this.store.getClaimById(claimId);
    if (!existing || existing.tenantScope !== tenantScope) {
      throw new GieError('Claim not found.', 404, 'CLAIM_NOT_FOUND');
    }

    const now = input.now ?? new Date().toISOString();
    let assessment!: ClaimAssessmentRecord;
    let contradictions: ContradictionRecord[] = [];
    let updatedClaim!: ClaimRecord;

    await this.store.runInTransaction(async () => {
      const priorEv = await this.store.listEvidenceForClaim(tenantScope, claimId);
      const added = input.additionalEvidence?.length
        ? await this.persistEvidenceAndSourceAssessments({
            tenantScope,
            claim: existing,
            evidenceInputs: input.additionalEvidence,
            now,
            existingEvidence: priorEv,
          })
        : {inserted: [], sourceAssessments: []};

      const fullEvidence = [...priorEv, ...added.inserted];
      const peerClaims = await this.store.findPeerClaims(tenantScope, existing.subjectEntityId, existing.subjectLabel);

      const evaluated = runVerificationPipeline({
        claim: existing,
        evidence: fullEvidence,
        peerClaims,
        stageA: {stage: 'A', name: 'claim_normalization', outcome: 'pass', summary: 'Reusing canonical claim normalization.'},
        stageB: {stage: 'B', name: 'entity_and_ontology_validation', outcome: 'pass', summary: 'Reusing validated ontology version.'},
        extractionConfidence: existing.confidence.extractionConfidence || 0.85,
        entityResolutionConfidence: existing.confidence.entityResolutionConfidence || 0.85,
        ontologyValid: existing.verificationStatus !== 'REJECTED',
        now,
      });

      for (const ev of fullEvidence) {
        const ind = evaluated.independence.resultsById.get(ev.evidenceId);
        if (ind && (ind.isIndependent !== ev.isIndependent || ind.reason !== ev.independenceReason)) {
          await this.store.updateEvidenceIndependence(ev.evidenceId, ind.isIndependent, ind.reason);
        }
      }

      const existingContras = await this.store.listContradictionsForClaim(tenantScope, claimId);
      const existingKeys = new Set(
        existingContras.map((ec) => `${ec.contradictionType}|${ec.conflictingClaimId ?? ''}|${ec.conflictingEvidenceId ?? ''}`)
      );
      for (const c of evaluated.contradictions) {
        const ck = `${c.contradictionType}|${c.conflictingClaimId ?? ''}|${c.conflictingEvidenceId ?? ''}`;
        if (!existingKeys.has(ck)) {
          await this.store.insertContradiction(c);
          contradictions.push(c);
          existingKeys.add(ck);
        } else {
          contradictions.push(c);
        }
      }

      const assessmentId = newId('gasm');
      assessment = {
        assessmentId,
        tenantScope,
        claimId,
        previousStatus: existing.verificationStatus,
        assignedStatus: evaluated.assignedStatus,
        freshnessStatus: evaluated.freshness.status,
        epistemicKind: existing.epistemicKind,
        confidence: evaluated.confidence,
        probabilityCalibrated: false,
        explanation: evaluated.explanation,
        stageResults: evaluated.stageResults,
        evidenceConsideredIds: fullEvidence.map((e) => e.evidenceId),
        evidenceExcluded: evaluated.evidenceExcluded,
        supportingSourceIds: evaluated.explanation.supportingSources,
        contradictingSourceIds: evaluated.explanation.contradictingSources,
        independentSupportCount: evaluated.explanation.independentSupportCount,
        independentContradictCount: evaluated.explanation.independentContradictCount,
        contradictionIds: contradictions.map((c) => c.contradictionId),
        ontologyVersionId: existing.ontologyVersionId,
        assessorType: 'system_reassessment',
        assessorId: actorId(actor),
        reason: input.reason?.trim() || evaluated.explanation.statusRationale,
        assessedAt: now,
      };
      await this.store.insertAssessment(assessment);

      const nextVerifiedAt =
        evaluated.assignedStatus === 'VERIFIED' ? now : existing.lastVerifiedAt;
      await this.store.updateClaimState({
        claimId,
        verificationStatus: evaluated.assignedStatus,
        freshnessStatus: evaluated.freshness.status,
        reviewStatus: evaluated.reviewRequired ? 'pending' : existing.reviewStatus,
        confidence: evaluated.confidence,
        lastObservedAt: now,
        lastVerifiedAt: nextVerifiedAt,
        latestAssessmentId: assessmentId,
        updatedAt: now,
      });
      updatedClaim = (await this.store.getClaimById(claimId))!;
    });

    return {claim: updatedClaim, assessment, contradictions};
  }

  // ---- Reads ----

  async getClaimDetail(claimId: string, actor: GieActor): Promise<ClaimDetail> {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const claim = await this.store.getClaimById(claimId);
    if (!claim || claim.tenantScope !== tenantScope) {
      throw new GieError('Claim not found.', 404, 'CLAIM_NOT_FOUND');
    }

    const [evidence, observations, contradictions, assessments, reviews] = await Promise.all([
      this.store.listEvidenceForClaim(tenantScope, claimId),
      this.store.listObservations(tenantScope, claimId),
      this.store.listContradictionsForClaim(tenantScope, claimId),
      this.store.listAssessmentsForClaim(tenantScope, claimId, 5),
      this.store.listReviews(tenantScope, {claimId, limit: 20}),
    ]);

    const freshness = evaluateFreshness({
      claimCategory: claim.claimCategory,
      predicateKey: claim.predicateKey,
      validFrom: claim.validFrom,
      validUntil: claim.validUntil,
      lastVerifiedAt: claim.lastVerifiedAt,
      lastObservedAt: claim.lastObservedAt,
    });

    return {
      ...claim,
      supportingEvidence: evidence.filter((e) => e.polarity === 'supports'),
      contradictingEvidence: evidence.filter((e) => e.polarity === 'contradicts'),
      observations,
      contradictions,
      latestAssessment: assessments[0] ?? null,
      freshness,
      reviews,
    };
  }

  async listClaims(
    actor: GieActor,
    opts: {status?: ClaimVerificationStatus; predicateKey?: string; subjectEntityId?: string; limit?: number} = {}
  ): Promise<ClaimRecord[]> {
    return this.store.listClaims(tenantScopeFor(actor.tenantId), opts);
  }

  async getClaimHistory(claimId: string, actor: GieActor, limit = 100): Promise<ClaimAssessmentRecord[]> {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const claim = await this.store.getClaimById(claimId);
    if (!claim || claim.tenantScope !== tenantScope) {
      throw new GieError('Claim not found.', 404, 'CLAIM_NOT_FOUND');
    }
    return this.store.listAssessmentsForClaim(tenantScope, claimId, limit);
  }

  async getClaimFreshness(claimId: string, actor: GieActor, now?: string): Promise<FreshnessEvaluation> {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const claim = await this.store.getClaimById(claimId);
    if (!claim || claim.tenantScope !== tenantScope) {
      throw new GieError('Claim not found.', 404, 'CLAIM_NOT_FOUND');
    }
    return evaluateFreshness({
      claimCategory: claim.claimCategory,
      predicateKey: claim.predicateKey,
      validFrom: claim.validFrom,
      validUntil: claim.validUntil,
      lastVerifiedAt: claim.lastVerifiedAt,
      lastObservedAt: claim.lastObservedAt,
      now,
    });
  }

  async listSourceAssessments(actor: GieActor, sourceId?: string, limit = 100): Promise<SourceAssessmentRecord[]> {
    return this.store.listSourceAssessments(tenantScopeFor(actor.tenantId), sourceId, limit);
  }

  async listContradictions(actor: GieActor, onlyTrue = false, limit = 100): Promise<ContradictionRecord[]> {
    return this.store.listContradictions(tenantScopeFor(actor.tenantId), onlyTrue, limit);
  }

  // ---- Constrained Evidence-Based Reasoning ----

  async runReasoning(
    input: {
      claimIds?: string[];
      ruleIds?: string[];
      ontologyId?: string;
      includeRelationshipsForEntityId?: string;
      maxDerivations?: number;
    },
    actor: GieActor
  ): Promise<{derivations: ReasoningDerivationRecord[]; rejectedRules: string[]; missingClaimIds: string[]}> {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const chain = await this.ontologyService.resolveOntologyChain(input.ontologyId?.trim() || CORE_ONTOLOGY_ID, actor);

    const missingClaimIds: string[] = [];
    let claims: ClaimRecord[];
    if (input.claimIds && input.claimIds.length > 0) {
      claims = [];
      for (const cid of input.claimIds.slice(0, VERIFICATION_LIMITS.maxReasoningInputClaims)) {
        const c = await this.store.getClaimById(cid);
        if (!c || c.tenantScope !== tenantScope) {
          missingClaimIds.push(cid);
          continue;
        }
        claims.push(c);
      }
    } else {
      claims = await this.store.listClaims(tenantScope, {limit: VERIFICATION_LIMITS.maxReasoningInputClaims});
    }

    let relationships = [] as Awaited<ReturnType<RelationshipService['getEntityRelationships']>>[number]['assertion'][];
    if (input.includeRelationshipsForEntityId && this.relationshipService) {
      const edges = await this.relationshipService.getEntityRelationships(
        input.includeRelationshipsForEntityId,
        'both',
        {limit: 100},
        actor
      );
      relationships = edges.map((e) => e.assertion);
    }

    const result = runDeterministicReasoning({
      tenantScope,
      ruleIds: input.ruleIds,
      claims,
      relationships,
      ontologyVersionId: chain.activeVersion.versionId,
      maxDerivations: input.maxDerivations,
      derivedBy: actorId(actor),
    });

    for (const d of result.derivations) {
      await this.store.insertDerivation(d);
    }

    return {...result, missingClaimIds};
  }

  async listDerivations(actor: GieActor, limit = 100): Promise<ReasoningDerivationRecord[]> {
    return this.store.listDerivations(tenantScopeFor(actor.tenantId), limit);
  }

  // ---- Human Review Workflow ----

  async requestReview(
    claimId: string,
    input: {reviewKind: VerificationReviewKind; reason: string},
    actor: GieActor
  ): Promise<VerificationReviewRecord> {
    const tenantScope = tenantScopeFor(actor.tenantId);
    const claim = await this.store.getClaimById(claimId);
    if (!claim || claim.tenantScope !== tenantScope) {
      throw new GieError('Claim not found.', 404, 'CLAIM_NOT_FOUND');
    }
    const ev = await this.store.listEvidenceForClaim(tenantScope, claimId);
    const now = new Date().toISOString();
    const review: VerificationReviewRecord = {
      reviewId: newId('gvrv'),
      tenantScope,
      claimId,
      reviewKind: input.reviewKind,
      status: 'pending',
      previousStatus: claim.verificationStatus,
      newStatus: null,
      reason: input.reason.trim(),
      evidenceConsidered: ev.map((e) => e.evidenceId),
      requestedByUserId: actor.userId,
      reviewerId: null,
      reviewerOrgId: null,
      decisionReason: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.insertReview(review);
    return review;
  }

  async listReviews(
    actor: GieActor,
    opts: {claimId?: string; status?: Exclude<VerificationReviewStatus, 'none'>; limit?: number} = {}
  ): Promise<VerificationReviewRecord[]> {
    return this.store.listReviews(tenantScopeFor(actor.tenantId), opts);
  }

  async decideReview(
    reviewId: string,
    input: {decision: 'approved' | 'rejected' | 'deferred'; reason: string},
    actor: GieActor
  ): Promise<{review: VerificationReviewRecord; claim: ClaimRecord; assessment: ClaimAssessmentRecord}> {
    if (!isOrgReviewerRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to decide verification reviews.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }

    const tenantScope = tenantScopeFor(actor.tenantId);
    const review = await this.store.getReviewById(reviewId);
    if (!review || review.tenantScope !== tenantScope) {
      throw new GieError('Verification review item not found.', 404, 'REVIEW_NOT_FOUND');
    }

    const claim = await this.store.getClaimById(review.claimId);
    if (!claim || claim.tenantScope !== tenantScope) {
      throw new GieError('Claim not found.', 404, 'CLAIM_NOT_FOUND');
    }

    const now = new Date().toISOString();
    const newClaimStatus: ClaimVerificationStatus =
      input.decision === 'approved'
        ? claim.epistemicKind === 'direct_observation'
          ? 'VERIFIED'
          : 'INFERRED'
        : input.decision === 'rejected'
          ? 'REJECTED'
          : 'HUMAN_REVIEW_REQUIRED';

    let assessment!: ClaimAssessmentRecord;
    let updatedClaim!: ClaimRecord;
    let updatedReview!: VerificationReviewRecord;

    await this.store.runInTransaction(async () => {
      await this.store.updateReviewDecision({
        reviewId,
        status: input.decision,
        newClaimStatus,
        reviewerId: actorId(actor),
        reviewerOrgId: actor.tenantId,
        decisionReason: input.reason.trim(),
        decidedAt: now,
      });

      const assessmentId = newId('gasm');
      assessment = {
        assessmentId,
        tenantScope,
        claimId: claim.claimId,
        previousStatus: claim.verificationStatus,
        assignedStatus: newClaimStatus,
        freshnessStatus: newClaimStatus === 'VERIFIED' ? 'CURRENT_RECENTLY_VERIFIED' : claim.freshnessStatus,
        epistemicKind: claim.epistemicKind,
        confidence: claim.confidence,
        probabilityCalibrated: false,
        explanation: {
          evidenceConsideredCount: review.evidenceConsidered.length,
          evidenceExcluded: [],
          supportingSources: [],
          contradictingSources: [],
          independentSupportCount: 0,
          independentContradictCount: 0,
          duplicateOrSyndicatedCount: 0,
          assumptions: ['Human steward decision recorded with full audit attribution.'],
          remainingUncertainty: newClaimStatus === 'INFERRED' ? ['Approved inference remains distinguished from direct fact.'] : [],
          recommendedNextEvidence: [],
          statusRationale: `Human review ${input.decision} by ${actorId(actor)}: ${input.reason.trim()}`,
        },
        stageResults: [
          {
            stage: 'I',
            name: 'review_routing',
            outcome: 'pass',
            summary: `Review ${reviewId} decided as ${input.decision} by ${actorId(actor)}.`,
          },
          {
            stage: 'J',
            name: 'assessment_publication',
            outcome: 'pass',
            summary: 'Published immutable human-reviewed assessment preserving prior assessments.',
          },
        ],
        evidenceConsideredIds: review.evidenceConsidered,
        evidenceExcluded: [],
        supportingSourceIds: [],
        contradictingSourceIds: [],
        independentSupportCount: 0,
        independentContradictCount: 0,
        contradictionIds: [],
        ontologyVersionId: claim.ontologyVersionId,
        assessorType: 'human_reviewer',
        assessorId: actorId(actor),
        reason: input.reason.trim(),
        assessedAt: now,
      };
      await this.store.insertAssessment(assessment);

      await this.store.updateClaimState({
        claimId: claim.claimId,
        verificationStatus: newClaimStatus,
        freshnessStatus: newClaimStatus === 'VERIFIED' ? 'CURRENT_RECENTLY_VERIFIED' : claim.freshnessStatus,
        reviewStatus: input.decision,
        confidence: claim.confidence,
        lastObservedAt: claim.lastObservedAt,
        lastVerifiedAt: newClaimStatus === 'VERIFIED' ? now : claim.lastVerifiedAt,
        latestAssessmentId: assessmentId,
        updatedAt: now,
      });

      updatedClaim = (await this.store.getClaimById(claim.claimId))!;
      updatedReview = (await this.store.getReviewById(reviewId))!;
    });

    return {review: updatedReview, claim: updatedClaim, assessment};
  }
}
