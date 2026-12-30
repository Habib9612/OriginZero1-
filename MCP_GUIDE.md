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

### 3.7 `invoke_model`
Invoke any connected model registered in **Model Studio → Models** (including auto-discovered local Ollama/LM Studio/vLLM/llama.cpp servers and `custom_http` endpoints). Strictly tenant-scoped, rate-limited, and requires the model to have passed a connection test first.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `modelId` | `string` | **Yes** | — | Registered model ID (e.g. `mdl_...`) |
| `prompt` | `string` | **Yes** | — | Prompt text to send to the model (max 16,000 chars) |
| `maxTokens` | `number` | No | model limit | Optional max output tokens (`1`–`8192`) |

**Output**: JSON payload containing `{ text, model, modelId, provider, latencyMs, usage? }`.

**Error Codes** (`isError: true` with JSON `{ error, code }`):
- `MODEL_NOT_FOUND` — `modelId` does not exist or belongs to a different workspace/tenant.
- `PROVIDER_DISABLED` — Model is disabled or provider adapter is turned off by server flag.
- `ENDPOINT_UNREACHABLE` — Configured model endpoint timed out, refused connection, or was blocked by SSRF policy.
- `MODEL_NOT_TESTED` — Model must pass `POST /api/model-intelligence/models/:modelId/test` before MCP invocation.
- `QUOTA_EXCEEDED` / `RATE_LIMITED` — Tenant quota or per-minute limit reached.

*Sovereign Mode (`ORIGINZERO_NO_PROVIDER_MODE=true`)*: Calling `invoke_model` against a frontier provider (`openai`, `anthropic`, `gemini`, `litellm`) returns `{ error: "NO_PROVIDER_MODE", code: "NO_PROVIDER_MODE", message }` with `isError: true`. Local and self-hosted providers (`ollama`, `llamafactory`, `openai_compatible`, `custom_http`) continue to execute normally.

#### Claude Desktop Example (Local Model via `invoke_model`)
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
Once connected, ask Claude Desktop:
> *"Use OriginZero's `invoke_model` tool with `modelId: \"mdl_your_model_id\"` to summarize this document."*

---

### 3.8 `create_distillation_job`
Create a Distillation Bridge job to generate a grounded, governance-pending training dataset from a verified Knowledge Space or governed dataset using any connected teacher model. Requires `ORIGINZERO_DISTILLATION_ENABLED=true`.

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `teacherModelId` | `string` | **Yes** | — | Connected teacher model ID (`mdl_...`) |
| `sourceSpaceId` | `string` | Conditional | — | Source Knowledge Space ID (`spc_...`; provide either this or `sourceDatasetId`) |
| `sourceDatasetId` | `string` | Conditional | — | Source governed dataset ID (`ds_...`; provide either this or `sourceSpaceId`) |
| `taskType` | `'instruction' \| 'chat' \| 'qa'` | **Yes** | — | Grounded task template type |
| `targetRecordCount` | `number` | **Yes** | — | Number of records to generate (`1`–`10000`) |
| `studentName` | `string` | No | auto-generated | Name for the distilled dataset / student model |
| `autoTrain` | `boolean` | No | `false` | Submit LLaMA-Factory LoRA job when enabled and records are approved |
| `autoEval` | `boolean` | No | `false` | Run student vs teacher evaluation after training |

**Output**: JSON payload containing `{ jobId, status, statusUrl }`.

---

### 3.9 Extended Full-Platform Tools (`ORIGINZERO_MCP_EXTENDED_TOOLS=true`)

By default the MCP server exposes **20 tools**. Setting `ORIGINZERO_MCP_EXTENDED_TOOLS=true` registers **7 additional tools** (27 total) so local or external agents can drive the full OriginZero loop over MCP. All tools resolve tenant scope from the API key, enforce rate limits and quotas, reuse existing platform services, and return structured `{ error, code, message }` JSON payloads with `isError: true` on failure.

#### `watch_topic`
Subscribe to a fact-delta watch for a topic and source URLs via `WatchService` (enforces `maxWatches` plan quota).
- **Input**: `{ topic: string, sources?: string[], cadence?: 'hourly' | 'daily' | 'weekly' }` *(at least one HTTP(S) URL in `sources` is required)*
- **Output**: `{ watchId, status, nextCheckAt }`

#### `get_fact_deltas`
Retrieve recent signed fact-delta records with HMAC provenance verification status.
- **Input**: `{ watchId?: string, since?: string, limit?: number }` *(ISO-8601 `since`, `limit` 1–200, default 25)*
- **Output**: `{ deltas: [{ ..., provenanceCertificate: { hmac, verified } }] }`

#### `query_knowledge_space`
Run governed hybrid retrieval over a specific Knowledge Space and return ranked chunks with citations.
- **Input**: `{ spaceId: string, query: string, topK?: number }` *(`topK` 1–25, default 8)*
- **Output**: `{ retrievalId, spaceId, total, results: [{ chunkId, document, score, text, evidence, isTrainingBlocked }] }`

#### `generate_dataset`
Generate a new governed dataset from a Knowledge Space. **Governance guarantee:** every generated record enters with `validationStatus: "pending_review"` and is never auto-approved; training-blocked chunks are filtered out.
- **Input**: `{ spaceId: string, format?: 'instruction' | 'chat' | 'qa', maxRecords?: number }` *(`maxRecords` 1–500, default 25)*
- **Output**: `{ datasetId, versionId, recordCount, validationStatus: "pending_review" }`

#### `run_evaluation`
Run the Model Studio evaluation suite against a connected model and governed dataset version.
- **Input**: `{ modelId: string, suiteId?: string }` *(if `suiteId` is omitted, uses the tenant's most recent dataset)*
- **Output**: `{ evalRunId, status }`

#### `submit_finetune`
Submit a fine-tuning job for a connected base model and approved dataset via `FinetuningService`. Respects `ORIGINZERO_NO_PROVIDER_MODE=true` (rejects frontier providers with `NO_PROVIDER_MODE`).
- **Input**: `{ modelId: string, datasetId: string, method?: 'lora' | 'qlora' | 'full' }`
- **Output**: `{ jobId, status }`

#### `get_platform_status`
Return a self-describing snapshot of the calling tenant's plan quotas, active watches, datasets (including stale counts), connected/local models, and active feature flags.
- **Input**: `{}`
- **Output**:
```json
{
  "planCode": "FREE",
  "quotas": { "maxWatches": 5, "monthlyRequestLimit": 10000 },
  "watches": { "active": 0, "max": 5 },
  "datasets": { "count": 2, "staleCount": 0 },
  "models": { "connected": 1, "local": 1 },
  "features": {
    "watches": true,
    "distillation": false,
    "browserActions": false,
    "mcpExtendedTools": true,
    "noProviderMode": true
  }
}
```

#### Example: Calling `get_platform_status` via cURL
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
      "name": "get_platform_status",
      "arguments": {}
    }
  }'
```

---

## 4. MCP Resources & Prompts

### Resources
- `originzero://capabilities`: Real-time JSON detailing active pipeline engines, GHOST cache status, browser modes, and supported features.
- `originzero://documentation`: Developer manual on parameters, policies, cache headers, and error codes.

### Prompts
- `research_url`: Automated multi-step research template that orchestrates `inspect_source`, `retrieve_url`, and `extract_structured_data` (and optionally `watch_topic` / `query_knowledge_space` when extended tools are enabled) to generate an evidence-grounded research dossier.
- `train_local_model`: End-to-end local model training loop template orchestrating `query_knowledge_space` → `generate_dataset` → `submit_finetune` → `run_evaluation`. Accepts `spaceId`, `modelId`, and optional `topic`.

---

## 5. Security Architecture

1. **Header-Only API Key Authentication**: Every `/mcp` request must pass an OriginZero API key in the `Authorization: Bearer <key>` or `X-API-Key: <key>` header. Query-string API keys (`?apiKey=` / `?key=`) are strictly rejected with HTTP `401`.
2. **Session Ownership Binding**: Stateful sessions (`Mcp-Session-Id`) are bound on initialization to the authenticating `tenantId`, `orgId`, `projectId`, and `apiKeyId`. Reuse or termination from any other API key or tenant is rejected with HTTP `403`. *(Note: stateful sessions are stored in process memory; multi-instance deployments require sticky sessions or an external shared session store.)*
3. **Strict Tenant & Project Isolation**: All tool executions, retrieval history writes, and `get_retrieval_trace` lookups are bounded by organization and project scope.
4. **SSRF & DNS Rebinding Shield**: Any destination URL targeting non-HTTP(S) protocols or private/loopback IP ranges (`127.0.0.1`, `localhost`, `10.0.0.0/8`, `169.254.169.254`, `[::1]`) is blocked before any network connection.
5. **Rate Limits & Allowances**: Every MCP tool execution passes through `checkRetrievalAllowance` and `tenantRateLimiter` to enforce account plan limits and prevent resource exhaustion.
6. **Audit Trail**: Every MCP invocation logs its request ID, project scope, timing, and routing decisions to the persistent retrieval ledger.
