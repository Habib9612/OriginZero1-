/**
 * OriginZero Model Intelligence — Google Drive v3 Connector Adapter.
 * Minimal scope: https://www.googleapis.com/auth/drive.readonly
 */
import {safeConnectorFetch, type ConnectorGuardOptions} from '../connectorGuard.ts';
import {
  ConnectorError,
  type ConnectorAuthType,
  type ConnectorCheckpoint,
  type ConnectorManifest,
  type ConnectorRuntimeContext,
  type ConnectorSecretPayload,
  type DiscoveredResource,
  type FetchedResource,
  type OriginZeroConnector,
  type ResourceChangeEvent,
  type SourcePermissionEntry,
} from '../types.ts';
import {
  buildAuthHeaders,
  buildSafeFilename,
  checkHttpOk,
  exchangeOAuthFormToken,
  mimeForExtension,
  sanitizeBaseUrl,
} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://www.googleapis.com/drive/v3';
const DEFAULT_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ALLOWED_HOSTS = ['www.googleapis.com', 'oauth2.googleapis.com'];

const EXPORT_MIME_MAP: Record<string, {exportMime: string; ext: string}> = {
  'application/vnd.google-apps.document': {exportMime: 'text/plain', ext: 'txt'},
  'application/vnd.google-apps.spreadsheet': {exportMime: 'text/csv', ext: 'csv'},
  'application/vnd.google-apps.presentation': {exportMime: 'application/pdf', ext: 'pdf'},
};

function mapDriveRole(role: string): SourcePermissionEntry['mappedAccessLevel'] {
  switch (role.toLowerCase()) {
    case 'owner': return 'owner';
    case 'organizer':
    case 'fileorganizer': return 'admin';
    case 'writer': return 'editor';
    case 'commenter':
    case 'reader':
    default: return 'viewer';
  }
}

export class GoogleDriveConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.google_drive ?? '', DEFAULT_API_BASE);
  }

  private tokenUrl(): string {
    return this.guardOptions?.apiBaseOverrides?.google_drive_oauth ?? DEFAULT_TOKEN_URL;
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'google_drive',
      provider: 'google_drive',
      category: 'cloud_storage',
      displayName: 'Google Drive',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Read-only sync for Google Drive files, Docs, Sheets, and Slides with incremental changes API and permission mapping.',
      authTypes: ['oauth2', 'api_token'],
      defaultAuthType: 'oauth2',
      oauthScopes: ['https://www.googleapis.com/auth/drive.readonly'],
      oauthAuthorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      oauthTokenUrl: DEFAULT_TOKEN_URL,
      supportedResourceTypes: ['file', 'google_doc', 'google_sheet', 'google_slide'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: true,
      permissionNotes: 'Reads Drive ACL permissions via permissions.list and maps roles conservatively.',
      rateLimitInfo: {requestsPerMinute: 300, maxConcurrency: 4},
      requiredConfigFields: [
        {key: 'folderId', label: 'Folder ID (optional)', type: 'text', required: false, placeholder: 'root'},
        {key: 'includeSharedDrives', label: 'Include Shared Drives', type: 'boolean', required: false},
      ],
      supportedWebhookEvents: ['change', 'update', 'trash'],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'oauth2' && authType !== 'api_token') {
      return {valid: false, error: 'Google Drive supports oauth2 or api_token auth.'};
    }
    if (config.folderId !== undefined && typeof config.folderId !== 'string') {
      return {valid: false, error: 'folderId must be a string.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/about?fields=user(displayName,emailAddress)`,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `Google Drive returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {account: data.user?.emailAddress ?? data.user?.displayName ?? 'connected'},
    };
  }

  private mapFileToResource(f: any): DiscoveredResource {
    const mime = String(f.mimeType ?? 'application/octet-stream');
    const type =
      mime === 'application/vnd.google-apps.document' ? 'google_doc'
      : mime === 'application/vnd.google-apps.spreadsheet' ? 'google_sheet'
      : mime === 'application/vnd.google-apps.presentation' ? 'google_slide'
      : 'file';
    return {
      externalResourceId: String(f.id),
      resourceType: type,
      name: String(f.name ?? f.id),
      sourceUrl: f.webViewLink ? String(f.webViewLink) : null,
      sourceOwner: f.owners?.[0]?.emailAddress ?? f.owners?.[0]?.displayName ?? null,
      sourceModifiedAt: f.modifiedTime ? String(f.modifiedTime) : null,
      etag: f.md5Checksum ? String(f.md5Checksum) : f.modifiedTime ? String(f.modifiedTime) : null,
      mimeType: mime,
      byteSize: f.size !== undefined ? Number(f.size) : null,
      parentId: Array.isArray(f.parents) && f.parents[0] ? String(f.parents[0]) : null,
      metadata: {
        driveMimeType: mime,
        trashed: Boolean(f.trashed),
      },
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const pageSize = Math.max(1, Math.min(100, options?.limit ?? 50));
    const folderId = typeof ctx.config.folderId === 'string' && ctx.config.folderId.trim()
      ? ctx.config.folderId.trim()
      : null;
    const qParts = ['trashed = false', "mimeType != 'application/vnd.google-apps.folder'"];
    if (folderId) qParts.push(`'${folderId.replace(/'/g, '')}' in parents`);
    const params = new URLSearchParams({
      q: qParts.join(' and '),
      pageSize: String(pageSize),
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,webViewLink,owners,parents,trashed)',
    });
    if (ctx.config.includeSharedDrives) {
      params.set('supportsAllDrives', 'true');
      params.set('includeItemsFromAllDrives', 'true');
    }
    if (options?.cursor) params.set('pageToken', options.cursor);

    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/files?${params.toString()}`,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Google Drive');
    const data = res.json<any>();
    return {
      resources: Array.isArray(data.files) ? data.files.map((f: any) => this.mapFileToResource(f)) : [],
      nextCursor: data.nextPageToken ? String(data.nextPageToken) : null,
    };
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    const id = encodeURIComponent(externalResourceId);
    let meta: DiscoveredResource | undefined = hint;
    if (!meta || !meta.mimeType) {
      const mRes = await safeConnectorFetch({
        url: `${this.apiBase()}/files/${id}?fields=id,name,mimeType,size,modifiedTime,md5Checksum,webViewLink,owners`,
        headers: buildAuthHeaders(ctx.secret),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(mRes.status, 'Google Drive');
      meta = this.mapFileToResource(mRes.json<any>());
    }

    const driveMime = String(meta.mimeType ?? 'application/octet-stream');
    const exp = EXPORT_MIME_MAP[driveMime];
    const url = exp
      ? `${this.apiBase()}/files/${id}/export?mimeType=${encodeURIComponent(exp.exportMime)}`
      : `${this.apiBase()}/files/${id}?alt=media`;

    const res = await safeConnectorFetch({
      url,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Google Drive');

    const filename = buildSafeFilename(meta.name, exp?.ext ?? 'txt');
    return {
      externalResourceId,
      resourceType: meta.resourceType,
      filename,
      mimeType: exp ? exp.exportMime : mimeForExtension(filename),
      content: res.buffer,
      sourceUrl: meta.sourceUrl,
      sourceOwner: meta.sourceOwner,
      sourceModifiedAt: meta.sourceModifiedAt,
      etag: meta.etag,
      metadata: {...meta.metadata, exportedFromMime: exp ? driveMime : null},
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    if (!checkpoint?.changeToken) {
      const tokenRes = await safeConnectorFetch({
        url: `${this.apiBase()}/changes/startPageToken`,
        headers: buildAuthHeaders(ctx.secret),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(tokenRes.status, 'Google Drive');
      const tokenData = tokenRes.json<any>();
      const startToken = String(tokenData.startPageToken ?? '');
      const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 100});
      return {
        changes: discovered.resources.map((r: DiscoveredResource): ResourceChangeEvent => ({
          type: 'upsert',
          externalResourceId: r.externalResourceId,
          resource: r,
        })),
        nextCheckpoint: startToken
          ? {scopeKey: 'default', cursorValue: null, changeToken: startToken, metadata: {}}
          : null,
      };
    }

    const params = new URLSearchParams({
      pageToken: checkpoint.changeToken,
      fields: 'newStartPageToken,nextPageToken,changes(fileId,removed,file(id,name,mimeType,size,modifiedTime,md5Checksum,webViewLink,owners,trashed))',
    });
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/changes?${params.toString()}`,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Google Drive');
    const data = res.json<any>();
    const changes: ResourceChangeEvent[] = [];
    for (const c of Array.isArray(data.changes) ? data.changes : []) {
      const fid = String(c.fileId ?? c.file?.id ?? '');
      if (!fid) continue;
      if (c.removed || c.file?.trashed) {
        changes.push({type: 'delete', externalResourceId: fid});
      } else if (c.file) {
        changes.push({type: 'upsert', externalResourceId: fid, resource: this.mapFileToResource(c.file)});
      }
    }
    const nextToken = String(data.newStartPageToken ?? data.nextPageToken ?? checkpoint.changeToken);
    return {
      changes,
      nextCheckpoint: {scopeKey: 'default', cursorValue: null, changeToken: nextToken, metadata: {}},
    };
  }

  async getPermissions(ctx: ConnectorRuntimeContext, externalResourceId: string) {
    try {
      const res = await safeConnectorFetch({
        url: `${this.apiBase()}/files/${encodeURIComponent(externalResourceId)}/permissions?fields=permissions(id,type,role,emailAddress,domain,displayName)`,
        headers: buildAuthHeaders(ctx.secret),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (!res.ok) {
        return {supported: false, entries: [], note: `Drive permissions endpoint returned HTTP ${res.status}.`};
      }
      const data = res.json<any>();
      const entries: SourcePermissionEntry[] = (Array.isArray(data.permissions) ? data.permissions : []).map((p: any) => ({
        externalResourceId,
        principalType:
          p.type === 'group' ? 'group'
          : p.type === 'domain' ? 'domain'
          : p.type === 'anyone' ? 'public'
          : 'user',
        principalId: String(p.emailAddress ?? p.domain ?? p.id ?? 'unknown'),
        principalDisplay: p.displayName ? String(p.displayName) : null,
        sourceRole: String(p.role ?? 'reader'),
        mappedAccessLevel: mapDriveRole(String(p.role ?? 'reader')),
      }));
      return {supported: true, entries};
    } catch {
      return {supported: false, entries: [], note: 'Unable to retrieve Drive permissions.'};
    }
  }

  async exchangeOAuthCode(input: {
    code: string;
    redirectUri: string;
    config: Record<string, unknown>;
    clientId: string;
    clientSecret: string;
    codeVerifier?: string | null;
  }) {
    const body: Record<string, string> = {
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      client_secret: input.clientSecret,
    };
    if (input.codeVerifier) body.code_verifier = input.codeVerifier;
    return exchangeOAuthFormToken({
      tokenUrl: this.tokenUrl(),
      body,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
      provider: 'Google Drive',
    });
  }

  async refreshOAuthToken(input: {
    refreshToken: string;
    config: Record<string, unknown>;
    clientId?: string;
    clientSecret?: string;
  }) {
    if (!input.clientId || !input.clientSecret) {
      throw new ConnectorError('Google OAuth clientId and clientSecret are required to refresh token.', 400, 'MISSING_OAUTH_CLIENT');
    }
    return exchangeOAuthFormToken({
      tokenUrl: this.tokenUrl(),
      body: {
        grant_type: 'refresh_token',
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        client_secret: input.clientSecret,
      },
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
      provider: 'Google Drive',
    });
  }
}
