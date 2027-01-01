import { ArrowRight, Check, Code, Database, FileText, Layers, ShieldCheck, Sparkles, Terminal, Cpu, BarChart2 } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { PageHero, PageSection, SectionReveal } from '@/src/components/shared/page';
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
    restEndpoint: 'POST /api/model-intelligence/datasets/:datasetId/generate',
    sampleRequest: `POST /api/model-intelligence/datasets/ds_99214/generate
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
  "downloadUrl": "/api/model-intelligence/datasets/ds_99214/export?format=jsonl"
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
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow={config.badge.toUpperCase()}
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Model Intelligence', href: '/product/model-intelligence' },
            { label: config.title },
          ]}
          title={config.headline}
          subline={config.summary}
          ctas={[
            {
              label: authenticated ? 'Open in Console' : 'Start Free Pilot',
              href: authenticated ? '/console' : '/register',
              variant: 'primary',
            },
            {
              label: 'Developer Docs',
              href: '/docs',
              variant: 'secondary',
            },
          ]}
        />

        <PageSection tone="white" eyebrow="Architectural Specifications" title="Specifications & Guarantees">
          <SectionReveal>
            <div className="grid gap-3 sm:grid-cols-2">
              {config.architectureDetails.map((detail, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 rounded-none border border-oz-line bg-oz-stone/40 p-5"
                >
                  <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                  <span className="text-sm leading-relaxed text-oz-ink">{detail}</span>
                </div>
              ))}
            </div>
          </SectionReveal>
        </PageSection>

        <PageSection tone="stone" eyebrow="REST Specification" title="Live REST API Specification">
          <SectionReveal>
            <div className="rounded-none border border-oz-line bg-oz-white p-6 md:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-oz-line pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center border border-oz-violet-soft bg-oz-stone text-oz-indigo">
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                  <h2 className="m-0 text-lg font-semibold text-oz-ink">{config.title}</h2>
                </div>
                <span className="font-mono text-xs font-semibold text-oz-indigo break-all">
                  {config.restEndpoint}
                </span>
              </div>

              <div className="mt-6 grid gap-6 lg:grid-cols-2">
                <div className="min-w-0">
                  <p className="m-0 text-xs font-semibold uppercase tracking-[0.1em] text-oz-ink">
                    Sample Request
                  </p>
                  <pre className="m-0 mt-2 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-4 font-mono text-xs leading-relaxed text-oz-stone">
                    <code>{config.sampleRequest}</code>
                  </pre>
                </div>
                <div className="min-w-0">
                  <p className="m-0 text-xs font-semibold uppercase tracking-[0.1em] text-success">
                    Sample Response
                  </p>
                  <pre className="m-0 mt-2 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-4 font-mono text-xs leading-relaxed text-oz-stone">
                    <code>{config.sampleResponse}</code>
                  </pre>
                </div>
              </div>
            </div>
          </SectionReveal>

          <div className="mt-10 flex flex-wrap items-center gap-6 border-t border-oz-line pt-6">
            <span className="text-xs font-semibold uppercase tracking-[0.1em] text-oz-muted">
              Related Capabilities:
            </span>
            {config.relatedLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(link.href);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-oz-indigo hover:underline"
              >
                <span>{link.label}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            ))}
          </div>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
