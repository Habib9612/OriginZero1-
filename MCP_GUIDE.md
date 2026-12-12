# OriginZero — Model Context Protocol (MCP) Guide

**Protocol Version**: `2024-11-05`  
**Transport**: Streamable HTTP (`POST /mcp` with SSE streaming and DELETE session termination)  
**Authentication**: Header `Authorization: Bearer <ORIGINZERO_API_KEY>` or `X-API-Key: <ORIGINZERO_API_KEY>` **only**. Query-string keys are rejected (`401 UNAUTHORIZED_QUERY_KEY`).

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
│  • Session bound to API key tenant                     │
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
`%APPDATA%\\Claude\\claude_desktop_config.json`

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
3. The hammer icon will display OriginZero tools.

---

### 2.2 Cursor IDE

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

---

### 2.3 Direct HTTP / cURL

```bash
curl -X POST "https://<your-originzero-host>/mcp" \
  -H "Authorization: Bearer oz_live_your_api_key" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }'
```

**Never** put the API key in the query string (`?apiKey=`).

#### Multi-turn session

After `initialize`, pass `Mcp-Session-Id` on subsequent calls. Sessions are bound to the API key tenant that created them.

---

## 3. Tool Reference

| Tool | Purpose |
|------|--------|
| `retrieve_url` | Full GHOST→LITE→EDGE→LIVE pipeline |
| `extract_content` | Clean markdown extraction |
| `extract_structured_data` | JSON-LD / OpenGraph / Schema.org |
| `check_freshness` | SIR / cache freshness signals |
| `inspect_source` | SIR domain profile (shadow mode) |
| `get_retrieval_trace` | Tenant-scoped request trace |

`retrieve_url` parameters: `url` (required), `mode` (`auto` | `lite` | `live`), `freshness` (`auto` | `1h` | `1d` | `7d`), `include_metadata` (boolean).

---

## 4. Security Architecture

0. **Header-only credentials** and **session tenant binding**: API keys never in URLs; `Mcp-Session-Id` is bound to the creating key/tenant.
1. **Strict Tenant & Project Isolation**: Every MCP request authenticates against the customer API key registry. History and traces are tenant- and project-scoped.
2. **SSRF & DNS Rebinding Shield**: Private/loopback/metadata destinations are blocked through the same retrieval engine path as HTTP API.
3. **Rate Limits & Allowances**: Tool execution passes through `checkRetrievalAllowance` and tenant rate limiting.
4. **Audit Trail**: Retrievals land in the persistent ledger with request IDs.

---

## 5. Local verification

```bash
npm install --legacy-peer-deps
npm test
# Focused MCP suite:
node --test tests/mcp_server.test.ts
```

### Open-source tools for MCP debugging

| Project | Use |
|---------|-----|
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) | Official client (`StreamableHTTPClientTransport`) |
| [modelcontextprotocol/inspector](https://github.com/modelcontextprotocol/inspector) | Interactive protocol inspector |
| [theailanguage/mcp_streamable_http](https://github.com/theailanguage/mcp_streamable_http) | Educational streamable HTTP client/server |
| [agentspan-ai/mcp-testkit](https://github.com/agentspan-ai/mcp-testkit) | Deterministic MCP test server |
| [thoughtworks/mcp4openapi](https://github.com/thoughtworks/mcp4openapi) mcp-test-client | Scenario-style MCP HTTP client |

### Simulation curl

```bash
# Expect 401 without key
curl -sS -o /dev/null -w "%{http_code}\n" -X POST "http://127.0.0.1:3000/mcp" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Expect 401 for query-string key
curl -sS -X POST "http://127.0.0.1:3000/mcp?apiKey=oz_live_x" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Expect tools list with valid key
curl -sS -X POST "http://127.0.0.1:3000/mcp" \
  -H "Authorization: Bearer oz_live_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
