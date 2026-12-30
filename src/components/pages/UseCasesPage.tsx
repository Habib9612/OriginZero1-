import { Bot, Cpu, Search, ShieldCheck } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  BentoGrid,
  BentoItem,
  FeatureCard,
  PageHero,
  PageSection,
  SectionReveal,
} from '@/src/components/shared/page';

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
      span: 'wide' as const,
    },
    {
      title: 'Autonomous Research Agents',
      subtitle: 'High-speed web intelligence and real-time temporal monitoring',
      icon: Bot,
      problem: 'AI agents navigating the web face rate limits, broken headless browser scripts, stale HTML caches, and silent content drift.',
      solution: 'Use OriginZero’s unified REST API and MCP server. Agents read through cache and direct HTTP first, falling back to a backup extraction pass and a real browser (headless Chromium) only when necessary.',
      stats: '92% reduction in browser sandbox compute costs',
      span: 'narrow' as const,
    },
    {
      title: 'Domain Model Fine-Tuning',
      subtitle: 'Synthetic dataset intelligence and evaluation benchmarking',
      icon: Cpu,
      problem: 'Fine-tuning proprietary models requires thousands of cleaned, domain-grounded Q&A pairs, which are expensive and slow to produce manually.',
      solution: 'OriginZero Training Studio generates synthetic reasoning pairs directly from private Knowledge Spaces, filters out low-quality outputs via LLM-as-a-judge, and exports standardized JSONL datasets.',
      stats: '10,000+ synthetic Q&A pairs generated in minutes',
      span: 'narrow' as const,
    },
    {
      title: 'Compliance & Audit Assurance',
      subtitle: 'Tamper-evident document vault with cryptographic proof of provenance',
      icon: ShieldCheck,
      problem: 'Regulated industries (finance, healthcare, legal) require verifiable evidence lineage and cannot permit training on sensitive PII.',
      solution: 'Every artifact is preserved immutably with SHA-256 hashes. Automatic PII redaction scrubs personal identifiers, and strict training consent flags prevent unapproved model training.',
      stats: '100% cryptographic auditability across all evidence',
      span: 'wide' as const,
    },
  ];

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="SOLUTIONS & DEPLOYMENTS"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Resources' },
            { label: 'Enterprise Use Cases' },
          ]}
          title="Built for real production workloads."
          subline="How leading engineering organizations use OriginZero to power internal search, autonomous agent fleets, model fine-tuning, and compliant intelligence workflows."
        />

        <PageSection tone="white" eyebrow="Production Scenarios" title="Four architectures deployed today.">
          <BentoGrid>
            {CASES.map((c, idx) => (
              <BentoItem key={c.title} span={c.span}>
                <SectionReveal delay={idx * 0.06} className="h-full">
                  <FeatureCard
                    icon={c.icon}
                    eyebrow={c.subtitle}
                    title={c.title}
                    meta={c.stats}
                  >
                    <div className="space-y-4 border-t border-oz-line/70 pt-4">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-oz-indigo">
                          Challenge
                        </span>
                        <p className="mt-1 mb-0 text-xs leading-relaxed text-oz-muted">{c.problem}</p>
                      </div>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-success">
                          OriginZero Solution
                        </span>
                        <p className="mt-1 mb-0 text-xs leading-relaxed text-oz-muted">{c.solution}</p>
                      </div>
                    </div>
                  </FeatureCard>
                </SectionReveal>
              </BentoItem>
            ))}
          </BentoGrid>
        </PageSection>

        <PageSection tone="stone">
          <SectionReveal>
            <div className="border border-oz-ink bg-oz-ink p-8 text-oz-white md:p-12">
              <h2 className="m-0 text-2xl font-semibold tracking-tight md:text-3xl">
                Ready to deploy OriginZero for your enterprise?
              </h2>
              <p className="mt-3 mb-0 max-w-[60ch] text-sm leading-relaxed text-oz-inverse-muted md:text-base">
                Get started with our free pilot or talk to engineering for private cloud peering, fully offline on-premise Docker bundles, and custom SLAs.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a
                  href={authenticated ? '/console' : '/register'}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(authenticated ? '/console' : '/register');
                  }}
                  className="inline-flex min-h-11 items-center justify-center rounded-none border border-oz-lime bg-oz-lime px-5 text-sm font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-white hover:bg-oz-white"
                >
                  {authenticated ? 'Open Console' : 'Start Free Pilot'}
                </a>
                <a
                  href="/pricing"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/pricing');
                  }}
                  className="inline-flex min-h-11 items-center justify-center rounded-none border border-oz-white/30 bg-transparent px-5 text-sm font-semibold text-oz-white transition-colors duration-150 hover:border-oz-white hover:bg-oz-white/10"
                >
                  View Plans &amp; Quotas
                </a>
              </div>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
