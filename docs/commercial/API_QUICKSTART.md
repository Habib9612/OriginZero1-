# OriginZero API & SDK Quickstart

## Authentication

All customer API endpoints accept an organization or project-scoped API key header:

```text
X-API-Key: oz_live_...
```

(Or `Authorization: Bearer oz_live_...` / authenticated browser session cookie + `X-CSRF-Token` for state-changing console calls.)

## OpenAPI 3.1 Specification & Interactive Explorer

Fetch the live machine-readable schema at:

```text
GET /openapi.json
```

Or browse endpoints interactively inside the console under **Playground -> API Reference (OpenAPI)**. Note that internal operator routes (`/api/commercial/admin/*`, `/metrics`, `/api/db/backup`) are intentionally excluded from public developer discovery specs and SDKs.

## Official Public SDKs

- **TypeScript / Node / Browser**: `sdk/typescript/originzeroClient.ts`
- **Python 3 (zero external dependencies)**: `sdk/python/originzero_client.py`

### Core Workflows Covered

1. **Web Retrieval & Research**: `POST /api/retrieve` (`retrieveUrl`), `POST /api/research` (`research`)
2. **Vault File Upload & Artifacts**: `POST /api/model-intelligence/vault/upload`, `GET /api/model-intelligence/vault/artifacts` (`listVaultArtifacts`)
3. **Knowledge Spaces**: `GET / POST /api/model-intelligence/spaces` (`listSpaces`, `createSpace`)
4. **Hybrid Space Retrieval & Evidence**: `POST /api/model-intelligence/retrieval/search` (`searchHybrid`), `GET /api/model-intelligence/retrieval/evidence/:evidenceId` (`getEvidence`)
5. **AI Workspace Q&A**: `POST /api/model-intelligence/workspaces/:workspaceId/chat` (`chatWorkspace`)
6. **Connector Sync**: `GET /api/model-intelligence/connectors` (`listConnectors`), `POST /api/model-intelligence/connectors/:connectorId/sync` (`syncConnector`)
7. **Evaluation Runs**: `POST /api/model-intelligence/evaluation/runs` (`runEvaluation`)
8. **Temporal Snapshots & Diffs**: `POST /api/temporal/snapshot` (`captureSnapshot`), `POST /api/temporal/compare` (`compareSnapshots`)
9. **Commercial Usage & Quotas**: `GET /api/commercial/onboarding`, `POST /api/commercial/usage/events`, `GET /api/commercial/usage`, `GET /api/commercial/quotas/check`, `GET /api/commercial/subscription`

### TypeScript Example

```ts
import { OriginZeroClient } from './sdk/typescript/originzeroClient';

const oz = new OriginZeroClient({
  baseUrl: 'http://localhost:3000',
  apiKey: process.env.ORIGINZERO_API_KEY!,
});

const result = await oz.searchHybrid({
  query: 'What is our enterprise SLA response target?',
  spaceIds: ['spc_123'],
  mode: 'hybrid',
  topK: 5,
});
```

### Python Example

```python
from sdk.python.originzero_client import OriginZeroClient

oz = OriginZeroClient(base_url="http://localhost:3000", api_key="oz_live_...")
answer = oz.chat_workspace(
    workspace_id="wrk_123",
    message="Summarize refund SLA commitments",
)
```

## Rate Limits & Error Handling

- Rate limits (`429 RATE_LIMIT_EXCEEDED`) include standard `Retry-After` / `X-RateLimit-*` headers.
- Quota or spending limit enforcement (`402 QUOTA_EXCEEDED` / `402 SPENDING_LIMIT_EXCEEDED`) returns machine-readable `{ error, code }` JSON payloads with zero stack trace leaks.
