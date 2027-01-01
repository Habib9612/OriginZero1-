import { useState } from 'react';
import { ArrowRight, Database, FileText, Layers, ShieldCheck, Cpu, BarChart2 } from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

interface WorkflowStep {
  id: string;
  stepNum: string;
  name: string;
  headline: string;
  icon: typeof Database;
  description: string;
  technicalMechanism: string;
  measurableOutcome: string;
  codeSnippet: string;
  docHref: string;
}

const STEPS: WorkflowStep[] = [
  {
    id: 'connectors',
    stepNum: '01',
    name: 'Universal Connectors',
    headline: 'Sync private knowledge repositories in real time',
    icon: Database,
    description:
      'Scheduled synchronization across Notion, Slack, Google Drive, GitHub repositories, PostgreSQL databases, and custom REST APIs with encrypted credentials.',
    technicalMechanism:
      'Continuous scheduler with configurable sync intervals, cursor pagination, and automatic rate-limit backoff.',
    measurableOutcome:
      'Zero manual ingestion scripts; incremental change detection prevents duplicate downloads.',
    codeSnippet: `// Register a universal connector with AES-256-GCM encrypted credentials
POST /api/model-intelligence/connectors
{
  "name": "Engineering Notion & Specs",
  "type": "notion",
  "syncSchedule": "0 * * * *", // hourly
  "credentials": {
    "apiKey": "secret_notion_enc_..."
  }
}`,
    docHref: '/product/connectors',
  },
  {
    id: 'vault',
    stepNum: '02',
    name: 'Raw Vault & Extraction',
    headline: 'Immutable artifact preservation & OCR parsing',
    icon: FileText,
    description:
      'Content-addressed storage with cryptographic SHA-256 hashes, MIME sniffing, Tesseract OCR for scanned PDFs, and structured chunking.',
    technicalMechanism:
      'S3/GCS/local tiered storage with chunk boundary alignment, metadata tagging, and tokenization.',
    measurableOutcome:
      '100% auditability with tamper-evident document hashing and high-fidelity text extraction.',
    codeSnippet: `// Vault artifact ingestion response
{
  "artifactId": "art_84f9a2",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "mimeType": "application/pdf",
  "extractedChunks": 42,
  "ocrApplied": true,
  "storageBytes": 1420580
}`,
    docHref: '/product/data-vault',
  },
  {
    id: 'spaces',
    stepNum: '03',
    name: 'Governed Knowledge Spaces',
    headline: 'Zero-trust document spaces with RBAC & PII auto-redaction',
    icon: ShieldCheck,
    description:
      'Partition enterprise documents into logical spaces with strict read/write/inference permissions, regex-driven PII redaction, and training consent enforcement.',
    technicalMechanism:
      'Role-based access policies evaluated per query; automatic detection of SSNs, emails, API keys, and credit cards.',
    measurableOutcome:
      'Prevents unauthorized cross-department data exposure and accidental training on sensitive PII.',
    codeSnippet: `// Knowledge Space policy definition
{
  "spaceId": "spc_fin_q4",
  "name": "Financial Audits & Contracts",
  "piiRedaction": {
    "enabled": true,
    "patterns": ["EMAIL", "SSN", "API_KEY", "CREDIT_CARD"]
  },
  "trainingConsent": false,
  "allowedRoles": ["org_admin", "compliance_lead"]
}`,
    docHref: '/product/knowledge-spaces',
  },
  {
    id: 'retrieval',
    stepNum: '04',
    name: 'Hybrid Retrieval Engine',
    headline: 'BM25 lexical + dense vectors + Reciprocal Rank Fusion',
    icon: Layers,
    description:
      'Combines exact keyword matching with semantic vector embeddings using Reciprocal Rank Fusion (RRF) and evidence lineage tracking.',
    technicalMechanism:
      'Dual-path retrieval with BM25 k1=1.2, b=0.75, cosine similarity vector search, and RRF k=60 reranking.',
    measurableOutcome:
      '38% higher precision than pure vector search on domain-specific acronyms, code identifiers, and exact terms.',
    codeSnippet: `// Hybrid retrieval query with evidence citation
POST /api/model-intelligence/retrieval/query
{
  "spaceId": "spc_fin_q4",
  "query": "What were the Q3 liquidity ratios reported in the audit?",
  "topK": 5,
  "hybridWeight": { "bm25": 0.5, "semantic": 0.5 }
}`,
    docHref: '/product/retrieval-engine',
  },
  {
    id: 'workspace',
    stepNum: '05',
    name: 'AI Workspace & BYOM Gateway',
    headline: 'Grounded generation with verifiable citations & abstention',
    icon: Cpu,
    description:
      'Multi-turn AI assistant running across any model (OpenAI, Anthropic, Gemini, local Ollama) with strict citation verification and confidence-based abstention.',
    technicalMechanism:
      'Prompt-injected evidence chunks with numbered footnotes; response validator rejects hallucinated citations.',
    measurableOutcome:
      'Zero ungrounded hallucinations; the assistant explicitly abstains when factual evidence is absent.',
    codeSnippet: `// Grounded assistant response with verified evidence
{
  "message": "The Q3 quick ratio was 1.82 [1] and the current ratio reached 2.45 [2].",
  "citations": [
    { "index": 1, "artifactId": "art_84f9a2", "chunkId": "chk_14", "confidence": 0.96 },
    { "index": 2, "artifactId": "art_84f9a2", "chunkId": "chk_15", "confidence": 0.94 }
  ],
  "confidenceScore": 0.95,
  "abstention": false
}`,
    docHref: '/product/ai-workspace',
  },
  {
    id: 'modelops',
    stepNum: '06',
    name: 'Training Studio & ModelOps',
    headline: 'Continuous evaluation, drift tracking & synthetic datasets',
    icon: BarChart2,
    description:
      'Generate high-quality synthetic Q&A pairs from private spaces, export fine-tuning JSONL, benchmark faithfulness, and monitor drift in production.',
    technicalMechanism:
      'Automated LLM-as-a-judge evaluation scoring faithfulness, relevance, latency, and token drift over time.',
    measurableOutcome:
      'Continuously audit model output quality; export domain-specific datasets ready for LoRA or full fine-tuning.',
    codeSnippet: `// Export synthetic training dataset for fine-tuning
POST /api/model-intelligence/datasets/:datasetId/generate
{
  "spaceId": "spc_fin_q4",
  "pairsCount": 500,
  "format": "jsonl_chat",
  "difficulty": "reasoning_heavy"
}`,
    docHref: '/product/training-studio',
  },
];

export function ModelIntelligenceWorkflow() {
  const [activeStepId, setActiveStepId] = useState<string>('connectors');
  const { navigate } = useCustomerAuth();

  const current = STEPS.find((s) => s.id === activeStepId) ?? STEPS[0];
  const Icon = current.icon;

  return (
    <section className="border-t border-oz-line bg-oz-mist py-14 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="max-w-[760px]">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-oz-indigo">
            End-To-End Architecture
          </p>
          <h2 className="mt-3 text-[clamp(1.65rem,3.6vw,2.85rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-oz-ink [text-wrap:balance]">
            The complete journey from private files to fine-tuned intelligence.
          </h2>
          <p className="mt-3.5 text-[1rem] leading-[1.6] text-oz-muted sm:mt-4 sm:text-[1.125rem]">
            Explore each stage of OriginZero&apos;s Model Intelligence lifecycle. Every step is governed, measurable, and accessible via API.
          </p>
        </div>

        {/* Step Selector Horizontal Bar */}
        <div className="mt-9 flex gap-2 overflow-x-auto border-b border-oz-line pb-3 scrollbar-none sm:mt-12">
          {STEPS.map((step) => {
            const isSelected = step.id === activeStepId;
            return (
              <button
                key={step.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setActiveStepId(step.id)}
                className={cn(
                  'flex min-h-[42px] items-center gap-2 rounded-none px-3.5 py-2 text-[13px] font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer sm:px-4',
                  isSelected
                    ? 'bg-oz-indigo text-oz-white'
                    : 'border border-transparent text-oz-muted hover:border-oz-line hover:bg-oz-stone/60 hover:text-oz-ink'
                )}
              >
                <span className={cn('font-mono text-[11px] tabular-nums', isSelected ? 'text-oz-white/75' : 'text-oz-muted/70')}>
                  {step.stepNum}
                </span>
                <span>{step.name}</span>
              </button>
            );
          })}
        </div>

        {/* Active Stage Details Card */}
        <div className="mt-6 grid gap-7 rounded-none border border-oz-line bg-oz-white p-5 sm:mt-8 sm:gap-8 sm:p-8 lg:grid-cols-12 lg:p-10">
          <div className="flex min-w-0 flex-col justify-between lg:col-span-6">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-none bg-oz-stone text-oz-indigo">
                  <Icon className="size-4.5" aria-hidden="true" />
                </div>
                <span className="font-mono text-[11.5px] font-semibold text-oz-indigo">
                  Stage {current.stepNum} · {current.name}
                </span>
              </div>

              <h3 className="mt-4 text-[21px] font-semibold leading-snug tracking-tight text-oz-ink sm:text-[24px]">
                {current.headline}
              </h3>
              <p className="mt-3 text-[14.5px] leading-[1.65] text-oz-muted sm:text-[15.5px]">
                {current.description}
              </p>

              <div className="mt-6 space-y-4 border-t border-oz-line pt-5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-oz-ink">
                    Technical Mechanism
                  </p>
                  <p className="mt-1.5 text-[13.5px] leading-[1.6] text-oz-muted sm:text-[14px]">
                    {current.technicalMechanism}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-700">
                    Measurable Outcome
                  </p>
                  <p className="mt-1.5 text-[13.5px] leading-[1.6] text-oz-muted sm:text-[14px]">
                    {current.measurableOutcome}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-2 sm:mt-8">
              <a
                href={current.docHref}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(current.docHref);
                }}
                className="inline-flex min-h-[40px] items-center gap-2 text-[13.5px] font-semibold text-oz-indigo transition-colors hover:text-oz-ink sm:min-h-0 sm:text-[14px]"
              >
                <span>Read detailed technical specifications</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="flex min-w-0 flex-col lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-none border-b border-oz-white/10 bg-oz-ink px-4 py-2.5 font-mono text-[11px] text-oz-inverse-muted sm:text-[12px]">
              <span>{current.id}.json</span>
              <span>REST Response / Request</span>
            </div>
            <pre className="max-w-full flex-1 overflow-x-auto rounded-none bg-oz-ink p-4 font-mono text-[11.5px] leading-[1.65] text-oz-white sm:p-5 sm:text-[12px]">
              <code>{current.codeSnippet}</code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
