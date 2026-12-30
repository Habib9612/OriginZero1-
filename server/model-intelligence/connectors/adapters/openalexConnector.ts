/**
 * OriginZero Model Intelligence — OpenAlex API Connector Adapter.
 * Official API: https://api.openalex.org (JSON, polite-pool mailto parameter)
 * License: CC0-1.0 (CC0 metadata)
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
import {buildSafeFilename, checkHttpOk, sanitizeBaseUrl} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://api.openalex.org';
const ALLOWED_HOSTS = ['api.openalex.org'];
export const OPENALEX_LICENSE = 'CC0-1.0';

function shortOpenAlexId(rawId: string): string {
  const m = /openalex\.org\/(W\d+|[A-Z]\d+)/i.exec(rawId);
  return m?.[1] ?? rawId;
}

export class OpenAlexConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.openalex ?? '', DEFAULT_API_BASE);
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'openalex',
      provider: 'openalex',
      category: 'research',
      displayName: 'OpenAlex',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      license: OPENALEX_LICENSE,
      featureFlag: 'ORIGINZERO_CONNECTOR_OPENALEX_ENABLED',
      description:
        'Ingests scholarly works, citations, and metadata from OpenAlex polite pool (api.openalex.org) with CC0 metadata licensing and updated_date incremental cursors.',
      authTypes: ['none', 'api_token'],
      defaultAuthType: 'none',
      supportedResourceTypes: ['scholarly_work'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'OpenAlex metadata is open under CC0-1.0.',
      rateLimitInfo: {
        requestsPerMinute: 600,
        maxConcurrency: 4,
        requestsPerSecond: 10,
      },
      requiredConfigFields: [
        {
          key: 'mailto',
          label: 'Polite-Pool Contact Email',
          type: 'text',
          required: true,
          placeholder: 'research@example.com',
        },
        {
          key: 'query',
          label: 'Search Query (optional)',
          type: 'text',
          required: false,
          placeholder: 'retrieval augmented generation',
        },
        {
          key: 'filter',
          label: 'OpenAlex Filter Expression (optional)',
          type: 'text',
          required: false,
          placeholder: 'concepts.id:C41008148',
        },
      ],
      supportedWebhookEvents: [],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'none' && authType !== 'api_token') {
      return {valid: false, error: 'OpenAlex supports "none" or "api_token" auth.'};
    }
    const mailto = typeof config.mailto === 'string' ? config.mailto.trim() : '';
    if (!mailto || !mailto.includes('@')) {
      return {valid: false, error: 'A valid contact email (mailto) is required for OpenAlex polite pool.'};
    }
    return {valid: true};
  }

  private buildWorksUrl(
    ctx: ConnectorRuntimeContext,
    options?: {limit?: number; cursor?: string | null; fromUpdatedDate?: string | null}
  ): string {
    const url = new URL(`${this.apiBase()}/works`);
    url.searchParams.set('mailto', String(ctx.config.mailto ?? '').trim());
    const perPage = Math.max(1, Math.min(200, options?.limit ?? 25));
    url.searchParams.set('per-page', String(perPage));
    const query = typeof ctx.config.query === 'string' ? ctx.config.query.trim() : '';
    if (query) url.searchParams.set('search', query);

    const filters: string[] = [];
    const cfgFilter = typeof ctx.config.filter === 'string' ? ctx.config.filter.trim() : '';
    if (cfgFilter) filters.push(cfgFilter);
    if (options?.fromUpdatedDate) {
      filters.push(`from_updated_date:${options.fromUpdatedDate}`);
    }
    if (filters.length > 0) {
      url.searchParams.set('filter', filters.join(','));
    }
    url.searchParams.set('sort', 'updated_date:desc');
    if (options?.cursor) {
      url.searchParams.set('cursor', options.cursor);
    }
    const apiKey = ctx.secret.apiToken?.trim() || ctx.secret.accessToken?.trim();
    if (apiKey) {
      url.searchParams.set('api_key', apiKey);
    }
    return url.toString();
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: this.buildWorksUrl(ctx, {limit: 1}),
      headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `OpenAlex returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {count: data?.meta?.count ?? 0},
    };
  }

  private mapWork(work: any): DiscoveredResource | null {
    if (!work?.id) return null;
    const workId = shortOpenAlexId(String(work.id));
    const title = String(work.title ?? work.display_name ?? workId);
    const authors = Array.isArray(work.authorships)
      ? work.authorships
          .map((a: any) => String(a?.author?.display_name ?? '').trim())
          .filter(Boolean)
      : [];
    const updatedDate = work.updated_date ? String(work.updated_date) : null;
    return {
      externalResourceId: workId,
      resourceType: 'scholarly_work',
      name: title,
      sourceUrl: String(work.doi ?? work.id),
      sourceOwner: authors[0] ?? null,
      sourceModifiedAt: updatedDate,
      etag: `${workId}:${updatedDate ?? ''}`,
      mimeType: 'text/markdown',
      byteSize: null,
      metadata: {
        license: OPENALEX_LICENSE,
        openalexId: String(work.id),
        doi: work.doi ?? null,
        publicationYear: work.publication_year ?? null,
        updatedDate,
        authors,
        work,
      },
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const res = await safeConnectorFetch({
      url: this.buildWorksUrl(ctx, options),
      headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'OpenAlex');
    const data = res.json<any>();
    const results = Array.isArray(data?.results) ? data.results : [];
    const resources = results
      .map((w: any) => this.mapWork(w))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);
    return {
      resources,
      nextCursor: data?.meta?.next_cursor ? String(data.meta.next_cursor) : null,
    };
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(
    ctx: ConnectorRuntimeContext,
    externalResourceId: string,
    hint?: DiscoveredResource
  ): Promise<FetchedResource> {
    let work = hint?.metadata?.work as Record<string, any> | undefined;
    if (!work) {
      const url = new URL(`${this.apiBase()}/works/${encodeURIComponent(externalResourceId)}`);
      url.searchParams.set('mailto', String(ctx.config.mailto ?? '').trim());
      const apiKey = ctx.secret.apiToken?.trim() || ctx.secret.accessToken?.trim();
      if (apiKey) url.searchParams.set('api_key', apiKey);
      const res = await safeConnectorFetch({
        url: url.toString(),
        headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(res.status, 'OpenAlex');
      work = res.json<Record<string, any>>();
    }

    const title = String(work?.title ?? work?.display_name ?? hint?.name ?? externalResourceId);
    const updatedDate = work?.updated_date ? String(work.updated_date) : hint?.sourceModifiedAt ?? null;
    const authors = Array.isArray(work?.authorships)
      ? work.authorships.map((a: any) => a?.author?.display_name).filter(Boolean).join(', ')
      : hint?.sourceOwner ?? 'Unknown';
    const md = [
      `# ${title}`,
      '',
      `- **OpenAlex ID:** ${String(work?.id ?? externalResourceId)}`,
      `- **DOI:** ${String(work?.doi ?? 'N/A')}`,
      `- **Year:** ${String(work?.publication_year ?? 'N/A')}`,
      `- **Authors:** ${authors}`,
      `- **Updated Date:** ${updatedDate ?? ''}`,
      `- **License:** ${OPENALEX_LICENSE}`,
      '',
      `Citation count: ${Number(work?.cited_by_count ?? 0)}`,
      '',
    ].join('\n');

    return {
      externalResourceId,
      resourceType: 'scholarly_work',
      filename: buildSafeFilename(`openalex_${externalResourceId}`, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl: String(work?.doi ?? work?.id ?? hint?.sourceUrl ?? ''),
      sourceOwner: hint?.sourceOwner ?? null,
      sourceModifiedAt: updatedDate,
      etag: `${externalResourceId}:${updatedDate ?? ''}`,
      metadata: {
        license: OPENALEX_LICENSE,
        openalexId: String(work?.id ?? externalResourceId),
        doi: work?.doi ?? null,
        updatedDate,
      },
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const prevUpdatedDate = checkpoint?.cursorValue ?? null;
    const url = this.buildWorksUrl(ctx, {
      limit: ctx.maxResourcesPerSync ?? 50,
      fromUpdatedDate: prevUpdatedDate,
    });
    const res = await safeConnectorFetch({
      url,
      headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'OpenAlex');
    const data = res.json<any>();
    const results = Array.isArray(data?.results) ? data.results : [];
    const resources: DiscoveredResource[] = results
      .map((w: any) => this.mapWork(w))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);

    const newResources = prevUpdatedDate
      ? resources.filter((r) => String(r.metadata?.updatedDate ?? r.sourceModifiedAt ?? '') > prevUpdatedDate)
      : resources;

    let newestUpdatedDate = prevUpdatedDate;
    for (const r of resources) {
      const u = String(r.metadata?.updatedDate ?? r.sourceModifiedAt ?? '');
      if (u && (!newestUpdatedDate || u > newestUpdatedDate)) {
        newestUpdatedDate = u;
      }
    }

    const changes: ResourceChangeEvent[] = newResources.map((r: DiscoveredResource) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));

    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: newestUpdatedDate,
        changeToken: newestUpdatedDate,
        metadata: {changes: changes.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'OpenAlex scholarly metadata is open under CC0-1.0.',
    };
  }
}
