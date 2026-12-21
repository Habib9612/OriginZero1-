/**
 * OriginZero GIE-03 — Express Sub-Router for Entity Intelligence & Resolution.
 *
 * Mounted at `/api/v1/gie/entities` inside `createGieRouter()`, inheriting:
 * 1. `ORIGINZERO_GIE_ENABLED=true` feature flag gate (503 when off)
 * 2. OriginZero's existing `requireTenantAuth` middleware
 * 3. Zod input validation & bounded request sizes
 * 4. Strict tenant isolation & admin/owner role guards on merge/split/review decisions
 */
import express, {type NextFunction, type Request, type RequestHandler, type Response} from 'express';
import {z} from 'zod';
import {getDatabase} from '../../db/index.ts';
import type {TenantContext} from '../../types.ts';
import {GieError, type GieActor} from '../types.ts';
import type {EntityService} from './entityService.ts';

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

const identifierInputSchema = z.object({
  namespace: z.string().min(2).max(64),
  value: z.string().min(1).max(256),
  isVerified: z.boolean().optional(),
  sourceRef: z.string().max(256).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

const aliasKindEnum = z.enum([
  'canonical',
  'legal_name',
  'acronym',
  'abbreviation',
  'historical',
  'transliteration',
  'localized',
  'alternative',
  'brand',
]);

const relationHintSchema = z.object({
  predicateKey: z.string().min(1).max(80),
  targetEntityId: z.string().max(128).optional(),
  targetName: z.string().max(256).optional(),
  verified: z.boolean().optional(),
  sourceRef: z.string().max(256).optional(),
});

const normalizeSchema = z.object({
  name: z.string().min(1).max(512),
  language: z.string().max(16).optional(),
});

const recognizeSchema = z.object({
  sourceDocumentId: z.string().min(1).max(200),
  blockId: z.string().max(128).nullable().optional(),
  text: z.string().min(1).max(100_000),
  language: z.string().max(16).optional(),
  ontologyId: z.string().max(80).optional(),
  persist: z.boolean().optional(),
  maxMentions: z.number().int().min(1).max(500).optional(),
  knownLexicon: z
    .array(
      z.object({
        label: z.string().min(2).max(160),
        typeUriOrKey: z.string().min(2).max(300),
        language: z.string().max(16).optional(),
      })
    )
    .max(500)
    .optional(),
});

const createEntitySchema = z.object({
  scope: z.enum(['tenant', 'global']).optional(),
  entityTypeUri: z.string().min(5).max(300),
  canonicalName: z.string().min(1).max(300),
  ontologyId: z.string().max(80).optional(),
  language: z.string().max(16).optional(),
  description: z.string().max(2000).optional(),
  aliases: z
    .array(
      z.object({
        text: z.string().min(1).max(300),
        aliasKind: aliasKindEnum.optional(),
        language: z.string().max(16).optional(),
        sourceRef: z.string().max(256).optional(),
      })
    )
    .max(100)
    .optional(),
  identifiers: z.array(identifierInputSchema).max(50).optional(),
  contextProfile: z
    .object({
      domainKeywords: z.array(z.string().max(80)).max(100).optional(),
      jurisdictions: z.array(z.string().max(64)).max(30).optional(),
      countries: z.array(z.string().max(64)).max(30).optional(),
      industries: z.array(z.string().max(80)).max(30).optional(),
      summary: z.string().max(1000).optional(),
      sourceDocumentIds: z.array(z.string().max(200)).max(100).optional(),
    })
    .optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  knownRelations: z.array(relationHintSchema).max(100).optional(),
});

const resolveSchema = z.object({
  name: z.string().min(1).max(512),
  mentionId: z.string().max(128).nullable().optional(),
  language: z.string().max(16).optional(),
  proposedTypeUri: z.string().max(300).nullable().optional(),
  ontologyId: z.string().max(80).optional(),
  includeGlobal: z.boolean().optional(),
  identifiers: z.array(identifierInputSchema).max(30).optional(),
  contextText: z.string().max(4000).optional(),
  contextKeywords: z.array(z.string().max(80)).max(80).optional(),
  country: z.string().max(64).optional(),
  relationHints: z.array(relationHintSchema).max(50).optional(),
  persist: z.boolean().optional(),
  autoQueueReview: z.boolean().optional(),
  maxCandidates: z.number().int().min(1).max(100).optional(),
});

const addAliasSchema = z.object({
  aliasText: z.string().min(1).max(300),
  aliasKind: aliasKindEnum.optional(),
  language: z.string().max(16).optional(),
  sourceRef: z.string().max(256).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

const mergeSchema = z.object({
  survivingEntityId: z.string().min(3).max(128),
  absorbedEntityId: z.string().min(3).max(128),
  reason: z.string().min(5).max(1000),
});

const reverseMergeSchema = z.object({
  reason: z.string().min(5).max(1000),
});

const splitSchema = z.object({
  newCanonicalName: z.string().min(1).max(300),
  newEntityTypeUri: z.string().min(5).max(300).optional(),
  moveAliasIds: z.array(z.string().max(128)).max(100).optional(),
  moveIdentifierIds: z.array(z.string().max(128)).max(50).optional(),
  reason: z.string().min(5).max(1000),
  ontologyId: z.string().max(80).optional(),
});

const requestReviewSchema = z.object({
  reviewKind: z.enum(['resolution_disambiguation', 'identifier_conflict', 'merge_approval', 'split_request']),
  resolutionId: z.string().max(128).nullable().optional(),
  mentionId: z.string().max(128).nullable().optional(),
  primaryEntityId: z.string().max(128).nullable().optional(),
  candidateEntityId: z.string().max(128).nullable().optional(),
  reason: z.string().min(5).max(1000),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

const decideReviewSchema = z.object({
  status: z.enum(['approved', 'rejected', 'deferred']),
  notes: z.string().max(2000).default(''),
});

export function createEntityRouter(entityService: EntityService): express.Router {
  const router = express.Router();

  router.post(
    '/normalize',
    wrapAsync(async (req, res) => {
      await resolveActor(req);
      const parsed = normalizeSchema.parse(req.body ?? {});
      const normalized = entityService.normalizeMention(parsed.name, parsed.language);
      return res.json({normalized});
    })
  );

  router.post(
    '/recognize',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = recognizeSchema.parse(req.body ?? {});
      const mentions = await entityService.recognizeMentions(parsed, actor);
      return res.status(201).json({mentions, count: mentions.length});
    })
  );

  router.get(
    '/mentions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const docId = String(req.query.sourceDocumentId || '').trim();
      if (!docId) {
        throw new GieError('sourceDocumentId query parameter is required.', 400, 'VALIDATION_ERROR');
      }
      const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
      const mentions = await entityService.listDocumentMentions(docId, actor, limit);
      return res.json({mentions});
    })
  );

  router.post(
    '/candidates',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = resolveSchema.parse(req.body ?? {});
      const result = await entityService.searchCandidates(parsed, actor);
      return res.json(result);
    })
  );

  router.post(
    '/resolve',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = resolveSchema.parse(req.body ?? {});
      const resolution = await entityService.resolveEntity(parsed, actor);
      return res.json({resolution});
    })
  );

  router.get(
    '/resolutions/:resolutionId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const resolution = await entityService.getResolution(req.params.resolutionId, actor);
      return res.json({resolution});
    })
  );

  router.get(
    '/reviews',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = req.query.status ? String(req.query.status) : undefined;
      const validStatus =
        rawStatus && ['pending', 'approved', 'rejected', 'deferred'].includes(rawStatus)
          ? (rawStatus as 'pending' | 'approved' | 'rejected' | 'deferred')
          : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const reviews = await entityService.listReviews(actor, validStatus, limit);
      return res.json({reviews});
    })
  );

  router.post(
    '/reviews',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = requestReviewSchema.parse(req.body ?? {});
      const review = await entityService.requestReview(parsed, actor);
      return res.status(201).json({review});
    })
  );

  router.post(
    '/reviews/:reviewId/decide',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = decideReviewSchema.parse(req.body ?? {});
      const review = await entityService.decideReview(req.params.reviewId, parsed, actor);
      return res.json({review});
    })
  );

  router.post(
    '/merge',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = mergeSchema.parse(req.body ?? {});
      const mergeEvent = await entityService.mergeEntities(parsed, actor);
      return res.status(201).json({mergeEvent});
    })
  );

  router.post(
    '/merges/:mergeId/reverse',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = reverseMergeSchema.parse(req.body ?? {});
      const result = await entityService.reverseMerge(req.params.mergeId, parsed.reason, actor);
      return res.json(result);
    })
  );

  router.get(
    '/',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const includeGlobal = req.query.includeGlobal !== 'false';
      const entityTypeUri = req.query.entityTypeUri ? String(req.query.entityTypeUri) : undefined;
      const entities = await entityService.listEntities(actor, {includeGlobal, entityTypeUri, limit});
      return res.json({entities});
    })
  );

  router.post(
    '/',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = createEntitySchema.parse(req.body ?? {});
      const entity = await entityService.createEntity(parsed, actor);
      return res.status(201).json({entity});
    })
  );

  router.get(
    '/:entityId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const entity = await entityService.getEntityProfile(req.params.entityId, actor);
      return res.json({entity});
    })
  );

  router.get(
    '/:entityId/aliases',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const profile = await entityService.getEntityProfile(req.params.entityId, actor);
      return res.json({aliases: profile.aliases});
    })
  );

  router.post(
    '/:entityId/aliases',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = addAliasSchema.parse(req.body ?? {});
      const alias = await entityService.addAlias(req.params.entityId, parsed, actor);
      return res.status(201).json({alias});
    })
  );

  router.post(
    '/:entityId/identifiers',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = identifierInputSchema.parse(req.body ?? {});
      const identifier = await entityService.addIdentifier(req.params.entityId, parsed, actor);
      return res.status(201).json({identifier});
    })
  );

  router.post(
    '/:entityId/split',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = splitSchema.parse(req.body ?? {});
      const result = await entityService.splitEntity(req.params.entityId, parsed, actor);
      return res.status(201).json(result);
    })
  );

  router.get(
    '/:entityId/history',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const history = await entityService.getIdentityHistory(req.params.entityId, actor, limit);
      return res.json({history});
    })
  );

  return router;
}
