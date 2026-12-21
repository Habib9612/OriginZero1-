/**
 * OriginZero Model Intelligence — Microsoft SharePoint (Graph API) Connector Adapter.
 * Uses minimal read-only scopes (Sites.Read.All, Files.Read.All) and delta token incremental sync.
 */
import {safeConnectorFetch, type ConnectorGuardOptions} from '../connectorGuard.ts';
import type {
  ConnectorAuthType,
  ConnectorCheckpoint,
  ConnectorManifest,
  ConnectorRuntimeContext,
  DiscoveredResource,
  FetchedResource,
  OriginZeroConnector,
  ResourceChangeEvent,
  SourcePermissionEntry,
} from '../types.ts';
import {
  buildAuthHeaders,
  buildSafeFilename,
  checkHttpOk,
  exchangeOAuthFormToken,
  mimeForExtension,
  sanitizeBaseUrl,
} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://graph.microsoft.com/v1.0';
const DEFAULT_TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const ALLOWED_HOSTS = ['graph.microsoft.com', 'login.microsoftonline.com'];

function mapGraphRoles(roles: string[]): SourcePermissionEntry['mappedAccessLevel'] {
  const lower = roles.map((r) => r.toLowerCase());
  if (lower.includes('owner')) return 'owner';
  if (lower.includes('admin') || lower.includes('fullcontrol')) return 'admin';
  if (lower.includes('write')) return 'editor';
  return 'viewer';
}

export class SharePointConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.sharepoint ?? '', DEFAULT_API_BASE);
  }

  private tokenUrl(config?: Record<string, unknown>): string {
    if (this.guardOptions?.apiBaseOverrides?.sharepoint_oauth) {
      return this.guardOptions.apiBaseOverrides.sharepoint_oauth;
    }
    const tenant = typeof config?.azureTenantId === 'string' && config.azureTenantId.trim()
      ? config.azureTenantId.trim()
      : 'common';
    return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
  }

  private drivePrefix(ctx: ConnectorRuntimeContext): string {
    const driveId = typeof ctx.config.driveId === 'string' && ctx.config.driveId.trim() ? ctx.config.driveId.trim() : null;
    const siteId = typeof ctx.config.siteId === 'string' && ctx.config.siteId.trim() ? ctx.config.siteId.trim() : null;
    if (driveId) return `${this.apiBase()}/drives/${encodeURIComponent(driveId)}`;
    if (siteId) return `${this.apiBase()}/sites/${encodeURIComponent(siteId)}/drive`;
    return `${this.apiBase()}/me/drive`;
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'sharepoint',
      provider: 'sharepoint',
      category: 'cloud_storage',
      displayName: 'Microsoft SharePoint',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Connects to SharePoint document libraries via Microsoft Graph API with delta token incremental sync and item ACL mapping.',
      authTypes: ['oauth2', 'api_token'],
      defaultAuthType: 'oauth2',
      oauthScopes: ['Sites.Read.All', 'Files.Read.All', 'offline_access'],
      oauthAuthorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      oauthTokenUrl: DEFAULT_TOKEN_URL,
      supportedResourceTypes: ['drive_item'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: true,
      permissionNotes: 'Maps Microsoft Graph driveItem permissions to OriginZero access levels.',
      rateLimitInfo: {requestsPerMinute: 120, maxConcurrency: 4},
      requiredConfigFields: [
        {key: 'siteId', label: 'SharePoint Site ID (optional)', type: 'text', required: false},
        {key: 'driveId', label: 'Drive ID (optional)', type: 'text', required: false},
        {key: 'azureTenantId', label: 'Microsoft Entra Tenant ID', type: 'text', required: false, placeholder: 'common'},
      ],
      supportedWebhookEvents: ['updated', 'deleted'],
    };
  }

  validateConfiguration(_config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'oauth2' && authType !== 'api_token') {
      return {valid: false, error: 'SharePoint supports oauth2 or api_token auth.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: this.drivePrefix(ctx),
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `SharePoint Graph returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {driveName: data.name ?? data.id ?? 'connected'},
    };
  }

  private mapItem(item: any): DiscoveredResource {
    return {
      externalResourceId: String(item.id),
      resourceType: 'drive_item',
      name: String(item.name ?? item.id),
      sourceUrl: item.webUrl ? String(item.webUrl) : null,
      sourceOwner: item.createdBy?.user?.email ?? item.createdBy?.user?.displayName ?? null,
      sourceModifiedAt: item.lastModifiedDateTime ? String(item.lastModifiedDateTime) : null,
      etag: item.eTag ? String(item.eTag) : item.cTag ? String(item.cTag) : null,
      mimeType: item.file?.mimeType ? String(item.file.mimeType) : mimeForExtension(String(item.name ?? 'txt')),
      byteSize: item.size !== undefined ? Number(item.size) : null,
      parentId: item.parentReference?.id ? String(item.parentReference.id) : null,
      metadata: {
        deleted: Boolean(item.deleted),
        webUrl: item.webUrl ?? null,
      },
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const url = options?.cursor
      ? options.cursor
      : `${this.drivePrefix(ctx)}/root/children?$top=${Math.max(1, Math.min(200, options?.limit ?? 50))}`;
    const res = await safeConnectorFetch({
      url,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'SharePoint');
    const data = res.json<any>();
    const resources = (Array.isArray(data.value) ? data.value : [])
      .filter((item: any) => !item.folder)
      .map((item: any) => this.mapItem(item));
    return {
      resources,
      nextCursor: data['@odata.nextLink'] ? String(data['@odata.nextLink']) : null,
    };
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    const res = await safeConnectorFetch({
      url: `${this.drivePrefix(ctx)}/items/${encodeURIComponent(externalResourceId)}/content`,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'SharePoint');
    const filename = buildSafeFilename(hint?.name ?? externalResourceId, 'txt');
    return {
      externalResourceId,
      resourceType: 'drive_item',
      filename,
      mimeType: hint?.mimeType ?? mimeForExtension(filename),
      content: res.buffer,
      sourceUrl: hint?.sourceUrl ?? null,
      sourceOwner: hint?.sourceOwner ?? null,
      sourceModifiedAt: hint?.sourceModifiedAt ?? null,
      etag: hint?.etag ?? null,
      metadata: hint?.metadata ?? {},
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const url = checkpoint?.changeToken
      ? checkpoint.changeToken
      : `${this.drivePrefix(ctx)}/root/delta`;
    const res = await safeConnectorFetch({
      url,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'SharePoint');
    const data = res.json<any>();
    const changes: ResourceChangeEvent[] = [];
    for (const item of Array.isArray(data.value) ? data.value : []) {
      if (item.folder) continue;
      const id = String(item.id ?? '');
      if (!id) continue;
      if (item.deleted) {
        changes.push({type: 'delete', externalResourceId: id});
      } else {
        changes.push({type: 'upsert', externalResourceId: id, resource: this.mapItem(item)});
      }
    }
    const deltaLink = data['@odata.deltaLink'] ? String(data['@odata.deltaLink']) : checkpoint?.changeToken ?? null;
    return {
      changes,
      nextCheckpoint: deltaLink
        ? {scopeKey: 'default', cursorValue: null, changeToken: deltaLink, metadata: {}}
        : null,
    };
  }

  async getPermissions(ctx: ConnectorRuntimeContext, externalResourceId: string) {
    try {
      const res = await safeConnectorFetch({
        url: `${this.drivePrefix(ctx)}/items/${encodeURIComponent(externalResourceId)}/permissions`,
        headers: buildAuthHeaders(ctx.secret),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (!res.ok) return {supported: false, entries: [], note: `SharePoint permissions returned HTTP ${res.status}.`};
      const data = res.json<any>();
      const entries: SourcePermissionEntry[] = (Array.isArray(data.value) ? data.value : []).map((p: any) => {
        const user = p.grantedToV2?.user ?? p.grantedTo?.user;
        const group = p.grantedToV2?.group;
        const roles = Array.isArray(p.roles) ? p.roles.map(String) : ['read'];
        return {
          externalResourceId,
          principalType: group ? 'group' : user ? 'user' : 'public',
          principalId: String(user?.email ?? user?.id ?? group?.id ?? p.id ?? 'unknown'),
          principalDisplay: user?.displayName ?? group?.displayName ?? null,
          sourceRole: roles.join(','),
          mappedAccessLevel: mapGraphRoles(roles),
        };
      });
      return {supported: true, entries};
    } catch {
      return {supported: false, entries: [], note: 'Unable to fetch SharePoint permissions.'};
    }
  }

  async exchangeOAuthCode(input: {
    code: string;
    redirectUri: string;
    config: Record<string, unknown>;
    clientId: string;
    clientSecret: string;
  }) {
    return exchangeOAuthFormToken({
      tokenUrl: this.tokenUrl(input.config),
      body: {
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        client_secret: input.clientSecret,
      },
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
      provider: 'SharePoint',
    });
  }
}
