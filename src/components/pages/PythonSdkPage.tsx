import { Terminal } from 'lucide-react';
import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { PageHero, PageSection, SectionReveal } from '@/src/components/shared/page';

export function PythonSdkPage() {
  const { navigate } = useCustomerAuth();
  const [copied, setCopied] = useState(false);

  const installCmd = 'pip install originzero';

  const handleCopy = () => {
    navigator.clipboard.writeText(installCmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="OFFICIAL PYTHON 3 CLIENT"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'Python SDK' },
          ]}
          title="OriginZero Python SDK"
          subline="A lightweight, zero-dependency Python 3.9+ library built for autonomous agents, PyTorch/HuggingFace fine-tuning workflows, LangChain, and synthetic dataset generation."
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-h-11 items-center gap-2 rounded-none border border-oz-ink bg-oz-ink px-4 font-mono text-xs text-oz-stone">
              <Terminal className="size-4 text-oz-lime" aria-hidden="true" />
              <span>{installCmd}</span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-11 rounded-none border border-oz-ink bg-oz-white px-4 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white cursor-pointer"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </PageHero>

        <PageSection tone="white">
          <div className="max-w-[920px] space-y-8">
            <SectionReveal>
              <div className="rounded-none border border-oz-line bg-oz-white p-6 md:p-8">
                <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                  1. Ingest Documents into Raw Vault
                </h2>
                <p className="mt-2 mb-0 text-sm text-oz-muted">
                  Upload documents directly with SHA-256 deduplication and automatic Tesseract OCR for scanned PDFs.
                </p>
                <pre className="mt-4 mb-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
{`import os
from originzero import OriginZeroClient

client = OriginZeroClient(api_key=os.environ["ORIGINZERO_API_KEY"])

# Upload PDF or Markdown document
artifact = client.vault.upload(
    file_path="./contracts/master-service-agreement.pdf",
    space_id="spc_legal_agreements",
    tags=["contracts", "2026", "legal"],
)

print(f"Artifact ID: {artifact.id}")
print(f"SHA-256 Checksum: {artifact.sha256}")
print(f"Extracted Chunks: {len(artifact.chunks)}")`}
                </pre>
              </div>
            </SectionReveal>

            <SectionReveal delay={0.06}>
              <div className="rounded-none border border-oz-line bg-oz-white p-6 md:p-8">
                <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                  2. Generate Synthetic Datasets for Fine-Tuning
                </h2>
                <p className="mt-2 mb-0 text-sm text-oz-muted">
                  Produce gold-standard multi-turn question-answer pairs and download in JSONL or Parquet for LoRA training.
                </p>
                <pre className="mt-4 mb-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
{`# Export 1,000 synthetic reasoning pairs from a private space
dataset = client.datasets.generate(
    space_id="spc_engineering_specs",
    target_count=1000,
    difficulty="reasoning_heavy",
    format="jsonl_chat",
)

# Download fine-tuning dataset locally
dataset.download("./finetuning_data/domain_expert.jsonl")
print(f"Dataset generated: {dataset.id} with {dataset.total_pairs} pairs.")`}
                </pre>
              </div>
            </SectionReveal>
          </div>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
