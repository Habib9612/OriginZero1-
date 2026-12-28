import { ArrowRight, Check, Code, Database, FileText, Layers, ShieldCheck, Sparkles, Terminal, Cpu, BarChart2 } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export type CapabilitySlug =
  | 'connectors'
  | 'data-vault'
  | 'knowledge-spaces'
  | 'retrieval-engine'
  | 'ai-workspace'
  | 'training-studio'
  | 'evaluation'
  | 'model-ops';

interface CapabilityConfig {
  title: string;
  badge: string;
  headline: string;
  summary: string;
  icon: typeof Database;
  architectureDetails: string[];
  restEndpoint: string;
  sampleRequest: string;
  sampleResponse: string;
  relatedLinks: Array<{ label: string; href: string }>;
}

const CAPABILITY_CONFIGS: Record<CapabilitySlug, CapabilityConfig> = {
  connectors: {
    title: 'Universal Connectors',
    badge: 'Phase 6 Integration',
    headline: 'Continuous synchronization with enterprise data repositories.',
    summary:
      'OriginZero Universal Connectors automatically ingest documents, discussions, issues, and records from Notion, Slack, Google Drive, GitHub repositories, PostgreSQL databases, and custom REST webhooks with AES-256-GCM credential encryption.',
    icon: Database,
    architectureDetails: [
      'Automated cron-based scheduling with jitter to prevent endpoint thundering herds',
      'Incremental sync engine detects modified timestamps and ETags to minimize outbound traffic',
      'Encrypted credential store keeps third-party OAuth and API keys strictly isolated',
      'Automatic cursor pagination and backoff handling for rate-limited SaaS APIs',
    ],
    restEndpoint: 'POST /api/model-intelligence/connectors',
    sampleRequest: `POST /api/model-intelligence/connectors
Authorization: Bearer oz_live_<key>
Content-Type: application/json

{
  "name": "Engineering Notion Workspace",
  "type": "notion",
  "syncSchedule": "0 * * * *",
  "credentials": {
    "apiKey": "secret_notion_..."
  },
  "config": {
    "pageIds": ["84f9..."]
  }
}`,
    sampleResponse: `{
  "id": "conn_99812",
  "name": "Engineering Notion Workspace",
  "type": "notion",
  "status": "active",
  "lastSyncedAt": "2026-10-15T12:00:00Z",
  "syncedArtifactsCount": 142
}`,
    relatedLinks: [
      { label: 'Raw Vault Storage', href: '/product/data-vault' },
      { label: 'Knowledge Spaces', href: '/product/knowledge-spaces' },
    ],
  },
  'data-vault': {
    title: 'Raw Vault & Extraction',
    badge: 'Phase 1 & 2 Core',
    headline: 'Immutable content-addressed artifact preservation & OCR.',
    summary:
      'Store private enterprise documents in a cryptographic, tamper-evident vault. Every file is stamped with SHA-256, verified for MIME integrity, parsed via high-throughput extractors, and processed via Tesseract OCR for scanned PDFs.',
    icon: FileText,
    architectureDetails: [
      'Content-addressed storage prevents duplicate ingestion across multi-tenant uploads',
      'MIME sniffing and magic byte verification stops malicious extension masquerading',
      'Tesseract OCR engine extracts text from scanned receipts, invoices, and schematics',
      'Token-aware chunking preserving headings, list items, and paragraph boundaries',
    ],
    restEndpoint: 'POST /api/model-intelligence/vault/artifacts',
    sampleRequest: `POST /api/model-intelligence/vault/artifacts
Authorization: Bearer oz_live_<key>
Content-Type: multipart/form-data; boundary=...

[Binary file payload: system_spec.pdf]`,
    sampleResponse: `{
  "artifactId": "art_77209",
  "sha256": "9b12a8...62ef",
  "mimeType": "application/pdf",
  "fileSizeBytes": 2049180,
  "chunksCount": 46,
  "ocrApplied": true
}`,
    relatedLinks: [
      { label: 'Universal Connectors', href: '/product/connectors' },
      { label: 'Knowledge Spaces', href: '/product/knowledge-spaces' },
    ],
  },
  'knowledge-spaces': {
    title: 'Governed Knowledge Spaces',
    badge: 'Phase 3 Governance',
    headline: 'Zero-trust document spaces with RBAC & PII auto-redaction.',
    summary:
      'Partition documents into secure Knowledge Spaces. Enforce organization-level and space-level access policies, automatic scrubbing of sensitive PII (emails, SSNs, credit cards, API keys), and cryptographic training consent flags.',
    icon: ShieldCheck,
    architectureDetails: [
      'Role-Based Access Control (RBAC): org_admin, space_editor, space_viewer',
      'Zero-trust query evaluation filters out unauthorized chunks prior to model prompt injection',
      'Configurable regex and NER PII redaction masks sensitive tokens before inference',
      'trainingConsent boolean flag strictly blocks export to synthetic fine-tuning datasets',
    ],
    restEndpoint: 'POST /api/model-intelligence/spaces',
    sampleRequest: `POST /api/model-intelligence/spaces
Authorization: Bearer oz_live_<key>
Content-Type: application/json

{
  "name": "Executive Compensation & Financials",
  "description": "Sensitive payroll and quarterly forecasts",
  "piiRedaction": {
    "enabled": true,
    "patterns": ["SSN", "SALARY", "CREDIT_CARD"]
  },
  "trainingConsent": false,
  "allowedRoles": ["org_admin", "finance_exec"]
}`,
    sampleResponse: `{
  "spaceId": "spc_fin_exec",
  "name": "Executive Compensation & Financials",
  "trainingConsent": false,
  "piiRedactionEnabled": true,
  "assignedArtifactsCount": 18
}`,
    relatedLinks: [
      { label: 'Hybrid Retrieval Engine', href: '/product/retrieval-engine' },
      { label: 'AI Workspace', href: '/product/ai-workspace' },
    ],
  },
  'retrieval-engine': {
    title: 'Hybrid Retrieval Engine',
    badge: 'Phase 4 Retrieval',
    headline: 'BM25 lexical + dense vector embeddings fused via RRF.',
    summary:
      'Pure vector search fails on exact terms, code symbols, and IDs. OriginZero runs parallel BM25 lexical search and dense semantic vector embeddings, merging top candidates with Reciprocal Rank Fusion (RRF) and evidence lineage tracking.',
    icon: Layers,
    architectureDetails: [
      'BM25 lexical scoring with tuned parameters (k1=1.2, b=0.75) for keyword recall',
      'Dense vector semantic similarity with cosine distance indexing',
      'Reciprocal Rank Fusion (RRF) with configurable ranking constant (default k=60)',
      'Evidence lineage returns chunk text, token offsets, and source document hashes',
    ],
    restEndpoint: 'POST /api/model-intelligence/retrieval/query',
    sampleRequest: `POST /api/model-intelligence/retrieval/query
Authorization: Bearer oz_live_<key>
Content-Type: application/json

{
  "spaceId": "spc_engineering_specs",
  "query": "What is the max payload size for the batch ingest API?",
  "topK": 5,
  "hybridWeight": {
    "bm25": 0.5,
    "semantic": 0.5
  }
}`,
    sampleResponse: `{
  "query": "What is the max payload size for the batch ingest API?",
  "results": [
    {
      "chunkId": "chk_104",
      "artifactId": "art_77209",
      "text": "The batch ingest API accepts compressed payloads up to 100MB.",
      "score": 0.0328,
      "rank": 1,
      "source": "hybrid_rrf"
    }
  ]
}`,
    relatedLinks: [
      { label: 'Knowledge Spaces', href: '/product/knowledge-spaces' },
      { label: 'AI Workspace', href: '/product/ai-workspace' },
    ],
  },
  'ai-workspace': {
    title: 'Grounded AI Workspace & BYOM',
    badge: 'Phase 5 Gateway',
    headline: 'Multi-turn assistant with verifiable citations & abstention.',
    summary:
      'Connect any LLM (OpenAI, Anthropic Claude, Google Gemini, or local Ollama) through OriginZero’s BYOM Gateway. The Grounded AI Workspace injects verified evidence into generation and validates citations before delivering the answer.',
    icon: Cpu,
    architectureDetails: [
      'BYOM Gateway supports OpenAI, Anthropic, Gemini, Mistral, and local Ollama',
      'Mandatory citation footnotes link directly to exact source documents in the vault',
      'Confidence scoring with automatic abstention when relevant evidence is not found',
      'Streaming responses with real-time token tracking and latency metrics',
    ],
    restEndpoint: 'POST /api/model-intelligence/workspace/chat',
    sampleRequest: `POST /api/model-intelligence/workspace/chat
Authorization: Bearer oz_live_<key>
Content-Type: application/json

{
  "spaceId": "spc_engineering_specs",
  "modelId": "claude-3-5-sonnet",
  "prompt": "How does the platform handle ungrounded queries?",
  "temperature": 0.2
}`,
    sampleResponse: `{
  "message": "When evidence confidence falls below 0.70, the workspace abstains from generating speculative claims [1].",
  "citations": [
    { "index": 1, "chunkId": "chk_882", "confidence": 0.94 }
  ],
  "confidenceScore": 0.94,
  "abstention": false
}`,
    relatedLinks: [
      { label: 'Training Studio', href: '/product/training-studio' },
      { label: 'Evaluation Suite', href: '/product/evaluation' },
    ],
  },
  'training-studio': {
    title: 'Training Studio & Datasets',
    badge: 'Phase 7 Training',
    headline: 'Synthetic Q&A dataset generation & fine-tuning exports.',
    summary:
      'Turn private knowledge into fine-tuned models. Generate thousands of high-fidelity synthetic question-answer pairs directly from governed Knowledge Spaces and export them in standardized JSONL and Parquet formats for LoRA or full-weight tuning.',
    icon: Sparkles,
    architectureDetails: [
      'Multi-pass question generation across factual, conceptual, and reasoning styles',
      'Automated LLM-as-a-judge filtering eliminates low-quality or repetitive pairs',
      'Formats supported: OpenAI fine-tuning JSONL, HuggingFace ChatML, and Parquet',
      'Enforces training consent governance: restricted spaces are strictly blocked',
    ],
    restEndpoint: 'POST /api/model-intelligence/datasets/generate',
    sampleRequest: `POST /api/model-intelligence/datasets/generate
Authorization: Bearer oz_live_<key>
Content-Type: application/json

{
  "spaceId": "spc_engineering_specs",
  "targetPairsCount": 500,
  "difficultyDistribution": {
    "factual": 0.4,
    "multi_hop": 0.4,
    "counterfactual_reasoning": 0.2
  },
  "format": "jsonl_chat"
}`,
    sampleResponse: `{
  "datasetId": "ds_99214",
  "spaceId": "spc_engineering_specs",
  "generatedPairs": 500,
  "qualityScore": 0.96,
  "downloadUrl": "/api/model-intelligence/datasets/ds_99214/download"
}`,
    relatedLinks: [
      { label: 'Model Evaluation', href: '/product/evaluation' },
      { label: 'Continuous ModelOps', href: '/product/model-ops' },
    ],
  },
  evaluation: {
    title: 'Model Evaluation Suite',
    badge: 'Phase 7 Evaluation',
    headline: 'Benchmark faithfulness, relevance, latency, and drift.',
    summary:
      'Rigorous evaluation benchmarks for enterprise AI models. Test models against curated evaluation suites to quantify factual faithfulness, context recall, response latency, and cost per million tokens before production deployment.',
    icon: BarChart2,
    architectureDetails: [
      'Automated evaluation suites measuring Faithfulness, Relevance, and Citation Precision',
      'Ground truth comparison using synthetic and curated gold-standard benchmark sets',
      'Model comparison matrix comparing Claude, GPT-4o, Gemini, and fine-tuned checkpoints',
      'Continuous drift detection alerts when response quality degrades over time',
    ],
    restEndpoint: 'POST /api/model-intelligence/evaluation/runs',
    sampleRequest: `POST /api/model-intelligence/evaluation/runs
Authorization: Bearer oz_live_<key>
Content-Type: application/json

{
  "spaceId": "spc_engineering_specs",
  "modelId": "claude-3-5-sonnet",
  "benchmarkSuiteId": "bench_system_specs_v1"
}`,
    sampleResponse: `{
  "runId": "eval_88192",
  "modelId": "claude-3-5-sonnet",
  "status": "completed",
  "faithfulnessScore": 0.982,
  "contextRelevance": 0.954,
  "avgLatencyMs": 184.2,
  "passRate": 0.975
}`,
    relatedLinks: [
      { label: 'Training Studio', href: '/product/training-studio' },
      { label: 'Continuous ModelOps', href: '/product/model-ops' },
    ],
  },
  'model-ops': {
    title: 'Continuous ModelOps',
    badge: 'Phase 8 Observability',
    headline: 'Real-time observability, SLA monitoring, and proactive alerts.',
    summary:
      'Continuous operational telemetry for AI applications. Monitor token throughput, latency percentiles (p50, p95, p99), cache hit rates, error spikes, and document freshness across your entire enterprise deployment.',
    icon: Terminal,
    architectureDetails: [
      'Continuous performance engine aggregates token usage, latency, and costs',
      'Freshness monitor flags when underlying source documents are modified',
      'Configurable alert thresholds for latency breaches, error spikes, and quota exhaustion',
      'Exportable OpenTelemetry and Prometheus compatible metrics',
    ],
    restEndpoint: 'GET /api/model-intelligence/observability/overview',
    sampleRequest: `GET /api/model-intelligence/observability/overview
Authorization: Bearer oz_live_<key>`,
    sampleResponse: `{
  "overview": {
    "avgLatencyMs": 142.8,
    "p95LatencyMs": 310.5,
    "evalPassRate": 0.984,
    "activeAlertsCount": 0,
    "totalGroundedInferences": 18490,
    "cacheHitRate": 0.42
  }
}`,
    relatedLinks: [
      { label: 'Model Evaluation', href: '/product/evaluation' },
      { label: 'Usage & Billing', href: '/pricing' },
    ],
  },
};

export function CapabilityDetailPage({ slug }: { slug: CapabilitySlug }) {
  const config = CAPABILITY_CONFIGS[slug];
  const { navigate, authenticated } = useCustomerAuth();
  const Icon = config.icon;

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <a href="/product/model-intelligence" onClick={(e) => { e.preventDefault(); navigate('/product/model-intelligence'); }} className="hover:text-[#101116]">Model Intelligence</a>
            <span>/</span>
            <span className="text-blue-600 font-medium">{config.title}</span>
          </div>

          {/* Hero */}
          <div className="mt-8 max-w-[820px]">
            <div className="flex items-center gap-3">
              <span className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
                {config.badge}
              </span>
            </div>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              {config.headline}
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              {config.summary}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={authenticated ? '/console' : '/register'}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(authenticated ? '/console' : '/register');
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#101116] px-6 text-sm font-medium text-white transition-opacity hover:opacity-85"
              >
                <span>{authenticated ? 'Open in Console' : 'Start Free Pilot'}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <a
                href="/docs"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/docs');
                }}
                className="inline-flex h-11 items-center justify-center rounded-lg border border-[#101116]/25 bg-white px-6 text-sm font-medium text-[#101116] transition-colors hover:border-[#101116]/55"
              >
                Developer Docs
              </a>
            </div>
          </div>

          {/* Architecture Details */}
          <div className="mt-16 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <h2 className="text-xl font-bold text-[#101116]">
              Architectural Specifications & Guarantees
            </h2>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {config.architectureDetails.map((detail, idx) => (
                <div key={idx} className="flex items-start gap-3 rounded-lg border border-[#101116]/8 bg-[#FAFAFA] p-4">
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                  <span className="text-xs leading-relaxed text-[#101116]">{detail}</span>
                </div>
              ))}
            </div>
          </div>

          {/* REST API & Code Section */}
          <div className="mt-12 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <div className="flex items-center justify-between border-b border-[#101116]/10 pb-4">
              <h2 className="text-lg font-bold text-[#101116]">
                Live REST API Specification
              </h2>
              <span className="font-mono text-xs font-semibold text-blue-600">
                {config.restEndpoint}
              </span>
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <div>
                <p className="text-xs font-semibold text-[#101116] uppercase tracking-wider">Sample Request</p>
                <pre className="mt-2 overflow-x-auto rounded-xl bg-[#161618] p-4 font-mono text-xs text-[#F2F2F4]">
                  <code>{config.sampleRequest}</code>
                </pre>
              </div>
              <div>
                <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Sample Response</p>
                <pre className="mt-2 overflow-x-auto rounded-xl bg-[#161618] p-4 font-mono text-xs text-[#F2F2F4]">
                  <code>{config.sampleResponse}</code>
                </pre>
              </div>
            </div>
          </div>

          {/* Related Links */}
          <div className="mt-12 flex flex-wrap items-center gap-6 border-t border-[#101116]/10 pt-6">
            <span className="text-xs font-semibold text-[#56585D] uppercase tracking-wider">Related Capabilities:</span>
            {config.relatedLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(link.href);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <span>{link.label}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
