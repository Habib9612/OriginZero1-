import { useEffect, useMemo, useRef, useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  CodeBlock,
  ExampleResponse,
  getMethodBadgeClasses,
  type CodeLang,
  type CodeTab,
  type HttpMethod,
} from '@/src/components/shared/CodeBlock';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Menu,
  Play,
  Search,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from 'lucide-react';

interface EndpointBadge {
  method: HttpMethod;
  path: string;
}

interface TocEntry {
  id: string;
  label: string;
}

interface DocNavItem {
  id: string;
  label: string;
  shortLabel?: string;
  icon?: 'zap';
  groupLabel?: string;
}

interface DocNavGroup {
  id: string;
  label: string;
  items: DocNavItem[];
}

interface StandardDocContent {
  title: string;
  summary: string;
  endpoints?: EndpointBadge[];
  howItWorks: string[];
  codeTabs?: CodeTab[];
  codeHeading?: string;
  responseJson?: string;
  responseLabel?: string;
  secondaryCodeHeading?: string;
  secondaryCodeDescription?: string;
  secondaryCodeTabs?: CodeTab[];
  secondaryGoodToKnow?: string;
  tryItEndpointId?: string;
  secondaryTryItEndpointId?: string;
  goodToKnow: string;
  securityChecklist?: string[];
  showSdkCards?: boolean;
}

const BASE_URL = 'https://api.originzero.ai';

export const DOC_SECTIONS: DocNavGroup[] = [
  {
    id: 'start-here',
    label: 'Start here',
    items: [
      { id: 'quickstart', label: 'Quickstart', shortLabel: 'Quickstart', icon: 'zap' },
      { id: 'auth', label: 'Authentication & API keys', shortLabel: 'Auth & keys' },
      { id: 'sdks', label: 'SDKs (TypeScript & Python)', shortLabel: 'SDKs' },
    ],
  },
  {
    id: 'use-platform',
    label: 'Use the platform',
    items: [
      { id: 'web-retrieval', label: 'Fetch web pages', shortLabel: 'Web pages' },
      { id: 'connectors', label: 'Connect data sources', shortLabel: 'Connectors' },
      { id: 'vault', label: 'Upload documents', shortLabel: 'Documents' },
      { id: 'spaces', label: 'Organize knowledge spaces', shortLabel: 'Spaces' },
      { id: 'retrieval', label: 'Search your data', shortLabel: 'Search' },
      { id: 'workspace', label: 'Chat with your data', shortLabel: 'Chat' },
      { id: 'temporal', label: 'Track changes over time', shortLabel: 'Changes' },
    ],
  },
  {
    id: 'go-further',
    label: 'Go further',
    items: [
      { id: 'training', label: 'Build training datasets', shortLabel: 'Training' },
      { id: 'evaluation', label: 'Evaluate models', shortLabel: 'Evaluation' },
      { id: 'modelops', label: 'Monitor in production', shortLabel: 'ModelOps' },
      { id: 'mcp', label: 'MCP server for agents', shortLabel: 'MCP' },
      { id: 'commercial', label: 'Usage & billing', shortLabel: 'Billing' },
      { id: 'database', label: 'Production database', shortLabel: 'Database' },
      { id: 'security', label: 'Security', shortLabel: 'Security' },
    ],
  },
];

const FLAT_ITEMS: DocNavItem[] = DOC_SECTIONS.flatMap((group) =>
  group.items.map((item) => ({ ...item, groupLabel: group.label }))
);
const VALID_SECTION_IDS = new Set(FLAT_ITEMS.map((item) => item.id));

function resolveSectionId(raw: string | null | undefined): string {
  if (!raw) return 'quickstart';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'getting-started') return 'quickstart';
  if (VALID_SECTION_IDS.has(normalized)) return normalized;
  return 'quickstart';
}

const QUICKSTART_RETRIEVE_TABS: CodeTab[] = [
  {
    id: 'qs-retrieve-curl',
    label: 'cURL',
    isPreferredLang: 'curl',
    method: 'POST',
    endpoint: '/api/retrieve',
    code: `curl -X POST "${BASE_URL}/api/retrieve" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://docs.example.org/pricing",
    "policy": "balanced"
  }'`,
  },
  {
    id: 'qs-retrieve-ts',
    label: 'TypeScript',
    isPreferredLang: 'ts',
    method: 'POST',
    endpoint: 'client.retrieveUrl()',
    code: `import { OriginZeroClient } from '@originzero/sdk';

const client = new OriginZeroClient({
  baseUrl: '${BASE_URL}',
  apiKey: process.env.ORIGINZERO_API_KEY!,
});

const page = await client.retrieveUrl({
  url: 'https://docs.example.org/pricing',
  policy: 'balanced',
});

console.log(page.title, page.content.slice(0, 200));`,
  },
  {
    id: 'qs-retrieve-py',
    label: 'Python',
    isPreferredLang: 'python',
    method: 'POST',
    endpoint: 'client.retrieve_url()',
    code: `import os
from originzero_client import OriginZeroClient

client = OriginZeroClient(
    base_url="${BASE_URL}",
    api_key=os.environ["ORIGINZERO_API_KEY"],
)

page = client.retrieve_url(
    url="https://docs.example.org/pricing",
    policy="balanced",
)

print(page["title"], page["content"][:200])`,
  },
];

const QUICKSTART_SEARCH_TABS: CodeTab[] = [
  {
    id: 'qs-search-curl',
    label: 'cURL',
    isPreferredLang: 'curl',
    method: 'POST',
    endpoint: '/api/model-intelligence/retrieval/search',
    code: `curl -X POST "${BASE_URL}/api/model-intelligence/retrieval/search" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "query": "What is our Q4 refund policy?",
    "spaceIds": ["spc_support_docs"],
    "mode": "hybrid",
    "topK": 5
  }'`,
  },
  {
    id: 'qs-search-ts',
    label: 'TypeScript',
    isPreferredLang: 'ts',
    method: 'POST',
    endpoint: 'client.searchHybrid()',
    code: `const results = await client.searchHybrid({
  query: 'What is our Q4 refund policy?',
  spaceIds: ['spc_support_docs'],
  mode: 'hybrid',
  topK: 5,
});

for (const hit of results.results) {
  console.log(hit.score.toFixed(3), hit.title);
}`,
  },
  {
    id: 'qs-search-py',
    label: 'Python',
    isPreferredLang: 'python',
    method: 'POST',
    endpoint: 'client.search_hybrid()',
    code: `results = client.search_hybrid(
    query="What is our Q4 refund policy?",
    space_ids=["spc_support_docs"],
    mode="hybrid",
    top_k=5,
)

for hit in results["results"]:
    print(round(hit["score"], 3), hit["title"])`,
  },
];

const DOCS_CONTENT: Record<string, StandardDocContent> = {
  auth: {
    title: 'Authenticate every request',
    summary: 'Send your organization API key in a header so every call stays scoped to your tenant.',
    endpoints: [
      { method: 'GET', path: '/api/keys' },
      { method: 'GET', path: '/api/model-intelligence/spaces' },
    ],
    howItWorks: [
      'Include Authorization: Bearer oz_live_... on every API call (or use the X-API-Key header).',
      'Keys are checked strictly in headers and rejected if passed in URL query strings.',
      'Rotate or revoke any key from the Console immediately with zero downtime.',
    ],
    codeHeading: 'Send an authenticated request',
    codeTabs: [
      {
        id: 'auth-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'GET',
        endpoint: '/api/model-intelligence/spaces',
        code: `# Standard Bearer header
curl "${BASE_URL}/api/model-intelligence/spaces" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY"

# Alternative X-API-Key header
curl "${BASE_URL}/api/model-intelligence/spaces" \\
  -H "X-API-Key: oz_live_YOUR_API_KEY"`,
      },
      {
        id: 'auth-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        filename: 'originzero.ts',
        code: `import { OriginZeroClient } from '@originzero/sdk';

export const client = new OriginZeroClient({
  baseUrl: process.env.ORIGINZERO_BASE_URL ?? '${BASE_URL}',
  apiKey: process.env.ORIGINZERO_API_KEY!,
});`,
      },
      {
        id: 'auth-py',
        label: 'Python',
        isPreferredLang: 'python',
        filename: 'originzero_setup.py',
        code: `import os
from originzero_client import OriginZeroClient

client = OriginZeroClient(
    base_url=os.getenv("ORIGINZERO_BASE_URL", "${BASE_URL}"),
    api_key=os.environ["ORIGINZERO_API_KEY"],
)`,
      },
    ],
    responseJson: `{
  "spaces": [
    {
      "spaceId": "spc_support_docs",
      "name": "Support Knowledge Base",
      "visibility": "private"
    }
  ]
}`,
    goodToKnow:
      'Never ship API keys in browser code or public Git repositories. Store ORIGINZERO_API_KEY on your server and call OriginZero from backend routes.',
  },

  sdks: {
    title: 'Use the official SDKs',
    summary: 'Call web retrieval, knowledge spaces, search, chat, evaluation, and billing with typed helpers.',
    howItWorks: [
      'Initialize OriginZeroClient once with baseUrl, apiKey, and an optional projectId to scope requests.',
      'Failed calls raise OriginZeroApiError with status, code, and retryable fields so retries stay simple.',
      'Rate-limit headers are parsed onto client.lastRateLimit (or last_rate_limit in Python) after each call.',
    ],
    showSdkCards: true,
    codeHeading: 'Initialize once and handle errors',
    codeTabs: [
      {
        id: 'sdks-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        filename: 'client.ts',
        code: `import { OriginZeroClient, OriginZeroApiError } from '@originzero/sdk';

const client = new OriginZeroClient({
  baseUrl: '${BASE_URL}',
  apiKey: process.env.ORIGINZERO_API_KEY!,
  timeoutMs: 30_000,
});

try {
  const spaces = await client.listSpaces();
  console.log(spaces);
} catch (err) {
  if (err instanceof OriginZeroApiError && err.retryable) {
    console.warn('Retryable error:', err.code, err.status);
  }
  throw err;
}`,
      },
      {
        id: 'sdks-py',
        label: 'Python',
        isPreferredLang: 'python',
        filename: 'client.py',
        code: `import os
from originzero_client import OriginZeroClient, OriginZeroApiError

client = OriginZeroClient(
    base_url="${BASE_URL}",
    api_key=os.environ["ORIGINZERO_API_KEY"],
    timeout_seconds=30.0,
)

try:
    spaces = client.list_spaces()
    print(spaces)
except OriginZeroApiError as err:
    if err.retryable:
        print("Retryable error:", err.code, err.status)
    raise`,
      },
    ],
    goodToKnow:
      'The Python client uses only the Python standard library with zero external dependencies. For self-hosted installs, pass http://localhost:3000 as baseUrl.',
  },

  'web-retrieval': {
    title: 'Pull clean text from any URL',
    summary: 'Fetch readable Markdown and metadata from public web pages with automatic caching and fallback rendering.',
    tryItEndpointId: 'retrieve',
    endpoints: [
      { method: 'POST', path: '/api/retrieve' },
      { method: 'POST', path: '/api/research' },
    ],
    howItWorks: [
      'Requests check cache first, then try lightweight HTTP extraction before falling back to a headless browser for JavaScript-heavy pages.',
      'Choose a routing policy — balanced, lowest_cost, lowest_latency, or max_freshness — to control speed vs. freshness.',
      'Set allowBrowser: false whenever you want fast HTTP-only fetches without browser rendering.',
    ],
    codeHeading: 'Fetch a web page',
    codeTabs: [
      {
        id: 'web-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/retrieve',
        code: `curl -X POST "${BASE_URL}/api/retrieve" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://docs.example.org/release-notes",
    "policy": "max_freshness",
    "allowBrowser": true,
    "bypassCache": false
  }'`,
      },
      {
        id: 'web-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.retrieveUrl()',
        code: `const page = await client.retrieveUrl({
  url: 'https://docs.example.org/release-notes',
  policy: 'max_freshness',
  allowBrowser: true,
  bypassCache: false,
});

console.log(page.layer, page.content.length);`,
      },
      {
        id: 'web-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.retrieve_url()',
        code: `page = client.retrieve_url(
    url="https://docs.example.org/release-notes",
    policy="max_freshness",
    allow_browser=True,
    bypass_cache=False,
)

print(page["layer"], len(page["content"]))`,
      },
    ],
    responseJson: `{
  "url": "https://docs.example.org/release-notes",
  "title": "Release Notes",
  "layer": "LITE",
  "cached": false,
  "content": "# Release Notes\\n\\nAdded webhook retries and improved search recall."
}`,
    goodToKnow:
      'Every outbound fetch pins DNS and enforces SSRF protection (blocking private networks and cloud metadata IPs like 169.254.169.254).',
  },

  connectors: {
    title: 'Sync docs from your tools',
    summary: 'Connect sources like Notion, Slack, Google Drive, GitHub, or PostgreSQL and keep knowledge spaces up to date.',
    endpoints: [
      { method: 'GET', path: '/api/model-intelligence/connectors/catalog' },
      { method: 'POST', path: '/api/model-intelligence/connectors' },
      { method: 'POST', path: '/api/model-intelligence/connectors/:connectorId/sync' },
    ],
    howItWorks: [
      'Inspect the connector catalog to see supported providers, authentication modes, and required configuration fields.',
      'Create a connector with displayName, provider, and destinationSpaceIds; secrets are encrypted with AES-256-GCM before storage.',
      'Run incremental or full syncs on demand, or set syncIntervalSeconds to refresh automatically.',
    ],
    codeHeading: 'Create and sync a connector',
    codeTabs: [
      {
        id: 'conn-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/connectors',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/connectors" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "provider": "notion",
    "displayName": "Engineering Notion",
    "destinationSpaceIds": ["spc_engineering"],
    "syncMode": "incremental",
    "syncIntervalSeconds": 3600
  }'

# Run a manual incremental sync
curl -X POST "${BASE_URL}/api/model-intelligence/connectors/con_123/sync" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "mode": "incremental" }'`,
      },
      {
        id: 'conn-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.createConnector()',
        code: `const { connector } = await client.createConnector({
  provider: 'notion',
  displayName: 'Engineering Notion',
  destinationSpaceIds: ['spc_engineering'],
  syncMode: 'incremental',
  syncIntervalSeconds: 3600,
});

const job = await client.syncConnector(connector.connectorId, {
  mode: 'incremental',
});

console.log('Sync started:', job);`,
      },
      {
        id: 'conn-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.create_connector()',
        code: `created = client.create_connector({
    "provider": "notion",
    "displayName": "Engineering Notion",
    "destinationSpaceIds": ["spc_engineering"],
    "syncMode": "incremental",
    "syncIntervalSeconds": 3600,
})

job = client.sync_connector(
    created["connector"]["connectorId"],
    mode="incremental",
)
print("Sync started:", job)`,
      },
    ],
    responseJson: `{
  "jobId": "job_sync_4821",
  "connectorId": "con_123",
  "mode": "incremental",
  "status": "queued"
}`,
    goodToKnow:
      'Any sync item that fails lands in the dead-letter queue at GET /api/model-intelligence/connectors/dead-letter so you can inspect and replay failures safely.',
  },

  vault: {
    title: 'Upload and version documents',
    summary: 'Store PDFs, Office files, Markdown, and scanned documents with automatic text extraction and checksums.',
    tryItEndpointId: 'vault-upload',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/vault/upload' },
      { method: 'GET', path: '/api/model-intelligence/vault/artifacts' },
      { method: 'GET', path: '/api/model-intelligence/vault/capabilities' },
    ],
    howItWorks: [
      'Each upload is saved immutably with a SHA-256 fingerprint — a unique hash confirming the file has not changed.',
      'Text extraction and OCR (reading text from scanned PDFs and images) run automatically after upload.',
      'Extracted chunks can be linked into one or more knowledge spaces without duplicating the underlying file.',
    ],
    codeHeading: 'Upload a file to the Raw Vault',
    codeTabs: [
      {
        id: 'vault-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/vault/upload',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/vault/upload" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -F "file=@./handbook.pdf" \\
  -F "sourceType=upload"`,
      },
      {
        id: 'vault-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.uploadVaultFile()',
        code: `import { readFile } from 'node:fs/promises';

const bytes = await readFile('./handbook.pdf');
const result = await client.uploadVaultFile({
  file: new Blob([bytes], { type: 'application/pdf' }),
  filename: 'handbook.pdf',
  sourceType: 'upload',
});

console.log(result.artifact.artifactId, result.version.sha256);`,
      },
      {
        id: 'vault-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.upload_vault_file()',
        code: `with open("handbook.pdf", "rb") as f:
    result = client.upload_vault_file(
        filename="handbook.pdf",
        content=f.read(),
        content_type="application/pdf",
        source_type="upload",
    )

print(result["artifact"]["artifactId"])`,
      },
    ],
    responseJson: `{
  "artifact": {
    "artifactId": "art_1948",
    "filename": "handbook.pdf",
    "category": "document"
  },
  "version": {
    "versionNumber": 1,
    "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  },
  "status": "queued"
}`,
    goodToKnow:
      'Call GET /api/model-intelligence/vault/capabilities to inspect max upload sizes and supported MIME types for your deployment.',
  },

  spaces: {
    title: 'Organize knowledge spaces',
    summary: 'Group documents into permissioned collections with access controls, redaction rules, and audit logs.',
    tryItEndpointId: 'spaces-create',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/spaces' },
      { method: 'POST', path: '/api/model-intelligence/spaces/:spaceId/documents' },
    ],
    howItWorks: [
      'A knowledge space works like a governed folder: separate Support, Legal, and Engineering docs cleanly.',
      'Link existing Raw Vault artifacts into spaces without copying bytes or losing prior version history.',
      'Apply redaction rules (automatically masking sensitive fields like emails or keys) per space.',
    ],
    codeHeading: 'Create a space and attach a document',
    codeTabs: [
      {
        id: 'spaces-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/spaces',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/spaces" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Support Knowledge Base",
    "description": "Help center articles and refund policies",
    "visibility": "private"
  }'

# Attach an uploaded vault artifact
curl -X POST "${BASE_URL}/api/model-intelligence/spaces/spc_support_docs/documents" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "artifactId": "art_1948" }'`,
      },
      {
        id: 'spaces-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.createSpace()',
        code: `const space = await client.createSpace({
  name: 'Support Knowledge Base',
  description: 'Help center articles and refund policies',
  visibility: 'private',
});

await client.addSpaceDocument(space.spaceId, {
  artifactId: 'art_1948',
});`,
      },
      {
        id: 'spaces-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.create_space()',
        code: `space = client.create_space(
    name="Support Knowledge Base",
    description="Help center articles and refund policies",
)

client.add_space_document(space["spaceId"], artifact_id="art_1948")`,
      },
    ],
    responseJson: `{
  "spaceId": "spc_support_docs",
  "name": "Support Knowledge Base",
  "description": "Help center articles and refund policies",
  "visibility": "private",
  "createdAt": "2026-12-27T18:00:00.000Z"
}`,
    goodToKnow:
      'Every search and chat call enforces space permissions on the server — unauthorized chunks are never retrieved or passed to a model.',
  },

  retrieval: {
    title: 'Search your data',
    summary: 'Run permission-checked search across your knowledge spaces and get ranked, cited passages back.',
    tryItEndpointId: 'retrieval-search',
    secondaryTryItEndpointId: 'gie-status',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/retrieval/search' },
      { method: 'POST', path: '/api/model-intelligence/retrieval/context' },
      { method: 'GET', path: '/api/v1/gie/status' },
    ],
    howItWorks: [
      'Hybrid search — keyword + semantic — merged automatically so exact identifiers and conceptual questions both rank well.',
      'Pass mode: "keyword", "semantic", "hybrid", or "structured" when you want to tune matching behavior.',
      'Use /retrieval/context to pack the top chunks directly into a prompt window capped to maxTokens.',
    ],
    codeHeading: 'Run a hybrid search',
    codeTabs: [
      {
        id: 'ret-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/retrieval/search',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/retrieval/search" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "query": "What are the debt covenants?",
    "spaceIds": ["spc_fin_q4"],
    "mode": "hybrid",
    "topK": 5
  }'`,
      },
      {
        id: 'ret-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.searchHybrid()',
        code: `const res = await client.searchHybrid({
  query: 'What are the debt covenants?',
  spaceIds: ['spc_fin_q4'],
  mode: 'hybrid',
  topK: 5,
});

console.log(res.results.map((hit: any) => hit.snippet));`,
      },
      {
        id: 'ret-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.search_hybrid()',
        code: `res = client.search_hybrid(
    query="What are the debt covenants?",
    space_ids=["spc_fin_q4"],
    mode="hybrid",
    top_k=5,
)

for item in res["results"]:
    print(item["score"], item["snippet"])`,
      },
    ],
    responseJson: `{
  "retrievalId": "ret_9012",
  "mode": "hybrid",
  "results": [
    {
      "evidenceId": "ev_331",
      "spaceId": "spc_fin_q4",
      "title": "Q4 Credit Agreement.pdf",
      "score": 0.914,
      "snippet": "Borrower shall maintain a leverage ratio not exceeding 3.25x EBITDA."
    }
  ]
}`,
    secondaryCodeHeading: 'Optional: Knowledge graph & signals with Global Intelligence',
    secondaryCodeDescription:
      'Use the Global Intelligence Engine (/api/v1/gie/*) to extract candidate signals from pages/documents, resolve entities, align and promote ontologies, inspect contradictions, and pull verified claims alongside your search results.',
    secondaryCodeTabs: [
      {
        id: 'gie-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'GET',
        endpoint: '/api/v1/gie/verification/claims',
        code: `# Check if GIE is enabled (GIE-02 through GIE-07)
curl "${BASE_URL}/api/v1/gie/status" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY"

# List verified claims
curl "${BASE_URL}/api/v1/gie/verification/claims?limit=20" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY"`,
      },
      {
        id: 'gie-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'GET',
        endpoint: 'client.listClaims()',
        code: `const status = await client.getGieStatus();
if (status.enabled) {
  const { claims } = await client.listClaims({ limit: 20 });
  console.log(claims);
}`,
      },
      {
        id: 'gie-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'GET',
        endpoint: 'client.list_claims()',
        code: `status = client.get_gie_status()
if status.get("enabled"):
    claims = client.list_claims(limit=20)
    print(claims["claims"])`,
      },
    ],
    secondaryGoodToKnow:
      'Requires ORIGINZERO_GIE_ENABLED=true (optional LLM signal extraction requires ORIGINZERO_GIE_LLM_EXTRACTION=true). When disabled, /api/v1/gie/* routes return 503 cleanly without affecting standard search.',
    goodToKnow:
      'Dedicated mode endpoints are also available at POST /api/model-intelligence/retrieval/search/lexical and /search/semantic for A/B testing retrieval quality.',
  },

  workspace: {
    title: 'Chat with your data',
    summary: 'Send questions to your own connected AI models and get answers backed by verifiable citations.',
    tryItEndpointId: 'workspaces-chat',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/workspaces/:workspaceId/chat' },
      { method: 'POST', path: '/api/model-intelligence/workspaces/:workspaceId/chat/stream' },
    ],
    howItWorks: [
      'BYOM (Bring Your Own Model) lets you connect OpenAI, Anthropic, Gemini, Ollama, LiteLLM, or any OpenAI-compatible endpoint.',
      'Workspaces bind a chosen model to approved knowledge spaces so replies stay grounded in your private data.',
      'Pass conversationId to continue a thread, or call /chat/stream for Server-Sent Events streaming.',
    ],
    codeHeading: 'Send a grounded chat message',
    codeTabs: [
      {
        id: 'ws-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/workspaces/:workspaceId/chat',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/workspaces/ws_finance/chat" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "message": "Summarize Q4 covenant compliance.",
    "topK": 8
  }'`,
      },
      {
        id: 'ws-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.chatWorkspace()',
        code: `const reply = await client.chatWorkspace('ws_finance', {
  message: 'Summarize Q4 covenant compliance.',
  topK: 8,
});

console.log(reply.answer);
console.log('Citations:', reply.citations);`,
      },
      {
        id: 'ws-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.chat_workspace()',
        code: `reply = client.chat_workspace(
    "ws_finance",
    message="Summarize Q4 covenant compliance.",
    top_k=8,
)

print(reply["answer"])
print("Citations:", reply["citations"])`,
      },
    ],
    responseJson: `{
  "conversationId": "conv_784",
  "answer": "All financial covenants were met in Q4, with leverage at 2.4x against the 3.25x limit.",
  "citations": [
    {
      "evidenceId": "ev_331",
      "title": "Q4 Credit Agreement.pdf"
    }
  ]
}`,
    goodToKnow:
      'Provider API keys are decrypted strictly in memory during inference and scrubbed from all logs and error payloads.',
  },

  temporal: {
    title: 'Track changes over time',
    summary: 'Save point-in-time web snapshots, diff revisions, and spot pricing or policy changes automatically.',
    endpoints: [
      { method: 'POST', path: '/api/temporal/snapshot' },
      { method: 'POST', path: '/api/temporal/compare' },
      { method: 'POST', path: '/api/temporal/monitor' },
    ],
    howItWorks: [
      'Capture a snapshot of any URL to store an immutable version and content hash.',
      'Compare two snapshot IDs to inspect added, removed, and modified passages.',
      'Attach a monitor to re-check important pages on a schedule and detect drift early.',
    ],
    codeHeading: 'Capture and compare snapshots',
    codeTabs: [
      {
        id: 'temp-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/temporal/compare',
        code: `# 1. Capture a snapshot
curl -X POST "${BASE_URL}/api/temporal/snapshot" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "url": "https://docs.example.org/sla", "policy": "balanced" }'

# 2. Compare two snapshots
curl -X POST "${BASE_URL}/api/temporal/compare" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "previousSnapshotId": "snap_101",
    "currentSnapshotId": "snap_102"
  }'`,
      },
      {
        id: 'temp-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.compareSnapshots()',
        code: `const snap = await client.captureSnapshot({
  url: 'https://docs.example.org/sla',
  policy: 'balanced',
});

const diff = await client.compareSnapshots({
  previousSnapshotId: 'snap_101',
  currentSnapshotId: snap.snapshotId,
});

console.log(diff.summary);`,
      },
      {
        id: 'temp-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.compare_snapshots()',
        code: `snap = client.capture_snapshot(
    url="https://docs.example.org/sla",
    policy="balanced",
)

diff = client.compare_snapshots(
    previous_snapshot_id="snap_101",
    current_snapshot_id=snap["snapshotId"],
)
print(diff["summary"])`,
      },
    ],
    responseJson: `{
  "previousSnapshotId": "snap_101",
  "currentSnapshotId": "snap_102",
  "changed": true,
  "driftScore": 0.18,
  "summary": "Monthly uptime target updated from 99.5% to 99.9%."
}`,
    goodToKnow:
      'Poll GET /api/temporal/changes to pull recent detected updates across all your monitored URLs.',
  },

  training: {
    title: 'Build training datasets',
    summary: 'Turn approved knowledge spaces into reviewed Q&A records, export JSONL, or launch fine-tuning jobs.',
    tryItEndpointId: 'datasets-list',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/datasets/:datasetId/generate' },
      { method: 'GET', path: '/api/model-intelligence/datasets/:datasetId/export' },
      { method: 'POST', path: '/api/model-intelligence/finetuning/jobs' },
    ],
    howItWorks: [
      'Generate candidate Q&A pairs from your knowledge spaces into a versioned dataset.',
      'Approve or edit individual records before exporting JSONL (one JSON object per line) for LoRA or full fine-tuning.',
      'Submit approved dataset versions directly to a connected OpenAI-compatible provider when fine-tuning is enabled.',
    ],
    codeHeading: 'Generate dataset records',
    codeTabs: [
      {
        id: 'train-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/datasets/:datasetId/generate',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/datasets/ds_support_v1/generate" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "spaceIds": ["spc_support_docs"],
    "count": 100
  }'`,
      },
      {
        id: 'train-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'GET',
        endpoint: 'client.listDatasets()',
        code: `const datasets = await client.listDatasets();
console.log(datasets);`,
      },
      {
        id: 'train-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'GET',
        endpoint: 'client.list_datasets()',
        code: `datasets = client.list_datasets()
print(datasets)`,
      },
    ],
    responseJson: `{
  "datasetId": "ds_support_v1",
  "generatedCount": 100,
  "status": "pending_review"
}`,
    goodToKnow:
      'Fine-tuning requires ORIGINZERO_FINETUNING_ENABLED=true and a connected OpenAI-compatible BYOM provider with a base model.',
  },

  evaluation: {
    title: 'Evaluate models',
    summary: 'Benchmark factual accuracy, grounding, latency, and cost before promoting a model to production.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/evaluation/runs' },
      { method: 'GET', path: '/api/model-intelligence/evaluation/recommendations' },
    ],
    howItWorks: [
      'Select a versioned dataset and a registered model ID to run a repeatable benchmark.',
      'Compare base models against fine-tuned checkpoints on the exact same test set.',
      'Call /recommendations (or client.listEvaluationRecommendations()) for suggestions ranked by quality, latency, and cost.',
    ],
    codeHeading: 'Start an evaluation run',
    codeTabs: [
      {
        id: 'eval-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'POST',
        endpoint: '/api/model-intelligence/evaluation/runs',
        code: `curl -X POST "${BASE_URL}/api/model-intelligence/evaluation/runs" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "datasetId": "ds_support_v1",
    "modelId": "mdl_gpt4o_mini",
    "name": "Support baseline check"
  }'`,
      },
      {
        id: 'eval-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.runEvaluation()',
        code: `const run = await client.runEvaluation({
  datasetId: 'ds_support_v1',
  modelId: 'mdl_gpt4o_mini',
  name: 'Support baseline check',
});

console.log(run.runId, run.status);`,
      },
      {
        id: 'eval-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.run_evaluation()',
        code: `run = client.run_evaluation(
    dataset_id="ds_support_v1",
    model_id="mdl_gpt4o_mini",
    name="Support baseline check",
)
print(run["runId"], run["status"])`,
      },
    ],
    responseJson: `{
  "runId": "eval_4410",
  "datasetId": "ds_support_v1",
  "modelId": "mdl_gpt4o_mini",
  "status": "queued"
}`,
    goodToKnow:
      'Completed fine-tuned models register automatically in your model catalog so you can evaluate them immediately with zero extra wiring.',
  },

  modelops: {
    title: 'Monitor in production',
    summary: 'Inspect latency, token spend, error rates, evaluation trends, and active alerts in one call.',
    endpoints: [
      { method: 'GET', path: '/api/model-intelligence/observability/overview' },
      { method: 'GET', path: '/api/model-intelligence/alerts' },
    ],
    howItWorks: [
      'Live request volume, p95 latency, and model error rates are aggregated automatically per organization.',
      'Evaluation pass rates sit right beside production traffic so quality regressions stand out early.',
      'Use monitoring rules and diagnostics (client.listMonitoringRules() / client.analyzeDiagnostics()) to investigate spikes.',
    ],
    codeHeading: 'Read your observability overview',
    codeTabs: [
      {
        id: 'ops-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'GET',
        endpoint: '/api/model-intelligence/observability/overview',
        code: `curl "${BASE_URL}/api/model-intelligence/observability/overview" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY"`,
      },
      {
        id: 'ops-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'GET',
        endpoint: 'client.getObservabilityOverview()',
        code: `const overview = await client.getObservabilityOverview();
console.log(overview.metrics);`,
      },
      {
        id: 'ops-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'GET',
        endpoint: 'client.get_observability_overview()',
        code: `overview = client.get_observability_overview()
print(overview["metrics"])`,
      },
    ],
    responseJson: `{
  "metrics": {
    "avgLatencyMs": 142.8,
    "evalPassRate": 0.984,
    "activeAlertsCount": 0
  }
}`,
    goodToKnow:
      'Prometheus metrics are also served at GET /metrics and GET /api/metrics/prometheus for Grafana or external alerting stacks.',
  },

  mcp: {
    title: 'Connect AI agents with MCP',
    summary: 'Give Claude Desktop, Cursor, or any MCP-compatible agent direct access to your OriginZero tools.',
    endpoints: [
      { method: 'POST', path: '/mcp' },
      { method: 'GET', path: '/api/mcp/status' },
    ],
    howItWorks: [
      'MCP (Model Context Protocol) lets coding and research agents discover and call tools over a standard interface.',
      'Point your MCP client at /mcp using Streamable HTTP transport and send your API key in the Authorization header.',
      'Every tool call inherits your tenant permissions, rate limits, and audit trail.',
    ],
    codeHeading: 'Add OriginZero to your MCP config',
    codeTabs: [
      {
        id: 'mcp-json',
        label: 'mcp.json',
        filename: 'mcp.json',
        code: `{
  "mcpServers": {
    "originzero": {
      "url": "${BASE_URL}/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_YOUR_API_KEY"
      }
    }
  }
}`,
      },
      {
        id: 'mcp-status-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'GET',
        endpoint: '/api/mcp/status',
        code: `curl "${BASE_URL}/api/mcp/status"`,
      },
    ],
    goodToKnow:
      'Keep API keys inside your MCP client’s secret/env settings rather than committing mcp.json to version control. Public server metadata is at /.well-known/mcp.json.',
  },

  commercial: {
    title: 'Usage & billing',
    summary: 'Check token usage, storage consumption, plan limits, and invoices from your own scripts.',
    endpoints: [
      { method: 'GET', path: '/api/commercial/usage' },
      { method: 'GET', path: '/api/commercial/subscription' },
      { method: 'POST', path: '/api/commercial/quotas/check' },
    ],
    howItWorks: [
      'Metering records retrieval requests, tokens, vault bytes, active spaces, and connectors per billing period.',
      'Quota checks verify remaining headroom before large batch ingestion or fine-tuning runs begin.',
      'Pass an optional periodKey query param (for example 2026-12) to inspect past billing months.',
    ],
    codeHeading: 'Read your usage breakdown',
    codeTabs: [
      {
        id: 'bill-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'GET',
        endpoint: '/api/commercial/usage',
        code: `curl "${BASE_URL}/api/commercial/usage" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY"`,
      },
      {
        id: 'bill-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'GET',
        endpoint: 'client.getUsageBreakdown()',
        code: `const usage = await client.getUsageBreakdown();
const sub = await client.getSubscription();
console.log(sub.tier, usage);`,
      },
      {
        id: 'bill-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'GET',
        endpoint: 'client.get_usage_breakdown()',
        code: `usage = client.get_usage_breakdown()
sub = client.get_subscription()
print(sub["tier"], usage)`,
      },
    ],
    responseJson: `{
  "periodKey": "2026-12",
  "tier": "BUSINESS",
  "monthlyTokensUsed": 1240890,
  "storageBytesUsed": 4194304000,
  "activeSpacesCount": 8,
  "activeConnectorsCount": 4,
  "spendingLimitCents": 50000
}`,
    goodToKnow:
      'Use POST /api/commercial/quotas/check (or client.checkQuota()) to dry-run projected spend or storage before launching heavy jobs.',
  },

  database: {
    title: 'Production database',
    summary: 'Start locally on SQLite with zero setup, then switch to PostgreSQL or Cloud SQL using env vars.',
    howItWorks: [
      'Local development defaults to SQLite so you can boot OriginZero without running external services.',
      'Set ORIGINZERO_DATABASE_DRIVER=postgres and DATABASE_URL to connect PostgreSQL or Google Cloud SQL.',
      'Pair PostgreSQL with GCS (Google Cloud Storage) for shared Raw Vault storage across multiple replicas.',
    ],
    codeHeading: 'Production environment variables',
    codeTabs: [
      {
        id: 'db-env',
        label: '.env',
        filename: '.env',
        code: `# Database driver (sqlite | postgres)
ORIGINZERO_DATABASE_DRIVER=postgres
DATABASE_URL=postgresql://user:pass@10.0.0.1:5432/originzero_prod

# Vault object storage (local | gcs)
ORIGINZERO_VAULT_BACKEND=gcs
GCS_VAULT_BUCKET=prod-originzero-vault

# 32-byte base64 key for encrypting BYOM & connector secrets
ORIGINZERO_MODEL_ENCRYPTION_KEY=<generated-32-byte-base64-key>`,
      },
    ],
    goodToKnow:
      'Store ORIGINZERO_MODEL_ENCRYPTION_KEY in a secret manager. Losing or changing it without re-encrypting rows prevents decrypting saved connector and model credentials.',
  },

  security: {
    title: 'Security',
    summary: 'Layered controls isolate tenant data, lock down outbound fetches, encrypt secrets, and audit every call.',
    howItWorks: [
      'Every server query scopes rows to the authenticated tenant using parameterized SQL.',
      'Outbound URL fetches pin DNS lookups and block private IP ranges and cloud metadata endpoints.',
      'Provider and connector secrets are encrypted with AES-256-GCM before storage and stripped from logs.',
    ],
    securityChecklist: [
      'SSRF protection pins DNS to public IPs and blocks internal ranges including 169.254.169.254.',
      'Connector and BYOM API keys are AES-256-GCM encrypted before writing to SQLite or PostgreSQL.',
      'Header-only API key auth rejects credentials placed in URL query parameters.',
      'Space permissions and audit logs govern every search, document upload, and model inference call.',
    ],
    goodToKnow:
      'Run npm run secrets:generate locally to create cryptographically random secrets in a gitignored .env file. Set ORIGINZERO_ORC_ENABLED=false (default) unless explicitly enabling the orchestration conductor.',
  },
};

function getTocEntries(activeId: string): TocEntry[] {
  if (activeId === 'quickstart') {
    return [
      { id: 'step-1', label: '1. Get your API key' },
      { id: 'step-2', label: '2. Retrieve a web page' },
      { id: 'step-3', label: '3. Search your data' },
    ];
  }
  const content = DOCS_CONTENT[activeId];
  if (!content) return [];
  const entries: TocEntry[] = [{ id: 'how-it-works', label: 'How it works' }];
  if (content.securityChecklist?.length) {
    entries.push({ id: 'key-controls', label: 'Key controls' });
  }
  if (content.codeTabs?.length) {
    entries.push({ id: 'example', label: content.codeHeading ?? 'Example' });
  }
  if (content.secondaryCodeTabs?.length) {
    entries.push({ id: 'optional-section', label: 'Optional: Verify claims' });
  }
  entries.push({ id: 'good-to-know', label: 'Good to know' });
  return entries;
}

function HelpfulFeedback({
  sectionId,
  votes,
  onVote,
}: {
  sectionId: string;
  votes: Record<string, 'up' | 'down'>;
  onVote: (id: string, value: 'up' | 'down') => void;
}) {
  const vote = votes[sectionId];

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-6">
      <span className="text-sm text-[#56585D]">
        {vote ? 'Thanks for the feedback.' : 'Was this helpful?'}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-pressed={vote === 'up'}
          aria-label="Yes, this page was helpful"
          onClick={() => onVote(sectionId, 'up')}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
            vote === 'up'
              ? 'border-[#4F46E5] bg-indigo-50 text-[#4F46E5]'
              : 'border-[#E5E7EB] bg-white text-[#56585D] hover:bg-slate-50 hover:text-[#101116]'
          }`}
        >
          <ThumbsUp className="size-3.5" aria-hidden="true" />
          <span>Yes</span>
        </button>
        <button
          type="button"
          aria-pressed={vote === 'down'}
          aria-label="No, this page needs improvement"
          onClick={() => onVote(sectionId, 'down')}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
            vote === 'down'
              ? 'border-slate-400 bg-slate-100 text-[#101116]'
              : 'border-[#E5E7EB] bg-white text-[#56585D] hover:bg-slate-50 hover:text-[#101116]'
          }`}
        >
          <ThumbsDown className="size-3.5" aria-hidden="true" />
          <span>No</span>
        </button>
      </div>
    </div>
  );
}

export function DocsPage() {
  const { navigate } = useCustomerAuth();

  const [activeCategory, setActiveCategory] = useState<string>(() => {
    if (typeof window === 'undefined') return 'quickstart';
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('section');
    const fromHash = window.location.hash.replace(/^#/, '');
    return resolveSectionId(fromQuery || fromHash || 'quickstart');
  });

  const [preferredLang, setPreferredLang] = useState<CodeLang>('curl');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [votes, setVotes] = useState<Record<string, 'up' | 'down'>>({});
  const [activeTocId, setActiveTocId] = useState<string>('step-1');

  const contentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const tocEntries = useMemo(() => getTocEntries(activeCategory), [activeCategory]);
  const currentIndex = useMemo(
    () => FLAT_ITEMS.findIndex((item) => item.id === activeCategory),
    [activeCategory]
  );
  const activeItem = currentIndex >= 0 ? FLAT_ITEMS[currentIndex] : FLAT_ITEMS[0];
  const prevItem = currentIndex > 0 ? FLAT_ITEMS[currentIndex - 1] : null;
  const nextItem =
    currentIndex >= 0 && currentIndex < FLAT_ITEMS.length - 1 ? FLAT_ITEMS[currentIndex + 1] : null;

  const activeContent = DOCS_CONTENT[activeCategory];

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return FLAT_ITEMS;
    return FLAT_ITEMS.filter((item) => {
      const content = DOCS_CONTENT[item.id];
      const haystack = [
        item.label,
        item.groupLabel ?? '',
        content?.title ?? '',
        content?.summary ?? '',
        ...(content?.endpoints?.map((ep) => ep.path) ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [searchQuery]);

  const handleSelectSection = (id: string) => {
    const resolved = resolveSectionId(id);
    setActiveCategory(resolved);
    setMobileMenuOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
    if (typeof window !== 'undefined') {
      const nextUrl = `${window.location.pathname}#${resolved}`;
      window.history.replaceState(null, '', nextUrl);
    }
    const firstToc = getTocEntries(resolved)[0];
    if (firstToc) setActiveTocId(firstToc.id);

    if (contentRef.current) {
      const top = contentRef.current.getBoundingClientRect().top + window.scrollY - 112;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  };

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleVote = (id: string, value: 'up' | 'down') => {
    setVotes((prev) => ({ ...prev, [id]: value }));
  };

  // Sync section on browser hash navigation
  useEffect(() => {
    const onHashChange = () => {
      const fromHash = window.location.hash.replace(/^#/, '');
      if (fromHash) {
        setActiveCategory(resolveSectionId(fromHash));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Global Cmd/Ctrl+K shortcut for quick doc jump
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Focus search input when modal opens
  useEffect(() => {
    if (!searchOpen) return;
    window.setTimeout(() => searchInputRef.current?.focus(), 0);
  }, [searchOpen]);

  // Body scroll lock when drawer or search dialog is open
  useEffect(() => {
    if (!mobileMenuOpen && !searchOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen, searchOpen]);

  // Scroll-spy for the right "On this page" mini-TOC
  useEffect(() => {
    if (typeof window === 'undefined' || tocEntries.length === 0) return;
    setActiveTocId(tocEntries[0].id);

    if (typeof IntersectionObserver === 'undefined') return;
    const elements = tocEntries
      .map((entry) => document.getElementById(entry.id))
      .filter((el): el is HTMLElement => el !== null);

    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveTocId(visible[0].target.id);
        }
      },
      {
        rootMargin: '-96px 0px -60% 0px',
        threshold: [0, 0.25, 0.5],
      }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [activeCategory, tocEntries]);

  const scrollToAnchor = (anchorId: string) => {
    const el = document.getElementById(anchorId);
    if (!el) return;
    setActiveTocId(anchorId);
    const y = el.getBoundingClientRect().top + window.scrollY - 104;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  };

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116] flex flex-col">
      <SiteHeader />

      <main id="main-content" tabIndex={-1} className="flex-1 bg-[#FAFAFA] outline-none">
        {/* Subtle docs header bar with faint indigo glow */}
        <section className="relative overflow-hidden border-b border-[#E5E7EB] bg-[#FAFAFA]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_85%_at_50%_-10%,rgba(79,70,229,0.09),transparent_72%)]"
          />
          <div className="relative mx-auto flex max-w-[1320px] flex-col gap-4 px-4 py-8 sm:px-8 sm:py-10 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl space-y-2">
              <div className="flex items-center gap-2 text-xs text-[#56585D]">
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className="hover:text-[#101116] transition-colors cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                >
                  Home
                </button>
                <span aria-hidden="true">/</span>
                <span className="font-medium text-[#101116]">Documentation</span>
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-[#101116] sm:text-4xl">
                Build with OriginZero
              </h1>
              <p className="text-base leading-relaxed text-[#56585D]">
                Give AI agents reliable web retrieval and governed private data — start making calls in under a minute.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex min-h-[40px] w-full items-center justify-between gap-4 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-sm text-[#56585D] transition-colors duration-200 hover:border-slate-300 hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] lg:w-72"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="size-4 text-slate-400" aria-hidden="true" />
                <span>Search documentation...</span>
              </span>
              <kbd className="rounded border border-[#E5E7EB] bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-500">
                ⌘K
              </kbd>
            </button>
          </div>
        </section>

        {/* Mobile sticky chip bar (< lg) */}
        <div className="sticky top-[68px] z-30 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md lg:hidden">
          <div className="flex items-center gap-2 px-4 py-2">
            <button
              type="button"
              aria-expanded={mobileMenuOpen}
              aria-controls="docs-mobile-drawer"
              onClick={() => setMobileMenuOpen(true)}
              className="shrink-0 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-slate-50 px-3 text-xs font-semibold text-[#101116] transition-colors hover:bg-slate-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
            >
              <Menu className="size-4 text-[#4F46E5]" aria-hidden="true" />
              <span>Menu</span>
            </button>

            <div className="h-5 w-px shrink-0 bg-[#E5E7EB]" aria-hidden="true" />

            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-none">
              {FLAT_ITEMS.map((item) => {
                const isSelected = activeCategory === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectSection(item.id)}
                    className={`shrink-0 inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 text-xs whitespace-nowrap transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                      isSelected
                        ? 'border border-indigo-200 bg-indigo-50 font-semibold text-[#4F46E5]'
                        : 'border border-transparent bg-transparent font-medium text-[#56585D] hover:bg-slate-100 hover:text-[#101116]'
                    }`}
                  >
                    {item.icon === 'zap' && <Zap className="size-3.5" aria-hidden="true" />}
                    <span>{item.shortLabel ?? item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Mobile bottom sheet navigation drawer */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Documentation navigation"
          >
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-[#101116]/35 backdrop-blur-[2px] cursor-pointer"
            />
            <div
              id="docs-mobile-drawer"
              className="fixed inset-x-0 bottom-0 max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t border-[#E5E7EB] bg-white px-5 pb-8 pt-3"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" aria-hidden="true" />
              <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
                <span className="text-sm font-semibold text-[#101116]">Documentation</span>
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-[#56585D] hover:bg-slate-100 hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-4 space-y-5">
                {DOC_SECTIONS.map((group) => (
                  <div key={group.id}>
                    <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                      {group.label}
                    </p>
                    <ul className="space-y-0.5">
                      {group.items.map((item) => {
                        const isSelected = activeCategory === item.id;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => handleSelectSection(item.id)}
                              className={`flex w-full min-h-[42px] items-center gap-2 rounded-lg border-l-[3px] px-3 py-2 text-left text-sm transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                                isSelected
                                  ? 'border-l-[#4F46E5] bg-indigo-50 font-semibold text-[#4F46E5]'
                                  : 'border-l-transparent text-[#56585D] hover:bg-slate-50 hover:text-[#101116]'
                              }`}
                            >
                              {item.icon === 'zap' && (
                                <Zap className="size-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>{item.label}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}

                <div className="rounded-xl border border-[#E5E7EB] bg-slate-50 p-4">
                  <div className="text-sm font-semibold text-[#101116]">Ready to start?</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#56585D]">
                    Create a free account to grab your API key and open the console.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate('/register');
                    }}
                    className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#4F46E5] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#4338CA] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2"
                  >
                    <span>Get API key</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Quick Search Modal (Cmd+K) */}
        {searchOpen && (
          <div
            className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-20 sm:pt-24"
            role="dialog"
            aria-modal="true"
            aria-label="Search documentation"
          >
            <button
              type="button"
              aria-label="Close search"
              onClick={() => setSearchOpen(false)}
              className="fixed inset-0 bg-[#101116]/35 backdrop-blur-[2px] cursor-pointer"
            />
            <div className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-xl">
              <div className="flex items-center gap-2.5 border-b border-[#E5E7EB] px-4 py-3">
                <Search className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchResults[0]) {
                      handleSelectSection(searchResults[0].id);
                    }
                  }}
                  placeholder="Jump to a guide or endpoint..."
                  className="w-full bg-transparent text-sm text-[#101116] placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="rounded border border-[#E5E7EB] px-1.5 py-0.5 font-mono text-[10px] text-slate-500 hover:bg-slate-50 cursor-pointer"
                >
                  ESC
                </button>
              </div>
              <div className="max-h-80 overflow-y-auto p-2">
                {searchResults.length === 0 ? (
                  <p className="px-3 py-8 text-center text-sm text-[#56585D]">
                    No documentation pages matched &ldquo;{searchQuery}&rdquo;.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {searchResults.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectSection(item.id)}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-indigo-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-[#101116]">
                              {item.label}
                            </div>
                            <div className="text-xs text-[#56585D]">{item.groupLabel}</div>
                          </div>
                          <ArrowRight className="size-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Main 3-column docs shell */}
        <section className="mx-auto max-w-[1320px] px-4 py-8 sm:px-8 sm:py-12">
          <div className="grid gap-10 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_200px] xl:gap-12">
            {/* Left sticky sidebar (lg+) */}
            <aside
              aria-label="Documentation sections"
              className="hidden lg:block lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:pr-4 space-y-6"
            >
              {DOC_SECTIONS.map((group) => {
                const isCollapsed = Boolean(collapsedGroups[group.id]);
                return (
                  <div key={group.id}>
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(group.id)}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 transition-colors hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                    >
                      <span>{group.label}</span>
                      {isCollapsed ? (
                        <ChevronRight className="size-3.5 text-slate-400" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="size-3.5 text-slate-400" aria-hidden="true" />
                      )}
                    </button>

                    {!isCollapsed && (
                      <ul className="mt-1.5 space-y-0.5">
                        {group.items.map((item) => {
                          const isSelected = activeCategory === item.id;
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => handleSelectSection(item.id)}
                                className={`flex w-full items-center gap-2 rounded-r-lg border-l-[3px] py-1.5 pl-3 pr-2.5 text-left text-[14px] leading-snug transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                                  isSelected
                                    ? 'border-l-[#4F46E5] bg-indigo-50 font-medium text-[#4F46E5]'
                                    : 'border-l-transparent text-[#56585D] hover:bg-slate-100/70 hover:text-[#101116]'
                                }`}
                              >
                                {item.icon === 'zap' && (
                                  <Zap
                                    className={`size-3.5 shrink-0 ${
                                      isSelected ? 'text-[#4F46E5]' : 'text-slate-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="truncate">{item.label}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                <div className="text-[13px] font-semibold text-[#101116]">Need an API key?</div>
                <p className="mt-1 text-xs leading-relaxed text-[#56585D]">
                  Create a free account to copy your key and start testing in seconds.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#4338CA] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-2"
                >
                  <span>Get API key</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </aside>

            {/* Center content panel (max-w 720px) */}
            <div ref={contentRef} className="min-w-0 max-w-[720px] space-y-12">
              {activeCategory === 'quickstart' ? (
                <article className="space-y-10">
                  <header className="space-y-2.5">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5]">
                      <Zap className="size-3.5" aria-hidden="true" />
                      <span>Quickstart</span>
                    </div>
                    <h2 className="text-2xl font-bold tracking-tight text-[#101116] sm:text-3xl">
                      Make your first call in 3 steps
                    </h2>
                    <p className="text-base leading-relaxed text-[#56585D]">
                      From API key to a grounded answer in under a minute.
                    </p>
                  </header>

                  {/* 3-step vertical timeline */}
                  <div className="relative space-y-6">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-7 left-[13.5px] top-7 w-px bg-[#E5E7EB]"
                    />

                    {/* Step 1 */}
                    <section id="step-1" className="relative flex gap-4 sm:gap-5 scroll-mt-28">
                      <div className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-semibold text-white">
                        1
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-4">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <h3 className="text-lg font-semibold text-[#101116]">
                              Get your API key
                            </h3>
                            <p className="mt-1 text-sm leading-relaxed text-[#56585D]">
                              Create a free account and copy your key from the console.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate('/register')}
                            className="shrink-0 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-4 text-sm font-semibold text-[#101116] transition-colors duration-200 hover:border-[#4F46E5] hover:text-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                          >
                            <span>Get API key</span>
                            <ArrowRight className="size-4" aria-hidden="true" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectSection('auth')}
                          className="text-xs font-medium text-[#4F46E5] underline-offset-4 hover:underline cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                        >
                          See how header authentication works
                        </button>
                      </div>
                    </section>

                    {/* Step 2 */}
                    <section id="step-2" className="relative flex gap-4 sm:gap-5 scroll-mt-28">
                      <div className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-semibold text-white">
                        2
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-4">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-lg font-semibold text-[#101116]">
                                Retrieve any web page
                              </h3>
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#4F46E5]">
                                POST /api/retrieve
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => navigate('/api?endpoint=retrieve')}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#4F46E5]/30 bg-indigo-50/70 px-3 py-1 text-xs font-semibold text-[#4F46E5] transition-colors hover:bg-[#4F46E5] hover:text-white cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                            >
                              <Play className="size-3" aria-hidden="true" />
                              <span>Try it</span>
                            </button>
                          </div>
                          <p className="mt-1 text-sm leading-relaxed text-[#56585D]">
                            Pull clean, readable text from any URL with automatic caching and fallback rendering.
                          </p>
                        </div>

                        <CodeBlock
                          tabs={QUICKSTART_RETRIEVE_TABS}
                          preferredLang={preferredLang}
                          onSelectLang={setPreferredLang}
                        />

                        <ExampleResponse
                          json={`{
  "url": "https://docs.example.org/pricing",
  "title": "Pricing",
  "layer": "LITE",
  "cached": false,
  "content": "# Pricing\\n\\nStart free, then scale by usage."
}`}
                        />
                      </div>
                    </section>

                    {/* Step 3 */}
                    <section id="step-3" className="relative flex gap-4 sm:gap-5 scroll-mt-28">
                      <div className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-semibold text-white">
                        3
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-4">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-lg font-semibold text-[#101116]">
                              Search your own data
                            </h3>
                            <button
                              type="button"
                              onClick={() => navigate('/api?endpoint=retrieval-search')}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#4F46E5]/30 bg-indigo-50/70 px-3 py-1 text-xs font-semibold text-[#4F46E5] transition-colors hover:bg-[#4F46E5] hover:text-white cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                            >
                              <Play className="size-3" aria-hidden="true" />
                              <span>Try it</span>
                            </button>
                          </div>
                          <p className="mt-1 text-sm leading-relaxed text-[#56585D]">
                            Upload a doc, create a space, and query it with hybrid search — keyword + semantic — merged automatically.
                          </p>
                        </div>

                        <CodeBlock
                          tabs={QUICKSTART_SEARCH_TABS}
                          preferredLang={preferredLang}
                          onSelectLang={setPreferredLang}
                        />

                        <ExampleResponse
                          json={`{
  "retrievalId": "ret_8842",
  "mode": "hybrid",
  "results": [
    {
      "evidenceId": "ev_209",
      "spaceId": "spc_support_docs",
      "title": "Refund Policy",
      "score": 0.928,
      "snippet": "Annual plans qualify for a prorated refund within 30 days."
    }
  ]
}`}
                        />
                      </div>
                    </section>
                  </div>

                  {/* Next footer + feedback */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                    {nextItem && (
                      <button
                        type="button"
                        onClick={() => handleSelectSection(nextItem.id)}
                        className="group inline-flex min-h-[54px] items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-left transition-colors duration-200 hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] sm:min-w-[260px]"
                      >
                        <div>
                          <div className="text-[11px] font-medium text-[#56585D]">Next</div>
                          <div className="text-sm font-semibold text-[#101116] group-hover:text-[#4F46E5]">
                            {nextItem.label}
                          </div>
                        </div>
                        <ArrowRight className="size-4 shrink-0 text-slate-400 group-hover:text-[#4F46E5]" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <HelpfulFeedback sectionId="quickstart" votes={votes} onVote={handleVote} />
                </article>
              ) : activeContent ? (
                <article className="space-y-12">
                  <header className="space-y-3">
                    <div className="flex items-center gap-2 text-xs text-[#56585D]">
                      <span className="uppercase tracking-[0.06em] font-semibold text-slate-400">
                        {activeItem.groupLabel}
                      </span>
                      <span aria-hidden="true">/</span>
                      <span className="text-[#101116] font-medium">{activeItem.label}</span>
                    </div>
                    <h2 className="text-2xl font-bold tracking-tight text-[#101116] sm:text-3xl">
                      {activeContent.title}
                    </h2>
                    <p className="text-base leading-relaxed text-[#56585D]">
                      {activeContent.summary}
                    </p>

                    {activeContent.endpoints && activeContent.endpoints.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {activeContent.endpoints.map((ep) => (
                          <div
                            key={`${ep.method}-${ep.path}`}
                            className="inline-flex max-w-full items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5"
                          >
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getMethodBadgeClasses(ep.method)}`}
                            >
                              {ep.method}
                            </span>
                            <code className="truncate font-mono text-[11.5px] text-[#101116]">
                              {ep.path}
                            </code>
                          </div>
                        ))}
                      </div>
                    )}
                  </header>

                  {/* How it works */}
                  <section id="how-it-works" className="scroll-mt-28 space-y-3">
                    <h3 className="text-lg font-semibold text-[#101116]">How it works</h3>
                    <ul className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-6">
                      {activeContent.howItWorks.map((point, idx) => (
                        <li key={idx} className="flex items-start gap-3 text-sm leading-relaxed text-[#56585D]">
                          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-[#4F46E5]" aria-hidden="true" />
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </section>

                  {/* Optional SDK link cards */}
                  {activeContent.showSdkCards && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => navigate('/developers/typescript-sdk')}
                        className="group rounded-2xl border border-[#E5E7EB] bg-white p-5 text-left transition-colors duration-200 hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#101116]">
                          <Terminal className="size-4 text-[#4F46E5]" aria-hidden="true" />
                          <span>@originzero/sdk</span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                          Typed TypeScript client covering retrieval, spaces, hybrid search, chat, and billing.
                        </p>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5]">
                          Read TypeScript guide <ChevronRight className="size-3.5" aria-hidden="true" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate('/developers/python-sdk')}
                        className="group rounded-2xl border border-[#E5E7EB] bg-white p-5 text-left transition-colors duration-200 hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#101116]">
                          <Terminal className="size-4 text-[#4F46E5]" aria-hidden="true" />
                          <span>originzero_client</span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                          Zero-dependency Python client for pipelines, eval scripts, and dataset workflows.
                        </p>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5]">
                          Read Python guide <ChevronRight className="size-3.5" aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Optional security checklist */}
                  {activeContent.securityChecklist && activeContent.securityChecklist.length > 0 && (
                    <section id="key-controls" className="scroll-mt-28 space-y-3">
                      <h3 className="text-lg font-semibold text-[#101116]">Key controls</h3>
                      <div className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-6">
                        {activeContent.securityChecklist.map((item, idx) => (
                          <div key={idx} className="flex items-start gap-2.5 text-sm text-[#101116]">
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                            <span className="leading-relaxed">{item}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Primary code example */}
                  {activeContent.codeTabs && activeContent.codeTabs.length > 0 && (
                    <section id="example" className="scroll-mt-28 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-lg font-semibold text-[#101116]">
                          {activeContent.codeHeading ?? 'Example'}
                        </h3>
                        {activeContent.tryItEndpointId && (
                          <button
                            type="button"
                            onClick={() => navigate(`/api?endpoint=${activeContent.tryItEndpointId}`)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#4F46E5]/30 bg-indigo-50/70 px-3 py-1 text-xs font-semibold text-[#4F46E5] transition-colors hover:bg-[#4F46E5] hover:text-white cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                          >
                            <Play className="size-3" aria-hidden="true" />
                            <span>Try it</span>
                          </button>
                        )}
                      </div>
                      <CodeBlock
                        tabs={activeContent.codeTabs}
                        preferredLang={preferredLang}
                        onSelectLang={setPreferredLang}
                      />
                      {activeContent.responseJson && (
                        <ExampleResponse
                          json={activeContent.responseJson}
                          label={activeContent.responseLabel}
                        />
                      )}
                    </section>
                  )}

                  {/* Optional secondary block (e.g. GIE fact verification) */}
                  {activeContent.secondaryCodeTabs && activeContent.secondaryCodeTabs.length > 0 && (
                    <section id="optional-section" className="scroll-mt-28 space-y-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-lg font-semibold text-[#101116]">
                            {activeContent.secondaryCodeHeading}
                          </h3>
                          {activeContent.secondaryTryItEndpointId && (
                            <button
                              type="button"
                              onClick={() => navigate(`/api?endpoint=${activeContent.secondaryTryItEndpointId}`)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#4F46E5]/30 bg-indigo-50/70 px-3 py-1 text-xs font-semibold text-[#4F46E5] transition-colors hover:bg-[#4F46E5] hover:text-white cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                            >
                              <Play className="size-3" aria-hidden="true" />
                              <span>Try it</span>
                            </button>
                          )}
                        </div>
                        {activeContent.secondaryCodeDescription && (
                          <p className="text-sm leading-relaxed text-[#56585D]">
                            {activeContent.secondaryCodeDescription}
                          </p>
                        )}
                      </div>
                      <CodeBlock
                        tabs={activeContent.secondaryCodeTabs}
                        preferredLang={preferredLang}
                        onSelectLang={setPreferredLang}
                      />
                      {activeContent.secondaryGoodToKnow && (
                        <aside className="rounded-r-xl border border-[#E5E7EB] border-l-[3px] border-l-[#4F46E5] bg-slate-50 px-5 py-4">
                          <div className="text-xs font-semibold text-[#101116]">Good to know</div>
                          <p className="mt-1 text-sm leading-relaxed text-[#56585D]">
                            {activeContent.secondaryGoodToKnow}
                          </p>
                        </aside>
                      )}
                    </section>
                  )}

                  {/* Good to know callout */}
                  <aside
                    id="good-to-know"
                    className="scroll-mt-28 rounded-r-xl border border-[#E5E7EB] border-l-[3px] border-l-[#4F46E5] bg-slate-50 px-5 py-4"
                  >
                    <div className="text-xs font-semibold text-[#101116]">Good to know</div>
                    <p className="mt-1 text-sm leading-relaxed text-[#56585D]">
                      {activeContent.goodToKnow}
                    </p>
                  </aside>

                  {/* Prev / Next pagination */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {prevItem ? (
                      <button
                        type="button"
                        onClick={() => handleSelectSection(prevItem.id)}
                        className="group flex min-h-[58px] items-center gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-left transition-colors duration-200 hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <ArrowLeft className="size-4 shrink-0 text-slate-400 group-hover:text-[#4F46E5]" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-[#56585D]">Previous</div>
                          <div className="truncate text-sm font-semibold text-[#101116] group-hover:text-[#4F46E5]">
                            {prevItem.label}
                          </div>
                        </div>
                      </button>
                    ) : (
                      <div />
                    )}

                    {nextItem ? (
                      <button
                        type="button"
                        onClick={() => handleSelectSection(nextItem.id)}
                        className="group flex min-h-[58px] items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-right transition-colors duration-200 hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-medium text-[#56585D]">Next</div>
                          <div className="truncate text-sm font-semibold text-[#101116] group-hover:text-[#4F46E5]">
                            {nextItem.label}
                          </div>
                        </div>
                        <ArrowRight className="size-4 shrink-0 text-slate-400 group-hover:text-[#4F46E5]" aria-hidden="true" />
                      </button>
                    ) : (
                      <div />
                    )}
                  </div>

                  <HelpfulFeedback sectionId={activeCategory} votes={votes} onVote={handleVote} />
                </article>
              ) : null}
            </div>

            {/* Right sticky mini-TOC (xl+) */}
            <aside aria-label="On this page" className="hidden xl:block xl:sticky xl:top-24 xl:self-start">
              {tocEntries.length > 0 && (
                <div className="space-y-3 border-l border-[#E5E7EB] pl-4">
                  <p className="text-xs font-semibold text-[#101116]">On this page</p>
                  <ul className="space-y-2">
                    {tocEntries.map((entry) => {
                      const isActive = activeTocId === entry.id;
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            onClick={() => scrollToAnchor(entry.id)}
                            className={`w-full text-left text-xs leading-snug transition-colors duration-200 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                              isActive
                                ? 'font-semibold text-[#4F46E5]'
                                : 'text-[#56585D] hover:text-[#101116]'
                            }`}
                          >
                            {entry.label}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </aside>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
