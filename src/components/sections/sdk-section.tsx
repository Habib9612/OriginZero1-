import { useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

type TabId =
  | 'typescript'
  | 'python'
  | 'ts-knowledge'
  | 'py-training'
  | 'curl'
  | 'mcp';

const TABS: Array<{
  id: TabId;
  label: string;
  category: 'web' | 'model';
  filename: string;
  title: string;
  copy: string;
  bullets: string[];
  code: string;
}> = [
  {
    id: 'typescript',
    label: 'TypeScript (Web)',
    category: 'web',
    filename: 'retrieve.ts',
    title: 'Standard REST fetch from Node or edge runtimes',
    copy: 'Call POST /api/retrieve with header-only auth and inspect both clean Markdown and the exact routing layer chosen.',
    bullets: [
      'OpenAPI 3.1 schema published at /openapi.json',
      'Four routing policies: balanced, lowest_cost, lowest_latency, max_freshness',
      'Header-only Authorization: Bearer or X-API-Key authentication',
    ],
    code: `const res = await fetch("https://originzero.dev/api/retrieve", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.ORIGINZERO_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://docs.example.org/api/overview",
    policy: "balanced",
    allowBrowser: true,
  }),
});

const data = await res.json();
console.log(data.selectedLayer, data.markdown);`,
  },
  {
    id: 'python',
    label: 'Python (Web)',
    category: 'web',
    filename: 'retrieve.py',
    title: 'Drop straight into research and agent pipelines',
    copy: 'Retrieve structured Markdown, JSON-LD, and source freshness over standard HTTP without managing Playwright clusters.',
    bullets: [
      'Works with LangChain, LlamaIndex, CrewAI, and FastAPI',
      'Bounded offline Python rescue adapters handle tough HTML',
      'Predictable JSON error codes including access_restricted',
    ],
    code: `import os
import requests

resp = requests.post(
    "https://originzero.dev/api/retrieve",
    headers={
        "Authorization": f"Bearer {os.environ['ORIGINZERO_API_KEY']}",
        "Content-Type": "application/json",
    },
    json={
        "url": "https://news.ycombinator.com/rss",
        "policy": "lowest_latency",
    },
    timeout=30,
)
payload = resp.json()
print(payload["selectedLayer"], payload["markdown"][:400])`,
  },
  {
    id: 'ts-knowledge',
    label: 'TypeScript (Knowledge)',
    category: 'model',
    filename: 'knowledge-search.ts',
    title: 'Query governed Knowledge Spaces with citation verification',
    copy: 'Execute hybrid searches (BM25 + Dense Vectors + RRF) across private enterprise spaces and chat with evidence verification.',
    bullets: [
      'Official @originzero/sdk typed package',
      'Reciprocal Rank Fusion merges keyword and semantic rankings',
      'Mandatory citation footnotes link directly to source vault artifacts',
    ],
    code: `import { OriginZeroClient } from "@originzero/sdk";

const client = new OriginZeroClient({ apiKey: process.env.ORIGINZERO_API_KEY! });

// Hybrid search across governed Knowledge Space
const results = await client.spaces.query({
  spaceId: "spc_engineering_specs",
  query: "What is the retry backoff policy for webhook dispatches?",
  topK: 3,
  hybridWeight: { bm25: 0.5, semantic: 0.5 },
});

// Grounded chat with verifiable citations
const answer = await client.workspace.chat({
  spaceId: "spc_engineering_specs",
  model: "claude-3-5-sonnet",
  prompt: "Summarize the webhook failure recovery procedure.",
  requireCitations: true,
});

console.log(answer.message, answer.citations);`,
  },
  {
    id: 'py-training',
    label: 'Python (Training)',
    category: 'model',
    filename: 'finetune-dataset.py',
    title: 'Generate fine-tuning datasets from private knowledge',
    copy: 'Export synthetic reasoning pairs from governed spaces directly to JSONL or Parquet for model fine-tuning.',
    bullets: [
      'Pip install originzero for seamless ML pipeline integration',
      'Automated LLM-as-a-judge quality filtering eliminates low-quality pairs',
      'Enforces training consent governance: restricted spaces are strictly blocked',
    ],
    code: `import os
from originzero import OriginZeroClient

client = OriginZeroClient(api_key=os.environ["ORIGINZERO_API_KEY"])

# Generate synthetic Q&A dataset for model fine-tuning
dataset = client.datasets.generate(
    space_id="spc_engineering_specs",
    count=500,
    format="jsonl_chat",
)
dataset.download("./datasets/engineering-finetune.jsonl")`,
  },
  {
    id: 'curl',
    label: 'cURL',
    category: 'web',
    filename: 'request.sh',
    title: 'Verify runtime readiness and retrieve in one command',
    copy: 'Use GET /api/health to inspect active database driver, cache backend, and LIVE browser availability before sending traffic.',
    bullets: [
      'Single-node SQLite + memory LRU default for fast local trials',
      'External PostgreSQL + Valkey supported for multi-node deployments',
      'Health endpoint is public and reveals no secret values',
    ],
    code: `curl -X POST https://originzero.dev/api/retrieve \\
  -H "Authorization: Bearer $ORIGINZERO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://en.wikipedia.org/wiki/Web_crawler",
    "policy": "balanced"
  }'`,
  },
  {
    id: 'mcp',
    label: 'MCP Client',
    category: 'web',
    filename: 'mcp.json',
    title: 'Connect Claude Desktop, Cursor, or custom MCP agents',
    copy: 'OriginZero exposes a Streamable HTTP MCP server at /mcp with 6 schema-validated tools and tenant-bound sessions.',
    bullets: [
      'Tools: retrieve_url, extract_content, extract_structured_data',
      'Inspection: check_freshness, inspect_source, get_retrieval_trace',
      'Query-string API keys are rejected to prevent log leakage',
    ],
    code: `{
  "mcpServers": {
    "originzero": {
      "url": "https://originzero.dev/mcp",
      "headers": {
        "Authorization": "Bearer <ORIGINZERO_API_KEY>"
      }
    }
  }
}`,
  },
];

export function SdkSection() {
  const [active, setActive] = useState<TabId>('typescript');
  const [copied, setCopied] = useState(false);
  const { navigate } = useCustomerAuth();

  const current = TABS.find((t) => t.id === active) ?? TABS[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section
      id="sdk"
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#F1F3F7] py-20 sm:py-28"
    >
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-[640px]">
          <h2 className="text-[clamp(1.85rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            Run it where you need it.
          </h2>
          <p className="mt-4 text-[1.125rem] leading-[1.6] text-[#56585D]">
            One clean REST endpoint for applications, and one Streamable HTTP MCP server for AI agents.
          </p>
        </div>

        {/* Tab Selection */}
        <div
          role="tablist"
          aria-label="Integration examples"
          className="mt-10 flex flex-wrap gap-2"
        >
          {TABS.map((tab) => {
            const isActive = tab.id === active;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActive(tab.id)}
                className={cn(
                  'rounded-lg border px-4 py-2 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap',
                  isActive
                    ? 'border-[#101116] bg-[#101116] text-white'
                    : 'border-[#101116]/35 bg-transparent text-[#101116] hover:border-[#101116]'
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="mt-10 grid gap-10 lg:grid-cols-[0.88fr_1.12fr] lg:items-start">
          <div>
            <h3 className="text-[22px] font-semibold leading-snug text-[#101116]">
              {current.title}
            </h3>
            <p className="mt-3 text-[15px] leading-[1.65] text-[#56585D]">
              {current.copy}
            </p>
            <ul className="mt-6 space-y-2.5 text-[14px] text-[#101116]">
              {current.bullets.map((b) => (
                <li key={b} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#01654C]" aria-hidden="true" />
                  <span>{b}</span>
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap items-center gap-6 text-[14px] font-medium">
              <a
                href="/api"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/api');
                }}
                className="inline-flex items-center gap-1.5 text-[#101116] hover:text-[#4A54B8] transition-colors"
              >
                <span>API reference</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
              <a
                href="/mcp"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/mcp');
                }}
                className="inline-flex items-center gap-1.5 text-[#101116] hover:text-[#4A54B8] transition-colors"
              >
                <span>MCP setup guide</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="overflow-hidden rounded-[14px] bg-[#161618] text-[#F2F2F4]">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
              <span className="font-mono text-[12px] text-[#A4A4A5]">{current.filename}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 text-[12px] text-[#A4A4A5] hover:text-white transition-colors cursor-pointer"
              >
                {copied ? <Check className="size-3.5 text-[#8FD4B2]" /> : <Copy className="size-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="overflow-x-auto p-6 font-mono text-[13px] leading-[1.7] text-[#F2F2F4]">
              <code>{current.code}</code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
