/**
 * OriginZero Model Intelligence — Phase 5 BYOM REST Router (`/api/model-intelligence/models`).
 *
 * Strictly enforces authenticated `req.tenant` (never trusts body `tenantId`).
 * Never returns plaintext or encrypted secret columns.
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import type {ModelsService} from './modelsService.ts';
import {
  DEFAULT_DISCOVERY_TIMEOUT_MS,
  discoverLocalModelServers,
  type DiscoverModelsOptions,
  type DiscoveryResult,
} from './discovery.ts';
import {ModelGatewayError, type ProviderId} from './types.ts';

const DEFAULT_DISCOVERY_CACHE_TTL_MS = 30_000;

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant?.tenantId) {
    throw new ModelGatewayError('Authentication required.', 401, 'UNAUTHENTICATED');
  }
  return req.tenant;
}

function actorFromTenant(tenant: TenantContext, req: Request) {
  return {
    actorType: tenant.apiKeyId ? ('api_key' as const) : tenant.userId ? ('user' as const) : ('system' as const),
    actorId: tenant.apiKeyId || tenant.userId || 'anonymous',
    ipAddress: req.ip ?? null,
  };
}

function sendSafeError(res: Response, err: unknown, fallbackCode: string, fallbackMessage: string) {
  if (err instanceof ModelGatewayError) {
    const message = err.statusCode >= 500 && err.code === 'DECRYPTION_FAILED'
      ? err.message
      : err.statusCode >= 500 && err.code !== 'ENCRYPTION_KEY_MISSING' && err.code !== 'ENCRYPTION_KEY_INVALID' && err.code !== 'PROVIDER_TIMEOUT' && err.code !== 'PROVIDER_UNREACHABLE'
        ? fallbackMessage
        : err.message;
    return res.status(err.statusCode).json({error: message, code: err.code});
  }
  return res.status(500).json({error: fallbackMessage, code: fallbackCode});
}

export function createModelsRouter(
  service: ModelsService,
  guards: {
    beforeRead?: Middleware;
    beforeMutate?: Middleware;
    discoverFn?: (options?: DiscoverModelsOptions) => Promise<DiscoveryResult>;
    discoveryCacheTtlMs?: number;
  } = {}
) {
  const router = express.Router();
  const readGuard: Middleware = guards.beforeRead ?? ((_req, _res, next) => next());
  const mutateGuard: Middleware = guards.beforeMutate ?? ((_req, _res, next) => next());
  const runDiscovery = guards.discoverFn ?? discoverLocalModelServers;
  const discoveryCacheTtlMs = Math.max(0, guards.discoveryCacheTtlMs ?? DEFAULT_DISCOVERY_CACHE_TTL_MS);
  const discoveryCache = new Map<string, {result: DiscoveryResult; expiresAt: number}>();

  // GET /api/model-intelligence/models/providers
  router.get('/providers', readGuard, (req: RequestWithTenant, res: Response) => {
    try {
      resolveTenant(req);
      return res.json(service.getProviderCatalog());
    } catch (err) {
      return sendSafeError(res, err, 'PROVIDERS_ERROR', 'Unable to load provider catalog.');
    }
  });

  // GET /api/model-intelligence/models/discover (read-only, fixed allowlist, SSRF-guarded, 30s per-tenant cache)
  router.get('/discover', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const actor = actorFromTenant(tenant, req);
      const writeDiscoverAudit = (result: DiscoveryResult, cached: boolean) => {
        if (!service.store || typeof service.store.logAudit !== 'function') return;
        void service.store
          .logAudit({
            tenantId: tenant.tenantId,
            resourceType: 'model',
            resourceId: null,
            action: 'discover_models',
            actorType: actor.actorType,
            actorId: actor.actorId,
            outcome: 'ALLOWED',
            ipAddress: actor.ipAddress,
            metadata: {
              discoveryEnabled: result.discoveryEnabled,
              foundCount: result.found?.length ?? 0,
              serverCount: result.servers?.length ?? 0,
              cached,
            },
          })
          .catch(() => {});
      };

      const flagSignature = `${process.env.ORIGINZERO_MODEL_DISCOVERY ?? ''}:${process.env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS ?? ''}:${process.env.LLAMAFACTORY_URL ?? ''}:${process.env.LLAMAFACTORY_API_URL ?? ''}:${process.env.LITELLM_PROXY_URL ?? ''}`;
      const cacheKey = `${tenant.tenantId}:${flagSignature}`;
      const now = Date.now();
      const cached = discoveryCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        writeDiscoverAudit(cached.result, true);
        return res.json(cached.result);
      }

      const result = await runDiscovery({
        requireDiscoveryFlag: true,
        includeDefaultLlamaFactory: true,
        timeoutMs: DEFAULT_DISCOVERY_TIMEOUT_MS,
        guardOptions: service.guardOptions,
      });

      if (discoveryCacheTtlMs > 0) {
        discoveryCache.set(cacheKey, {result, expiresAt: now + discoveryCacheTtlMs});
      }
      writeDiscoverAudit(result, false);
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, 'DISCOVERY_ERROR', 'Unable to discover local model servers.');
    }
  });

  // GET /api/model-intelligence/models/usage
  router.get('/usage', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const workspaceId =
        typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()
          ? req.query.workspaceId.trim()
          : undefined;
      const limit = Number(req.query.limit ?? 25) || 25;
      const summary = await service.store.getUsageSummary(tenant.tenantId, {workspaceId, limit});
      return res.json(summary);
    } catch (err) {
      return sendSafeError(res, err, 'USAGE_ERROR', 'Unable to load model usage.');
    }
  });

  // GET /api/model-intelligence/models/credentials (metadata-only, masked)
  router.get('/credentials', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const credentials = await service.listCredentials(tenant.tenantId);
      return res.json({credentials});
    } catch (err) {
      return sendSafeError(res, err, 'CREDENTIALS_ERROR', 'Unable to load credential metadata.');
    }
  });

  // GET /api/model-intelligence/models
  router.get('/', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const provider =
        typeof req.query.provider === 'string' && req.query.provider.trim()
          ? (req.query.provider.trim() as ProviderId)
          : undefined;
      const includeDisabled = req.query.includeDisabled !== 'false';
      const models = await service.listModels(tenant.tenantId, {includeDisabled, provider});
      return res.json({models});
    } catch (err) {
      return sendSafeError(res, err, 'MODELS_LIST_ERROR', 'Unable to load configured models.');
    }
  });

  // POST /api/model-intelligence/models
  router.post('/', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const actor = actorFromTenant(tenant, req);

      const created = await service.createModel({
        tenantId: tenant.tenantId,
        projectId: tenant.projectId ?? null,
        provider: String(body.provider ?? ''),
        modelName: String(body.modelName ?? ''),
        displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
        endpointUrl: typeof body.endpointUrl === 'string' ? body.endpointUrl : null,
        apiKey: typeof body.apiKey === 'string' ? body.apiKey : null,
        credentialLabel:
          typeof body.credentialLabel === 'string' ? body.credentialLabel : undefined,
        isDefault: Boolean(body.isDefault),
        isEnabled: body.isEnabled === undefined ? true : Boolean(body.isEnabled),
        capabilities:
          body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : undefined,
        pricing: body.pricing && typeof body.pricing === 'object' ? body.pricing : undefined,
        limits: body.limits && typeof body.limits === 'object' ? body.limits : undefined,
        customHttp:
          body.customHttp && typeof body.customHttp === 'object' && !Array.isArray(body.customHttp)
            ? body.customHttp
            : undefined,
        ...actor,
      });

      return res.status(201).json({model: created});
    } catch (err) {
      return sendSafeError(res, err, 'MODEL_CREATE_ERROR', 'Unable to create model configuration.');
    }
  });

  // GET /api/model-intelligence/models/:modelId
  router.get('/:modelId', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const model = await service.getModel(tenant.tenantId, req.params.modelId);
      if (!model) {
        return res.status(404).json({error: 'Model configuration not found.', code: 'MODEL_NOT_FOUND'});
      }
      return res.json({model});
    } catch (err) {
      return sendSafeError(res, err, 'MODEL_GET_ERROR', 'Unable to fetch model configuration.');
    }
  });

  // PATCH /api/model-intelligence/models/:modelId
  router.patch('/:modelId', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const actor = actorFromTenant(tenant, req);

      const updated = await service.updateModel(
        tenant.tenantId,
        req.params.modelId,
        {
          displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
          modelName: typeof body.modelName === 'string' ? body.modelName : undefined,
          endpointUrl:
            body.endpointUrl === null
              ? null
              : typeof body.endpointUrl === 'string'
                ? body.endpointUrl
                : undefined,
          isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
          isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : undefined,
          capabilities:
            body.capabilities && typeof body.capabilities === 'object' ? body.capabilities : undefined,
          pricing: body.pricing && typeof body.pricing === 'object' ? body.pricing : undefined,
          limits: body.limits && typeof body.limits === 'object' ? body.limits : undefined,
          customHttp:
            body.customHttp === null
              ? null
              : body.customHttp && typeof body.customHttp === 'object' && !Array.isArray(body.customHttp)
                ? body.customHttp
                : undefined,
        },
        actor
      );

      if (!updated) {
        return res.status(404).json({error: 'Model configuration not found.', code: 'MODEL_NOT_FOUND'});
      }
      return res.json({model: updated});
    } catch (err) {
      return sendSafeError(res, err, 'MODEL_UPDATE_ERROR', 'Unable to update model configuration.');
    }
  });

  // POST /api/model-intelligence/models/:modelId/test
  router.post('/:modelId/test', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const actor = actorFromTenant(tenant, req);
      const result = await service.testConnection(tenant.tenantId, req.params.modelId, actor);
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, 'MODEL_TEST_ERROR', 'Model connectivity test failed.');
    }
  });

  // POST /api/model-intelligence/models/:modelId/rotate-credential
  router.post('/:modelId/rotate-credential', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      if (typeof body.apiKey !== 'string' || !body.apiKey.trim()) {
        return res.status(400).json({error: 'New apiKey is required.', code: 'INVALID_CREDENTIAL'});
      }
      const actor = actorFromTenant(tenant, req);
      const updated = await service.rotateModelCredential({
        tenantId: tenant.tenantId,
        modelId: req.params.modelId,
        apiKey: body.apiKey,
        ...actor,
      });
      if (!updated) {
        return res.status(404).json({error: 'Model configuration not found.', code: 'MODEL_NOT_FOUND'});
      }
      return res.json({model: updated});
    } catch (err) {
      return sendSafeError(res, err, 'CREDENTIAL_ROTATE_ERROR', 'Unable to rotate credential.');
    }
  });

  // POST /api/model-intelligence/models/:modelId/revoke-credential
  router.post('/:modelId/revoke-credential', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const actor = actorFromTenant(tenant, req);
      const revoked = await service.revokeModelCredential(tenant.tenantId, req.params.modelId, actor);
      if (!revoked) {
        return res.status(404).json({error: 'Active credential not found for this model.', code: 'NOT_FOUND'});
      }
      const model = await service.getModel(tenant.tenantId, req.params.modelId);
      return res.json({revoked: true, model});
    } catch (err) {
      return sendSafeError(res, err, 'CREDENTIAL_REVOKE_ERROR', 'Unable to revoke credential.');
    }
  });

  // DELETE /api/model-intelligence/models/:modelId
  router.delete('/:modelId', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const actor = actorFromTenant(tenant, req);
      const deleted = await service.deleteModel(tenant.tenantId, req.params.modelId, actor);
      if (!deleted) {
        return res.status(404).json({error: 'Model configuration not found.', code: 'MODEL_NOT_FOUND'});
      }
      return res.json({deleted: true, modelId: req.params.modelId});
    } catch (err) {
      return sendSafeError(res, err, 'MODEL_DELETE_ERROR', 'Unable to delete model configuration.');
    }
  });

  return router;
}
