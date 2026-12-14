# OriginZero — Model Context Protocol (MCP) Guide

**Protocol Version**: `2024-11-05`  
**Transport**: Streamable HTTP (`POST /mcp` with SSE streaming and DELETE session termination)  
**Authentication**: Header `Authorization: Bearer <ORIGINZERO_API_KEY>` or `X-API-Key: <ORIGINZERO_API_KEY>`

---

## 1. Overview & Architecture

OriginZero provides a production-grade **Model Context Protocol (MCP)** server that connects autonomous AI agents (Claude Desktop, Cursor IDE, LangChain, LlamaIndex, AutoGPT) directly to OriginZero's multi-tier web retrieval and extraction engine.

Instead of requiring AI clients to manage fragile local browser scrapers or unvetted proxies, OriginZero acts as an intelligent, secure boundary:

```text
┌────────────────────────────────────────────────────────┐
│               AI Agent Runtime                         │
│  (Claude Desktop / Cursor IDE / Custom Agent Script)   │
└──────────────────────────┬─────────────────────────────┘
                           │ JSON-RPC 2.0 (Streamable HTTP / SSE)
                           ▼
┌────────────────────────────────────────────────────────┐
│             OriginZero MCP Server                      │
│        (POST /mcp — StreamableHTTPServerTransport)     │
│  • Tenant Isolation & RBAC                             │
│  • Anti-SSRF & DNS Rebinding Shields                   │
│  • Rate Limiting & Concurrency Quotas                  │
└──────────────────────────┬─────────────────────────────┘
                           │
                           ▼
┌────────────────────────────────────────────────────────┐
│             Intelligent Routing Engine                 │
│  1. GHOST: Cryptographic Edge Cache & HTTP 304         │
│  2. LITE: Direct undici HTTP & Feed Extraction         │
│  3. EDGE: Mozilla Readability & Semantic Quality Gate  │
│  4. LIVE: Ephemeral Chromium Contexts (Playwright)     │
│  5. SIR: Source Intelligence Registry Domain Profiles  │
└────────────────────────────────────────────────────────┘
```

---

## 2. Quick Setup

### 2.1 Claude Desktop

Add OriginZero to your Claude Desktop configuration file:

#### macOS
`~/Library/Application Support/Claude/claude_desktop_config.json`

#### Windows
`%APPDATA%\Claude\claude_desktop_config.json`

#### Configuration Payload
```json
{
  "mcpServers": {
    "originzero": {
      "url": "https://<your-originzero-host>/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_your_actual_api_key"
      }
    }
  }
}
```

1. Save the file.
2. Completely restart Claude Desktop.
3. The hammer icon in the bottom-right corner of Claude Desktop will display all 6 OriginZero tools.

---

### 2.2 Cursor IDE

Cursor supports workspace and user-level MCP servers.

#### Option A: Workspace Configuration (Recommended)
Create `.cursor/mcp.json` in your repository root:
```json
{
  "mcpServers": {
    "originzero": {
      "url": "https://<your-originzero-host>/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_your_actual_api_key"
      }
    }
  }
}
```

#### Option B: Cursor Settings
1. Open **Cursor Settings** (`Cmd+,` or `Ctrl+,`).
2. Navigate to **Features** → **MCP**.
3. Click **Add New MCP Server**.
4. Name: `originzero`
5. Type: `http` or `sse`
6. URL: `https://<your-originzero-host>/mcp`
7. Add HTTP Header: `Authorization` = `Bearer oz_live_your_actual_api_key`

---

### 2.3 Direct HTTP / cURL (Stateless or Multi-Turn)

OriginZero MCP supports both multi-turn stateful sessions and single-shot tool calls.

#### Single-Shot Tool Call (No Handshake Required)
```bash
curl -X POST "https://<your-originzero-host>/mcp" \
  -H "Authorization: Bearer oz_live_your_api_key" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "retrieve_url",
      "arguments": {
        "url": "https://news.ycombinator.com",
        "mode": "auto"
      }
    }
  }'
```

#### Multi-Turn Stateful Session Initialization
```bash
curl -i -X POST "https://<your-originzero-host>/mcp" \
  -H "Authorization: Bearer oz_live_your_api_key" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2024-11-05",
      "capabilities": {},
      "clientInfo": {
        "name": "custom-agent",
        "version": "1.0.0"
      }
    }
  }'
```

The server returns:
```http
HTTP/1.1 200 OK
Mcp-Session-Id: sess_xxxxxxxxxxxxxxxx
Mcp-Protocol-Version: 2024-11-05
Content-Type: application/json
```

Pass `Mcp-Session-Id: sess_xxxxxxxxxxxxxxxx` on subsequent calls.

---

### 2.4 TypeScript SDK Client

```typescript
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport(
  new URL("https://<your-originzero-host>/mcp"),
  {
    requestInit: {
      headers: {
        Authorization: `Bearer ${process.env.ORIGINZERO_API_KEY}`,
      },
    },
  }
);

const client = new Client({
  name: "ai-researcher",
  version: "1.0.0",
});

await client.connect(transport);

// 1. List available tools
const { tools } = await client.listTools();
console.log("Tools available:", tools.map((t) => t.name));

// 2. Execute retrieval
const result = await client.callTool({
  name: "retrieve_url",
  arguments: {
    url: "https://example.com",
    mode: "auto",
    include_metadata: true,
  },
});

console.log(result.content[0].text);
```

---

## 3. Tool Reference

OriginZero registers **6 core tools**:

### 3.1 `retrieve_url`
Full retrieval through the OriginZero intelligent pipeline (GHOST → LITE → EDGE → LIVE).

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `url` | `string` | **Yes** | — | Target `http://` or `https://` URL to retrieve |
| `mode` | `string` | No | `"auto"` | `"auto"` (pipeline managed), `"lite"` (HTTP only), or `"live"` (browser fallback enabled) |
| `freshness` | `string` | No | `"auto"` | `"auto"`, `"1h"` (forces `max_freshness`), `"1d"`, or `"7d"` |
| `include_metadata` | `boolean` | No | `false` | Include routing decisions and trace steps |

**Output**: JSON payload containing `requestId`, `url`, `httpStatus`, `selectedLayer`, `cacheStatus`, `qualityScore`, `latencyMs`, `reason`, `markdown`, and optional `metadata`.

---

### 3.2 `extract_content`
Extract readable website content, title, and clean markdown from a URL.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `url` | `string` | **Yes** | — | Target `http://` or `https://` URL to extract |
| `include_links` | `boolean` | No | `false` | Include discovered hyperlinks |
| `include_metadata` | `boolean` | No | `false` | Include structured metadata and quality scores |

---

### 3.3 `extract_structured_data`
Extract semantic schemas and entities (JSON-LD, OpenGraph, Schema.org) discovered on target pages.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `url` | `string` | **Yes** | — | Target `http://` or `https://` URL to inspect |
| `format` | `string` | No | `"auto"` | `"auto"`, `"jsonld"`, or `"metadata"` |

---

### 3.4 `check_freshness`
Inspect cache status, age, and HTTP ETag/Last-Modified headers before triggering high-cost retrievals.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `url` | `string` | **Yes** | — | Target URL to evaluate |

---

### 3.5 `inspect_source`
Exposes Source Intelligence Registry (SIR) domain intelligence, observed capabilities, and historical reliability.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `url` | `string` | **Yes** | — | Target domain or URL (e.g. `example.com`) |

---

### 3.6 `get_retrieval_trace`
Retrieve step-by-step pipeline execution traces and latency breakdowns for an OriginZero request ID.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `request_id` | `string` | **Yes** | — | Request ID (e.g. `oz_...`) |

*Note*: Strictly isolated to the authenticated tenant organization and project scope. Cross-tenant or cross-project access is rejected.

---

## 4. MCP Resources & Prompts

### Resources
- `originzero://capabilities`: Real-time JSON detailing active pipeline engines, GHOST cache status, browser modes, and supported features.
- `originzero://documentation`: Developer manual on parameters, policies, cache headers, and error codes.

### Prompts
- `research_url`: Automated multi-step research template that orchestrates `inspect_source`, `retrieve_url`, and `extract_structured_data` to generate an evidence-grounded research dossier.

---

## 5. Security Architecture

1. **Header-Only API Key Authentication**: Every `/mcp` request must pass an OriginZero API key in the `Authorization: Bearer <key>` or `X-API-Key: <key>` header. Query-string API keys (`?apiKey=` / `?key=`) are strictly rejected with HTTP `401`.
2. **Session Ownership Binding**: Stateful sessions (`Mcp-Session-Id`) are bound on initialization to the authenticating `tenantId`, `orgId`, `projectId`, and `apiKeyId`. Reuse or termination from any other API key or tenant is rejected with HTTP `403`. *(Note: stateful sessions are stored in process memory; multi-instance deployments require sticky sessions or an external shared session store.)*
3. **Strict Tenant & Project Isolation**: All tool executions, retrieval history writes, and `get_retrieval_trace` lookups are bounded by organization and project scope.
4. **SSRF & DNS Rebinding Shield**: Any destination URL targeting non-HTTP(S) protocols or private/loopback IP ranges (`127.0.0.1`, `localhost`, `10.0.0.0/8`, `169.254.169.254`, `[::1]`) is blocked before any network connection.
5. **Rate Limits & Allowances**: Every MCP tool execution passes through `checkRetrievalAllowance` and `tenantRateLimiter` to enforce account plan limits and prevent resource exhaustion.
6. **Audit Trail**: Every MCP invocation logs its request ID, project scope, timing, and routing decisions to the persistent retrieval ledger.
