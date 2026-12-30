import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { PricingCards } from '@/src/components/pricing/pricing-cards';
import { pricingNote } from '@/src/config/pricing';
import { Faq } from '@/src/components/sections/faq';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { ArrowRight } from 'lucide-react';
import { PageHero, PageSection, SectionReveal } from '@/src/components/shared/page';

export function PricingPage() {
  const { navigate } = useCustomerAuth();

  const handleSelectTier = (_tierName: string) => {
    navigate('/register');
  };

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 bg-oz-white outline-none">
        <PageHero
          eyebrow="COMMERCIAL PLANS & METERING"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Pricing' },
          ]}
          title="Predictable plans for enterprise AI models."
          subline={pricingNote}
        />

        <PageSection tone="white">
          <h2 className="sr-only">Plans &amp; Tiers</h2>
          <SectionReveal>
            <PricingCards onSelectTier={handleSelectTier} />
          </SectionReveal>

          <SectionReveal delay={0.08} className="mt-14">
            <div className="mx-auto max-w-[1552px] overflow-hidden border border-oz-line bg-oz-white">
              <div className="border-b border-oz-line bg-oz-stone px-6 py-4 sm:px-8">
                <h2 className="m-0 text-lg font-semibold tracking-tight text-oz-ink">
                  Usage Metering &amp; On-Demand Overage Rates
                </h2>
              </div>
              <div className="grid divide-y divide-oz-line sm:grid-cols-2 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
                <div className="min-w-0 p-6">
                  <div className="font-mono text-xs font-semibold text-oz-indigo">AI model usage</div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-oz-ink">$2.50 / 1M</div>
                  <p className="mt-2 mb-0 text-xs leading-relaxed text-oz-muted">Charged per million tokens across your connected models and assistants.</p>
                </div>
                <div className="min-w-0 p-6">
                  <div className="font-mono text-xs font-semibold text-oz-indigo">Web retrievals</div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-oz-ink">from $0.12 / 1k</div>
                  <p className="mt-2 mb-0 text-xs leading-relaxed text-oz-muted">Cached reads are nearly free; real-browser reads cost more and run only when needed.</p>
                </div>
                <div className="min-w-0 p-6">
                  <div className="font-mono text-xs font-semibold text-oz-indigo">File storage</div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-oz-ink">$0.10 / GB</div>
                  <p className="mt-2 mb-0 text-xs leading-relaxed text-oz-muted">Tamper-proof storage for your documents and extracted content.</p>
                </div>
                <div className="min-w-0 p-6">
                  <div className="font-mono text-xs font-semibold text-oz-indigo">Knowledge spaces</div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-oz-ink">$5.00 / space</div>
                  <p className="mt-2 mb-0 text-xs leading-relaxed text-oz-muted">Private, access-controlled collections your AI can search.</p>
                </div>
                <div className="min-w-0 p-6 sm:col-span-2 lg:col-span-1">
                  <div className="font-mono text-xs font-semibold text-oz-indigo">Data connectors</div>
                  <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-oz-ink">$10.00 / conn</div>
                  <p className="mt-2 mb-0 text-xs leading-relaxed text-oz-muted">Keep Notion, Slack, Drive, and Postgres in sync automatically.</p>
                </div>
              </div>
            </div>
          </SectionReveal>
        </PageSection>

        <Faq />

        <PageSection tone="stone">
          <SectionReveal>
            <div className="border border-oz-ink bg-oz-ink p-8 text-oz-white md:p-12">
              <div className="max-w-2xl">
                <p className="m-0 mb-3 text-xs font-semibold tracking-[0.14em] uppercase text-oz-lime">
                  Private Infrastructure
                </p>
                <h2 className="m-0 text-[clamp(1.65rem,3vw,2.35rem)] font-semibold tracking-[-0.03em] text-oz-white [text-wrap:balance]">
                  Run OriginZero inside your own infrastructure
                </h2>
                <p className="mt-3 mb-0 text-sm leading-relaxed text-oz-inverse-muted md:text-base">
                  Run the agent retrieval layer and the model training pipeline inside your private
                  cloud or fully offline deployment. Control your encryption keys, custom extraction
                  rules, and a 99.99% SLA.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-4">
                  <a
                    href="mailto:engineering@originzero.dev"
                    className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-none border border-oz-lime bg-oz-lime px-6 text-sm font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-white hover:bg-oz-white"
                  >
                    <span>Contact Enterprise Sales</span>
                    <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={() => navigate('/register')}
                    className="inline-flex min-h-11 cursor-pointer items-center border border-oz-white/30 px-5 text-sm font-semibold text-oz-white transition-colors duration-150 hover:border-oz-white hover:bg-oz-white/10"
                  >
                    Get Started Free
                  </button>
                </div>
              </div>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
