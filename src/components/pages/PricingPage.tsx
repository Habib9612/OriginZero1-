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
    if (tierName === 'Enterprise') {
      navigate('/register');
      return;
    }
    navigate('/register');
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 bg-white outline-none">
        {/* Clean White Pricing Header */}
        <section className="relative overflow-hidden border-b border-border bg-grid-architecture text-foreground pt-16 pb-16 sm:pt-20 sm:pb-20">
          <div className="container-page relative">
            <div className="mx-auto max-w-3xl text-center">
              <Eyebrow>Transparent Developer Pricing</Eyebrow>
              <h1 className="mt-5 font-display text-3xl font-bold tracking-tight sm:text-5xl lg:text-6xl text-foreground [text-wrap:balance]">
                Predictable pricing for intelligent web retrieval.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
                {pricingNote}
              </p>
            </div>
          </div>
        </section>

        {/* Pricing Tiers */}
        <section className="container-page py-14 sm:py-16">
          <h2 className="sr-only">Plans &amp; Tiers</h2>
          <PricingCards onSelectTier={handleSelectTier} />

          <div className="mx-auto mt-14 max-w-4xl overflow-hidden rounded-xl border border-border bg-white shadow-subtle">
            <div className="border-b border-border px-6 py-4 sm:px-8">
              <h2 className="font-display text-lg font-semibold text-foreground">Usage Limits &amp; Overages</h2>
            </div>
            <div className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">L1 Fast &amp; Cache</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$0.0001 / req</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Lightning-fast edge retrieval and GHOST cache lookups.</p>
              </div>
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">L2 Lite HTTP</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$0.0005 / req</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Resilient HTML extraction with readability and anti-bot bypass.</p>
              </div>
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">L3 Live Browser</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$0.0050 / req</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Managed headless browser render for heavy client-side JavaScript.</p>
              </div>
            </div>
          </div>
        </section>

        <Faq />

        <section className="container-page pb-20 sm:pb-24">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-2xl border border-border bg-[#F8FAFC] p-10 text-center text-foreground shadow-subtle">
            <div className="relative">
              <h2 className="font-display text-2xl font-semibold text-foreground">Need custom infrastructure?</h2>
              <p className="mt-3 text-sm text-muted-foreground max-w-xl mx-auto leading-relaxed">
                Deploy OriginZero inside your VPC with dedicated Cloud SQL instances, custom SLAs, and high-concurrency browser worker pools.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3.5">
                <Button onClick={() => navigate('/register')} variant="accent" size="xl">
                  Get Started Now <ArrowRight className="ml-1 size-4" />
                </Button>
                <a
                  href="mailto:engineering@originzero.dev"
                  className="inline-flex h-11 items-center rounded-lg border border-border bg-white px-6 text-xs font-medium text-foreground transition-colors hover:bg-secondary shadow-subtle"
                >
                  Contact Enterprise Sales
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
