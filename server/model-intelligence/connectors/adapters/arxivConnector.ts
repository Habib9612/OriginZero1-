/**
 * OriginZero Model Intelligence — arXiv Atom API Connector Adapter.
 * Official API: https://export.arxiv.org/api/query (Atom 1.0 XML)
 * Rate Limit Policy: 1 request per 3 seconds, single connection.
 * License: arXiv non-exclusive distribution.
 */
import {XMLParser} from 'fast-xml-parser';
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

const DEFAULT_API_BASE = 'https://export.arxiv.org/api/query';
const ALLOWED_HOSTS = ['export.arxiv.org', 'arxiv.org'];
export const ARXIV_LICENSE = 'arXiv non-exclusive distribution';

const atomParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function cleanText(val: unknown): string {
  return String(val ?? '').replace(/\s+/g, ' ').trim();
}

function extractArxivId(rawId: string): string {
  const cleaned = rawId.trim();
  const m = /arxiv\.org\/abs\/([^?#]+)/i.exec(cleaned);
  return m?.[1] ?? cleaned;
}

export class ArxivConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;
  private readonly minIntervalMs: number;
  private lastRequestAtMs = 0;

  constructor(options?: {guardOptions?: ConnectorGuardOptions; minIntervalMs?: number}) {
    this.guardOptions = options?.guardOptions;
    this.minIntervalMs =
      options?.minIntervalMs ?? (options?.guardOptions?.allowLoopbackForTests ? 0 : 3000);
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.arxiv ?? '', DEFAULT_API_BASE);
  }

  private async throttleIfNeeded(signal?: AbortSignal): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const elapsed = Date.now() - this.lastRequestAtMs;
    const waitMs = this.minIntervalMs - elapsed;
    if (waitMs > 0) {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('Request cancelled'));
          return;
        }
        const t = setTimeout(resolve, waitMs);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            reject(new Error('Request cancelled'));
          },
          {once: true}
        );
      });
    }
    this.lastRequestAtMs = Date.now();
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'arxiv',
      provider: 'arxiv',
      category: 'research',
      displayName: 'arXiv',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: false,
      license: ARXIV_LICENSE,
      featureFlag: 'ORIGINZERO_CONNECTOR_ARXIV_ENABLED',
      description:
        'Ingests scholarly preprints and abstracts via the official arXiv Atom API (export.arxiv.org) with 1 req/3s throttling.',
      authTypes: ['none'],
      defaultAuthType: 'none',
      supportedResourceTypes: ['research_paper'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Public scholarly preprint metadata under arXiv non-exclusive distribution.',
      rateLimitInfo: {
        requestsPerMinute: 20,
        maxConcurrency: 1,
        requestsPerSecond: 0.33,
      },
      requiredConfigFields: [
        {
          key: 'category',
          label: 'arXiv Category (e.g. cs.AI, cs.CL)',
          type: 'text',
          required: false,
          placeholder: 'cs.AI',
        },
        {
          key: 'searchQuery',
          label: 'Custom Search Query (optional)',
          type: 'text',
          required: false,
          placeholder: 'cat:cs.AI AND all:transformer',
        },
        {
          key: 'maxResults',
          label: 'Max Results per Sync',
          type: 'number',
          required: false,
          placeholder: '25',
        },
      ],
      supportedWebhookEvents: [],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'none') {
      return {valid: false, error: 'arXiv public API uses authType "none".'};
    }
    if (config.maxResults !== undefined) {
      const n = Number(config.maxResults);
      if (!Number.isFinite(n) || n <= 0 || n > 200) {
        return {valid: false, error: 'maxResults must be between 1 and 200.'};
      }
    }
    const category = typeof config.category === 'string' ? config.category.trim() : '';
    const searchQuery = typeof config.searchQuery === 'string' ? config.searchQuery.trim() : '';
    if (!category && !searchQuery) {
      return {valid: false, error: 'Provide either an arXiv category (e.g. cs.AI) or searchQuery.'};
    }
    return {valid: true};
  }

  private buildQueryString(ctx: ConnectorRuntimeContext, start = 0, limit = 25): string {
    const custom = typeof ctx.config.searchQuery === 'string' ? ctx.config.searchQuery.trim() : '';
    const cat = typeof ctx.config.category === 'string' ? ctx.config.category.trim() : 'cs.AI';
    const q = custom || `cat:${cat}`;
    const maxResults = Math.max(1, Math.min(200, Number(ctx.config.maxResults ?? limit) || limit));
    const params = new URLSearchParams({
      search_query: q,
      sortBy: 'submittedDate',
      sortOrder: 'descending',
      start: String(Math.max(0, start)),
      max_results: String(maxResults),
    });
    return `${this.apiBase()}?${params.toString()}`;
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    await this.throttleIfNeeded(ctx.signal);
    const res = await safeConnectorFetch({
      url: this.buildQueryString(ctx, 0, 1),
      headers: {Accept: 'application/atom+xml, application/xml', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `arXiv API returned HTTP ${res.status}.`};
    }
    const parsed = atomParser.parse(res.text());
    const hasFeed = Boolean(parsed?.feed);
    return {
      ok: hasFeed,
      latencyMs: Date.now() - start,
      details: {feedTitle: cleanText(parsed?.feed?.title ?? 'arXiv Query')},
      ...(hasFeed ? {} : {error: 'Invalid Atom XML feed returned by arXiv.'}),
    };
  }

  private parseFeedEntries(xmlText: string): DiscoveredResource[] {
    const parsed = atomParser.parse(xmlText);
    const entries = asArray<any>(parsed?.feed?.entry);
    const resources: DiscoveredResource[] = [];

    for (const entry of entries) {
      const rawId = cleanText(entry?.id);
      if (!rawId) continue;
      const arxivId = extractArxivId(rawId);
      const title = cleanText(entry?.title) || arxivId;
      const summary = cleanText(entry?.summary);
      const published = cleanText(entry?.published) || null;
      const updated = cleanText(entry?.updated) || published;
      const authors = asArray<any>(entry?.author)
        .map((a) => cleanText(a?.name))
        .filter(Boolean);
      const categories = asArray<any>(entry?.category)
        .map((c) => cleanText(c?.['@_term'] ?? c))
        .filter(Boolean);
      const links = asArray<any>(entry?.link);
      const pdfLink =
        links.find((l) => String(l?.['@_title'] ?? '').toLowerCase() === 'pdf')?.['@_href'] ?? null;

      resources.push({
        externalResourceId: arxivId,
        resourceType: 'research_paper',
        name: title,
        sourceUrl: rawId,
        sourceOwner: authors.join(', ') || null,
        sourceModifiedAt: updated,
        etag: `${arxivId}:${updated ?? ''}`,
        mimeType: 'text/markdown',
        byteSize: null,
        metadata: {
          license: ARXIV_LICENSE,
          arxivId,
          published,
          updated,
          authors,
          categories,
          summary,
          pdfUrl: pdfLink ? String(pdfLink) : null,
        },
      });
    }
    return resources;
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const start = options?.cursor ? Number(options.cursor) || 0 : 0;
    const limit = Math.max(1, Math.min(100, options?.limit ?? 25));
    await this.throttleIfNeeded(ctx.signal);
    const res = await safeConnectorFetch({
      url: this.buildQueryString(ctx, start, limit),
      headers: {Accept: 'application/atom+xml, application/xml', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'arXiv');
    const resources = this.parseFeedEntries(res.text());
    const nextCursor = resources.length >= limit ? String(start + resources.length) : null;
    return {resources, nextCursor};
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(
    ctx: ConnectorRuntimeContext,
    externalResourceId: string,
    hint?: DiscoveredResource
  ): Promise<FetchedResource> {
    let meta = hint?.metadata;
    let title = hint?.name ?? externalResourceId;
    let sourceUrl = hint?.sourceUrl ?? `https://arxiv.org/abs/${externalResourceId}`;
    let sourceOwner = hint?.sourceOwner ?? null;
    let sourceModifiedAt = hint?.sourceModifiedAt ?? null;
    let etag = hint?.etag ?? null;

    if (!meta?.summary) {
      await this.throttleIfNeeded(ctx.signal);
      const url = `${this.apiBase()}?id_list=${encodeURIComponent(externalResourceId)}`;
      const res = await safeConnectorFetch({
        url,
        headers: {Accept: 'application/atom+xml, application/xml', 'User-Agent': 'OriginZero-Connector/1.0'},
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(res.status, 'arXiv');
      const items = this.parseFeedEntries(res.text());
      if (items[0]) {
        meta = items[0].metadata;
        title = items[0].name;
        sourceUrl = items[0].sourceUrl ?? sourceUrl;
        sourceOwner = items[0].sourceOwner;
        sourceModifiedAt = items[0].sourceModifiedAt;
        etag = items[0].etag;
      }
    }

    const authors = Array.isArray(meta?.authors) ? meta.authors.join(', ') : sourceOwner ?? 'Unknown';
    const categories = Array.isArray(meta?.categories) ? meta.categories.join(', ') : '';
    const md = [
      `# ${title}`,
      '',
      `- **arXiv ID:** ${externalResourceId}`,
      `- **Authors:** ${authors}`,
      `- **Published:** ${String(meta?.published ?? '')}`,
      `- **Updated:** ${String(meta?.updated ?? sourceModifiedAt ?? '')}`,
      categories ? `- **Categories:** ${categories}` : '',
      `- **License:** ${ARXIV_LICENSE}`,
      `- **URL:** ${sourceUrl}`,
      '',
      '## Abstract',
      '',
      String(meta?.summary ?? ''),
      '',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      externalResourceId,
      resourceType: 'research_paper',
      filename: buildSafeFilename(`arxiv_${externalResourceId}`, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl,
      sourceOwner,
      sourceModifiedAt,
      etag,
      metadata: {
        ...(meta ?? {}),
        license: ARXIV_LICENSE,
      },
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const lastPublished = checkpoint?.cursorValue ?? null;
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 50});
    const newEntries = lastPublished
      ? discovered.resources.filter((r) => {
          const pub = String(r.metadata?.published ?? r.sourceModifiedAt ?? '');
          return pub > lastPublished;
        })
      : discovered.resources;

    let newestPublished = lastPublished;
    for (const r of discovered.resources) {
      const pub = String(r.metadata?.published ?? r.sourceModifiedAt ?? '');
      if (pub && (!newestPublished || pub > newestPublished)) {
        newestPublished = pub;
      }
    }

    const changes: ResourceChangeEvent[] = newEntries.map((r) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));

    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: newestPublished,
        changeToken: newestPublished,
        metadata: {discovered: discovered.resources.length, changes: changes.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'arXiv preprints are public under arXiv non-exclusive distribution.',
    };
  }
}
