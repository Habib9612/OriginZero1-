/**
 * OriginZero Model Intelligence — Document Extraction REST API Router (`/api/model-intelligence/extraction`).
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import type {ExtractionService} from './extractionService.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant) {
    throw Object.assign(new Error('Authentication required.'), {statusCode: 401, code: 'UNAUTHORIZED'});
  }
  return req.tenant;
}

function handleExtractionError(err: unknown, res: Response) {
  if (res.headersSent) return;
  const status = typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 500;
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : 'EXTRACTION_ERROR';
  const message =
    status < 500 && err instanceof Error
      ? err.message
      : 'Unable to complete document extraction operation.';
  return res.status(status).json({error: message, code, ...( (err as any)?.extractionId ? {extractionId: (err as any).extractionId} : {} )});
}

export function createExtractionRouter(
  service: ExtractionService,
  options: {
    beforeMutate?: (req: Request, res: Response, next: NextFunction) => void;
    beforeRead?: (req: Request, res: Response, next: NextFunction) => void;
  } = {}
) {
  const router = express.Router();
  const mutateGuard = options.beforeMutate ?? ((_req, _res, next) => next());
  const readGuard = options.beforeRead ?? ((_req, _res, next) => next());

  // GET /api/model-intelligence/extraction/capabilities
  router.get('/capabilities', readGuard, (_req: Request, res: Response) => {
    return res.json(service.getCapabilities());
  });

  // POST /api/model-intelligence/extraction/artifacts/:artifactId/extract
  router.post('/artifacts/:artifactId/extract', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const artifactId = String(req.params.artifactId || '').trim();
      if (!artifactId) {
        return res.status(400).json({error: 'Invalid artifact ID.', code: 'INVALID_ID'});
      }
      const versionNumberRaw = req.query.version ? Number(req.query.version) : null;
      const versionNumber = Number.isInteger(versionNumberRaw) && versionNumberRaw! > 0 ? versionNumberRaw : null;

      const result = await service.extractArtifact({
        tenant,
        artifactId,
        versionNumber,
        ipAddress: req.ip ?? null,
      });

      return res.status(201).json({
        extraction: result.extraction,
        blockCount: result.blocks.length,
      });
    } catch (err) {
      return handleExtractionError(err, res);
    }
  });

  // GET /api/model-intelligence/extraction/artifacts/:artifactId/extractions
  router.get('/artifacts/:artifactId/extractions', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const artifactId = String(req.params.artifactId || '').trim();
      if (!artifactId) {
        return res.status(400).json({error: 'Invalid artifact ID.', code: 'INVALID_ID'});
      }
      const extractions = await service.listExtractions(tenant.tenantId, artifactId);
      return res.json({extractions});
    } catch (err) {
      return handleExtractionError(err, res);
    }
  });

  // GET /api/model-intelligence/extraction/extractions/:extractionId
  router.get('/extractions/:extractionId', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const extractionId = String(req.params.extractionId || '').trim();
      const extraction = await service.getExtraction(tenant.tenantId, extractionId);
      return res.json({extraction});
    } catch (err) {
      return handleExtractionError(err, res);
    }
  });

  // GET /api/model-intelligence/extraction/extractions/:extractionId/blocks
  router.get('/extractions/:extractionId/blocks', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const extractionId = String(req.params.extractionId || '').trim();
      const limitRaw = req.query.limit ? Number(req.query.limit) : 100;
      const offsetRaw = req.query.offset ? Number(req.query.offset) : 0;
      const limit = Number.isFinite(limitRaw) ? limitRaw : 100;
      const offset = Number.isFinite(offsetRaw) ? offsetRaw : 0;

      const data = await service.listBlocks(tenant.tenantId, extractionId, limit, offset);
      return res.json({
        blocks: data.blocks,
        total: data.total,
        limit,
        offset,
      });
    } catch (err) {
      return handleExtractionError(err, res);
    }
  });

  // GET /api/model-intelligence/extraction/extractions/:extractionId/blocks/:blockId
  router.get('/extractions/:extractionId/blocks/:blockId', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const extractionId = String(req.params.extractionId || '').trim();
      const blockId = String(req.params.blockId || '').trim();
      const block = await service.getBlock(tenant.tenantId, extractionId, blockId);
      return res.json({block});
    } catch (err) {
      return handleExtractionError(err, res);
    }
  });

  // POST /api/model-intelligence/extraction/extractions/:extractionId/reprocess
  router.post('/extractions/:extractionId/reprocess', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const extractionId = String(req.params.extractionId || '').trim();
      const result = await service.reprocessExtraction({
        tenant,
        extractionId,
        ipAddress: req.ip ?? null,
      });
      return res.status(201).json({
        extraction: result.extraction,
        blockCount: result.blocks.length,
      });
    } catch (err) {
      return handleExtractionError(err, res);
    }
  });

  return router;
}
