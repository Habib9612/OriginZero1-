/**
 * OriginZero Model Intelligence — Phase 5 AI Workspace REST Router (`/api/model-intelligence/workspaces`).
 *
 * Includes SSE streaming (`/chat/stream`) with disconnect abort and clear separation
 * of `provisional_delta` vs citation-validated `final` events.
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import {ModelGatewayError} from '../models/types.ts';
import type {WorkspacePrincipal, WorkspaceService} from './workspaceService.ts';
import {WorkspaceError} from './types.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

type Middleware = (req: Request, res: Response, next: NextFunction) => void;

function principalFromRequest(req: RequestWithTenant): WorkspacePrincipal {
  if (!req.tenant?.tenantId) {
    throw new WorkspaceError('Authentication required.', 401, 'UNAUTHENTICATED');
  }
  const t = req.tenant;
  return {
    tenantId: t.tenantId,
    projectId: t.projectId ?? null,
    userId: t.userId ?? null,
    apiKeyId: t.apiKeyId ?? null,
    orgRole: (t as any).orgRole ?? (t as any).role ?? null,
    authMode: t.authMode,
    ipAddress: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function sendSafeError(res: Response, err: unknown, fallbackCode: string, fallbackMessage: string) {
  if (err instanceof WorkspaceError || err instanceof ModelGatewayError) {
    const safeMsg =
      err.statusCode >= 500 &&
      err.code !== 'ENCRYPTION_KEY_MISSING' &&
      err.code !== 'ENCRYPTION_KEY_INVALID' &&
      err.code !== 'DECRYPTION_FAILED' &&
      err.code !== 'PROVIDER_TIMEOUT' &&
      err.code !== 'PROVIDER_UNREACHABLE'
        ? fallbackMessage
        : err.message;
    return res.status(err.statusCode).json({error: safeMsg, code: err.code});
  }
  return res.status(500).json({error: fallbackMessage, code: fallbackCode});
}

export function createWorkspaceRouter(
  service: WorkspaceService,
  guards: {beforeRead?: Middleware; beforeMutate?: Middleware} = {}
) {
  const router = express.Router();
  const readGuard: Middleware = guards.beforeRead ?? ((_req, _res, next) => next());
  const mutateGuard: Middleware = guards.beforeMutate ?? ((_req, _res, next) => next());

  // GET /api/model-intelligence/workspaces
  router.get('/', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const includeArchived = req.query.includeArchived === 'true';
      const workspaces = await service.listWorkspaces(principal, {includeArchived});
      return res.json({workspaces});
    } catch (err) {
      return sendSafeError(res, err, 'WORKSPACES_LIST_ERROR', 'Unable to load AI Workspaces.');
    }
  });

  // POST /api/model-intelligence/workspaces
  router.post('/', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const workspace = await service.createWorkspace(principal, {
        name: String(body.name ?? ''),
        description: typeof body.description === 'string' ? body.description : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : null,
        spaceIds: Array.isArray(body.spaceIds) ? body.spaceIds : [],
        retrievalConfig:
          body.retrievalConfig && typeof body.retrievalConfig === 'object'
            ? body.retrievalConfig
            : undefined,
        behaviorConfig:
          body.behaviorConfig && typeof body.behaviorConfig === 'object'
            ? body.behaviorConfig
            : undefined,
      });
      return res.status(201).json({workspace});
    } catch (err) {
      return sendSafeError(res, err, 'WORKSPACE_CREATE_ERROR', 'Unable to create AI Workspace.');
    }
  });

  // GET /api/model-intelligence/workspaces/:workspaceId
  router.get('/:workspaceId', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const workspace = await service.getWorkspace(principal, req.params.workspaceId);
      return res.json({workspace});
    } catch (err) {
      return sendSafeError(res, err, 'WORKSPACE_GET_ERROR', 'Unable to load AI Workspace.');
    }
  });

  // PATCH /api/model-intelligence/workspaces/:workspaceId
  router.patch('/:workspaceId', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const workspace = await service.updateWorkspace(principal, req.params.workspaceId, {
        name: typeof body.name === 'string' ? body.name : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        status:
          body.status === 'active' || body.status === 'archived' || body.status === 'deleted'
            ? body.status
            : undefined,
        modelId:
          body.modelId === null
            ? null
            : typeof body.modelId === 'string'
              ? body.modelId
              : undefined,
        spaceIds: Array.isArray(body.spaceIds) ? body.spaceIds : undefined,
        retrievalConfig:
          body.retrievalConfig && typeof body.retrievalConfig === 'object'
            ? body.retrievalConfig
            : undefined,
        behaviorConfig:
          body.behaviorConfig && typeof body.behaviorConfig === 'object'
            ? body.behaviorConfig
            : undefined,
      });
      return res.json({workspace});
    } catch (err) {
      return sendSafeError(res, err, 'WORKSPACE_UPDATE_ERROR', 'Unable to update AI Workspace.');
    }
  });

  // DELETE /api/model-intelligence/workspaces/:workspaceId
  router.delete('/:workspaceId', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      await service.deleteWorkspace(principal, req.params.workspaceId);
      return res.json({deleted: true, workspaceId: req.params.workspaceId});
    } catch (err) {
      return sendSafeError(res, err, 'WORKSPACE_DELETE_ERROR', 'Unable to delete AI Workspace.');
    }
  });

  // GET /api/model-intelligence/workspaces/:workspaceId/usage
  router.get('/:workspaceId/usage', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      await service.authorizeWorkspaceAccess(principal, req.params.workspaceId, 'read');
      const summary = await service.modelsService.store.getUsageSummary(principal.tenantId, {
        workspaceId: req.params.workspaceId,
        limit: Number(req.query.limit ?? 25) || 25,
      });
      return res.json(summary);
    } catch (err) {
      return sendSafeError(res, err, 'USAGE_ERROR', 'Unable to load workspace usage.');
    }
  });

  // Permissions ACLs
  router.get('/:workspaceId/permissions', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const permissions = await service.listPermissions(principal, req.params.workspaceId);
      return res.json({permissions});
    } catch (err) {
      return sendSafeError(res, err, 'PERMISSIONS_ERROR', 'Unable to load workspace permissions.');
    }
  });

  router.post('/:workspaceId/permissions', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const validTypes = new Set(['user', 'api_key', 'role']);
      const validLevels = new Set(['viewer', 'editor', 'admin', 'owner', 'deny']);
      if (
        !validTypes.has(body.subjectType) ||
        typeof body.subjectId !== 'string' ||
        !body.subjectId.trim() ||
        !validLevels.has(body.accessLevel)
      ) {
        return res.status(400).json({
          error: 'Valid subjectType, subjectId, and accessLevel are required.',
          code: 'INVALID_PERMISSION',
        });
      }
      const permission = await service.setPermission(principal, req.params.workspaceId, {
        subjectType: body.subjectType,
        subjectId: body.subjectId,
        accessLevel: body.accessLevel,
      });
      return res.status(201).json({permission});
    } catch (err) {
      return sendSafeError(res, err, 'PERMISSION_SET_ERROR', 'Unable to update permission.');
    }
  });

  router.delete(
    '/:workspaceId/permissions/:permissionId',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const principal = principalFromRequest(req);
        const removed = await service.removePermission(
          principal,
          req.params.workspaceId,
          req.params.permissionId
        );
        if (!removed) {
          return res.status(404).json({error: 'Permission not found.', code: 'NOT_FOUND'});
        }
        return res.json({deleted: true});
      } catch (err) {
        return sendSafeError(res, err, 'PERMISSION_DELETE_ERROR', 'Unable to delete permission.');
      }
    }
  );

  // Conversations
  router.get('/:workspaceId/conversations', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const principal = principalFromRequest(req);
      const conversations = await service.listConversations(principal, req.params.workspaceId);
      return res.json({conversations});
    } catch (err) {
      return sendSafeError(res, err, 'CONVERSATIONS_LIST_ERROR', 'Unable to load conversations.');
    }
  });

  router.get(
    '/:workspaceId/conversations/:conversationId',
    readGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const principal = principalFromRequest(req);
        const result = await service.getConversationAuthorized(
          principal,
          req.params.workspaceId,
          req.params.conversationId
        );
        return res.json(result);
      } catch (err) {
        return sendSafeError(res, err, 'CONVERSATION_GET_ERROR', 'Unable to load conversation.');
      }
    }
  );

  router.patch(
    '/:workspaceId/conversations/:conversationId',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const principal = principalFromRequest(req);
        const title = String(req.body?.title ?? '').trim();
        if (!title) {
          return res.status(400).json({error: 'Conversation title is required.', code: 'INVALID_TITLE'});
        }
        const conversation = await service.renameConversation(
          principal,
          req.params.workspaceId,
          req.params.conversationId,
          title
        );
        return res.json({conversation});
      } catch (err) {
        return sendSafeError(res, err, 'CONVERSATION_UPDATE_ERROR', 'Unable to rename conversation.');
      }
    }
  );

  router.delete(
    '/:workspaceId/conversations/:conversationId',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const principal = principalFromRequest(req);
        const deleted = await service.deleteConversation(
          principal,
          req.params.workspaceId,
          req.params.conversationId
        );
        if (!deleted) {
          return res.status(404).json({error: 'Conversation not found.', code: 'NOT_FOUND'});
        }
        return res.json({deleted: true});
      } catch (err) {
        return sendSafeError(res, err, 'CONVERSATION_DELETE_ERROR', 'Unable to delete conversation.');
      }
    }
  );

  // POST /api/model-intelligence/workspaces/:workspaceId/chat
  router.post('/:workspaceId/chat', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const principal = principalFromRequest(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const question = String(body.question ?? body.message ?? '');
      const result = await service.chat({
        principal,
        workspaceId: req.params.workspaceId,
        question,
        conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
        modelIdOverride: typeof body.modelId === 'string' ? body.modelId : null,
        spaceIdsOverride: Array.isArray(body.spaceIds) ? body.spaceIds : undefined,
        signal: controller.signal,
      });
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, 'WORKSPACE_CHAT_ERROR', 'Unable to generate grounded answer.');
    }
  });

  // POST /api/model-intelligence/workspaces/:workspaceId/chat/stream (SSE)
  router.post('/:workspaceId/chat/stream', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    let headersFlushed = false;
    const writeEvent = (eventName: string, data: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      if (!headersFlushed) {
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        headersFlushed = true;
      }
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const principal = principalFromRequest(req);
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const question = String(body.question ?? body.message ?? '');

      for await (const ev of service.chatStream({
        principal,
        workspaceId: req.params.workspaceId,
        question,
        conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
        modelIdOverride: typeof body.modelId === 'string' ? body.modelId : null,
        spaceIdsOverride: Array.isArray(body.spaceIds) ? body.spaceIds : undefined,
        signal: controller.signal,
      })) {
        writeEvent(ev.type, ev);
      }

      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      if (!headersFlushed) {
        return sendSafeError(res, err, 'WORKSPACE_STREAM_ERROR', 'Unable to stream grounded answer.');
      }
      const code =
        err instanceof WorkspaceError || err instanceof ModelGatewayError ? err.code : 'STREAM_ERROR';
      const error =
        err instanceof WorkspaceError || err instanceof ModelGatewayError
          ? err.message
          : 'Stream failed.';
      writeEvent('error', {type: 'error', code, error});
      if (!res.writableEnded) res.end();
    }
  });

  return router;
}
