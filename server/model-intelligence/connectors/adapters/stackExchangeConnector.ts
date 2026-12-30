/**
 * OriginZero Model Intelligence — Stack Exchange API v2.3 Connector Adapter.
 * Official API: https://api.stackexchange.com/2.3
 * License: CC BY-SA 4.0 (mandatory attribution & license metadata propagation)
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

const DEFAULT_API_BASE = 'https://api.stackexchange.com/2.3';
const ALLOWED_HOSTS = ['api.stackexchange.com'];
export const STACK_EXCHANGE_LICENSE = 'CC BY-SA 4.0';

export class StackExchangeConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.stack_exchange ?? '', DEFAULT_API_BASE);
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'stack_exchange',
      provider: 'stack_exchange',
      category: 'community',
      displayName: 'Stack Exchange',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      license: STACK_EXCHANGE_LICENSE,
      featureFlag: 'ORIGINZERO_CONNECTOR_STACK_EXCHANGE_ENABLED',
      description:
        'Ingests Q&A threads and accepted answers via Stack Exchange API v2.3 with mandatory CC BY-SA 4.0 license metadata stamping.',
      authTypes: ['none', 'api_token'],
      defaultAuthType: 'none',
      supportedResourceTypes: ['qa_thread'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'Public Q&A posts licensed under CC BY-SA 4.0.',
      rateLimitInfo: {
        requestsPerMinute: 300,
        maxConcurrency: 3,
        requestsPerSecond: 10,
      },
      requiredConfigFields: [
        {
          key: 'site',
          label: 'Stack Exchange Site',
          type: 'text',
          required: true,
          placeholder: 'stackoverflow',
        },
        {
          key: 'tagged',
          label: 'Semicolon-Separated Tags (optional)',
          type: 'text',
          required: false,
          placeholder: 'typescript;node.js',
        },
        {
          key: 'includeAnswers',
          label: 'Include Top Answers',
          type: 'boolean',
          required: false,
        },
      ],
      supportedWebhookEvents: [],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'none' && authType !== 'api_token') {
      return {valid: false, error: 'Stack Exchange supports "none" or "api_token" (optional key).'};
    }
    const site = typeof config.site === 'string' ? config.site.trim() : '';
    if (!site || !/^[a-z0-9._-]+$/i.test(site)) {
      return {valid: false, error: 'A valid Stack Exchange site slug (e.g. stackoverflow) is required.'};
    }
    return {valid: true};
  }

  private buildQuestionsUrl(
    ctx: ConnectorRuntimeContext,
    options?: {limit?: number; cursor?: string | null; fromDate?: number | null}
  ): string {
    const url = new URL(`${this.apiBase()}/questions`);
    url.searchParams.set('order', 'desc');
    url.searchParams.set('sort', 'activity');
    url.searchParams.set('site', String(ctx.config.site ?? 'stackoverflow').trim());
    url.searchParams.set('filter', 'withbody');
    url.searchParams.set('pagesize', String(Math.max(1, Math.min(100, options?.limit ?? 25))));
    if (options?.cursor) url.searchParams.set('page', options.cursor);
    if (options?.fromDate && Number.isFinite(options.fromDate)) {
      url.searchParams.set('fromdate', String(Math.trunc(options.fromDate)));
    }
    const tagged = typeof ctx.config.tagged === 'string' ? ctx.config.tagged.trim() : '';
    if (tagged) url.searchParams.set('tagged', tagged);
    const key = ctx.secret.apiToken?.trim() || ctx.secret.accessToken?.trim();
    if (key) url.searchParams.set('key', key);
    return url.toString();
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const res = await safeConnectorFetch({
      url: this.buildQuestionsUrl(ctx, {limit: 1}),
      headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `Stack Exchange returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: Array.isArray(data?.items),
      latencyMs: Date.now() - start,
      details: {
        site: String(ctx.config.site ?? ''),
        quotaRemaining: data?.quota_remaining ?? null,
      },
    };
  }

  private mapQuestion(q: any, site: string): DiscoveredResource | null {
    if (!q?.question_id) return null;
    const lastActivity = Number(q.last_activity_date ?? 0);
    const modifiedIso = lastActivity > 0 ? new Date(lastActivity * 1000).toISOString() : null;
    return {
      externalResourceId: `q:${String(q.question_id)}`,
      resourceType: 'qa_thread',
      name: String(q.title ?? `Question ${q.question_id}`),
      sourceUrl: q.link ? String(q.link) : `https://${site}.com/questions/${q.question_id}`,
      sourceOwner: q.owner?.display_name ? String(q.owner.display_name) : null,
      sourceModifiedAt: modifiedIso,
      etag: `q:${q.question_id}:${lastActivity}`,
      mimeType: 'text/markdown',
      byteSize: null,
      metadata: {
        license: STACK_EXCHANGE_LICENSE,
        questionId: Number(q.question_id),
        site,
        tags: Array.isArray(q.tags) ? q.tags : [],
        score: Number(q.score ?? 0),
        answerCount: Number(q.answer_count ?? 0),
        lastActivityDate: lastActivity,
        question: q,
      },
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const site = String(ctx.config.site ?? 'stackoverflow').trim();
    const res = await safeConnectorFetch({
      url: this.buildQuestionsUrl(ctx, options),
      headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Stack Exchange');
    const data = res.json<any>();
    const items = Array.isArray(data?.items) ? data.items : [];
    const resources = items
      .map((q: any) => this.mapQuestion(q, site))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);
    const curPage = Number(options?.cursor ?? 1) || 1;
    return {
      resources,
      nextCursor: data?.has_more ? String(curPage + 1) : null,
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
    const qId = externalResourceId.replace(/^q:/, '');
    const site = String(hint?.metadata?.site ?? ctx.config.site ?? 'stackoverflow').trim();
    const key = ctx.secret.apiToken?.trim() || ctx.secret.accessToken?.trim();

    let question = hint?.metadata?.question as any;
    if (!question) {
      const qUrl = new URL(`${this.apiBase()}/questions/${encodeURIComponent(qId)}`);
      qUrl.searchParams.set('site', site);
      qUrl.searchParams.set('filter', 'withbody');
      if (key) qUrl.searchParams.set('key', key);
      const qRes = await safeConnectorFetch({
        url: qUrl.toString(),
        headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      checkHttpOk(qRes.status, 'Stack Exchange');
      question = qRes.json<any>()?.items?.[0];
    }

    let answers: any[] = [];
    if (ctx.config.includeAnswers !== false) {
      const aUrl = new URL(`${this.apiBase()}/questions/${encodeURIComponent(qId)}/answers`);
      aUrl.searchParams.set('order', 'desc');
      aUrl.searchParams.set('sort', 'votes');
      aUrl.searchParams.set('site', site);
      aUrl.searchParams.set('filter', 'withbody');
      if (key) aUrl.searchParams.set('key', key);
      const aRes = await safeConnectorFetch({
        url: aUrl.toString(),
        headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
        timeoutMs: ctx.timeoutMs,
        maxBytes: ctx.maxResourceBytes,
        signal: ctx.signal,
        allowedHosts: ALLOWED_HOSTS,
        guardOptions: this.guardOptions,
      });
      if (aRes.ok) {
        answers = aRes.json<any>()?.items ?? [];
      }
    }

    const title = String(question?.title ?? hint?.name ?? externalResourceId);
    const lastActivity = Number(question?.last_activity_date ?? hint?.metadata?.lastActivityDate ?? 0);
    const modifiedIso = lastActivity > 0 ? new Date(lastActivity * 1000).toISOString() : hint?.sourceModifiedAt ?? null;
    const answerSections = answers.map(
      (a, idx) =>
        `### Answer ${idx + 1} (Score: ${a.score ?? 0}${a.is_accepted ? ', Accepted' : ''})\nAuthor: ${a.owner?.display_name ?? 'unknown'}\n\n${String(a.body_markdown ?? a.body ?? '')}\n`
    );

    const md = [
      `# ${title}`,
      '',
      `- **Site:** ${site}`,
      `- **Author:** ${String(question?.owner?.display_name ?? hint?.sourceOwner ?? 'unknown')}`,
      `- **Score:** ${Number(question?.score ?? 0)}`,
      `- **License:** ${STACK_EXCHANGE_LICENSE}`,
      question?.link ? `- **URL:** ${String(question.link)}` : '',
      '',
      String(question?.body_markdown ?? question?.body ?? ''),
      '',
      ...(answerSections.length > 0 ? ['## Answers', '', ...answerSections] : []),
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    return {
      externalResourceId,
      resourceType: 'qa_thread',
      filename: buildSafeFilename(`se_${site}_${qId}`, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl: question?.link ? String(question.link) : hint?.sourceUrl ?? null,
      sourceOwner: question?.owner?.display_name ? String(question.owner.display_name) : hint?.sourceOwner ?? null,
      sourceModifiedAt: modifiedIso,
      etag: `q:${qId}:${lastActivity}`,
      metadata: {
        license: STACK_EXCHANGE_LICENSE,
        questionId: Number(qId),
        site,
        answerCount: answers.length,
        lastActivityDate: lastActivity,
      },
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const prevEpoch = checkpoint?.cursorValue ? Number(checkpoint.cursorValue) : null;
    const site = String(ctx.config.site ?? 'stackoverflow').trim();
    const res = await safeConnectorFetch({
      url: this.buildQuestionsUrl(ctx, {
        limit: ctx.maxResourcesPerSync ?? 50,
        fromDate: prevEpoch && Number.isFinite(prevEpoch) ? prevEpoch + 1 : null,
      }),
      headers: {Accept: 'application/json', 'User-Agent': 'OriginZero-Connector/1.0'},
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'Stack Exchange');
    const data = res.json<any>();
    const items = Array.isArray(data?.items) ? data.items : [];
    const resources: DiscoveredResource[] = items
      .map((q: any) => this.mapQuestion(q, site))
      .filter((r: DiscoveredResource | null): r is DiscoveredResource => r !== null);

    const newResources =
      prevEpoch && Number.isFinite(prevEpoch)
        ? resources.filter((r) => Number(r.metadata?.lastActivityDate ?? 0) > prevEpoch)
        : resources;

    let maxEpoch = prevEpoch ?? 0;
    for (const r of resources) {
      const ts = Number(r.metadata?.lastActivityDate ?? 0);
      if (ts > maxEpoch) maxEpoch = ts;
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
        cursorValue: maxEpoch > 0 ? String(maxEpoch) : checkpoint?.cursorValue ?? null,
        changeToken: maxEpoch > 0 ? String(maxEpoch) : null,
        metadata: {changes: changes.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'Public Stack Exchange content licensed under CC BY-SA 4.0.',
    };
  }
}
