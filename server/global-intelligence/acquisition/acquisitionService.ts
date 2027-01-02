/**
 * OriginZero GIE-07 — Acquisition Pipeline Service.
 *
 * Orchestrates signal extraction, normalization/deduplication, and routing
 * into EXISTING human-review queues:
 * - Entity candidates       -> Entity Resolution review queue (GIE-03)
 * - Relationship candidates -> Relationship proposals (`autoAccept: false`, GIE-04)
 * - Claim candidates        -> Verification queue as unverified claims (GIE-05)
 *
 * Nothing enters the canonical graph directly. Re-running acquisition on the
 * same source produces zero new signals thanks to (tenant_id, content_hash) dedupe.
 */
import crypto from 'node:crypto';
import type {EntityService} from '../entity-resolution/entityService.ts';
import type {OntologyService} from '../ontologyService.ts';
import type {RelationshipService} from '../relationships/relationshipService.ts';
import {CORE_ONTOLOGY_ID} from '../seedOntologies.ts';
import type {VerificationService} from '../verification/verificationService.ts';
import {GieError, type GieActor, type ResolvedOntologyChain} from '../types.ts';
import {AcquisitionStore} from './acquisitionStore.ts';
import {extractSignalsFromSource, type SignalExtractionInput} from './signalExtractor.ts';
import {normalizeAndDedupeSignals} from './signalNormalizer.ts';
import type {
  AcquisitionRunRecord,
  AcquisitionSourceType,
  AcquisitionStats,
  SignalRecord,
  SignalStatus,
  SignalType,
} from './types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function isOrgAdminRole(actor: GieActor): boolean {
  if (actor.isPlatformAdmin || actor.authMode === 'admin_key' || actor.authMode === 'preview_session') {
    return true;
  }
  const role = (actor.orgRole || '').toLowerCase();
  return role === 'owner' || role === 'admin';
}

export interface AcquisitionSourceLoader {
  fetchUrl?: (
    url: string,
    actor: GieActor
  ) => Promise<{html?: string; text?: string; feedXml?: string; retrievalLayer?: string}>;
  loadDocument?: (
    documentId: string,
    actor: GieActor
  ) => Promise<{text: string; filename?: string; rawArtifactId?: string}>;
}

export interface RunAcquisitionInput {
  sourceType: AcquisitionSourceType;
  sourceRef: string;
  html?: string | null;
  text?: string | null;
  feedXml?: string | null;
  retrievalLayer?: string | null;
  ontologyId?: string;
  minConfidence?: number;
  llmExtractor?: SignalExtractionInput['llmExtractor'];
}

export class AcquisitionService {
  readonly ontologyService: OntologyService;
  readonly entityService: EntityService;
  readonly relationshipService: RelationshipService;
  readonly verificationService: VerificationService;
  readonly store: AcquisitionStore;
  readonly sourceLoader: AcquisitionSourceLoader;

  constructor(options: {
    ontologyService: OntologyService;
    entityService: EntityService;
    relationshipService: RelationshipService;
    verificationService: VerificationService;
    store?: AcquisitionStore;
    sourceLoader?: AcquisitionSourceLoader;
  }) {
    this.ontologyService = options.ontologyService;
    this.entityService = options.entityService;
    this.relationshipService = options.relationshipService;
    this.verificationService = options.verificationService;
    this.store = options.store ?? new AcquisitionStore();
    this.sourceLoader = options.sourceLoader ?? {};
  }

  private async resolveOntologyForActor(
    ontologyId: string | undefined,
    actor: GieActor
  ): Promise<ResolvedOntologyChain | null> {
    try {
      await this.ontologyService.ensureSeeded();
      return await this.ontologyService.resolveOntologyChain(ontologyId || CORE_ONTOLOGY_ID, actor);
    } catch {
      return null;
    }
  }

  async runAcquisition(
    input: RunAcquisitionInput,
    actor: GieActor
  ): Promise<{run: AcquisitionRunRecord; signals: SignalRecord[]; deduplicatedCount: number}> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to trigger signal acquisition.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }

    const sourceRef = input.sourceRef.trim();
    if (!sourceRef) {
      throw new GieError('sourceRef is required.', 400, 'VALIDATION_ERROR');
    }

    const runId = newId('gacq');
    const startedAt = new Date().toISOString();
    const run: AcquisitionRunRecord = {
      runId,
      tenantId: actor.tenantId,
      sourceType: input.sourceType,
      sourceRef,
      status: 'running',
      signalsExtracted: 0,
      proposalsCreated: 0,
      error: null,
      createdAt: startedAt,
      completedAt: null,
    };
    await this.store.insertRun(run);

    try {
      let html = input.html ?? null;
      let text = input.text ?? null;
      let feedXml = input.feedXml ?? null;
      let retrievalLayer = input.retrievalLayer ?? null;

      // Only load via existing internal retrieval/vault adapters (zero raw outbound fetch)
      if (!html && !text && !feedXml) {
        if (input.sourceType === 'url' && this.sourceLoader.fetchUrl) {
          const loaded = await this.sourceLoader.fetchUrl(sourceRef, actor);
          html = loaded.html ?? null;
          text = loaded.text ?? null;
          feedXml = loaded.feedXml ?? null;
          retrievalLayer = loaded.retrievalLayer ?? retrievalLayer;
        } else if (input.sourceType === 'document' && this.sourceLoader.loadDocument) {
          const loaded = await this.sourceLoader.loadDocument(sourceRef, actor);
          text = loaded.text;
          retrievalLayer = 'vault';
        }
      }

      if (!html && !text && !feedXml) {
        throw new GieError(
          `No content available for ${input.sourceType} source "${sourceRef}".`,
          400,
          'SOURCE_CONTENT_EMPTY'
        );
      }

      const ontologyChain = await this.resolveOntologyForActor(input.ontologyId, actor);
      const rawSignals = await extractSignalsFromSource({
        sourceType: input.sourceType,
        sourceRef,
        sourceUrl: input.sourceType === 'url' || input.sourceType === 'snapshot' ? sourceRef : null,
        documentId: input.sourceType === 'document' ? sourceRef : null,
        retrievalLayer,
        html,
        text,
        feedXml,
        ontologyChain,
        extractedAt: startedAt,
        llmExtractor: input.llmExtractor,
      });

      const normalized = normalizeAndDedupeSignals(rawSignals, {
        minConfidence: input.minConfidence,
      });

      const createdSignals: SignalRecord[] = [];
      let deduplicatedCount = 0;
      for (const sig of normalized) {
        const record: SignalRecord = {
          signalId: newId('gsig'),
          runId,
          tenantId: actor.tenantId,
          signalType: sig.signalType,
          payload: sig.payload,
          contentHash: sig.contentHash,
          confidence: sig.confidence,
          status: 'pending',
          reviewRefId: null,
          reviewReason: null,
          createdAt: new Date().toISOString(),
          updatedAt: null,
        };
        const inserted = await this.store.insertSignalIfNew(record);
        if (inserted) {
          createdSignals.push(record);
        } else {
          deduplicatedCount++;
        }
      }

      const completedAt = new Date().toISOString();
      await this.store.updateRun({
        runId,
        tenantId: actor.tenantId,
        status: 'completed',
        signalsExtracted: createdSignals.length,
        proposalsCreated: 0,
        error: null,
        completedAt,
      });

      const finalRun = (await this.store.getRunById(runId, actor.tenantId))!;
      return {run: finalRun, signals: createdSignals, deduplicatedCount};
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Acquisition run failed.';
      await this.store.updateRun({
        runId,
        tenantId: actor.tenantId,
        status: 'failed',
        signalsExtracted: 0,
        proposalsCreated: 0,
        error: msg,
        completedAt: new Date().toISOString(),
      });
      if (err instanceof GieError) throw err;
      throw new GieError(msg, 500, 'ACQUISITION_RUN_FAILED');
    }
  }

  /**
   * Opt-in hook triggered after successful LITE/EDGE/LIVE retrieval when
   * enabled on the project (default off).
   */
  async handleRetrievalHook(
    params: {
      url: string;
      layer: string;
      html?: string | null;
      text?: string | null;
      autoAcquireEnabled: boolean;
    },
    actor: GieActor
  ): Promise<{triggered: boolean; runId?: string; signalsExtracted?: number}> {
    if (!params.autoAcquireEnabled) return {triggered: false};
    if (!params.html && !params.text) return {triggered: false};
    const res = await this.runAcquisition(
      {
        sourceType: 'url',
        sourceRef: params.url,
        html: params.html ?? null,
        text: params.text ?? null,
        retrievalLayer: params.layer,
      },
      actor
    );
    return {
      triggered: true,
      runId: res.run.runId,
      signalsExtracted: res.run.signalsExtracted,
    };
  }

  /**
   * Opt-in hook triggered by SIR/temporal snapshot diffs — runs ONLY on
   * changed content when explicitly enabled.
   */
  async handleSnapshotDiffHook(
    params: {
      snapshotId: string;
      url: string;
      changedText: string;
      hasChanges: boolean;
      autoAcquireEnabled: boolean;
    },
    actor: GieActor
  ): Promise<{triggered: boolean; runId?: string; signalsExtracted?: number}> {
    if (!params.autoAcquireEnabled || !params.hasChanges || !params.changedText.trim()) {
      return {triggered: false};
    }
    const res = await this.runAcquisition(
      {
        sourceType: 'snapshot',
        sourceRef: params.url || params.snapshotId,
        text: params.changedText,
        retrievalLayer: 'temporal_snapshot_diff',
      },
      actor
    );
    return {
      triggered: true,
      runId: res.run.runId,
      signalsExtracted: res.run.signalsExtracted,
    };
  }

  async listRuns(actor: GieActor, limit = 50): Promise<AcquisitionRunRecord[]> {
    return this.store.listRuns(actor.tenantId, limit);
  }

  async getRunDetail(
    runId: string,
    actor: GieActor
  ): Promise<{run: AcquisitionRunRecord; signals: SignalRecord[]}> {
    const run = await this.store.getRunById(runId, actor.tenantId);
    if (!run) {
      throw new GieError('Acquisition run not found.', 404, 'RUN_NOT_FOUND');
    }
    const signals = await this.store.listSignals({tenantId: actor.tenantId, runId, limit: 200});
    return {run, signals};
  }

  async listSignals(
    actor: GieActor,
    filters: {status?: SignalStatus; signalType?: SignalType; limit?: number} = {}
  ): Promise<SignalRecord[]> {
    return this.store.listSignals({
      tenantId: actor.tenantId,
      status: filters.status,
      signalType: filters.signalType,
      limit: filters.limit,
    });
  }

  async getStats(actor: GieActor): Promise<AcquisitionStats> {
    return this.store.getStats(actor.tenantId);
  }

  /**
   * Routes a pending signal into the appropriate EXISTING human-review queue.
   * Never mutates canonical graph state directly.
   */
  async proposeSignal(
    signalId: string,
    actor: GieActor
  ): Promise<{signal: SignalRecord; queue: 'entity_review' | 'relationship_proposal' | 'verification_claim'; reviewRefId: string}> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to send signals to review.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }

    const signal = await this.store.getSignalById(signalId, actor.tenantId);
    if (!signal) {
      throw new GieError('Signal not found.', 404, 'SIGNAL_NOT_FOUND');
    }
    if (signal.status !== 'pending') {
      throw new GieError(
        `Signal is already "${signal.status}" and cannot be proposed again.`,
        409,
        'SIGNAL_ALREADY_DECIDED'
      );
    }

    const now = new Date().toISOString();
    const tenantScope = `tenant:${actor.tenantId}`;
    let queue: 'entity_review' | 'relationship_proposal' | 'verification_claim';
    let reviewRefId: string;

    if (signal.payload.kind === 'entity') {
      queue = 'entity_review';
      const p = signal.payload;
      const resolution = await this.entityService.resolveEntity(
        {
          name: p.name,
          proposedTypeUri: p.entityTypeUri,
          ontologyId: CORE_ONTOLOGY_ID,
          persist: true,
          autoQueueReview: true,
        },
        actor
      );

      // Ensure every acquired entity candidate lands visibly in the EXISTING entity review queue
      const existingReviews = await this.entityService.store.listReviews(tenantScope, 'pending', 50);
      const matchedReview = existingReviews.find((r) => r.resolutionId === resolution.resolutionId);
      if (matchedReview) {
        reviewRefId = matchedReview.reviewId;
      } else {
        reviewRefId = newId('grev');
        await this.entityService.store.insertReview({
          reviewId: reviewRefId,
          tenantScope,
          reviewKind: 'resolution_disambiguation',
          status: 'pending',
          resolutionId: resolution.resolutionId,
          mentionId: null,
          primaryEntityId: resolution.selectedEntityId,
          candidateEntityId: null,
          reason: `Acquired entity candidate "${p.name}" (${p.entityTypeLabel}) from ${p.provenance.sourceRef}.`,
          evidence: {
            source: 'gie_acquisition',
            signalId: signal.signalId,
            confidence: signal.confidence,
            context: p.context,
            provenance: p.provenance,
            decision: resolution.decision,
          },
          requestedByUserId: actor.userId,
          decidedByUserId: null,
          decisionNotes: null,
          decidedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
    } else if (signal.payload.kind === 'relationship') {
      queue = 'relationship_proposal';
      const p = signal.payload;
      const result = await this.relationshipService.ingestStructuredRelationship(
        {
          relationship: {
            subjectName: p.subjectName,
            subjectTypeUri: p.subjectTypeUri,
            predicateKeyOrUri: p.predicateKey,
            objectName: p.objectName,
            objectTypeUri: p.objectTypeUri,
            exactQuote: p.provenance.evidenceSpan,
            extractionConfidence: signal.confidence,
            charStart: p.provenance.charStart ?? null,
            charEnd: p.provenance.charEnd ?? null,
          },
          provenance: {
            sourceId: `acq:${p.provenance.sourceType}`,
            sourceDocumentId: p.provenance.sourceRef,
            observedAt: p.provenance.extractedAt,
          },
          ontologyId: CORE_ONTOLOGY_ID,
          autoAccept: false,
        },
        actor
      );
      reviewRefId =
        (result as any)?.review?.reviewId ||
        (result as any)?.candidate?.candidateId ||
        (result as any)?.assertion?.assertionId ||
        newId('grel');
    } else {
      queue = 'verification_claim';
      const p = signal.payload;
      const claimRes = await this.verificationService.submitAndAssessClaim(
        {
          subjectName: p.subjectName,
          predicateKey: p.predicateKey,
          objectKind: 'literal',
          literalValueText: p.literalValueText,
          originalWording: p.statement,
          ontologyId: CORE_ONTOLOGY_ID,
          extractionMethod: p.provenance.extractionMethod,
          extractionConfidence: signal.confidence,
          evidence: [
            {
              sourceId: `acq:${p.provenance.sourceType}`,
              sourceDocumentId: p.provenance.sourceRef,
              exactQuote: p.provenance.evidenceSpan || p.statement,
              sourceRole: 'secondary',
              observedAt: p.provenance.extractedAt,
            },
          ],
        },
        actor
      );
      reviewRefId = claimRes.review?.reviewId ?? claimRes.claim.claimId;
    }

    await this.store.updateSignalStatus({
      signalId: signal.signalId,
      tenantId: actor.tenantId,
      status: 'proposed',
      reviewRefId,
      reviewReason: `Queued in ${queue}`,
      updatedAt: now,
    });

    // Update parent run proposals_created counter
    const run = await this.store.getRunById(signal.runId, actor.tenantId);
    if (run) {
      await this.store.updateRun({
        runId: run.runId,
        tenantId: actor.tenantId,
        status: run.status,
        signalsExtracted: run.signalsExtracted,
        proposalsCreated: run.proposalsCreated + 1,
        error: run.error,
        completedAt: run.completedAt,
      });
    }

    const updated = (await this.store.getSignalById(signal.signalId, actor.tenantId))!;
    return {signal: updated, queue, reviewRefId};
  }

  async rejectSignal(
    signalId: string,
    reason: string,
    actor: GieActor
  ): Promise<SignalRecord> {
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to reject signals.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }

    const signal = await this.store.getSignalById(signalId, actor.tenantId);
    if (!signal) {
      throw new GieError('Signal not found.', 404, 'SIGNAL_NOT_FOUND');
    }
    if (signal.status !== 'pending') {
      throw new GieError(
        `Signal is already "${signal.status}" and cannot be rejected.`,
        409,
        'SIGNAL_ALREADY_DECIDED'
      );
    }

    await this.store.updateSignalStatus({
      signalId: signal.signalId,
      tenantId: actor.tenantId,
      status: 'rejected',
      reviewRefId: null,
      reviewReason: reason.trim() || 'Rejected during signal triage.',
      updatedAt: new Date().toISOString(),
    });

    return (await this.store.getSignalById(signal.signalId, actor.tenantId))!;
  }
}
