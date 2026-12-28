import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Menu,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  X,
  Zap,
} from 'lucide-react';

type CodeLang = 'curl' | 'ts' | 'python';

interface CodeTab {
  id: string;
  label: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  endpoint?: string;
  filename?: string;
  code: string;
  isPreferredLang?: CodeLang;
}

interface EndpointBadge {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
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
      { id: 'quickstart', label: 'Quickstart', icon: 'zap' },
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

const FLAT_ITEMS: DocNavItem[] = DOC_SECTIONS.flatMap((group) => group.items);
const VALID_SECTION_IDS = new Set(FLAT_ITEMS.map((item) => item.id));

function resolveSectionId(raw: string | null | undefined): string {
  if (!raw) return 'quickstart';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'getting-started') return 'quickstart';
  if (VALID_SECTION_IDS.has(normalized)) return normalized;
  return 'quickstart';
}

function getMethodBadgeClasses(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', dark = false): string {
  if (dark) {
    switch (method) {
      case 'GET':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
      case 'POST':
        return 'bg-indigo-500/20 text-indigo-300 border-indigo-400/30';
      case 'PATCH':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
      case 'DELETE':
        return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    }
  }
  switch (method) {
    case 'GET':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'POST':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'PATCH':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'DELETE':
      return 'bg-rose-50 text-rose-700 border-rose-200';
  }
}

/**
 * Pure-JSX lightweight syntax highlighter (no dangerouslySetInnerHTML).
 * Highlights comments, JSON keys, strings, flags, and common keywords in muted tones.
 */
function renderHighlightedLine(line: string, lineIndex: number): ReactNode {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return (
      <span key={lineIndex} className="text-slate-400">
        {line}
      </span>
    );
  }

  const tokens: ReactNode[] = [];
  const pattern =
    /("(?:\\.|[^"\\])*"\s*:)|("(?:\\.|[^"\\])*")|('(?:\\.|[^'\\])*')|\b(import|from|export|const|let|await|async|new|return|def|curl|true|false|null|True|False|None)\b|(\s-[A-Za-z-]+\b)|(\b\d+(?:\.\d+)?\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }

    const full = match[0];
    if (match[1]) {
      const colonPos = full.lastIndexOf(':');
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-sky-300">
          {full.slice(0, colonPos)}
        </span>,
        full.slice(colonPos)
      );
    } else if (match[2] || match[3]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-emerald-300">
          {full}
        </span>
      );
    } else if (match[4]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-indigo-300">
          {full}
        </span>
      );
    } else if (match[5]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-slate-300">
          {full}
        </span>
      );
    } else if (match[6]) {
      tokens.push(
        <span key={`${lineIndex}-${tokenIdx++}`} className="text-amber-200">
          {full}
        </span>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }

  return tokens.length > 0 ? tokens : line;
}

interface CodeBlockProps {
  tabs?: CodeTab[];
  code?: string;
  label?: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  endpoint?: string;
  filename?: string;
  preferredLang?: CodeLang;
  onSelectLang?: (lang: CodeLang) => void;
}

function CodeBlock({
  tabs,
  code,
  label,
  method,
  endpoint,
  filename,
  preferredLang,
  onSelectLang,
}: CodeBlockProps) {
  const [localTabId, setLocalTabId] = useState<string>(tabs?.[0]?.id ?? '');
  const [copied, setCopied] = useState(false);

  const activeTab = useMemo(() => {
    if (!tabs || tabs.length === 0) return null;
    if (preferredLang) {
      const matchedPreferred = tabs.find((t) => t.isPreferredLang === preferredLang);
      if (matchedPreferred) return matchedPreferred;
    }
    return tabs.find((t) => t.id === localTabId) ?? tabs[0];
  }, [tabs, preferredLang, localTabId]);

  const activeCode = activeTab ? activeTab.code : (code ?? '');
  const activeLabel = activeTab ? activeTab.label : (label ?? 'Code');
  const activeMethod = activeTab ? activeTab.method : method;
  const activeEndpoint = activeTab ? activeTab.endpoint : endpoint;
  const activeFilename = activeTab ? activeTab.filename : filename;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(activeCode);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = activeCode;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const lines = activeCode.split('\n');

  return (
    <div className="space-y-2.5">
      {tabs && tabs.length > 1 && (
        <div
          role="tablist"
          aria-label="Code language"
          className="flex flex-wrap items-center gap-1.5"
        >
          {tabs.map((tab) => {
            const isSelected = activeTab?.id === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setLocalTabId(tab.id);
                  if (tab.isPreferredLang && onSelectLang) {
                    onSelectLang(tab.isPreferredLang);
                  }
                }}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] focus-visible:ring-offset-1 ${
                  isSelected
                    ? 'bg-[#101116] text-white'
                    : 'bg-white text-[#56585D] border border-[#E5E7EB] hover:text-[#101116] hover:border-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-[#0D1117] overflow-hidden shadow-[0_1px_2px_rgba(16,17,22,0.06)]">
        <div className="flex items-center justify-between gap-3 border-b border-slate-800/90 bg-[#131820] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {activeMethod && (
              <span
                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${getMethodBadgeClasses(activeMethod, true)}`}
              >
                {activeMethod}
              </span>
            )}
            <span className="truncate font-mono text-[11px] text-slate-300">
              {activeEndpoint ?? activeFilename ?? activeLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? 'Code copied' : 'Copy code'}
            className="shrink-0 inline-flex min-h-[30px] items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-800/60 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700/80 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-emerald-400" />
                <span className="text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5 text-slate-400" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-[1.65] text-slate-200">
          <code>
            {lines.map((line, i) => (
              <span key={i} className="block">
                {renderHighlightedLine(line, i)}
              </span>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}

function ExampleResponse({
  json,
  label = 'Example response',
}: {
  json: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#56585D] transition-colors hover:border-slate-300 hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        <span>{label}</span>
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
          JSON
        </span>
      </button>

      {open && (
        <CodeBlock
          label="JSON"
          filename="200 OK · response.json"
          code={json}
        />
      )}
    </div>
  );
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
          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
            vote === 'up'
              ? 'border-[#4F46E5] bg-indigo-50 text-[#4F46E5]'
              : 'border-[#E5E7EB] bg-white text-[#56585D] hover:text-[#101116] hover:border-slate-300'
          }`}
        >
          <ThumbsUp className="size-3.5" />
          <span>Yes</span>
        </button>
        <button
          type="button"
          aria-pressed={vote === 'down'}
          aria-label="No, this page needs improvement"
          onClick={() => onVote(sectionId, 'down')}
          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
            vote === 'down'
              ? 'border-[#101116] bg-slate-100 text-[#101116]'
              : 'border-[#E5E7EB] bg-white text-[#56585D] hover:text-[#101116] hover:border-slate-300'
          }`}
        >
          <ThumbsDown className="size-3.5" />
          <span>No</span>
        </button>
      </div>
    </div>
  );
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
    title: 'Authentication & API keys',
    summary: 'Send your organization API key in a request header so every call is scoped to your tenant.',
    endpoints: [{ method: 'GET', path: '/api/keys' }],
    howItWorks: [
      'Pass your key using Authorization: Bearer oz_live_... (or the X-API-Key header).',
      'Keys are strictly scoped to your organization and rejected if sent in URL query strings.',
      'Rotate or revoke compromised keys anytime from the Console without downtime.',
    ],
    codeHeading: 'Authenticate requests',
    codeTabs: [
      {
        id: 'auth-curl',
        label: 'cURL',
        isPreferredLang: 'curl',
        method: 'GET',
        endpoint: '/api/model-intelligence/spaces',
        code: `# Standard Bearer token header
curl "${BASE_URL}/api/model-intelligence/spaces" \\
  -H "Authorization: Bearer oz_live_YOUR_API_KEY"

# Alternative custom header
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
      'Never expose API keys in browser bundles or public repositories. Store ORIGINZERO_API_KEY in your server environment and proxy requests through your backend.',
  },
  sdks: {
    title: 'SDKs (TypeScript & Python)',
    summary: 'Use the typed official clients for web retrieval, knowledge spaces, search, workspaces, and billing.',
    howItWorks: [
      'Both SDKs accept baseUrl, apiKey, and an optional projectId to scope calls automatically.',
      'Structured errors throw OriginZeroApiError with status, code, and retryable fields.',
      'Rate-limit headers from the API are captured on client.lastRateLimit after each request.',
    ],
    showSdkCards: true,
    codeHeading: 'Initialize once and reuse',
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
    console.warn('Temporary failure:', err.code, err.status);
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
        print("Temporary failure:", err.code, err.status)
    raise`,
      },
    ],
    goodToKnow:
      'If you run a self-hosted OriginZero instance, pass your own baseUrl (for example http://localhost:3000 in local development).',
  },
  'web-retrieval': {
    title: 'Fetch web pages',
    summary: 'Turn any public URL into clean, AI-ready text with automatic caching and fallback rendering.',
    endpoints: [
      { method: 'POST', path: '/api/retrieve' },
      { method: 'POST', path: '/api/research' },
    ],
    howItWorks: [
      'OriginZero checks the cache first, then tries lightweight HTTP parsing before spinning up a headless browser.',
      'Choose a policy — balanced, lowest_cost, lowest_latency, or max_freshness — to trade speed for freshness.',
      'Set allowBrowser: false if you only want fast HTTP reads without JavaScript rendering.',
    ],
    codeHeading: 'Retrieve a page',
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
        code: `const result = await client.retrieveUrl({
  url: 'https://docs.example.org/release-notes',
  policy: 'max_freshness',
  allowBrowser: true,
  bypassCache: false,
});

console.log(result.layer, result.content.length);`,
      },
      {
        id: 'web-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.retrieve_url()',
        code: `result = client.retrieve_url(
    url="https://docs.example.org/release-notes",
    policy="max_freshness",
    allow_browser=True,
    bypass_cache=False,
)

print(result["layer"], len(result["content"]))`,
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
      'Every outbound request passes DNS pinning and SSRF protection, so private network addresses and cloud metadata IPs are always blocked.',
  },
  connectors: {
    title: 'Connect data sources',
    summary: 'Sync documents from tools like Notion, Slack, Google Drive, GitHub, or PostgreSQL on a schedule.',
    endpoints: [
      { method: 'GET', path: '/api/model-intelligence/connectors/catalog' },
      { method: 'POST', path: '/api/model-intelligence/connectors' },
      { method: 'POST', path: '/api/model-intelligence/connectors/:connectorId/sync' },
    ],
    howItWorks: [
      'List available integrations from the connector catalog to see required fields and OAuth support.',
      'Create a connector with encrypted credentials; secrets are stored using AES-256-GCM encryption.',
      'Trigger an incremental or full sync manually, or attach a cron schedule so changes flow in automatically.',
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
    "name": "Engineering Notion",
    "provider": "notion",
    "syncSchedule": "0 * * * *"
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
        endpoint: 'client.syncConnector()',
        code: `const catalog = await client.listConnectorCatalog();
const connectors = await client.listConnectors();

// Kick off an incremental sync
const job = await client.syncConnector(connectors.connectors[0].connectorId, {
  mode: 'incremental',
});

console.log('Catalog items:', catalog.items.length, 'Job:', job);`,
      },
      {
        id: 'conn-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'POST',
        endpoint: 'client.sync_connector()',
        code: `catalog = client.list_connector_catalog()
connectors = client.list_connectors()

job = client.sync_connector(
    connectors["connectors"][0]["connectorId"],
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
      'Failed sync items land in the dead-letter queue at GET /api/model-intelligence/connectors/dead-letter so you can inspect and replay errors safely.',
  },
  vault: {
    title: 'Upload documents',
    summary: 'Store PDFs, Office files, Markdown, and scanned documents with automatic text extraction and versioning.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/vault/upload' },
      { method: 'GET', path: '/api/model-intelligence/vault/artifacts' },
    ],
    howItWorks: [
      'Uploads are saved immutably with a SHA-256 fingerprint — a unique hash that verifies file integrity.',
      'Text extraction and OCR (reading text from scanned PDFs and images) run automatically during ingestion.',
      'Each file is split into clean chunks ready to be linked into one or more knowledge spaces.',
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
  -F "title=Employee Handbook"`,
      },
      {
        id: 'vault-ts',
        label: 'TypeScript',
        isPreferredLang: 'ts',
        method: 'POST',
        endpoint: 'client.uploadVaultFile()',
        code: `import { readFile } from 'node:fs/promises';

const bytes = await readFile('./handbook.pdf');
const artifact = await client.uploadVaultFile({
  file: new Blob([bytes], { type: 'application/pdf' }),
  filename: 'handbook.pdf',
  title: 'Employee Handbook',
});

console.log(artifact.artifactId, artifact.sha256);`,
      },
      {
        id: 'vault-py',
        label: 'Python',
        isPreferredLang: 'python',
        method: 'GET',
        endpoint: 'client.list_vault_artifacts()',
        code: `# List uploaded vault artifacts and check ingestion jobs
artifacts = client.list_vault_artifacts()
for item in artifacts["artifacts"]:
    print(item["artifactId"], item["filename"])`,
      },
    ],
    responseJson: `{
  "artifactId": "art_1948",
  "title": "Employee Handbook",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "version": 1,
  "status": "processing"
}`,
    goodToKnow:
      'Use GET /api/model-intelligence/vault/capabilities to see maximum upload sizes and supported MIME types for your deployment.',
  },
  spaces: {
    title: 'Organize knowledge spaces',
    summary: 'Group documents into permissioned collections with access rules, redaction policies, and audit trails.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/spaces' },
      { method: 'POST', path: '/api/model-intelligence/spaces/:spaceId/documents' },
    ],
    howItWorks: [
      'A knowledge space acts like a governed folder: separate Support, Legal, and Engineering docs cleanly.',
      'Attach documents from the Raw Vault without duplicating storage or losing original version history.',
      'Configure redaction rules (masking sensitive fields like emails or keys) and review access logs per space.',
    ],
    codeHeading: 'Create a space and link a document',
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

# Attach an existing vault artifact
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
    visibility="private",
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
      'Every search and chat call respects the caller’s space permissions automatically — unauthorized chunks are never retrieved or sent to a model.',
  },
  retrieval: {
    title: 'Search your data',
    summary: 'Run fast, permission-checked search across your knowledge spaces and get ranked evidence chunks.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/retrieval/search' },
      { method: 'POST', path: '/api/model-intelligence/retrieval/context' },
    ],
    howItWorks: [
      'Hybrid search — exact keyword matching + semantic meaning search — is merged automatically for higher recall.',
      'Pass mode: "keyword", "semantic", "hybrid", or "structured" depending on the query type.',
      'Use /retrieval/context when you want a pre-packed prompt window capped to a specific token budget.',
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

console.log(res.results.map((r: any) => r.snippet));`,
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
    goodToKnow:
      'Dedicated lexical and semantic routes also exist at POST /api/model-intelligence/retrieval/search/lexical and /search/semantic for A/B testing retrieval quality.',
  },
  workspace: {
    title: 'Chat with your data',
    summary: 'Send questions to your own connected AI models and get answers grounded with verifiable citations.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/workspaces/:workspaceId/chat' },
      { method: 'POST', path: '/api/model-intelligence/workspaces/:workspaceId/chat/stream' },
    ],
    howItWorks: [
      'BYOM (Bring Your Own Model) lets you connect OpenAI, Anthropic, Gemini, or OpenAI-compatible endpoints using encrypted keys.',
      'Each workspace binds a model to allowed knowledge spaces so answers only draw from approved sources.',
      'Pass conversationId to continue a multi-turn thread, or hit /chat/stream for Server-Sent Events streaming.',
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
      'Provider API keys are decrypted strictly in memory during inference and scrubbed from all error logs and API responses.',
  },
  temporal: {
    title: 'Track changes over time',
    summary: 'Save point-in-time web snapshots, diff revisions, and monitor key pages for meaningful updates.',
    endpoints: [
      { method: 'POST', path: '/api/temporal/snapshot' },
      { method: 'POST', path: '/api/temporal/compare' },
      { method: 'POST', path: '/api/temporal/monitor' },
    ],
    howItWorks: [
      'Capture a snapshot of any URL to record an immutable copy and content hash.',
      'Compare two snapshot IDs (or compare the latest versions of a URL) to inspect added and removed text.',
      'Register a monitor to re-check pages automatically and spot policy, pricing, or docs drift early.',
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
      'Use GET /api/temporal/changes to poll recent detected updates across all your monitored URLs.',
  },
  training: {
    title: 'Build training datasets',
    summary: 'Turn approved knowledge spaces into reviewed Q&A datasets, export JSONL, or launch fine-tuning jobs.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/datasets/:datasetId/generate' },
      { method: 'GET', path: '/api/model-intelligence/datasets/:datasetId/export' },
      { method: 'POST', path: '/api/model-intelligence/finetuning/jobs' },
    ],
    howItWorks: [
      'Generate candidate question-answer pairs directly from a knowledge space into a dataset version.',
      'Review and approve individual records before exporting in JSONL chat format for LoRA or full fine-tuning.',
      'When fine-tuning is enabled, submit approved versions straight to an OpenAI-compatible BYOM provider.',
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
      'Fine-tuning job creation is feature-flagged via ORIGINZERO_FINETUNING_ENABLED=true and requires a connected OpenAI-compatible BYOM provider with a base model.',
  },
  evaluation: {
    title: 'Evaluate models',
    summary: 'Benchmark factual accuracy, retrieval grounding, latency, and cost before shipping a model change.',
    endpoints: [
      { method: 'POST', path: '/api/model-intelligence/evaluation/runs' },
      { method: 'GET', path: '/api/model-intelligence/evaluation/recommendations' },
    ],
    howItWorks: [
      'Pick a dataset and a registered model ID to kick off a repeatable evaluation run.',
      'Compare base models against fine-tuned checkpoints on the exact same test set.',
      'Check /recommendations for automated model-selection suggestions based on score, speed, and cost.',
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
      'Fine-tuned models that succeed in Training Studio are registered automatically in your model registry, so you can evaluate them right away.',
  },
  modelops: {
    title: 'Monitor in production',
    summary: 'Track latency, token usage, error rates, evaluation trends, and active alerts in one endpoint.',
    endpoints: [{ method: 'GET', path: '/api/model-intelligence/observability/overview' }],
    howItWorks: [
      'Observability aggregates live request volume, p95 latency, and model error rates per tenant.',
      'Evaluation pass rates sit alongside production traffic so regressions show up immediately.',
      'Configure alert rules to catch latency spikes, quota thresholds, or connector sync failures.',
    ],
    codeHeading: 'Fetch the observability overview',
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
      'Prometheus metrics are also exposed at GET /metrics and GET /api/metrics/prometheus for external dashboards.',
  },
  mcp: {
    title: 'MCP server for agents',
    summary: 'Give Claude Desktop, Cursor, or any MCP-compatible agent direct access to your OriginZero tools.',
    endpoints: [{ method: 'POST', path: '/mcp' }],
    howItWorks: [
      'MCP (Model Context Protocol) lets coding and research agents discover and call OriginZero tools securely.',
      'Point your client at /mcp using Streamable HTTP transport and pass your API key in the Authorization header.',
      'Every tool invocation uses the same tenant permissions, rate limits, and audit trail as the REST API.',
    ],
    codeHeading: 'Configure an MCP client',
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
    ],
    goodToKnow:
      'Always inject your API key through your MCP client’s secret/env config rather than committing mcp.json to Git.',
  },
  commercial: {
    title: 'Usage & billing',
    summary: 'Monitor token usage, storage, active spaces, spending limits, and invoices programmatically.',
    endpoints: [
      { method: 'GET', path: '/api/commercial/usage' },
      { method: 'GET', path: '/api/commercial/subscription' },
    ],
    howItWorks: [
      'Metering tracks retrieval calls, tokens, vault storage bytes, fine-tuning jobs, and active resources per billing period.',
      'Quota checks enforce plan caps and optional spending limits before expensive operations run.',
      'Query GET /api/commercial/usage with an optional periodKey to pull historical breakdowns for finance reporting.',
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
      'Use POST /api/commercial/quotas/check (or client.checkQuota) to verify remaining capacity before launching bulk ingestion or fine-tuning jobs.',
  },
  database: {
    title: 'Production database',
    summary: 'Run SQLite locally with zero setup, then switch to PostgreSQL or Cloud SQL in production via env vars.',
    howItWorks: [
      'Local development defaults to SQLite so you can boot and test OriginZero in seconds.',
      'Set ORIGINZERO_DATABASE_DRIVER=postgres and DATABASE_URL to run against PostgreSQL or Google Cloud SQL.',
      'Pair PostgreSQL with GCS (Google Cloud Storage) for scalable Raw Vault object storage across multiple server instances.',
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

# 32-byte base64 key used to encrypt BYOM & connector secrets
ORIGINZERO_MODEL_ENCRYPTION_KEY=<generated-32-byte-base64-key>`,
      },
    ],
    goodToKnow:
      'Back up ORIGINZERO_MODEL_ENCRYPTION_KEY in a secret manager — losing or rotating it without re-encrypting records prevents decrypting stored connector and model credentials.',
  },
  security: {
    title: 'Security',
    summary: 'Defense-in-depth controls protect tenant data, outbound fetches, encrypted secrets, and audit logs.',
    howItWorks: [
      'Tenant isolation is enforced in every server query using parameterized SQL — never string interpolation.',
      'Outbound URL fetches block private IP ranges and cloud metadata endpoints to stop SSRF attacks.',
      'Credentials are encrypted with AES-256-GCM before storage and scrubbed automatically from logs and errors.',
    ],
    securityChecklist: [
      'SSRF defense pins DNS lookups to public IPs and blocks internal ranges (including 169.254.169.254).',
      'Connector and BYOM provider API keys are AES-256-GCM encrypted before writing to the database.',
      'Header-only API key authentication rejects secrets passed in URL query strings.',
      'Role-based space permissions and tamper-evident audit logs cover every search, upload, and inference call.',
    ],
    goodToKnow:
      'Run npm run secrets:generate locally to provision cryptographically random development secrets into a gitignored .env file.',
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
  entries.push({ id: 'good-to-know', label: 'Good to know' });
  return entries;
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
  const [votes, setVotes] = useState<Record<string, 'up' | 'down'>>({});
  const [activeTocId, setActiveTocId] = useState<string>('step-1');

  const contentRef = useRef<HTMLDivElement>(null);

  const tocEntries = useMemo(() => getTocEntries(activeCategory), [activeCategory]);
  const currentIndex = useMemo(
    () => FLAT_ITEMS.findIndex((item) => item.id === activeCategory),
    [activeCategory]
  );
  const prevItem = currentIndex > 0 ? FLAT_ITEMS[currentIndex - 1] : null;
  const nextItem =
    currentIndex >= 0 && currentIndex < FLAT_ITEMS.length - 1 ? FLAT_ITEMS[currentIndex + 1] : null;

  const activeContent = DOCS_CONTENT[activeCategory];

  const handleSelectSection = (id: string) => {
    const resolved = resolveSectionId(id);
    setActiveCategory(resolved);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      const nextUrl = `${window.location.pathname}#${resolved}`;
      window.history.replaceState(null, '', nextUrl);
    }
    const firstToc = getTocEntries(resolved)[0];
    if (firstToc) setActiveTocId(firstToc.id);

    // Scroll content panel gently to top when switching sections
    if (contentRef.current) {
      const top = contentRef.current.getBoundingClientRect().top + window.scrollY - 120;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  };

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleVote = (id: string, value: 'up' | 'down') => {
    setVotes((prev) => ({ ...prev, [id]: value }));
  };

  // Escape key & body scroll lock for mobile drawer
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen]);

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
    const y = el.getBoundingClientRect().top + window.scrollY - 112;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#101116] flex flex-col">
      <SiteHeader />

      <main id="main-content" tabIndex={-1} className="oz-marketing flex-1 outline-none">
        {/* Subtle header band */}
        <section className="relative overflow-hidden border-b border-[#E5E7EB] bg-white">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_70%_at_18%_0%,rgba(79,70,229,0.08),transparent_70%)]"
          />
          <div className="relative mx-auto max-w-[1240px] px-4 py-10 sm:px-8 sm:py-12">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#4F46E5]">
              Developer Documentation
            </p>
            <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-[#101116] sm:text-4xl">
              Build with OriginZero
            </h1>
            <p className="mt-2 max-w-2xl text-base text-[#56585D] leading-relaxed">
              Practical integration guides for web retrieval, knowledge spaces, grounded chat, and production monitoring.
            </p>
          </div>
        </section>

        {/* Mobile sticky chip bar (< lg) */}
        <div className="sticky top-16 z-30 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md lg:hidden">
          <div className="flex items-center gap-2 px-4 py-2">
            <button
              type="button"
              aria-expanded={mobileMenuOpen}
              aria-controls="docs-mobile-drawer"
              onClick={() => setMobileMenuOpen(true)}
              className="shrink-0 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs font-semibold text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
            >
              <Menu className="size-4 text-[#4F46E5]" />
              <span>Menu</span>
            </button>

            <div className="h-5 w-px shrink-0 bg-[#E5E7EB]" aria-hidden="true" />

            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {FLAT_ITEMS.map((item) => {
                const isSelected = activeCategory === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleSelectSection(item.id)}
                    className={`shrink-0 inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                      isSelected
                        ? 'bg-indigo-50 text-[#4F46E5] border border-indigo-200'
                        : 'bg-transparent text-[#56585D] border border-transparent hover:bg-slate-100 hover:text-[#101116]'
                    }`}
                  >
                    {item.icon === 'zap' && <Zap className="size-3.5" />}
                    <span>{item.shortLabel ?? item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Mobile bottom sheet drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Documentation navigation">
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-[#101116]/40 backdrop-blur-[2px] cursor-pointer"
            />
            <div
              id="docs-mobile-drawer"
              className="fixed inset-x-0 bottom-0 max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t border-[#E5E7EB] bg-white px-5 pb-8 pt-4 shadow-2xl"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200" aria-hidden="true" />
              <div className="flex items-center justify-between pb-3 border-b border-[#E5E7EB]">
                <span className="text-sm font-semibold text-[#101116]">Documentation</span>
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#56585D] hover:bg-slate-100 hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                >
                  <X className="size-5" />
                </button>
              </div>

              <div className="mt-4 space-y-5">
                {DOC_SECTIONS.map((group) => (
                  <div key={group.id}>
                    <p className="mb-1.5 px-2 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[#56585D]">
                      {group.label}
                    </p>
                    <ul className="space-y-1">
                      {group.items.map((item) => {
                        const isSelected = activeCategory === item.id;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => handleSelectSection(item.id)}
                              className={`flex w-full min-h-[42px] items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                                isSelected
                                  ? 'bg-indigo-50 font-semibold text-[#4F46E5] border-l-[3px] border-l-[#4F46E5]'
                                  : 'text-[#56585D] hover:bg-slate-50 hover:text-[#101116]'
                              }`}
                            >
                              {item.icon === 'zap' && <Zap className="size-4 shrink-0" />}
                              <span>{item.label}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}

                <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4">
                  <div className="text-sm font-semibold text-[#101116]">Need API Credentials?</div>
                  <p className="mt-1 text-xs text-[#56585D] leading-relaxed">
                    Create an account to grab your API key and explore the console.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate('/register');
                    }}
                    className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#101116] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#1f222c] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                  >
                    Create Account <ArrowRight className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Main 3-column docs workspace */}
        <section className="mx-auto max-w-[1240px] px-4 py-8 sm:px-8 sm:py-12">
          <div className="grid gap-10 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_190px] xl:gap-12">
            {/* Left sticky sidebar (lg+) */}
            <aside
              aria-label="Documentation sections"
              className="hidden lg:block lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:pr-2 space-y-5"
            >
              {DOC_SECTIONS.map((group) => {
                const isCollapsed = Boolean(collapsedGroups[group.id]);
                return (
                  <div key={group.id}>
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(group.id)}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#56585D] transition-colors hover:text-[#101116] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                    >
                      <span>{group.label}</span>
                      {isCollapsed ? (
                        <ChevronRight className="size-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="size-3.5 text-slate-400" />
                      )}
                    </button>

                    {!isCollapsed && (
                      <ul className="mt-1.5 space-y-0.5 border-l border-[#E5E7EB] pl-0">
                        {group.items.map((item) => {
                          const isSelected = activeCategory === item.id;
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => handleSelectSection(item.id)}
                                className={`-ml-px flex w-full items-center gap-2 rounded-r-lg border-l-[3px] py-1.5 pl-3 pr-2.5 text-left text-[13.5px] leading-snug transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] ${
                                  isSelected
                                    ? 'border-l-[#4F46E5] bg-indigo-50/90 font-semibold text-[#4F46E5]'
                                    : 'border-l-transparent text-[#56585D] hover:bg-slate-100/80 hover:text-[#101116]'
                                }`}
                              >
                                {item.icon === 'zap' && (
                                  <Zap
                                    className={`size-3.5 shrink-0 ${
                                      isSelected ? 'text-[#4F46E5]' : 'text-slate-400'
                                    }`}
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

              <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,17,22,0.03)]">
                <div className="text-[13px] font-semibold text-[#101116]">Need API Credentials?</div>
                <p className="mt-1 text-xs leading-relaxed text-[#56585D]">
                  Create a free organization account to copy your API key and open the console.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="mt-3 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs font-semibold text-[#101116] transition-colors hover:border-[#4F46E5] hover:text-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                >
                  Create Account <ArrowRight className="size-3.5" />
                </button>
              </div>
            </aside>

            {/* Center reading column */}
            <div ref={contentRef} className="min-w-0 max-w-[720px] space-y-10">
              {activeCategory === 'quickstart' ? (
                <article className="space-y-8">
                  <header className="space-y-2.5">
                    <div className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-mono text-[11px] font-medium text-[#4F46E5]">
                      <Zap className="size-3" />
                      <span>Quickstart</span>
                    </div>
                    <h2 className="text-2xl font-bold tracking-tight text-[#101116] sm:text-3xl">
                      Make your first call in 3 steps
                    </h2>
                    <p className="text-base text-[#56585D] leading-relaxed">
                      From API key to a grounded answer in under a minute.
                    </p>
                  </header>

                  {/* Vertical 3-step timeline */}
                  <div className="relative space-y-6">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-6 left-[13.5px] top-6 w-px bg-[#E5E7EB]"
                    />

                    {/* Step 1 */}
                    <section id="step-1" className="relative flex gap-4 sm:gap-5 scroll-mt-28">
                      <div className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-semibold text-white shadow-sm">
                        1
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-4">
                        <div>
                          <h3 className="text-lg font-semibold text-[#101116]">Get your API key</h3>
                          <p className="mt-1 text-sm text-[#56585D] leading-relaxed">
                            Create a free account and copy your key from the console.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => navigate('/register')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#101116]/20 bg-white px-4 text-sm font-semibold text-[#101116] transition-colors hover:border-[#4F46E5] hover:text-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                          >
                            <span>Get API key</span>
                            <ArrowRight className="size-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSelectSection('auth')}
                            className="text-xs font-medium text-[#56585D] underline-offset-4 hover:text-[#101116] hover:underline cursor-pointer"
                          >
                            How header auth works
                          </button>
                        </div>
                      </div>
                    </section>

                    {/* Step 2 */}
                    <section id="step-2" className="relative flex gap-4 sm:gap-5 scroll-mt-28">
                      <div className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-semibold text-white shadow-sm">
                        2
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-semibold text-[#101116]">Retrieve any web page</h3>
                            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4F46E5]">
                              POST /api/retrieve
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-[#56585D] leading-relaxed">
                            Fetch clean, readable text from a URL using automatic caching and fallback rendering.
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
                      <div className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-xs font-semibold text-white shadow-sm">
                        3
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-semibold text-[#101116]">Search your own data</h3>
                            <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4F46E5]">
                              POST /api/model-intelligence/retrieval/search
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-[#56585D] leading-relaxed">
                            Query a knowledge space with hybrid search — keyword + semantic — merged automatically.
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

                  {/* Next link + Feedback */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
                    {nextItem && (
                      <button
                        type="button"
                        onClick={() => handleSelectSection(nextItem.id)}
                        className="group inline-flex min-h-[48px] items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-left transition-colors hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] sm:min-w-[240px]"
                      >
                        <div>
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#56585D]">
                            Next
                          </div>
                          <div className="text-sm font-semibold text-[#101116] group-hover:text-[#4F46E5]">
                            {nextItem.label}
                          </div>
                        </div>
                        <ArrowRight className="size-4 shrink-0 text-[#56585D] group-hover:text-[#4F46E5]" />
                      </button>
                    )}
                  </div>

                  <HelpfulFeedback sectionId="quickstart" votes={votes} onVote={handleVote} />
                </article>
              ) : activeContent ? (
                <article className="space-y-8">
                  <header className="space-y-3">
                    <h2 className="text-2xl font-bold tracking-tight text-[#101116] sm:text-3xl">
                      {activeContent.title}
                    </h2>
                    <p className="text-base text-[#56585D] leading-relaxed">
                      {activeContent.summary}
                    </p>

                    {activeContent.endpoints && activeContent.endpoints.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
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
                    <h3 className="text-base font-semibold text-[#101116]">How it works</h3>
                    <ul className="space-y-2.5 rounded-2xl border border-[#E5E7EB] bg-white p-5">
                      {activeContent.howItWorks.map((point, idx) => (
                        <li key={idx} className="flex items-start gap-3 text-sm leading-relaxed text-[#56585D]">
                          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-[#4F46E5]" />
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
                        className="group rounded-2xl border border-[#E5E7EB] bg-white p-5 text-left transition-colors hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#101116]">
                          <Terminal className="size-4 text-[#4F46E5]" />
                          <span>@originzero/sdk</span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                          Full TypeScript definitions, streaming chat helpers, and Node/edge support.
                        </p>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5]">
                          Read TypeScript guide <ChevronRight className="size-3.5" />
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate('/developers/python-sdk')}
                        className="group rounded-2xl border border-[#E5E7EB] bg-white p-5 text-left transition-colors hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#101116]">
                          <Terminal className="size-4 text-[#4F46E5]" />
                          <span>originzero_client</span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                          Lightweight Python client for pipelines, eval scripts, and dataset workflows.
                        </p>
                        <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5]">
                          Read Python guide <ChevronRight className="size-3.5" />
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Optional security checklist */}
                  {activeContent.securityChecklist && activeContent.securityChecklist.length > 0 && (
                    <section id="key-controls" className="scroll-mt-28 space-y-3">
                      <h3 className="text-base font-semibold text-[#101116]">Key controls</h3>
                      <div className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-5">
                        {activeContent.securityChecklist.map((item, idx) => (
                          <div key={idx} className="flex items-start gap-2.5 text-sm text-[#101116]">
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                            <span className="leading-relaxed">{item}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Code example */}
                  {activeContent.codeTabs && activeContent.codeTabs.length > 0 && (
                    <section id="example" className="scroll-mt-28 space-y-3.5">
                      <h3 className="text-base font-semibold text-[#101116]">
                        {activeContent.codeHeading ?? 'Example'}
                      </h3>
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

                  {/* Good to know callout */}
                  <aside
                    id="good-to-know"
                    className="scroll-mt-28 rounded-xl border border-[#E5E7EB] border-l-[3px] border-l-[#4F46E5] bg-slate-50 px-5 py-4"
                  >
                    <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#4F46E5]">
                      Good to know
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-[#56585D]">
                      {activeContent.goodToKnow}
                    </p>
                  </aside>

                  {/* Prev / Next pagination */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {prevItem ? (
                      <button
                        type="button"
                        onClick={() => handleSelectSection(prevItem.id)}
                        className="group flex min-h-[54px] items-center gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-left transition-colors hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <ArrowLeft className="size-4 shrink-0 text-[#56585D] group-hover:text-[#4F46E5]" />
                        <div className="min-w-0">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#56585D]">
                            Previous
                          </div>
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
                        className="group flex min-h-[54px] items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-right transition-colors hover:border-[#4F46E5] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#56585D]">
                            Next
                          </div>
                          <div className="truncate text-sm font-semibold text-[#101116] group-hover:text-[#4F46E5]">
                            {nextItem.label}
                          </div>
                        </div>
                        <ArrowRight className="size-4 shrink-0 text-[#56585D] group-hover:text-[#4F46E5]" />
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
                <div className="border-l border-[#E5E7EB] pl-4">
                  <p className="mb-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#101116]">
                    On this page
                  </p>
                  <ul className="space-y-1.5">
                    {tocEntries.map((entry) => {
                      const isActive = activeTocId === entry.id;
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            onClick={() => scrollToAnchor(entry.id)}
                            className={`w-full text-left text-xs leading-snug transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] rounded ${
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
