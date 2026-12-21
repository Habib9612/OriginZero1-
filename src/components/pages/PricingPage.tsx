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
            <div className="grid divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">Inference Tokens</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$2.50 / 1M</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Metered across BYOM and grounded assistant prompts.</p>
              </div>
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">Vault Storage</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$0.10 / GB</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Immutable content-addressed artifact preservation &amp; OCR.</p>
              </div>
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">Knowledge Spaces</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$5.00 / space</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Zero-trust governed spaces with RBAC &amp; PII redaction.</p>
              </div>
              <div className="p-6">
                <div className="font-mono text-xs font-semibold text-brand-accent">Data Connectors</div>
                <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-foreground">$10.00 / conn</div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Continuous sync across Notion, Slack, Drive, and Postgres.</p>
              </div>
            </div>
          </div>
        </section>

        <Faq />

        <section className="container-page pb-20 sm:pb-24">
          <div className="relative mx-auto max-w-4xl overflow-hidden rounded-2xl border border-border bg-[#F8FAFC] p-10 text-center text-foreground shadow-subtle">
            <div className="relative">
              <h2 className="font-display text-2xl font-semibold text-foreground">Need enterprise air-gapped deployment?</h2>
              <p className="mt-3 text-sm text-muted-foreground max-w-xl mx-auto leading-relaxed">
                Deploy OriginZero inside your dedicated VPC or on-premise Docker fleet with Bring-Your-Own-Key encryption, custom extractors, and 99.99% SLAs.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3.5">
                <Button onClick={() => navigate('/register')} variant="accent" size="xl">
                  Get Started Free <ArrowRight className="ml-1 size-4" />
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
