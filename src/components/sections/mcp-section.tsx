import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  Copy,
  Cpu,
  Layers,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Eyebrow } from '@/src/components/shared/section-heading';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

const COMPATIBILITY_BADGES = [
  { name: 'Claude Desktop', vendor: 'Anthropic', highlight: 'Native SSE / HTTP' },
  { name: 'Cursor', vendor: 'Anysphere', highlight: 'Workspace MCP' },
  { name: 'LangChain & LangGraph', vendor: 'Ecosystem', highlight: 'Tool Integration' },
  { name: 'LlamaIndex', vendor: 'Ecosystem', highlight: 'Agentic Workflows' },
  { name: 'Autonomous Agents', vendor: 'Custom', highlight: 'JSON-RPC 2.0' },
];

const MCP_FEATURE_TOOLS = [
  {
    name: 'retrieve_url',
    category: 'Full Pipeline',
    description:
      'GHOST cache → LITE HTTP → EDGE gate → LIVE browser escalation. Delivers token-optimized markdown and routing decision metadata.',
    example: 'retrieve_url({ url: "https://news.ycombinator.com", mode: "auto" })',
  },
  {
    name: 'extract_content',
    category: 'Clean Text',
    description:
      'Strips navigation headers, cookie walls, sticky banners, and noise, outputting pristine reader-mode markdown.',
    example: 'extract_content({ url: "https://example.com/post", include_metadata: true })',
  },
  {
    name: 'extract_structured_data',
    category: 'Schema & Entities',
    description:
      'Extracts structured JSON-LD schemas, OpenGraph tags, Twitter cards, and Schema.org entities directly from the DOM.',
    example: 'extract_structured_data({ url: "https://github.com", format: "jsonld" })',
  },
  {
    name: 'check_freshness',
    category: 'Cache Intelligence',
    description:
      'Checks cache age, HTTP Last-Modified, ETag headers, and change frequency before initiating high-overhead fetches.',
    example: 'check_freshness({ url: "https://news.ycombinator.com" })',
  },
  {
    name: 'inspect_source',
    category: 'SIR Registry',
    description:
      'Queries Source Intelligence Registry (SIR) for historical domain reliability, bot challenges, and recommended retrieval tiers.',
    example: 'inspect_source({ url: "https://bloomberg.com" })',
  },
  {
    name: 'get_retrieval_trace',
    category: 'Telemetry',
    description:
      'Inspects latency breakdown, decision rationale, and quality evaluation scores for any OriginZero request ID.',
    example: 'get_retrieval_trace({ request_id: "oz_9f82d1c0..." })',
  },
];

export function McpSection() {
  const { authenticated, navigate } = useCustomerAuth();
  const [activeSnippetTab, setActiveSnippetTab] = useState<'claude' | 'cursor' | 'curl'>('claude');
  const [copied, setCopied] = useState(false);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://originzero.dev';
  const mcpEndpointUrl = `${originUrl}/mcp`;

  const snippets = {
    claude: `{
  "mcpServers": {
    "originzero": {
      "url": "${mcpEndpointUrl}",
      "headers": {
        "Authorization": "Bearer oz_live_your_api_key"
      }
    }
  }
}`,
    cursor: `{
  "mcpServers": {
    "originzero": {
      "url": "${mcpEndpointUrl}",
      "headers": {
        "Authorization": "Bearer oz_live_your_api_key"
      }
    }
  }
}`,
    curl: `curl -X POST "${mcpEndpointUrl}" \\
  -H "Authorization: Bearer oz_live_your_api_key" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "retrieve_url",
      "arguments": {
        "url": "https://news.ycombinator.com",
        "freshness": "auto"
      }
    }
  }'`,
  };

  const handleCopy = (text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCta = () => {
    if (authenticated) {
      navigate('/console/mcp');
    } else {
      navigate('/register');
    }
  };

  return (
    <div id="mcp" className="scroll-mt-20 bg-white">
      {/* Clean White MCP Hero Stage */}
      <section className="relative overflow-hidden border-b border-border bg-grid-architecture text-foreground py-20 sm:py-24">
        <div className="container-page relative space-y-12">
          <div className="mx-auto max-w-3xl text-center">
            <Eyebrow>MODEL CONTEXT PROTOCOL (MCP) · Streamable HTTP</Eyebrow>

            <h1 className="mt-5 font-display text-3xl font-bold tracking-tight text-foreground [text-wrap:balance] sm:text-5xl lg:text-6xl">
              Your AI agents. Connected to the web.
            </h1>

            <p className="mt-5 text-base text-muted-foreground sm:text-lg leading-relaxed">
              Stop forcing agents to manage fragile local browser scrapers. OriginZero provides an
              authoritative Model Context Protocol server, giving Claude Desktop, Cursor, and autonomous
              runtimes direct access to a managed multi-tier retrieval pipeline.
            </p>
          </div>

          {/* Compatibility Strip (Flat Architectural Cells) */}
          <div className="mx-auto max-w-5xl grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-white shadow-subtle sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0">
            {COMPATIBILITY_BADGES.map((badge) => (
              <div key={badge.name} className="flex flex-col gap-1 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Bot className="size-3.5 text-brand-accent shrink-0" />
                  <span className="truncate">{badge.name}</span>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">{badge.highlight}</span>
              </div>
            ))}
          </div>

          {/* Architecture Flow Banner */}
          <div className="rounded-xl border border-border bg-white p-6 shadow-subtle sm:p-8">
            <div className="text-center mb-6">
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-brand-accent">
                Intelligent Pipeline Architecture
              </div>
              <h2 className="text-sm font-semibold text-foreground mt-1">
                From MCP JSON-RPC Request to Grounded Intelligence
              </h2>
            </div>

            <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-[#F8FAFC] lg:grid-cols-5 lg:divide-x lg:divide-y-0">
              <div className="p-5 text-center space-y-1.5">
                <Bot className="mx-auto size-4.5 text-foreground" aria-hidden="true" />
                <div className="font-semibold text-xs text-foreground pt-1">AI Agent Client</div>
                <div className="font-mono text-[11px] text-muted-foreground">Claude Desktop / Cursor</div>
                <div className="text-[10px] text-muted-foreground">JSON-RPC 2.0 / POST /mcp</div>
              </div>

              <div className="p-5 text-center space-y-1.5">
                <Server className="mx-auto size-4.5 text-foreground" aria-hidden="true" />
                <div className="font-semibold text-xs text-foreground pt-1">MCP Server Boundary</div>
                <div className="font-mono text-[11px] text-muted-foreground">Streamable HTTP</div>
                <div className="text-[10px] text-muted-foreground">Auth, Quotas &amp; Anti-SSRF</div>
              </div>

              <div className="border-t-2 border-t-brand-accent bg-white p-5 text-center space-y-1.5">
                <Cpu className="mx-auto size-4.5 text-brand-accent" aria-hidden="true" />
                <div className="font-semibold text-xs text-foreground pt-1">Intelligent Routing</div>
                <div className="font-mono text-[11px] text-brand-accent font-semibold">GHOST → LIVE</div>
                <div className="text-[10px] text-muted-foreground">Fastest &amp; lowest cost layer</div>
              </div>

              <div className="p-5 text-center space-y-1.5">
                <Layers className="mx-auto size-4.5 text-foreground" aria-hidden="true" />
                <div className="font-semibold text-xs text-foreground pt-1">Tier Resolution</div>
                <div className="font-mono text-[11px] text-muted-foreground">Cache · HTTP · Browser</div>
                <div className="text-[10px] text-muted-foreground">SIR Domain Intelligence</div>
              </div>

              <div className="p-5 text-center space-y-1.5">
                <Sparkles className="mx-auto size-4.5 text-foreground" aria-hidden="true" />
                <div className="font-semibold text-xs text-foreground pt-1">Agent Ready Payload</div>
                <div className="font-mono text-[11px] text-muted-foreground">Clean Markdown</div>
                <div className="text-[10px] text-muted-foreground">Quality Score &amp; Traces</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2-Column Section: Tools Catalog & One-Click Config */}
      <section className="container-page py-16 sm:py-24">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 items-start">
          {/* Left Column: 6 Tools */}
          <div className="lg:col-span-6 space-y-4">
            <div>
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-brand-accent">
                Registered Tools
              </div>
              <h2 className="mt-1 font-display text-2xl font-bold text-foreground">
                6 Standardized Tools. Zero Configuration.
              </h2>
            </div>

            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-subtle">
              {MCP_FEATURE_TOOLS.map((tool) => (
                <div key={tool.name} className="p-5 space-y-2 hover:bg-secondary/40 transition-colors">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-foreground">{tool.name}</span>
                    <span className="rounded-md border border-border bg-secondary px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                      {tool.category}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{tool.description}</p>
                  <div className="font-mono text-[11px] text-brand-accent truncate pt-1">
                    <code>{tool.example}</code>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: Pre-configured Config Snippets */}
          <div className="lg:col-span-6 space-y-5 lg:sticky lg:top-24">
            <div>
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-brand-accent">
                Instant Integration
              </div>
              <h2 className="mt-1 font-display text-2xl font-bold text-foreground">
                Copy. Paste. Converse.
              </h2>
            </div>

            <div className="rounded-xl border border-[#1B2438] bg-[#060913] overflow-hidden shadow-obsidian">
              <div className="flex items-center justify-between border-b border-[#1B2438] bg-[#0B101E] px-4">
                <div className="flex" role="tablist" aria-label="MCP client configuration examples">
                  {[
                    { id: 'claude', label: 'Claude Desktop' },
                    { id: 'cursor', label: 'Cursor' },
                    { id: 'curl', label: 'cURL / HTTP' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeSnippetTab === tab.id}
                      onClick={() => setActiveSnippetTab(tab.id as any)}
                      className={cn(
                        'border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer',
                        activeSnippetTab === tab.id
                          ? 'border-indigo-400 text-white font-semibold bg-[#060913]'
                          : 'border-transparent text-slate-400 hover:text-slate-200'
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleCopy(snippets[activeSnippetTab])}
                  className="h-8 text-xs font-mono text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="mr-1.5 size-3 text-emerald-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 size-3" />
                      Copy
                    </>
                  )}
                </Button>
              </div>

              <div className="p-5 bg-[#060913] text-slate-100">
                <pre className="font-mono text-xs overflow-x-auto text-slate-200 leading-relaxed">
                  {snippets[activeSnippetTab]}
                </pre>
              </div>

              <div className="border-t border-[#1B2438] p-4 bg-[#0B101E] text-xs text-slate-400 space-y-1 font-mono">
                {activeSnippetTab === 'claude' && (
                  <div>
                    File path: <code className="text-slate-200">~/Library/Application Support/Claude/claude_desktop_config.json</code>
                  </div>
                )}
                {activeSnippetTab === 'cursor' && (
                  <div>
                    File path: <code className="text-slate-200">.cursor/mcp.json</code> in your project workspace
                  </div>
                )}
                {activeSnippetTab === 'curl' && (
                  <div>
                    Transport: <code className="text-slate-200">Streamable HTTP (POST /mcp)</code> with SSE support
                  </div>
                )}
              </div>
            </div>

            {/* Quick CTA Box */}
            <div className="rounded-xl border border-border bg-card p-6 space-y-3 shadow-subtle">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-emerald-600" />
                <span className="font-semibold text-xs text-foreground">
                  Ready for Production Workloads
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Get your workspace API key, configure rate limits, test tools in the interactive playground,
                and trace retrieval requests in real time.
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button
                  variant="accent"
                  onClick={handleCta}
                  className="text-xs font-semibold cursor-pointer"
                >
                  <span>{authenticated ? 'Open MCP Console' : 'Get API Key for MCP'}</span>
                  <ArrowRight className="ml-1.5 size-3.5" />
                </Button>
                <Button
                  variant="outline"
                  onClick={() => navigate('/pricing')}
                  className="text-xs font-medium cursor-pointer"
                >
                  View Pricing &amp; Access
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
