/**
 * OriginZero GIE-03 — Governed Entity Intelligence & Resolution Service.
 *
 * Enforces:
 * - Strict tenant isolation (private tenant entities never leak across tenants
 *   or into global intelligence; cross-tenant probes fail closed with 404).
 * - Ontology validation via GIE-02 `OntologyService.resolveOntologyChain`.
 * - Non-destructive, reversible, auditable merges (never physically deletes entities).
 * - Safe entity splitting (reversing prior merges or detaching aliases/identifiers
 *   into a fresh canonical entity with complete lineage).
 * - Controlled permissions for merge/split/review approvals.
 * - Optional embedding adapter injection (reuses OriginZero's existing vector
 *   interface without migrating storage to pgvector or calling unconfigured APIs).
 */
import crypto from 'node:crypto';
import type {EmbeddingService} from '../../model-intelligence/embeddings/embeddingService.ts';
import type {OntologyService} from '../ontologyService.ts';
import {CORE_ONTOLOGY_ID} from '../seedOntologies.ts';
import {GieError, type GieActor} from '../types.ts';
import {DEFAULT_RESOLUTION_CONFIG, mergeResolutionConfig} from './config.ts';
import {recognizeEntityMentions} from './entityRecognizer.ts';
import {EntityStore} from './entityStore.ts';
import {generateBlockingKeys} from './lexicalSimilarity.ts';
import {normalizeEntityName, normalizeExternalIdentifier} from './normalization.ts';
import {
  decideResolution,
  prepareInputIdentifiers,
  scoreCandidate,
  type ResolveInputPayload,
} from './resolutionPipeline.ts';
import type {
  AliasKind,
  EntityAliasRecord,
  EntityContextProfile,
  EntityIdentifierRecord,
  EntityMentionRecord,
  EntityProfile,
  EntityRecord,
  EntityRelationHint,
  EntityReviewRecord,
  EntityStatus,
  ExternalIdentifierInput,
  IdentityHistoryRecord,
  MergeEventRecord,
  MergeSnapshot,
  NormalizedNameResult,
  ResolutionCandidateScore,
  ResolutionResult,
  ResolutionThresholdConfig,
  ReviewKind,
  ReviewStatus,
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

export interface EntityServiceOptions {
  store?: EntityStore;
  ontologyService: OntologyService;
  thresholdConfig?: ResolutionThresholdConfig;
  embeddingService?: EmbeddingService | null;
}

export class EntityService {
  readonly store: EntityStore;
  readonly ontologyService: OntologyService;
  readonly thresholdConfig: ResolutionThresholdConfig;
  private readonly embeddingService: EmbeddingService | null;

  constructor(options: EntityServiceOptions) {
    this.store = options.store ?? new EntityStore();
    this.ontologyService = options.ontologyService;
    this.thresholdConfig = options.thresholdConfig ?? DEFAULT_RESOLUTION_CONFIG;
    this.embeddingService = options.embeddingService ?? null;
  }

  private assertCanReadEntity(entity: EntityRecord, actor: GieActor): void {
    if (entity.tenantScope === 'global') return;
    if (entity.tenantScope !== tenantScopeFor(actor.tenantId)) {
      // Fail-closed 404 prevents existence probing across tenants
      throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    }
  }

  private assertCanMutateScope(scope: string, actor: GieActor): void {
    if (scope === 'global') {
      if (!actor.isPlatformAdmin) {
        throw new GieError(
          'Platform administrator privileges required to modify global entities.',
          403,
          'GLOBAL_ENTITY_PROTECTED'
        );
      }
      return;
    }
    if (scope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    }
  }

  // ---- Normalization ----

  normalizeMention(name: string, language?: string): NormalizedNameResult {
    return normalizeEntityName(name, language);
  }

  // ---- Entity Recognition ----

  async recognizeMentions(
    input: {
      sourceDocumentId: string;
      blockId?: string | null;
      text: string;
      language?: string;
      ontologyId?: string;
      persist?: boolean;
      maxMentions?: number;
      knownLexicon?: Array<{label: string; typeUriOrKey: string; language?: string}>;
    },
    actor: GieActor
  ): Promise<EntityMentionRecord[]> {
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);
    const tenantScope = tenantScopeFor(actor.tenantId);

    const mentions = recognizeEntityMentions({
      tenantScope,
      sourceDocumentId: input.sourceDocumentId,
      blockId: input.blockId ?? null,
      text: input.text,
      language: input.language,
      ontologyChain: chain,
      maxMentions: input.maxMentions,
      knownLexicon: input.knownLexicon,
    });

    if (input.persist !== false && mentions.length > 0) {
      await this.store.runInTransaction(async () => {
        for (const m of mentions) {
          await this.store.insertMention(m);
        }
      });
    }
    return mentions;
  }

  async listDocumentMentions(sourceDocumentId: string, actor: GieActor, limit = 200): Promise<EntityMentionRecord[]> {
    return this.store.listMentionsByDocument(tenantScopeFor(actor.tenantId), sourceDocumentId, limit);
  }

  // ---- Entity Creation & Profile Management ----

  async createEntity(
    input: {
      scope?: 'tenant' | 'global';
      entityTypeUri: string;
      canonicalName: string;
      ontologyId?: string;
      language?: string;
      description?: string;
      aliases?: Array<{text: string; aliasKind?: AliasKind; language?: string; sourceRef?: string}>;
      identifiers?: ExternalIdentifierInput[];
      contextProfile?: EntityContextProfile;
      attributes?: Record<string, unknown>;
      knownRelations?: EntityRelationHint[];
      embeddingVector?: number[] | null;
      embeddingModel?: string | null;
      embeddingVersion?: string | null;
    },
    actor: GieActor
  ): Promise<EntityProfile> {
    const isGlobal = input.scope === 'global';
    if (isGlobal && !actor.isPlatformAdmin) {
      throw new GieError('Platform admin privileges required to create global entities.', 403, 'GLOBAL_ENTITY_PROTECTED');
    }
    const tenantScope = isGlobal ? 'global' : tenantScopeFor(actor.tenantId);
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);

    if (!chain.typesByUri.has(input.entityTypeUri)) {
      throw new GieError(
        `Entity type "${input.entityTypeUri}" is not defined in ontology "${ontologyId}".`,
        400,
        'UNKNOWN_ENTITY_TYPE'
      );
    }

    const norm = normalizeEntityName(input.canonicalName, input.language);
    if (!norm.normalized) {
      throw new GieError('Canonical name cannot be empty after normalization.', 400, 'INVALID_NAME');
    }

    const now = new Date().toISOString();
    const entityId = newId('gent');
    const entity: EntityRecord = {
      entityId,
      tenantScope,
      entityTypeUri: input.entityTypeUri,
      canonicalName: input.canonicalName.trim(),
      normalizedName: norm.normalized,
      language: input.language?.trim() || norm.detectedLanguage,
      script: norm.detectedScript,
      description: (input.description ?? '').trim(),
      ontologyId: chain.ontology.ontologyId,
      ontologyVersionId: chain.activeVersion.versionId,
      status: 'active',
      mergedIntoEntityId: null,
      contextProfile: input.contextProfile ?? {},
      attributes: input.attributes ?? {},
      knownRelations: input.knownRelations ?? [],
      embeddingVector: input.embeddingVector ?? null,
      embeddingModel: input.embeddingModel ?? null,
      embeddingVersion: input.embeddingVersion ?? null,
      embeddingDim: input.embeddingVector ? input.embeddingVector.length : null,
      firstObservedAt: now,
      lastObservedAt: now,
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
    };

    const aliasesToCreate: EntityAliasRecord[] = [
      {
        aliasId: newId('gali'),
        entityId,
        tenantScope,
        aliasText: entity.canonicalName,
        normalizedAlias: norm.normalized,
        aliasKind: 'canonical',
        language: entity.language,
        script: entity.script,
        isPrimary: true,
        sourceRef: 'entity_creation',
        confidence: 1,
        createdAt: now,
      },
    ];
    const aliasDedup = new Set<string>([`${norm.normalized}:canonical:${entity.language}`]);

    for (const a of input.aliases ?? []) {
      const aNorm = normalizeEntityName(a.text, a.language ?? entity.language);
      if (!aNorm.normalized) continue;
      const kind: AliasKind = a.aliasKind ?? 'alternative';
      const lang = a.language?.trim() || aNorm.detectedLanguage;
      const key = `${aNorm.normalized}:${kind}:${lang}`;
      if (aliasDedup.has(key)) continue;
      aliasDedup.add(key);
      aliasesToCreate.push({
        aliasId: newId('gali'),
        entityId,
        tenantScope,
        aliasText: a.text.trim(),
        normalizedAlias: aNorm.normalized,
        aliasKind: kind,
        language: lang,
        script: aNorm.detectedScript,
        isPrimary: false,
        sourceRef: a.sourceRef ?? null,
        confidence: 0.95,
        createdAt: now,
      });
    }

    const identifiersToCreate: EntityIdentifierRecord[] = [];
    const idDedup = new Set<string>();
    for (const rawId of input.identifiers ?? []) {
      const nId = normalizeExternalIdentifier(rawId.namespace, rawId.value);
      if (!nId.normalizedValue) continue;
      const key = `${nId.namespace}:${nId.normalizedValue}`;
      if (idDedup.has(key)) continue;
      idDedup.add(key);
      identifiersToCreate.push({
        identifierId: newId('gidn'),
        entityId,
        tenantScope,
        namespace: nId.namespace,
        rawValue: nId.rawValue,
        normalizedValue: nId.normalizedValue,
        isVerified: Boolean(rawId.isVerified),
        sourceRef: rawId.sourceRef ?? null,
        confidence: Math.min(1, Math.max(0, rawId.confidence ?? 1)),
        createdAt: now,
        updatedAt: now,
      });
    }

    const blockingMap = new Map<string, {blockKind: any; blockKey: string}>();
    for (const bk of generateBlockingKeys(entity.canonicalName, {
      maxKeys: this.thresholdConfig.maxBlockingKeys,
      explicitLang: entity.language,
    })) {
      blockingMap.set(`${bk.blockKind}:${bk.blockKey}`, bk);
    }
    for (const a of aliasesToCreate) {
      if (a.aliasKind === 'canonical') continue;
      for (const bk of generateBlockingKeys(a.aliasText, {maxKeys: 10, explicitLang: a.language})) {
        blockingMap.set(`${bk.blockKind}:${bk.blockKey}`, bk);
      }
    }

    const meta = actorMeta(actor);
    await this.store.runInTransaction(async () => {
      await this.store.insertEntity(entity);
      for (const a of aliasesToCreate) {
        await this.store.insertAlias(a);
      }
      for (const id of identifiersToCreate) {
        await this.store.insertIdentifier(id);
      }
      await this.store.upsertBlockingKeys(entityId, tenantScope, Array.from(blockingMap.values()), now);
      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope,
        entityId,
        eventType: 'entity.created',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: 'Created entity identity record.',
        previousState: null,
        newState: {
          canonicalName: entity.canonicalName,
          entityTypeUri: entity.entityTypeUri,
          aliasCount: aliasesToCreate.length,
          identifierCount: identifiersToCreate.length,
        },
        relatedEntityId: null,
        mergeId: null,
        createdAt: now,
      });
    });

    return {...entity, aliases: aliasesToCreate, identifiers: identifiersToCreate};
  }

  async getEntityProfile(entityId: string, actor: GieActor): Promise<EntityProfile> {
    const entity = await this.store.getEntityById(entityId);
    if (!entity) throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    this.assertCanReadEntity(entity, actor);
    const [aliases, identifiers] = await Promise.all([
      this.store.listAliases(entityId),
      this.store.listIdentifiers(entityId),
    ]);
    return {...entity, aliases, identifiers};
  }

  async listEntities(
    actor: GieActor,
    opts: {includeGlobal?: boolean; entityTypeUri?: string; status?: EntityStatus; limit?: number} = {}
  ): Promise<EntityRecord[]> {
    return this.store.listEntities(tenantScopeFor(actor.tenantId), {
      includeGlobal: opts.includeGlobal ?? true,
      entityTypeUri: opts.entityTypeUri,
      status: opts.status,
      limit: opts.limit,
    });
  }

  async addAlias(
    entityId: string,
    input: {aliasText: string; aliasKind?: AliasKind; language?: string; sourceRef?: string; confidence?: number},
    actor: GieActor
  ): Promise<EntityAliasRecord> {
    const entity = await this.store.getEntityById(entityId);
    if (!entity) throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    this.assertCanMutateScope(entity.tenantScope, actor);

    const norm = normalizeEntityName(input.aliasText, input.language);
    if (!norm.normalized) throw new GieError('Alias text cannot be empty.', 400, 'INVALID_ALIAS');

    const now = new Date().toISOString();
    const alias: EntityAliasRecord = {
      aliasId: newId('gali'),
      entityId,
      tenantScope: entity.tenantScope,
      aliasText: input.aliasText.trim(),
      normalizedAlias: norm.normalized,
      aliasKind: input.aliasKind ?? 'alternative',
      language: input.language?.trim() || norm.detectedLanguage,
      script: norm.detectedScript,
      isPrimary: false,
      sourceRef: input.sourceRef ?? null,
      confidence: Math.min(1, Math.max(0, input.confidence ?? 0.9)),
      createdAt: now,
    };

    const meta = actorMeta(actor);
    await this.store.runInTransaction(async () => {
      await this.store.insertAlias(alias);
      await this.store.upsertBlockingKeys(
        entityId,
        entity.tenantScope,
        generateBlockingKeys(alias.aliasText, {maxKeys: 12, explicitLang: alias.language}),
        now
      );
      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: entity.tenantScope,
        entityId,
        eventType: 'entity.alias_added',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: `Added ${alias.aliasKind} alias.`,
        previousState: null,
        newState: {aliasId: alias.aliasId, aliasText: alias.aliasText, aliasKind: alias.aliasKind, language: alias.language},
        relatedEntityId: null,
        mergeId: null,
        createdAt: now,
      });
    });

    return alias;
  }

  async addIdentifier(
    entityId: string,
    input: ExternalIdentifierInput,
    actor: GieActor
  ): Promise<EntityIdentifierRecord> {
    const entity = await this.store.getEntityById(entityId);
    if (!entity) throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    this.assertCanMutateScope(entity.tenantScope, actor);

    const norm = normalizeExternalIdentifier(input.namespace, input.value);
    if (!norm.namespace || !norm.normalizedValue) {
      throw new GieError('Namespace and value are required for external identifiers.', 400, 'INVALID_IDENTIFIER');
    }

    const now = new Date().toISOString();
    const rec: EntityIdentifierRecord = {
      identifierId: newId('gidn'),
      entityId,
      tenantScope: entity.tenantScope,
      namespace: norm.namespace,
      rawValue: norm.rawValue,
      normalizedValue: norm.normalizedValue,
      isVerified: Boolean(input.isVerified),
      sourceRef: input.sourceRef ?? null,
      confidence: Math.min(1, Math.max(0, input.confidence ?? 1)),
      createdAt: now,
      updatedAt: now,
    };

    const meta = actorMeta(actor);
    await this.store.runInTransaction(async () => {
      await this.store.insertIdentifier(rec);
      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: entity.tenantScope,
        entityId,
        eventType: 'entity.identifier_added',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: `Added namespace-qualified identifier ${rec.namespace}:${rec.normalizedValue}.`,
        previousState: null,
        newState: {identifierId: rec.identifierId, namespace: rec.namespace, normalizedValue: rec.normalizedValue, isVerified: rec.isVerified},
        relatedEntityId: null,
        mergeId: null,
        createdAt: now,
      });
    });

    return rec;
  }

  // ---- Candidate Search & Full Resolution Pipeline (Stages A–I) ----

  async searchCandidates(
    input: ResolveInputPayload & {
      ontologyId?: string;
      includeGlobal?: boolean;
      maxCandidates?: number;
      thresholdOverrides?: Partial<Omit<ResolutionThresholdConfig, 'weights'>> & {
        weights?: Partial<ResolutionThresholdConfig['weights']>;
      };
    },
    actor: GieActor
  ): Promise<{candidates: ResolutionCandidateScore[]; retrievalMs: number}> {
    const start = performance.now();
    const config = mergeResolutionConfig({
      ...this.thresholdConfig,
      ...(input.thresholdOverrides ?? {}),
      weights: {...this.thresholdConfig.weights, ...(input.thresholdOverrides?.weights ?? {})},
    });
    const maxCandidates = Math.min(100, Math.max(1, input.maxCandidates ?? config.maxCandidates));
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);
    const tenantScope = tenantScopeFor(actor.tenantId);

    // Stage A: Normalization
    const norm = normalizeEntityName(input.name, input.language);
    const normIds = prepareInputIdentifiers(input.identifiers);
    const blockingKeys = generateBlockingKeys(input.name, {
      maxKeys: config.maxBlockingKeys,
      explicitLang: input.language,
    });

    // Stage B–D: Bounded indexed retrieval (never scans full DB)
    const idSources = await this.store.findCandidateEntityIds({
      tenantScope,
      includeGlobal: input.includeGlobal ?? true,
      normalizedName: norm.normalized,
      identifiers: normIds.map((i) => ({namespace: i.namespace, normalizedValue: i.normalizedValue})),
      blockingKeys,
      maxCandidates,
    });

    const profiles = await this.store.getEntityProfilesByIds(
      Array.from(idSources.keys()),
      tenantScope,
      input.includeGlobal ?? true
    );
    const retrievalMs = Number((performance.now() - start).toFixed(3));

    // Optional Stage F embedding computation only if caller did not pass vector AND EmbeddingService is active
    let effectiveInput = input;
    if (!input.embeddingVector && this.embeddingService && this.embeddingService.isAvailable()) {
      try {
        const queryText = [input.name, input.contextText ?? ''].filter(Boolean).join(' — ').slice(0, 1000);
        const emb = await this.embeddingService.embedQueryText(queryText);
        const info = this.embeddingService.getProviderInfo();
        if (emb?.vector) {
          effectiveInput = {
            ...input,
            embeddingVector: emb.vector,
            embeddingModel: info.modelName,
            embeddingVersion: info.modelVersion,
          };
        }
      } catch {
        // Graceful lexical/contextual fallback — never fail resolution on embedding error
      }
    }

    const scored: ResolutionCandidateScore[] = [];
    for (const profile of profiles) {
      if (profile.status === 'merged' && profile.mergedIntoEntityId) {
        // Skip absorbed tombstones when active canonical survivor exists
        continue;
      }
      if (profile.status === 'deprecated') continue;
      scored.push(
        scoreCandidate(
          effectiveInput,
          norm,
          normIds,
          profile,
          idSources.get(profile.entityId) ?? [],
          chain,
          config
        )
      );
    }

    scored.sort((a, b) => b.signals.calibratedScore - a.signals.calibratedScore);
    return {candidates: scored, retrievalMs};
  }

  async resolveEntity(
    input: ResolveInputPayload & {
      mentionId?: string | null;
      ontologyId?: string;
      includeGlobal?: boolean;
      persist?: boolean;
      autoQueueReview?: boolean;
      thresholdOverrides?: Partial<Omit<ResolutionThresholdConfig, 'weights'>> & {
        weights?: Partial<ResolutionThresholdConfig['weights']>;
      };
    },
    actor: GieActor
  ): Promise<ResolutionResult> {
    const start = performance.now();
    const config = mergeResolutionConfig({
      ...this.thresholdConfig,
      ...(input.thresholdOverrides ?? {}),
      weights: {...this.thresholdConfig.weights, ...(input.thresholdOverrides?.weights ?? {})},
    });
    const ontologyId = input.ontologyId?.trim() || CORE_ONTOLOGY_ID;
    const chain = await this.ontologyService.resolveOntologyChain(ontologyId, actor);
    const tenantScope = tenantScopeFor(actor.tenantId);

    const {candidates, retrievalMs} = await this.searchCandidates(
      {...input, ontologyId},
      actor
    );
    const {decision, selected, explanation} = decideResolution(candidates, config);
    const norm = normalizeEntityName(input.name, input.language);
    const now = new Date().toISOString();
    const latencyMs = Number((performance.now() - start).toFixed(3));

    const result: ResolutionResult = {
      resolutionId: newId('gres'),
      tenantScope,
      mentionId: input.mentionId ?? null,
      inputName: input.name,
      normalizedInput: norm.normalized,
      proposedTypeUri: input.proposedTypeUri ?? null,
      decision,
      selectedEntityId: selected?.entityId ?? null,
      selectedEntityName: selected?.canonicalName ?? null,
      score: selected?.signals.calibratedScore ?? 0,
      logOdds: selected?.signals.logOdds ?? config.priorLogOdds,
      thresholdProfile: config.profileName,
      ontologyId: chain.ontology.ontologyId,
      ontologyVersionId: chain.activeVersion.versionId,
      signals: selected?.signals ?? null,
      candidates: candidates.slice(0, 10),
      explanation,
      latencyMs,
      candidateRetrievalMs: retrievalMs,
      createdByUserId: actor.userId,
      createdAt: now,
    };

    if (input.persist !== false) {
      await this.store.runInTransaction(async () => {
        await this.store.insertResolution(result);
        if (input.mentionId) {
          const mention = await this.store.getMentionById(input.mentionId);
          if (mention && mention.tenantScope === tenantScope) {
            const mentionStatus =
              decision === 'EXACT_MATCH' || decision === 'HIGH_CONFIDENCE_MATCH'
                ? 'resolved'
                : decision === 'NO_MATCH'
                  ? 'unconfirmed'
                  : 'needs_review';
            await this.store.linkMentionResolution(
              input.mentionId,
              result.resolutionId,
              mentionStatus === 'resolved' ? result.selectedEntityId : null,
              mentionStatus
            );
          }
        }
        if (
          input.autoQueueReview !== false &&
          (decision === 'CONFLICTING_IDENTIFIERS' ||
            decision === 'AMBIGUOUS' ||
            decision === 'HUMAN_REVIEW_REQUIRED')
        ) {
          const reviewKind: ReviewKind =
            decision === 'CONFLICTING_IDENTIFIERS' ? 'identifier_conflict' : 'resolution_disambiguation';
          await this.store.insertReview({
            reviewId: newId('grev'),
            tenantScope,
            reviewKind,
            status: 'pending',
            resolutionId: result.resolutionId,
            mentionId: result.mentionId,
            primaryEntityId: result.selectedEntityId,
            candidateEntityId: candidates[1]?.entityId ?? null,
            reason: explanation[0] ?? `Decision ${decision} requires human review.`,
            evidence: {decision, score: result.score, explanation},
            requestedByUserId: actor.userId,
            decidedByUserId: null,
            decisionNotes: null,
            decidedAt: null,
            createdAt: now,
            updatedAt: now,
          });
        }
      });
    }

    return result;
  }

  async getResolution(resolutionId: string, actor: GieActor): Promise<ResolutionResult> {
    const res = await this.store.getResolutionById(resolutionId);
    if (!res || res.tenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Resolution record not found.', 404, 'RESOLUTION_NOT_FOUND');
    }
    return res;
  }

  // ---- Review Queue ----

  async requestReview(
    input: {
      reviewKind: ReviewKind;
      resolutionId?: string | null;
      mentionId?: string | null;
      primaryEntityId?: string | null;
      candidateEntityId?: string | null;
      reason: string;
      evidence?: Record<string, unknown>;
    },
    actor: GieActor
  ): Promise<EntityReviewRecord> {
    const now = new Date().toISOString();
    const rec: EntityReviewRecord = {
      reviewId: newId('grev'),
      tenantScope: tenantScopeFor(actor.tenantId),
      reviewKind: input.reviewKind,
      status: 'pending',
      resolutionId: input.resolutionId ?? null,
      mentionId: input.mentionId ?? null,
      primaryEntityId: input.primaryEntityId ?? null,
      candidateEntityId: input.candidateEntityId ?? null,
      reason: input.reason.trim(),
      evidence: input.evidence ?? {},
      requestedByUserId: actor.userId,
      decidedByUserId: null,
      decisionNotes: null,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.insertReview(rec);
    return rec;
  }

  async listReviews(actor: GieActor, status?: ReviewStatus, limit = 50): Promise<EntityReviewRecord[]> {
    return this.store.listReviews(tenantScopeFor(actor.tenantId), status, limit);
  }

  async decideReview(
    reviewId: string,
    input: {status: Exclude<ReviewStatus, 'pending'>; notes: string},
    actor: GieActor
  ): Promise<EntityReviewRecord> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role is required to decide entity reviews.', 403, 'INSUFFICIENT_ROLE');
    }
    const existing = await this.store.getReviewById(reviewId);
    if (!existing || existing.tenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Review item not found.', 404, 'REVIEW_NOT_FOUND');
    }
    const now = new Date().toISOString();
    await this.store.decideReview(reviewId, input.status, actor.userId ?? 'unknown', input.notes.trim(), now);
    return (await this.store.getReviewById(reviewId))!;
  }

  // ---- Governed, Reversible Entity Merge & Split ----

  async mergeEntities(
    input: {survivingEntityId: string; absorbedEntityId: string; reason: string},
    actor: GieActor
  ): Promise<MergeEventRecord> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role is required to merge entities.', 403, 'INSUFFICIENT_ROLE');
    }
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new GieError('A merge reason (minimum 5 characters) is required.', 400, 'MERGE_REASON_REQUIRED');
    }
    if (input.survivingEntityId === input.absorbedEntityId) {
      throw new GieError('Cannot merge an entity into itself.', 400, 'SELF_MERGE_FORBIDDEN');
    }

    const survivor = await this.store.getEntityById(input.survivingEntityId);
    const absorbed = await this.store.getEntityById(input.absorbedEntityId);
    if (!survivor || !absorbed) {
      throw new GieError('One or both entities not found.', 404, 'ENTITY_NOT_FOUND');
    }

    if (!actor.isPlatformAdmin) {
      this.assertCanReadEntity(survivor, actor);
      this.assertCanReadEntity(absorbed, actor);
    }

    // Strict boundary: never merge across tenants or absorb private tenant entities into global
    if (survivor.tenantScope !== absorbed.tenantScope) {
      throw new GieError('Cross-tenant or tenant-to-global entity merging is strictly forbidden.', 403, 'CROSS_TENANT_MERGE_FORBIDDEN');
    }
    this.assertCanMutateScope(survivor.tenantScope, actor);

    if (survivor.status === 'merged') {
      throw new GieError('Surviving entity is already merged into another entity.', 409, 'SURVIVOR_ALREADY_MERGED');
    }
    if (absorbed.status === 'merged') {
      throw new GieError('Absorbed entity is already merged.', 409, 'ABSORBED_ALREADY_MERGED');
    }

    const [survivorAliases, absorbedAliases, survivorIds, absorbedIds] = await Promise.all([
      this.store.listAliases(survivor.entityId),
      this.store.listAliases(absorbed.entityId),
      this.store.listIdentifiers(survivor.entityId),
      this.store.listIdentifiers(absorbed.entityId),
    ]);

    const now = new Date().toISOString();
    const mergeId = newId('gmrg');
    const meta = actorMeta(actor);

    const copiedAliasIds: string[] = [];
    const copiedIdentifierIds: string[] = [];
    const existingAliasKeys = new Set(
      survivorAliases.map((a) => `${a.normalizedAlias}:${a.aliasKind}:${a.language}`)
    );
    const existingIdKeys = new Set(survivorIds.map((i) => `${i.namespace}:${i.normalizedValue}`));

    const snapshot: MergeSnapshot = {
      absorbedEntity: absorbed,
      absorbedAliasIds: absorbedAliases.map((a) => a.aliasId),
      absorbedIdentifierIds: absorbedIds.map((i) => i.identifierId),
      copiedAliasIds,
      copiedIdentifierIds,
      previousSurvivingRelations: survivor.knownRelations,
      previousSurvivingContext: survivor.contextProfile,
      previousSurvivingUpdatedAt: survivor.updatedAt,
    };

    // Merge context profile & relations non-destructively
    const mergedContext: EntityContextProfile = {
      domainKeywords: Array.from(
        new Set([...(survivor.contextProfile.domainKeywords ?? []), ...(absorbed.contextProfile.domainKeywords ?? [])])
      ),
      jurisdictions: Array.from(
        new Set([...(survivor.contextProfile.jurisdictions ?? []), ...(absorbed.contextProfile.jurisdictions ?? [])])
      ),
      countries: Array.from(
        new Set([...(survivor.contextProfile.countries ?? []), ...(absorbed.contextProfile.countries ?? [])])
      ),
      industries: Array.from(
        new Set([...(survivor.contextProfile.industries ?? []), ...(absorbed.contextProfile.industries ?? [])])
      ),
      summary: survivor.contextProfile.summary || absorbed.contextProfile.summary,
      sourceDocumentIds: Array.from(
        new Set([...(survivor.contextProfile.sourceDocumentIds ?? []), ...(absorbed.contextProfile.sourceDocumentIds ?? [])])
      ),
    };

    const relationKeys = new Set(
      survivor.knownRelations.map((r) => `${r.predicateKey}:${r.targetEntityId ?? r.targetName ?? ''}`)
    );
    const mergedRelations = [...survivor.knownRelations];
    for (const r of absorbed.knownRelations) {
      const k = `${r.predicateKey}:${r.targetEntityId ?? r.targetName ?? ''}`;
      if (!relationKeys.has(k)) {
        relationKeys.add(k);
        mergedRelations.push(r);
      }
    }

    const mergeEvent: MergeEventRecord = {
      mergeId,
      tenantScope: survivor.tenantScope,
      operationKind: 'merge',
      survivingEntityId: survivor.entityId,
      absorbedEntityId: absorbed.entityId,
      status: 'active',
      reason,
      actorType: meta.actorType,
      actorId: meta.actorId,
      snapshot,
      reversedAt: null,
      reversedByActorId: null,
      reversalReason: null,
      createdAt: now,
    };

    await this.store.runInTransaction(async () => {
      // Never delete absorbed entity — mark merged tombstone pointing to survivor
      await this.store.updateEntityStatus(absorbed.entityId, 'merged', survivor.entityId, now);

      // Copy aliases from absorbed entity to survivor (preserve originals on absorbed for reversal)
      for (const a of absorbedAliases) {
        const aliasKind: AliasKind = a.aliasKind === 'canonical' ? 'historical' : a.aliasKind;
        const key = `${a.normalizedAlias}:${aliasKind}:${a.language}`;
        if (existingAliasKeys.has(key)) continue;
        existingAliasKeys.add(key);
        const newAliasId = newId('gali');
        copiedAliasIds.push(newAliasId);
        await this.store.insertAlias({
          ...a,
          aliasId: newAliasId,
          entityId: survivor.entityId,
          aliasKind,
          isPrimary: false,
          sourceRef: `merge:${mergeId}`,
          createdAt: now,
        });
        await this.store.upsertBlockingKeys(
          survivor.entityId,
          survivor.tenantScope,
          generateBlockingKeys(a.aliasText, {maxKeys: 8, explicitLang: a.language}),
          now
        );
      }

      // Copy namespace-qualified identifiers from absorbed entity to survivor
      for (const id of absorbedIds) {
        const key = `${id.namespace}:${id.normalizedValue}`;
        if (existingIdKeys.has(key)) continue;
        existingIdKeys.add(key);
        const newIdentifierId = newId('gidn');
        copiedIdentifierIds.push(newIdentifierId);
        await this.store.insertIdentifier({
          ...id,
          identifierId: newIdentifierId,
          entityId: survivor.entityId,
          sourceRef: `merge:${mergeId}`,
          createdAt: now,
          updatedAt: now,
        });
      }

      await this.store.updateEntityMergeFields(survivor.entityId, mergedContext, mergedRelations, now);

      // Update snapshot with the exact copied row IDs so reversal is completely clean
      mergeEvent.snapshot = {...snapshot, copiedAliasIds, copiedIdentifierIds};
      await this.store.insertMergeEvent(mergeEvent);

      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: survivor.tenantScope,
        entityId: survivor.entityId,
        eventType: 'entity.merged_in',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason,
        previousState: {relationCount: survivor.knownRelations.length},
        newState: {absorbedEntityId: absorbed.entityId, copiedAliasCount: copiedAliasIds.length, copiedIdentifierCount: copiedIdentifierIds.length},
        relatedEntityId: absorbed.entityId,
        mergeId,
        createdAt: now,
      });
      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: absorbed.tenantScope,
        entityId: absorbed.entityId,
        eventType: 'entity.merged_into',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason,
        previousState: {status: absorbed.status},
        newState: {status: 'merged', mergedIntoEntityId: survivor.entityId},
        relatedEntityId: survivor.entityId,
        mergeId,
        createdAt: now,
      });
    });

    return mergeEvent;
  }

  async reverseMerge(
    mergeId: string,
    reason: string,
    actor: GieActor
  ): Promise<{mergeEvent: MergeEventRecord; restoredEntityId: string; survivingEntityId: string}> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role is required to reverse a merge.', 403, 'INSUFFICIENT_ROLE');
    }
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      throw new GieError('A reversal reason (minimum 5 characters) is required.', 400, 'REVERSAL_REASON_REQUIRED');
    }

    const evt = await this.store.getMergeEventById(mergeId);
    if (!evt || evt.tenantScope !== tenantScopeFor(actor.tenantId)) {
      if (!evt || !(evt.tenantScope === 'global' && actor.isPlatformAdmin)) {
        throw new GieError('Merge event not found.', 404, 'MERGE_NOT_FOUND');
      }
    }
    if (evt.status === 'reversed') {
      throw new GieError('Merge event has already been reversed.', 409, 'MERGE_ALREADY_REVERSED');
    }

    const now = new Date().toISOString();
    const meta = actorMeta(actor);

    await this.store.runInTransaction(async () => {
      // Restore absorbed entity to active (original aliases & identifiers remain intact on absorbed)
      await this.store.updateEntityStatus(evt.absorbedEntityId, 'active', null, now);

      // Remove only the rows that were copied into survivor during this merge
      if (evt.snapshot.copiedAliasIds?.length) {
        await this.store.deleteAliasesByIds(evt.snapshot.copiedAliasIds);
      }
      if (evt.snapshot.copiedIdentifierIds?.length) {
        await this.store.deleteIdentifiersByIds(evt.snapshot.copiedIdentifierIds);
      }

      await this.store.updateEntityMergeFields(
        evt.survivingEntityId,
        evt.snapshot.previousSurvivingContext ?? {},
        evt.snapshot.previousSurvivingRelations ?? [],
        now
      );

      await this.store.markMergeReversed(mergeId, now, meta.actorId, trimmed);

      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: evt.tenantScope,
        entityId: evt.absorbedEntityId,
        eventType: 'entity.merge_reversed_restored',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: trimmed,
        previousState: {status: 'merged', mergedIntoEntityId: evt.survivingEntityId},
        newState: {status: 'active', mergedIntoEntityId: null},
        relatedEntityId: evt.survivingEntityId,
        mergeId,
        createdAt: now,
      });
      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: evt.tenantScope,
        entityId: evt.survivingEntityId,
        eventType: 'entity.merge_reversed_detached',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason: trimmed,
        previousState: null,
        newState: {removedAliasCount: evt.snapshot.copiedAliasIds?.length ?? 0, removedIdentifierCount: evt.snapshot.copiedIdentifierIds?.length ?? 0},
        relatedEntityId: evt.absorbedEntityId,
        mergeId,
        createdAt: now,
      });
    });

    const updated = (await this.store.getMergeEventById(mergeId))!;
    return {
      mergeEvent: updated,
      restoredEntityId: evt.absorbedEntityId,
      survivingEntityId: evt.survivingEntityId,
    };
  }

  /**
   * Splits an entity by detaching specified aliases/identifiers into a new
   * canonical entity (or restoring a prior merged entity when `mergeId` is provided).
   */
  async splitEntity(
    entityId: string,
    input: {
      newCanonicalName: string;
      newEntityTypeUri?: string;
      moveAliasIds?: string[];
      moveIdentifierIds?: string[];
      reason: string;
      ontologyId?: string;
    },
    actor: GieActor
  ): Promise<{originalEntityId: string; newEntity: EntityProfile; splitEventId: string}> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role is required to split entities.', 403, 'INSUFFICIENT_ROLE');
    }
    const reason = input.reason.trim();
    if (reason.length < 5) {
      throw new GieError('A split reason (minimum 5 characters) is required.', 400, 'SPLIT_REASON_REQUIRED');
    }

    const original = await this.store.getEntityById(entityId);
    if (!original) throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    this.assertCanMutateScope(original.tenantScope, actor);

    const newEntity = await this.createEntity(
      {
        scope: original.tenantScope === 'global' ? 'global' : 'tenant',
        canonicalName: input.newCanonicalName,
        entityTypeUri: input.newEntityTypeUri ?? original.entityTypeUri,
        ontologyId: input.ontologyId ?? original.ontologyId,
        description: `Split from entity ${original.entityId}: ${reason}`,
      },
      actor
    );

    const now = new Date().toISOString();
    const splitEventId = newId('gspl');
    const meta = actorMeta(actor);
    const movedAliases: string[] = [];
    const movedIds: string[] = [];

    const origAliases = await this.store.listAliases(original.entityId);
    const origIds = await this.store.listIdentifiers(original.entityId);

    await this.store.runInTransaction(async () => {
      for (const aId of input.moveAliasIds ?? []) {
        const a = origAliases.find((x) => x.aliasId === aId);
        if (!a) continue;
        await this.store.insertAlias({
          ...a,
          aliasId: newId('gali'),
          entityId: newEntity.entityId,
          isPrimary: false,
          sourceRef: `split:${splitEventId}`,
          createdAt: now,
        });
        await this.store.deleteAliasesByIds([a.aliasId]);
        movedAliases.push(aId);
      }

      for (const iId of input.moveIdentifierIds ?? []) {
        const id = origIds.find((x) => x.identifierId === iId);
        if (!id) continue;
        await this.store.insertIdentifier({
          ...id,
          identifierId: newId('gidn'),
          entityId: newEntity.entityId,
          sourceRef: `split:${splitEventId}`,
          createdAt: now,
          updatedAt: now,
        });
        await this.store.deleteIdentifiersByIds([id.identifierId]);
        movedIds.push(iId);
      }

      await this.store.insertMergeEvent({
        mergeId: splitEventId,
        tenantScope: original.tenantScope,
        operationKind: 'split',
        survivingEntityId: original.entityId,
        absorbedEntityId: newEntity.entityId,
        status: 'active',
        reason,
        actorType: meta.actorType,
        actorId: meta.actorId,
        snapshot: {
          absorbedEntity: original,
          absorbedAliasIds: movedAliases,
          absorbedIdentifierIds: movedIds,
          copiedAliasIds: [],
          copiedIdentifierIds: [],
          previousSurvivingRelations: original.knownRelations,
          previousSurvivingContext: original.contextProfile,
          previousSurvivingUpdatedAt: original.updatedAt,
        },
        reversedAt: null,
        reversedByActorId: null,
        reversalReason: null,
        createdAt: now,
      });

      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: original.tenantScope,
        entityId: original.entityId,
        eventType: 'entity.split_source',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason,
        previousState: null,
        newState: {newEntityId: newEntity.entityId, movedAliases, movedIds},
        relatedEntityId: newEntity.entityId,
        mergeId: splitEventId,
        createdAt: now,
      });
      await this.store.recordIdentityHistory({
        historyId: newId('ghis'),
        tenantScope: newEntity.tenantScope,
        entityId: newEntity.entityId,
        eventType: 'entity.split_created',
        actorType: meta.actorType,
        actorId: meta.actorId,
        reason,
        previousState: null,
        newState: {sourceEntityId: original.entityId, movedAliases, movedIds},
        relatedEntityId: original.entityId,
        mergeId: splitEventId,
        createdAt: now,
      });
    });

    const refreshedNew = await this.getEntityProfile(newEntity.entityId, actor);
    return {originalEntityId: original.entityId, newEntity: refreshedNew, splitEventId};
  }

  async getIdentityHistory(entityId: string, actor: GieActor, limit = 100): Promise<IdentityHistoryRecord[]> {
    const entity = await this.store.getEntityById(entityId);
    if (!entity) throw new GieError('Entity not found.', 404, 'ENTITY_NOT_FOUND');
    this.assertCanReadEntity(entity, actor);
    return this.store.listIdentityHistory(entity.tenantScope, entityId, limit);
  }
}
