import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { Eyebrow } from '@/src/components/shared/section-heading';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { CheckCircle2, ChevronRight, Terminal } from 'lucide-react';

export function DocsPage() {
  const { navigate } = useCustomerAuth();
  const [activeCategory, setActiveCategory] = useState<string>('getting-started');

  const DOC_SECTIONS = [
    {
      group: 'Getting Started',
      items: [
        { id: 'getting-started', label: 'Architecture & Overview' },
        { id: 'auth', label: 'Authentication & API Keys' },
        { id: 'sdks', label: 'TypeScript & Python SDKs' },
      ],
    },
    {
      group: 'AI Model Intelligence',
      items: [
        { id: 'connectors', label: 'Universal Connectors' },
        { id: 'vault', label: 'Raw Vault & Document OCR' },
        { id: 'spaces', label: 'Knowledge Spaces & RBAC' },
        { id: 'retrieval', label: 'Hybrid Retrieval & RRF' },
        { id: 'workspace', label: 'BYOM & Grounded Workspace' },
        { id: 'training', label: 'Training Studio & Datasets' },
        { id: 'evaluation', label: 'Model Evaluation Benchmarks' },
        { id: 'modelops', label: 'Continuous ModelOps & Telemetry' },
      ],
    },
    {
      group: 'Web & Temporal Intelligence',
      items: [
        { id: 'web-retrieval', label: 'Web Retrieval Layers (GHOST-LIVE)' },
        { id: 'temporal', label: 'Temporal Snapshots & Diffs' },
        { id: 'mcp', label: 'Streamable HTTP MCP Server' },
      ],
    },
    {
      group: 'Operations & Enterprise',
      items: [
        { id: 'commercial', label: 'Commercial Metering & Billing' },
        { id: 'database', label: 'PostgreSQL & Cloud SQL' },
        { id: 'security', label: 'Enterprise Security & Isolation' },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 bg-white outline-none">
        <section className="border-b border-border bg-grid-architecture text-foreground py-14 sm:py-16">
          <div className="container-page">
            <div className="mx-auto max-w-5xl">
              <Eyebrow>Developer Documentation</Eyebrow>
              <h1 className="mt-4 font-display text-3xl font-bold tracking-tight sm:text-4xl text-foreground">
                OriginZero Architecture &amp; Integration Guides
              </h1>
              <p className="mt-2.5 text-sm sm:text-base text-muted-foreground max-w-2xl">
                Comprehensive technical reference covering Web Intelligence, Knowledge Spaces, Raw Vault, BYOM Workspace, Training Studio, and Commercial APIs.
              </p>
            </div>
          </div>
        </section>

        <section className="container-page py-12 sm:py-16">
          <div className="mx-auto max-w-5xl">
            <div className="grid gap-12 lg:grid-cols-[260px_minmax(0,1fr)]">
              {/* Sidebar navigation */}
              <aside className="min-w-0 space-y-6 lg:sticky lg:top-24 lg:self-start">
                {DOC_SECTIONS.map((section) => (
                  <div key={section.group}>
                    <h2 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-2">
                      {section.group}
                    </h2>
                    <ul className="space-y-1 font-mono text-xs">
                      {section.items.map((item) => {
                        const isSelected = activeCategory === item.id;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setActiveCategory(item.id)}
                              className={`w-full text-left px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-[#101116] text-white font-medium shadow-sm'
                                  : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
                              }`}
                            >
                              {item.label}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}

                <div className="rounded-xl border border-border bg-[#F8FAFC] p-5 text-foreground shadow-subtle">
                  <div className="font-mono text-xs font-semibold text-foreground">Need API Credentials?</div>
                  <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                    Create an organization account to get instant API keys and access the console.
                  </p>
                  <Button variant="accent" onClick={() => navigate('/register')} size="sm" className="mt-4 w-full text-xs">
                    Create Account
                  </Button>
                </div>
              </aside>

              {/* Content panel */}
              <div className="min-w-0 space-y-10">
                {activeCategory === 'getting-started' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Continuous Intelligence Architecture</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero bridges external web information and private enterprise knowledge into production AI models. The platform is organized into three continuous intelligence layers:
                    </p>
                    <div className="space-y-4">
                      <div className="rounded-xl border border-border p-5">
                        <h3 className="text-sm font-semibold text-foreground">1. Web Intelligence</h3>
                        <p className="mt-1 text-xs text-muted-foreground">High-speed retrieval across GHOST edge cache, direct HTTP Readability parsing, offline Python rescue adapters, and sandboxed Chromium.</p>
                      </div>
                      <div className="rounded-xl border border-border p-5">
                        <h3 className="text-sm font-semibold text-foreground">2. Temporal Intelligence</h3>
                        <p className="mt-1 text-xs text-muted-foreground">Chained document revisions, token-level visual diffs, semantic drift scoring, and proactive freshness alerts.</p>
                      </div>
                      <div className="rounded-xl border border-border p-5">
                        <h3 className="text-sm font-semibold text-foreground">3. AI Model Intelligence</h3>
                        <p className="mt-1 text-xs text-muted-foreground">Universal connectors (Notion, Slack, Drive, Postgres, GitHub), immutable Raw Vault with SHA-256 integrity, zero-trust Knowledge Spaces with RBAC, hybrid search (BM25 + Dense Vectors + RRF), BYOM AI Workspace, and Training Studio dataset generation.</p>
                      </div>
                    </div>
                  </div>
                )}

                {activeCategory === 'auth' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Authentication &amp; API Keys</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      All API requests require an organization API key passed via standard headers. Query-string authentication is strictly rejected to prevent secret token leakage into proxy access logs.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`# Header-only Bearer authentication
curl -X GET "https://originzero.dev/api/model-intelligence/spaces" \\
  -H "Authorization: Bearer oz_live_..."

# Alternative custom header
curl -X GET "https://originzero.dev/api/model-intelligence/spaces" \\
  -H "X-API-Key: oz_live_..."`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'sdks' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Official Client SDKs</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Install the official typed libraries for TypeScript and Python. Both packages support unified web retrieval and Model Intelligence Knowledge Space queries.
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="rounded-xl border border-border p-5">
                        <div className="flex items-center gap-2 font-mono text-xs font-bold text-foreground">
                          <Terminal className="size-4 text-brand-accent" />
                          <span>TypeScript (@originzero/sdk)</span>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">Full TypeScript definitions, streaming chat support, and browser/Node/edge compatibility.</p>
                        <a href="/developers/typescript-sdk" onClick={(e) => { e.preventDefault(); navigate('/developers/typescript-sdk'); }} className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                          Read TypeScript Guide <ChevronRight className="size-3" />
                        </a>
                      </div>
                      <div className="rounded-xl border border-border p-5">
                        <div className="flex items-center gap-2 font-mono text-xs font-bold text-foreground">
                          <Terminal className="size-4 text-brand-accent" />
                          <span>Python (originzero)</span>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">Zero-dependency client for AI pipelines, LangChain, LlamaIndex, and fine-tuning exports.</p>
                        <a href="/developers/python-sdk" onClick={(e) => { e.preventDefault(); navigate('/developers/python-sdk'); }} className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                          Read Python Guide <ChevronRight className="size-3" />
                        </a>
                      </div>
                    </div>
                  </div>
                )}

                {activeCategory === 'connectors' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Universal Connectors</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Universal Connectors sync enterprise knowledge sources directly into the Raw Vault. Configure automatic cron schedules and encrypted credentials.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/connectors
{
  "name": "Engineering Notion",
  "type": "notion",
  "syncSchedule": "0 * * * *",
  "credentials": { "apiKey": "secret_notion_..." }
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'vault' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Raw Vault &amp; Document OCR</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Every document is stored immutably using SHA-256 content addressing. Tesseract OCR handles scanned PDFs, and token-aware splitters create clean chunk boundaries.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/vault/artifacts
Content-Type: multipart/form-data

Response:
{
  "artifactId": "art_1948",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "chunksCount": 24,
  "ocrApplied": true
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'spaces' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Governed Knowledge Spaces</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Knowledge Spaces organize artifacts into logical trust domains. Enforce role-based access, automatic PII scrubbing, and fine-tuning training consent.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/spaces
{
  "name": "Executive & HR",
  "piiRedaction": { "enabled": true },
  "trainingConsent": false,
  "allowedRoles": ["org_admin", "hr_lead"]
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'retrieval' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Hybrid Retrieval &amp; RRF</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Reciprocal Rank Fusion merges BM25 lexical keyword scores with dense vector cosine similarity, returning evidence chunks with exact character offsets.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/retrieval/query
{
  "spaceId": "spc_fin_q4",
  "query": "What are the debt covenants?",
  "topK": 5,
  "hybridWeight": { "bm25": 0.5, "semantic": 0.5 }
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'workspace' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">BYOM &amp; Grounded Workspace</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Connect any model via the BYOM Gateway (OpenAI, Anthropic Claude, Google Gemini, Ollama). Citations are strictly validated before returning the answer.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/workspace/chat
{
  "spaceId": "spc_fin_q4",
  "model": "claude-3-5-sonnet",
  "prompt": "Summarize covenant compliance.",
  "requireCitations": true
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'training' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Training Studio &amp; Synthetic Datasets</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Generate synthetic reasoning question-answer pairs directly from private spaces and export in JSONL or Parquet for LoRA and full fine-tuning.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/datasets/generate
{
  "spaceId": "spc_fin_q4",
  "targetPairsCount": 500,
  "format": "jsonl_chat"
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'evaluation' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Model Evaluation Benchmarks</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Benchmark factual faithfulness, context recall, response latency, and token cost across multiple models and fine-tuned checkpoints.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/evaluation/runs
{
  "spaceId": "spc_fin_q4",
  "modelId": "claude-3-5-sonnet",
  "benchmarkSuiteId": "bench_default"
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'modelops' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Continuous ModelOps &amp; Telemetry</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Inspect token throughput, p95 latency, error rates, evaluation pass rates, and proactive SLA alerts via the observability engine.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`GET /api/model-intelligence/observability/overview
Response:
{
  "metrics": {
    "avgLatencyMs": 142.8,
    "evalPassRate": 0.984,
    "activeAlertsCount": 0
  }
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'web-retrieval' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Web Retrieval Layers (GHOST - LIVE)</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Multi-tier retrieval automatically selects the optimal execution layer: GHOST cache (304 hits), LITE HTTP Readability, EDGE offline rescue, Feeds, or LIVE Chromium sandboxes.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/retrieve
{
  "url": "https://docs.example.org",
  "policy": "balanced",
  "allowBrowser": true
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'temporal' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Temporal Snapshots &amp; Diffs</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Capture point-in-time snapshots, track semantic drift over time, compute structural character/token diffs, and receive webhook notifications upon document revision.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/temporal/diff
{
  "url": "https://docs.example.org/sla",
  "fromSnapshotId": "snap_101",
  "toSnapshotId": "snap_102"
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'mcp' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Streamable HTTP MCP Server</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Connect Claude Desktop, Cursor, or autonomous agent frameworks to OriginZero tools via the Model Context Protocol at <code className="font-mono text-xs">/mcp</code>.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`{
  "mcpServers": {
    "originzero": {
      "url": "https://originzero.dev/mcp",
      "headers": {
        "Authorization": "Bearer <ORIGINZERO_API_KEY>"
      }
    }
  }
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'commercial' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Commercial Metering &amp; Billing API</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Usage-based billing meters tokens, vault storage bytes, active spaces, and connectors. Real-time quota enforcement prevents surprise overages with configurable spending caps.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`GET /api/commercial/usage/summary
Response:
{
  "tier": "BUSINESS",
  "billingInterval": "monthly",
  "monthlyTokensUsed": 1240890,
  "storageBytesUsed": 4194304000,
  "activeSpacesCount": 8,
  "activeConnectorsCount": 4,
  "spendingLimitCents": 50000
}`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'database' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">PostgreSQL &amp; Cloud SQL Production Setup</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      OriginZero runs SQLite out-of-the-box for local testing and zero-config trials, and seamlessly connects to Google Cloud SQL PostgreSQL for multi-tenant enterprise deployments.
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`# Set environment variables for production
ORIGINZERO_DATABASE_DRIVER=postgres
DATABASE_URL=postgresql://user:pass@10.0.0.1:5432/originzero_prod
ORIGINZERO_VAULT_BACKEND=gcs
GCS_VAULT_BUCKET=prod-originzero-vault`}
                    </pre>
                  </div>
                )}

                {activeCategory === 'security' && (
                  <div className="space-y-6">
                    <h2 className="font-display text-2xl font-semibold text-foreground">Enterprise Security &amp; Isolation</h2>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      Security controls include AES-256-GCM credential encryption, socket-level SSRF defenses, zero-trust RBAC queries, automated PII scrubbing, and tamper-evident audit logs.
                    </p>
                    <div className="space-y-3">
                      <div className="flex items-start gap-2.5 text-xs text-foreground">
                        <CheckCircle2 className="size-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>SSRF defense pins DNS lookups to public IPs, strictly preventing internal cloud metadata (169.254.169.254) extraction.</span>
                      </div>
                      <div className="flex items-start gap-2.5 text-xs text-foreground">
                        <CheckCircle2 className="size-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>All third-party connector API keys and passwords are AES-256 encrypted before writing to the database.</span>
                      </div>
                      <div className="flex items-start gap-2.5 text-xs text-foreground">
                        <CheckCircle2 className="size-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>Every query and inference step is stamped with an immutable tenant audit log entry.</span>
                      </div>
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
