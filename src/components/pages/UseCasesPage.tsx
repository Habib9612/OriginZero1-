import { ArrowRight, Bot, Cpu, Database, FileText, Search, ShieldCheck } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function UseCasesPage() {
  const { navigate, authenticated } = useCustomerAuth();

  const CASES = [
    {
      title: 'Enterprise RAG & Internal Search',
      subtitle: 'Connect fragmented internal silos into a governed knowledge assistant',
      icon: Search,
      problem: 'Employees waste hours searching across Notion specs, Google Drive PDFs, Slack threads, and Postgres tables without reliable source citations.',
      solution: 'OriginZero continuously syncs all internal repositories into governed Knowledge Spaces. Employees query via hybrid search (BM25 + Semantic Embeddings) and receive answers with precise footnote citations.',
      stats: '84% faster information retrieval · 0 unverified citations',
    },
    {
      title: 'Autonomous Research Agents',
      subtitle: 'High-speed web intelligence and real-time temporal monitoring',
      icon: Bot,
      problem: 'AI agents navigating the web face rate limits, broken headless browser scripts, stale HTML caches, and silent content drift.',
      solution: 'Use OriginZero’s unified REST API and MCP server. Agents read through cache and direct HTTP first, falling back to a backup extraction pass and a real browser (headless Chromium) only when necessary.',
      stats: '92% reduction in browser sandbox compute costs',
    },
    {
      title: 'Domain Model Fine-Tuning',
      subtitle: 'Synthetic dataset intelligence and evaluation benchmarking',
      icon: Cpu,
      problem: 'Fine-tuning proprietary models requires thousands of cleaned, domain-grounded Q&A pairs, which are expensive and slow to produce manually.',
      solution: 'OriginZero Training Studio generates synthetic reasoning pairs directly from private Knowledge Spaces, filters out low-quality outputs via LLM-as-a-judge, and exports standardized JSONL datasets.',
      stats: '10,000+ synthetic Q&A pairs generated in minutes',
    },
    {
      title: 'Compliance & Audit Assurance',
      subtitle: 'Tamper-evident document vault with cryptographic proof of provenance',
      icon: ShieldCheck,
      problem: 'Regulated industries (finance, healthcare, legal) require verifiable evidence lineage and cannot permit training on sensitive PII.',
      solution: 'Every artifact is preserved immutably with SHA-256 hashes. Automatic PII redaction scrubs personal identifiers, and strict training consent flags prevent unapproved model training.',
      stats: '100% cryptographic auditability across all evidence',
    },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <span className="text-[#101116] font-medium">Resources</span>
            <span>/</span>
            <span className="text-blue-600 font-medium">Enterprise Use Cases</span>
          </div>

          <div className="mt-8 max-w-[800px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Solutions & Deployments
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              Built for real production workloads.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              How leading engineering organizations use OriginZero to power internal search, autonomous agent fleets, model fine-tuning, and compliant intelligence workflows.
            </p>
          </div>

          <div className="mt-16 grid gap-8 md:grid-cols-2">
            {CASES.map((c) => {
              const Icon = c.icon;
              return (
                <div key={c.title} className="flex flex-col justify-between rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
                  <div>
                    <div className="flex size-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                      <Icon className="size-6" />
                    </div>
                    <h3 className="mt-5 text-xl font-bold text-[#101116]">{c.title}</h3>
                    <p className="mt-1 text-xs font-medium text-[#56585D]">{c.subtitle}</p>

                    <div className="mt-6 space-y-4 border-t border-[#101116]/8 pt-5">
                      <div>
                        <span className="text-xs font-semibold text-red-700 uppercase tracking-wider">Challenge</span>
                        <p className="mt-1 text-xs leading-relaxed text-[#56585D]">{c.problem}</p>
                      </div>
                      <div>
                        <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">OriginZero Solution</span>
                        <p className="mt-1 text-xs leading-relaxed text-[#56585D]">{c.solution}</p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-8 border-t border-[#101116]/8 pt-5">
                    <p className="font-mono text-xs font-semibold text-[#101116]">{c.stats}</p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-16 rounded-2xl border border-[#101116]/10 bg-[#161618] p-8 sm:p-12 text-white">
            <h2 className="text-2xl font-bold">Ready to deploy OriginZero for your enterprise?</h2>
            <p className="mt-3 text-sm text-[#A4A4A5] max-w-[60ch]">
              Get started with our free pilot or talk to engineering for private cloud peering, fully offline on-premise Docker bundles, and custom SLAs.
            </p>
            <div className="mt-6 flex flex-wrap gap-4">
              <a
                href={authenticated ? '/console' : '/register'}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(authenticated ? '/console' : '/register');
                }}
                className="inline-flex h-10 items-center justify-center rounded-lg bg-white px-5 text-xs font-semibold text-[#101116] hover:bg-neutral-100"
              >
                {authenticated ? 'Open Console' : 'Start Free Pilot'}
              </a>
              <a
                href="/pricing"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/pricing');
                }}
                className="inline-flex h-10 items-center justify-center rounded-lg border border-white/20 bg-transparent px-5 text-xs font-semibold text-white hover:border-white/50"
              >
                View Plans & Quotas
              </a>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
