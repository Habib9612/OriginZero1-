/**
 * OriginZero GIE-06 — Alignment & Promotion Route Registration.
 *
 * Mounted on the existing `/api/v1/gie` router (already behind
 * `ORIGINZERO_GIE_ENABLED` and `requireTenantAuth`).
 */
import type express from 'express';
import type {NextFunction, Request, RequestHandler, Response} from 'express';
import {z} from 'zod';
import type {TenantContext} from '../../types.ts';
import type {GieActor} from '../types.ts';
import type {AlignmentService} from './alignmentService.ts';
import type {PromotionService} from './promotionService.ts';
import type {AlignmentProposalStatus, PromotionRequestStatus} from './types.ts';

type RequestWithTenant = Request & {tenant?: TenantContext};

const decideProposalSchema = z.object({
  decision: z.enum(['accepted', 'rejected']),
  reason: z.string().max(1000).optional(),
});

const createPromotionSchema = z.object({
  typeUris: z.array(z.string().min(5).max(300)).min(1).max(100),
  targetLevel: z.enum(['domain', 'core']),
  targetDomainKey: z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/).nullable().optional(),
  justification: z.string().min(5).max(2000),
});

const reviewPromotionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  targetOntologyId: z.string().min(2).max(64).optional(),
  reason: z.string().max(1000).optional(),
});

export function registerAlignmentRoutes(
  router: express.Router,
  deps: {
    alignmentService: AlignmentService;
    promotionService: PromotionService;
    resolveActor: (req: RequestWithTenant) => Promise<GieActor>;
    wrapAsync: (
      fn: (req: RequestWithTenant, res: Response, next: NextFunction) => Promise<unknown>
    ) => RequestHandler;
  }
): void {
  const {alignmentService, promotionService, resolveActor, wrapAsync} = deps;

  // POST /api/v1/gie/ontologies/:ontologyId/alignments/compute
  router.post(
    '/ontologies/:ontologyId/alignments/compute',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const result = await alignmentService.computeAlignments(req.params.ontologyId, actor);
      return res.json(result);
    })
  );

  // GET /api/v1/gie/alignments?ontologyId=&status=
  router.get(
    '/alignments',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const ontologyId = typeof req.query.ontologyId === 'string' && req.query.ontologyId.trim()
        ? req.query.ontologyId.trim()
        : undefined;
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const status =
        rawStatus === 'pending' || rawStatus === 'accepted' || rawStatus === 'rejected'
          ? (rawStatus as AlignmentProposalStatus)
          : undefined;
      const limit = Number(req.query.limit) || undefined;
      const proposals = await alignmentService.listProposals(actor, {ontologyId, status, limit});
      return res.json({proposals});
    })
  );

  // POST /api/v1/gie/alignments/:proposalId/decide
  router.post(
    '/alignments/:proposalId/decide',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = decideProposalSchema.parse(req.body ?? {});
      const result = await alignmentService.decideProposal(req.params.proposalId, parsed, actor);
      return res.json(result);
    })
  );

  // POST /api/v1/gie/ontologies/:ontologyId/promotions
  router.post(
    '/ontologies/:ontologyId/promotions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = createPromotionSchema.parse(req.body ?? {});
      const promotion = await promotionService.createPromotionRequest(
        req.params.ontologyId,
        {
          typeUris: parsed.typeUris,
          targetLevel: parsed.targetLevel,
          targetDomainKey: parsed.targetDomainKey ?? null,
          justification: parsed.justification,
        },
        actor
      );
      return res.status(201).json({promotion});
    })
  );

  // GET /api/v1/gie/promotions
  router.get(
    '/promotions',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const status =
        rawStatus === 'pending' ||
        rawStatus === 'approved' ||
        rawStatus === 'rejected' ||
        rawStatus === 'merged'
          ? (rawStatus as PromotionRequestStatus)
          : undefined;
      const limit = Number(req.query.limit) || undefined;
      const promotions = await promotionService.listPromotionRequests(actor, {status, limit});
      return res.json({promotions});
    })
  );

  // GET /api/v1/gie/promotions/:requestId
  router.get(
    '/promotions/:requestId',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const promotion = await promotionService.getPromotionRequest(req.params.requestId, actor);
      return res.json({promotion});
    })
  );

  // POST /api/v1/gie/promotions/:requestId/review
  router.post(
    '/promotions/:requestId/review',
    wrapAsync(async (req, res) => {
      const actor = await resolveActor(req);
      const parsed = reviewPromotionSchema.parse(req.body ?? {});
      const result = await promotionService.reviewPromotionRequest(req.params.requestId, parsed, actor);
      return res.json(result);
    })
  );
}
