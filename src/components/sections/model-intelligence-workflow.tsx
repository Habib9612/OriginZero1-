import { useState } from 'react';
import { ArrowRight, Check, Database, FileText, Layers, ShieldCheck, Cpu, BarChart2 } from 'lucide-react';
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
POST /api/model-intelligence/datasets/generate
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
    <section className="border-t border-[#101116]/10 bg-[#F8F9FA] py-20 sm:py-28">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="max-w-[760px]">
          <p className="font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-blue-600">
            End-To-End Architecture
          </p>
          <h2 className="mt-3 text-[clamp(2rem,3.8vw,3rem)] leading-[1.1] font-semibold tracking-[-0.03em] text-[#101116] [text-wrap:balance]">
            The complete journey from private files to fine-tuned intelligence.
          </h2>
          <p className="mt-4 text-[1.125rem] leading-[1.6] text-[#56585D]">
            Explore each stage of OriginZero's Model Intelligence lifecycle. Every step is governed, measurable, and accessible via API.
          </p>
        </div>

        {/* Step Selector Horizontal Bar */}
        <div className="mt-12 flex gap-2 overflow-x-auto pb-2 border-b border-[#101116]/10">
          {STEPS.map((step) => {
            const isSelected = step.id === activeStepId;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => setActiveStepId(step.id)}
                className={cn(
                  'flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer',
                  isSelected
                    ? 'bg-[#101116] text-white shadow-sm'
                    : 'text-[#56585D] hover:bg-neutral-200/60 hover:text-[#101116]'
                )}
              >
                <span className={cn('font-mono tabular-nums', isSelected ? 'text-white/70' : 'text-[#56585D]/60')}>
                  {step.stepNum}
                </span>
                <span>{step.name}</span>
              </button>
            );
          })}
        </div>

        {/* Active Stage Details Card */}
        <div className="mt-8 grid gap-8 lg:grid-cols-12 rounded-2xl border border-[#101116]/10 bg-white p-7 sm:p-10 shadow-sm">
          <div className="lg:col-span-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-3">
                <div className="flex size-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Icon className="size-5" aria-hidden="true" />
                </div>
                <span className="font-mono text-xs font-semibold text-blue-600">
                  Stage {current.stepNum} · {current.name}
                </span>
              </div>

              <h3 className="mt-4 text-2xl font-bold tracking-tight text-[#101116]">
                {current.headline}
              </h3>
              <p className="mt-3 text-base leading-relaxed text-[#56585D]">
                {current.description}
              </p>

              <div className="mt-6 space-y-4 border-t border-[#101116]/8 pt-5">
                <div>
                  <p className="text-xs font-semibold text-[#101116] uppercase tracking-wider">
                    Technical Mechanism
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#56585D]">
                    {current.technicalMechanism}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">
                    Measurable Outcome
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#56585D]">
                    {current.measurableOutcome}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-4">
              <a
                href={current.docHref}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(current.docHref);
                }}
                className="inline-flex items-center gap-2 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <span>Read detailed technical specifications</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 flex flex-col">
            <div className="flex items-center justify-between rounded-t-xl bg-[#161618] px-4 py-2.5 text-xs font-mono text-[#A4A4A5] border-b border-white/10">
              <span>{current.id}.json</span>
              <span>REST Response / Request</span>
            </div>
            <pre className="flex-1 overflow-x-auto rounded-b-xl bg-[#161618] p-5 font-mono text-xs leading-relaxed text-[#F2F2F4]">
              <code>{current.codeSnippet}</code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
