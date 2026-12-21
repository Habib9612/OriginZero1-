/**
 * OriginZero Model Intelligence — Fail-Closed Access Control & Governance Evaluator.
 *
 * Core security principle: Every access request must be verified through this
 * pipeline before any protected content or metadata reaches downstream AI models,
 * training pipelines, or APIs.
 */
import type {SpacesStore} from './spacesStore.ts';
import type {
  KnowledgeAccessRequest,
  KnowledgeAuthorizationResult,
  ResourceAccessLevel,
} from './types.ts';

const ACCESS_RANK: Record<Exclude<ResourceAccessLevel, 'deny'>, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

function matchesSubject(
  perm: {subjectType: string; subjectId: string},
  request: KnowledgeAccessRequest,
  normalizedRole: string
): boolean {
  return (
    (perm.subjectType === 'user' && Boolean(request.userId) && perm.subjectId === request.userId) ||
    (perm.subjectType === 'api_key' && Boolean(request.apiKeyId) && perm.subjectId === request.apiKeyId) ||
    (perm.subjectType === 'role' && perm.subjectId.toLowerCase() === normalizedRole)
  );
}

function normalizeBaseRole(request: KnowledgeAccessRequest): {
  roleName: string;
  level: Exclude<ResourceAccessLevel, 'deny'>;
  isOrgAdmin: boolean;
} {
  if (request.authMode === 'admin_key' || request.authMode === 'preview_session') {
    return {roleName: 'owner', level: 'owner', isOrgAdmin: true};
  }
  const raw = (request.orgRole || '').toLowerCase();
  if (raw === 'owner') return {roleName: 'owner', level: 'owner', isOrgAdmin: true};
  if (raw === 'admin') return {roleName: 'admin', level: 'admin', isOrgAdmin: true};
  if (raw === 'editor' || raw === 'member') return {roleName: 'editor', level: 'editor', isOrgAdmin: false};
  if (raw === 'viewer') return {roleName: 'viewer', level: 'viewer', isOrgAdmin: false};
  // API key without explicit orgRole defaults to editor within its tenant/project scope
  if (request.authMode === 'api_key' && !raw) {
    return {roleName: 'editor', level: 'editor', isOrgAdmin: false};
  }
  // Fail-closed: unknown roles default to lowest privilege (viewer)
  return {roleName: raw || 'viewer', level: 'viewer', isOrgAdmin: false};
}

export async function authorizeKnowledgeAccess(
  store: SpacesStore,
  request: KnowledgeAccessRequest
): Promise<KnowledgeAuthorizationResult> {
  const actorType = request.apiKeyId ? 'api_key' : request.userId ? 'user' : 'system';
  const actorId = request.apiKeyId || request.userId || 'anonymous';

  const deny = async (
    reason: string,
    denialCode: string,
    spaceObj?: any,
    memObj?: any
  ): Promise<KnowledgeAuthorizationResult> => {
    const audit = await store.logAccessAudit({
      tenantId: request.tenantId,
      spaceId: request.spaceId || null,
      artifactVersionId: request.artifactVersionId ?? null,
      action: 'access_evaluation',
      actorType,
      actorId,
      purpose: request.purpose,
      decision: 'DENIED',
      denialReason: `${denialCode}: ${reason}`,
      metadata: {
        role: request.orgRole ?? request.authMode ?? 'unknown',
        requestedProject: request.projectId ?? null,
        blockId: request.blockId ?? null,
      },
      ipAddress: request.ipAddress ?? null,
      userAgent: request.userAgent ?? null,
    });

    return {
      authorized: false,
      decision: 'DENIED',
      reason: `${denialCode}: ${reason}`,
      space: spaceObj,
      membership: memObj,
      auditId: audit.auditId,
    };
  };

  // 1. Mandatory parameters check (fail-closed)
  if (!request.tenantId) {
    return deny('Authentication required: tenantId is missing.', 'UNAUTHENTICATED');
  }
  if (!request.spaceId) {
    return deny('Invalid request: spaceId is required.', 'MISSING_SPACE_ID');
  }

  // 2. Space existence & strict tenant isolation
  const space = await store.getSpaceById(request.tenantId, request.spaceId);
  if (!space) {
    return deny('Space not found or unauthorized for this workspace.', 'SPACE_NOT_FOUND');
  }

  const baseRole = normalizeBaseRole(request);

  // 3. Project scope enforcement (fail-closed when space is project-scoped)
  if (space.projectId && !baseRole.isOrgAdmin) {
    if (!request.projectId || space.projectId !== request.projectId) {
      return deny(
        'Access denied: Space belongs to a different project scope.',
        'PROJECT_SCOPE_MISMATCH',
        space
      );
    }
  }

  // 4. Space status check
  if (space.status === 'deleted') {
    return deny('Access denied: Space has been deleted.', 'SPACE_DELETED', space);
  }
  if (space.status === 'archived' && request.purpose !== 'admin') {
    return deny(
      'Access denied: Space is archived and unavailable for retrieval or training.',
      'SPACE_ARCHIVED',
      space
    );
  }

  // 5. Role & explicit Space resource permissions (explicit DENY always wins)
  let effectiveLevel: Exclude<ResourceAccessLevel, 'deny'> = baseRole.level;
  const spacePerms = await store.listPermissionsForResource(request.tenantId, 'space', request.spaceId);
  let matchedSpaceAllowLevel: Exclude<ResourceAccessLevel, 'deny'> | null = null;
  for (const perm of spacePerms) {
    if (!matchesSubject(perm, request, baseRole.roleName)) continue;
    if (perm.accessLevel === 'deny') {
      return deny(
        'Access explicitly denied by space resource permission.',
        'RESOURCE_PERMISSION_DENIED',
        space
      );
    }
    if (
      matchedSpaceAllowLevel === null ||
      ACCESS_RANK[perm.accessLevel] > ACCESS_RANK[matchedSpaceAllowLevel]
    ) {
      matchedSpaceAllowLevel = perm.accessLevel;
    }
  }
  if (matchedSpaceAllowLevel !== null) {
    effectiveLevel = matchedSpaceAllowLevel;
  }

  if (request.purpose === 'admin' && ACCESS_RANK[effectiveLevel] < ACCESS_RANK.editor) {
    return deny(
      'Insufficient permissions to administer Knowledge Space.',
      'INSUFFICIENT_PERMISSIONS',
      space
    );
  }

  // 6. Document Membership, Permissions & Governance checks (if artifactVersionId specified)
  let membership: Awaited<ReturnType<typeof store.getSpaceDocumentMembership>> = null;
  let effectiveGovernanceState: 'INCLUDED' | 'EXCLUDED' = 'INCLUDED';
  let effectiveTrainingBlocked = false;

  if (request.artifactVersionId) {
    membership = await store.getSpaceDocumentMembership(
      request.tenantId,
      request.spaceId,
      request.artifactVersionId
    );

    if (!membership) {
      return deny(
        'Document is not a member of the requested Knowledge Space.',
        'DOCUMENT_NOT_IN_SPACE',
        space
      );
    }

    // Document-level permissions (explicit DENY always wins)
    const docPerms = await store.listPermissionsForResource(
      request.tenantId,
      'document',
      request.artifactVersionId
    );
    for (const perm of docPerms) {
      if (matchesSubject(perm, request, baseRole.roleName) && perm.accessLevel === 'deny') {
        return deny(
          'Access explicitly denied by document permission.',
          'DOCUMENT_PERMISSION_DENIED',
          space,
          membership
        );
      }
    }

    effectiveGovernanceState = membership.governanceState;
    effectiveTrainingBlocked = membership.isTrainingBlocked;

    // Document governance: EXCLUDED blocks retrieval, preview, and training
    if (membership.governanceState === 'EXCLUDED' && request.purpose !== 'admin') {
      return deny(
        'Content is EXCLUDED by governance policy.',
        'GOVERNANCE_EXCLUDED',
        space,
        membership
      );
    }

    // Document governance: TRAINING_BLOCKED blocks training datasets only
    if (request.purpose === 'training' && membership.isTrainingBlocked) {
      return deny(
        'Content is TRAINING_BLOCKED and prohibited from model training datasets.',
        'GOVERNANCE_TRAINING_BLOCKED',
        space,
        membership
      );
    }

    // 7. Block-level permissions & governance checks (if blockId specified)
    if (request.blockId) {
      const blockPerms = await store.listPermissionsForResource(
        request.tenantId,
        'block',
        request.blockId
      );
      for (const perm of blockPerms) {
        if (matchesSubject(perm, request, baseRole.roleName) && perm.accessLevel === 'deny') {
          return deny(
            'Access explicitly denied by block permission.',
            'BLOCK_PERMISSION_DENIED',
            space,
            membership
          );
        }
      }

      const blockDecision = await store.getLatestBlockGovernanceDecision(
        request.tenantId,
        request.spaceId,
        request.artifactVersionId,
        request.blockId
      );
      if (blockDecision) {
        if (blockDecision.inclusionState === 'EXCLUDED' && request.purpose !== 'admin') {
          return deny(
            'Requested content block is EXCLUDED by governance policy.',
            'BLOCK_GOVERNANCE_EXCLUDED',
            space,
            membership
          );
        }
        if (request.purpose === 'training' && blockDecision.isTrainingBlocked) {
          return deny(
            'Requested content block is TRAINING_BLOCKED and prohibited from training datasets.',
            'BLOCK_TRAINING_BLOCKED',
            space,
            membership
          );
        }
        if (blockDecision.isTrainingBlocked) {
          effectiveTrainingBlocked = true;
        }
      }
    }
  }

  // 8. Authorization Success (never store raw document content in audit logs)
  const audit = await store.logAccessAudit({
    tenantId: request.tenantId,
    spaceId: request.spaceId,
    artifactVersionId: request.artifactVersionId ?? null,
    action: 'access_authorized',
    actorType,
    actorId,
    purpose: request.purpose,
    decision: 'ALLOWED',
    denialReason: null,
    metadata: {
      role: baseRole.roleName,
      effectiveLevel,
      blockId: request.blockId ?? null,
      governanceState: effectiveGovernanceState,
      isRedacted: membership?.isRedacted ?? false,
      isTrainingBlocked: effectiveTrainingBlocked,
    },
    ipAddress: request.ipAddress ?? null,
    userAgent: request.userAgent ?? null,
  });

  return {
    authorized: true,
    decision: 'ALLOWED',
    space,
    membership: membership ?? undefined,
    governanceState: effectiveGovernanceState,
    isRedacted: membership?.isRedacted ?? false,
    isTrainingBlocked: effectiveTrainingBlocked,
    requiresRedactedView: membership?.isRedacted ?? false,
    auditId: audit.auditId,
  };
}
