/**
 * OriginZero Model Intelligence — Reddit Official OAuth2 API Connector Adapter.
 * Official API: https://oauth.reddit.com (OAuth2 script-app / client flow via vault)
 * License: reddit-api-terms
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
import {buildSafeFilename, checkHttpOk, sanitizeBaseUrl} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://oauth.reddit.com';
const DEFAULT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const ALLOWED_HOSTS = ['oauth.reddit.com', 'www.reddit.com'];
export const REDDIT_LICENSE = 'reddit-api-terms';

export class RedditConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.reddit ?? '', DEFAULT_API_BASE);
  }

  private tokenUrl(): string {
    return this.guardOptions?.apiBaseOverrides?.reddit_oauth ?? DEFAULT_TOKEN_URL;
  }

  private userAgent(ctx: ConnectorRuntimeContext): string {
    const custom = typeof ctx.config.userAgent === 'string' ? ctx.config.userAgent.trim() : '';
    return custom || 'OriginZero-Connector/1.0 (by /u/originzero_app)';
  }

  private async resolveAccessToken(ctx: ConnectorRuntimeContext): Promise<string> {
    const existing = ctx.secret.accessToken?.trim() || ctx.secret.apiToken?.trim();
    const expired =
      ctx.secret.expiresAt && Number.isFinite(Date.parse(ctx.secret.expiresAt))
        ? Date.parse(ctx.secret.expiresAt) - Date.now() < 15_000
        : false;
    if (existing && !expired) {
      return existing;
    }

    const clientId = ctx.secret.clientId?.trim();
    const clientSecret = ctx.secret.clientSecret?.trim();
    if (!clientId || !clientSecret) {
      if (existing) return existing;
      throw new ConnectorError(
        'Reddit OAuth2 requires either accessToken or clientId + clientSecret in the credential vault.',
        401,
        'CONNECTOR_AUTH_MISSING',
        false
      );
    }

    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
    const body =
      ctx.secret.username && ctx.secret.password !== undefined
        ? new URLSearchParams({
            grant_type: 'password',
            username: ctx.secret.username,
            password: ctx.secret.password,
          }).toString()
        : new URLSearchParams({grant_type: 'client_credentials'}).toString();

    const res = await safeConnectorFetch({
      url: this.tokenUrl(),
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': this.userAgent(ctx),
      },
      body,
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Reddit OAuth');
    const data = res.json<Record<string, any>>();
    if (!data.access_token) {
      throw new ConnectorError(
        `Reddit OAuth2 token request did not return access_token: ${String(data.error ?? 'unknown')}`,
        401,
        'OAUTH_EXCHANGE_FAILED',
        false
      );
    }
    return String(data.access_token);
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'reddit',
      provider: 'reddit',
      category: 'community',
      displayName: 'Reddit',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      license: REDDIT_LICENSE,
      featureFlag: 'ORIGINZERO_CONNECTOR_REDDIT_ENABLED',
      description:
        'Connects to subreddits and discussion threads via the official Reddit OAuth2 API (oauth.reddit.com) with vault-managed script-app credentials.',
      authTypes: ['oauth2'],
      defaultAuthType: 'oauth2',
      oauthScopes: ['read'],
      oauthAuthorizeUrl: 'https://www.reddit.com/api/v1/authorize',
      oauthTokenUrl: DEFAULT_TOKEN_URL,
      supportedResourceTypes: ['reddit_post'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Access governed by OAuth2 token scopes and Reddit API terms.',
      rateLimitInfo: {
        requestsPerMinute: 60,
        maxConcurrency: 2,
        requestsPerSecond: 1,
      },
      requiredConfigFields: [
        {
          key: 'subreddit',
          label: 'Subreddit Name',
          type: 'text',
          required: true,
          placeholder: 'MachineLearning',
        },
        {
          key: 'sort',
          label: 'Listing Sort',
          type: 'select',
          required: false,
          options: ['new', 'hot', 'top'],
        },
        {
          key: 'userAgent',
          label: 'Descriptive User-Agent (optional)',
          type: 'text',
          required: false,
          placeholder: 'OriginZero/1.0 by /u/my_app',
        },
      ],
      supportedWebhookEvents: [],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'oauth2') {
      return {valid: false, error: 'Reddit connector requires oauth2 auth.'};
    }
    const sub = typeof config.subreddit === 'string' ? config.subreddit.trim().replace(/^r\//i, '') : '';
    if (!sub || !/^[A-Za-z0-9_]{2,50}$/.test(sub)) {
      return {valid: false, error: 'A valid subreddit name is required (2–50 alphanumeric/underscore chars).'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const token = await this.resolveAccessToken(ctx);
    const subreddit = String(ctx.config.subreddit ?? '').trim().replace(/^r\//i, '');
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/r/${encodeURIComponent(subreddit)}/about.json`,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': this.userAgent(ctx),
      },
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `Reddit API returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {subreddit: data?.data?.display_name ?? subreddit, subscribers: data?.data?.subscribers ?? null},
    };
  }

  private mapPost(post: any, subreddit: string): DiscoveredResource | null {
    if (!post?.id) return null;
    const fullname = String(post.name ?? `t3_${post.id}`);
    const createdUtc = Number(post.created_utc ?? 0);
    const editedUtc = typeof post.edited === 'number' ? post.edited : createdUtc;
    const modifiedIso = createdUtc > 0 ? new Date(createdUtc * 1000).toISOString() : null;
    return {
      externalResourceId: fullname,
      resourceType: 'reddit_post',
      name: String(post.title ?? fullname),
      sourceUrl: post.permalink ? `https://www.reddit.com${String(post.permalink)}` : null,
      sourceOwner: post.author ? String(post.author) : null,
      sourceModifiedAt: modifiedIso,
      etag: `${fullname}:${editedUtc}`,
      mimeType: 'text/markdown',
      byteSize: null,
      metadata: {
        license: REDDIT_LICENSE,
        subreddit,
        fullname,
        postId: String(post.id),
        score: Number(post.score ?? 0),
        numComments: Number(post.num_comments ?? 0),
        createdUtc,
        post,
      },
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const token = await this.resolveAccessToken(ctx);
    const subreddit = String(ctx.config.subreddit ?? '').trim().replace(/^r\//i, '');
    const sort = ['new', 'hot', 'top'].includes(String(ctx.config.sort ?? '')) ? String(ctx.config.sort) : 'new';
    const limit = Math.max(1, Math.min(100, options?.limit ?? 25));

    const url = new URL(`${this.apiBase()}/r/${encodeURIComponent(subreddit)}/${sort}.json`);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('raw_json', '1');
    if (options?.cursor) url.searchParams.set('after', options.cursor);

    const res = await safeConnectorFetch({
      url: url.toString(),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': this.userAgent(ctx),
      },
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Reddit');
    const listing = res.json<any>();
    const children = Array.isArray(listing?.data?.children) ? listing.data.children : [];
    const resources = children
      .map((child: any) => this.mapPost(child?.data ?? child, subreddit))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);

    return {
      resources,
      nextCursor: listing?.data?.after ? String(listing.data.after) : null,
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
    const postId = externalResourceId.replace(/^t3_/, '');
    const subreddit = String(hint?.metadata?.subreddit ?? ctx.config.subreddit ?? '').trim();
    const token = await this.resolveAccessToken(ctx);

    let post = hint?.metadata?.post as any;
    let comments: any[] = [];

    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/comments/${encodeURIComponent(postId)}.json?raw_json=1`,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': this.userAgent(ctx),
      },
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (res.ok) {
      const payload = res.json<any>();
      if (Array.isArray(payload)) {
        post = payload[0]?.data?.children?.[0]?.data ?? post;
        const commentChildren = Array.isArray(payload[1]?.data?.children) ? payload[1].data.children : [];
        comments = commentChildren
          .map((c: any) => c?.data)
          .filter((c: any) => c && typeof c.body === 'string');
      } else if (payload?.data) {
        post = payload.data;
      }
    } else if (!post) {
      checkHttpOk(res.status, 'Reddit');
    }

    const title = String(post?.title ?? hint?.name ?? externalResourceId);
    const createdUtc = Number(post?.created_utc ?? hint?.metadata?.createdUtc ?? 0);
    const modifiedIso = createdUtc > 0 ? new Date(createdUtc * 1000).toISOString() : hint?.sourceModifiedAt ?? null;
    const commentLines = comments.slice(0, 20).map(
      (c, i) => `### Comment ${i + 1} by u/${c.author ?? 'unknown'} (Score: ${c.score ?? 0})\n\n${c.body}\n`
    );

    const md = [
      `# ${title}`,
      '',
      `- **Subreddit:** r/${subreddit}`,
      `- **Author:** u/${String(post?.author ?? hint?.sourceOwner ?? 'unknown')}`,
      `- **Score:** ${Number(post?.score ?? 0)}`,
      `- **License:** ${REDDIT_LICENSE}`,
      '',
      String(post?.selftext ?? ''),
      '',
      ...(commentLines.length > 0 ? ['## Top Comments', '', ...commentLines] : []),
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    return {
      externalResourceId,
      resourceType: 'reddit_post',
      filename: buildSafeFilename(`reddit_${subreddit}_${postId}`, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl: post?.permalink ? `https://www.reddit.com${String(post.permalink)}` : hint?.sourceUrl ?? null,
      sourceOwner: post?.author ? String(post.author) : hint?.sourceOwner ?? null,
      sourceModifiedAt: modifiedIso,
      etag: hint?.etag ?? `${externalResourceId}:${createdUtc}`,
      metadata: {
        license: REDDIT_LICENSE,
        subreddit,
        fullname: externalResourceId,
        postId,
        commentCount: comments.length,
      },
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const token = await this.resolveAccessToken(ctx);
    const subreddit = String(ctx.config.subreddit ?? '').trim().replace(/^r\//i, '');
    const limit = Math.max(1, Math.min(100, ctx.maxResourcesPerSync ?? 50));

    const url = new URL(`${this.apiBase()}/r/${encodeURIComponent(subreddit)}/new.json`);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('raw_json', '1');
    if (checkpoint?.cursorValue) {
      url.searchParams.set('before', checkpoint.cursorValue);
    }

    const res = await safeConnectorFetch({
      url: url.toString(),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': this.userAgent(ctx),
      },
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Reddit');
    const listing = res.json<any>();
    const children = Array.isArray(listing?.data?.children) ? listing.data.children : [];
    const resources: DiscoveredResource[] = children
      .map((child: any) => this.mapPost(child?.data ?? child, subreddit))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);

    const stopIdx = checkpoint?.cursorValue
      ? resources.findIndex((r) => r.externalResourceId === checkpoint.cursorValue)
      : -1;
    const newResources = stopIdx >= 0 ? resources.slice(0, stopIdx) : resources;

    const newestFullname = resources[0]?.externalResourceId ?? checkpoint?.cursorValue ?? null;
    const changes: ResourceChangeEvent[] = newResources.map((r: DiscoveredResource) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));

    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: newestFullname,
        changeToken: newestFullname,
        metadata: {changes: changes.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'Reddit listing access follows OAuth2 token scopes.',
    };
  }
}
