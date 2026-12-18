import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { Eyebrow } from '@/src/components/shared/section-heading';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { CheckCircle2 } from 'lucide-react';

export function DocsPage() {
  const { navigate } = useCustomerAuth();
  const [activeCategory, setActiveCategory] = useState<string>('getting-started');

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 bg-white outline-none">
        <section className="border-b border-border bg-grid-architecture text-foreground py-14 sm:py-16">
          <div className="container-page">
            <div className="mx-auto max-w-5xl">
              <Eyebrow>Developer Documentation</Eyebrow>
              <h1 className="mt-4 font-display text-3xl font-bold tracking-tight sm:text-4xl text-foreground">
                OriginZero Documentation &amp; Guides
              </h1>
              <p className="mt-2.5 text-sm sm:text-base text-muted-foreground max-w-2xl">
                Everything you need to integrate intelligent web retrieval, MCP servers, and cloud persistence into your AI agents.
              </p>
            </div>
          </div>
        </section>

        <section className="container-page py-12 sm:py-16">
          <div className="mx-auto max-w-5xl">
            <div className="grid gap-12 lg:grid-cols-[260px_minmax(0,1fr)]">
              {/* Sidebar navigation */}
              <aside className="min-w-0 space-y-6 lg:sticky lg:top-24 lg:self-start">
                <div>
                  <h2 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Getting Started</h2>
                  <ul className="space-y-1 font-mono text-xs">
                    <li>
                      <button
                        type="button"
                        aria-pressed={activeCategory === 'getting-started'}
                        onClick={() => setActiveCategory('getting-started')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'getting-started'
                            ? 'bg-brand-accent text-white font-medium'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        Quickstart &amp; Overview
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        aria-pressed={activeCategory === 'auth'}
                        onClick={() => setActiveCategory('auth')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'auth'
                            ? 'bg-brand-accent text-white font-medium'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        Authentication &amp; Keys
                      </button>
                    </li>
                  </ul>
                </div>

                <div>
                  <h2 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Core Infrastructure</h2>
                  <ul className="space-y-1 font-mono text-xs">
                    <li>
                      <button
                        type="button"
                        aria-pressed={activeCategory === 'retrieval'}
                        onClick={() => setActiveCategory('retrieval')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'retrieval'
                            ? 'bg-brand-accent text-white font-medium'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        Retrieval Layers (L1-L3)
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        aria-pressed={activeCategory === 'mcp'}
                        onClick={() => setActiveCategory('mcp')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'mcp'
                            ? 'bg-brand-accent text-white font-medium'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        MCP Streamable Server
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        aria-pressed={activeCategory === 'database'}
                        onClick={() => setActiveCategory('database')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'database'
                            ? 'bg-brand-accent text-white font-medium'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        SQLite &amp; Cloud SQL Postgres
                      </button>
                    </li>
                  </ul>
                </div>

                <div className="rounded-xl border border-border bg-[#F8FAFC] p-5 text-foreground shadow-subtle">
                  <div className="font-mono text-xs font-semibold text-foreground">Need API Credentials?</div>
                  <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">Sign up to get your instant bearer token and test the playground.</p>
                  <Button variant="accent" onClick={() => navigate('/register')} size="sm" className="mt-4 w-full text-xs">
                    Create Account
                  </Button>
                </div>
              </aside>

              {/* Content panel */}
              <div className="min-w-0 space-y-10">
                {activeCategory === 'getting-started' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Quickstart &amp; Overview</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero provides a unified production retrieval API designed for LLM agents, RAG pipelines, and automated research workflows. Instead of managing headless browser fleets or dealing with anti-bot rate limits, your agents call a single endpoint.
                    </p>
                    <div className="overflow-hidden rounded-xl border border-[#1B2438] bg-[#060913] shadow-obsidian">
                      <div className="border-b border-[#1B2438] bg-[#0B101E] px-5 py-3">
                        <h3 className="font-mono text-xs uppercase tracking-wider text-slate-400">Example cURL Request</h3>
                      </div>
                      <pre className="overflow-x-auto p-5 font-mono text-xs text-slate-100 leading-relaxed">
{`curl -X POST "https://originzero.dev/api/retrieve" \\
  -H "Authorization: Bearer oz_live_..." \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://docs.stripe.com/api", "policy": "balanced"}'`}
                      </pre>
                    </div>
                  </div>
                )}

                {activeCategory === 'auth' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Authentication &amp; API Keys</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      All API requests require a valid tenant API key passed via the <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">Authorization: Bearer oz_live_...</code> header. API keys are strictly scoped to your organization and project environments.
                    </p>
                    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-subtle">
                      <div className="flex items-start gap-3 p-5">
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <h3 className="text-sm font-medium text-foreground">Secure Hashing</h3>
                          <p className="text-xs text-muted-foreground mt-1">API keys are securely hashed using scrypt in the database; raw keys are only displayed once upon creation.</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-5">
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <h3 className="text-sm font-medium text-foreground">Concurrency Limits</h3>
                          <p className="text-xs text-muted-foreground mt-1">Enforces per-tenant and per-project concurrency limits to protect downstream target sites and prevent resource exhaustion.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeCategory === 'retrieval' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Retrieval Layers (L1 - L3)</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero optimizes cost and latency by executing multi-tier retrieval:
                    </p>
                    <div className="grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-white shadow-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                      <div className="p-5">
                        <div className="font-mono text-xs font-semibold text-brand-accent">L1 Fast &amp; GHOST</div>
                        <p className="mt-2 text-xs text-muted-foreground leading-relaxed">Instant SQLite/Redis edge cache and entity memory store.</p>
                      </div>
                      <div className="p-5">
                        <div className="font-mono text-xs font-semibold text-brand-accent">L2 Lite HTTP</div>
                        <p className="mt-2 text-xs text-muted-foreground leading-relaxed">High-performance HTTP fetch with Mozilla Readability extraction.</p>
                      </div>
                      <div className="p-5">
                        <div className="font-mono text-xs font-semibold text-brand-accent">L3 Live Browser</div>
                        <p className="mt-2 text-xs text-muted-foreground leading-relaxed">Managed headless browser pool for client-side SPAs and anti-bot checks.</p>
                      </div>
                    </div>
                  </div>
                )}

                {activeCategory === 'mcp' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">MCP Streamable Server</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Connect your AI coding assistants (like Claude Desktop or Cursor) directly to OriginZero via the Model Context Protocol.
                    </p>
                    <div className="overflow-hidden rounded-xl border border-[#1B2438] bg-[#060913] shadow-obsidian">
                      <div className="border-b border-[#1B2438] bg-[#0B101E] px-5 py-3">
                        <h3 className="font-mono text-xs uppercase tracking-wider text-slate-400">Cursor / Claude Configuration</h3>
                      </div>
                      <pre className="overflow-x-auto p-5 font-mono text-xs text-slate-100 leading-relaxed">
{`{
  "mcpServers": {
    "originzero": {
      "url": "https://originzero.dev/mcp",
      "headers": {
        "Authorization": "Bearer oz_live_..."
      }
    }
  }
}`}
                      </pre>
                    </div>
                  </div>
                )}

                {activeCategory === 'database' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">SQLite &amp; Cloud SQL Postgres</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero supports dual-driver architecture: SQLite for local development and CI, and Google Cloud SQL PostgreSQL for scalable multi-tenant production deployments.
                    </p>
                    <div className="overflow-hidden rounded-xl border border-[#1B2438] bg-[#060913] shadow-obsidian">
                      <div className="border-b border-[#1B2438] bg-[#0B101E] px-5 py-3">
                        <h3 className="font-mono text-xs uppercase tracking-wider text-slate-400">Environment Configuration</h3>
                      </div>
                      <pre className="overflow-x-auto p-5 font-mono text-xs text-slate-100 leading-relaxed">
{`ORIGINZERO_DATABASE_DRIVER=postgres
DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/originzero`}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
