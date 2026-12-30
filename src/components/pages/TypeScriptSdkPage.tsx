import { Terminal } from 'lucide-react';
import { useState } from 'react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { PageHero, PageSection, SectionReveal } from '@/src/components/shared/page';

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
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="OFFICIAL CLIENT LIBRARY"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'TypeScript SDK' },
          ]}
          title="OriginZero TypeScript SDK"
          subline="Complete type safety for Node.js 18+, Next.js, and Cloudflare Workers. Query Knowledge Spaces, ingest raw documents, execute web retrievals, and invoke grounded inference models with automatic evidence citations."
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-h-11 items-center gap-2 rounded-none border border-oz-ink bg-oz-ink px-4 font-mono text-xs text-oz-stone">
              <Terminal className="size-4 text-oz-lime" aria-hidden="true" />
              <span>{installCmd}</span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-11 rounded-none border border-oz-ink bg-oz-white px-4 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white cursor-pointer"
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
                  1. Initialization &amp; Configuration
                </h2>
                <p className="mt-2 mb-0 text-sm text-oz-muted">
                  Initialize the client with your secret API key from the OriginZero console or environment variables.
                </p>
                <pre className="mt-4 mb-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
{`import { OriginZeroClient } from "@originzero/sdk";

export const oz = new OriginZeroClient({
  apiKey: process.env.ORIGINZERO_API_KEY!,
  baseUrl: process.env.ORIGINZERO_BASE_URL || "https://originzero.dev",
  timeoutMs: 30000,
});`}
                </pre>
              </div>
            </SectionReveal>

            <SectionReveal delay={0.06}>
              <div className="rounded-none border border-oz-line bg-oz-white p-6 md:p-8">
                <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                  2. Governed Knowledge Space Queries
                </h2>
                <p className="mt-2 mb-0 text-sm text-oz-muted">
                  Execute hybrid searches across governed spaces with automatic BM25 + dense vector ranking.
                </p>
                <pre className="mt-4 mb-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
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
            </SectionReveal>

            <SectionReveal delay={0.12}>
              <div className="rounded-none border border-oz-line bg-oz-white p-6 md:p-8">
                <h2 className="m-0 text-xl font-semibold tracking-tight text-oz-ink">
                  3. Grounded Assistant Chat with Abstention
                </h2>
                <p className="mt-2 mb-0 text-sm text-oz-muted">
                  Generate answers backed by verified evidence citations with automatic abstention if evidence is missing.
                </p>
                <pre className="mt-4 mb-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-5 font-mono text-xs leading-relaxed text-oz-stone">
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
            </SectionReveal>
          </div>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
