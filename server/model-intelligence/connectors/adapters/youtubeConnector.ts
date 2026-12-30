/**
 * OriginZero Model Intelligence — YouTube Data API v3 Connector Adapter.
 * Official API ONLY: https://www.googleapis.com/youtube/v3
 * Captions & video metadata ONLY via official API endpoints.
 * Strictly NO transcript scraping, NO HTML scraping, and NO yt-dlp.
 * License: youtube-api-terms
 */
import {safeConnectorFetch, type ConnectorGuardOptions} from '../connectorGuard.ts';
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
import {buildAuthHeaders, buildSafeFilename, checkHttpOk, sanitizeBaseUrl} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://www.googleapis.com/youtube/v3';
const ALLOWED_HOSTS = ['www.googleapis.com'];
export const YOUTUBE_LICENSE = 'youtube-api-terms';

export class YouTubeConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.youtube ?? '', DEFAULT_API_BASE);
  }

  private buildApiRequest(
    ctx: ConnectorRuntimeContext,
    endpointPath: string,
    query: Record<string, string | undefined>
  ): {url: string; headers: Record<string, string>} {
    const url = new URL(`${this.apiBase()}${endpointPath}`);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, v);
    }
    const headers = buildAuthHeaders(ctx.secret, {'User-Agent': 'OriginZero-Connector/1.0'});
    const apiKey = ctx.secret.apiToken?.trim();
    if (apiKey && !ctx.secret.accessToken?.trim()) {
      delete headers.Authorization;
      url.searchParams.set('key', apiKey);
    }
    if (!apiKey && !ctx.secret.accessToken?.trim()) {
      throw new ConnectorError(
        'YouTube Data API v3 requires an API key (apiToken) or OAuth2 accessToken from the credential vault.',
        401,
        'CONNECTOR_AUTH_MISSING',
        false
      );
    }
    return {url: url.toString(), headers};
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'youtube',
      provider: 'youtube',
      category: 'media',
      displayName: 'YouTube Data API v3',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      license: YOUTUBE_LICENSE,
      featureFlag: 'ORIGINZERO_CONNECTOR_YOUTUBE_ENABLED',
      description:
        'Ingests video and captions track metadata strictly through the official YouTube Data API v3 (googleapis.com/youtube/v3) using vault API keys. No HTML or transcript scraping.',
      authTypes: ['api_token', 'oauth2'],
      defaultAuthType: 'api_token',
      oauthScopes: ['https://www.googleapis.com/auth/youtube.readonly'],
      supportedResourceTypes: ['video_metadata'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Governed by YouTube Data API v3 quota and youtube-api-terms.',
      rateLimitInfo: {
        requestsPerMinute: 120,
        maxConcurrency: 3,
        requestsPerSecond: 2,
      },
      requiredConfigFields: [
        {
          key: 'channelId',
          label: 'Channel ID (optional)',
          type: 'text',
          required: false,
          placeholder: 'UC_x5XG1OV2P6uZZ5FSM9Ttw',
        },
        {
          key: 'playlistId',
          label: 'Playlist ID (optional)',
          type: 'text',
          required: false,
          placeholder: 'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf',
        },
        {
          key: 'videoIds',
          label: 'Comma-Separated Video IDs (optional)',
          type: 'text',
          required: false,
          placeholder: 'dQw4w9WgXcQ',
        },
        {
          key: 'includeCaptionsMetadata',
          label: 'Include Captions Track Metadata',
          type: 'boolean',
          required: false,
        },
      ],
      supportedWebhookEvents: [],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'api_token' && authType !== 'oauth2') {
      return {valid: false, error: 'YouTube Data API v3 supports "api_token" or "oauth2".'};
    }
    const channelId = typeof config.channelId === 'string' ? config.channelId.trim() : '';
    const playlistId = typeof config.playlistId === 'string' ? config.playlistId.trim() : '';
    const videoIds = typeof config.videoIds === 'string' ? config.videoIds.trim() : '';
    if (!channelId && !playlistId && !videoIds) {
      return {
        valid: false,
        error: 'Provide at least one of channelId, playlistId, or videoIds.',
      };
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const channelId = typeof ctx.config.channelId === 'string' ? ctx.config.channelId.trim() : '';
    const playlistId = typeof ctx.config.playlistId === 'string' ? ctx.config.playlistId.trim() : '';
    const videoIds = typeof ctx.config.videoIds === 'string' ? ctx.config.videoIds.trim() : '';

    const reqInfo = channelId
      ? this.buildApiRequest(ctx, '/channels', {part: 'snippet', id: channelId})
      : playlistId
        ? this.buildApiRequest(ctx, '/playlistItems', {part: 'snippet', playlistId, maxResults: '1'})
        : this.buildApiRequest(ctx, '/videos', {part: 'snippet', id: videoIds});

    const res = await safeConnectorFetch({
      url: reqInfo.url,
      headers: reqInfo.headers,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `YouTube Data API v3 returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {itemsFound: Array.isArray(data?.items) ? data.items.length : 0},
    };
  }

  private mapVideoItem(item: any): DiscoveredResource | null {
    const videoId =
      typeof item?.id === 'string'
        ? item.id
        : item?.id?.videoId ?? item?.contentDetails?.videoId ?? item?.snippet?.resourceId?.videoId ?? null;
    if (!videoId) return null;
    const snippet = item?.snippet ?? {};
    const publishedAt = snippet.publishedAt ? String(snippet.publishedAt) : null;
    return {
      externalResourceId: `video:${String(videoId)}`,
      resourceType: 'video_metadata',
      name: String(snippet.title ?? `YouTube Video ${videoId}`),
      sourceUrl: `https://www.youtube.com/watch?v=${String(videoId)}`,
      sourceOwner: snippet.channelTitle ? String(snippet.channelTitle) : null,
      sourceModifiedAt: publishedAt,
      etag: item?.etag ? String(item.etag) : `${videoId}:${publishedAt ?? ''}`,
      mimeType: 'text/markdown',
      byteSize: null,
      metadata: {
        license: YOUTUBE_LICENSE,
        videoId: String(videoId),
        channelId: snippet.channelId ?? null,
        publishedAt,
        snippet,
        statistics: item?.statistics ?? null,
      },
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const limit = Math.max(1, Math.min(50, options?.limit ?? 25));
    const playlistId = typeof ctx.config.playlistId === 'string' ? ctx.config.playlistId.trim() : '';
    const channelId = typeof ctx.config.channelId === 'string' ? ctx.config.channelId.trim() : '';
    const videoIds = typeof ctx.config.videoIds === 'string' ? ctx.config.videoIds.trim() : '';

    let reqInfo: {url: string; headers: Record<string, string>};
    if (playlistId) {
      reqInfo = this.buildApiRequest(ctx, '/playlistItems', {
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: String(limit),
        pageToken: options?.cursor ?? undefined,
      });
    } else if (channelId) {
      reqInfo = this.buildApiRequest(ctx, '/search', {
        part: 'snippet',
        channelId,
        type: 'video',
        order: 'date',
        maxResults: String(limit),
        pageToken: options?.cursor ?? undefined,
      });
    } else {
      reqInfo = this.buildApiRequest(ctx, '/videos', {
        part: 'snippet,contentDetails,statistics',
        id: videoIds,
      });
    }

    const res = await safeConnectorFetch({
      url: reqInfo.url,
      headers: reqInfo.headers,
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'YouTube Data API v3');
    const data = res.json<any>();
    const items = Array.isArray(data?.items) ? data.items : [];
    const resources = items
      .map((item: any) => this.mapVideoItem(item))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);

    return {
      resources,
      nextCursor: data?.nextPageToken ? String(data.nextPageToken) : null,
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
    const videoId = externalResourceId.replace(/^video:/, '');
    const vReq = this.buildApiRequest(ctx, '/videos', {
      part: 'snippet,contentDetails,statistics',
      id: videoId,
    });
    const vRes = await safeConnectorFetch({
      url: vReq.url,
      headers: vReq.headers,
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(vRes.status, 'YouTube Data API v3');
    const videoItem = vRes.json<any>()?.items?.[0];
    const snippet = videoItem?.snippet ?? (hint?.metadata?.snippet as any) ?? {};
    const statistics = videoItem?.statistics ?? (hint?.metadata?.statistics as any) ?? {};

    let captionsTracks: any[] = [];
    if (ctx.config.includeCaptionsMetadata !== false) {
      const cReq = this.buildApiRequest(ctx, '/captions', {
        part: 'snippet',
        videoId,
      });
      const cRes = await safeConnectorFetch({
        url: cReq.url,
        headers: cReq.headers,
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (cRes.ok) {
        captionsTracks = cRes.json<any>()?.items ?? [];
      }
    }

    const title = String(snippet.title ?? hint?.name ?? videoId);
    const publishedAt = snippet.publishedAt ? String(snippet.publishedAt) : hint?.sourceModifiedAt ?? null;
    const captionLines = captionsTracks.map(
      (c) =>
        `- Track ${c.id}: language=${c.snippet?.language ?? 'unknown'}, kind=${c.snippet?.trackKind ?? 'standard'}, name=${c.snippet?.name ?? ''}`
    );

    const md = [
      `# ${title}`,
      '',
      `- **Video ID:** ${videoId}`,
      `- **Channel:** ${String(snippet.channelTitle ?? hint?.sourceOwner ?? 'Unknown')}`,
      `- **Published At:** ${publishedAt ?? ''}`,
      `- **License:** ${YOUTUBE_LICENSE}`,
      `- **Views:** ${String(statistics.viewCount ?? 'N/A')}`,
      `- **URL:** https://www.youtube.com/watch?v=${videoId}`,
      '',
      '## Description',
      '',
      String(snippet.description ?? ''),
      '',
      '## Official Captions Tracks (YouTube Data API v3)',
      '',
      ...(captionLines.length > 0 ? captionLines : ['- No caption tracks reported via API.']),
      '',
    ].join('\n');

    return {
      externalResourceId,
      resourceType: 'video_metadata',
      filename: buildSafeFilename(`youtube_${videoId}`, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
      sourceOwner: snippet.channelTitle ? String(snippet.channelTitle) : hint?.sourceOwner ?? null,
      sourceModifiedAt: publishedAt,
      etag: videoItem?.etag ? String(videoItem.etag) : hint?.etag ?? null,
      metadata: {
        license: YOUTUBE_LICENSE,
        videoId,
        channelId: snippet.channelId ?? null,
        publishedAt,
        captionsTrackCount: captionsTracks.length,
        captionsTracks,
      },
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const prevPublishedAt = checkpoint?.cursorValue ?? null;
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 50});
    const newResources = prevPublishedAt
      ? discovered.resources.filter((r: DiscoveredResource) => {
          const pub = String(r.metadata?.publishedAt ?? r.sourceModifiedAt ?? '');
          return pub > prevPublishedAt;
        })
      : discovered.resources;

    let newestPublished = prevPublishedAt;
    for (const r of discovered.resources) {
      const pub = String(r.metadata?.publishedAt ?? r.sourceModifiedAt ?? '');
      if (pub && (!newestPublished || pub > newestPublished)) {
        newestPublished = pub;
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
      note: 'YouTube Data API v3 access is governed by youtube-api-terms.',
    };
  }
}
