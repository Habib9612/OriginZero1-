import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { BookOpen, Terminal, Shield, Cpu, Zap, ArrowRight, CheckCircle2 } from 'lucide-react';

export function DocsPage() {
  const { navigate } = useCustomerAuth();
  const [activeCategory, setActiveCategory] = useState<string>('getting-started');

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main className="flex-1">
        <section className="container-page py-16 sm:py-20">
          <div className="mx-auto max-w-5xl">
            <div className="border-b border-border pb-8">
              <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-mono text-muted-foreground mb-4 shadow-subtle">
                <BookOpen className="h-3.5 w-3.5 text-brand-accent" />
                <span>Developer Documentation</span>
              </div>
              <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl text-foreground">
                OriginZero Documentation & Guides
              </h1>
              <p className="mt-2 text-sm sm:text-base text-muted-foreground">
                Everything you need to integrate intelligent web retrieval, MCP servers, and cloud persistence into your AI agents.
              </p>
            </div>

            <div className="mt-12 grid gap-12 lg:grid-cols-[260px_1fr]">
              {/* Sidebar navigation */}
              <aside className="space-y-6">
                <div>
                  <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Getting Started</h3>
                  <ul className="space-y-1.5 font-mono text-xs">
                    <li>
                      <button
                        type="button"
                        onClick={() => setActiveCategory('getting-started')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'getting-started'
                            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        Quickstart & Overview
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        onClick={() => setActiveCategory('auth')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'auth'
                            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        Authentication & Keys
                      </button>
                    </li>
                  </ul>
                </div>

                <div>
                  <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Core Infrastructure</h3>
                  <ul className="space-y-1.5 font-mono text-xs">
                    <li>
                      <button
                        type="button"
                        onClick={() => setActiveCategory('retrieval')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'retrieval'
                            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        Retrieval Layers (L1-L3)
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        onClick={() => setActiveCategory('mcp')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'mcp'
                            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        MCP Streamable Server
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        onClick={() => setActiveCategory('database')}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                          activeCategory === 'database'
                            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                            : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                        }`}
                      >
                        SQLite & Cloud SQL Postgres
                      </button>
                    </li>
                  </ul>
                </div>

                <div className="rounded-xl border border-border bg-card p-4 shadow-subtle">
                  <div className="font-mono text-xs font-semibold text-foreground">Need API Credentials?</div>
                  <p className="mt-1 text-xs text-muted-foreground">Sign up to get your instant bearer token and test the playground.</p>
                  <Button onClick={() => navigate('/register')} size="sm" className="mt-3 w-full rounded-full text-xs">
                    Create Account
                  </Button>
                </div>
              </aside>

              {/* Content panel */}
              <div className="space-y-10">
                {activeCategory === 'getting-started' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Quickstart & Overview</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero provides a unified production retrieval API designed for LLM agents, RAG pipelines, and automated research workflows. Instead of managing headless browser fleets or dealing with anti-bot rate limits, your agents call a single endpoint.
                    </p>
                    <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle">
                      <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Example cURL Request</h3>
                      <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs text-slate-100 leading-relaxed">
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
                    <h2 className="font-display text-2xl font-semibold text-foreground">Authentication & API Keys</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      All API requests require a valid tenant API key passed via the <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">Authorization: Bearer oz_live_...</code> header. API keys are strictly scoped to your organization and project environments.
                    </p>
                    <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle space-y-4">
                      <div className="flex items-start gap-3">
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                        <div>
                          <h4 className="text-sm font-medium text-foreground">Secure Hashing</h4>
                          <p className="text-xs text-muted-foreground mt-1">API keys are securely hashed using scrypt in the database; raw keys are only displayed once upon creation.</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3">
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                        <div>
                          <h4 className="text-sm font-medium text-foreground">Concurrency Limits</h4>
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
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="rounded-xl border border-emerald-200/80 bg-card p-5 shadow-subtle">
                        <div className="font-mono text-xs font-semibold text-emerald-700">L1 Fast & GHOST</div>
                        <p className="mt-2 text-xs text-muted-foreground">Instant SQLite/Redis edge cache and entity memory store.</p>
                      </div>
                      <div className="rounded-xl border border-sky-200/80 bg-card p-5 shadow-subtle">
                        <div className="font-mono text-xs font-semibold text-sky-700">L2 Lite HTTP</div>
                        <p className="mt-2 text-xs text-muted-foreground">High-performance HTTP fetch with Mozilla Readability extraction.</p>
                      </div>
                      <div className="rounded-xl border border-amber-200/80 bg-card p-5 shadow-subtle">
                        <div className="font-mono text-xs font-semibold text-amber-700">L3 Live Browser</div>
                        <p className="mt-2 text-xs text-muted-foreground">Managed headless browser pool for client-side SPAs and anti-bot checks.</p>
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
                    <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle">
                      <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Cursor / Claude Configuration</h3>
                      <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs text-slate-100 leading-relaxed">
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
                    <h2 className="font-display text-2xl font-semibold text-foreground">SQLite & Cloud SQL Postgres</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero supports dual-driver architecture: SQLite for local development and CI, and Google Cloud SQL PostgreSQL for scalable multi-tenant production deployments.
                    </p>
                    <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle">
                      <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Environment Configuration</h3>
                      <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs text-slate-100 leading-relaxed">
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
