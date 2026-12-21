import { ArrowRight, Check, Copy, Terminal } from 'lucide-react';
import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function TypeScriptSdkPage() {
  const { navigate } = useCustomerAuth();
  const [copied, setCopied] = useState(false);

  const installCmd = 'npm install @originzero/sdk';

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
            <span className="text-blue-600 font-medium">TypeScript SDK</span>
          </div>

          <div className="mt-8 max-w-[800px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Official Client Library
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              OriginZero TypeScript SDK
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              Complete type safety for Node.js 18+, Next.js, and Cloudflare Workers. Query Knowledge Spaces, ingest raw documents, execute web retrievals, and invoke grounded inference models with automatic evidence citations.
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
              <h2 className="text-xl font-bold text-[#101116]">1. Initialization & Configuration</h2>
              <p className="mt-2 text-xs text-[#56585D]">
                Initialize the client with your secret API key from the OriginZero console or environment variables.
              </p>
              <pre className="mt-4 overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`import { OriginZeroClient } from "@originzero/sdk";

export const oz = new OriginZeroClient({
  apiKey: process.env.ORIGINZERO_API_KEY!,
  baseUrl: process.env.ORIGINZERO_BASE_URL || "https://originzero.dev",
  timeoutMs: 30000,
});`}
              </pre>
            </div>

            <div className="rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
              <h2 className="text-xl font-bold text-[#101116]">2. Governed Knowledge Space Queries</h2>
              <p className="mt-2 text-xs text-[#56585D]">
                Execute hybrid searches across governed spaces with automatic BM25 + dense vector ranking.
              </p>
              <pre className="mt-4 overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`const { results, trace } = await oz.spaces.query({
  spaceId: "spc_fin_q4",
  query: "What were the total operating expenses reported in Q3?",
  topK: 5,
  hybridWeight: { bm25: 0.5, semantic: 0.5 },
});

for (const match of results) {
  console.log(\`[\${match.rank}] Score: \${match.score} | Artifact: \${match.artifactId}\`);
  console.log(match.text);
}`}
              </pre>
            </div>

            <div className="rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
              <h2 className="text-xl font-bold text-[#101116]">3. Grounded Assistant Chat with Abstention</h2>
              <p className="mt-2 text-xs text-[#56585D]">
                Generate answers backed by verified evidence citations with automatic abstention if evidence is missing.
              </p>
              <pre className="mt-4 overflow-x-auto rounded-xl bg-[#161618] p-5 font-mono text-xs text-[#F2F2F4]">
{`const response = await oz.workspace.chat({
  spaceId: "spc_fin_q4",
  model: "claude-3-5-sonnet",
  prompt: "What is the capital expenditure budget for next year?",
  temperature: 0.1,
  requireCitations: true,
});

if (response.abstention) {
  console.log("Model abstained due to lack of verified evidence in space.");
} else {
  console.log("Answer:", response.message);
  console.log("Citations:", response.citations);
}`}
              </pre>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
