/**
 * OriginZero Model Intelligence — Generic Configurable REST API Connector Adapter.
 *
 * Supports bearer / API token / basic / none authentication, cursor/page/offset pagination,
 * JSON field mapping, strict SSRF + DNS pinning + redirect blocking, and HMAC webhooks.
 */
import crypto from 'node:crypto';
import {
  safeConnectorFetch,
  validateConnectorUrl,
  verifyHmacSha256Signature,
  type ConnectorGuardOptions,
} from '../connectorGuard.ts';
import {
  ConnectorError,
  type ConnectorAuthType,
  type ConnectorCheckpoint,
  type ConnectorManifest,
  type ConnectorRuntimeContext,
  type DiscoveredResource,
  type FetchedResource,
  type OriginZeroConnector,
  type ResourceChangeEvent,
} from '../types.ts';
import {
  buildAuthHeaders,
  buildSafeFilename,
  checkHttpOk,
  formatJsonBytes,
  mimeForExtension,
} from './baseHttp.ts';

function readPath(obj: any, dotPath: string): any {
  if (!dotPath) return obj;
  let cur = obj;
  for (const part of dotPath.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

export class GenericRestConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'generic_rest',
      provider: 'generic_rest',
      category: 'business_systems',
      displayName: 'Generic REST API',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Connect any HTTPS REST API with configurable field mapping, cursor/page/offset pagination, strict SSRF protection, and HMAC webhooks.',
      authTypes: ['api_token', 'bearer', 'basic', 'none'],
      defaultAuthType: 'bearer',
      supportedResourceTypes: ['api_record', 'file'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Generic REST sources do not have a standardized ACL contract; use OriginZero Space-level governance.',
      rateLimitInfo: {requestsPerMinute: 120, maxConcurrency: 4},
      requiredConfigFields: [
        {key: 'baseUrl', label: 'Base HTTPS URL', type: 'url', required: true, placeholder: 'https://api.example.com/v1'},
        {key: 'listPath', label: 'List Endpoint Path', type: 'text', required: true, placeholder: '/documents'},
        {key: 'itemsField', label: 'Items JSON Path', type: 'text', required: false, placeholder: 'items'},
        {key: 'idField', label: 'ID Field', type: 'text', required: false, placeholder: 'id'},
        {key: 'titleField', label: 'Title/Name Field', type: 'text', required: false, placeholder: 'title'},
        {key: 'modifiedField', label: 'Modified Timestamp Field', type: 'text', required: false, placeholder: 'updated_at'},
        {key: 'contentField', label: 'Inline Content Field (optional)', type: 'text', required: false, placeholder: 'content'},
        {key: 'paginationType', label: 'Pagination Mode', type: 'select', required: false, options: ['cursor', 'page', 'offset', 'none']},
        {key: 'nextCursorField', label: 'Next Cursor JSON Path', type: 'text', required: false, placeholder: 'next_cursor'},
      ],
      supportedWebhookEvents: ['resource.updated', 'resource.created', 'resource.deleted'],
    };
  }

  private resolveUrl(ctx: ConnectorRuntimeContext, pathOrUrl: string): string {
    const base = String(ctx.config.baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!base) throw new ConnectorError('Generic REST baseUrl is required.', 400, 'INVALID_URL');
    if (/^https?:\/\//i.test(pathOrUrl)) {
      const baseParsed = new URL(base);
      const targetParsed = new URL(pathOrUrl);
      if (targetParsed.origin !== baseParsed.origin) {
        throw new ConnectorError('Cross-origin URLs are blocked for Generic REST connectors.', 403, 'SSRF_BLOCKED');
      }
      return targetParsed.toString();
    }
    const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    return `${base}${cleanPath}`;
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (!['api_token', 'bearer', 'basic', 'none'].includes(authType)) {
      return {valid: false, error: 'Unsupported auth type for Generic REST connector.'};
    }
    const baseUrl = String(config.baseUrl ?? '').trim();
    if (!baseUrl) return {valid: false, error: 'baseUrl is required.'};
    let parsed: URL;
    try {
      parsed = new URL(baseUrl);
    } catch {
      return {valid: false, error: 'baseUrl must be a valid URL.'};
    }
    const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1';
    if (parsed.protocol !== 'https:' && !(isLoopback && this.guardOptions?.allowLoopbackForTests)) {
      return {valid: false, error: 'Generic REST baseUrl must use https://.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const listPath = String(ctx.config.listPath ?? '/');
    const targetUrl = this.resolveUrl(ctx, listPath);
    await validateConnectorUrl(targetUrl, {
      allowLoopbackForTests: this.guardOptions?.allowLoopbackForTests,
      dnsLookup: this.guardOptions?.dnsLookup,
    });
    const res = await safeConnectorFetch({
      url: targetUrl,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `REST endpoint returned HTTP ${res.status}.`};
    }
    return {ok: true, latencyMs: Date.now() - start, details: {status: res.status}};
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const listPath = String(ctx.config.listPath ?? '/');
    const paginationType = String(ctx.config.paginationType ?? 'cursor');
    const url = new URL(this.resolveUrl(ctx, listPath));
    if (options?.limit) url.searchParams.set('limit', String(Math.max(1, Math.min(200, options.limit))));
    if (options?.cursor) {
      if (paginationType === 'page') url.searchParams.set('page', options.cursor);
      else if (paginationType === 'offset') url.searchParams.set('offset', options.cursor);
      else if (paginationType === 'cursor') url.searchParams.set('cursor', options.cursor);
    }

    const res = await safeConnectorFetch({
      url: url.toString(),
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Generic REST');
    const data = res.json<any>();
    const itemsField = String(ctx.config.itemsField ?? '').trim();
    const rawItems = itemsField ? readPath(data, itemsField) : Array.isArray(data) ? data : data.items ?? data.results ?? data.data ?? [];
    const idField = String(ctx.config.idField ?? 'id');
    const titleField = String(ctx.config.titleField ?? 'title');
    const modifiedField = String(ctx.config.modifiedField ?? 'updated_at');
    const nextCursorField = String(ctx.config.nextCursorField ?? 'next_cursor');

    const resources: DiscoveredResource[] = (Array.isArray(rawItems) ? rawItems : [])
      .map((item: any): DiscoveredResource | null => {
        const id = readPath(item, idField);
        if (id === undefined || id === null || id === '') return null;
        const mod = readPath(item, modifiedField);
        return {
          externalResourceId: String(id),
          resourceType: 'api_record',
          name: String(readPath(item, titleField) ?? item.name ?? id),
          sourceUrl: item.url ? String(item.url) : null,
          sourceOwner: item.owner ? String(item.owner) : null,
          sourceModifiedAt: mod ? String(mod) : null,
          etag: item.etag ? String(item.etag) : mod ? String(mod) : null,
          mimeType: 'application/json',
          byteSize: null,
          metadata: {rawItem: item},
        };
      })
      .filter((r): r is DiscoveredResource => r !== null);

    const nextCursorVal = readPath(data, nextCursorField);
    return {
      resources,
      nextCursor: nextCursorVal ? String(nextCursorVal) : null,
    };
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    const contentField = String(ctx.config.contentField ?? '').trim();
    const rawItem = hint?.metadata?.rawItem as Record<string, any> | undefined;
    if (contentField && rawItem && readPath(rawItem, contentField) !== undefined) {
      const contentText = String(readPath(rawItem, contentField));
      const filename = buildSafeFilename(hint?.name ?? externalResourceId, 'md');
      return {
        externalResourceId,
        resourceType: hint?.resourceType ?? 'api_record',
        filename,
        mimeType: mimeForExtension(filename),
        content: Buffer.from(contentText, 'utf8'),
        sourceUrl: hint?.sourceUrl ?? null,
        sourceOwner: hint?.sourceOwner ?? null,
        sourceModifiedAt: hint?.sourceModifiedAt ?? null,
        etag: hint?.etag ?? null,
        metadata: {sourceRecordId: externalResourceId},
      };
    }

    const listPath = String(ctx.config.listPath ?? '/').replace(/\/+$/, '');
    const detailUrl = this.resolveUrl(ctx, `${listPath}/${encodeURIComponent(externalResourceId)}`);
    const res = await safeConnectorFetch({
      url: detailUrl,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      guardOptions: this.guardOptions,
    });
    if (res.ok) {
      const contentType = res.headers.get('content-type') ?? 'application/json';
      const isJson = contentType.includes('json');
      const filename = buildSafeFilename(hint?.name ?? externalResourceId, isJson ? 'json' : 'txt');
      return {
        externalResourceId,
        resourceType: isJson ? 'api_record' : 'file',
        filename,
        mimeType: mimeForExtension(filename),
        content: res.buffer,
        sourceUrl: hint?.sourceUrl ?? detailUrl,
        sourceOwner: hint?.sourceOwner ?? null,
        sourceModifiedAt: hint?.sourceModifiedAt ?? null,
        etag: res.headers.get('etag') ?? hint?.etag ?? null,
        metadata: {sourceRecordId: externalResourceId},
      };
    }
    if (rawItem) {
      const filename = buildSafeFilename(hint?.name ?? externalResourceId, 'json');
      return {
        externalResourceId,
        resourceType: 'api_record',
        filename,
        mimeType: 'application/json',
        content: formatJsonBytes(rawItem),
        sourceUrl: hint?.sourceUrl ?? null,
        sourceOwner: hint?.sourceOwner ?? null,
        sourceModifiedAt: hint?.sourceModifiedAt ?? null,
        etag: hint?.etag ?? null,
        metadata: {sourceRecordId: externalResourceId},
      };
    }
    checkHttpOk(res.status, 'Generic REST');
    throw new ConnectorError('Unable to fetch REST resource.', 502, 'FETCH_FAILED');
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const discovered = await this.discoverResources(ctx, {
      limit: ctx.maxResourcesPerSync ?? 100,
      cursor: checkpoint?.cursorValue ?? null,
    });
    const changes: ResourceChangeEvent[] = discovered.resources.map((r) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));
    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: discovered.nextCursor ?? checkpoint?.cursorValue ?? null,
        changeToken: new Date().toISOString(),
        metadata: {count: discovered.resources.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'Generic REST connectors do not expose standardized ACLs.',
    };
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
    const sig = getHeader('x-originzero-signature') ?? getHeader('x-signature-256') ?? '';
    const deliveryId = getHeader('x-delivery-id') ?? crypto.createHash('sha256').update(input.rawBody).digest('hex').slice(0, 24);
    const eventType = getHeader('x-event-type') ?? 'resource.updated';
    const valid = verifyHmacSha256Signature({
      payload: input.rawBody,
      secret: input.webhookSecret,
      providedHex: sig,
      prefix: 'sha256=',
    });
    return {valid, eventType, deliveryId, error: valid ? undefined : 'Invalid webhook signature.'};
  }
}
