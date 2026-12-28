import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { PricingCards } from '@/src/components/pricing/pricing-cards';
import { pricingNote } from '@/src/config/pricing';
import { Faq } from '@/src/components/sections/faq';
import { Eyebrow } from '@/src/components/shared/section-heading';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { ArrowRight } from 'lucide-react';

export function PricingPage() {
  const { navigate } = useCustomerAuth();

  const handleSelectTier = (tierName: string) => {
    navigate('/register');
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 bg-white outline-none">
        <section className="relative overflow-hidden border-b border-border bg-grid-architecture text-foreground pt-16 pb-16 sm:pt-20 sm:pb-20">
          <div className="container-page relative">
            <div className="mx-auto max-w-3xl text-center">
              <Eyebrow>Commercial Plans &amp; Metering</Eyebrow>
              <h1 className="mt-5 font-display text-3xl font-bold tracking-tight sm:text-5xl lg:text-6xl text-foreground [text-wrap:balance]">
                Predictable plans for enterprise AI models.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
                {pricingNote}
              </p>
            </div>
          </div>
        </section>

        <section className="container-page py-14 sm:py-16">
          <h2 className="sr-only">Plans &amp; Tiers</h2>
          <PricingCards onSelectTier={handleSelectTier} />

          <div className="mx-auto mt-14 max-w-5xl overflow-hidden rounded-xl border border-border bg-white shadow-subtle">
            <div className="border-b border-border px-6 py-4 sm:px-8">
              <h2 className="font-display text-lg font-semibold text-foreground">Usage Metering &amp; On-Demand Overage Rates</h2>
            </div>
            <div className="grid divide-y divide-border sm:grid-cols-2 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
              <div className="min-w-0 p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">AI model usage</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$2.50 / 1M</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Charged per million tokens across your connected models and assistants.</p>
              </div>
              <div className="min-w-0 p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">Web retrievals</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">from $0.12 / 1k</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Cached reads are nearly free; real-browser reads cost more and run only when needed.</p>
              </div>
              <div className="min-w-0 p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">File storage</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$0.10 / GB</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Tamper-proof storage for your documents and extracted content.</p>
              </div>
              <div className="min-w-0 p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">Knowledge spaces</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$5.00 / space</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Private, access-controlled collections your AI can search.</p>
              </div>
              <div className="min-w-0 p-6 sm:col-span-2 lg:col-span-1">
                <div className="font-mono text-xs font-semibold text-brand-accent">Data connectors</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$10.00 / conn</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Keep Notion, Slack, Drive, and Postgres in sync automatically.</p>
              </div>
            </div>
          </div>
        </section>

        <Faq />

        <section className="container-page pb-20 sm:pb-24">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-2xl border border-border bg-[#F8FAFC] p-6 text-left text-foreground shadow-subtle sm:p-10 sm:text-center">
            <div className="relative">
              <h2 className="font-display text-2xl font-semibold text-foreground">Run OriginZero inside your own infrastructure</h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:mx-auto">
                Run the agent retrieval layer and the model training pipeline inside your private
                cloud or fully offline deployment. Control your encryption keys, custom extraction
                rules, and a 99.99% SLA.
              </p>
              <div className="mt-6 flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-center sm:gap-5">
                <a
                  href="mailto:engineering@originzero.dev"
                  className="inline-flex h-11 w-full max-w-xs items-center justify-center rounded-lg bg-brand-accent px-6 text-xs font-semibold text-white transition-opacity hover:opacity-90 shadow-subtle sm:w-auto"
                >
                  Contact Enterprise Sales
                  <ArrowRight className="ml-1.5 size-4" />
                </a>
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="inline-flex items-center text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline cursor-pointer"
                >
                  Get Started Free
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
