import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { PricingCards } from '@/src/components/pricing/pricing-cards';
import { pricingNote } from '@/src/config/pricing';
import { Faq } from '@/src/components/sections/faq';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { ArrowRight, Zap } from 'lucide-react';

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
      <main className="flex-1">
        <section className="container-page py-20 sm:py-28">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-mono text-muted-foreground mb-6 shadow-subtle">
              <Zap className="h-3.5 w-3.5 text-brand-accent" />
              <span>Transparent Developer Pricing</span>
            </div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-5xl lg:text-6xl text-foreground">
              Predictable pricing for intelligent web retrieval.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
              {pricingNote}
            </p>
          </div>

          <div className="mt-16">
            <PricingCards onSelectTier={handleSelectTier} />
          </div>

          <div className="mx-auto mt-20 max-w-4xl rounded-2xl border border-border bg-card p-8 sm:p-10 shadow-soft">
            <h2 className="font-display text-xl font-semibold text-foreground">Usage Limits & Overages</h2>
            <div className="mt-6 grid gap-6 sm:grid-cols-3">
              <div className="rounded-xl border border-emerald-200/80 bg-secondary/70 p-5">
                <div className="font-mono text-xs font-medium text-emerald-700">L1 Fast & Cache</div>
                <div className="mt-2 text-lg font-semibold tabular-nums text-foreground">$0.0001 / req</div>
                <p className="mt-2 text-xs text-muted-foreground">Lightning-fast edge retrieval and GHOST cache lookups.</p>
              </div>
              <div className="rounded-xl border border-sky-200/80 bg-secondary/70 p-5">
                <div className="font-mono text-xs font-medium text-sky-700">L2 Lite HTTP</div>
                <div className="mt-2 text-lg font-semibold tabular-nums text-foreground">$0.0005 / req</div>
                <p className="mt-2 text-xs text-muted-foreground">Resilient HTML extraction with readability and anti-bot bypass.</p>
              </div>
              <div className="rounded-xl border border-amber-200/80 bg-secondary/70 p-5">
                <div className="font-mono text-xs font-medium text-amber-700">L3 Live Browser</div>
                <div className="mt-2 text-lg font-semibold tabular-nums text-foreground">$0.0050 / req</div>
                <p className="mt-2 text-xs text-muted-foreground">Managed headless browser render for heavy client-side JavaScript.</p>
              </div>
            </div>
          </div>
        </section>

        <Faq />

        <section className="container-page pb-20 sm:pb-28">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-2xl border border-border bg-card p-10 text-center shadow-float">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 size-72 rounded-full bg-brand-accent/8 blur-3xl"
            />
            <div className="relative">
              <h2 className="font-display text-2xl font-semibold text-foreground">Need custom infrastructure?</h2>
              <p className="mt-3 text-sm text-muted-foreground max-w-xl mx-auto">
                Deploy OriginZero inside your VPC with dedicated Cloud SQL instances, custom SLAs, and high-concurrency browser worker pools.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-4">
                <Button onClick={() => navigate('/register')} size="lg" className="rounded-full">
                  Get Started Now <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
                <a
                  href="mailto:engineering@originzero.dev"
                  className="inline-flex h-11 items-center rounded-full border border-border bg-card px-6 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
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
