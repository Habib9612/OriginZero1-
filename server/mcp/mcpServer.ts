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
import type {TenantContext} from '../types.ts';
import type {TemporalIntelligenceService} from '../temporal/snapshotService.ts';
import {authorizeKnowledgeAccess} from '../model-intelligence/spaces/accessControl.ts';
import type {SpacesService} from '../model-intelligence/spaces/spacesService.ts';
import type {RetrievalService} from '../model-intelligence/retrieval/retrievalService.ts';
import type {WorkspaceService} from '../model-intelligence/workspace/workspaceService.ts';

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
      },
      async ({url, freshness, mode, include_metadata}) => {
        try {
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
            ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
          });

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
                text: `Please research ${url} by calling the OriginZero retrieve_url and extract_structured_data tools. Analyze the extracted contents, source freshness, and main topics.`,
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
