/**
 * OriginZero Model Intelligence — GitHub REST API v3 Connector Adapter.
 * Supports OAuth 2.0 & Personal Access Tokens, repo/docs/issues sync, collaborator ACLs,
 * and X-Hub-Signature-256 webhook verification.
 */
import crypto from 'node:crypto';
import {
  safeConnectorFetch,
  verifyHmacSha256Signature,
  type ConnectorGuardOptions,
} from '../connectorGuard.ts';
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

const DEFAULT_API_BASE = 'https://api.github.com';
const DEFAULT_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const ALLOWED_HOSTS = ['api.github.com', 'github.com'];

function mapGitHubRole(perms: Record<string, boolean> | undefined): SourcePermissionEntry['mappedAccessLevel'] {
  if (!perms) return 'viewer';
  if (perms.admin) return 'admin';
  if (perms.maintain || perms.push) return 'editor';
  return 'viewer';
}

export class GitHubConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.github ?? '', DEFAULT_API_BASE);
  }

  private tokenUrl(): string {
    return this.guardOptions?.apiBaseOverrides?.github_oauth ?? DEFAULT_TOKEN_URL;
  }

  private headers(ctx: ConnectorRuntimeContext): Record<string, string> {
    return buildAuthHeaders(ctx.secret, {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'OriginZero-Connector/1.0',
    });
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'github',
      provider: 'github',
      category: 'software_development',
      displayName: 'GitHub',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Imports repository documentation, READMEs, files, and issues with SHA/ETag deduplication, collaborator ACL mapping, and signed webhooks.',
      authTypes: ['pat', 'oauth2'],
      defaultAuthType: 'pat',
      oauthScopes: ['repo', 'read:org'],
      oauthAuthorizeUrl: 'https://github.com/login/oauth/authorize',
      oauthTokenUrl: DEFAULT_TOKEN_URL,
      supportedResourceTypes: ['repo_file', 'issue'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: true,
      permissionNotes: 'Maps GitHub repository collaborators to OriginZero access levels.',
      rateLimitInfo: {requestsPerMinute: 80, maxConcurrency: 4},
      requiredConfigFields: [
        {key: 'owner', label: 'Owner / Org (optional)', type: 'text', required: false, placeholder: 'acme-org'},
        {key: 'repo', label: 'Repository Name (optional)', type: 'text', required: false, placeholder: 'handbook'},
        {key: 'branch', label: 'Branch', type: 'text', required: false, placeholder: 'main'},
        {key: 'includeIssues', label: 'Include Issues', type: 'boolean', required: false},
      ],
      supportedWebhookEvents: ['push', 'issues', 'repository'],
    };
  }

  validateConfiguration(_config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'pat' && authType !== 'oauth2') {
      return {valid: false, error: 'GitHub supports pat or oauth2 auth.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/user`,
      headers: this.headers(ctx),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `GitHub returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {login: data.login ?? 'connected'},
    };
  }

  private async resolveTargetRepos(ctx: ConnectorRuntimeContext): Promise<Array<{owner: string; repo: string}>> {
    const cfgOwner = typeof ctx.config.owner === 'string' ? ctx.config.owner.trim() : '';
    const cfgRepo = typeof ctx.config.repo === 'string' ? ctx.config.repo.trim() : '';
    if (cfgOwner && cfgRepo) return [{owner: cfgOwner, repo: cfgRepo}];

    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/user/repos?per_page=20&sort=updated`,
      headers: this.headers(ctx),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'GitHub');
    const repos = res.json<any[]>();
    return (Array.isArray(repos) ? repos : [])
      .filter((r) => !cfgOwner || String(r.owner?.login ?? '').toLowerCase() === cfgOwner.toLowerCase())
      .map((r) => ({owner: String(r.owner?.login ?? ''), repo: String(r.name ?? '')}))
      .filter((r) => r.owner && r.repo);
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const limit = Math.max(1, Math.min(100, options?.limit ?? 50));
    const repos = await this.resolveTargetRepos(ctx);
    const branch = typeof ctx.config.branch === 'string' && ctx.config.branch.trim() ? ctx.config.branch.trim() : '';
    const resources: DiscoveredResource[] = [];

    for (const {owner, repo} of repos) {
      if (resources.length >= limit) break;
      const qs = branch ? `?ref=${encodeURIComponent(branch)}` : '';
      const cRes = await safeConnectorFetch({
        url: `${this.apiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${qs}`,
        headers: this.headers(ctx),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (cRes.ok) {
        const items = cRes.json<any[]>();
        for (const item of Array.isArray(items) ? items : []) {
          if (item.type !== 'file') continue;
          resources.push({
            externalResourceId: `file:${owner}/${repo}:${String(item.path)}`,
            resourceType: 'repo_file',
            name: `${repo}/${String(item.name ?? item.path)}`,
            sourceUrl: item.html_url ? String(item.html_url) : null,
            sourceOwner: owner,
            sourceModifiedAt: null,
            etag: item.sha ? String(item.sha) : null,
            mimeType: mimeForExtension(String(item.name ?? 'txt')),
            byteSize: item.size !== undefined ? Number(item.size) : null,
            metadata: {owner, repo, path: String(item.path), sha: item.sha ?? null},
          });
          if (resources.length >= limit) break;
        }
      }

      if (ctx.config.includeIssues && resources.length < limit) {
        const iRes = await safeConnectorFetch({
          url: `${this.apiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=all&per_page=25`,
          headers: this.headers(ctx),
          timeoutMs: ctx.timeoutMs,
          signal: ctx.signal,
          allowedHosts: ALLOWED_HOSTS,
          guardOptions: this.guardOptions,
        });
        if (iRes.ok) {
          const issues = iRes.json<any[]>();
          for (const iss of Array.isArray(issues) ? issues : []) {
            if (iss.pull_request) continue;
            resources.push({
              externalResourceId: `issue:${owner}/${repo}#${String(iss.number)}`,
              resourceType: 'issue',
              name: `${repo}_issue_${String(iss.number)}.md`,
              sourceUrl: iss.html_url ? String(iss.html_url) : null,
              sourceOwner: iss.user?.login ? String(iss.user.login) : owner,
              sourceModifiedAt: iss.updated_at ? String(iss.updated_at) : null,
              etag: iss.updated_at ? String(iss.updated_at) : null,
              mimeType: 'text/markdown',
              byteSize: null,
              metadata: {owner, repo, issueNumber: iss.number, state: iss.state},
            });
            if (resources.length >= limit) break;
          }
        }
      }
    }

    return {resources, nextCursor: null};
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    if (externalResourceId.startsWith('issue:')) {
      const m = /^issue:([^/]+)\/([^#]+)#(\d+)$/.exec(externalResourceId);
      const owner = String(hint?.metadata?.owner ?? m?.[1] ?? '');
      const repo = String(hint?.metadata?.repo ?? m?.[2] ?? '');
      const num = String(hint?.metadata?.issueNumber ?? m?.[3] ?? '');
      const res = await safeConnectorFetch({
        url: `${this.apiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${encodeURIComponent(num)}`,
        headers: this.headers(ctx),
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(res.status, 'GitHub');
      const iss = res.json<any>();
      const md = `# #${iss.number}: ${iss.title ?? ''}\n\n- **State:** ${iss.state ?? 'open'}\n- **Author:** ${iss.user?.login ?? 'unknown'}\n- **Updated:** ${iss.updated_at ?? ''}\n\n${iss.body ?? ''}\n`;
      return {
        externalResourceId,
        resourceType: 'issue',
        filename: buildSafeFilename(`${repo}_issue_${iss.number}`, 'md'),
        mimeType: 'text/markdown',
        content: Buffer.from(md, 'utf8'),
        sourceUrl: iss.html_url ? String(iss.html_url) : hint?.sourceUrl ?? null,
        sourceOwner: iss.user?.login ? String(iss.user.login) : owner,
        sourceModifiedAt: iss.updated_at ? String(iss.updated_at) : null,
        etag: iss.updated_at ? String(iss.updated_at) : null,
        metadata: {owner, repo, issueNumber: iss.number, state: iss.state},
      };
    }

    const m = /^file:([^/]+)\/([^:]+):(.+)$/.exec(externalResourceId);
    const owner = String(hint?.metadata?.owner ?? m?.[1] ?? '');
    const repo = String(hint?.metadata?.repo ?? m?.[2] ?? '');
    const filePath = String(hint?.metadata?.path ?? m?.[3] ?? '');
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}`,
      headers: this.headers(ctx),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'GitHub');
    const data = res.json<any>();
    const content = data.encoding === 'base64' && typeof data.content === 'string'
      ? Buffer.from(data.content.replace(/\s+/g, ''), 'base64')
      : Buffer.from(String(data.content ?? ''), 'utf8');
    const safeName = buildSafeFilename(data.name ?? filePath.split('/').pop() ?? 'file', 'txt');
    return {
      externalResourceId,
      resourceType: 'repo_file',
      filename: safeName,
      mimeType: mimeForExtension(safeName),
      content,
      sourceUrl: data.html_url ? String(data.html_url) : hint?.sourceUrl ?? null,
      sourceOwner: owner,
      sourceModifiedAt: hint?.sourceModifiedAt ?? null,
      etag: data.sha ? String(data.sha) : hint?.etag ?? null,
      metadata: {owner, repo, path: filePath, sha: data.sha ?? null},
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 100});
    const changes: ResourceChangeEvent[] = discovered.resources.map((r) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));
    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: new Date().toISOString(),
        changeToken: checkpoint?.changeToken ?? null,
        metadata: {discovered: discovered.resources.length},
      },
    };
  }

  async getPermissions(ctx: ConnectorRuntimeContext, externalResourceId: string) {
    const m = /^(?:file|issue):([^/]+)\/([^:#]+)/.exec(externalResourceId);
    if (!m) return {supported: false, entries: [], note: 'Could not determine repository from resource ID.'};
    const [, owner, repo] = m;
    try {
      const res = await safeConnectorFetch({
        url: `${this.apiBase()}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/collaborators?per_page=100`,
        headers: this.headers(ctx),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (!res.ok) return {supported: false, entries: [], note: `GitHub collaborators returned HTTP ${res.status}.`};
      const items = res.json<any[]>();
      const entries: SourcePermissionEntry[] = (Array.isArray(items) ? items : []).map((u: any) => ({
        externalResourceId,
        principalType: 'user',
        principalId: String(u.login ?? u.id),
        principalDisplay: String(u.login ?? u.id),
        sourceRole: u.permissions?.admin ? 'admin' : u.permissions?.push ? 'write' : 'read',
        mappedAccessLevel: mapGitHubRole(u.permissions),
      }));
      return {supported: true, entries};
    } catch {
      return {supported: false, entries: [], note: 'Unable to fetch repository collaborators.'};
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
      tokenUrl: this.tokenUrl(),
      body: {
        client_id: input.clientId,
        client_secret: input.clientSecret,
        code: input.code,
        redirect_uri: input.redirectUri,
      },
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
      provider: 'GitHub',
    });
  }

  verifyWebhookSignature(input: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer;
    webhookSecret: string;
  }) {
    const getHeader = (name: string) => {
      const val = input.headers[name] ?? input.headers[name.toLowerCase()];
      return Array.isArray(val) ? val[0] : val;
    };
    const sig = getHeader('x-hub-signature-256') ?? '';
    const eventType = getHeader('x-github-event') ?? 'event';
    const deliveryId = getHeader('x-github-delivery') ?? crypto.createHash('sha256').update(input.rawBody).digest('hex').slice(0, 24);
    const valid = verifyHmacSha256Signature({
      payload: input.rawBody,
      secret: input.webhookSecret,
      providedHex: sig,
      prefix: 'sha256=',
    });
    return {valid, eventType, deliveryId, error: valid ? undefined : 'Invalid GitHub webhook signature.'};
  }
}
