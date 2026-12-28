import { useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

type TabId = 'typescript' | 'python' | 'curl' | 'mcp';

const TABS: Array<{
  id: TabId;
  label: string;
  filename: string;
  title: string;
  copy: string;
  bullets: string[];
  code: string;
}> = [
  {
    id: 'typescript',
    label: 'TypeScript',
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
    label: 'Python',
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
    id: 'curl',
    label: 'cURL',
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
      className="scroll-mt-20 border-t border-[#101116]/10 bg-[#F1F3F7] py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[640px]">
          <h2 className="text-[clamp(1.65rem,3.4vw,2.75rem)] leading-[1.12] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            Run it where you need it.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-[#56585D] sm:mt-4 sm:text-[1.125rem]">
            One clean REST endpoint for applications, and one Streamable HTTP MCP server for AI agents.
          </p>
        </div>

        {/* Tab Selection */}
        <div
          role="tablist"
          aria-label="Integration examples"
          className="mt-8 flex gap-2 overflow-x-auto pb-1 scrollbar-none sm:mt-10 sm:flex-wrap sm:overflow-visible"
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
                  'min-h-[42px] shrink-0 rounded-lg border px-4 py-2 text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap sm:min-h-[38px]',
                  isActive
                    ? 'border-[#101116] bg-[#101116] text-white'
                    : 'border-[#101116]/30 bg-white/70 text-[#101116] hover:border-[#101116] hover:bg-white'
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="mt-8 grid gap-8 sm:mt-10 lg:grid-cols-[0.88fr_1.12fr] lg:items-start lg:gap-10">
          <div className="min-w-0">
            <h3 className="text-[20px] font-semibold leading-snug text-[#101116] sm:text-[22px]">
              {current.title}
            </h3>
            <p className="mt-3 text-[14.5px] leading-[1.65] text-[#56585D] sm:text-[15px]">
              {current.copy}
            </p>
            <ul className="mt-6 space-y-2.5 text-[14px] text-[#101116]">
              {current.bullets.map((b) => (
                <li key={b} className="flex min-w-0 items-start gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#01654C]" aria-hidden="true" />
                  <span className="min-w-0 break-words">{b}</span>
                </li>
              ))}
            </ul>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px] font-medium sm:mt-8">
              <a
                href="/api"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/api');
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 text-[#101116] transition-colors hover:text-[#4A54B8] sm:min-h-0"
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
                className="inline-flex min-h-[40px] items-center gap-1.5 text-[#101116] transition-colors hover:text-[#4A54B8] sm:min-h-0"
              >
                <span>MCP setup guide</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="min-w-0 overflow-hidden rounded-[14px] bg-[#161618] text-[#F2F2F4]">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5 sm:px-5 sm:py-3">
              <span className="truncate font-mono text-[12px] text-[#A4A4A5]">{current.filename}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 px-1 text-[12px] text-[#A4A4A5] transition-colors hover:text-white cursor-pointer"
              >
                {copied ? <Check className="size-3.5 text-[#8FD4B2]" /> : <Copy className="size-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="max-w-full overflow-x-auto p-4 font-mono text-[12px] leading-[1.68] text-[#F2F2F4] sm:p-6 sm:text-[13px] sm:leading-[1.7]">
              <code>{current.code}</code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
