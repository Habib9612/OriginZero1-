import { ArrowRight, Check, Copy, Terminal } from 'lucide-react';
import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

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
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <span className="text-[#101116] font-medium">Developers</span>
            <span>/</span>
            <span className="text-blue-600 font-medium">Python SDK</span>
          </div>

          <div className="mt-8 max-w-[800px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Official Python 3 Client
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              OriginZero Python SDK
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              A lightweight, zero-dependency Python 3.9+ library built for autonomous agents, PyTorch/HuggingFace fine-tuning workflows, LangChain, and synthetic dataset generation.
            </p>

            <div className="mt-8 flex items-center gap-3">
              <div className="flex items-center gap-2 rounded-lg bg-[#161618] px-4 py-2.5 font-mono text-xs text-white">
                <Terminal className="size-4 text-[#A4A4A5]" />
                <span>{installCmd}</span>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg border border-[#101116]/20 bg-white px-3 py-2 text-xs font-medium text-[#101116] hover:bg-neutral-50 cursor-pointer"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="mt-14 space-y-10">
            <div className="rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
              <h2 className="text-xl font-bold text-[#101116]">1. Ingest Documents into Raw Vault</h2>
              <p className="mt-2 text-xs text-[#56585D]">
                Upload documents directly with SHA-256 deduplication and automatic Tesseract OCR for scanned PDFs.
              </p>
              <pre className="mt-4 overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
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

            <div className="rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
              <h2 className="text-xl font-bold text-[#101116]">2. Generate Synthetic Datasets for Fine-Tuning</h2>
              <p className="mt-2 text-xs text-[#56585D]">
                Produce gold-standard multi-turn question-answer pairs and download in JSONL or Parquet for LoRA training.
              </p>
              <pre className="mt-4 overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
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
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
