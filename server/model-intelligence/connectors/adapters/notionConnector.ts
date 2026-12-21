/**
 * OriginZero Model Intelligence — Notion API Connector Adapter (2022-06-28).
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
} from '../types.ts';
import {
  buildAuthHeaders,
  buildSafeFilename,
  checkHttpOk,
  exchangeOAuthFormToken,
  sanitizeBaseUrl,
} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';
const ALLOWED_HOSTS = ['api.notion.com'];

function extractRichText(items: any[]): string {
  if (!Array.isArray(items)) return '';
  return items.map((t) => String(t?.plain_text ?? '')).join('');
}

function notionBlocksToMarkdown(title: string, blocks: any[]): string {
  const lines: string[] = [`# ${title}`, ''];
  for (const b of blocks) {
    const type = String(b?.type ?? '');
    const data = b?.[type];
    if (!data) continue;
    const text = extractRichText(data.rich_text);
    switch (type) {
      case 'heading_1': lines.push(`# ${text}`, ''); break;
      case 'heading_2': lines.push(`## ${text}`, ''); break;
      case 'heading_3': lines.push(`### ${text}`, ''); break;
      case 'bulleted_list_item': lines.push(`- ${text}`); break;
      case 'numbered_list_item': lines.push(`1. ${text}`); break;
      case 'to_do': lines.push(`- [${data.checked ? 'x' : ' '}] ${text}`); break;
      case 'code': lines.push(`\`\`\`${data.language ?? ''}`, text, '```', ''); break;
      case 'quote': lines.push(`> ${text}`, ''); break;
      default:
        if (text) lines.push(text, '');
        break;
    }
  }
  return lines.join('\n').trim() + '\n';
}

function getPageTitle(page: any): string {
  const props = page?.properties ?? {};
  for (const val of Object.values(props) as any[]) {
    if (val?.type === 'title' && Array.isArray(val.title)) {
      const joined = extractRichText(val.title).trim();
      if (joined) return joined;
    }
  }
  if (Array.isArray(page?.title)) {
    const joined = extractRichText(page.title).trim();
    if (joined) return joined;
  }
  return String(page?.id ?? 'notion-page');
}

export class NotionConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.notion ?? '', DEFAULT_API_BASE);
  }

  private headers(ctx: ConnectorRuntimeContext): Record<string, string> {
    return buildAuthHeaders(ctx.secret, {'Notion-Version': NOTION_VERSION});
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'notion',
      provider: 'notion',
      category: 'knowledge_management',
      displayName: 'Notion',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Syncs authorized Notion pages and databases to Markdown with last_edited_time incremental detection.',
      authTypes: ['api_token', 'oauth2'],
      defaultAuthType: 'api_token',
      oauthAuthorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
      oauthTokenUrl: 'https://api.notion.com/v1/oauth/token',
      supportedResourceTypes: ['page', 'database'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Notion public API does not expose granular per-page ACLs; apply fail-closed admin_only_if_unknown or space-level access controls.',
      rateLimitInfo: {requestsPerMinute: 180, maxConcurrency: 3},
      requiredConfigFields: [
        {key: 'includeDatabases', label: 'Include Databases', type: 'boolean', required: false},
      ],
      supportedWebhookEvents: ['page.updated', 'database.updated'],
    };
  }

  validateConfiguration(_config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'api_token' && authType !== 'oauth2') {
      return {valid: false, error: 'Notion supports api_token or oauth2 auth.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/users/me`,
      headers: this.headers(ctx),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `Notion returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {botName: data.name ?? data.id ?? 'connected'},
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const body: Record<string, unknown> = {
      page_size: Math.max(1, Math.min(100, options?.limit ?? 50)),
      sort: {direction: 'descending', timestamp: 'last_edited_time'},
    };
    if (!ctx.config.includeDatabases) {
      body.filter = {property: 'object', value: 'page'};
    }
    if (options?.cursor) body.start_cursor = options.cursor;

    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/search`,
      method: 'POST',
      headers: {...this.headers(ctx), 'Content-Type': 'application/json'},
      body: JSON.stringify(body),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Notion');
    const data = res.json<any>();
    const resources: DiscoveredResource[] = (Array.isArray(data.results) ? data.results : []).map((item: any) => ({
      externalResourceId: String(item.id),
      resourceType: item.object === 'database' ? 'database' : 'page',
      name: getPageTitle(item),
      sourceUrl: item.url ? String(item.url) : null,
      sourceOwner: item.created_by?.id ? String(item.created_by.id) : null,
      sourceModifiedAt: item.last_edited_time ? String(item.last_edited_time) : null,
      etag: item.last_edited_time ? String(item.last_edited_time) : null,
      mimeType: 'text/markdown',
      byteSize: null,
      metadata: {notionObject: String(item.object ?? 'page'), archived: Boolean(item.archived)},
    }));
    return {
      resources,
      nextCursor: data.has_more && data.next_cursor ? String(data.next_cursor) : null,
    };
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    const id = encodeURIComponent(externalResourceId);
    const title = hint?.name ?? externalResourceId;

    if (hint?.resourceType === 'database') {
      const dbRes = await safeConnectorFetch({
        url: `${this.apiBase()}/databases/${id}/query`,
        method: 'POST',
        headers: {...this.headers(ctx), 'Content-Type': 'application/json'},
        body: JSON.stringify({page_size: 100}),
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(dbRes.status, 'Notion');
      const dbData = dbRes.json<any>();
      const content = Buffer.from(JSON.stringify({title, rows: dbData.results ?? []}, null, 2), 'utf8');
      return {
        externalResourceId,
        resourceType: 'database',
        filename: buildSafeFilename(title, 'json'),
        mimeType: 'application/json',
        content,
        sourceUrl: hint.sourceUrl,
        sourceOwner: hint.sourceOwner,
        sourceModifiedAt: hint.sourceModifiedAt,
        etag: hint.etag,
        metadata: hint.metadata,
      };
    }

    const blocksRes = await safeConnectorFetch({
      url: `${this.apiBase()}/blocks/${id}/children?page_size=100`,
      headers: this.headers(ctx),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(blocksRes.status, 'Notion');
    const blocksData = blocksRes.json<any>();
    const md = notionBlocksToMarkdown(title, blocksData.results ?? []);
    return {
      externalResourceId,
      resourceType: 'page',
      filename: buildSafeFilename(title, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl: hint?.sourceUrl ?? null,
      sourceOwner: hint?.sourceOwner ?? null,
      sourceModifiedAt: hint?.sourceModifiedAt ?? null,
      etag: hint?.etag ?? null,
      metadata: hint?.metadata ?? {},
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 100});
    const lastTs = checkpoint?.cursorValue ?? null;
    let maxTs = lastTs;
    const changes: ResourceChangeEvent[] = [];

    for (const r of discovered.resources) {
      if (r.metadata.archived) {
        changes.push({type: 'delete', externalResourceId: r.externalResourceId});
        continue;
      }
      if (!lastTs || !r.sourceModifiedAt || r.sourceModifiedAt > lastTs) {
        changes.push({type: 'upsert', externalResourceId: r.externalResourceId, resource: r});
      }
      if (r.sourceModifiedAt && (!maxTs || r.sourceModifiedAt > maxTs)) {
        maxTs = r.sourceModifiedAt;
      }
    }

    return {
      changes,
      nextCheckpoint: maxTs
        ? {scopeKey: 'default', cursorValue: maxTs, changeToken: null, metadata: {}}
        : checkpoint
          ? {scopeKey: checkpoint.scopeKey, cursorValue: checkpoint.cursorValue, changeToken: checkpoint.changeToken, metadata: checkpoint.metadata}
          : null,
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'Notion API does not expose per-page user ACLs.',
    };
  }

  async exchangeOAuthCode(input: {
    code: string;
    redirectUri: string;
    config: Record<string, unknown>;
    clientId: string;
    clientSecret: string;
  }) {
    const basic = Buffer.from(`${input.clientId}:${input.clientSecret}`, 'utf8').toString('base64');
    return exchangeOAuthFormToken({
      tokenUrl: `${this.apiBase()}/oauth/token`,
      body: {grant_type: 'authorization_code', code: input.code, redirect_uri: input.redirectUri},
      extraHeaders: {Authorization: `Basic ${basic}`},
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
      provider: 'Notion',
    });
  }
}
