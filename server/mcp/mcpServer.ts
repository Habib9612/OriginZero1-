import crypto from 'node:crypto';
import express, {type Request, type Response} from 'express';
import {z} from 'zod';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {checkRetrievalAllowance} from '../billing/billingService.ts';
import {getDatabase} from '../db/index.ts';
import type {IntelligenceEngine} from '../intelligence/routerEngine.ts';
import {AuthRegistry, extractBearerOrApiKey} from '../security/auth.ts';
import type {TenantRateLimiter} from '../security/rateLimiter.ts';
import {SsrfBlockedError} from '../security/ssrf.ts';
import {BrowserActionsSchema, type TenantContext} from '../types.ts';
import type {TemporalIntelligenceService} from '../temporal/snapshotService.ts';
import {authorizeKnowledgeAccess} from '../model-intelligence/spaces/accessControl.ts';
import type {SpacesService} from '../model-intelligence/spaces/spacesService.ts';
import type {RetrievalService} from '../model-intelligence/retrieval/retrievalService.ts';
import type {WorkspaceService} from '../model-intelligence/workspace/workspaceService.ts';
import type {ModelsService} from '../model-intelligence/models/modelsService.ts';
import type {DistillationService} from '../model-intelligence/distillation/service.ts';
import type {WatchService} from '../fact-stream/watchService.ts';
import type {DatasetService} from '../model-intelligence/datasets/datasetService.ts';
import type {EvaluationService} from '../model-intelligence/evaluation/evaluationService.ts';
import type {FinetuningService} from '../model-intelligence/finetuning/finetuningService.ts';
import type {CommercialStore} from '../model-intelligence/commercial/commercialStore.ts';
import {
  formatNoProviderModeError,
  isLocalModelProvider,
  isMcpExtendedToolsEnabled,
  isNoProviderMode,
} from '../model-intelligence/noProviderMode.ts';

export interface McpServerOptions {
  engine: IntelligenceEngine;
  authRegistry: AuthRegistry;
  rateLimiter?: TenantRateLimiter;
  appPublicUrl?: string;
  allowLoopbackForTests?: boolean;
  temporalService?: TemporalIntelligenceService;
  spacesService?: SpacesService;
  retrievalService?: RetrievalService;
  workspaceService?: WorkspaceService;
  modelsService?: ModelsService;
  distillationService?: DistillationService;
  watchService?: WatchService;
  datasetService?: DatasetService;
  evaluationService?: EvaluationService;
  finetuningService?: FinetuningService;
  commercialStore?: CommercialStore;
}

export interface McpAuthenticatedContext {
  tenantId: string;
  orgId: string | null;
  projectId: string | null;
  apiKeyId: string | null;
  authMode: TenantContext['authMode'];
  concurrencyLimit: number;
  environment?: 'development' | 'production';
  keyLabel?: string;
}

interface BoundMcpSession {
  transport: StreamableHTTPServerTransport;
  tenantId: string;
  orgId: string | null;
  projectId: string | null;
  apiKeyId: string | null;
  createdAt: number;
}

function parseHttpUrl(rawUrl: string, allowImplicitHttps = false): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('URL is required.');
  }
  const candidate =
    allowImplicitHttps && !trimmed.includes('://') ? `https://${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid URL format. Provide a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Invalid URL protocol. Only http:// and https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not permitted.');
  }
  return parsed;
}

function toSafeToolErrorMessage(err: unknown): string {
  if (err instanceof SsrfBlockedError) {
    return err.message;
  }
  if (err instanceof Error) {
    const msg = err.message || 'MCP tool execution failed.';
    if (
      msg.includes('blocked') ||
      msg.includes('SSRF') ||
      msg.includes('private') ||
      msg.includes('Invalid URL') ||
      msg.includes('quota') ||
      msg.includes('access denied') ||
      msg.includes('limit') ||
      msg.includes('Retrieval request not found')
    ) {
      return msg;
    }
    return msg.split('\n')[0].slice(0, 300);
  }
  return 'MCP tool execution failed.';
}

/**
 * Resolves and authenticates an incoming MCP request using AuthRegistry's public API.
 * Only header authentication (Authorization: Bearer or X-API-Key) is accepted.
 * Query-string API keys are strictly rejected.
 */
export function authenticateMcpRequest(
  req: Request,
  authRegistry: AuthRegistry
): McpAuthenticatedContext | null {
  if (req.query.apiKey !== undefined || req.query.key !== undefined) {
    return null;
  }

  const rawKey = extractBearerOrApiKey(req);
  if (!rawKey) return null;

  const tenant = authRegistry.verifyApiKey(rawKey);
  if (!tenant) return null;

  return {
    tenantId: tenant.tenantId,
    orgId: tenant.orgId ?? tenant.tenantId,
    projectId: tenant.projectId ?? null,
    apiKeyId: tenant.apiKeyId ?? null,
    authMode: tenant.authMode,
    concurrencyLimit: tenant.concurrencyLimit,
    environment: tenant.environment,
    keyLabel: tenant.label,
  };
}

export async function authenticateMcpRequestAsync(
  req: Request,
  authRegistry: AuthRegistry
): Promise<McpAuthenticatedContext | null> {
  if (req.query.apiKey !== undefined || req.query.key !== undefined) {
    return null;
  }

  const rawKey = extractBearerOrApiKey(req);
  if (!rawKey) return null;

  const tenant = await authRegistry.verifyApiKeyAsync(rawKey);
  if (!tenant) return null;

  return {
    tenantId: tenant.tenantId,
    orgId: tenant.orgId ?? tenant.tenantId,
    projectId: tenant.projectId ?? null,
    apiKeyId: tenant.apiKeyId ?? null,
    authMode: tenant.authMode,
    concurrencyLimit: tenant.concurrencyLimit,
    environment: tenant.environment,
    keyLabel: tenant.label,
  };
}

export function createOriginZeroMcpServer(options: McpServerOptions) {
  const {
    engine,
    authRegistry,
    rateLimiter,
    allowLoopbackForTests,
    temporalService,
    spacesService,
    retrievalService,
    workspaceService,
    modelsService,
    distillationService,
    watchService,
    datasetService,
    evaluationService,
    finetuningService,
    commercialStore,
  } = options;

  // Active stateful sessions indexed by sessionId, bound to owning tenant & API key
  const activeSessions = new Map<string, BoundMcpSession>();

  function verifySessionOwnership(
    sessionId: string,
    authContext: McpAuthenticatedContext
  ):
    | {ok: true; session: BoundMcpSession}
    | {ok: false; status: 403 | 404; code: string; message: string} {
    const session = activeSessions.get(sessionId);
    if (!session) {
      return {
        ok: false,
        status: 404,
        code: 'SESSION_NOT_FOUND',
        message: 'Session not found or expired.',
      };
    }

    const tenantMatch = session.tenantId === authContext.tenantId;
    const apiKeyMatch = session.apiKeyId === authContext.apiKeyId;
    const orgMatch = session.orgId === authContext.orgId;
    const projectMatch = session.projectId === authContext.projectId;

    if (!tenantMatch || !apiKeyMatch || !orgMatch || !projectMatch) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Forbidden: MCP session belongs to another API key or tenant.',
      };
    }

    return {ok: true, session};
  }

  function registerSession(
    sessionId: string,
    transport: StreamableHTTPServerTransport,
    authContext: McpAuthenticatedContext
  ) {
    activeSessions.set(sessionId, {
      transport,
      tenantId: authContext.tenantId,
      orgId: authContext.orgId,
      projectId: authContext.projectId,
      apiKeyId: authContext.apiKeyId,
      createdAt: Date.now(),
    });
    transport.onclose = () => {
      activeSessions.delete(sessionId);
    };
  }

  // Helper to instantiate a configured McpServer with tools, resources, and prompts
  function buildMcpInstance(authContext: McpAuthenticatedContext) {
    const server = new McpServer({
      name: 'originzero-mcp',
      version: '1.0.0',
    });

    const tenantId = authContext.tenantId;
    const projectId = authContext.projectId;
    const apiKeyId = authContext.apiKeyId;
    const concurrencyLimit = authContext.concurrencyLimit;

    // TOOL 1: retrieve_url
    server.tool(
      'retrieve_url',
      'Retrieve information from a website using the OriginZero intelligent retrieval pipeline (GHOST caching -> LITE HTTP -> EDGE quality evaluation -> LIVE browser fallback).',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to retrieve (http:// or https://).'),
        freshness: z
          .enum(['1h', '1d', '7d', 'auto'])
          .optional()
          .describe('Optional freshness requirement.'),
        mode: z
          .enum(['auto', 'lite', 'live'])
          .optional()
          .describe('Preferred retrieval mode.'),
        include_metadata: z
          .boolean()
          .optional()
          .describe('Include routing decisions and trace steps.'),
        actions: z
          .array(z.any())
          .optional()
          .describe('Optional list of browser actions (click, type, scroll, wait_for_selector, screenshot).'),
      },
      async ({url, freshness, mode, include_metadata, actions}) => {
        try {
          if (actions && actions.length > 0) {
            if (!engine.config.browserService.browserActionsEnabled) {
              throw new Error('Browser actions are disabled by platform configuration (ORIGINZERO_BROWSER_ACTIONS_ENABLED=false).');
            }
          }
          const parsedUrl = parseHttpUrl(url, false);
          const tenantScope = authContext.orgId || tenantId;
          const allowance = await checkRetrievalAllowance(tenantScope);
          if (!allowance.allowed) {
            throw new Error(allowance.reason || 'Retrieval quota or subscription limit exceeded.');
          }

          const policy = freshness === '1h' ? 'max_freshness' : 'balanced';
          const maxAgeSeconds =
            freshness === '1h'
              ? 3600
              : freshness === '1d'
                ? 86400
                : freshness === '7d'
                  ? 604800
                  : undefined;
          const allowBrowser = mode !== 'lite';

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: concurrencyLimit,
            projectId,
            apiKeyId,
            url: parsedUrl.toString(),
            policy,
            maxAgeSeconds,
            allowBrowser,
            actions: actions as any,
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });

          if (authContext.orgId) {
            Promise.resolve(
              getDatabase().recordOrganizationFirstRetrieval(authContext.orgId, new Date().toISOString())
            ).catch(() => {});
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    requestId: result.requestId,
                    url: result.url,
                    httpStatus: result.httpStatus,
                    selectedLayer: result.selectedLayer,
                    cacheStatus: result.cacheStatus,
                    qualityScore: result.qualityScore,
                    latencyMs: result.latencyMs,
                    reason: result.reason,
                    markdown: result.markdown,
                    metadata: include_metadata ? result.decision : undefined,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 1b: browse_url (feature-flagged interactive agent browser primitives on LIVE tier)
    server.tool(
      'browse_url',
      'Run bounded interactive browser actions (click, type, scroll, wait_for_selector, screenshot) on a URL using the isolated LIVE tier. Disabled unless ORIGINZERO_BROWSER_ACTIONS_ENABLED=true.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to open (http:// or https://).'),
        actions: BrowserActionsSchema.describe('Ordered list of up to 10 bounded browser actions (timeout capped at 5000ms).'),
        include_metadata: z
          .boolean()
          .optional()
          .describe('Include routing decisions and trace steps.'),
      },
      async ({url, actions, include_metadata}) => {
        try {
          if (!engine.config.browserService.browserActionsEnabled) {
            throw new Error('Browser actions are disabled by platform configuration (ORIGINZERO_BROWSER_ACTIONS_ENABLED=false).');
          }
          const parsedUrl = parseHttpUrl(url, false);
          const tenantScope = authContext.orgId || tenantId;
          const allowance = await checkRetrievalAllowance(tenantScope);
          if (!allowance.allowed) {
            throw new Error(allowance.reason || 'Retrieval quota or subscription limit exceeded.');
          }

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: concurrencyLimit,
            projectId,
            apiKeyId,
            url: parsedUrl.toString(),
            policy: 'balanced',
            bypassCache: true,
            allowBrowser: true,
            actions,
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });

          if (authContext.orgId) {
            Promise.resolve(
              getDatabase().recordOrganizationFirstRetrieval(authContext.orgId, new Date().toISOString())
            ).catch(() => {});
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    requestId: result.requestId,
                    url: result.url,
                    httpStatus: result.httpStatus,
                    selectedLayer: result.selectedLayer,
                    cacheStatus: result.cacheStatus,
                    qualityScore: result.qualityScore,
                    latencyMs: result.latencyMs,
                    reason: result.reason,
                    markdown: result.markdown,
                    screenshots: result.screenshots,
                    metadata: include_metadata ? result.decision : undefined,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 2: extract_content
    server.tool(
      'extract_content',
      'Extract readable website content, title, and clean markdown from a URL.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to extract content from.'),
        include_links: z.boolean().optional().describe('Include discovered hyperlinks.'),
        include_metadata: z.boolean().optional().describe('Include metadata and quality scores.'),
      },
      async ({url, include_links, include_metadata}) => {
        try {
          const parsedUrl = parseHttpUrl(url, false);
          const tenantScope = authContext.orgId || tenantId;
          const allowance = await checkRetrievalAllowance(tenantScope);
          if (!allowance.allowed) {
            throw new Error(allowance.reason || 'Retrieval quota exceeded.');
          }

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: concurrencyLimit,
            projectId,
            apiKeyId,
            url: parsedUrl.toString(),
            policy: 'balanced',
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });

          const structuredRecord =
            result.structuredJson && typeof result.structuredJson === 'object'
              ? (result.structuredJson as Record<string, unknown>)
              : undefined;
          const structuredLinks =
            include_links && Array.isArray(structuredRecord?.links)
              ? structuredRecord.links
              : undefined;

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    title: result.structuredJson?.title || 'Extracted Document',
                    url: result.url,
                    content: result.markdown,
                    contentType: result.contentType,
                    qualityScore: result.qualityScore,
                    links: structuredLinks,
                    metadata: include_metadata ? result.structuredJson : undefined,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 3: extract_structured_data
    server.tool(
      'extract_structured_data',
      'Extract structured information (JSON-LD, OpenGraph, Schema.org) discovered on a webpage.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to inspect for structured data.'),
        format: z
          .enum(['auto', 'jsonld', 'metadata'])
          .optional()
          .describe('Desired structured data format.'),
      },
      async ({url, format}) => {
        try {
          const parsedUrl = parseHttpUrl(url, false);
          const tenantScope = authContext.orgId || tenantId;
          const allowance = await checkRetrievalAllowance(tenantScope);
          if (!allowance.allowed) {
            throw new Error(allowance.reason || 'Retrieval quota exceeded.');
          }

          const result = await engine.retrieve({
            tenantId,
            tenantConcurrencyLimit: concurrencyLimit,
            projectId,
            apiKeyId,
            url: parsedUrl.toString(),
            policy: 'balanced',
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });

          const requestedFormat = format || 'auto';
          const structuredRecord =
            result.structuredJson && typeof result.structuredJson === 'object'
              ? (result.structuredJson as Record<string, unknown>)
              : {};
          const payload =
            requestedFormat === 'jsonld'
              ? {
                  url: result.url,
                  format: 'jsonld',
                  jsonLdDetected: Boolean(structuredRecord.jsonLdDetected),
                  jsonLdType: structuredRecord.jsonLdType ?? null,
                  jsonLd: Array.isArray(structuredRecord.jsonLd) ? structuredRecord.jsonLd : [],
                }
              : requestedFormat === 'metadata'
                ? {
                    url: result.url,
                    format: 'metadata',
                    metadata: {
                      title: structuredRecord.title ?? null,
                      description: structuredRecord.description ?? null,
                      author: structuredRecord.author ?? null,
                      canonicalUrl: structuredRecord.canonicalUrl ?? null,
                      language: structuredRecord.language ?? null,
                      rssFeedDetected: Boolean(structuredRecord.rssFeedDetected),
                      alternateFeedUrl: structuredRecord.alternateFeedUrl ?? null,
                      ...((structuredRecord.metadata && typeof structuredRecord.metadata === 'object'
                        ? structuredRecord.metadata
                        : {}) as Record<string, unknown>),
                    },
                  }
                : {
                    url: result.url,
                    format: 'auto',
                    structuredData: structuredRecord,
                  };

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(payload, null, 2),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 4: check_freshness
    server.tool(
      'check_freshness',
      'Check available freshness indicators, cache age, and HTTP Last-Modified / ETag headers for a URL.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to check freshness for.'),
      },
      async ({url}) => {
        try {
          const parsedUrl = parseHttpUrl(url, true);
          const profile = engine.getOriginProfile(parsedUrl.hostname);
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    url,
                    hostname: parsedUrl.hostname,
                    lastObservedAt: profile?.lastUpdatedAt
                      ? new Date(profile.lastUpdatedAt).toISOString()
                      : null,
                    lastStatus: profile?.lastStatus || null,
                    avgQualityScore: profile?.avgQualityScore || null,
                    recommendedTier: profile?.recommendedTier || 'tier_2_http',
                    confidence: profile ? 'observed' : 'unobserved',
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 5: inspect_source
    server.tool(
      'inspect_source',
      'Expose Source Intelligence Registry (SIR) domain intelligence, path classification, and historical reliability.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL or hostname to inspect.'),
      },
      async ({url}) => {
        try {
          const parsedUrl = parseHttpUrl(url, true);
          const profile = engine.getOriginProfile(parsedUrl.hostname);
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    hostname: parsedUrl.hostname,
                    profile: profile || {
                      recommendedTier: 'tier_2_http',
                      successCount: 0,
                      failureCount: 0,
                      avgQualityScore: 0,
                    },
                    mode: 'shadow_recommendation',
                    note: 'Source Intelligence Registry currently operates in shadow observation mode.',
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 6: get_retrieval_trace
    server.tool(
      'get_retrieval_trace',
      'Return the complete execution trace, timing, routing decisions, and quality report for a retrieval request ID.',
      {
        request_id: z.string().trim().min(1).max(128).describe('OriginZero request ID (e.g., oz_...).'),
      },
      async ({request_id}) => {
        try {
          const trace = await getDatabase().getRetrievalTrace(request_id, {
            tenantId,
            orgId: authContext.orgId,
            projectId,
          });

          if (!trace) {
            throw new Error('Retrieval request not found or access denied for this workspace.');
          }

          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    requestId: trace.requestId,
                    traceId: trace.traceId,
                    projectId: trace.projectId,
                    hostname: trace.hostname,
                    url: trace.url,
                    layer: trace.layer,
                    cacheStatus: trace.cacheStatus,
                    latencyMs: trace.latencyMs,
                    qualityScore: trace.qualityScore,
                    retryCount: trace.retryCount,
                    failed: trace.failed,
                    timestamp: trace.timestamp,
                    steps: trace.steps,
                    decision: trace.decision,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 7: temporal_get_history
    server.tool(
      'temporal_get_history',
      'List immutable historical snapshots captured for a URL (or workspace) in OriginZero Temporal Intelligence.',
      {
        url: z.string().trim().min(1).max(2048).optional().describe('Optional target URL to filter snapshot history.'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum snapshots to return (default 20).'),
      },
      async ({url, limit}) => {
        try {
          if (!temporalService) {
            throw new Error('Temporal Intelligence service is not enabled on this deployment.');
          }
          if (url) parseHttpUrl(url, false);
          const result = await temporalService.getHistory({
            tenantId,
            projectId,
            url,
            limit: limit ?? 20,
          });
          return {
            content: [{type: 'text', text: JSON.stringify(result, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 8: temporal_compare_versions
    server.tool(
      'temporal_compare_versions',
      'Deterministically compare two historical snapshot versions (or the latest two for a URL) with exact evidence and observation intervals.',
      {
        previous_snapshot_id: z.string().trim().min(1).max(64).optional().describe('Earlier snapshot ID (snp_...).'),
        current_snapshot_id: z.string().trim().min(1).max(64).optional().describe('Newer snapshot ID (snp_...).'),
        url: z.string().trim().min(1).max(2048).optional().describe('Optional URL to compare the latest two snapshots.'),
        format: z.enum(['json', 'markdown']).optional().describe('Output format (json or markdown).'),
      },
      async ({previous_snapshot_id, current_snapshot_id, url, format}) => {
        try {
          if (!temporalService) {
            throw new Error('Temporal Intelligence service is not enabled on this deployment.');
          }
          if (url) parseHttpUrl(url, false);
          const result = await temporalService.compare({
            tenantId,
            previousSnapshotId: previous_snapshot_id,
            currentSnapshotId: current_snapshot_id,
            url,
            format: format ?? 'json',
          });
          return {
            content: [
              {
                type: 'text',
                text:
                  format === 'markdown' && result.markdown
                    ? result.markdown
                    : JSON.stringify(result.comparison, null, 2),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 9: temporal_get_changes
    server.tool(
      'temporal_get_changes',
      'Query evidence-backed historical website changes filtered by URL, severity, or change type.',
      {
        url: z.string().trim().min(1).max(2048).optional().describe('Optional target URL filter.'),
        severity: z
          .enum(['critical', 'high', 'medium', 'low', 'insignificant'])
          .optional()
          .describe('Optional minimum/exact severity filter.'),
        change_type: z.string().trim().max(64).optional().describe('Optional change type filter (e.g., pricing_changed).'),
        limit: z.number().int().min(1).max(100).optional().describe('Maximum change records to return (default 25).'),
      },
      async ({url, severity, change_type, limit}) => {
        try {
          if (!temporalService) {
            throw new Error('Temporal Intelligence service is not enabled on this deployment.');
          }
          if (url) parseHttpUrl(url, false);
          const result = await temporalService.getChanges({
            tenantId,
            projectId,
            url,
            severity,
            changeType: change_type,
            limit: limit ?? 25,
          });
          return {
            content: [{type: 'text', text: JSON.stringify(result, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 10: temporal_monitor_url
    server.tool(
      'temporal_monitor_url',
      'Register or update a monitored URL for periodic OriginZero Temporal Intelligence snapshots while respecting robots.txt and rate limits.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to monitor (http:// or https://).'),
        label: z.string().trim().max(120).optional().describe('Optional human-readable label.'),
        interval_seconds: z.number().int().min(60).max(2592000).optional().describe('Check interval in seconds (default 3600).'),
        notify_on_severity: z
          .enum(['critical', 'high', 'medium', 'low', 'insignificant'])
          .optional()
          .describe('Minimum severity threshold for notifications.'),
        capture_immediately: z.boolean().optional().describe('Capture an initial baseline snapshot now (default true).'),
      },
      async ({url, label, interval_seconds, notify_on_severity, capture_immediately}) => {
        try {
          if (!temporalService) {
            throw new Error('Temporal Intelligence service is not enabled on this deployment.');
          }
          if (rateLimiter) {
            const rl = await rateLimiter.checkAsync(`temporal_monitor:${tenantId}`);
            if (!rl.allowed) {
              throw new Error('Rate limit exceeded for this workspace.');
            }
          }
          parseHttpUrl(url, false);
          const result = await temporalService.createOrUpdateMonitor({
            tenantId,
            projectId,
            url,
            label: label ?? null,
            intervalSeconds: interval_seconds,
            notifyOnSeverity: notify_on_severity,
            captureImmediately: capture_immediately ?? true,
          });
          return {
            content: [{type: 'text', text: JSON.stringify(result, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 11: temporal_get_snapshot
    server.tool(
      'temporal_get_snapshot',
      'Retrieve full immutable details, hashes, metadata, and extracted content for a specific Temporal snapshot ID.',
      {
        snapshot_id: z.string().trim().min(1).max(64).describe('OriginZero snapshot ID (snp_...).'),
      },
      async ({snapshot_id}) => {
        try {
          if (!temporalService) {
            throw new Error('Temporal Intelligence service is not enabled on this deployment.');
          }
          const snapshot = await temporalService.getSnapshot(tenantId, snapshot_id);
          if (!snapshot) {
            throw new Error('Snapshot not found or access denied for this workspace.');
          }
          if (projectId && snapshot.projectId && snapshot.projectId !== projectId) {
            throw new Error('Snapshot access denied for this project scope.');
          }
          return {
            content: [{type: 'text', text: JSON.stringify(snapshot, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // ── Model Intelligence Phase 5 Scoped Tools (NO credential management tools) ──

    // TOOL 12: mi_list_knowledge_spaces
    server.tool(
      'mi_list_knowledge_spaces',
      'List authorized OriginZero Knowledge Spaces for the authenticated tenant and project scope.',
      {},
      async () => {
        try {
          if (!spacesService) {
            throw new Error('Model Intelligence Knowledge Spaces service is not enabled.');
          }
          const all = await spacesService.listSpaces(tenantId, {
            projectId,
            includeArchived: false,
          });
          const authorized = [];
          for (const sp of all) {
            const auth = await authorizeKnowledgeAccess(spacesService.store, {
              tenantId,
              spaceId: sp.spaceId,
              apiKeyId: authContext.apiKeyId,
              authMode: authContext.authMode,
              projectId,
              purpose: 'retrieval',
            });
            if (auth.authorized) {
              authorized.push({
                spaceId: sp.spaceId,
                name: sp.name,
                description: sp.description,
                status: sp.status,
                projectId: sp.projectId,
              });
            }
          }
          return {
            content: [{type: 'text', text: JSON.stringify({spaces: authorized}, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 13: mi_search_knowledge
    server.tool(
      'mi_search_knowledge',
      'Run governed hybrid retrieval over authorized Knowledge Spaces and return evidence-backed excerpts.',
      {
        query: z.string().trim().min(1).max(2000).describe('Search query.'),
        space_ids: z.array(z.string().trim().min(1)).max(25).optional().describe('Optional list of Knowledge Space IDs.'),
        mode: z.enum(['hybrid', 'keyword', 'semantic', 'structured']).optional().describe('Retrieval mode (default hybrid).'),
        top_k: z.number().int().min(1).max(25).optional().describe('Maximum results to return (default 8).'),
      },
      async ({query, space_ids, mode, top_k}) => {
        try {
          if (!retrievalService) {
            throw new Error('Model Intelligence Retrieval service is not enabled.');
          }
          const result = await retrievalService.search({
            tenantId,
            projectId,
            apiKeyId: authContext.apiKeyId,
            authMode: authContext.authMode,
            query,
            spaceIds: space_ids,
            mode: mode ?? 'hybrid',
            topK: top_k ?? 8,
          });
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    retrievalId: result.retrievalId,
                    modeUsed: result.modeUsed,
                    total: result.total,
                    warnings: result.warnings,
                    results: result.results.map((r) => ({
                      chunkId: r.chunkId,
                      document: r.document,
                      page: r.page,
                      sectionHeading: r.sectionHeading,
                      spaceId: r.spaceId,
                      governanceRepresentation: r.governanceRepresentation,
                      isTrainingBlocked: r.isTrainingBlocked,
                      score: r.retrieval.score,
                      text: r.text,
                      evidence: r.evidence,
                    })),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 14: mi_get_evidence
    server.tool(
      'mi_get_evidence',
      'Retrieve a specific verified evidence record after enforcing current tenant, space, and governance authorization.',
      {
        evidence_id: z.string().trim().min(1).max(128).describe('Evidence ID (ev_...).'),
      },
      async ({evidence_id}) => {
        try {
          if (!retrievalService || !spacesService) {
            throw new Error('Model Intelligence Evidence service is not enabled.');
          }
          const found = await retrievalService.store.getEvidenceById(tenantId, evidence_id);
          if (found.forbidden) {
            throw new Error('Access denied: evidence belongs to another workspace.');
          }
          if (!found.evidence) {
            throw new Error('Evidence record not found.');
          }
          const ev = found.evidence;
          const spaceIdMeta =
            typeof ev.evidenceMetadata?.spaceId === 'string' && ev.evidenceMetadata.spaceId
              ? ev.evidenceMetadata.spaceId
              : null;

          // Fail-closed re-authorization against Phase 3 governance
          let authorized = false;
          let requiresRedacted = false;
          if (spaceIdMeta) {
            const auth = await authorizeKnowledgeAccess(spacesService.store, {
              tenantId,
              spaceId: spaceIdMeta,
              artifactVersionId: ev.artifactVersionId,
              apiKeyId: authContext.apiKeyId,
              authMode: authContext.authMode,
              projectId,
              purpose: 'retrieval',
            });
            authorized = auth.authorized;
            requiresRedacted = Boolean(auth.requiresRedactedView);
          } else {
            const memberships = await spacesService.listDocumentMemberships(
              tenantId,
              ev.artifactVersionId
            );
            for (const m of memberships) {
              const auth = await authorizeKnowledgeAccess(spacesService.store, {
                tenantId,
                spaceId: m.spaceId,
                artifactVersionId: ev.artifactVersionId,
                apiKeyId: authContext.apiKeyId,
                authMode: authContext.authMode,
                projectId,
                purpose: 'retrieval',
              });
              if (auth.authorized) {
                authorized = true;
                if (auth.requiresRedactedView) requiresRedacted = true;
                break;
              }
            }
          }

          if (!authorized) {
            throw new Error('Access denied: evidence is excluded or unauthorized by governance policy.');
          }

          const payload = {
            evidenceId: ev.evidenceId,
            artifactId: ev.artifactId,
            artifactVersionId: ev.artifactVersionId,
            extractionId: ev.extractionId,
            chunkId: ev.chunkId,
            blockIds: ev.blockIds,
            pageNumber: ev.pageNumber,
            sectionHeading: ev.sectionHeading,
            classification: ev.classification,
            governanceRepresentation:
              ev.evidenceMetadata?.governanceRepresentation ?? (requiresRedacted ? 'redacted' : 'included'),
            isTrainingBlocked: Boolean(ev.evidenceMetadata?.isTrainingBlocked),
            sourceSha256: ev.evidenceMetadata?.sourceSha256 ?? null,
            sourceText:
              requiresRedacted && ev.evidenceMetadata?.governanceRepresentation !== 'redacted'
                ? '[Redacted document — original unredacted evidence text suppressed]'
                : ev.sourceText,
          };

          return {
            content: [{type: 'text', text: JSON.stringify(payload, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 15: mi_list_workspaces
    server.tool(
      'mi_list_workspaces',
      'List authorized AI Workspaces configured for the authenticated tenant.',
      {},
      async () => {
        try {
          if (!workspaceService) {
            throw new Error('AI Workspace service is not enabled.');
          }
          const workspaces = await workspaceService.listWorkspaces({
            tenantId,
            projectId,
            apiKeyId: authContext.apiKeyId,
            authMode: authContext.authMode,
          });
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    workspaces: workspaces.map((w) => ({
                      workspaceId: w.workspaceId,
                      name: w.name,
                      description: w.description,
                      status: w.status,
                      modelId: w.modelId,
                      spaceIds: w.spaceIds,
                      behaviorMode: w.behaviorConfig.mode,
                    })),
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 16: mi_get_workspace
    server.tool(
      'mi_get_workspace',
      'Get configuration metadata (bound Knowledge Spaces, retrieval mode, behavior mode) for an authorized AI Workspace.',
      {
        workspace_id: z.string().trim().min(1).max(128).describe('AI Workspace ID (ws_...).'),
      },
      async ({workspace_id}) => {
        try {
          if (!workspaceService) {
            throw new Error('AI Workspace service is not enabled.');
          }
          const ws = await workspaceService.getWorkspace(
            {
              tenantId,
              projectId,
              apiKeyId: authContext.apiKeyId,
              authMode: authContext.authMode,
            },
            workspace_id
          );
          return {
            content: [{type: 'text', text: JSON.stringify({workspace: ws}, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 17: mi_ask
    server.tool(
      'mi_ask',
      'Ask a grounded question inside an authorized AI Workspace and receive an answer with validated citations and confidence.',
      {
        workspace_id: z.string().trim().min(1).max(128).describe('AI Workspace ID (ws_...).'),
        question: z.string().trim().min(1).max(4000).describe('Question to answer using authorized workspace knowledge.'),
        conversation_id: z.string().trim().min(1).max(128).optional().describe('Optional existing conversation ID (conv_...).'),
      },
      async ({workspace_id, question, conversation_id}) => {
        try {
          if (!workspaceService) {
            throw new Error('AI Workspace service is not enabled.');
          }
          if (rateLimiter) {
            const rl = await rateLimiter.checkAsync(`mi_ask:${tenantId}`);
            if (!rl.allowed) {
              throw new Error('Rate limit exceeded for this workspace.');
            }
          }
          const answer = await workspaceService.chat({
            principal: {
              tenantId,
              projectId,
              apiKeyId: authContext.apiKeyId,
              authMode: authContext.authMode,
            },
            workspaceId: workspace_id,
            question,
            conversationId: conversation_id ?? null,
          });
          return {
            content: [{type: 'text', text: JSON.stringify(answer, null, 2)}],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // TOOL 18: invoke_model (Phase 9 — invoke a tenant's connected BYOM/local/custom_http model)
    server.tool(
      'invoke_model',
      'Invoke a connected model registered in this workspace via OriginZero Model Studio (supports OpenAI, Anthropic, Gemini, Ollama, OpenAI-compatible, and custom_http). Requires a passing test-connection.',
      {
        modelId: z.string().trim().min(1).max(128).describe('Connected model ID (mdl_...).'),
        prompt: z.string().trim().min(1).max(16000).describe('Prompt to send to the model.'),
        maxTokens: z.number().int().min(1).max(8192).optional().describe('Optional maximum output tokens.'),
      },
      async ({modelId, prompt, maxTokens}) => {
        const formatInvokeError = (error: string, code: string) => ({
          isError: true as const,
          content: [{type: 'text' as const, text: JSON.stringify({error, code}, null, 2)}],
        });

        try {
          if (!modelsService) {
            return formatInvokeError(
              'Model Gateway service is not enabled on this deployment.',
              'PROVIDER_DISABLED'
            );
          }
          if (rateLimiter) {
            const rl = await rateLimiter.checkAsync(`invoke_model:${tenantId}`);
            if (!rl.allowed) {
              return formatInvokeError('Rate limit exceeded for this workspace.', 'RATE_LIMITED');
            }
          }
          const quota = await checkRetrievalAllowance(authContext.orgId || tenantId);
          if (!quota.allowed) {
            return formatInvokeError(quota.reason || 'Monthly quota reached.', 'QUOTA_EXCEEDED');
          }

          const model = await modelsService.getModel(tenantId, modelId);
          if (!model) {
            return formatInvokeError(
              'Model not found or access denied for this workspace.',
              'MODEL_NOT_FOUND'
            );
          }

          const writeInvokeAudit = async (
            outcome: 'ALLOWED' | 'DENIED' | 'ERROR',
            metadata: Record<string, unknown>
          ) => {
            if (!modelsService.store || typeof modelsService.store.logAudit !== 'function') {
              return;
            }
            await modelsService.store
              .logAudit({
                tenantId,
                resourceType: 'model',
                resourceId: model.modelId,
                action: 'mcp_invoke_model',
                actorType: 'api_key',
                actorId: apiKeyId || 'mcp',
                outcome,
                metadata: {
                  provider: model.provider,
                  modelName: model.modelName,
                  ...metadata,
                },
              })
              .catch(() => {});
          };

          if (model.isEnabled === false) {
            await writeInvokeAudit('DENIED', {errorCode: 'PROVIDER_DISABLED'});
            return formatInvokeError(
              `Provider "${model.provider}" for model "${model.displayName}" is disabled.`,
              'PROVIDER_DISABLED'
            );
          }
          if (isNoProviderMode() && !isLocalModelProvider(model.provider)) {
            await writeInvokeAudit('DENIED', {errorCode: 'NO_PROVIDER_MODE'});
            const errPayload = formatNoProviderModeError(`invoke_model on provider "${model.provider}"`);
            return {
              isError: true,
              content: [{type: 'text', text: JSON.stringify(errPayload, null, 2)}],
            };
          }
          if (model.lastTestStatus !== 'ok') {
            await writeInvokeAudit('DENIED', {errorCode: 'MODEL_NOT_TESTED'});
            return formatInvokeError(
              `Model "${model.displayName}" has not passed a connection test yet. Run test-connection before invoking via MCP.`,
              'MODEL_NOT_TESTED'
            );
          }

          try {
            const {response} = await modelsService.complete({
              tenantId,
              modelId,
              messages: [{role: 'user', content: prompt}],
              maxOutputTokens: maxTokens,
            });
            await writeInvokeAudit('ALLOWED', {
              latencyMs: response.latencyMs,
              inputTokens: response.usage?.inputTokens ?? null,
              outputTokens: response.usage?.outputTokens ?? null,
            });
            const hasUsage =
              response.usage &&
              (response.usage.inputTokens !== null || response.usage.outputTokens !== null);
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      text: response.content,
                      model: model.modelName,
                      modelId: model.modelId,
                      provider: response.provider,
                      latencyMs: response.latencyMs,
                      ...(hasUsage ? {usage: response.usage} : {}),
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err) {
            const rawCode =
              err && typeof err === 'object' && 'code' in err && typeof (err as any).code === 'string'
                ? (err as any).code
                : 'INVOKE_MODEL_FAILED';
            const mappedCode =
              rawCode === 'LITELLM_DISABLED' ||
              rawCode === 'LLAMAFACTORY_DISABLED' ||
              rawCode === 'MODEL_DISABLED'
                ? 'PROVIDER_DISABLED'
                : rawCode === 'PROVIDER_UNREACHABLE' ||
                    rawCode === 'PROVIDER_TIMEOUT' ||
                    rawCode === 'SSRF_BLOCKED'
                  ? 'ENDPOINT_UNREACHABLE'
                  : rawCode;
            await writeInvokeAudit('ERROR', {errorCode: mappedCode});
            return formatInvokeError(toSafeToolErrorMessage(err), mappedCode);
          }
        } catch (err) {
          return formatInvokeError(toSafeToolErrorMessage(err), 'INVOKE_MODEL_FAILED');
        }
      }
    );

    // TOOL 19: create_distillation_job (Phase 10 — Distillation Bridge)
    server.tool(
      'create_distillation_job',
      'Create a Distillation Bridge job to generate a grounded, governance-pending training dataset from a verified Knowledge Space or dataset using a connected teacher model. Requires ORIGINZERO_DISTILLATION_ENABLED=true.',
      {
        teacherModelId: z.string().trim().min(1).max(128).describe('Connected teacher model ID (mdl_...).'),
        sourceSpaceId: z.string().trim().min(1).max(128).optional().describe('Source Knowledge Space ID (spc_...). Provide either sourceSpaceId or sourceDatasetId.'),
        sourceDatasetId: z.string().trim().min(1).max(128).optional().describe('Source governed dataset ID (ds_...). Provide either sourceSpaceId or sourceDatasetId.'),
        taskType: z.enum(['instruction', 'chat', 'qa']).describe('Distillation task template type.'),
        targetRecordCount: z.number().int().min(1).max(10000).describe('Target number of records to generate.'),
        studentName: z.string().trim().min(1).max(128).optional().describe('Optional student model/dataset name.'),
        autoTrain: z.boolean().optional().describe('Automatically submit LLaMA-Factory fine-tuning when enabled and records are approved.'),
        autoEval: z.boolean().optional().describe('Automatically run student vs teacher evaluation after training.'),
      },
      async ({
        teacherModelId,
        sourceSpaceId,
        sourceDatasetId,
        taskType,
        targetRecordCount,
        studentName,
        autoTrain,
        autoEval,
      }) => {
        try {
          if (!distillationService || !distillationService.isEnabled()) {
            throw new Error(
              'Distillation bridge is disabled on this deployment. Set ORIGINZERO_DISTILLATION_ENABLED=true to enable.'
            );
          }
          if (rateLimiter) {
            const rl = await rateLimiter.checkAsync(`create_distillation_job:${tenantId}`);
            if (!rl.allowed) {
              throw new Error('Rate limit exceeded for this workspace.');
            }
          }
          const job = await distillationService.createJob({
            tenantId,
            projectId,
            teacherModelId,
            sourceSpaceId: sourceSpaceId ?? null,
            sourceDatasetId: sourceDatasetId ?? null,
            taskType,
            targetRecordCount,
            studentName,
            autoTrain: Boolean(autoTrain),
            autoEval: Boolean(autoEval),
          });
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    jobId: job.jobId,
                    status: job.status,
                    statusUrl: `/api/model-intelligence/distillation/jobs/${job.jobId}`,
                  },
                  null,
                  2
                ),
              },
            ],
          };
        } catch (err) {
          throw new Error(toSafeToolErrorMessage(err));
        }
      }
    );

    // PHASE 11 EXTENDED PLATFORM TOOLS (behind ORIGINZERO_MCP_EXTENDED_TOOLS=true)
    if (isMcpExtendedToolsEnabled()) {
      const formatMcpError = (err: unknown, fallbackCode = 'MCP_TOOL_ERROR') => {
        const message = toSafeToolErrorMessage(err);
        const code =
          err && typeof err === 'object' && 'code' in err && typeof (err as any).code === 'string'
            ? (err as any).code
            : fallbackCode;
        return {
          isError: true,
          content: [{type: 'text' as const, text: JSON.stringify({error: message, code}, null, 2)}],
        };
      };

      const checkToolQuota = async (toolName: string) => {
        if (rateLimiter) {
          const rl = await rateLimiter.checkAsync(`${toolName}:${tenantId}`);
          if (!rl.allowed) {
            const err = new Error('Rate limit exceeded for this workspace.') as Error & {code?: string};
            err.code = 'RATE_LIMITED';
            throw err;
          }
        }
      };

      // EXT 1: watch_topic
      server.tool(
        'watch_topic',
        'Subscribe to a fact-delta watch for a topic and source URLs using the existing WatchService (enforces maxWatches quota).',
        {
          topic: z.string().trim().min(1).max(300).describe('Topic label to watch.'),
          sources: z.array(z.string().trim().min(1).max(2048)).max(10).optional().describe('Source HTTP(S) URLs to monitor for changes.'),
          cadence: z.enum(['hourly', 'daily', 'weekly']).optional().describe('Check cadence (default daily).'),
        },
        async ({topic, sources, cadence}) => {
          try {
            await checkToolQuota('watch_topic');
            if (!watchService) {
              return formatMcpError(Object.assign(new Error('Watch service is not enabled on this deployment.'), {code: 'SERVICE_UNAVAILABLE'}));
            }
            const url = sources?.[0];
            if (!url) {
              return formatMcpError(
                Object.assign(new Error('At least one source HTTP(S) URL is required in sources[] to create a watch.'), {
                  code: 'VALIDATION_ERROR',
                })
              );
            }
            const created = await watchService.createWatch({
              tenantId,
              projectId,
              url,
              watchType: 'topic',
              label: topic,
              topicQuery: topic,
              cadence: cadence ?? 'daily',
            });
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      watchId: created.watch.watchId,
                      status: created.watch.status,
                      nextCheckAt: created.watch.target?.nextCheckAt ?? null,
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'WATCH_CREATE_FAILED');
          }
        }
      );

      // EXT 2: get_fact_deltas
      server.tool(
        'get_fact_deltas',
        'Retrieve recent signed fact-delta records with provenance certificate verification status.',
        {
          watchId: z.string().trim().min(1).max(128).optional().describe('Optional watch ID (wtc_...).'),
          since: z.string().trim().min(1).max(64).optional().describe('Optional ISO-8601 timestamp lower bound.'),
          limit: z.number().int().min(1).max(200).optional().describe('Maximum deltas to return (default 25).'),
        },
        async ({watchId, since, limit}) => {
          try {
            await checkToolQuota('get_fact_deltas');
            if (!watchService) {
              return formatMcpError(Object.assign(new Error('Watch service is not enabled on this deployment.'), {code: 'SERVICE_UNAVAILABLE'}));
            }
            const deltas = watchId
              ? await watchService.listDeltasForWatch(tenantId, watchId, {since, limit: limit ?? 25})
              : await watchService.store.listDeltasForTenant(tenantId, {since, limit: limit ?? 25});
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      deltas: deltas.map((d) => ({
                        ...d,
                        provenanceCertificate: {
                          hmac: d.certificateHmac,
                          verified: watchService.verifyDelta(d),
                        },
                      })),
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'FACT_DELTAS_ERROR');
          }
        }
      );

      // EXT 3: query_knowledge_space
      server.tool(
        'query_knowledge_space',
        'Run governed hybrid retrieval over a specific Knowledge Space and return ranked chunks with citations.',
        {
          spaceId: z.string().trim().min(1).max(128).describe('Knowledge Space ID (spc_...).'),
          query: z.string().trim().min(1).max(2000).describe('Search query.'),
          topK: z.number().int().min(1).max(25).optional().describe('Maximum results to return (default 8).'),
        },
        async ({spaceId, query, topK}) => {
          try {
            await checkToolQuota('query_knowledge_space');
            if (!retrievalService) {
              return formatMcpError(Object.assign(new Error('Retrieval service is not enabled on this deployment.'), {code: 'SERVICE_UNAVAILABLE'}));
            }
            const res = await retrievalService.search({
              tenantId,
              projectId,
              apiKeyId: authContext.apiKeyId,
              authMode: authContext.authMode,
              query,
              spaceIds: [spaceId],
              mode: 'hybrid',
              topK: topK ?? 8,
            });
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      retrievalId: res.retrievalId,
                      spaceId,
                      total: res.total,
                      results: res.results.map((r) => ({
                        chunkId: r.chunkId,
                        document: r.document,
                        score: r.retrieval.score,
                        text: r.text,
                        evidence: r.evidence,
                        isTrainingBlocked: r.isTrainingBlocked,
                      })),
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'RETRIEVAL_ERROR');
          }
        }
      );

      // EXT 4: generate_dataset (records ALWAYS enter as pending_review — never auto-approved)
      server.tool(
        'generate_dataset',
        'Generate a new governed dataset from a Knowledge Space. All records enter as pending_review and require human approval.',
        {
          spaceId: z.string().trim().min(1).max(128).describe('Source Knowledge Space ID (spc_...).'),
          format: z.enum(['instruction', 'chat', 'qa']).optional().describe('Dataset format (default instruction).'),
          maxRecords: z.number().int().min(1).max(500).optional().describe('Maximum records to generate (default 25).'),
        },
        async ({spaceId, format, maxRecords}) => {
          try {
            await checkToolQuota('generate_dataset');
            if (!datasetService) {
              return formatMcpError(Object.assign(new Error('Dataset service is not enabled on this deployment.'), {code: 'SERVICE_UNAVAILABLE'}));
            }
            const datasetType = format === 'qa' ? 'qa' : 'instruction';
            const ds = await datasetService.createDataset({
              tenantId,
              projectId,
              name: `MCP Generated (${format ?? 'instruction'})`,
              description: `Generated via MCP generate_dataset from space ${spaceId}. Records pending human review.`,
              datasetType,
            });
            const drafts = await datasetService.generator.generateFromSpace({
              tenantId,
              spaceId,
              datasetType,
              maxRecords: maxRecords ?? 25,
            });
            const governed = drafts.filter(
              (d) => !d.sourceMetadata.isTrainingBlocked && d.sourceMetadata.governanceState === 'INCLUDED'
            );
            const version = await datasetService.store.createVersion({
              datasetId: ds.datasetId,
              tenantId,
              versionNumber: 1,
              recordCount: governed.length,
              manifest: {
                generator: 'OriginZero MCP generate_dataset',
                spaceId,
                format: format ?? 'instruction',
                autoApproved: false,
                generatedAt: new Date().toISOString(),
              },
            });
            for (const d of governed) {
              await datasetService.store.saveRecord({
                datasetId: ds.datasetId,
                versionId: version.versionId,
                tenantId,
                externalId: d.externalId,
                prompt: d.prompt,
                completion: d.completion,
                context: d.context,
                sourceUrl: d.sourceUrl ?? null,
                sourceFactId: d.sourceFactId ?? null,
                sourceMetadata: d.sourceMetadata as unknown as Record<string, unknown>,
                qualityScores: d.qualityScores,
                validationStatus: 'pending_review',
                reviewNotes: 'Generated via MCP — requires human approval before training export.',
              });
            }
            await datasetService.store.updateDatasetStatus(tenantId, ds.datasetId, 'ready');
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      datasetId: ds.datasetId,
                      versionId: version.versionId,
                      recordCount: governed.length,
                      validationStatus: 'pending_review',
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'DATASET_GENERATE_FAILED');
          }
        }
      );

      // EXT 5: run_evaluation
      server.tool(
        'run_evaluation',
        'Run the evaluation suite against a connected model using a governed dataset version.',
        {
          modelId: z.string().trim().min(1).max(128).describe('Connected model ID (mdl_...).'),
          suiteId: z.string().trim().min(1).max(128).optional().describe('Optional dataset/suite ID to evaluate against.'),
        },
        async ({modelId, suiteId}) => {
          try {
            await checkToolQuota('run_evaluation');
            if (!evaluationService || !datasetService) {
              return formatMcpError(Object.assign(new Error('Evaluation service is not enabled on this deployment.'), {code: 'SERVICE_UNAVAILABLE'}));
            }
            let targetDatasetId = suiteId?.trim() || '';
            if (!targetDatasetId) {
              const allDatasets = await datasetService.listDatasets(tenantId, projectId);
              targetDatasetId = allDatasets[0]?.datasetId ?? '';
            }
            if (!targetDatasetId) {
              return formatMcpError(Object.assign(new Error('No dataset found for evaluation. Provide suiteId or generate a dataset first.'), {code: 'DATASET_NOT_FOUND'}));
            }
            const versions = await datasetService.store.listVersions(tenantId, targetDatasetId);
            if (!versions[0]) {
              return formatMcpError(Object.assign(new Error('Dataset has no versions to evaluate.'), {code: 'VERSION_NOT_FOUND'}));
            }
            const run = await evaluationService.runEvaluation({
              tenantId,
              projectId,
              name: `MCP Eval (${modelId})`,
              datasetId: targetDatasetId,
              versionId: versions[0].versionId,
              modelId,
            });
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({evalRunId: run.runId, status: run.status}, null, 2),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'EVALUATION_FAILED');
          }
        }
      );

      // EXT 7: submit_finetune
      server.tool(
        'submit_finetune',
        'Submit a fine-tuning job for a connected model and governed dataset via the existing FinetuningService.',
        {
          modelId: z.string().trim().min(1).max(128).describe('Connected base model ID (mdl_...).'),
          datasetId: z.string().trim().min(1).max(128).describe('Approved dataset ID (ds_...).'),
          method: z.enum(['lora', 'qlora', 'full']).optional().describe('Training method hint (default lora).'),
        },
        async ({modelId, datasetId, method}) => {
          try {
            await checkToolQuota('submit_finetune');
            if (!finetuningService) {
              return formatMcpError(Object.assign(new Error('Fine-tuning service is not enabled on this deployment.'), {code: 'SERVICE_UNAVAILABLE'}));
            }
            if (isNoProviderMode() && modelsService) {
              const model = await modelsService.getModel(tenantId, modelId);
              if (model && !isLocalModelProvider(model.provider)) {
                return {
                  isError: true,
                  content: [{type: 'text', text: JSON.stringify(formatNoProviderModeError(`submit_finetune on provider "${model.provider}"`), null, 2)}],
                };
              }
            }
            const job = await finetuningService.createJob({
              tenantId,
              projectId,
              modelId,
              datasetId,
              suffix: method ? `mcp-${method}` : 'mcp-lora',
            });
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({jobId: job.jobId, status: job.status}, null, 2),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'FINETUNE_SUBMIT_FAILED');
          }
        }
      );

      // EXT 8: get_platform_status
      server.tool(
        'get_platform_status',
        'Return a self-describing capability, quota, and resource snapshot for the calling tenant.',
        {},
        async () => {
          try {
            await checkToolQuota('get_platform_status');
            let planCode = 'FREE';
            let maxWatches = 5;
            let monthlyRequests = 0;
            if (commercialStore) {
              try {
                const sub = await commercialStore.getOrCreateSubscription(tenantId);
                planCode = sub.planCode;
                const plan = await commercialStore.getPlan(sub.planCode);
                if (plan) {
                  maxWatches = plan.maxWatches ?? 5;
                  monthlyRequests = plan.includedRequests ?? 0;
                }
              } catch {
                // Best-effort plan lookup
              }
            }
            const watches = watchService ? await watchService.listWatches(tenantId, projectId).catch(() => []) : [];
            const datasets = datasetService ? await datasetService.listDatasets(tenantId, projectId).catch(() => []) : [];
            let staleCount = 0;
            if (datasetService) {
              for (const ds of datasets.slice(0, 20)) {
                const summary = await datasetService.getStalenessSummary(tenantId, ds.datasetId).catch(() => null);
                if (summary && summary.staleRecords > 0) staleCount += 1;
              }
            }
            const models = modelsService ? await modelsService.listModels(tenantId, {includeDisabled: false}).catch(() => []) : [];
            const localModels = models.filter((m) => isLocalModelProvider(m.provider)).length;
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      planCode,
                      quotas: {
                        maxWatches,
                        monthlyRequestLimit: monthlyRequests,
                      },
                      watches: {
                        active: watches.filter((w) => w.status === 'active').length,
                        max: maxWatches,
                      },
                      datasets: {
                        count: datasets.length,
                        staleCount,
                      },
                      models: {
                        connected: models.length,
                        local: localModels,
                      },
                      features: {
                        watches: Boolean(watchService),
                        distillation: Boolean(distillationService?.isEnabled()),
                        browserActions: engine.browserRenderer.mode !== 'disabled',
                        mcpExtendedTools: isMcpExtendedToolsEnabled(),
                        noProviderMode: isNoProviderMode(),
                      },
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          } catch (err) {
            return formatMcpError(err, 'PLATFORM_STATUS_ERROR');
          }
        }
      );
    }

    // RESOURCES
    server.resource(
      'capabilities',
      'originzero://capabilities',
      {
        description: 'OriginZero intelligent retrieval pipeline capabilities and routing tiers.',
        mimeType: 'application/json',
      },
      async () => {
        return {
          contents: [
            {
              uri: 'originzero://capabilities',
              mimeType: 'application/json',
              text: JSON.stringify(
                {
                  platform: 'OriginZero',
                  architecture: 'GHOST -> LITE -> EDGE -> LIVE',
                  tiers: {
                    ghost: 'Edge memory and Valkey cache layer',
                    lite: 'Direct HTTP retrieval & Readability extraction',
                    edge: 'Quality scoring, alternate feed detection & extraction rescue',
                    live: 'Isolated Playwright Chromium browser rendering fallback',
                  },
                },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    const mcpEndpointDisplay = options.appPublicUrl
      ? `${options.appPublicUrl.replace(/\/$/, '')}/mcp`
      : 'https://<your-originzero-host>/mcp';

    server.resource(
      'documentation',
      'originzero://documentation',
      {
        description: 'Quickstart integration guide for OriginZero MCP.',
        mimeType: 'text/markdown',
      },
      async () => {
        return {
          contents: [
            {
              uri: 'originzero://documentation',
              mimeType: 'text/markdown',
              text: `# OriginZero MCP Integration\n\nOriginZero provides unified web retrieval infrastructure for AI applications via Model Context Protocol.\n\nAuthentication is header-only (\`Authorization: Bearer <API_KEY>\` or \`X-API-Key: <API_KEY>\`). Query-string API keys are rejected.\n\n\`\`\`json\n{\n  "mcpServers": {\n    "originzero": {\n      "url": "${mcpEndpointDisplay}",\n      "headers": {\n        "Authorization": "Bearer YOUR_ORIGINZERO_API_KEY"\n      }\n    }\n  }\n}\n\`\`\`\n`,
            },
          ],
        };
      }
    );

    // PROMPTS
    server.prompt(
      'research_url',
      'Research and extract structured intelligence from a URL using OriginZero.',
      {
        url: z.string().trim().min(1).max(2048).describe('Target URL to research'),
      },
      async ({url}) => {
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Please research ${url} by calling the OriginZero retrieve_url and extract_structured_data tools. Analyze the extracted contents, source freshness, and main topics. If extended MCP tools are enabled, you may also call watch_topic to track future fact deltas or query_knowledge_space to cross-check internal evidence.`,
              },
            },
          ],
        };
      }
    );

    server.prompt(
      'train_local_model',
      'Walk through the end-to-end local model training loop: query_knowledge_space -> generate_dataset -> submit_finetune -> run_evaluation.',
      {
        spaceId: z.string().trim().min(1).max(128).describe('Source Knowledge Space ID (spc_...).'),
        modelId: z.string().trim().min(1).max(128).describe('Target local base model ID (mdl_...).'),
        topic: z.string().trim().min(1).max(200).optional().describe('Focus query/topic for verifying space coverage.'),
      },
      async ({spaceId, modelId, topic}) => {
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: [
                  `Walk through training a local model (${modelId}) from Knowledge Space ${spaceId}:`,
                  `1. Call query_knowledge_space with spaceId "${spaceId}" and query "${topic || 'key domain concepts'}" to verify approved evidence exists.`,
                  `2. Call generate_dataset with spaceId "${spaceId}" and format "instruction". Remind the user that generated records enter as pending_review and must be approved before export.`,
                  `3. Once approved records exist, call submit_finetune with modelId "${modelId}", the generated datasetId, and method "lora".`,
                  `4. Call run_evaluation with modelId "${modelId}" and the datasetId to record quality metrics.`,
                ].join('\n'),
              },
            },
          ],
        };
      }
    );

    return server;
  }

  // Create Express Router for /mcp
  const router = express.Router();

  // Middleware: Authenticate every MCP request
  router.use(async (req: Request, res: Response, next) => {
    // If request is a browser navigating to the /mcp page (GET with Accept: text/html and no MCP auth headers),
    // skip MCP API handler and pass down to the SPA frontend handler.
    const acceptHeader = (req.header('accept') || '').toLowerCase();
    if (
      req.method === 'GET' &&
      acceptHeader.includes('text/html') &&
      !acceptHeader.includes('text/event-stream') &&
      !req.header('mcp-session-id') &&
      !req.header('authorization') &&
      !req.header('x-api-key')
    ) {
      return next('router');
    }

    // DNS rebinding and host validation (require syntactically valid Host header)
    const rawHost = (req.header('host') || '').split(',')[0].trim().toLowerCase();
    if (!rawHost || !/^[a-z0-9.\[\]-]+(:\d+)?$/i.test(rawHost)) {
      return res.status(400).json({error: 'Missing or invalid Host header.', code: 'INVALID_HOST'});
    }

    const authContext = await authenticateMcpRequestAsync(req, authRegistry);
    if (!authContext) {
      return res.status(401).json({
        error:
          'Unauthorized: Valid OriginZero API key required in Authorization: Bearer or X-API-Key header.',
        code: 'UNAUTHORIZED',
      });
    }

    // Rate limiting per tenant/org scope
    if (rateLimiter) {
      const rateScope = authContext.orgId || authContext.tenantId;
      const rate = await rateLimiter.checkAsync(rateScope);
      res.setHeader('X-RateLimit-Limit', String(rate.limit));
      res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      if (!rate.allowed) {
        return res.status(429).json({
          error: 'Rate limit exceeded for this API key.',
          code: 'RATE_LIMITED',
        });
      }
    }

    (req as Request & {mcpAuth?: McpAuthenticatedContext}).mcpAuth = authContext;
    next();
  });

  function createStatefulTransport(authContext: McpAuthenticatedContext): StreamableHTTPServerTransport {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      enableJsonResponse: true,
      onsessioninitialized: (sessionId) => {
        registerSession(sessionId, transport, authContext);
      },
      onsessionclosed: (sessionId) => {
        activeSessions.delete(sessionId);
      },
    });
    return transport;
  }

  // GET /mcp (SSE stream connection or existing session attachment)
  router.get('/', async (req: Request, res: Response) => {
    const authContext = (req as Request & {mcpAuth: McpAuthenticatedContext}).mcpAuth;
    const reqSessionId =
      req.header('mcp-session-id') ||
      (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);

    let transport: StreamableHTTPServerTransport;
    if (reqSessionId) {
      const check = verifySessionOwnership(reqSessionId, authContext);
      if (!check.ok) {
        return res.status(check.status).json({error: check.message, code: check.code});
      }
      transport = check.session.transport;
    } else {
      const serverInstance = buildMcpInstance(authContext);
      transport = createStatefulTransport(authContext);
      try {
        await serverInstance.connect(transport);
      } catch {
        if (!res.headersSent) {
          return res.status(500).json({error: 'Internal MCP connection error.'});
        }
        return;
      }
    }

    try {
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({error: 'Internal MCP connection error.'});
      }
    }
  });

  // POST /mcp (Streamable HTTP client POST messages)
  router.post('/', async (req: Request, res: Response) => {
    const authContext = (req as Request & {mcpAuth: McpAuthenticatedContext}).mcpAuth;
    const reqSessionId =
      req.header('mcp-session-id') ||
      (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);

    let transport: StreamableHTTPServerTransport | undefined;
    if (reqSessionId) {
      const check = verifySessionOwnership(reqSessionId, authContext);
      if (!check.ok) {
        return res.status(check.status).json({
          jsonrpc: '2.0',
          error: {
            code: check.status === 403 ? -32003 : -32001,
            message: check.message,
          },
          id: req.body?.id ?? null,
        });
      }
      transport = check.session.transport;
    }

    if (!transport) {
      const serverInstance = buildMcpInstance(authContext);
      const isInitRequest = req.body?.method === 'initialize';

      if (isInitRequest) {
        transport = createStatefulTransport(authContext);
        await serverInstance.connect(transport);
      } else {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        await serverInstance.connect(transport);
      }
    }

    try {
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({error: 'Internal MCP execution error.'});
      }
    }
  });

  // DELETE /mcp (Session termination)
  router.delete('/', async (req: Request, res: Response) => {
    const authContext = (req as Request & {mcpAuth: McpAuthenticatedContext}).mcpAuth;
    const reqSessionId =
      req.header('mcp-session-id') ||
      (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);
    if (!reqSessionId) {
      return res.status(400).json({error: 'Missing session ID.', code: 'INVALID_REQUEST'});
    }

    const check = verifySessionOwnership(reqSessionId, authContext);
    if (!check.ok) {
      return res.status(check.status).json({error: check.message, code: check.code});
    }

    await check.session.transport.close();
    activeSessions.delete(reqSessionId);
    return res.status(200).json({ok: true, message: 'Session closed.'});
  });

  return {
    router,
    activeSessions,
    buildMcpInstance,
    async close() {
      const sessions = Array.from(activeSessions.values());
      activeSessions.clear();
      await Promise.allSettled(sessions.map((s) => s.transport.close()));
    },
  };
}
