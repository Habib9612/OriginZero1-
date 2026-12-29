# OriginZero MCP Registry Submission Package

This document prepares OriginZero's Streamable HTTP MCP server for submission to public MCP registries (Anthropic MCP Registry and Smithery).

## Server Metadata

- **Name**: `originzero-mcp`
- **Display Name**: OriginZero MCP Server
- **Summary**: Multi-layer web retrieval infrastructure for AI agents (GHOST cache -> LITE HTTP/feed -> EDGE quality evaluation -> optional LIVE headless browser).
- **Transport**: Streamable HTTP (`POST /mcp`, SSE `GET /mcp`, session cleanup `DELETE /mcp`)
- **Protocol Version**: `2024-11-05`
- **Authentication**: Header-only (`Authorization: Bearer <ORIGINZERO_API_KEY>` or `X-API-Key: <ORIGINZERO_API_KEY>`). Query-string API keys are strictly rejected.

## Public Discovery Endpoints (Unauthenticated)

| Endpoint | Format | Purpose |
| --- | --- | --- |
| `/llms.txt` | Markdown | Concise index for AI agents and automated crawlers |
| `/llms-full.txt` | Markdown | Complete technical reference and limitations |
| `/.well-known/agents.json` | JSON | Structured agent discovery manifest (also served at `/agents.json`) |
| `/openapi.json` | JSON (OpenAPI 3.1) | Machine-readable REST API specification |
| `/.well-known/mcp.json` | JSON | MCP server descriptor, auth rules, and tool schemas |
| `/.well-known/agent-card.json` | JSON | Standardized agent-card summary |
| `/sitemap.xml` | XML | Public documentation and product pages |
| `/robots.txt` | Text | Crawler directives (private console/auth/billing routes disallowed) |

## Registered Tools

Core retrieval & observability:
- `retrieve_url` — Route URL retrieval across GHOST, LITE, EDGE, and optional LIVE layers.
- `browse_url` — Run bounded interactive browser actions (`click`, `type`, `scroll`, `wait_for_selector`, `screenshot`) on the isolated LIVE tier. **Feature-flagged OFF by default** (`ORIGINZERO_BROWSER_ACTIONS_ENABLED=false`).
- `extract_content` — Extract clean Markdown, title, and links.
- `extract_structured_data` — Extract JSON-LD, OpenGraph, and Schema.org metadata.
- `check_freshness` — Inspect cache age and HTTP freshness headers.
- `inspect_source` — Inspect Source Intelligence Registry (SIR) domain metadata.
- `get_retrieval_trace` — Fetch execution trace and routing decision for a request ID.

Temporal intelligence:
- `temporal_get_history`
- `temporal_compare_versions`
- `temporal_get_changes`
- `temporal_monitor_url`
- `temporal_get_snapshot`

Model Intelligence (scoped, no credential management tools):
- `mi_list_knowledge_spaces`
- `mi_search_knowledge`
- `mi_get_evidence`
- `mi_list_workspaces`
- `mi_get_workspace`
- `mi_ask`

## Safety & Boundary Disclosures

- **Browser actions disabled by default**: Both `POST /api/retrieve/actions` and MCP `browse_url` fail closed unless `ORIGINZERO_BROWSER_ACTIONS_ENABLED=true` (or `ORIGINZERO_BROWSER_ACTIONS=true`).
- **Bounded action guardrails**: Max 10 actions per call, max 5000ms timeout/wait cap, same-domain navigation enforcement, sensitive selector blocking (`password`, `credit`, `card`, `cvv`, `ssn`, `pin`), ephemeral browser contexts, and secret redaction (`[REDACTED]`) in traces.
- **Network safety**: SSRF socket pinning blocks loopback, RFC1918 private ranges, link-local, and cloud metadata addresses.
- **No anti-bot circumvention**: Sites protected by login walls, paywalls, or CAPTCHAs return `access_restricted`.

## Pre-Submission Checklist

1. Verify `GET https://<host>/llms.txt`, `/.well-known/agents.json`, `/openapi.json`, and `/.well-known/mcp.json` return HTTP `200` without authentication.
2. Confirm `GET https://<host>/api/mcp/status` responds with current tool catalog and transport metadata.
3. Verify unauthenticated `POST https://<host>/mcp` returns HTTP `401`.
4. Verify query-string auth (`POST https://<host>/mcp?apiKey=...`) returns HTTP `401`.
5. Submit repository/endpoint metadata to Anthropic MCP Registry and Smithery using the descriptor at `/.well-known/mcp.json`.

## Client Configuration Snippet

```json
{
  "mcpServers": {
    "originzero": {
      "url": "https://<your-originzero-host>/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_ORIGINZERO_API_KEY"
      }
    }
  }
}
```
