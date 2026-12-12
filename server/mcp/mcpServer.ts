import crypto from 'node:crypto';
import express, {type Request, type Response} from 'express';
import {z} from 'zod';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {checkRetrievalAllowance} from '../billing/billingService.ts';
import {persistentDb} from '../db/persistentDb.ts';
import type {IntelligenceEngine} from '../intelligence/routerEngine.ts';
import {AuthRegistry, extractBearerOrApiKey} from '../security/auth.ts';
import type {TenantRateLimiter} from '../security/rateLimiter.ts';

export interface McpServerOptions {
  engine: IntelligenceEngine;
  authRegistry: AuthRegistry;
  rateLimiter?: TenantRateLimiter;
  appPublicUrl?: string;
  allowLoopbackForTests?: boolean;
}

export interface McpAuthenticatedContext {
  tenantId: string;
  orgId: string | null;
  projectId: string | null;
  apiKeyId: string | null;
  keyLabel?: string;
}

/**
 * Resolves and authenticates an incoming MCP request using OriginZero's existing API key registry.
 * Header-only credentials (Authorization Bearer or X-API-Key). Query-string API keys are rejected.
 */
export function authenticateMcpRequest(
  req: Request,
  authRegistry: AuthRegistry
): McpAuthenticatedContext | null {
  const q = req.query as Record<string, unknown>;
  if (
    (typeof q.apiKey === 'string' && q.apiKey.trim()) ||
    (typeof q.key === 'string' && q.key.trim()) ||
    (typeof q.api_key === 'string' && q.api_key.trim())
  ) {
    return null;
  }

  const rawKey = extractBearerOrApiKey(req);
  if (!rawKey) return null;

  const tenant = authRegistry.verifyApiKey(rawKey);
  if (!tenant) return null;
  if (tenant.authMode !== 'api_key' && tenant.authMode !== 'admin_key') return null;

  return {
    tenantId: tenant.tenantId,
    orgId: tenant.orgId ?? null,
    projectId: tenant.projectId ?? null,
    apiKeyId: tenant.apiKeyId ?? null,
    keyLabel: tenant.label,
  };
}

export function createOriginZeroMcpServer(options: McpServerOptions) {
  const {engine, authRegistry, rateLimiter, allowLoopbackForTests} = options;

  const activeTransports = new Map<
    string,
    {transport: StreamableHTTPServerTransport; tenantId: string; apiKeyId: string | null}
  >();

  function buildMcpInstance(authContext: McpAuthenticatedContext) {
    const server = new McpServer({
      name: 'originzero-mcp',
      version: '1.0.0',
    });

    const tenantId = authContext.tenantId;
    const projectId = authContext.projectId;
    const apiKeyId = authContext.apiKeyId;

    server.tool(
      'retrieve_url',
      'Retrieve information from a website using the OriginZero intelligent retrieval pipeline (GHOST caching -> LITE HTTP -> EDGE quality evaluation -> LIVE browser fallback).',
      {
        url: z.string().describe('Target URL to retrieve (http:// or https://).'),
        freshness: z.enum(['1h', '1d', '7d', 'auto']).optional().describe('Optional freshness requirement.'),
        mode: z.enum(['auto', 'lite', 'live']).optional().describe('Preferred retrieval mode.'),
        include_metadata: z.boolean().optional().describe('Include routing decisions and trace steps.'),
      },
      async ({url, freshness, mode, include_metadata}) => {
        const tenantScope = authContext.orgId || tenantId;
        const allowance = checkRetrievalAllowance(tenantScope);
        if (!allowance.allowed) {
          throw new Error(allowance.reason || 'Retrieval quota or subscription limit exceeded.');
        }

        const policy = freshness === '1h' ? 'max_freshness' : 'balanced';
        const allowBrowser = mode !== 'lite';

        const result = await engine.retrieve({
          tenantId,
          tenantConcurrencyLimit: 12,
          projectId,
          apiKeyId,
          url,
          policy,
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
      }
    );

    server.tool(
      'extract_content',
      'Extract readable website content, title, and clean markdown from a URL.',
      {
        url: z.string().describe('Target URL to extract content from.'),
        include_links: z.boolean().optional().describe('Include discovered hyperlinks.'),
        include_metadata: z.boolean().optional().describe('Include metadata and quality scores.'),
      },
      async ({url, include_metadata}) => {
        const tenantScope = authContext.orgId || tenantId;
        const allowance = checkRetrievalAllowance(tenantScope);
        if (!allowance.allowed) {
          throw new Error(allowance.reason || 'Retrieval quota exceeded.');
        }

        const result = await engine.retrieve({
          tenantId,
          tenantConcurrencyLimit: 12,
          projectId,
          apiKeyId,
          url,
          policy: 'balanced',
          ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
        });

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
                  metadata: include_metadata ? result.structuredJson : undefined,
                },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    server.tool(
      'extract_structured_data',
      'Extract structured information (JSON-LD, OpenGraph, Schema.org) discovered on a webpage.',
      {
        url: z.string().describe('Target URL to inspect for structured data.'),
        format: z.enum(['auto', 'jsonld', 'metadata']).optional().describe('Desired structured data format.'),
      },
      async ({url}) => {
        const tenantScope = authContext.orgId || tenantId;
        const allowance = checkRetrievalAllowance(tenantScope);
        if (!allowance.allowed) {
          throw new Error(allowance.reason || 'Retrieval quota exceeded.');
        }

        const result = await engine.retrieve({
          tenantId,
          tenantConcurrencyLimit: 12,
          projectId,
          apiKeyId,
          url,
          policy: 'balanced',
          ssrfOptions: allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined,
        });

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({url: result.url, structuredData: result.structuredJson || {}}, null, 2),
            },
          ],
        };
      }
    );

    server.tool(
      'check_freshness',
      'Check available freshness indicators and Source Intelligence observations for a URL hostname.',
      {url: z.string().describe('Target URL to check freshness for.')},
      async ({url}) => {
        try {
          const parsedUrl = new URL(url.includes('://') ? url : `https://${url}`);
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
        } catch {
          throw new Error(`Invalid URL format: ${url}`);
        }
      }
    );

    server.tool(
      'inspect_source',
      'Expose Source Intelligence Registry (SIR) domain intelligence and historical reliability.',
      {url: z.string().describe('Target URL or hostname to inspect.')},
      async ({url}) => {
        try {
          const parsedUrl = new URL(url.includes('://') ? url : `https://${url}`);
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
        } catch {
          throw new Error(`Invalid URL format: ${url}`);
        }
      }
    );

    server.tool(
      'get_retrieval_trace',
      'Return the execution trace for a retrieval request ID owned by this API key workspace.',
      {request_id: z.string().describe('OriginZero request ID (e.g., oz_...).')},
      async ({request_id}) => {
        const detail =
          persistentDb.getRetrievalDetail(tenantId, request_id) ||
          (authContext.orgId && authContext.orgId !== tenantId
            ? persistentDb.getRetrievalDetail(authContext.orgId, request_id)
            : null);

        if (!detail) {
          throw new Error('Retrieval request not found or access denied for this workspace.');
        }

        if (projectId && detail.projectId && detail.projectId !== projectId) {
          throw new Error('Retrieval request belongs to another project in this workspace.');
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  requestId: detail.requestId,
                  traceId: detail.traceId,
                  hostname: detail.hostname,
                  url: detail.url,
                  layer: detail.layer,
                  cacheStatus: detail.cacheStatus,
                  latencyMs: detail.latencyMs,
                  qualityScore: detail.qualityScore,
                  retryCount: detail.retryCount,
                  failed: detail.failed,
                  timestamp: detail.timestamp,
                  steps: detail.steps || [],
                  decision: detail.decision || {},
                },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    server.resource(
      'capabilities',
      'originzero://capabilities',
      {description: 'OriginZero intelligent retrieval pipeline capabilities and routing tiers.', mimeType: 'application/json'},
      async () => ({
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
      })
    );

    server.resource(
      'documentation',
      'originzero://documentation',
      {description: 'Quickstart integration guide for OriginZero MCP.', mimeType: 'text/markdown'},
      async () => ({
        contents: [
          {
            uri: 'originzero://documentation',
            mimeType: 'text/markdown',
            text: '# OriginZero MCP\n\nUse header Authorization: Bearer YOUR_API_KEY only (never query string).\n',
          },
        ],
      })
    );

    server.prompt(
      'research_url',
      'Research and extract structured intelligence from a URL using OriginZero.',
      {url: z.string().describe('Target URL to research')},
      async ({url}) => ({
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Please research ${url} by calling the OriginZero retrieve_url and extract_structured_data tools.`,
            },
          },
        ],
      })
    );

    return server;
  }

  const router = express.Router();

  router.use(async (req: Request, res: Response, next) => {
    const hostHeader = (req.header('x-forwarded-host') || req.header('host') || '').toLowerCase();
    if (!hostHeader) {
      return res.status(400).json({error: 'Missing Host header.', code: 'INVALID_HOST'});
    }

    const qParams = req.query as Record<string, unknown>;
    if (
      (typeof qParams.apiKey === 'string' && qParams.apiKey.trim()) ||
      (typeof qParams.key === 'string' && qParams.key.trim()) ||
      (typeof qParams.api_key === 'string' && qParams.api_key.trim())
    ) {
      return res.status(401).json({
        error: 'API keys must be sent via Authorization or X-API-Key headers only (not query string).',
        code: 'UNAUTHORIZED_QUERY_KEY',
      });
    }

    const authContext = authenticateMcpRequest(req, authRegistry);
    if (!authContext) {
      return res.status(401).json({
        error: 'Unauthorized: Valid OriginZero API key required (Bearer token or X-API-Key).',
        code: 'UNAUTHORIZED',
      });
    }

    if (rateLimiter) {
      const rate = await rateLimiter.checkAsync(authContext.tenantId);
      res.setHeader('X-RateLimit-Limit', String(rate.limit));
      res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      if (!rate.allowed) {
        return res.status(429).json({error: 'Rate limit exceeded for this API key.', code: 'RATE_LIMITED'});
      }
    }

    (req as Request & {mcpAuth?: McpAuthenticatedContext}).mcpAuth = authContext;
    next();
  });

  router.get('/', async (req: Request, res: Response) => {
    const authContext = (req as Request & {mcpAuth?: McpAuthenticatedContext}).mcpAuth!;
    const serverInstance = buildMcpInstance(authContext);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      enableJsonResponse: true,
    });

    try {
      await serverInstance.connect(transport);
      const sessId = transport.sessionId;
      if (sessId) {
        activeTransports.set(sessId, {
          transport,
          tenantId: authContext.tenantId,
          apiKeyId: authContext.apiKeyId,
        });
        transport.onclose = () => {
          activeTransports.delete(sessId);
        };
      }
      await transport.handleRequest(req, res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({error: err instanceof Error ? err.message : 'Internal MCP connection error.'});
      }
    }
  });

  router.post('/', async (req: Request, res: Response) => {
    const authContext = (req as Request & {mcpAuth?: McpAuthenticatedContext}).mcpAuth!;
    const serverInstance = buildMcpInstance(authContext);

    const reqSessionId =
      req.header('mcp-session-id') ||
      (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);

    let transport: StreamableHTTPServerTransport | undefined;
    if (reqSessionId) {
      const bound = activeTransports.get(reqSessionId);
      if (!bound) {
        return res.status(404).json({
          jsonrpc: '2.0',
          error: {code: -32001, message: 'Session not found or expired.'},
          id: req.body?.id ?? null,
        });
      }
      if (
        bound.tenantId !== authContext.tenantId ||
        (bound.apiKeyId && authContext.apiKeyId && bound.apiKeyId !== authContext.apiKeyId)
      ) {
        return res.status(403).json({
          jsonrpc: '2.0',
          error: {code: -32003, message: 'Session belongs to a different API key or tenant.'},
          id: req.body?.id ?? null,
        });
      }
      transport = bound.transport;
    }

    if (!transport) {
      const isInitRequest = req.body?.method === 'initialize';
      if (isInitRequest) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          enableJsonResponse: true,
        });
        await serverInstance.connect(transport);
        const sessId = transport.sessionId;
        if (sessId) {
          activeTransports.set(sessId, {
            transport,
            tenantId: authContext.tenantId,
            apiKeyId: authContext.apiKeyId,
          });
          transport.onclose = () => {
            activeTransports.delete(sessId);
          };
        }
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
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({error: err instanceof Error ? err.message : 'Internal MCP execution error.'});
      }
    }
  });

  router.delete('/', async (req: Request, res: Response) => {
    const authContext = (req as Request & {mcpAuth?: McpAuthenticatedContext}).mcpAuth!;
    const reqSessionId =
      req.header('mcp-session-id') ||
      (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);
    if (!reqSessionId) {
      return res.status(400).json({error: 'Missing session ID.', code: 'INVALID_REQUEST'});
    }

    const bound = activeTransports.get(reqSessionId);
    if (!bound) {
      return res.status(404).json({error: 'Session not found.', code: 'SESSION_NOT_FOUND'});
    }
    if (
      bound.tenantId !== authContext.tenantId ||
      (bound.apiKeyId && authContext.apiKeyId && bound.apiKeyId !== authContext.apiKeyId)
    ) {
      return res.status(403).json({
        error: 'Session belongs to a different API key or tenant.',
        code: 'SESSION_FORBIDDEN',
      });
    }
    await bound.transport.close();
    activeTransports.delete(reqSessionId);
    return res.status(200).json({ok: true, message: 'Session closed.'});
  });

  return {
    router,
    activeTransports,
    buildMcpInstance,
  };
}
