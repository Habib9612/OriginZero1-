/**
 * OriginZero GIE-04 — Express Sub-Routers for Relationship Intelligence & Graph Traversal.
 *
 * Mounted at `/api/v1/gie/relationships` and `/api/v1/gie/graph` inside
 * `createGieRouter()`, inheriting:
 * 1. `ORIGINZERO_GIE_ENABLED=true` feature flag gate (503 when disabled)
 * 2. OriginZero's existing `requireTenantAuth` middleware
 * 3. Zod input validation & bounded request/traversal budgets
 * 4. Strict tenant isolation & role checks (admin/owner for review/temporal mutations;
 *    platform admin for governed ontology extension install)
 */
import express, {type NextFunction, type Request, type RequestHandler, type Response} from 'express';
import {z} from 'zod';
import {getDatabase} from '../../db/index.ts';
import type {TenantContext} from '../../types.ts';
import {GieError, type GieActor} from '../types.ts';
import {installRelationshipOntologyExtension} from './ontologyExtension.ts';
import {HARD_GRAPH_LIMITS} from './relationshipConfig.ts';
import type {RelationshipService} from './relationshipService.ts';
import type {RelationshipCandidateStatus, RelationshipReviewStatus, VerificationStatus} from './types.ts';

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

const sourceRightsSchema = z.object({
  licenceId: z.string().max(120).optional(),
  commercialReuseAllowed: z.boolean().optional(),
  aiTrainingEligible: z.boolean().optional(),
  retentionDays: z.number().int().min(1).max(36500).optional(),
  sourceUrl: z.string().max(500).nullable().optional(),
  copyrightNotice: z.string().max(1000).optional(),
  consentScope: z.string().max(240).optional(),
});

const provenanceSchema = z.object({
  sourceId: z.string().min(1).max(200),
  sourceGroupKey: z.string().max(200).optional(),
  sourceDocumentId: z.string().min(1).max(200),
  rawArtifactId: z.string().max(200).nullable().optional(),
  rawArtifactVersionId: z.string().max(200).nullable().optional(),
  evidenceRecordId: z.string().max(200).nullable().optional(),
  temporalSnapshotId: z.string().max(200).nullable().optional(),
  sourceReliabilityTier: z
    .enum(['primary_regulatory', 'peer_reviewed', 'authoritative_api', 'standard', 'weak_unverified'])
    .optional(),
  sourceRights: sourceRightsSchema.optional(),
  observedAt: z.string().max(64).optional(),
});

const extractSchema = z.object({
  text: z.string().min(1).max(100_000),
  provenance: provenanceSchema,
  ontologyId: z.string().max(80).optional(),
  language: z.string().max(16).optional(),
  maxMentions: z.number().int().min(1).max(200).optional(),
  autoAccept: z.boolean().optional(),
  entityHints: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        entityId: z.string().max(128).optional(),
        typeUri: z.string().max(300).optional(),
      })
    )
    .max(200)
    .optional(),
});

const structuredRelationshipSchema = z.object({
  relationship: z.object({
    subjectName: z.string().max(300).optional(),
    subjectEntityId: z.string().max(128).optional(),
    subjectTypeUri: z.string().max(300).optional(),
    predicateKeyOrUri: z.string().min(1).max(300),
    objectName: z.string().max(300).optional(),
    objectEntityId: z.string().max(128).optional(),
    objectTypeUri: z.string().max(300).optional(),
    exactQuote: z.string().max(4000),
    properties: z.record(z.string(), z.unknown()).optional(),
    validFrom: z.string().max(64).nullable().optional(),
    validUntil: z.string().max(64).nullable().optional(),
    polarity: z.enum(['supports', 'contradicts']).optional(),
    evidenceKind: z.enum(['direct', 'indirect', 'structured_api', 'inferred']).optional(),
    isInference: z.boolean().optional(),
    extractionConfidence: z.number().min(0).max(1).optional(),
    charStart: z.number().int().min(0).nullable().optional(),
    charEnd: z.number().int().min(0).nullable().optional(),
    blockId: z.string().max(128).nullable().optional(),
    language: z.string().max(16).optional(),
  }),
  provenance: provenanceSchema,
  ontologyId: z.string().max(80).optional(),
  autoAccept: z.boolean().optional(),
});

const endRelationshipSchema = z.object({
  validUntil: z.string().min(4).max(64),
  reason: z.string().min(3).max(1000),
  provenance: provenanceSchema.optional(),
  exactQuote: z.string().max(4000).optional(),
});

const contradictSchema = z.object({
  reason: z.string().min(3).max(1000),
  exactQuote: z.string().min(1).max(4000),
  provenance: provenanceSchema,
});

const decideReviewSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'deferred']),
  notes: z.string().max(2000).default(''),
});

const traverseSchema = z.object({
  rootEntityId: z.string().min(3).max(128),
  targetEntityId: z.string().min(3).max(128).optional(),
  direction: z.enum(['outgoing', 'incoming', 'both']).optional(),
  predicateKeys: z.array(z.string().min(1).max(80)).max(50).optional(),
  predicateUris: z.array(z.string().min(5).max(300)).max(50).optional(),
  verificationStatuses: z
    .array(z.enum(['unverified', 'corroborated', 'verified', 'contested', 'deprecated']))
    .max(5)
    .optional(),
  includeDeprecated: z.boolean().optional(),
  asOf: z.string().max(64).optional(),
  windowStart: z.string().max(64).optional(),
  windowEnd: z.string().max(64).optional(),
  includeEvidence: z.boolean().optional(),
  includeGlobal: z.boolean().optional(),
  maxDepth: z.number().int().min(1).max(HARD_GRAPH_LIMITS.absoluteMaxDepth).optional(),
  maxNodes: z.number().int().min(1).max(HARD_GRAPH_LIMITS.absoluteMaxNodes).optional(),
  maxRelationships: z.number().int().min(1).max(HARD_GRAPH_LIMITS.absoluteMaxRelationships).optional(),
  timeoutMs: z.number().int().min(50).max(HARD_GRAPH_LIMITS.absoluteMaxTimeoutMs).optional(),
});

export function createRelationshipRouter(service: RelationshipService): express.Router {
  const router = express.Router();

  router.post(
    '/extract',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = extractSchema.parse(req.body ?? {});
      const result = await service.extractFromText(parsed, actor);
      return res.status(201).json(result);
    })
  );

  router.post(
    '/structured',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = structuredRelationshipSchema.parse(req.body ?? {});
      const result = await service.ingestStructuredRelationship(parsed, actor);
      return res.status(201).json(result);
    })
  );

  router.post(
    '/extension/install',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const installed = await installRelationshipOntologyExtension(service.ontologyService, actor);
      return res.status(201).json({installed});
    })
  );

  router.get(
    '/candidates',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = req.query.status ? String(req.query.status) : undefined;
      const validStatuses: RelationshipCandidateStatus[] = [
        'pending',
        'accepted',
        'needs_review',
        'rejected',
        'unknown_predicate',
      ];
      const status =
        rawStatus && validStatuses.includes(rawStatus as RelationshipCandidateStatus)
          ? (rawStatus as RelationshipCandidateStatus)
          : undefined;
      const limit = Math.min(HARD_GRAPH_LIMITS.absoluteMaxPageLimit, Math.max(1, Number(req.query.limit) || 50));
      const candidates = await service.listCandidates(actor, status, limit);
      return res.json({candidates});
    })
  );

  router.get(
    '/reviews',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = req.query.status ? String(req.query.status) : undefined;
      const validStatuses: RelationshipReviewStatus[] = ['pending', 'approved', 'rejected', 'deferred'];
      const status =
        rawStatus && validStatuses.includes(rawStatus as RelationshipReviewStatus)
          ? (rawStatus as RelationshipReviewStatus)
          : undefined;
      const limit = Math.min(HARD_GRAPH_LIMITS.absoluteMaxPageLimit, Math.max(1, Number(req.query.limit) || 50));
      const reviews = await service.listReviews(actor, status, limit);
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

  router.get(
    '/entity/:entityId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawDir = String(req.query.direction || 'both').toLowerCase();
      const direction: 'outgoing' | 'incoming' | 'both' =
        rawDir === 'outgoing' || rawDir === 'incoming' ? rawDir : 'both';
      const rawPreds = req.query.predicateKeys ? String(req.query.predicateKeys) : '';
      const predicateKeys = rawPreds
        ? rawPreds
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
            .slice(0, 50)
        : undefined;
      const asOf = req.query.asOf ? String(req.query.asOf) : undefined;
      const includeEvidence = req.query.includeEvidence === 'true';
      const includeDeprecated = req.query.includeDeprecated === 'true';
      const limit = Math.min(HARD_GRAPH_LIMITS.absoluteMaxPageLimit, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const relationships = await service.getEntityRelationships(
        req.params.entityId,
        direction,
        {predicateKeys, asOf, includeEvidence, includeDeprecated, limit, offset},
        actor
      );
      return res.json({relationships, count: relationships.length});
    })
  );

  router.get(
    '/:assertionId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const assertion = await service.getRelationshipProfile(req.params.assertionId, actor);
      return res.json({assertion});
    })
  );

  router.get(
    '/:assertionId/evidence',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const profile = await service.getRelationshipProfile(req.params.assertionId, actor);
      return res.json({
        assertionId: profile.assertionId,
        evidence: profile.evidence,
        observations: profile.observations,
      });
    })
  );

  router.get(
    '/:assertionId/history',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Math.min(HARD_GRAPH_LIMITS.absoluteMaxPageLimit, Math.max(1, Number(req.query.limit) || 100));
      const history = await service.getRelationshipHistory(req.params.assertionId, actor, limit);
      return res.json({history});
    })
  );

  router.post(
    '/:assertionId/end',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = endRelationshipSchema.parse(req.body ?? {});
      const assertion = await service.endRelationship(req.params.assertionId, parsed, actor);
      return res.json({assertion});
    })
  );

  router.post(
    '/:assertionId/contradict',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = contradictSchema.parse(req.body ?? {});
      const result = await service.flagContradiction(req.params.assertionId, parsed, actor);
      return res.status(201).json(result);
    })
  );

  return router;
}

export function createGraphRouter(service: RelationshipService): express.Router {
  const router = express.Router();

  router.post(
    '/traverse',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = traverseSchema.parse(req.body ?? {});
      const result = await service.traverseGraph(
        {
          ...parsed,
          verificationStatuses: parsed.verificationStatuses as VerificationStatus[] | undefined,
        },
        actor
      );
      return res.json(result);
    })
  );

  return router;
}
