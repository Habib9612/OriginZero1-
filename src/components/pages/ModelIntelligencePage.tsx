import { useState } from 'react';
import { ArrowRight, Check, Cpu, Database, FileText, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { IntelligencePillars } from '@/src/components/sections/intelligence-pillars';
import { ModelIntelligenceWorkflow } from '@/src/components/sections/model-intelligence-workflow';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';
import {
  AnimatedPipelineBeam,
  BentoGrid,
  BentoItem,
  FeatureCard,
  PageHero,
  PageSection,
  SectionReveal,
  StatStrip,
} from '@/src/components/shared/page';

export function ModelIntelligencePage() {
  const { navigate, authenticated } = useCustomerAuth();
  const [activeTab, setActiveTab] = useState<'pipeline' | 'governance' | 'byom' | 'modelops'>('pipeline');

  const CAPABILITIES = [
    {
      title: 'Universal Connectors',
      href: '/product/connectors',
      icon: Database,
      desc: 'Sync private knowledge repositories in real time from Notion, Slack, Google Drive, GitHub, and Postgres.',
      span: 'wide' as const,
    },
    {
      title: 'Raw Vault & OCR',
      href: '/product/data-vault',
      icon: FileText,
      desc: 'Immutable content-addressed storage with SHA-256 verification, automated MIME detection, and OCR extraction.',
      span: 'narrow' as const,
    },
    {
      title: 'Governed Knowledge Spaces',
      href: '/product/knowledge-spaces',
      icon: ShieldCheck,
      desc: 'Zero-trust document spaces with RBAC access policies, automated PII redaction, and training consent enforcement.',
      span: 'narrow' as const,
    },
    {
      title: 'Hybrid Retrieval Engine',
      href: '/product/retrieval-engine',
      icon: Layers,
      desc: 'Dual-path BM25 lexical search plus dense vector embeddings fused via Reciprocal Rank Fusion (RRF).',
      span: 'wide' as const,
    },
    {
      title: 'Grounded AI Workspace',
      href: '/product/ai-workspace',
      icon: Cpu,
      desc: 'Multi-turn assistant running across any LLM with mandatory evidence citations and automatic confidence abstention.',
      span: 'half' as const,
    },
    {
      title: 'Training Studio & ModelOps',
      href: '/product/training-studio',
      icon: Sparkles,
      desc: 'Generate synthetic Q&A datasets, export fine-tuning JSONL, benchmark faithfulness, and monitor drift over time.',
      span: 'half' as const,
    },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="TRAINING & GOVERNANCE FOR AI MODELS"
          variant="ink"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Product' },
            { label: 'AI Model Intelligence' },
          ]}
          title="Your data in. Better models out."
          subline="Connect your sources, build approved training datasets, fine-tune models, and measure the results."
          ctas={[
            {
              label: authenticated ? 'Open Model Studio' : 'Start with Model Studio',
              href: authenticated ? '/studio' : '/signup?product=models',
              variant: 'lime',
            },
            {
              label: 'Read Documentation',
              href: '/docs',
              variant: 'secondary',
            },
          ]}
        />

        <StatStrip
          variant="stone"
          stats={[
            { value: '6', label: 'Engineered subsystems', detail: 'Connectors to ModelOps' },
            { value: 'SHA-256', label: 'Tamper-evident vault', detail: 'Immutable artifact hashes' },
            { value: 'RRF', label: 'Hybrid retrieval', detail: 'BM25 + dense vector fusion' },
            { value: 'BYOM', label: 'Any model provider', detail: 'Cloud APIs or local weights' },
          ]}
        />

        <PageSection
          tone="white"
          eyebrow="Data-to-Model Flow"
          title="From raw enterprise files to governed, evaluated models."
          description="Every stage enforces provenance, PII protection, and human review before weights ever update."
        >
          <SectionReveal>
            <AnimatedPipelineBeam
              accent="lime"
              dark
              nodes={[
                { id: 'sync', label: 'Connectors', detail: 'Live source sync' },
                { id: 'vault', label: 'Raw Vault', detail: 'SHA-256 + OCR' },
                { id: 'spaces', label: 'Spaces', detail: 'RBAC + PII mask' },
                { id: 'search', label: 'Retrieval', detail: 'BM25 + vectors' },
                { id: 'train', label: 'Training', detail: 'Approved JSONL' },
                { id: 'ops', label: 'ModelOps', detail: 'Eval & drift' },
              ]}
            />
          </SectionReveal>
        </PageSection>

        <PageSection
          tone="stone"
          eyebrow="Engineered Subsystems"
          title="Six modules designed to work together or independently via REST and SDKs."
        >
          <BentoGrid>
            {CAPABILITIES.map((cap, idx) => (
              <BentoItem key={cap.title} span={cap.span}>
                <SectionReveal delay={idx * 0.06} className="h-full">
                  <FeatureCard
                    icon={cap.icon}
                    title={cap.title}
                    description={cap.desc}
                    href={cap.href}
                    linkLabel="Explore specifications"
                    onNavigate={navigate}
                  />
                </SectionReveal>
              </BentoItem>
            ))}
          </BentoGrid>
        </PageSection>

        <PageSection
          tone="white"
          eyebrow="Architecture Deep Dive"
          title="Inspect every stage of the pipeline."
        >
          <SectionReveal>
            <div className="border border-oz-line bg-oz-white p-6 md:p-8">
              <div className="flex flex-wrap gap-1 border-b border-oz-line pb-4">
                {[
                  { id: 'pipeline', label: '1. Ingestion & Vault Pipeline' },
                  { id: 'governance', label: '2. Zero-Trust Spaces & PII' },
                  { id: 'byom', label: '3. Hybrid Search & BYOM Gateway' },
                  { id: 'modelops', label: '4. Continuous Evaluation & ModelOps' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id as typeof activeTab)}
                    className={cn(
                      'min-h-10 cursor-pointer rounded-none px-4 py-2 text-xs font-semibold transition-colors duration-150',
                      activeTab === tab.id
                        ? 'bg-oz-ink text-oz-white'
                        : 'bg-oz-stone text-oz-ink hover:bg-oz-violet-soft'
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
                      <h3 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                        Cryptographically Immutable Artifact Preservation
                      </h3>
                      <p className="mt-3 text-sm leading-relaxed text-oz-muted">
                        Every file ingested into OriginZero—whether uploaded directly or synced from Slack, Notion, or Drive—is stamped with a SHA-256 content hash and stored immutably.
                      </p>
                      <ul className="mt-5 space-y-2.5 text-sm text-oz-ink">
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Automatic MIME verification prevents extension spoofing</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Integrated Tesseract OCR parses complex scanned PDFs and charts</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Token-aware boundary chunking preserves sentence and paragraph context</span>
                        </li>
                      </ul>
                    </div>
                    <pre className="overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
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
                      <h3 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                        Strict RBAC, PII Redaction &amp; Training Consent
                      </h3>
                      <p className="mt-3 text-sm leading-relaxed text-oz-muted">
                        Never allow confidential customer data or internal financial spreadsheets to be seen by unprivileged staff or accidentally absorbed into model training weights.
                      </p>
                      <ul className="mt-5 space-y-2.5 text-sm text-oz-ink">
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Role-Based Access Control: org_admin, space_editor, viewer</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Automatic scrubbing of SSNs, emails, credit cards, and API secrets</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Cryptographic trainingConsent flag halts fine-tuning dataset exports</span>
                        </li>
                      </ul>
                    </div>
                    <pre className="overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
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
                      <h3 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                        Bring Your Own Model (BYOM) &amp; Verified Grounding
                      </h3>
                      <p className="mt-3 text-sm leading-relaxed text-oz-muted">
                        Switch between OpenAI, Anthropic, Gemini, or self-hosted Ollama and vLLM models without rewriting retrieval pipelines or prompt templates.
                      </p>
                      <ul className="mt-5 space-y-2.5 text-sm text-oz-ink">
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Reciprocal Rank Fusion fuses BM25 lexical + dense semantic vectors</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Mandatory citation footnotes link directly to exact source chunks</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Confidence score threshold triggers automatic abstention if evidence is missing</span>
                        </li>
                      </ul>
                    </div>
                    <pre className="overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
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
                      <h3 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                        Continuous Intelligence, Drift Monitoring &amp; Training Studio
                      </h3>
                      <p className="mt-3 text-sm leading-relaxed text-oz-muted">
                        Monitor production model health in real time. OriginZero computes faithfulness scores, tracks latency SLAs, alerts on token drift, and generates synthetic datasets.
                      </p>
                      <ul className="mt-5 space-y-2.5 text-sm text-oz-ink">
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>LLM-as-a-judge evaluation of factual accuracy and hallucination rate</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>Freshness tracking alerts when documentation drifts from ground truth</span>
                        </li>
                        <li className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-oz-indigo" aria-hidden="true" />
                          <span>One-click export of fine-tuning datasets in JSONL format</span>
                        </li>
                      </ul>
                    </div>
                    <pre className="overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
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
          </SectionReveal>
        </PageSection>

        <PageSection tone="stone" innerClassName="py-12 md:py-16">
          <SectionReveal>
            <div className="flex flex-col items-start justify-between gap-6 border border-oz-line bg-oz-white p-6 sm:flex-row sm:items-center md:p-8">
              <div>
                <p className="m-0 text-base font-semibold text-oz-ink">
                  Also need live web access for your AI agents?
                </p>
                <p className="mt-1.5 mb-0 text-sm text-oz-muted">
                  Web Retrieval reads any page at the lowest cost with one API and one MCP config.
                </p>
              </div>
              <a
                href="/product/web-intelligence"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/product/web-intelligence');
                }}
                className="group inline-flex min-h-11 shrink-0 items-center gap-2 border border-oz-ink bg-oz-ink px-5 text-sm font-semibold text-oz-white transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo"
              >
                <span>Explore Web Retrieval</span>
                <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
              </a>
            </div>
          </SectionReveal>
        </PageSection>

        <IntelligencePillars />
        <ModelIntelligenceWorkflow />
      </main>
      <SiteFooter />
    </div>
  );
}
