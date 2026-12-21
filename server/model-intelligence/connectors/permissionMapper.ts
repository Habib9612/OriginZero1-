/**
 * OriginZero Model Intelligence — Connector Source Permission Mapper.
 *
 * Translates external source ACLs into OriginZero `mi_connector_permissions` records
 * and Knowledge Space `mi_resource_permissions` rules, applying a conservative
 * fail-closed fallback (`admin_only_if_unknown`) when source ACLs are unavailable.
 */
import type {SpacesService} from '../spaces/spacesService.ts';
import type {ConnectorStore} from './connectorStore.ts';
import type {PermissionPolicy, SourcePermissionEntry} from './types.ts';

export class ConnectorPermissionMapper {
  private readonly store: ConnectorStore;
  private readonly spacesService: SpacesService;

  constructor(options: {store: ConnectorStore; spacesService: SpacesService}) {
    this.store = options.store;
    this.spacesService = options.spacesService;
  }

  async syncResourcePermissions(input: {
    tenantId: string;
    connectorId: string;
    externalResourceId: string;
    artifactVersionId: string;
    policy: PermissionPolicy;
    supported: boolean;
    entries: SourcePermissionEntry[];
    actorId?: string | null;
  }): Promise<{entriesStored: number; fallbackApplied: boolean}> {
    if (input.policy === 'space_default') {
      await this.store.replaceResourcePermissions(
        input.tenantId,
        input.connectorId,
        input.externalResourceId,
        input.entries.map((e) => ({
          principalType: e.principalType,
          principalId: e.principalId,
          principalDisplay: e.principalDisplay,
          sourceRole: e.sourceRole,
          mappedAccessLevel: e.mappedAccessLevel,
        }))
      );
      return {entriesStored: input.entries.length, fallbackApplied: false};
    }

    if (!input.supported || input.entries.length === 0) {
      // Fail-closed: if source ACLs are unavailable or unknown, restrict document to admins.
      await this.store.replaceResourcePermissions(input.tenantId, input.connectorId, input.externalResourceId, []);
      if (input.policy === 'admin_only_if_unknown' || input.policy === 'sync_strict') {
        await this.spacesService.assignPermission({
          tenantId: input.tenantId,
          resourceType: 'document',
          resourceId: input.artifactVersionId,
          subjectType: 'role',
          subjectId: 'member',
          accessLevel: 'deny',
          grantedByUserId: input.actorId ?? null,
        });
        await this.spacesService.assignPermission({
          tenantId: input.tenantId,
          resourceType: 'document',
          resourceId: input.artifactVersionId,
          subjectType: 'role',
          subjectId: 'viewer',
          accessLevel: 'deny',
          grantedByUserId: input.actorId ?? null,
        });
        await this.spacesService.assignPermission({
          tenantId: input.tenantId,
          resourceType: 'document',
          resourceId: input.artifactVersionId,
          subjectType: 'role',
          subjectId: 'admin',
          accessLevel: 'admin',
          grantedByUserId: input.actorId ?? null,
        });
        return {entriesStored: 0, fallbackApplied: true};
      }
      return {entriesStored: 0, fallbackApplied: false};
    }

    await this.store.replaceResourcePermissions(
      input.tenantId,
      input.connectorId,
      input.externalResourceId,
      input.entries.map((e) => ({
        principalType: e.principalType,
        principalId: e.principalId,
        principalDisplay: e.principalDisplay,
        sourceRole: e.sourceRole,
        mappedAccessLevel: e.mappedAccessLevel,
      }))
    );

    // Explicitly map user & role grants; keep unknown public/external grants conservative.
    for (const e of input.entries) {
      if (e.principalType === 'user') {
        await this.spacesService.assignPermission({
          tenantId: input.tenantId,
          resourceType: 'document',
          resourceId: input.artifactVersionId,
          subjectType: 'user',
          subjectId: e.principalId,
          accessLevel: e.mappedAccessLevel,
          grantedByUserId: input.actorId ?? null,
        });
      } else if (e.principalType === 'role') {
        await this.spacesService.assignPermission({
          tenantId: input.tenantId,
          resourceType: 'document',
          resourceId: input.artifactVersionId,
          subjectType: 'role',
          subjectId: e.principalId,
          accessLevel: e.mappedAccessLevel,
          grantedByUserId: input.actorId ?? null,
        });
      }
    }

    // Strict mode denies baseline non-listed roles when source ACLs exist.
    if (input.policy === 'sync_strict') {
      const hasPublic = input.entries.some((e) => e.principalType === 'public');
      if (!hasPublic) {
        await this.spacesService.assignPermission({
          tenantId: input.tenantId,
          resourceType: 'document',
          resourceId: input.artifactVersionId,
          subjectType: 'role',
          subjectId: 'viewer',
          accessLevel: 'deny',
          grantedByUserId: input.actorId ?? null,
        });
      }
    }

    return {entriesStored: input.entries.length, fallbackApplied: false};
  }
}
