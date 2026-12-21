/**
 * OriginZero GIE-05 — Express Sub-Router for Verification, Contradiction Detection,
 * Source Reliability, Freshness, Constrained Reasoning & Human Review.
 *
 * Mounted at `/api/v1/gie/verification` inside `createGieRouter()`, inheriting:
 * 1. `ORIGINZERO_GIE_ENABLED=true` feature flag gate (503 when disabled)
 * 2. OriginZero's existing `requireTenantAuth` middleware
 * 3. Zod input validation & bounded request limits
 * 4. Strict tenant isolation (404 cross-tenant) & admin/owner role guards (403 viewers)
 */
import express, {type NextFunction, type Request, type RequestHandler, type Response} from 'express';
import {z} from 'zod';
import {getDatabase} from '../../db/index.ts';
import type {TenantContext} from '../../types.ts';
import {GieError, type GieActor} from '../types.ts';
import {VERIFICATION_LIMITS} from './config.ts';
import type {VerificationService} from './verificationService.ts';
import type {ClaimVerificationStatus, VerificationReviewStatus} from './types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

function wrapAsync(
  fn: (req: RequestWithTenant, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as RequestWithTenant, res, next)).catch((err) => {
      if (err instanceof GieError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          ...(err.details !== undefined ? {details: err.details} : {}),
        });
      }
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          error: 'Invalid request payload.',
          code: 'VALIDATION_ERROR',
          details: err.issues,
        });
      }
      return next(err);
    });
  };
}

async function resolveActor(req: RequestWithTenant): Promise<GieActor> {
  const tenant = req.tenant;
  if (!tenant) {
    throw new GieError('Authentication required.', 401, 'UNAUTHORIZED');
  }
  let isPlatformAdmin = tenant.authMode === 'admin_key';
  if (!isPlatformAdmin && tenant.authMode === 'customer_session' && tenant.userId) {
    const user = await getDatabase().getUserById(tenant.userId);
    if (user && user.role === 'admin') {
      isPlatformAdmin = true;
    }
  }
  return {
    tenantId: tenant.orgId || tenant.tenantId,
    userId: tenant.userId ?? null,
    apiKeyId: tenant.apiKeyId ?? null,
    authMode: tenant.authMode,
    orgRole: tenant.orgRole ?? null,
    isPlatformAdmin,
  };
}

const rightsSchema = z.object({
  licenceId: z.string().max(120).optional(),
  commercialReuseAllowed: z.boolean().optional(),
  aiTrainingEligible: z.boolean().optional(),
  retentionDays: z.number().int().min(1).max(36500).optional(),
  sourceUrl: z.string().max(500).nullable().optional(),
  copyrightNotice: z.string().max(1000).optional(),
  consentScope: z.string().max(240).optional(),
});

const evidenceInputSchema = z.object({
  sourceId: z.string().min(1).max(200),
  sourceGroupKey: z.string().max(200).optional(),
  sourceDocumentId: z.string().min(1).max(200),
  sourceOrganization: z.string().max(200).nullable().optional(),
  sourceRole: z.enum(['primary', 'secondary', 'aggregator', 'syndicated', 'user_generated', 'internal_customer']).optional(),
  isOriginalPublication: z.boolean().optional(),
  originSourceId: z.string().max(200).nullable().optional(),
  derivedFromSourceIds: z.array(z.string().max(200)).max(20).optional(),
  rawArtifactId: z.string().max(200).nullable().optional(),
  rawArtifactVersionId: z.string().max(200).nullable().optional(),
  evidenceRecordId: z.string().max(200).nullable().optional(),
  temporalSnapshotId: z.string().max(200).nullable().optional(),
  relationshipEvidenceId: z.string().max(200).nullable().optional(),
  exactQuote: z.string().max(VERIFICATION_LIMITS.maxQuoteChars),
  charStart: z.number().int().min(0).nullable().optional(),
  charEnd: z.number().int().min(0).nullable().optional(),
  evidenceDirectness: z.enum(['direct', 'indirect', 'structured_api', 'inferred']).optional(),
  polarity: z.enum(['supports', 'contradicts']).optional(),
  publishedAt: z.string().max(64).nullable().optional(),
  observedAt: z.string().max(64).optional(),
  reportedPeriod: z.string().max(64).nullable().optional(),
  isAudited: z.boolean().nullable().optional(),
  isEstimate: z.boolean().nullable().optional(),
  geographicScope: z.string().max(120).nullable().optional(),
  definitionNote: z.string().max(500).nullable().optional(),
  hasConflictOfInterest: z.boolean().optional(),
  conflictOfInterestNote: z.string().max(500).nullable().optional(),
  historicalAccuracyScore: z.number().min(0).max(1).nullable().optional(),
  transparencyScore: z.number().min(0).max(1).nullable().optional(),
  sourceRights: rightsSchema.optional(),
  sourceMetadata: z.record(z.string(), z.unknown()).optional(),
});

const submitClaimSchema = z.object({
  claimType: z.enum(['entity_to_entity', 'entity_to_value']).optional(),
  epistemicKind: z
    .enum(['direct_observation', 'logical_derivation', 'probabilistic_inference', 'unverified_hypothesis'])
    .optional(),
  subjectEntityId: z.string().max(128).nullable().optional(),
  subjectName: z.string().max(300).optional(),
  subjectTypeUri: z.string().max(300).nullable().optional(),
  predicateKey: z.string().min(1).max(120),
  predicateUri: z.string().max(300).nullable().optional(),
  objectKind: z.enum(['entity', 'literal']).optional(),
  objectEntityId: z.string().max(128).nullable().optional(),
  objectName: z.string().max(300).optional(),
  objectTypeUri: z.string().max(300).nullable().optional(),
  literalValueText: z.string().max(1000).nullable().optional(),
  literalNumericValue: z.number().nullable().optional(),
  literalUnit: z.string().max(64).nullable().optional(),
  literalCurrency: z.string().max(16).nullable().optional(),
  literalDataType: z.string().max(64).nullable().optional(),
  qualifierScope: z
    .object({
      geographicScope: z.string().max(120).nullable().optional(),
      reportedPeriod: z.string().max(64).nullable().optional(),
      isEstimate: z.boolean().optional(),
      isAudited: z.boolean().optional(),
      definitionNote: z.string().max(500).nullable().optional(),
      contextDomain: z.string().max(120).nullable().optional(),
      isSelfReported: z.boolean().optional(),
    })
    .optional(),
  originalWording: z.string().min(1).max(VERIFICATION_LIMITS.maxWordingChars),
  domainKey: z.string().max(80).optional(),
  claimCategory: z.string().max(80).optional(),
  impactLevel: z.enum(['low', 'standard', 'high', 'critical']).optional(),
  ontologyId: z.string().max(80).optional(),
  extractionMethod: z.string().max(120).optional(),
  extractionVersion: z.string().max(80).optional(),
  extractionConfidence: z.number().min(0).max(1).optional(),
  validFrom: z.string().max(64).nullable().optional(),
  validUntil: z.string().max(64).nullable().optional(),
  sourceRelationshipId: z.string().max(128).nullable().optional(),
  llmSelfDeclaredVerified: z.boolean().optional(),
  evidence: z.array(evidenceInputSchema).max(VERIFICATION_LIMITS.maxEvidencePerClaim).default([]),
});

const reassessSchema = z.object({
  additionalEvidence: z.array(evidenceInputSchema).max(VERIFICATION_LIMITS.maxEvidencePerClaim).optional(),
  reason: z.string().max(1000).optional(),
});

const reasoningSchema = z.object({
  claimIds: z.array(z.string().max(128)).max(VERIFICATION_LIMITS.maxReasoningInputClaims).optional(),
  ruleIds: z.array(z.string().max(120)).max(20).optional(),
  ontologyId: z.string().max(80).optional(),
  includeRelationshipsForEntityId: z.string().max(128).optional(),
  maxDerivations: z.number().int().min(1).max(VERIFICATION_LIMITS.maxReasoningDerivationsPerRun).optional(),
});

const requestReviewSchema = z.object({
  reviewKind: z.enum([
    'conflicting_evidence',
    'high_impact_claim',
    'weak_source_quality',
    'uncertain_entity_identity',
    'high_risk_inference',
    'ambiguous_temporal',
    'insufficient_evidence',
  ]),
  reason: z.string().min(3).max(VERIFICATION_LIMITS.maxReviewNotesChars),
});

const decideReviewSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'deferred']),
  reason: z.string().min(3).max(VERIFICATION_LIMITS.maxReviewNotesChars),
});

const validClaimStatuses: ClaimVerificationStatus[] = [
  'UNASSESSED', 'INSUFFICIENT_EVIDENCE', 'SUPPORTED', 'CORROBORATED', 'VERIFIED',
  'CONTESTED', 'CONTRADICTED', 'OUTDATED', 'HISTORICAL', 'INFERRED', 'REJECTED', 'HUMAN_REVIEW_REQUIRED',
];

export function createVerificationRouter(service: VerificationService): express.Router {
  const router = express.Router();

  router.post(
    '/claims',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = submitClaimSchema.parse(req.body ?? {});
      const result = await service.submitAndAssessClaim(parsed, actor);
      return res.status(201).json(result);
    })
  );

  router.get(
    '/claims',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = req.query.status ? String(req.query.status) : undefined;
      const status =
        rawStatus && validClaimStatuses.includes(rawStatus as ClaimVerificationStatus)
          ? (rawStatus as ClaimVerificationStatus)
          : undefined;
      const predicateKey = req.query.predicateKey ? String(req.query.predicateKey) : undefined;
      const subjectEntityId = req.query.subjectEntityId ? String(req.query.subjectEntityId) : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const claims = await service.listClaims(actor, {status, predicateKey, subjectEntityId, limit});
      return res.json({claims, count: claims.length});
    })
  );

  router.get(
    '/claims/:claimId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const claim = await service.getClaimDetail(req.params.claimId, actor);
      return res.json({claim});
    })
  );

  router.get(
    '/claims/:claimId/evidence',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const detail = await service.getClaimDetail(req.params.claimId, actor);
      return res.json({
        claimId: detail.claimId,
        supportingEvidence: detail.supportingEvidence,
        contradictingEvidence: detail.contradictingEvidence,
      });
    })
  );

  router.get(
    '/claims/:claimId/contradictions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const detail = await service.getClaimDetail(req.params.claimId, actor);
      return res.json({claimId: detail.claimId, contradictions: detail.contradictions});
    })
  );

  router.post(
    '/claims/:claimId/verify',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = reassessSchema.parse(req.body ?? {});
      const result = await service.reassessClaim(req.params.claimId, parsed, actor);
      return res.json(result);
    })
  );

  router.get(
    '/claims/:claimId/history',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const history = await service.getClaimHistory(req.params.claimId, actor, limit);
      return res.json({history});
    })
  );

  router.get(
    '/claims/:claimId/freshness',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const freshness = await service.getClaimFreshness(req.params.claimId, actor);
      return res.json({freshness});
    })
  );

  router.post(
    '/claims/:claimId/reviews',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = requestReviewSchema.parse(req.body ?? {});
      const review = await service.requestReview(req.params.claimId, parsed, actor);
      return res.status(201).json({review});
    })
  );

  router.get(
    '/sources',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const sourceId = req.query.sourceId ? String(req.query.sourceId) : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const sourceAssessments = await service.listSourceAssessments(actor, sourceId, limit);
      return res.json({sourceAssessments});
    })
  );

  router.get(
    '/contradictions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const onlyTrue = req.query.onlyTrue === 'true';
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const contradictions = await service.listContradictions(actor, onlyTrue, limit);
      return res.json({contradictions});
    })
  );

  router.post(
    '/reasoning/derive',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = reasoningSchema.parse(req.body ?? {});
      const result = await service.runReasoning(parsed, actor);
      return res.status(201).json(result);
    })
  );

  router.get(
    '/reasoning/derivations',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const derivations = await service.listDerivations(actor, limit);
      return res.json({derivations});
    })
  );

  router.get(
    '/reviews',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = req.query.status ? String(req.query.status) : undefined;
      const valid: Array<Exclude<VerificationReviewStatus, 'none'>> = ['pending', 'approved', 'rejected', 'deferred'];
      const status =
        rawStatus && valid.includes(rawStatus as Exclude<VerificationReviewStatus, 'none'>)
          ? (rawStatus as Exclude<VerificationReviewStatus, 'none'>)
          : undefined;
      const claimId = req.query.claimId ? String(req.query.claimId) : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const reviews = await service.listReviews(actor, {claimId, status, limit});
      return res.json({reviews});
    })
  );

  router.post(
    '/reviews/:reviewId/decide',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = decideReviewSchema.parse(req.body ?? {});
      const result = await service.decideReview(req.params.reviewId, parsed, actor);
      return res.json(result);
    })
  );

  return router;
}
