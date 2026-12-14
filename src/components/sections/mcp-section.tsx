import { useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  Code2,
  Compass,
  Copy,
  Cpu,
  Globe,
  Layers,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { SectionHeading } from '@/src/components/shared/section-heading';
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
    <section id="mcp" className="scroll-mt-20 border-t border-border py-20 sm:py-28 bg-background">
      <div className="container-page space-y-16">
        {/* Section Heading */}
        <div className="mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-muted/60 px-3.5 py-1 text-xs font-mono text-foreground mb-4">
            <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>MODEL CONTEXT PROTOCOL (MCP)</span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">Streamable HTTP</span>
          </div>

          <h2 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
            Your AI agents. Connected to the web.
          </h2>

          <p className="mt-4 text-base text-muted-foreground sm:text-lg">
            Stop forcing agents to manage fragile local browser scrapers. OriginZero provides an
            authoritative Model Context Protocol server, giving Claude Desktop, Cursor, and autonomous
            runtimes direct access to a managed multi-tier retrieval pipeline.
          </p>
        </div>

        {/* Compatibility Badges */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {COMPATIBILITY_BADGES.map((badge) => (
            <div
              key={badge.name}
              className="flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground shadow-xs"
            >
              <Bot className="size-3.5 text-muted-foreground" />
              <span className="font-semibold">{badge.name}</span>
              <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {badge.highlight}
              </span>
            </div>
          ))}
        </div>

        {/* Architecture Flow Banner */}
        <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
          <div className="text-center mb-6">
            <div className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Intelligent Pipeline Architecture
            </div>
            <div className="text-sm font-semibold text-foreground mt-1">
              From MCP JSON-RPC Request to Grounded Intelligence
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-5 items-center">
            {/* Step 1: Agent */}
            <div className="rounded-xl border border-border bg-muted/40 p-4 text-center space-y-1.5">
              <div className="mx-auto flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <Bot className="size-4" />
              </div>
              <div className="font-semibold text-xs text-foreground">AI Agent Client</div>
              <div className="font-mono text-[11px] text-muted-foreground">
                Claude Desktop / Cursor
              </div>
              <div className="text-[10px] text-muted-foreground">JSON-RPC 2.0 / POST /mcp</div>
            </div>

            {/* Step 2: Protocol Transport */}
            <div className="rounded-xl border border-border bg-muted/40 p-4 text-center space-y-1.5">
              <div className="mx-auto flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <Server className="size-4" />
              </div>
              <div className="font-semibold text-xs text-foreground">MCP Server Boundary</div>
              <div className="font-mono text-[11px] text-muted-foreground">Streamable HTTP</div>
              <div className="text-[10px] text-muted-foreground">Auth, Quotas & Anti-SSRF</div>
            </div>

            {/* Step 3: OriginZero Router */}
            <div className="rounded-xl border border-foreground/30 bg-foreground/5 p-4 text-center space-y-1.5">
              <div className="mx-auto flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <Cpu className="size-4" />
              </div>
              <div className="font-semibold text-xs text-foreground">Intelligent Routing</div>
              <div className="font-mono text-[11px] text-foreground font-medium">GHOST → LIVE</div>
              <div className="text-[10px] text-muted-foreground">Fastest & lowest cost layer</div>
            </div>

            {/* Step 4: Pipeline Execution */}
            <div className="rounded-xl border border-border bg-muted/40 p-4 text-center space-y-1.5">
              <div className="mx-auto flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <Layers className="size-4" />
              </div>
              <div className="font-semibold text-xs text-foreground">Tier Resolution</div>
              <div className="font-mono text-[11px] text-muted-foreground">Cache · HTTP · Browser</div>
              <div className="text-[10px] text-muted-foreground">SIR Domain Intelligence</div>
            </div>

            {/* Step 5: Clean Output */}
            <div className="rounded-xl border border-border bg-muted/40 p-4 text-center space-y-1.5">
              <div className="mx-auto flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <Sparkles className="size-4" />
              </div>
              <div className="font-semibold text-xs text-foreground">Agent Ready Payload</div>
              <div className="font-mono text-[11px] text-muted-foreground">Clean Markdown</div>
              <div className="text-[10px] text-muted-foreground">Quality Score & Traces</div>
            </div>
          </div>
        </div>

        {/* 2-Column Section: Tools Catalog & One-Click Config */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
          {/* Left Column: 6 Tools */}
          <div className="lg:col-span-6 space-y-4">
            <div>
              <div className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                Registered Tools
              </div>
              <h3 className="text-xl font-bold text-foreground">
                6 Standardized Tools. Zero Configuration.
              </h3>
            </div>

            <div className="grid grid-cols-1 gap-3">
              {MCP_FEATURE_TOOLS.map((tool) => (
                <div
                  key={tool.name}
                  className="rounded-xl border border-border bg-card p-4 space-y-2 hover:border-foreground/30 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-foreground">{tool.name}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                      {tool.category}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{tool.description}</p>
                  <div className="rounded-lg bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] text-foreground/80 truncate">
                    <code>{tool.example}</code>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Column: Pre-configured Config Snippets */}
          <div className="lg:col-span-6 space-y-4">
            <div>
              <div className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                Instant Integration
              </div>
              <h3 className="text-xl font-bold text-foreground">
                Copy. Paste. Converse.
              </h3>
            </div>

            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4">
                <div className="flex">
                  {[
                    { id: 'claude', label: 'Claude Desktop' },
                    { id: 'cursor', label: 'Cursor' },
                    { id: 'curl', label: 'cURL / HTTP' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveSnippetTab(tab.id as any)}
                      className={cn(
                        'border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer',
                        activeSnippetTab === tab.id
                          ? 'border-foreground text-foreground font-semibold bg-card'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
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
                  className="h-8 text-xs font-mono cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="mr-1.5 size-3 text-emerald-600" />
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

              <div className="p-4 bg-[#111111] text-[#FFFFFF]">
                <pre className="font-mono text-xs overflow-x-auto text-[#E0E0E0] leading-relaxed">
                  {snippets[activeSnippetTab]}
                </pre>
              </div>

              <div className="border-t border-border p-4 bg-muted/20 text-xs text-muted-foreground space-y-1 font-mono">
                {activeSnippetTab === 'claude' && (
                  <div>
                    File path: <code className="text-foreground">~/Library/Application Support/Claude/claude_desktop_config.json</code>
                  </div>
                )}
                {activeSnippetTab === 'cursor' && (
                  <div>
                    File path: <code className="text-foreground">.cursor/mcp.json</code> in your project workspace
                  </div>
                )}
                {activeSnippetTab === 'curl' && (
                  <div>
                    Transport: <code className="text-foreground">Streamable HTTP (POST /mcp)</code> with SSE support
                  </div>
                )}
              </div>
            </div>

            {/* Quick CTA Box */}
            <div className="rounded-2xl border border-border bg-muted/40 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-emerald-600" />
                <span className="font-semibold text-xs text-foreground">
                  Ready for Production Workloads
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Get your workspace API key, configure rate limits, test tools in the interactive playground,
                and trace retrieval requests in real time.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  onClick={handleCta}
                  className="rounded-xl bg-foreground text-background text-xs font-semibold hover:bg-foreground/90 cursor-pointer"
                >
                  <span>{authenticated ? 'Open MCP Console' : 'Get API Key for MCP'}</span>
                  <ArrowRight className="ml-1.5 size-3.5" />
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    const el = document.getElementById('access');
                    el?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="rounded-xl border-border text-xs font-medium cursor-pointer"
                >
                  View Pricing & Access
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
