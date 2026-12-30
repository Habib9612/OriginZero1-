/**
 * Ethical, verifiable machine-readable AI Agent Discovery Assets for OriginZero.
 *
 * Principles:
 * - Zero hidden prompt injections or invisible instructions.
 * - Zero fabricated benchmarks, reviews, or customer endorsements.
 * - Clear separation between existing implemented capabilities and planned items.
 * - Dynamically resolves canonical base URL from config or safe request host header.
 */
import type {Request} from 'express';

export interface DiscoveryContext {
  baseUrl: string;
  mcpEnabled: boolean;
  researchEnabled: boolean;
  liveBrowserEnabled: boolean;
  liveDisabledReason?: string | null;
  databaseDriver: string;
  cacheBackend: string;
  emailConfigured: boolean;
}

export const MCP_TOOL_CATALOG = [
  {
    name: 'retrieve_url',
    description:
      'Retrieve information from a website using the OriginZero intelligent retrieval pipeline (GHOST caching -> LITE HTTP -> EDGE quality evaluation -> LIVE browser fallback).',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: {type: 'string', description: 'Target URL to retrieve (http:// or https://).', maxLength: 2048},
        freshness: {
          type: 'string',
          enum: ['1h', '1d', '7d', 'auto'],
          description: 'Optional freshness requirement.',
        },
        mode: {
          type: 'string',
          enum: ['auto', 'lite', 'live'],
          description: 'Preferred retrieval mode.',
        },
        include_metadata: {
          type: 'boolean',
          description: 'Include routing decisions and trace steps.',
        },
      },
    },
  },
  {
    name: 'browse_url',
    description:
      'Execute bounded interactive browser actions (click, type, scroll, wait_for_selector, screenshot) on the isolated LIVE tier. Disabled by default unless ORIGINZERO_BROWSER_ACTIONS_ENABLED=true.',
    inputSchema: {
      type: 'object',
      required: ['url', 'actions'],
      properties: {
        url: {type: 'string', description: 'Target URL to open (http:// or https://).', maxLength: 2048},
        actions: {
          type: 'array',
          description: 'Ordered list of 1-10 bounded browser actions (timeout capped at 5000ms).',
        },
        include_metadata: {
          type: 'boolean',
          description: 'Include routing decisions and trace steps.',
        },
      },
    },
  },
  {
    name: 'extract_content',
    description: 'Extract readable website content, title, and clean markdown from a URL.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: {type: 'string', description: 'Target URL to extract content from.', maxLength: 2048},
        include_links: {type: 'boolean', description: 'Include discovered hyperlinks.'},
        include_metadata: {type: 'boolean', description: 'Include metadata and quality scores.'},
      },
    },
  },
  {
    name: 'extract_structured_data',
    description: 'Extract structured information (JSON-LD, OpenGraph, Schema.org) discovered on a webpage.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: {type: 'string', description: 'Target URL to inspect for structured data.', maxLength: 2048},
        format: {
          type: 'string',
          enum: ['auto', 'jsonld', 'metadata'],
          description: 'Desired structured data format.',
        },
      },
    },
  },
  {
    name: 'check_freshness',
    description: 'Check available freshness indicators, cache age, and HTTP Last-Modified / ETag headers for a URL.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: {type: 'string', description: 'Target URL to check freshness for.', maxLength: 2048},
      },
    },
  },
  {
    name: 'inspect_source',
    description:
      'Expose Source Intelligence Registry (SIR) domain intelligence, path classification, and historical reliability.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: {type: 'string', description: 'Target URL or hostname to inspect.', maxLength: 2048},
      },
    },
  },
  {
    name: 'get_retrieval_trace',
    description:
      'Return the complete execution trace, timing, routing decisions, and quality report for a retrieval request ID.',
    inputSchema: {
      type: 'object',
      required: ['request_id'],
      properties: {
        request_id: {
          type: 'string',
          description: 'OriginZero request ID (e.g., oz_...).',
          maxLength: 128,
        },
      },
    },
  },
  {
    name: 'temporal_get_history',
    description:
      'List immutable historical snapshots captured for a URL in OriginZero Temporal Intelligence.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {type: 'string', description: 'Optional target URL filter.', maxLength: 2048},
        limit: {type: 'number', description: 'Maximum snapshots to return (default 20).'},
      },
    },
  },
  {
    name: 'temporal_compare_versions',
    description:
      'Deterministically compare two historical snapshot versions with exact evidence and observation intervals.',
    inputSchema: {
      type: 'object',
      properties: {
        previous_snapshot_id: {type: 'string', description: 'Earlier snapshot ID (snp_...).', maxLength: 64},
        current_snapshot_id: {type: 'string', description: 'Newer snapshot ID (snp_...).', maxLength: 64},
        url: {type: 'string', description: 'Optional URL to compare the latest two snapshots.', maxLength: 2048},
        format: {type: 'string', enum: ['json', 'markdown'], description: 'Output format.'},
      },
    },
  },
  {
    name: 'temporal_get_changes',
    description:
      'Query evidence-backed historical website changes filtered by URL, severity, or change type.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {type: 'string', description: 'Optional target URL filter.', maxLength: 2048},
        severity: {
          type: 'string',
          enum: ['critical', 'high', 'medium', 'low', 'insignificant'],
          description: 'Optional severity filter.',
        },
        change_type: {type: 'string', description: 'Optional change type filter.', maxLength: 64},
        limit: {type: 'number', description: 'Maximum change records to return (default 25).'},
      },
    },
  },
  {
    name: 'temporal_monitor_url',
    description:
      'Register or update a polite URL monitor respecting robots.txt and rate limits.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: {type: 'string', description: 'Target URL to monitor (http:// or https://).', maxLength: 2048},
        label: {type: 'string', description: 'Optional human-readable label.', maxLength: 120},
        interval_seconds: {type: 'number', description: 'Check interval in seconds (default 3600).'},
        notify_on_severity: {
          type: 'string',
          enum: ['critical', 'high', 'medium', 'low', 'insignificant'],
          description: 'Notification threshold.',
        },
        capture_immediately: {type: 'boolean', description: 'Capture an initial baseline snapshot now.'},
      },
    },
  },
  {
    name: 'temporal_get_snapshot',
    description:
      'Retrieve full immutable details, hashes, metadata, and extracted content for a specific snapshot ID.',
    inputSchema: {
      type: 'object',
      required: ['snapshot_id'],
      properties: {
        snapshot_id: {type: 'string', description: 'OriginZero snapshot ID (snp_...).', maxLength: 64},
      },
    },
  },
] as const;

export const MODEL_STUDIO_MCP_TOOLS = [
  {
    name: 'invoke_model',
    description:
      'Invoke any connected model registered in Model Studio (OpenAI, Anthropic, Gemini, Ollama, OpenAI-compatible, or custom_http). Requires passing test-connection.',
    inputSchema: {
      type: 'object',
      required: ['modelId', 'prompt'],
      properties: {
        modelId: {type: 'string', description: 'Connected model ID (mdl_...).', maxLength: 128},
        prompt: {type: 'string', description: 'Prompt text to send to the model.', maxLength: 16000},
        maxTokens: {type: 'number', description: 'Optional max output tokens (1-8192).'},
      },
    },
  },
] as const;

export const PUBLIC_PAGES = [
  {path: '/', priority: '1.0', changefreq: 'weekly', title: 'OriginZero Home'},
  {path: '/api', priority: '0.9', changefreq: 'weekly', title: 'Unified Retrieval API'},
  {path: '/mcp', priority: '0.9', changefreq: 'weekly', title: 'MCP Protocol Server'},
  {path: '/docs', priority: '0.9', changefreq: 'weekly', title: 'Developer Documentation'},
  {path: '/pricing', priority: '0.8', changefreq: 'monthly', title: 'Pricing & Plans'},
  {path: '/privacy', priority: '0.5', changefreq: 'monthly', title: 'Privacy Policy'},
  {path: '/terms', priority: '0.5', changefreq: 'monthly', title: 'Terms of Service'},
  {path: '/acceptable-use', priority: '0.5', changefreq: 'monthly', title: 'Acceptable Use Policy'},
] as const;

export const DISCOVERY_ENDPOINTS = [
  '/llms.txt',
  '/llms-full.txt',
  '/openapi.json',
  '/.well-known/openapi.json',
  '/sitemap.xml',
  '/robots.txt',
  '/agents.json',
  '/.well-known/agents.json',
  '/agent-discovery.json',
  '/.well-known/agent-card.json',
  '/.well-known/mcp.json',
] as const;

export function resolveDiscoveryBaseUrl(req: Request, configuredPublicUrl?: string | null): string {
  if (configuredPublicUrl && configuredPublicUrl.trim()) {
    try {
      const parsed = new URL(configuredPublicUrl.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // fall through to host header
    }
  }
  const rawHost = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();
  const safeHost = /^[a-z0-9.\[\]-]+(:\d+)?$/i.test(rawHost) ? rawHost : '';
  if (!safeHost) {
    return 'https://originzero.dev';
  }
  const forwardedProto = (req.header('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const proto = forwardedProto === 'https' || forwardedProto === 'http'
    ? forwardedProto
    : req.protocol === 'https'
      ? 'https'
      : 'http';
  return `${proto}://${safeHost}`;
}

export function buildLlmsTxt(ctx: DiscoveryContext): string {
  const b = ctx.baseUrl;
  return `# OriginZero

> Multi-layer web retrieval infrastructure for AI agents. One API and MCP server that routes requests across GHOST caching, LITE direct HTTP/feed retrieval, EDGE quality evaluation, and optional LIVE headless browser fallback.

This file provides a concise, factual index for automated tools, search systems, and AI agents. It contains no hidden instructions or promotional endorsements.

## Documentation & Specifications

- [Full Technical Reference](${b}/llms-full.txt): Complete architecture, API examples, MCP tool reference, security model, limitations, and implemented vs. planned feature status.
- [OpenAPI 3.1 Specification](${b}/openapi.json): Machine-readable REST API specification for all active endpoints.
- [Agent Discovery Manifest](${b}/.well-known/agents.json): Structured JSON description of capabilities, MCP server details, tool schemas, and authentication (also served at \`${b}/agents.json\`).
- [MCP Server Descriptor](${b}/.well-known/mcp.json): Streamable HTTP transport metadata and tool definitions for MCP clients.
- [Agent Card](${b}/.well-known/agent-card.json): Standardized agent-card summary for OriginZero.
- [XML Sitemap](${b}/sitemap.xml): Publicly crawlable documentation and product pages.

## Public Pages

- [Home](${b}/): Overview of OriginZero web access infrastructure.
- [Unified API](${b}/api): Retrieval API tiers, routing policies, and trace inspection.
- [MCP Integration](${b}/mcp): Model Context Protocol setup for Claude Desktop, Cursor, and custom MCP clients.
- [Developer Docs](${b}/docs): Quickstart guides and architecture notes.
- [Pricing](${b}/pricing): Plan structure and usage metering overview.

## Core Architecture (Implemented)

- **GHOST**: Cache and conditional revalidation layer (HTTP ETag / 304, in-memory LRU default, optional Valkey/Redis backend).
- **LITE**: Direct HTTP retrieval with RSS/Atom/XML feed detection and Readability markdown extraction.
- **EDGE**: Quality scoring, SPA/challenge detection, alternate feed upgrades, and bounded extraction rescue.
- **LIVE**: Optional isolated Playwright/Chromium browser fallback when static HTTP extraction is insufficient. Status on this deployment: \`${ctx.liveBrowserEnabled ? 'operational' : 'disabled'}\`${ctx.liveDisabledReason ? ` (reason: \`${ctx.liveDisabledReason}\`)` : ''}.

## Key API & Protocol Entry Points

- \`GET ${b}/api/health\`: Unauthenticated runtime status (active database driver, cache backend, layer availability, research flag).
- \`POST ${b}/api/retrieve\`: Primary URL retrieval endpoint (requires API key or verified customer session).
- \`POST ${b}/api/retrieve/actions\`: Interactive LIVE-tier browser actions (feature-flagged OFF by default via \`ORIGINZERO_BROWSER_ACTIONS_ENABLED\`).
- \`POST ${b}/api/research\`: Cited multi-source synthesis using Gemini (status on this host: \`${ctx.researchEnabled ? 'enabled' : 'disabled'}\`).
- \`POST ${b}/mcp\`: Streamable HTTP Model Context Protocol server with header-only authentication.

## Important Boundaries

- **Existing**: Multi-layer retrieval engine, SSRF socket pinning, API key HMAC hashing, tenant isolation, MCP Streamable HTTP server, Source Intelligence Registry (shadow observation mode), benchmark runner (\`v2.4-verified-100\` dataset).
- **Planned / Optional**: Active automatic routing driven by Source Intelligence Registry, live multi-model third-party evaluation integrations, and mandatory horizontal scaling (requires external PostgreSQL + Valkey instead of default SQLite + memory LRU).
- **Limitations**: Anti-bot or authenticated pages may return \`access_restricted\`. When LIVE browser mode is disabled on constrained hosts, JavaScript-only SPAs cannot be rendered by Chromium.
`;
}

export function buildLlmsFullTxt(ctx: DiscoveryContext): string {
  const b = ctx.baseUrl;
  const toolSections = MCP_TOOL_CATALOG.map((t) => {
    const props = Object.entries(t.inputSchema.properties)
      .map(([k, v]) => {
        const requiredList: readonly string[] =
          'required' in t.inputSchema && Array.isArray(t.inputSchema.required)
            ? t.inputSchema.required
            : [];
        const req = requiredList.includes(k) ? 'required' : 'optional';
        const enumVals = 'enum' in v && Array.isArray(v.enum) ? ` [${v.enum.join(' | ')}]` : '';
        return `  - \`${k}\` (${v.type}${enumVals}, ${req}): ${v.description}`;
      })
      .join('\n');
    return `### \`${t.name}\`\n${t.description}\n\nParameters:\n${props}`;
  }).join('\n\n');

  return `# OriginZero — Complete Technical Reference

> Factual machine-readable specification for developers, search engines, and AI agents. No fabricated benchmarks or customer endorsements are included.

Canonical Base URL: \`${b}\`
Runtime Environment Snapshot:
- Database Driver: \`${ctx.databaseDriver}\`
- Cache Backend: \`${ctx.cacheBackend}\`
- LIVE Browser Layer: \`${ctx.liveBrowserEnabled ? 'operational' : 'disabled'}\`${ctx.liveDisabledReason ? ` (reason: \`${ctx.liveDisabledReason}\`)` : ''}
- Research API (\`/api/research\`): \`${ctx.researchEnabled ? 'enabled' : 'disabled'}\`
- Transactional Email (Resend): \`${ctx.emailConfigured ? 'configured' : 'unconfigured'}\`

---

## 1. What OriginZero Does

OriginZero is web access infrastructure designed for AI agents and automated research workflows. Instead of sending every URL request straight to a slow headless browser, OriginZero accepts a single URL (and optional routing policy) and selects the lightest reliable retrieval strategy available, returning clean Markdown, extracted structured data (JSON-LD, OpenGraph, Schema.org metadata), quality scores, and a full step-by-step execution trace.

---

## 2. Four-Layer Retrieval Architecture

### GHOST (Caching & Conditional Revalidation)
- Checks cached representations first before making outbound origin requests.
- Supports conditional HTTP revalidation (\`ETag\` / \`If-None-Match\` / \`304 Not Modified\`).
- Defaults to an in-memory LRU cache on single-node deployments; supports Valkey/Redis when \`VALKEY_URL\` is configured.
- Ghost Memory also stores per-origin field observations in the active database without duplicating connections.

### LITE (Direct HTTP & Feed Retrieval)
- Performs SSRF-pinned direct HTTP requests with strict redirect checks, timeout caps, and response byte limits.
- Detects structured feeds (RSS, Atom, XML sitemaps) and converts HTML content into readable Markdown using Mozilla Readability and Turndown.

### EDGE (Quality Evaluation & Extraction Rescue)
- Evaluates retrieved content using word count, sentence count, heading count, text-to-HTML ratio, SPA markers, and challenge markers.
- Discovers alternate feeds (\`rel="alternate"\`) and performs bounded extraction rescue when initial HTML parsing is weak.
- Escalates to the LIVE layer only when quality evaluation indicates insufficient content and browser rendering is enabled and permitted by policy.

### LIVE (Optional Headless Browser Fallback)
- Uses isolated Playwright/Chromium rendering (local or remote browser service) for JavaScript-heavy single-page applications.
- Gracefully reports \`disabled\` in \`GET /api/health\` with a machine-readable \`liveDisabledReason\` when disabled or when host memory/Chromium requirements are unmet.
- Current host status: \`${ctx.liveBrowserEnabled ? 'operational' : 'disabled'}\`.

---

## 3. Source Intelligence Registry (SIR)

- Probes target origins for machine-readable signals (\`/robots.txt\`, \`/sitemap.xml\`, \`/llms.txt\`, \`/.well-known/openapi.json\`, RSS/Atom feeds, JSON-LD, OpenGraph) over SSRF-pinned sockets.
- Currently operates in **shadow observation mode**: it records domain capabilities and emits tier recommendations without overriding the active router unconditionally.
- Accessible via \`/api/registry/domains\`, \`/api/registry/domain/:hostname\`, \`POST /api/registry/discover\`, \`POST /api/registry/recommend\`, and the MCP tool \`inspect_source\`.

---

## 4. Model Context Protocol (MCP) Server

- **Endpoint**: \`${b}/mcp\`
- **Protocol Version**: \`2024-11-05\`
- **Transport**: Streamable HTTP (JSON-RPC 2.0 responses and SSE stream support via \`GET /mcp\`, session cleanup via \`DELETE /mcp\`).
- **Authentication**: Header-only (\`Authorization: Bearer <ORIGINZERO_API_KEY>\` or \`X-API-Key: <ORIGINZERO_API_KEY>\`). Query-string API keys (\`?apiKey=\`, \`?key=\`) are strictly rejected with HTTP 401.
- **Session Isolation**: Stateful sessions generated during \`initialize\` are bound to the owning tenant, organization, project, and API key ID. Cross-tenant or cross-key session reuse returns HTTP 403.
- **Public Status**: \`GET ${b}/api/mcp/status\` (returns transport metadata, active session count, and tool catalog).

### Registered MCP Tools

${toolSections}

### Model Studio MCP Tool (\`invoke_model\`)
- \`invoke_model\`: Invoke a connected BYOM, local auto-discovered, or \`custom_http\` model registered in Model Studio. Parameters: \`modelId\` (string, required), \`prompt\` (string, required), \`maxTokens\` (number, optional). Returns \`{ text, model, modelId, provider, latencyMs, usage? }\` or structured errors (\`MODEL_NOT_FOUND\`, \`PROVIDER_DISABLED\`, \`ENDPOINT_UNREACHABLE\`).

### Registered MCP Resources (2)
- \`originzero://capabilities\` (\`application/json\`): Pipeline capabilities and layer descriptions.
- \`originzero://documentation\` (\`text/markdown\`): Quickstart integration snippet.

### Registered MCP Prompts (1)
- \`research_url\`: Prompts the client to invoke \`retrieve_url\` and \`extract_structured_data\` for a given URL.

### Example MCP Client Configuration

\`\`\`json
{
  "mcpServers": {
    "originzero": {
      "url": "${b}/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_ORIGINZERO_API_KEY"
      }
    }
  }
}
\`\`\`

---

## 5. REST API Reference & Examples

Full machine-readable schema: \`${b}/openapi.json\`

### Health Check (Unauthenticated)
\`\`\`bash
curl ${b}/api/health
\`\`\`

### Retrieve a URL (Authenticated)
\`\`\`bash
curl -X POST ${b}/api/retrieve \\
  -H "Authorization: Bearer YOUR_ORIGINZERO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "policy": "balanced",
    "bypassCache": false
  }'
\`\`\`

Supported \`policy\` values: \`balanced\` | \`lowest_cost\` | \`lowest_latency\` | \`max_freshness\`.
Optional fields: \`allowBrowser\` (boolean), \`maxAgeSeconds\` (0–86400), \`projectId\` (string).
Response headers include: \`X-OriginZero-Request-Id\`, \`X-OriginZero-Trace-Id\`, \`X-OriginZero-Layer\`, \`X-OriginZero-Cache\`, and rate-limit headers.

### Multi-Source Cited Research (\`POST /api/research\`)
- Feature-flagged via \`ORIGINZERO_RESEARCH_ENABLED=true\` and \`GEMINI_API_KEY\`.
- Retrieves 1 to 10 caller-supplied URLs exclusively through OriginZero's retrieval engine and synthesizes a cited answer via Gemini.
- Returns HTTP 503 when disabled on the host. Current host status: \`${ctx.researchEnabled ? 'enabled' : 'disabled'}\`.

---

## 6. Security & Isolation Model

- **SSRF Protection**: Blocks loopback, link-local, RFC1918 private networks, cloud metadata endpoints, embedded URL credentials, and unsafe redirects using socket-level validation.
- **API Key Storage**: Keys are hashed with HMAC-SHA256 and verified using constant-time comparison (\`timingSafeEqual\`). Raw API keys are returned only once upon creation.
- **Customer Sessions**: HttpOnly cookies with CSRF token checks on state-changing routes and email verification gating for protected API actions.
- **Tenant & Project Isolation**: Retrieval history, traces, API keys, benchmarks, and MCP sessions are strictly scoped to the owning tenant/org/project.
- **Production Guards**: Fails closed on weak secrets, disables anonymous preview auth in production, and enforces \`ORIGINZERO_REQUIRE_API_KEY=true\` behavior when configured.

---

## 7. Benchmarks & Evaluation Methodology

- **Retrieval Benchmark Dataset**: \`v2.4-verified-100\` (\`GET /api/benchmarks/dataset\`, authenticated) covering 12 categories: static HTML, JavaScript-heavy pages, news websites, documentation, RSS blogs, sitemaps, JSON-LD sites, pagination, redirects, frequently changing pages, anti-bot pages, and intentionally inaccessible/SSRF targets.
- **Important Note on Claims**: OriginZero publishes benchmark definitions and provides live runnable benchmark endpoints (\`/api/benchmarks/run\` and \`/api/integrations/benchmark\`) so operators can measure actual latency, layer distribution, success rates, and error rates on their own infrastructure. No third-party comparative rankings or customer endorsements are asserted without verifiable live run output.

---

## 8. Existing Features vs. Planned / Optional Features

### Existing (Implemented in Codebase)
- Four-layer retrieval engine (GHOST, LITE, EDGE, optional LIVE browser fallback)
- REST API (\`/api/retrieve\`, \`/api/history\`, \`/api/usage\`, \`/api/cache/*\`, \`/api/keys\`, \`/api/health\`)
- MCP Streamable HTTP server (\`/mcp\`) with 6 tools, 2 resources, 1 prompt, and tenant-bound sessions
- Source Intelligence Registry in shadow observation mode (\`/api/registry/*\`)
- Dual persistence adapter (SQLite default, PostgreSQL supported via \`ORIGINZERO_DATABASE_DRIVER=postgres\`)
- Optional cited research endpoint (\`/api/research\`, requires \`ORIGINZERO_RESEARCH_ENABLED=true\` + \`GEMINI_API_KEY\`)
- Integration Command Center and AI Discovery Layer (\`/llms.txt\`, \`/llms-full.txt\`, \`/openapi.json\`, \`/agents.json\`, \`/sitemap.xml\`, \`/robots.txt\`, \`/.well-known/agent-card.json\`, \`/.well-known/mcp.json\`)

### Planned / Not Claimed as Production-Active
- Automatic live-traffic routing controlled solely by SIR (currently shadow observation only)
- Built-in multi-provider LLM comparison (only Gemini is integrated natively; other provider evaluations require external API keys)
- Circumvention of anti-bot challenges or CAPTCHAs (restricted or challenged sites intentionally report \`access_restricted\`)
- Zero-config multi-node horizontal scaling (single-node SQLite + memory LRU is NOT horizontally scalable; multi-instance production requires external PostgreSQL + Valkey/Redis)

---

## 9. Known Operational Limitations

1. **Data Plane**: Default SQLite + memory LRU is suited for single-node deployments and demos. Restarting the process clears in-memory cache and ephemeral secrets if \`ORIGINZERO_SESSION_SECRET\` is unset.
2. **Browser Fallback**: LIVE Chromium rendering requires sufficient RAM and installed browser binaries; otherwise it is automatically disabled.
3. **Email Verification**: Transactional verification emails via Resend fail closed when \`RESEND_API_KEY\` or \`RESEND_FROM_EMAIL\` are unset.
4. **Access Restrictions**: OriginZero respects network boundaries and does not bypass authentication walls, paywalls, or CAPTCHA challenges.
5. **Research Endpoint**: \`POST /api/research\` returns 503 unless explicitly enabled with a valid \`GEMINI_API_KEY\`.

---

## 10. Contact & Discovery Links

- Engineering Contact: \`engineering@originzero.dev\`
- Index: \`${b}/llms.txt\`
- OpenAPI 3.1: \`${b}/openapi.json\`
- Agents Manifest: \`${b}/agents.json\`
- MCP Descriptor: \`${b}/.well-known/mcp.json\`
- Sitemap: \`${b}/sitemap.xml\`
- Robots: \`${b}/robots.txt\`
`;
}

export function buildOpenApiSpec(ctx: DiscoveryContext) {
  const b = ctx.baseUrl;
  return {
    openapi: '3.1.0',
    info: {
      title: 'OriginZero Web Retrieval API',
      version: '1.0.0',
      summary: 'Multi-layer web retrieval infrastructure for AI agents (GHOST, LITE, EDGE, LIVE).',
      description:
        'Retrieve clean Markdown, structured data (JSON-LD/OpenGraph), quality scores, and step-by-step routing traces from public HTTP/HTTPS URLs. Enforces SSRF socket pinning, tenant isolation, and header-only API key authentication.',
      contact: {
        name: 'OriginZero Engineering',
        email: 'engineering@originzero.dev',
      },
    },
    servers: [
      {
        url: b,
        description: 'Current OriginZero server',
      },
    ],
    tags: [
      {name: 'System', description: 'Unauthenticated health and discovery endpoints.'},
      {name: 'Retrieval', description: 'Core web retrieval and cited research endpoints.'},
      {name: 'Knowledge Vault & Spaces', description: 'Private document storage, extraction, and governed Knowledge Spaces.'},
      {name: 'Hybrid Retrieval', description: 'Lexical, semantic vector, structured, and RRF evidence retrieval.'},
      {name: 'AI Workspace & BYOM', description: 'External model connections and grounded conversational AI Workspaces.'},
      {name: 'Connectors', description: 'Universal connectors, discovery, and incremental synchronization.'},
      {name: 'Training & Evaluation', description: 'Dataset generation and model evaluation suites.'},
      {name: 'Temporal & ModelOps', description: 'Temporal snapshots, drift detection, and continuous observability.'},
      {name: 'Commercial & Billing', description: 'Self-serve onboarding, idempotent usage metering, quotas, plans, and invoices.'},
      {name: 'MCP', description: 'Model Context Protocol status and transport metadata.'},
      {name: 'Registry', description: 'Source Intelligence Registry (shadow observation mode).'},
      {name: 'Benchmarks', description: 'Evaluation dataset and live benchmark execution.'},
      {name: 'Workspace', description: 'API keys, usage, cache management, and retrieval history.'},
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'OriginZero API key passed as Authorization: Bearer <api_key>.',
        },
        ApiKeyHeader: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'OriginZero API key passed in the X-API-Key header.',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          required: ['error', 'code'],
          properties: {
            error: {type: 'string'},
            code: {type: 'string'},
            retryable: {type: 'boolean'},
          },
        },
        RetrieveRequest: {
          type: 'object',
          required: ['url'],
          properties: {
            url: {type: 'string', format: 'uri', maxLength: 2048},
            policy: {
              type: 'string',
              enum: ['balanced', 'lowest_cost', 'lowest_latency', 'max_freshness'],
              default: 'balanced',
            },
            bypassCache: {type: 'boolean', default: false},
            allowBrowser: {type: 'boolean'},
            maxAgeSeconds: {type: 'integer', minimum: 0, maximum: 86400},
            projectId: {type: 'string', maxLength: 64},
          },
        },
        TraceStep: {
          type: 'object',
          properties: {
            stage: {type: 'string'},
            outcome: {type: 'string', enum: ['hit', 'pass', 'escalate', 'skipped', 'error']},
            durationMs: {type: 'number'},
            detail: {type: 'string'},
            qualityScore: {type: 'number'},
          },
        },
        RetrievalResult: {
          type: 'object',
          properties: {
            requestId: {type: 'string'},
            traceId: {type: 'string'},
            url: {type: 'string'},
            policy: {type: 'string'},
            httpStatus: {type: 'integer'},
            selectedLayer: {
              type: 'string',
              enum: ['ghost_cache', 'ghost_revalidated', 'lite_feed', 'lite_http', 'edge_feed_upgrade', 'live_browser'],
            },
            cacheStatus: {type: 'string', enum: ['HIT', 'REVALIDATED_304', 'MISS', 'BYPASS']},
            reason: {type: 'string'},
            latencyMs: {type: 'number'},
            qualityScore: {type: 'number'},
            fallbackUsed: {type: 'boolean'},
            retryCount: {type: 'integer'},
            contentType: {type: 'string'},
            markdown: {type: 'string'},
            structuredJson: {type: 'object', additionalProperties: true},
            steps: {type: 'array', items: {$ref: '#/components/schemas/TraceStep'}},
          },
        },
        ResearchRequest: {
          type: 'object',
          required: ['question', 'urls'],
          properties: {
            question: {type: 'string', minLength: 3, maxLength: 2000},
            urls: {
              type: 'array',
              minItems: 1,
              maxItems: 10,
              items: {type: 'string', format: 'uri', maxLength: 2048},
            },
          },
        },
        HybridSearchRequest: {
          type: 'object',
          required: ['query'],
          properties: {
            query: {type: 'string'},
            spaceIds: {type: 'array', items: {type: 'string'}},
            mode: {type: 'string', enum: ['hybrid', 'keyword', 'semantic', 'structured']},
            topK: {type: 'integer', minimum: 1, maximum: 50},
          },
        },
        UsageEventRequest: {
          type: 'object',
          required: ['usageCategory', 'operationId', 'idempotencyKey'],
          properties: {
            usageCategory: {
              type: 'string',
              enum: [
                'api_request',
                'web_retrieval',
                'workspace_request',
                'model_inference',
                'tokens_input',
                'tokens_output',
                'connector_sync',
                'document_ingestion',
                'storage_bytes',
                'dataset_generation',
                'model_evaluation',
                'monitoring_operation',
              ],
            },
            operationId: {type: 'string'},
            idempotencyKey: {type: 'string'},
            quantity: {type: 'number', minimum: 0},
            projectId: {type: 'string'},
            providerName: {type: 'string'},
            enforceQuota: {type: 'boolean'},
          },
        },
      },
    },
    paths: {
      '/api/health': {
        get: {
          tags: ['System'],
          summary: 'Runtime health and layer status',
          description: 'Unauthenticated status endpoint reporting database driver, cache backend, GHOST/LITE/EDGE/LIVE layer availability, and research flag.',
          responses: {
            '200': {
              description: 'Operational health summary',
              content: {'application/json': {schema: {type: 'object', additionalProperties: true}}},
            },
          },
        },
      },
      '/api/retrieve': {
        post: {
          tags: ['Retrieval'],
          summary: 'Retrieve clean Markdown and structured data from a URL',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {$ref: '#/components/schemas/RetrieveRequest'},
              },
            },
          },
          responses: {
            '200': {
              description: 'Retrieved document with routing trace and quality score',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/RetrievalResult'},
                },
              },
            },
            '400': {description: 'Validation error or SSRF blocked URL', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '401': {description: 'Missing or invalid API key', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '402': {description: 'Quota or spending limit exceeded', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '403': {description: 'Email not verified or project scope denied', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '429': {description: 'Rate limit exceeded', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
          },
        },
      },
      '/api/retrieve/actions': {
        post: {
          tags: ['Retrieval'],
          summary: 'Execute bounded interactive browser actions on the LIVE tier (flag-gated OFF by default)',
          description:
            'Requires ORIGINZERO_BROWSER_ACTIONS_ENABLED=true. Enforces max 10 actions, max 5000ms timeout/wait cap, same-domain navigation, sensitive-selector blocking, ephemeral browser context, and secret redaction.',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {
            '200': {
              description: 'Retrieved document, trace, and optional screenshots',
              content: {
                'application/json': {
                  schema: {$ref: '#/components/schemas/RetrievalResult'},
                },
              },
            },
            '400': {description: 'Browser actions disabled or validation error', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '401': {description: 'Missing or invalid API key', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '402': {description: 'Quota or spending limit exceeded', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '403': {description: 'Sensitive selector or cross-domain action blocked', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '429': {description: 'Rate limit exceeded', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
          },
        },
      },
      '/api/research': {
        post: {
          tags: ['Retrieval'],
          summary: 'Synthesize a cited answer from 1–10 URLs (feature-flagged)',
          description: 'Requires ORIGINZERO_RESEARCH_ENABLED=true and GEMINI_API_KEY. Retrieves all source URLs exclusively via OriginZero.',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {$ref: '#/components/schemas/ResearchRequest'},
              },
            },
          },
          responses: {
            '200': {description: 'Cited answer and source telemetry', content: {'application/json': {schema: {type: 'object', additionalProperties: true}}}},
            '400': {description: 'Validation error', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '401': {description: 'Unauthorized', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
            '503': {description: 'Research feature disabled on this host', content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}}},
          },
        },
      },
      '/api/model-intelligence/vault/artifacts': {
        get: {
          tags: ['Knowledge Vault & Spaces'],
          summary: 'List immutable Raw Vault artifacts stored for the workspace',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'List of immutable vault artifacts'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/spaces': {
        get: {
          tags: ['Knowledge Vault & Spaces'],
          summary: 'List governed Knowledge Spaces',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Knowledge Spaces accessible to caller'}, '401': {description: 'Unauthorized'}},
        },
        post: {
          tags: ['Knowledge Vault & Spaces'],
          summary: 'Create a Knowledge Space',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'201': {description: 'Created Knowledge Space'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/retrieval/search': {
        post: {
          tags: ['Hybrid Retrieval'],
          summary: 'Execute native hybrid retrieval (lexical BM25 + semantic + RRF) with permission filtering',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          requestBody: {
            required: true,
            content: {'application/json': {schema: {$ref: '#/components/schemas/HybridSearchRequest'}}},
          },
          responses: {'200': {description: 'Evidence-backed ranked results with citations'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/retrieval/context': {
        post: {
          tags: ['Hybrid Retrieval'],
          summary: 'Build token-budgeted grounded context package from hybrid retrieval',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Context package and citation blocks'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/models': {
        get: {
          tags: ['AI Workspace & BYOM'],
          summary: 'List configured BYOM provider models (metadata only, secrets encrypted)',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Configured models'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/workspaces/{workspaceId}/chat': {
        post: {
          tags: ['AI Workspace & BYOM'],
          summary: 'Ask a grounded question against workspace Knowledge Spaces using BYOM',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          parameters: [{name: 'workspaceId', in: 'path', required: true, schema: {type: 'string'}}],
          responses: {'200': {description: 'Answer with validated citations and token usage'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/connectors/catalog': {
        get: {
          tags: ['Connectors'],
          summary: 'List supported Universal Connector templates',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Connector catalog'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/connectors/{connectorId}/sync': {
        post: {
          tags: ['Connectors'],
          summary: 'Trigger incremental sync for an authenticated connector',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          parameters: [{name: 'connectorId', in: 'path', required: true, schema: {type: 'string'}}],
          responses: {'200': {description: 'Connector sync job result'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/datasets': {
        get: {
          tags: ['Training & Evaluation'],
          summary: 'List training & evaluation datasets',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Dataset catalog'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/evaluation/runs': {
        post: {
          tags: ['Training & Evaluation'],
          summary: 'Execute a groundedness & citation model evaluation suite',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'201': {description: 'Evaluation run report'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/temporal/snapshot': {
        post: {
          tags: ['Temporal & ModelOps'],
          summary: 'Capture an immutable temporal snapshot of a URL',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'201': {description: 'Captured immutable snapshot'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/model-intelligence/observability/overview': {
        get: {
          tags: ['Temporal & ModelOps'],
          summary: 'Inspect continuous intelligence traces, alerts, and drift metrics',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Observability metrics snapshot'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/commercial/plans': {
        get: {
          tags: ['Commercial & Billing'],
          summary: 'List configurable subscription plans, limits, and overage templates',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Configurable plan list'}},
        },
      },
      '/api/commercial/onboarding': {
        get: {
          tags: ['Commercial & Billing'],
          summary: 'Get 10-step self-service onboarding status and primary activation milestone',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Onboarding checklist and activation progress'}},
        },
      },
      '/api/commercial/subscription': {
        get: {
          tags: ['Commercial & Billing'],
          summary: 'Get current subscription lifecycle state, effective quotas, and estimated unbilled period charges',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Subscription, limits, usage, estimated unbilled bill, and invoices'}},
        },
      },
      '/api/commercial/usage': {
        get: {
          tags: ['Commercial & Billing'],
          summary: 'Get multi-dimensional usage breakdown by category, project, model provider, and storage',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Detailed metered usage breakdown'}},
        },
      },
      '/api/commercial/usage/events': {
        post: {
          tags: ['Commercial & Billing'],
          summary: 'Record an idempotent usage event (deduplicated per tenant + idempotencyKey)',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          requestBody: {
            required: true,
            content: {'application/json': {schema: {$ref: '#/components/schemas/UsageEventRequest'}}},
          },
          responses: {
            '201': {description: 'Newly recorded usage event'},
            '200': {description: 'Idempotent replay returned existing event'},
            '402': {description: 'Quota or spending cap exceeded'},
          },
        },
      },
      '/api/commercial/quotas/check': {
        post: {
          tags: ['Commercial & Billing'],
          summary: 'Pre-flight check against server-enforced request, token, storage, and spending limits',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Quota allowed'}, '402': {description: 'Quota or spending cap exceeded'}},
        },
      },
      '/api/commercial/invoices': {
        get: {
          tags: ['Commercial & Billing'],
          summary: 'List finalized/draft invoices separately from current estimated unbilled usage',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Invoices and current estimated unbilled period charges'}},
        },
      },
      '/api/mcp/status': {
        get: {
          tags: ['MCP'],
          summary: 'Inspect MCP server metadata and tool catalog',
          responses: {
            '200': {description: 'MCP server metadata, active session count, and registered tools', content: {'application/json': {schema: {type: 'object', additionalProperties: true}}}},
          },
        },
      },
      '/api/history': {
        get: {
          tags: ['Workspace'],
          summary: 'List tenant-scoped retrieval history',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          parameters: [
            {name: 'limit', in: 'query', schema: {type: 'integer', default: 50}},
            {name: 'projectId', in: 'query', schema: {type: 'string'}},
          ],
          responses: {
            '200': {description: 'Retrieval history entries', content: {'application/json': {schema: {type: 'object', additionalProperties: true}}}},
            '401': {description: 'Unauthorized'},
          },
        },
      },
      '/api/usage': {
        get: {
          tags: ['Workspace'],
          summary: 'Retrieve daily retrieval usage and cost unit totals for the workspace',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {
            '200': {description: 'Usage summary', content: {'application/json': {schema: {type: 'object', additionalProperties: true}}}},
            '401': {description: 'Unauthorized'},
          },
        },
      },
      '/api/cache/stats': {
        get: {
          tags: ['Workspace'],
          summary: 'Read GHOST cache statistics',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Cache statistics'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/cache/invalidate': {
        post: {
          tags: ['Workspace'],
          summary: 'Invalidate a cached URL or clear tenant cache scope',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    url: {type: 'string', format: 'uri'},
                    all: {type: 'boolean'},
                  },
                },
              },
            },
          },
          responses: {'200': {description: 'Invalidation result'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/keys': {
        get: {
          tags: ['Workspace'],
          summary: 'List workspace API keys (metadata only; plaintext is never returned)',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'API key summaries'}, '401': {description: 'Unauthorized'}},
        },
        post: {
          tags: ['Workspace'],
          summary: 'Issue a new scoped API key',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'201': {description: 'Issued API key (plaintext shown once)'}, '401': {description: 'Unauthorized'}, '403': {description: 'Forbidden or email unverified'}},
        },
      },
      '/api/registry/domains': {
        get: {
          tags: ['Registry'],
          summary: 'List observed domains in Source Intelligence Registry',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Observed domain profiles'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/registry/discover': {
        post: {
          tags: ['Registry'],
          summary: 'Probe a domain for robots.txt, sitemaps, llms.txt, feeds, OpenAPI, and metadata',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Discovery probe results'}, '400': {description: 'Invalid or SSRF-blocked URL'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/registry/recommend': {
        post: {
          tags: ['Registry'],
          summary: 'Get shadow-mode retrieval tier recommendation for a URL',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Shadow tier recommendation'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/benchmarks/dataset': {
        get: {
          tags: ['Benchmarks'],
          summary: 'Fetch benchmark dataset metadata (v2.4-verified-100)',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'200': {description: 'Dataset metadata and items'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/benchmarks/run': {
        post: {
          tags: ['Benchmarks'],
          summary: 'Execute a workspace-scoped retrieval benchmark run',
          security: [{BearerAuth: []}, {ApiKeyHeader: []}],
          responses: {'201': {description: 'Benchmark run report'}, '401': {description: 'Unauthorized'}},
        },
      },
      '/api/waitlist': {
        post: {
          tags: ['System'],
          summary: 'Submit a pilot program waitlist request',
          responses: {'200': {description: 'Waitlist request accepted'}, '400': {description: 'Validation error'}},
        },
      },
      '/api/integrations/status': {
        get: {
          tags: ['System'],
          summary: 'Inspect integration connectivity status (no secrets exposed)',
          responses: {'200': {description: 'Integration audit snapshot'}},
        },
      },
      '/api/discovery/audit': {
        get: {
          tags: ['System'],
          summary: 'Run automated AI Agent Discovery audit across documentation, metadata, API, and MCP',
          responses: {'200': {description: 'Discovery audit report with factual scores'}},
        },
      },
    },
  };
}

export function buildAgentsJson(ctx: DiscoveryContext) {
  const b = ctx.baseUrl;
  return {
    schema_version: '1.0',
    name: 'OriginZero',
    description:
      'Multi-layer web retrieval infrastructure for AI agents. Routes URL retrieval across GHOST cache, LITE direct HTTP/feed parsing, EDGE quality evaluation, and optional LIVE headless Chromium fallback.',
    canonical_url: b,
    contact: {
      email: 'engineering@originzero.dev',
    },
    documentation: {
      llms_txt: `${b}/llms.txt`,
      llms_full_txt: `${b}/llms-full.txt`,
      openapi: `${b}/openapi.json`,
      sitemap: `${b}/sitemap.xml`,
      robots: `${b}/robots.txt`,
      docs_page: `${b}/docs`,
      api_page: `${b}/api`,
      mcp_page: `${b}/mcp`,
    },
    architecture: {
      pipeline: ['GHOST', 'LITE', 'EDGE', 'LIVE'],
      layers: {
        GHOST: {
          status: 'implemented',
          role: 'Cache and conditional HTTP revalidation (ETag/304).',
          backend: ctx.cacheBackend,
        },
        LITE: {
          status: 'implemented',
          role: 'SSRF-pinned direct HTTP retrieval, RSS/Atom/sitemap detection, and Readability markdown extraction.',
        },
        EDGE: {
          status: 'implemented',
          role: 'Content quality scoring, SPA/challenge detection, alternate feed upgrade, and bounded extraction rescue.',
        },
        LIVE: {
          status: ctx.liveBrowserEnabled ? 'operational' : 'disabled_on_host',
          role: 'Optional isolated Playwright/Chromium browser rendering fallback for JS-heavy pages.',
          ...(ctx.liveDisabledReason ? {disabledReason: ctx.liveDisabledReason} : {}),
        },
      },
    },
    capabilities: {
      implemented: [
        'url_retrieval_to_markdown',
        'structured_data_extraction_jsonld_opengraph',
        'conditional_http_caching_ghost',
        'ssrf_socket_pinning',
        'mcp_streamable_http_server',
        'source_intelligence_registry_shadow_mode',
        'retrieval_trace_inspection',
        'tenant_and_project_isolation',
        'benchmark_dataset_v2_4_verified_100',
      ],
      optional_feature_flagged: [
        {
          id: 'cited_research_api',
          endpoint: `${b}/api/research`,
          enabled: ctx.researchEnabled,
          requirement: 'ORIGINZERO_RESEARCH_ENABLED=true and GEMINI_API_KEY',
        },
        {
          id: 'live_browser_rendering',
          enabled: ctx.liveBrowserEnabled,
          requirement: 'Playwright Chromium binaries and sufficient host RAM (or external browser service)',
        },
        {
          id: 'distributed_cache',
          enabled: ctx.cacheBackend !== 'memory',
          requirement: 'VALKEY_URL',
        },
        {
          id: 'postgresql_persistence',
          enabled: ctx.databaseDriver === 'postgres',
          requirement: 'ORIGINZERO_DATABASE_DRIVER=postgres and DATABASE_URL',
        },
      ],
      planned: [
        'sir_active_automatic_routing',
        'multi_provider_llm_comprehension_evaluations',
      ],
    },
    apis: {
      rest: {
        base_url: `${b}/api`,
        openapi_url: `${b}/openapi.json`,
        primary_endpoint: `${b}/api/retrieve`,
        health_endpoint: `${b}/api/health`,
      },
      mcp: {
        endpoint: `${b}/mcp`,
        descriptor_url: `${b}/.well-known/mcp.json`,
        status_endpoint: `${b}/api/mcp/status`,
        protocol_version: '2024-11-05',
        transport: 'streamable_http',
        transports_supported: ['streamable_http', 'http_jsonrpc'],
        authentication: {
          type: 'api_key_header_only',
          headers: ['Authorization: Bearer <API_KEY>', 'X-API-Key: <API_KEY>'],
          query_string_keys_allowed: false,
        },
        tools: MCP_TOOL_CATALOG,
        resources: ['originzero://capabilities', 'originzero://documentation'],
        prompts: ['research_url'],
      },
    },
    limitations: [
      'Default SQLite + in-memory cache is single-node only; horizontal scaling requires PostgreSQL + Valkey.',
      'Does not bypass authentication walls, paywalls, or anti-bot CAPTCHAs.',
      'LIVE Chromium rendering is disabled automatically on constrained hosts without Chromium/RAM.',
      'No fabricated benchmark claims or customer endorsements are asserted.',
    ],
  };
}

export function buildAgentCardJson(ctx: DiscoveryContext) {
  const b = ctx.baseUrl;
  return {
    schemaVersion: 'v1',
    name: 'OriginZero Retrieval Agent',
    description:
      'Multi-layer intelligent web retrieval and extraction infrastructure for AI agents (GHOST -> LITE -> EDGE -> LIVE).',
    url: b,
    documentationUrl: `${b}/llms-full.txt`,
    openapiUrl: `${b}/openapi.json`,
    agentsManifestUrl: `${b}/agents.json`,
    capabilities: {
      streaming: true,
      mcp: ctx.mcpEnabled,
      researchSynthesis: ctx.researchEnabled,
      liveBrowserFallback: ctx.liveBrowserEnabled,
    },
    authentication: {
      schemes: ['bearer', 'apiKeyHeader'],
      queryStringRejected: true,
    },
    endpoints: {
      health: `${b}/api/health`,
      retrieve: `${b}/api/retrieve`,
      mcp: `${b}/mcp`,
      mcpStatus: `${b}/api/mcp/status`,
    },
  };
}

export function buildMcpWellKnownJson(ctx: DiscoveryContext) {
  const b = ctx.baseUrl;
  return {
    schemaVersion: '2024-11-05',
    name: 'originzero-mcp',
    displayName: 'OriginZero MCP Server',
    description:
      'Model Context Protocol server exposing OriginZero multi-layer web retrieval, extraction, freshness checking, Source Intelligence Registry inspection, and execution tracing.',
    endpoint: `${b}/mcp`,
    statusUrl: `${b}/api/mcp/status`,
    documentationUrl: `${b}/mcp`,
    transport: 'streamable_http',
    transportsSupported: ['streamable_http', 'http_jsonrpc'],
    authentication: {
      required: true,
      headerOnly: true,
      acceptedHeaders: ['Authorization: Bearer <ORIGINZERO_API_KEY>', 'X-API-Key: <ORIGINZERO_API_KEY>'],
      rejectsQueryParams: true,
    },
    clientConfigExample: {
      mcpServers: {
        originzero: {
          url: `${b}/mcp`,
          headers: {
            Authorization: 'Bearer YOUR_ORIGINZERO_API_KEY',
          },
        },
      },
    },
    tools: MCP_TOOL_CATALOG,
    resources: [
      {uri: 'originzero://capabilities', mimeType: 'application/json'},
      {uri: 'originzero://documentation', mimeType: 'text/markdown'},
    ],
    prompts: [{name: 'research_url', arguments: [{name: 'url', required: true}]}],
  };
}

export function buildSitemapXml(ctx: DiscoveryContext): string {
  const b = ctx.baseUrl;
  const lastmod = new Date().toISOString().slice(0, 10);
  const pageUrls = PUBLIC_PAGES.map(
    (p) =>
      `  <url>\n    <loc>${b}${p.path}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${p.changefreq}</changefreq>\n    <priority>${p.priority}</priority>\n  </url>`
  ).join('\n');
  const assetUrls = ['/llms.txt', '/llms-full.txt', '/openapi.json', '/agents.json']
    .map(
      (path) =>
        `  <url>\n    <loc>${b}${path}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pageUrls}\n${assetUrls}\n</urlset>\n`;
}

export function buildRobotsTxt(ctx: DiscoveryContext): string {
  const b = ctx.baseUrl;
  return [
    '# OriginZero crawler and AI agent access policy',
    '# Public documentation and machine-readable manifests are intentionally open.',
    '# Private workspace, authentication, billing, and tenant API routes are disallowed.',
    '',
    'User-agent: *',
    'Allow: /',
    'Allow: /api',
    'Allow: /mcp',
    'Allow: /docs',
    'Allow: /pricing',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Allow: /openapi.json',
    'Allow: /agents.json',
    'Allow: /.well-known/',
    'Disallow: /console',
    'Disallow: /login',
    'Disallow: /register',
    'Disallow: /verify-email',
    'Disallow: /forgot-password',
    'Disallow: /reset-password',
    'Disallow: /api/auth/',
    'Disallow: /api/keys',
    'Disallow: /api/billing/',
    'Disallow: /api/db/',
    'Disallow: /api/history',
    'Disallow: /api/usage',
    'Disallow: /api/email/',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Disallow: /console',
    'Disallow: /api/auth/',
    '',
    'User-agent: GPTBot',
    'Allow: /',
    'Disallow: /console',
    'Disallow: /api/auth/',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    'Disallow: /console',
    'Disallow: /api/auth/',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Disallow: /console',
    'Disallow: /api/auth/',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    'Disallow: /console',
    'Disallow: /api/auth/',
    '',
    `Sitemap: ${b}/sitemap.xml`,
    `# LLMs Index: ${b}/llms.txt`,
    `# Full Technical Reference: ${b}/llms-full.txt`,
    `# Agent Manifest: ${b}/agents.json`,
    '',
  ].join('\n');
}
