/**
 * OriginZero Model Intelligence — Phase 6 Universal Connectors Express Routes.
 *
 * Mounts:
 *  - Authenticated tenant-scoped routes at `/api/model-intelligence/connectors`
 *  - Raw-body HMAC-verified webhook endpoint at `/api/model-intelligence/connectors/:connectorId/webhooks`
 *  - OAuth callback handler using CSPRNG single-use state verification
 */
import express, {type NextFunction, type Request, type Response, Router} from 'express';
import {ConnectorError} from './types.ts';
import type {ConnectorService} from './connectorService.ts';

function getTenant(req: Request): {tenantId: string; projectId: string | null; userId: string | null; ipAddress: string | null} {
  const t = (req as any).tenant;
  return {
    tenantId: String(t?.tenantId ?? ''),
    projectId: t?.projectId ? String(t.projectId) : null,
    userId: t?.userId ? String(t.userId) : null,
    ipAddress: req.ip ?? null,
  };
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof ConnectorError) {
    res.status(err.statusCode).json({error: err.message, code: err.code});
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal connector error.';
  res.status(500).json({error: msg, code: 'CONNECTOR_ERROR'});
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, _next: NextFunction) => {
    void fn(req, res).catch((err) => sendError(res, err));
  };
}

/**
 * Webhook router — MUST be mounted with `express.raw({type: '*\/*', limit: '2mb'})`
 * BEFORE global `express.json()` so HMAC-SHA256 verification runs over exact wire bytes.
 */
export function createConnectorWebhookRouter(service: ConnectorService): Router {
  const router = Router();
  router.post(
    '/:connectorId/webhooks',
    express.raw({type: '*/*', limit: '2mb'}),
    handle(async (req, res) => {
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}), 'utf8');
      const result = await service.handleWebhook({
        connectorId: String(req.params.connectorId),
        headers: req.headers,
        rawBody,
        ipAddress: req.ip ?? null,
      });
      res.status(200).json(result);
    })
  );
  return router;
}

/**
 * OAuth callback router — verifies CSPRNG single-use state bound to tenant & connector.
 * Does NOT require a session cookie on external redirect, but verifies tenant if present.
 */
export function createConnectorOAuthCallbackRouter(service: ConnectorService): Router {
  const router = Router();
  router.get(
    '/oauth/callback',
    handle(async (req, res) => {
      const state = String(req.query.state ?? '');
      const code = String(req.query.code ?? '');
      const tenant = (req as any).tenant?.tenantId ? String((req as any).tenant.tenantId) : undefined;
      const result = await service.handleOAuthCallback({
        state,
        code,
        expectedTenantId: tenant,
      });
      res.status(200).json({
        connected: true,
        connectorId: result.connector.connectorId,
        provider: result.connector.provider,
        status: result.connector.status,
      });
    })
  );
  return router;
}

/** Authenticated tenant-scoped connector management router. */
export function createConnectorsRouter(
  service: ConnectorService,
  options?: {
    beforeRead?: express.RequestHandler[];
    beforeMutate?: express.RequestHandler[];
  }
): Router {
  const router = Router();
  const readGuards = options?.beforeRead ?? [];
  const mutateGuards = options?.beforeMutate ?? [];

  router.get(
    '/catalog',
    ...readGuards,
    handle(async (req, res) => {
      const includePlanned = req.query.includePlanned !== 'false';
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      res.json({catalog: service.listCatalog({includePlanned, category})});
    })
  );

  router.get(
    '/dead-letter',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const connectorId = typeof req.query.connectorId === 'string' ? req.query.connectorId : undefined;
      const jobs = await service.listDeadLetter(tenantId, connectorId);
      res.json({jobs});
    })
  );

  router.get(
    '/',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId, projectId} = getTenant(req);
      const provider = typeof req.query.provider === 'string' ? req.query.provider : undefined;
      const connectors = await service.listConnectors(tenantId, {projectId, provider});
      res.json({connectors});
    })
  );

  router.post(
    '/',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, projectId, userId, ipAddress} = getTenant(req);
      const body = req.body ?? {};
      const connector = await service.createConnector({
        tenantId,
        projectId: body.projectId ?? projectId,
        provider: String(body.provider ?? ''),
        displayName: String(body.displayName ?? ''),
        authType: body.authType,
        config: body.config,
        secret: body.secret ?? null,
        webhookSecret: body.webhookSecret ?? null,
        destinationSpaceIds: Array.isArray(body.destinationSpaceIds) ? body.destinationSpaceIds.map(String) : [],
        selectedResourceIds: Array.isArray(body.selectedResourceIds) ? body.selectedResourceIds.map(String) : [],
        syncMode: body.syncMode,
        syncIntervalSeconds: body.syncIntervalSeconds,
        deletionPolicy: body.deletionPolicy,
        permissionPolicy: body.permissionPolicy,
        userId,
        ipAddress,
      });
      res.status(201).json({connector});
    })
  );

  router.get(
    '/:connectorId',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const connector = await service.getConnector(tenantId, String(req.params.connectorId));
      if (!connector) {
        res.status(404).json({error: 'Connector not found.', code: 'CONNECTOR_NOT_FOUND'});
        return;
      }
      res.json({connector});
    })
  );

  router.patch(
    '/:connectorId',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId, ipAddress} = getTenant(req);
      const body = req.body ?? {};
      const connector = await service.updateConnector(
        tenantId,
        String(req.params.connectorId),
        {
          displayName: body.displayName,
          config: body.config,
          destinationSpaceIds: Array.isArray(body.destinationSpaceIds) ? body.destinationSpaceIds.map(String) : undefined,
          selectedResourceIds: Array.isArray(body.selectedResourceIds) ? body.selectedResourceIds.map(String) : undefined,
          syncMode: body.syncMode,
          syncIntervalSeconds: body.syncIntervalSeconds,
          deletionPolicy: body.deletionPolicy,
          permissionPolicy: body.permissionPolicy,
          webhookSecret: body.webhookSecret,
        },
        userId,
        ipAddress
      );
      res.json({connector});
    })
  );

  router.delete(
    '/:connectorId',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId, ipAddress} = getTenant(req);
      const deleted = await service.deleteConnector(tenantId, String(req.params.connectorId), userId, ipAddress);
      if (!deleted) {
        res.status(404).json({error: 'Connector not found.', code: 'CONNECTOR_NOT_FOUND'});
        return;
      }
      res.json({deleted: true});
    })
  );

  router.post(
    '/:connectorId/rotate-credential',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId, ipAddress} = getTenant(req);
      const connector = await service.rotateCredential({
        tenantId,
        connectorId: String(req.params.connectorId),
        secret: req.body?.secret ?? {},
        userId,
        ipAddress,
      });
      res.json({connector});
    })
  );

  router.post(
    '/:connectorId/disconnect',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId, ipAddress} = getTenant(req);
      const connector = await service.disconnectConnector(tenantId, String(req.params.connectorId), userId, ipAddress);
      res.json({connector});
    })
  );

  router.post(
    '/:connectorId/oauth/start',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const result = await service.startOAuthFlow({
        tenantId,
        userId: userId ?? 'unknown',
        connectorId: String(req.params.connectorId),
        redirectUri: String(req.body?.redirectUri ?? ''),
        clientId: String(req.body?.clientId ?? ''),
        scopes: Array.isArray(req.body?.scopes) ? req.body.scopes.map(String) : undefined,
      });
      res.json(result);
    })
  );

  router.post(
    '/:connectorId/test',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const result = await service.testConnection(tenantId, String(req.params.connectorId), userId);
      res.json(result);
    })
  );

  router.post(
    '/:connectorId/discover',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const result = await service.discoverResources(tenantId, String(req.params.connectorId), {
        limit: req.body?.limit ? Number(req.body.limit) : undefined,
        cursor: typeof req.body?.cursor === 'string' ? req.body.cursor : null,
      });
      res.json(result);
    })
  );

  router.post(
    '/:connectorId/sync',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId, userId} = getTenant(req);
      const job = await service.runSync({
        tenantId,
        connectorId: String(req.params.connectorId),
        triggerType: 'manual',
        syncMode: req.body?.syncMode,
        actorId: userId,
        maxResourcesPerSync: req.body?.maxResourcesPerSync ? Number(req.body.maxResourcesPerSync) : undefined,
      });
      res.status(200).json({job});
    })
  );

  router.post(
    '/:connectorId/sync/:jobId/cancel',
    ...mutateGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const cancelled = await service.cancelSyncJob(
        tenantId,
        String(req.params.connectorId),
        String(req.params.jobId)
      );
      res.json({cancelled});
    })
  );

  router.get(
    '/:connectorId/resources',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const resources = await service.listResources(tenantId, String(req.params.connectorId), {status});
      res.json({resources});
    })
  );

  router.get(
    '/:connectorId/sync-history',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const jobs = await service.listSyncHistory(tenantId, String(req.params.connectorId));
      res.json({jobs});
    })
  );

  router.get(
    '/:connectorId/permissions',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const externalResourceId = typeof req.query.externalResourceId === 'string' ? req.query.externalResourceId : undefined;
      const permissions = await service.listPermissions(tenantId, String(req.params.connectorId), externalResourceId);
      res.json({permissions});
    })
  );

  router.get(
    '/:connectorId/audit',
    ...readGuards,
    handle(async (req, res) => {
      const {tenantId} = getTenant(req);
      const events = await service.store.listAudit(tenantId, String(req.params.connectorId));
      res.json({events});
    })
  );

  return router;
}
