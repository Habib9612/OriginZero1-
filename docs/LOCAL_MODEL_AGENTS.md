# Running Local Models as Full OriginZero Agents (MCP)

OriginZero can run completely without external frontier API keys by combining:

1. **Sovereign Mode** (`ORIGINZERO_NO_PROVIDER_MODE=true`) — disables frontier providers (`openai`, `anthropic`, `gemini`, `litellm`) cleanly while keeping local and self-hosted providers (`ollama`, `llamafactory`, `openai_compatible`, `custom_http`) fully operational.
2. **Extended MCP Tools** (`ORIGINZERO_MCP_EXTENDED_TOOLS=true`) — exposes all 27 MCP tools (including `watch_topic`, `get_fact_deltas`, `query_knowledge_space`, `generate_dataset`, `run_evaluation`, `invoke_model`, `submit_finetune`, and `get_platform_status`) over Streamable HTTP at `POST /mcp`.

## Prerequisites

- A running OriginZero instance with an API key (`oz_live_...`).
- Recommended environment flags for sovereign local operation:

```bash
ORIGINZERO_NO_PROVIDER_MODE=true
ORIGINZERO_MCP_EXTENDED_TOOLS=true
ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true
```

> **Security note:** Never pass API keys in query strings (`?apiKey=`). Always send `Authorization: Bearer oz_live_...` or `X-API-Key: oz_live_...` headers.

## Verify Your MCP Endpoint

In **Model Studio → Models → Connect as Agent (MCP)**, paste your API key and click **Test agent connection**, or run:

```bash
curl -X POST "http://127.0.0.1:3000/mcp" \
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

When `ORIGINZERO_NO_PROVIDER_MODE=true`, the response includes `"noProviderMode": true` and `"mcpExtendedTools": true` under `features`.

---

## 1. Generic MCP Client Configuration

Use this block with any Streamable HTTP MCP client (Claude Desktop, Cursor, OpenWebUI, custom agents):

```json
{
  "mcpServers": {
    "originzero": {
      "url": "https://<your-originzero-host>/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_your_api_key"
      }
    }
  }
}
```

---

## 2. Ollama (Tool Calling)

1. Pull a tool-capable local model:
   ```bash
   ollama pull qwen2.5:7b-instruct
   ```
2. Register Ollama in **Model Studio → Models** (default endpoint `http://127.0.0.1:11434`).
3. Pass OriginZero MCP tool definitions (fetched via `tools/list`) to Ollama's `/api/chat` endpoint and forward tool calls to `POST /mcp`:

```bash
curl -X POST http://127.0.0.1:11434/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen2.5:7b-instruct",
    "messages": [
      { "role": "user", "content": "Check OriginZero platform status using get_platform_status." }
    ],
    "tools": [
      {
        "type": "function",
        "function": {
          "name": "get_platform_status",
          "description": "Return tenant capability, quota, and resource snapshot.",
          "parameters": { "type": "object", "properties": {} }
        }
      }
    ],
    "stream": false
  }'
```

When Ollama returns `message.tool_calls`, execute each tool call against `POST /mcp` with `method: "tools/call"` and feed the JSON result back as a `role: "tool"` message.

---

## 3. LM Studio

1. Start LM Studio's **Local Server** (default `http://127.0.0.1:1234/v1`).
2. Add OriginZero to your LM Studio MCP config (`mcp.json`):

```json
{
  "mcpServers": {
    "originzero": {
      "url": "https://<your-originzero-host>/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_your_api_key"
      }
    }
  }
}
```

3. To also expose the LM Studio model as an OriginZero connected model (for `invoke_model`, distillation, and evals), register it in **Model Studio → Models** with provider `openai_compatible` and endpoint `http://127.0.0.1:1234/v1`.

---

## 4. `llama.cpp` Server

1. Start `llama-server` with an instruction/tool-calling GGUF model:
   ```bash
   llama-server -m ./models/qwen2.5-7b-instruct-q4_k_m.gguf --host 127.0.0.1 --port 8080 --jinja
   ```
2. Register it in **Model Studio → Models** as `openai_compatible` with endpoint `http://127.0.0.1:8080/v1`.
3. Connect any MCP-aware orchestrator (such as `openai` SDK pointing at `http://127.0.0.1:8080/v1`) and dispatch tool calls to `POST /mcp`:

```typescript
const callMcp = async (name: string, args: Record<string, unknown>) => {
  const res = await fetch('http://127.0.0.1:3000/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.ORIGINZERO_API_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  return res.json();
};
```

---

## 5. Custom OpenAI-Compatible Server (vLLM, TGI, SGLang)

Any server implementing `/v1/chat/completions` can connect in both directions:

- **Outbound (OriginZero → model):** Register it under provider `openai_compatible` in **Model Studio → Models** so `invoke_model`, evaluation runs, and distillation jobs can call it.
- **Inbound (model/agent → OriginZero):** Forward OpenAI-format `tool_calls` from your agent loop to `POST /mcp` using `Authorization: Bearer oz_live_...`.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `401 UNAUTHORIZED` on `POST /mcp` | Missing/invalid/revoked API key, or key passed in `?apiKey=` | Pass a valid key in `Authorization: Bearer oz_live_...` or `X-API-Key`. |
| `get_platform_status` not found in `tools/list` | Extended tools flag is disabled (default `false`) | Set `ORIGINZERO_MCP_EXTENDED_TOOLS=true` and restart the server. |
| `NO_PROVIDER_MODE` error on `invoke_model` / `submit_finetune` | Sovereign Mode blocks frontier providers (`openai`, `anthropic`, `gemini`, `litellm`) | Select a local/self-hosted model (`ollama`, `llamafactory`, `openai_compatible`, `custom_http`) or disable `ORIGINZERO_NO_PROVIDER_MODE`. |
| Local endpoint rejected when registering model | Local BYOM endpoint guard is closed by default | Set `ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true` only in trusted private/local deployments. |
| `invoke_model` fails with "test-connection" error | Model has not passed a health check yet | Click **Test connection** on the model in **Model Studio → Models** before invoking it via MCP. |
| `generate_dataset` records cannot be exported immediately | Governance rule: MCP-generated records always enter as `pending_review` | Approve the records manually in **Model Studio → Datasets** before training export. |
| `403` when reusing `Mcp-Session-Id` | Stateful sessions are bound to the originating tenant and API key | Initialize a new session with the matching API key, or omit `Mcp-Session-Id` for stateless calls. |
