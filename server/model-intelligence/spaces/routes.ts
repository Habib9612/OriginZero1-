/**
 * OriginZero Model Intelligence — Knowledge Spaces & Governance REST API Router.
 *
 * Endpoints mounted under `/api/model-intelligence/spaces`.
 */
import express, {type NextFunction, type Request, type Response} from 'express';
import type {TenantContext} from '../../types.ts';
import type {SpacesService} from './spacesService.ts';
import {
  SpacesError,
  type AccessPurpose,
  type GovernanceState,
  type ResourceAccessLevel,
  type ResourceType,
  type SpaceStatus,
  type SubjectType,
} from './types.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

const VALID_PURPOSES = new Set<AccessPurpose>(['retrieval', 'training', 'admin', 'preview']);
const VALID_GOV_STATES = new Set<GovernanceState>(['INCLUDED', 'EXCLUDED']);
const VALID_STATUSES = new Set<SpaceStatus>(['active', 'archived', 'deleted']);
const VALID_RESOURCE_TYPES = new Set<ResourceType>(['space', 'document', 'block']);
const VALID_SUBJECT_TYPES = new Set<SubjectType>(['user', 'role', 'api_key']);
const VALID_ACCESS_LEVELS = new Set<ResourceAccessLevel>(['viewer', 'editor', 'admin', 'owner', 'deny']);

const ROLE_RANK: Record<string, number> = {
  viewer: 1,
  editor: 2,
  member: 2,
  admin: 3,
  owner: 4,
};

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant) {
    throw new SpacesError('Authentication required.', 401, 'UNAUTHORIZED');
  }
  return req.tenant;
}

function getTenantRoleRank(tenant: TenantContext): number {
  if (tenant.authMode === 'admin_key' || tenant.authMode === 'preview_session') {
    return ROLE_RANK.owner;
  }
  const raw = (tenant.orgRole || '').toLowerCase();
  if (raw && ROLE_RANK[raw] !== undefined) {
    return ROLE_RANK[raw];
  }
  if (tenant.authMode === 'api_key') {
    return ROLE_RANK.editor;
  }
  return ROLE_RANK.viewer;
}

function isOrgAdmin(tenant: TenantContext): boolean {
  return getTenantRoleRank(tenant) >= ROLE_RANK.admin;
}

function assertRole(tenant: TenantContext, minLevel: 'viewer' | 'editor' | 'admin' | 'owner'): void {
  if (getTenantRoleRank(tenant) < ROLE_RANK[minLevel]) {
    throw new SpacesError(
      `Forbidden: requires ${minLevel} role or higher for this Knowledge Space action.`,
      403,
      'INSUFFICIENT_ROLE'
    );
  }
}

async function assertSpaceAccess(
  service: SpacesService,
  tenant: TenantContext,
  spaceId: string,
  purpose: AccessPurpose
) {
  const result = await service.authorizeAccess({
    tenantId: tenant.tenantId,
    spaceId,
    userId: tenant.userId ?? null,
    apiKeyId: tenant.apiKeyId ?? null,
    orgRole: tenant.orgRole ?? null,
    authMode: tenant.authMode,
    projectId: tenant.projectId ?? null,
    purpose,
  });
  if (!result.authorized) {
    const isNotFound = result.reason?.startsWith('SPACE_NOT_FOUND');
    throw new SpacesError(
      isNotFound ? 'Knowledge Space not found.' : result.reason ?? 'Access denied.',
      isNotFound ? 404 : 403,
      isNotFound ? 'NOT_FOUND' : 'FORBIDDEN'
    );
  }
  return result.space!;
}

function handleSpaceError(err: unknown, res: Response) {
  if (res.headersSent) return;
  const status = typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 500;
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : 'SPACES_ERROR';
  const message =
    status < 500 && err instanceof Error
      ? err.message
      : 'Unable to complete Knowledge Spaces operation.';
  return res.status(status).json({error: message, code});
}

export function createSpacesRouter(
  service: SpacesService,
  options: {
    beforeMutate?: (req: Request, res: Response, next: NextFunction) => void;
    beforeRead?: (req: Request, res: Response, next: NextFunction) => void;
  } = {}
) {
  const router = express.Router();
  const mutateGuard = options.beforeMutate ?? ((_req, _res, next) => next());
  const readGuard = options.beforeRead ?? ((_req, _res, next) => next());

  // GET /api/model-intelligence/spaces
  router.get('/', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const includeArchived = req.query.includeArchived === 'true';
      const requestedProject = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      const projectId = tenant.projectId || (isOrgAdmin(tenant) ? requestedProject : undefined);

      const spaces = await service.listSpaces(tenant.tenantId, {
        projectId,
        includeArchived,
      });

      return res.json({spaces});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // GET /api/model-intelligence/spaces/available-documents
  router.get('/available-documents', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const limit = req.query.limit ? Number(req.query.limit) : 100;
      const projectId = tenant.projectId || (typeof req.query.projectId === 'string' ? req.query.projectId : undefined);
      const documents = await service.listAvailableVaultDocuments(tenant.tenantId, {
        projectId,
        limit: Number.isFinite(limit) ? limit : 100,
      });
      return res.json({documents});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // GET /api/model-intelligence/spaces/documents/:artifactVersionId/memberships
  router.get(
    '/documents/:artifactVersionId/memberships',
    readGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        const memberships = await service.listDocumentMemberships(
          tenant.tenantId,
          req.params.artifactVersionId
        );
        return res.json({memberships});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // POST /api/model-intelligence/spaces
  router.post('/', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'editor');

      const {name, description, configuration, projectId} = req.body || {};
      if (!name || typeof name !== 'string' || name.trim().length === 0) {
        return res.status(400).json({error: 'Space name is required.', code: 'INVALID_NAME'});
      }

      const assignedProjectId =
        tenant.projectId || (typeof projectId === 'string' && projectId.trim() ? projectId.trim() : null);

      const space = await service.createSpace({
        tenantId: tenant.tenantId,
        projectId: assignedProjectId,
        name: name.trim(),
        description: typeof description === 'string' ? description.trim() : '',
        configuration:
          typeof configuration === 'object' && configuration !== null && !Array.isArray(configuration)
            ? configuration
            : {},
        createdByUserId: tenant.userId ?? tenant.apiKeyId ?? null,
      });

      return res.status(201).json({space});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // POST /api/model-intelligence/spaces/authorize (Fail-closed access evaluation endpoint)
  router.post('/authorize', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const {spaceId, artifactVersionId, blockId, purpose} = req.body || {};

      if (!spaceId || typeof spaceId !== 'string') {
        return res.status(400).json({error: 'spaceId is required.', code: 'MISSING_SPACE_ID'});
      }
      const resolvedPurpose: AccessPurpose = VALID_PURPOSES.has(purpose) ? purpose : 'retrieval';

      const result = await service.authorizeAccess({
        tenantId: tenant.tenantId,
        spaceId,
        artifactVersionId: typeof artifactVersionId === 'string' ? artifactVersionId : undefined,
        blockId: typeof blockId === 'string' ? blockId : undefined,
        userId: tenant.userId ?? null,
        apiKeyId: tenant.apiKeyId ?? null,
        orgRole: tenant.orgRole ?? null,
        authMode: tenant.authMode,
        projectId: tenant.projectId ?? null,
        purpose: resolvedPurpose,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
      });

      return res.json(result);
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // GET /api/model-intelligence/spaces/:spaceId
  router.get('/:spaceId', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const space = await service.getSpace(tenant.tenantId, req.params.spaceId);
      if (!space) {
        return res.status(404).json({error: 'Knowledge Space not found.', code: 'NOT_FOUND'});
      }
      if (space.projectId && !isOrgAdmin(tenant) && space.projectId !== tenant.projectId) {
        return res.status(403).json({error: 'Access denied for this project scope.', code: 'FORBIDDEN'});
      }
      return res.json({space});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // PATCH /api/model-intelligence/spaces/:spaceId
  router.patch('/:spaceId', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'editor');
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

      const {name, description, status, configuration} = req.body || {};
      if (status !== undefined && !VALID_STATUSES.has(status)) {
        return res.status(400).json({
          error: 'status must be active, archived, or deleted.',
          code: 'INVALID_STATUS',
        });
      }

      const updated = await service.updateSpace(
        tenant.tenantId,
        req.params.spaceId,
        {
          name: typeof name === 'string' ? name.trim() : undefined,
          description: typeof description === 'string' ? description.trim() : undefined,
          status,
          configuration:
            typeof configuration === 'object' && configuration !== null && !Array.isArray(configuration)
              ? configuration
              : undefined,
        },
        tenant.userId ?? tenant.apiKeyId ?? null
      );

      if (!updated) {
        return res.status(404).json({error: 'Knowledge Space not found.', code: 'NOT_FOUND'});
      }

      return res.json({space: updated});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // DELETE /api/model-intelligence/spaces/:spaceId
  router.delete('/:spaceId', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'admin');
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

      const mode = req.query.mode === 'archive' ? 'archive' : 'soft_delete';
      const ok = await service.deleteSpace(
        tenant.tenantId,
        req.params.spaceId,
        mode,
        tenant.userId ?? tenant.apiKeyId ?? null
      );

      if (!ok) {
        return res.status(404).json({error: 'Knowledge Space not found.', code: 'NOT_FOUND'});
      }

      return res.json({success: true, mode});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // GET /api/model-intelligence/spaces/:spaceId/documents
  router.get('/:spaceId/documents', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'retrieval');

      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const offset = req.query.offset ? Number(req.query.offset) : 0;
      const governanceState = VALID_GOV_STATES.has(req.query.governanceState as GovernanceState)
        ? (req.query.governanceState as GovernanceState)
        : undefined;
      const isTrainingBlocked =
        req.query.isTrainingBlocked === 'true'
          ? true
          : req.query.isTrainingBlocked === 'false'
          ? false
          : undefined;

      const result = await service.listSpaceDocuments(tenant.tenantId, req.params.spaceId, {
        governanceState,
        isTrainingBlocked,
        limit: Number.isFinite(limit) ? limit : 50,
        offset: Number.isFinite(offset) ? offset : 0,
      });

      return res.json(result);
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // POST /api/model-intelligence/spaces/:spaceId/documents
  router.post('/:spaceId/documents', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'editor');
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

      const {artifactId, artifactVersionId, extractionId, governanceState, isTrainingBlocked, documents} =
        req.body || {};

      // Batch support
      if (Array.isArray(documents) && documents.length > 0) {
        const addedDocs = [];
        for (const doc of documents) {
          if (!doc?.artifactId || !doc?.artifactVersionId) continue;
          const membership = await service.addDocumentToSpace({
            tenantId: tenant.tenantId,
            spaceId: req.params.spaceId,
            artifactId: String(doc.artifactId),
            artifactVersionId: String(doc.artifactVersionId),
            extractionId: doc.extractionId ? String(doc.extractionId) : null,
            governanceState: VALID_GOV_STATES.has(doc.governanceState) ? doc.governanceState : undefined,
            isTrainingBlocked:
              doc.isTrainingBlocked !== undefined ? Boolean(doc.isTrainingBlocked) : undefined,
            addedByUserId: tenant.userId ?? tenant.apiKeyId ?? null,
          });
          addedDocs.push(membership);
        }
        return res.status(201).json({added: addedDocs.length, documents: addedDocs});
      }

      if (!artifactId || !artifactVersionId) {
        return res.status(400).json({
          error: 'artifactId and artifactVersionId are required.',
          code: 'MISSING_PARAMETERS',
        });
      }

      const membership = await service.addDocumentToSpace({
        tenantId: tenant.tenantId,
        spaceId: req.params.spaceId,
        artifactId: String(artifactId),
        artifactVersionId: String(artifactVersionId),
        extractionId: extractionId ? String(extractionId) : null,
        governanceState: VALID_GOV_STATES.has(governanceState) ? governanceState : undefined,
        isTrainingBlocked: isTrainingBlocked !== undefined ? Boolean(isTrainingBlocked) : undefined,
        addedByUserId: tenant.userId ?? tenant.apiKeyId ?? null,
      });

      return res.status(201).json({document: membership});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // DELETE /api/model-intelligence/spaces/:spaceId/documents/:artifactVersionId
  router.delete(
    '/:spaceId/documents/:artifactVersionId',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        assertRole(tenant, 'editor');
        await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

        const ok = await service.removeDocumentFromSpace(
          tenant.tenantId,
          req.params.spaceId,
          req.params.artifactVersionId,
          tenant.userId ?? tenant.apiKeyId ?? null
        );

        if (!ok) {
          return res.status(404).json({error: 'Document not found in this Space.', code: 'NOT_FOUND'});
        }

        return res.json({success: true});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // POST /api/model-intelligence/spaces/:spaceId/documents/move
  router.post('/:spaceId/documents/move', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'editor');
      const {toSpaceId, artifactVersionId} = req.body || {};

      if (!toSpaceId || !artifactVersionId) {
        return res.status(400).json({
          error: 'toSpaceId and artifactVersionId are required.',
          code: 'MISSING_PARAMETERS',
        });
      }

      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');
      await assertSpaceAccess(service, tenant, String(toSpaceId), 'admin');

      const moved = await service.moveDocumentBetweenSpaces({
        tenantId: tenant.tenantId,
        fromSpaceId: req.params.spaceId,
        toSpaceId: String(toSpaceId),
        artifactVersionId: String(artifactVersionId),
        actorId: tenant.userId ?? tenant.apiKeyId ?? null,
      });

      if (!moved) {
        return res.status(404).json({error: 'Document not found in source Space.', code: 'NOT_FOUND'});
      }

      return res.json({document: moved});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // GET /api/model-intelligence/spaces/:spaceId/permissions
  router.get('/:spaceId/permissions', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'retrieval');
      const permissions = await service.listPermissions(tenant.tenantId, 'space', req.params.spaceId);
      return res.json({permissions});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // PUT /api/model-intelligence/spaces/:spaceId/permissions
  router.put('/:spaceId/permissions', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'admin');
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

      const {resourceType, resourceId, subjectType, subjectId, accessLevel} = req.body || {};
      const resolvedResourceType: ResourceType =
        resourceType === undefined ? 'space' : resourceType;
      const resolvedResourceId =
        resourceType === undefined || resourceType === 'space'
          ? req.params.spaceId
          : String(resourceId || '');

      if (!VALID_RESOURCE_TYPES.has(resolvedResourceType) || !resolvedResourceId) {
        return res.status(400).json({
          error: 'Valid resourceType and resourceId are required.',
          code: 'INVALID_RESOURCE',
        });
      }
      if (!VALID_SUBJECT_TYPES.has(subjectType) || !subjectId || !VALID_ACCESS_LEVELS.has(accessLevel)) {
        return res.status(400).json({
          error: 'Valid subjectType, subjectId, and accessLevel are required.',
          code: 'MISSING_PARAMETERS',
        });
      }

      const perm = await service.assignPermission({
        tenantId: tenant.tenantId,
        resourceType: resolvedResourceType,
        resourceId: resolvedResourceId,
        subjectType,
        subjectId: String(subjectId).trim(),
        accessLevel,
        grantedByUserId: tenant.userId ?? tenant.apiKeyId ?? null,
      });

      return res.json({permission: perm});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // GET /api/model-intelligence/spaces/:spaceId/governance
  router.get('/:spaceId/governance', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'retrieval');

      const [policy, decisions] = await Promise.all([
        service.getGovernancePolicy(tenant.tenantId, req.params.spaceId),
        service.listGovernanceDecisions(tenant.tenantId, req.params.spaceId),
      ]);
      return res.json({policy, decisions});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // PUT /api/model-intelligence/spaces/:spaceId/governance (space-level default policy)
  router.put('/:spaceId/governance', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'admin');
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

      const {
        policyName,
        defaultInclusionState,
        defaultTrainingBlocked,
        autoRedactionEnabled,
        rulesConfig,
      } = req.body || {};

      const inclusionState: GovernanceState =
        defaultInclusionState === undefined
          ? 'INCLUDED'
          : VALID_GOV_STATES.has(defaultInclusionState)
          ? defaultInclusionState
          : (() => {
              throw new SpacesError(
                'defaultInclusionState must be INCLUDED or EXCLUDED.',
                400,
                'INVALID_INCLUSION_STATE'
              );
            })();

      const policy = await service.upsertGovernancePolicy({
        tenantId: tenant.tenantId,
        spaceId: req.params.spaceId,
        policyName: typeof policyName === 'string' ? policyName.trim() : undefined,
        defaultInclusionState: inclusionState,
        defaultTrainingBlocked: Boolean(defaultTrainingBlocked),
        autoRedactionEnabled: Boolean(autoRedactionEnabled),
        rulesConfig:
          typeof rulesConfig === 'object' && rulesConfig !== null && !Array.isArray(rulesConfig)
            ? rulesConfig
            : undefined,
        actorId: tenant.userId ?? tenant.apiKeyId ?? null,
      });

      return res.json({policy});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // PUT /api/model-intelligence/spaces/:spaceId/documents/:artifactVersionId/governance
  router.put(
    '/:spaceId/documents/:artifactVersionId/governance',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        assertRole(tenant, 'editor');
        await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

        const {inclusionState, isRedacted, isTrainingBlocked, reason} = req.body || {};

        if (!VALID_GOV_STATES.has(inclusionState)) {
          return res.status(400).json({
            error: 'inclusionState must be INCLUDED or EXCLUDED.',
            code: 'INVALID_INCLUSION_STATE',
          });
        }

        const decision = await service.setDocumentGovernance({
          tenantId: tenant.tenantId,
          spaceId: req.params.spaceId,
          artifactVersionId: req.params.artifactVersionId,
          inclusionState,
          isRedacted: Boolean(isRedacted),
          isTrainingBlocked: Boolean(isTrainingBlocked),
          reason: typeof reason === 'string' ? reason.trim() : null,
          actorId: tenant.userId ?? tenant.apiKeyId ?? null,
        });

        return res.json({decision});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // PUT /api/model-intelligence/spaces/:spaceId/documents/:artifactVersionId/blocks/:blockId/governance
  router.put(
    '/:spaceId/documents/:artifactVersionId/blocks/:blockId/governance',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        assertRole(tenant, 'editor');
        await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

        const {inclusionState, isRedacted, isTrainingBlocked, reason} = req.body || {};
        if (!VALID_GOV_STATES.has(inclusionState)) {
          return res.status(400).json({
            error: 'inclusionState must be INCLUDED or EXCLUDED.',
            code: 'INVALID_INCLUSION_STATE',
          });
        }

        const decision = await service.setBlockGovernance({
          tenantId: tenant.tenantId,
          spaceId: req.params.spaceId,
          artifactVersionId: req.params.artifactVersionId,
          blockId: req.params.blockId,
          inclusionState,
          isRedacted: Boolean(isRedacted),
          isTrainingBlocked: Boolean(isTrainingBlocked),
          reason: typeof reason === 'string' ? reason.trim() : null,
          actorId: tenant.userId ?? tenant.apiKeyId ?? null,
        });

        return res.json({decision});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // GET /api/model-intelligence/spaces/:spaceId/redaction/rules
  router.get('/:spaceId/redaction/rules', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'retrieval');
      const includeInactive = req.query.includeInactive === 'true';
      const rules = await service.listRedactionRules(
        tenant.tenantId,
        req.params.spaceId,
        includeInactive
      );
      return res.json({rules});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // POST /api/model-intelligence/spaces/:spaceId/redaction/rules
  router.post('/:spaceId/redaction/rules', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      assertRole(tenant, 'editor');
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

      const {ruleName, ruleType, pattern, maskReplacement} = req.body || {};
      if (!ruleName || !ruleType || !pattern) {
        return res.status(400).json({
          error: 'ruleName, ruleType, and pattern are required.',
          code: 'MISSING_PARAMETERS',
        });
      }

      const rule = await service.createRedactionRule({
        tenantId: tenant.tenantId,
        spaceId: req.params.spaceId,
        ruleName: String(ruleName).trim(),
        ruleType,
        pattern: String(pattern).trim(),
        maskReplacement: typeof maskReplacement === 'string' ? maskReplacement : undefined,
        actorId: tenant.userId ?? tenant.apiKeyId ?? null,
      });

      return res.status(201).json({rule});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  // PATCH /api/model-intelligence/spaces/:spaceId/redaction/rules/:ruleId
  router.patch(
    '/:spaceId/redaction/rules/:ruleId',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        assertRole(tenant, 'editor');
        await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

        const {isActive} = req.body || {};
        if (typeof isActive !== 'boolean') {
          return res.status(400).json({
            error: 'isActive boolean is required.',
            code: 'INVALID_STATUS',
          });
        }

        const updated = await service.updateRedactionRuleStatus(
          tenant.tenantId,
          req.params.spaceId,
          req.params.ruleId,
          isActive,
          tenant.userId ?? tenant.apiKeyId ?? null
        );
        if (!updated) {
          return res.status(404).json({error: 'Redaction rule not found.', code: 'NOT_FOUND'});
        }
        return res.json({rule: updated});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // DELETE /api/model-intelligence/spaces/:spaceId/redaction/rules/:ruleId
  router.delete(
    '/:spaceId/redaction/rules/:ruleId',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        assertRole(tenant, 'editor');
        await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

        const ok = await service.deleteRedactionRule(
          tenant.tenantId,
          req.params.spaceId,
          req.params.ruleId,
          tenant.userId ?? tenant.apiKeyId ?? null
        );
        if (!ok) {
          return res.status(404).json({error: 'Redaction rule not found.', code: 'NOT_FOUND'});
        }
        return res.json({success: true});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // POST /api/model-intelligence/spaces/:spaceId/documents/:artifactVersionId/redact
  router.post(
    '/:spaceId/documents/:artifactVersionId/redact',
    mutateGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        assertRole(tenant, 'editor');
        await assertSpaceAccess(service, tenant, req.params.spaceId, 'admin');

        const {extractionId} = req.body || {};
        if (!extractionId) {
          return res.status(400).json({
            error: 'extractionId is required.',
            code: 'MISSING_EXTRACTION_ID',
          });
        }

        const result = await service.redactDocument({
          tenantId: tenant.tenantId,
          spaceId: req.params.spaceId,
          artifactVersionId: req.params.artifactVersionId,
          extractionId: String(extractionId),
          actorId: tenant.userId ?? tenant.apiKeyId ?? null,
        });

        return res.json({result});
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // GET /api/model-intelligence/spaces/:spaceId/documents/:artifactVersionId/redacted-preview
  router.get(
    '/:spaceId/documents/:artifactVersionId/redacted-preview',
    readGuard,
    async (req: RequestWithTenant, res: Response) => {
      try {
        const tenant = resolveTenant(req);
        const preview = await service.getRedactedPreview({
          tenantId: tenant.tenantId,
          spaceId: req.params.spaceId,
          artifactVersionId: req.params.artifactVersionId,
          userId: tenant.userId ?? null,
          apiKeyId: tenant.apiKeyId ?? null,
          orgRole: tenant.orgRole ?? null,
          authMode: tenant.authMode,
          projectId: tenant.projectId ?? null,
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent') ?? null,
        });

        if (!preview) {
          return res.status(404).json({
            error: 'Redacted representation not found for this document.',
            code: 'NOT_FOUND',
          });
        }

        return res.json(preview);
      } catch (err: unknown) {
        return handleSpaceError(err, res);
      }
    }
  );

  // GET /api/model-intelligence/spaces/:spaceId/audit
  router.get('/:spaceId/audit', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      await assertSpaceAccess(service, tenant, req.params.spaceId, 'retrieval');

      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const audit = await service.getAccessAudit(
        tenant.tenantId,
        req.params.spaceId,
        Number.isFinite(limit) ? limit : 50
      );
      return res.json({audit});
    } catch (err: unknown) {
      return handleSpaceError(err, res);
    }
  });

  return router;
}
