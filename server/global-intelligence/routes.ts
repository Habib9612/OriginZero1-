/**
 * OriginZero GIE-02 — Express API Router (`/api/v1/gie`).
 *
 * Strictly gated behind:
 * 1. `ORIGINZERO_GIE_ENABLED=true` feature flag (returns 503 when disabled)
 * 2. OriginZero's existing `requireTenantAuth` middleware
 * 3. Zod input validation on all mutating payloads
 * 4. Canonical L1/L2 mutations restricted to platform admins (`admin_key` or `user.role === 'admin'`)
 */
import express, {type NextFunction, type Request, type RequestHandler, type Response} from 'express';
import {z} from 'zod';
import {getDatabase} from '../db/index.ts';
import type {TenantContext} from '../types.ts';
import {getGieConfigSummary, isGieEnabled} from './config.ts';
import type {OntologyService} from './ontologyService.ts';
import type {EntityService} from './entity-resolution/entityService.ts';
import {createEntityRouter} from './entity-resolution/entityRoutes.ts';
import type {RelationshipService} from './relationships/relationshipService.ts';
import {createGraphRouter, createRelationshipRouter} from './relationships/relationshipRoutes.ts';
import type {VerificationService} from './verification/verificationService.ts';
import {createVerificationRouter} from './verification/verificationRoutes.ts';
import type {AlignmentService} from './alignment/alignmentService.ts';
import type {PromotionService} from './alignment/promotionService.ts';
import {registerAlignmentRoutes} from './alignment/alignmentRoutes.ts';
import type {AcquisitionService} from './acquisition/acquisitionService.ts';
import {registerAcquisitionRoutes} from './acquisition/acquisitionRoutes.ts';
import {GieError, type GieActor, type OntologyDefinition} from './types.ts';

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

const propertySchema = z.object({
  key: z.string().min(2).max(64),
  label: z.string().min(1).max(120),
  dataType: z.enum(['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'uri', 'json', 'enum']),
  required: z.boolean().optional(),
  description: z.string().max(500).optional(),
  enumValues: z.array(z.string().min(1)).optional(),
  pattern: z.string().max(256).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});

const typeDefSchema = z.object({
  typeKey: z.string().min(2).max(64),
  uri: z.string().min(5).max(300),
  category: z.enum(['domain_entity', 'event', 'artifact', 'epistemic_meta', 'analytical_meta']),
  parentTypeUri: z.string().min(5).max(300).nullable(),
  label: z.string().min(1).max(120),
  description: z.string().max(1000),
  isAbstract: z.boolean().optional(),
  properties: z.array(propertySchema).default([]),
});

const predicateDefSchema = z.object({
  predicateKey: z.string().min(2).max(64),
  uri: z.string().min(5).max(300),
  predicateKind: z.enum(['domain', 'taxonomic', 'epistemic', 'provenance']),
  domainUris: z.array(z.string().min(5).max(300)).min(1),
  rangeUris: z.array(z.string().min(5).max(300)).min(1),
  cardinality: z.enum(['one_to_one', 'one_to_many', 'many_to_one', 'many_to_many']),
  inversePredicateUri: z.string().min(5).max(300).nullable().optional(),
  isTemporal: z.boolean(),
  requiresVerifiedForAuto: z.boolean(),
  label: z.string().min(1).max(120),
  description: z.string().max(1000),
});

const definitionSchema = z.object({
  namespaceUri: z.string().min(8).max(240),
  types: z.array(typeDefSchema),
  predicates: z.array(predicateDefSchema),
  externalAlignments: z
    .array(
      z.object({
        localUri: z.string(),
        externalUri: z.string(),
        relation: z.enum(['exactMatch', 'closeMatch', 'narrowMatch', 'broadMatch']),
        standard: z.string(),
      })
    )
    .optional(),
});

const createOntologySchema = z.object({
  ontologyId: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/),
  level: z.enum(['core', 'domain', 'customer']),
  namespaceUri: z.string().min(8).max(240),
  domainKey: z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/).nullable().optional(),
  parentOntologyId: z.string().min(2).max(64).nullable().optional(),
  displayName: z.string().min(2).max(140),
  description: z.string().max(1000).optional(),
});

const createDraftSchema = z.object({
  semver: z.string().min(5).max(32),
  definition: definitionSchema,
  releaseNotes: z.string().max(2000).default(''),
  automatedProposal: z.boolean().optional(),
});

const publishSchema = z.object({
  releaseNotes: z.string().max(2000).optional(),
  manualReviewConfirmed: z.boolean().optional(),
});

const rollbackSchema = z.object({
  targetVersionId: z.string().min(3).max(128),
  reason: z.string().min(5).max(1000),
});

const sourcePolicyCreateSchema = z.object({
  scope: z.enum(['global', 'tenant']).optional(),
  sourceKey: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
  displayName: z.string().min(2).max(140),
  sourceCategory: z.enum(['regulatory', 'scientific', 'open_web', 'archive', 'customer_connector', 'upload']),
  ownerName: z.string().min(2).max(160),
  sourceUrl: z.string().max(500).nullable().optional(),
  licenceId: z.string().min(2).max(120),
  copyrightNotice: z.string().max(1000).optional(),
  tosUrl: z.string().max(500).nullable().optional(),
  tosReviewedAt: z.string().nullable().optional(),
  robotsPolicy: z.enum(['strict_respect', 'api_contract', 'customer_authorized', 'not_applicable']).default('strict_respect'),
  privacyClassification: z.enum(['none', 'public_figures_only', 'potential_pii_redact', 'prohibited']).default('potential_pii_redact'),
  legalBasis: z.enum(['public_domain', 'open_licence', 'contractual_consent', 'customer_controller']),
  retentionDays: z.number().int().min(1).max(36500).default(365),
  deletionRequiredOnRevoke: z.boolean().default(true),
  commercialReuseAllowed: z.boolean().default(false),
  aiTrainingEligible: z.boolean().default(false),
  rateLimitRps: z.number().positive().max(1000).default(1),
  requiredUserAgent: z.string().max(240).nullable().optional(),
  isActive: z.boolean().default(true),
});

export interface GieRouterOptions {
  featureEnabledOverride?: () => boolean;
  entityService?: EntityService;
  relationshipService?: RelationshipService;
  verificationService?: VerificationService;
  alignmentService?: AlignmentService;
  promotionService?: PromotionService;
  acquisitionService?: AcquisitionService;
}

export function createGieRouter(service: OntologyService, options: GieRouterOptions = {}): express.Router {
  const router = express.Router();

  const checkEnabled: RequestHandler = (_req, res, next) => {
    const enabled = options.featureEnabledOverride ? options.featureEnabledOverride() : isGieEnabled();
    if (!enabled) {
      return res.status(503).json({
        error: 'Global Intelligence Engine (GIE) is disabled. Set ORIGINZERO_GIE_ENABLED=true to enable.',
        code: 'GIE_DISABLED',
      });
    }
    return next();
  };

  // Status endpoint reports flag state even when disabled (no sensitive data)
  router.get('/status', (_req, res) => {
    const summary = getGieConfigSummary();
    if (options.featureEnabledOverride) {
      summary.enabled = options.featureEnabledOverride();
    }
    return res.json(summary);
  });

  router.use(checkEnabled);

  // ---- Ontologies ----

  router.get(
    '/ontologies',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const ontologies = await service.listOntologies(actor);
      return res.json({ontologies});
    })
  );

  router.post(
    '/ontologies',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = createOntologySchema.parse(req.body ?? {});
      const ontology = await service.createOntology(parsed, actor);
      return res.status(201).json({ontology});
    })
  );

  router.get(
    '/ontologies/:ontologyId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const result = await service.getOntologyWithActiveVersion(req.params.ontologyId, actor);
      return res.json(result);
    })
  );

  router.get(
    '/ontologies/:ontologyId/versions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const versions = await service.listVersions(req.params.ontologyId, actor);
      return res.json({versions});
    })
  );

  router.get(
    '/ontologies/:ontologyId/versions/:versionId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const version = await service.getVersion(req.params.ontologyId, req.params.versionId, actor);
      return res.json({version});
    })
  );

  router.post(
    '/ontologies/:ontologyId/versions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = createDraftSchema.parse(req.body ?? {});
      const result = await service.createDraftVersion(
        req.params.ontologyId,
        {
          semver: parsed.semver,
          definition: parsed.definition as OntologyDefinition,
          releaseNotes: parsed.releaseNotes,
          automatedProposal: parsed.automatedProposal,
        },
        actor
      );
      return res.status(201).json(result);
    })
  );

  router.post(
    '/ontologies/:ontologyId/versions/:versionId/publish',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = publishSchema.parse(req.body ?? {});
      const result = await service.publishVersion(
        req.params.ontologyId,
        req.params.versionId,
        parsed,
        actor
      );
      return res.json(result);
    })
  );

  router.post(
    '/ontologies/:ontologyId/rollback',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = rollbackSchema.parse(req.body ?? {});
      const result = await service.rollbackToVersion(
        req.params.ontologyId,
        parsed.targetVersionId,
        parsed.reason,
        actor
      );
      return res.json(result);
    })
  );

  router.get(
    '/ontologies/:ontologyId/audit',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const limit = Number(req.query.limit) || 50;
      const events = await service.listAuditEvents(req.params.ontologyId, actor, limit);
      return res.json({events});
    })
  );

  router.get(
    '/ontologies/:ontologyId/export',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawFmt = String(req.query.format || 'jsonld').toLowerCase();
      const format: 'jsonld' | 'turtle' | 'shacl' =
        rawFmt === 'turtle' || rawFmt === 'ttl'
          ? 'turtle'
          : rawFmt === 'shacl'
            ? 'shacl'
            : 'jsonld';
      const exported = await service.exportOntology(req.params.ontologyId, format, actor);
      res.setHeader('Content-Type', exported.contentType);
      if (typeof exported.body === 'string') {
        return res.send(exported.body);
      }
      return res.json(exported.body);
    })
  );

  router.post(
    '/ontologies/:ontologyId/snippet',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const bodySchema = z.object({types: z.array(z.string().min(1)).optional()});
      const parsed = bodySchema.parse(req.body ?? {});
      const snippet = await service.buildSnippet(req.params.ontologyId, parsed.types, actor);
      return res.json({snippet});
    })
  );

  router.post(
    '/ontologies/:ontologyId/validate-instance',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const bodySchema = z.object({
        typeUri: z.string().min(5),
        properties: z.record(z.string(), z.unknown()).default({}),
        tripleCheck: z
          .object({
            subjectTypeUri: z.string().min(5),
            predicateUri: z.string().min(5),
            objectTypeUri: z.string().min(5),
          })
          .optional(),
      });
      const parsed = bodySchema.parse(req.body ?? {});
      const result = await service.validateInstance(req.params.ontologyId, parsed, actor);
      return res.json(result);
    })
  );

  // ---- Source Rights Policies ----

  router.get(
    '/sources/policies',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const policies = await service.listSourcePolicies(actor);
      return res.json({policies});
    })
  );

  router.get(
    '/sources/policies/:policyId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const policy = await service.getSourcePolicy(req.params.policyId, actor);
      return res.json({policy});
    })
  );

  router.post(
    '/sources/policies',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = sourcePolicyCreateSchema.parse(req.body ?? {});
      const policy = await service.createSourcePolicy(
        {
          ...parsed,
          copyrightNotice: parsed.copyrightNotice ?? '',
          sourceUrl: parsed.sourceUrl ?? null,
          tosUrl: parsed.tosUrl ?? null,
          tosReviewedAt: parsed.tosReviewedAt ?? null,
          requiredUserAgent: parsed.requiredUserAgent ?? null,
        },
        actor
      );
      return res.status(201).json({policy});
    })
  );

  router.patch(
    '/sources/policies/:policyId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const patchSchema = sourcePolicyCreateSchema.partial().omit({sourceKey: true, scope: true});
      const parsed = patchSchema.parse(req.body ?? {});
      const policy = await service.updateSourcePolicy(req.params.policyId, parsed, actor);
      return res.json({policy});
    })
  );

  // ---- GIE-03: Entity Intelligence & Resolution ----
  if (options.entityService) {
    router.use('/entities', createEntityRouter(options.entityService));
  }

  // ---- GIE-04: Relationship Intelligence & Knowledge Graph ----
  if (options.relationshipService) {
    router.use('/relationships', createRelationshipRouter(options.relationshipService));
    router.use('/graph', createGraphRouter(options.relationshipService));
  }

  // ---- GIE-05: Verification, Contradiction Detection & Evidence-Based Reasoning ----
  if (options.verificationService) {
    router.use('/verification', createVerificationRouter(options.verificationService));
  }

  // ---- GIE-06: Ontology Alignment & Promotion ----
  if (options.alignmentService && options.promotionService) {
    registerAlignmentRoutes(router, {
      alignmentService: options.alignmentService,
      promotionService: options.promotionService,
      resolveActor,
      wrapAsync,
    });
  }

  // ---- GIE-07: Global Acquisition & Signals ----
  if (options.acquisitionService) {
    registerAcquisitionRoutes(router, {
      acquisitionService: options.acquisitionService,
      resolveActor,
      wrapAsync,
    });
  }

  return router;
}
