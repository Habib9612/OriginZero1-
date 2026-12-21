/**
 * OriginZero Model Intelligence — Slack Web API Connector Adapter.
 * Includes HMAC-SHA256 v0 webhook verification with timestamp replay protection.
 */
import crypto from 'node:crypto';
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
  sanitizeBaseUrl,
} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://slack.com/api';
const ALLOWED_HOSTS = ['slack.com'];
const MAX_SLACK_WEBHOOK_AGE_SEC = 300;

export class SlackConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.slack ?? '', DEFAULT_API_BASE);
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'slack',
      provider: 'slack',
      category: 'communication',
      displayName: 'Slack',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      description: 'Imports authorized Slack channel histories with incremental oldest-timestamp sync, channel member ACLs, and signed Events API webhooks.',
      authTypes: ['oauth2', 'api_token'],
      defaultAuthType: 'oauth2',
      oauthScopes: ['channels:read', 'channels:history', 'groups:read', 'groups:history', 'users:read'],
      oauthAuthorizeUrl: 'https://slack.com/oauth/v2/authorize',
      oauthTokenUrl: 'https://slack.com/api/oauth.v2.access',
      supportedResourceTypes: ['channel'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: true,
      permissionNotes: 'Maps channel membership via conversations.members to viewer access entries.',
      rateLimitInfo: {requestsPerMinute: 60, maxConcurrency: 2},
      requiredConfigFields: [
        {key: 'includePrivateChannels', label: 'Include Private Channels', type: 'boolean', required: false},
      ],
      supportedWebhookEvents: ['message', 'channel_archive', 'channel_deleted'],
    };
  }

  validateConfiguration(_config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'oauth2' && authType !== 'api_token') {
      return {valid: false, error: 'Slack supports oauth2 or api_token auth.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/auth.test`,
      method: 'POST',
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `Slack returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    if (!data.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `Slack auth error: ${String(data.error ?? 'unknown')}`};
    }
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {team: data.team ?? null, user: data.user ?? null},
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const types = ctx.config.includePrivateChannels ? 'public_channel,private_channel' : 'public_channel';
    const params = new URLSearchParams({
      types,
      exclude_archived: 'true',
      limit: String(Math.max(1, Math.min(200, options?.limit ?? 100))),
    });
    if (options?.cursor) params.set('cursor', options.cursor);

    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/conversations.list?${params.toString()}`,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Slack');
    const data = res.json<any>();
    if (!data.ok) {
      return {resources: [], nextCursor: null};
    }
    const resources: DiscoveredResource[] = (Array.isArray(data.channels) ? data.channels : []).map((ch: any) => ({
      externalResourceId: String(ch.id),
      resourceType: 'channel',
      name: `#${String(ch.name ?? ch.id)}`,
      sourceUrl: null,
      sourceOwner: ch.creator ? String(ch.creator) : null,
      sourceModifiedAt: ch.updated ? new Date(Number(ch.updated)).toISOString() : null,
      etag: ch.latest?.ts ? String(ch.latest.ts) : ch.updated ? String(ch.updated) : null,
      mimeType: 'text/markdown',
      byteSize: null,
      metadata: {
        isPrivate: Boolean(ch.is_private),
        topic: ch.topic?.value ?? '',
        purpose: ch.purpose?.value ?? '',
        numMembers: Number(ch.num_members ?? 0),
      },
    }));
    const nextCursor = data.response_metadata?.next_cursor ? String(data.response_metadata.next_cursor) : null;
    return {resources, nextCursor: nextCursor || null};
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(ctx: ConnectorRuntimeContext, externalResourceId: string, hint?: DiscoveredResource): Promise<FetchedResource> {
    const params = new URLSearchParams({
      channel: externalResourceId,
      limit: '200',
    });
    if (ctx.checkpoint?.cursorValue) {
      params.set('oldest', ctx.checkpoint.cursorValue);
    }
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/conversations.history?${params.toString()}`,
      headers: buildAuthHeaders(ctx.secret),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Slack');
    const data = res.json<any>();
    const messages = Array.isArray(data.messages) ? [...data.messages].reverse() : [];
    const channelName = hint?.name ?? `#${externalResourceId}`;
    const lines: string[] = [`# Slack Channel ${channelName}`, ''];
    let latestTs: string | null = null;
    for (const m of messages) {
      const ts = String(m.ts ?? '');
      if (ts && (!latestTs || Number(ts) > Number(latestTs))) latestTs = ts;
      const author = String(m.user ?? m.username ?? 'bot');
      const text = String(m.text ?? '');
      lines.push(`- **${author}** (${ts}): ${text}`);
    }
    const content = Buffer.from(lines.join('\n') + '\n', 'utf8');
    return {
      externalResourceId,
      resourceType: 'channel',
      filename: buildSafeFilename(`slack_${externalResourceId}`, 'md'),
      mimeType: 'text/markdown',
      content,
      sourceUrl: hint?.sourceUrl ?? null,
      sourceOwner: hint?.sourceOwner ?? null,
      sourceModifiedAt: latestTs ? new Date(Number(latestTs) * 1000).toISOString() : hint?.sourceModifiedAt ?? null,
      etag: latestTs ?? hint?.etag ?? null,
      metadata: {...(hint?.metadata ?? {}), messageCount: messages.length, latestTs},
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 100});
    const changes: ResourceChangeEvent[] = discovered.resources.map((r) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));
    const nowTs = (Date.now() / 1000).toFixed(6);
    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: checkpoint?.cursorValue ?? nowTs,
        changeToken: nowTs,
        metadata: {channelCount: discovered.resources.length},
      },
    };
  }

  async getPermissions(ctx: ConnectorRuntimeContext, externalResourceId: string) {
    try {
      const params = new URLSearchParams({channel: externalResourceId, limit: '200'});
      const res = await safeConnectorFetch({
        url: `${this.apiBase()}/conversations.members?${params.toString()}`,
        headers: buildAuthHeaders(ctx.secret),
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (!res.ok) return {supported: false, entries: [], note: `Slack returned HTTP ${res.status}.`};
      const data = res.json<any>();
      if (!data.ok) return {supported: false, entries: [], note: String(data.error ?? 'members_unavailable')};
      const entries: SourcePermissionEntry[] = (Array.isArray(data.members) ? data.members : []).map((uid: any) => ({
        externalResourceId,
        principalType: 'user',
        principalId: String(uid),
        principalDisplay: String(uid),
        sourceRole: 'member',
        mappedAccessLevel: 'viewer',
      }));
      return {supported: true, entries};
    } catch {
      return {supported: false, entries: [], note: 'Unable to fetch Slack channel members.'};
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
      tokenUrl: `${this.apiBase()}/oauth.v2.access`,
      body: {
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        client_secret: input.clientSecret,
      },
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
      provider: 'Slack',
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
    const sig = getHeader('x-slack-signature') ?? '';
    const tsRaw = getHeader('x-slack-request-timestamp') ?? '';
    const tsNum = Number(tsRaw);
    if (!sig || !Number.isFinite(tsNum)) {
      return {valid: false, eventType: 'unknown', deliveryId: '', error: 'Missing Slack signature headers.'};
    }
    if (Math.abs(Date.now() / 1000 - tsNum) > MAX_SLACK_WEBHOOK_AGE_SEC) {
      return {valid: false, eventType: 'unknown', deliveryId: '', error: 'Slack webhook timestamp expired.'};
    }
    const base = `v0:${tsRaw}:${input.rawBody.toString('utf8')}`;
    const expected = `v0=${crypto.createHmac('sha256', input.webhookSecret).update(base).digest('hex')}`;
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    let eventType = 'event';
    let deliveryId = `${tsRaw}:${crypto.createHash('sha256').update(input.rawBody).digest('hex').slice(0, 16)}`;
    try {
      const parsed = JSON.parse(input.rawBody.toString('utf8'));
      eventType = String(parsed.event?.type ?? parsed.type ?? 'event');
      if (parsed.event_id) deliveryId = String(parsed.event_id);
    } catch {
      // keep default
    }
    return {valid, eventType, deliveryId, error: valid ? undefined : 'Invalid Slack signature.'};
  }
}
