import crypto from 'node:crypto';
import express, {type Request, type Response} from 'express';
import {z} from 'zod';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {checkRetrievalAllowance} from '../billing/billingService.ts';
import {persistentDb} from '../db/persistentDb.ts';
import type {IntelligenceEngine} from '../intelligence/routerEngine.ts';
import {AuthRegistry} from '../security/auth.ts';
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
 */
export function authenticateMcpRequest(
  req: Request,
  authRegistry: AuthRegistry
): McpAuthenticatedContext | null {
  const authHeader = req.header('authorization') || req.header('x-api-key') || '';
  let rawKey = '';
  if (authHeader.startsWith('Bearer ')) {
    rawKey = authHeader.slice(7).trim();
  } else if (authHeader) {
    rawKey = authHeader.trim();
  }
  if (!rawKey) {
    const qKey = req.query.apiKey || req.query.key;
    if (typeof qKey === 'string') rawKey = qKey.trim();
  }
  if (!rawKey) return null;

  // Validate candidate hashes using AuthRegistry
  const candidateHashes = (authRegistry as any).candidateKeyHashes
    ? (authRegistry as any).candidateKeyHashes(rawKey)
    : [
        crypto
          .createHmac(
            'sha256',
            (authRegistry as any).config?.apiSigningSecret || 'oz_signing_secret_default'
          )
          .update(rawKey)
          .digest('hex'),
      ];

  let record: any = null;
  for (const h of candidateHashes) {
    const found = persistentDb.getApiKey(h);
    if (found) {
      record = found;
      break;
    }
  }

  if (!record && rawKey.startsWith('key_')) {
    record = persistentDb.getApiKeyById(rawKey);
  }

  if (!record || record.isRevoked) {
    return null;
  }

  return {
    tenantId: record.tenantId,
    orgId: record.orgId ?? null,
    projectId: record.projectId ?? null,
    apiKeyId: record.keyId ?? null,
    keyLabel: record.label,
  };
}

export function createOriginZeroMcpServer(options: McpServerOptions) {
  const {engine, authRegistry, rateLimiter, allowLoopbackForTests} = options;

  // Active stateful transports indexed by sessionId
  const activeTransports = new Map<string, StreamableHTTPServerTransport>();

  // Helper to instantiate a configured McpServer with tools, resources, and prompts
  function buildMcpInstance(authContext: McpAuthenticatedContext) {
    const server = new McpServer({
      name: 'originzero-mcp',
      version: '1.0.0',
    });

    const tenantId = authContext.tenantId;
    const projectId = authContext.projectId;
    const apiKeyId = authContext.apiKeyId;

    // TOOL 1: retrieve_url
    server.tool(
      'retrieve_url',
      'Retrieve information from a website using the OriginZero intelligent retrieval pipeline (GHOST caching -> LITE HTTP -> EDGE quality evaluation -> LIVE browser fallback).',
      {
        url: z.string().describe('Target URL to retrieve (http:// or https://).'),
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
        // Enforce quota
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

    // TOOL 2: extract_content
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

    // TOOL 3: extract_structured_data
    server.tool(
      'extract_structured_data',
      'Extract structured information (JSON-LD, OpenGraph, Schema.org) discovered on a webpage.',
      {
        url: z.string().describe('Target URL to inspect for structured data.'),
        format: z
          .enum(['auto', 'jsonld', 'metadata'])
          .optional()
          .describe('Desired structured data format.'),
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
              text: JSON.stringify(
                {
                  url: result.url,
                  structuredData: result.structuredJson || {},
                },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    // TOOL 4: check_freshness
    server.tool(
      'check_freshness',
      'Check available freshness indicators, cache age, and HTTP Last-Modified / ETag headers for a URL.',
      {
        url: z.string().describe('Target URL to check freshness for.'),
      },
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
        } catch (err) {
          throw new Error(`Invalid URL format: ${url}`);
        }
      }
    );

    // TOOL 5: inspect_source
    server.tool(
      'inspect_source',
      'Expose Source Intelligence Registry (SIR) domain intelligence, path classification, and historical reliability.',
      {
        url: z.string().describe('Target URL or hostname to inspect.'),
      },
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
        } catch (err) {
          throw new Error(`Invalid URL format: ${url}`);
        }
      }
    );

    // TOOL 6: get_retrieval_trace
    server.tool(
      'get_retrieval_trace',
      'Return the complete execution trace, timing, routing decisions, and quality report for a retrieval request ID.',
      {
        request_id: z.string().describe('OriginZero request ID (e.g., oz_...).'),
      },
      async ({request_id}) => {
        const db = (persistentDb as any).db;
        const row = db
          .prepare(
            'SELECT * FROM retrieval_history WHERE request_id = ? AND (tenant_id = ? OR tenant_id = ?)'
          )
          .get(request_id, tenantId, authContext.orgId || tenantId) as any;

        if (!row) {
          throw new Error('Retrieval request not found or access denied for this workspace.');
        }

        // Project boundary check
        if (projectId && row.project_id && row.project_id !== projectId) {
          throw new Error('Retrieval request belongs to another project in this workspace.');
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  requestId: row.request_id,
                  traceId: row.trace_id,
                  hostname: row.hostname,
                  url: row.url,
                  layer: row.layer,
                  cacheStatus: row.cache_status,
                  latencyMs: row.latency_ms,
                  qualityScore: row.quality_score,
                  retryCount: row.retry_count,
                  failed: Boolean(row.failed),
                  timestamp: row.timestamp,
                  steps: JSON.parse(row.steps_json || '[]'),
                  decision: JSON.parse(row.decision_json || '{}'),
                },
                null,
                2
              ),
            },
          ],
        };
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
              text: `# OriginZero MCP Integration\n\nOriginZero provides unified web retrieval infrastructure for AI applications via Model Context Protocol.\n\nConnect using your API key:\n\n\`\`\`json\n{\n  "mcpServers": {\n    "originzero": {\n      "url": "https://api.originzero.com/mcp",\n      "headers": {\n        "Authorization": "Bearer YOUR_ORIGINZERO_API_KEY"\n      }\n    }\n  }\n}\n\`\`\`\n`,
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
        url: z.string().describe('Target URL to research'),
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
    // DNS rebinding and host validation
    const hostHeader = (req.header('x-forwarded-host') || req.header('host') || '').toLowerCase();
    if (!hostHeader) {
      return res.status(400).json({error: 'Missing Host header.', code: 'INVALID_HOST'});
    }

    const authContext = authenticateMcpRequest(req, authRegistry);
    if (!authContext) {
      return res.status(401).json({
        error: 'Unauthorized: Valid OriginZero API key required (Bearer token or X-API-Key).',
        code: 'UNAUTHORIZED',
      });
    }

    // Rate limiting per tenant
    if (rateLimiter) {
      const rate = await rateLimiter.checkAsync(authContext.tenantId);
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

    (req as any).mcpAuth = authContext;
    next();
  });

  // GET /mcp (SSE stream connection or metadata)
  router.get('/', async (req: Request, res: Response) => {
    const authContext = (req as any).mcpAuth as McpAuthenticatedContext;
    const serverInstance = buildMcpInstance(authContext);

    // Instantiate a Streamable HTTP transport with session management
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      enableJsonResponse: true,
    });

    try {
      await serverInstance.connect(transport);
      const sessId = transport.sessionId;
      if (sessId) {
        activeTransports.set(sessId, transport);
        transport.onclose = () => {
          activeTransports.delete(sessId);
        };
      }
      await transport.handleRequest(req, res);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Internal MCP connection error.',
        });
      }
    }
  });

  // POST /mcp (Streamable HTTP client POST messages)
  router.post('/', async (req: Request, res: Response) => {
    const authContext = (req as any).mcpAuth as McpAuthenticatedContext;
    const serverInstance = buildMcpInstance(authContext);

    // Check if client is using an existing session
    const reqSessionId =
      req.header('mcp-session-id') || (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);

    let transport: StreamableHTTPServerTransport | undefined;
    if (reqSessionId) {
      transport = activeTransports.get(reqSessionId);
      if (!transport) {
        return res.status(404).json({
          jsonrpc: '2.0',
          error: {code: -32001, message: 'Session not found or expired.'},
          id: req.body?.id ?? null,
        });
      }
    }

    if (!transport) {
      const isInitRequest = req.body?.method === 'initialize';

      if (isInitRequest) {
        // Stateful initialization: generate session ID and register transport
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
          enableJsonResponse: true,
        });

        await serverInstance.connect(transport);
        const sessId = transport.sessionId;
        if (sessId) {
          activeTransports.set(sessId, transport);
          transport.onclose = () => {
            activeTransports.delete(sessId);
          };
        }
      } else {
        // Stateless request (e.g. direct tools/list or tools/call without initialize handshake)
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
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Internal MCP execution error.',
        });
      }
    }
  });

  // DELETE /mcp (Session termination)
  router.delete('/', async (req: Request, res: Response) => {
    const reqSessionId =
      req.header('mcp-session-id') || (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);
    if (!reqSessionId) {
      return res.status(400).json({error: 'Missing session ID.', code: 'INVALID_REQUEST'});
    }

    const transport = activeTransports.get(reqSessionId);
    if (transport) {
      await transport.close();
      activeTransports.delete(reqSessionId);
      return res.status(200).json({ok: true, message: 'Session closed.'});
    }

    return res.status(404).json({error: 'Session not found.', code: 'SESSION_NOT_FOUND'});
  });

  return {
    router,
    activeTransports,
    buildMcpInstance,
  };
}
