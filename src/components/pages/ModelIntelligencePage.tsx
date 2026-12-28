import { useState } from 'react';
import { ArrowRight, Check, Cpu, Database, FileText, Layers, ShieldCheck, Sparkles, Terminal } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { IntelligencePillars } from '@/src/components/sections/intelligence-pillars';
import { ModelIntelligenceWorkflow } from '@/src/components/sections/model-intelligence-workflow';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function ModelIntelligencePage() {
  const { navigate, authenticated } = useCustomerAuth();
  const [activeTab, setActiveTab] = useState<'pipeline' | 'governance' | 'byom' | 'modelops'>('pipeline');

  const CAPABILITIES = [
    {
      title: 'Universal Connectors',
      href: '/product/connectors',
      icon: Database,
      desc: 'Sync private knowledge repositories in real time from Notion, Slack, Google Drive, GitHub, and Postgres.',
    },
    {
      title: 'Raw Vault & OCR',
      href: '/product/data-vault',
      icon: FileText,
      desc: 'Immutable content-addressed storage with SHA-256 verification, automated MIME detection, and OCR extraction.',
    },
    {
      title: 'Governed Knowledge Spaces',
      href: '/product/knowledge-spaces',
      icon: ShieldCheck,
      desc: 'Zero-trust document spaces with RBAC access policies, automated PII redaction, and training consent enforcement.',
    },
    {
      title: 'Hybrid Retrieval Engine',
      href: '/product/retrieval-engine',
      icon: Layers,
      desc: 'Dual-path BM25 lexical search plus dense vector embeddings fused via Reciprocal Rank Fusion (RRF).',
    },
    {
      title: 'Grounded AI Workspace',
      href: '/product/ai-workspace',
      icon: Cpu,
      desc: 'Multi-turn assistant running across any LLM with mandatory evidence citations and automatic confidence abstention.',
    },
    {
      title: 'Training Studio & ModelOps',
      href: '/product/training-studio',
      icon: Sparkles,
      desc: 'Generate synthetic Q&A datasets, export fine-tuning JSONL, benchmark faithfulness, and monitor drift over time.',
    },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <span className="text-[#101116] font-medium">Product</span>
            <span>/</span>
            <span className="text-blue-600 font-medium">AI Model Intelligence</span>
          </div>

          {/* Hero */}
          <div className="mt-8 max-w-[840px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Model Studio
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              Your data in. Better models out.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              Connect your sources, build approved training datasets, fine-tune models, and measure
              the results.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={authenticated ? '/studio' : '/signup?product=models'}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(authenticated ? '/studio' : '/signup?product=models');
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#101116] px-6 text-sm font-medium text-white transition-opacity hover:opacity-85"
              >
                <span>{authenticated ? 'Open Model Studio' : 'Start with Model Studio'}</span>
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
                Read Documentation
              </a>
            </div>
          </div>

          {/* Capability Grid */}
          <div className="mt-16">
            <h2 className="text-2xl font-bold tracking-tight text-[#101116]">
              Engineered Subsystems
            </h2>
            <p className="mt-2 text-sm text-[#56585D]">
              Six modules designed to work together or independently via REST and SDKs.
            </p>

            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <a
                    key={cap.title}
                    href={cap.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(cap.href);
                    }}
                    className="group flex flex-col justify-between rounded-xl border border-[#101116]/10 bg-white p-6 transition-all hover:border-[#101116]/30 hover:shadow-md"
                  >
                    <div>
                      <div className="flex size-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600 transition-colors group-hover:bg-blue-600 group-hover:text-white">
                        <Icon className="size-5" aria-hidden="true" />
                      </div>
                      <h3 className="mt-4 text-lg font-semibold text-[#101116] group-hover:text-blue-600">
                        {cap.title}
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                        {cap.desc}
                      </p>
                    </div>

                    <div className="mt-6 flex items-center gap-1.5 text-xs font-semibold text-blue-600">
                      <span>Explore specifications</span>
                      <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                    </div>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Deep Dive Architecture Tabs */}
          <div className="mt-20 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <div className="flex flex-wrap gap-2 border-b border-[#101116]/10 pb-4">
              {[
                { id: 'pipeline', label: '1. Ingestion & Vault Pipeline' },
                { id: 'governance', label: '2. Zero-Trust Spaces & PII' },
                { id: 'byom', label: '3. Hybrid Search & BYOM Gateway' },
                { id: 'modelops', label: '4. Continuous Evaluation & ModelOps' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  className={cn(
                    'rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer',
                    activeTab === tab.id
                      ? 'bg-[#101116] text-white'
                      : 'text-[#56585D] hover:bg-neutral-100 hover:text-[#101116]'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="mt-8">
              {activeTab === 'pipeline' && (
                <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
                  <div>
                    <h3 className="text-xl font-bold text-[#101116]">
                      Cryptographically Immutable Artifact Preservation
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-[#56585D]">
                      Every file ingested into OriginZero—whether uploaded directly or synced from Slack, Notion, or Drive—is stamped with a SHA-256 content hash and stored immutably.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-xs text-[#101116]">
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Automatic MIME verification prevents extension spoofing</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Integrated Tesseract OCR parses complex scanned PDFs and charts</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Token-aware boundary chunking preserves sentence and paragraph context</span>
                      </li>
                    </ul>
                  </div>
                  <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/vault/artifacts
Authorization: Bearer oz_live_<key>
Content-Type: multipart/form-data

Response:
{
  "artifactId": "art_9918bc",
  "sha256": "4a5e1e...88b2",
  "fileName": "q3-earnings-report.pdf",
  "chunksCount": 38,
  "ocrApplied": true,
  "storageTier": "cold_immutable"
}`}
                  </pre>
                </div>
              )}

              {activeTab === 'governance' && (
                <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
                  <div>
                    <h3 className="text-xl font-bold text-[#101116]">
                      Strict RBAC, PII Redaction & Training Consent
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-[#56585D]">
                      Never allow confidential customer data or internal financial spreadsheets to be seen by unprivileged staff or accidentally absorbed into model training weights.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-xs text-[#101116]">
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Role-Based Access Control: org_admin, space_editor, viewer</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Automatic scrubbing of SSNs, emails, credit cards, and API secrets</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Cryptographic trainingConsent flag halts fine-tuning dataset exports</span>
                      </li>
                    </ul>
                  </div>
                  <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/spaces
{
  "name": "Customer Success & PII",
  "piiRedaction": {
    "enabled": true,
    "maskWith": "[REDACTED]"
  },
  "trainingConsent": false,
  "accessRoles": ["compliance_officer"]
}`}
                  </pre>
                </div>
              )}

              {activeTab === 'byom' && (
                <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
                  <div>
                    <h3 className="text-xl font-bold text-[#101116]">
                      Bring Your Own Model (BYOM) & Verified Grounding
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-[#56585D]">
                      Switch between OpenAI, Anthropic, Gemini, or self-hosted Ollama and vLLM models without rewriting retrieval pipelines or prompt templates.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-xs text-[#101116]">
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Reciprocal Rank Fusion fuses BM25 lexical + dense semantic vectors</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Mandatory citation footnotes link directly to exact source chunks</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Confidence score threshold triggers automatic abstention if evidence is missing</span>
                      </li>
                    </ul>
                  </div>
                  <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`POST /api/model-intelligence/workspace/chat
{
  "spaceId": "spc_fin_q4",
  "model": "claude-3-5-sonnet",
  "prompt": "What was the operating margin in Q3?",
  "temperature": 0.1
}

Response:
{
  "message": "Operating margin was 28.4% [1].",
  "citations": [{ "id": 1, "chunk": "chk_91" }],
  "abstention": false
}`}
                  </pre>
                </div>
              )}

              {activeTab === 'modelops' && (
                <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
                  <div>
                    <h3 className="text-xl font-bold text-[#101116]">
                      Continuous Intelligence, Drift Monitoring & Training Studio
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-[#56585D]">
                      Monitor production model health in real time. OriginZero computes faithfulness scores, tracks latency SLAs, alerts on token drift, and generates synthetic datasets.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-xs text-[#101116]">
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>LLM-as-a-judge evaluation of factual accuracy and hallucination rate</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>Freshness tracking alerts when documentation drifts from ground truth</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check className="size-4 shrink-0 text-emerald-600" />
                        <span>One-click export of fine-tuning datasets in JSONL format</span>
                      </li>
                    </ul>
                  </div>
                  <pre className="overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`GET /api/model-intelligence/observability/overview
Response:
{
  "metrics": {
    "avgLatencyMs": 142.8,
    "evalPassRate": 0.984,
    "activeAlertsCount": 0,
    "totalGroundedInferences": 12840
  }
}`}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mx-auto mt-14 max-w-[1240px] px-5 sm:px-8">
          <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-[#101116]/10 bg-white p-6 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-semibold text-[#101116]">
                Also need live web access for your AI agents?
              </p>
              <p className="mt-1 text-xs text-[#56585D]">
                Web Retrieval reads any page at the lowest cost with one API and one MCP config.
              </p>
            </div>
            <a
              href="/product/web-intelligence"
              onClick={(e) => {
                e.preventDefault();
                navigate('/product/web-intelligence');
              }}
              className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#101116] hover:text-blue-600"
            >
              <span>Explore Web Retrieval</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="mt-16">
          <IntelligencePillars />
          <ModelIntelligenceWorkflow />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
