import { PricingCards } from '@/src/components/pricing/pricing-cards';
import { SectionHeading } from '@/src/components/shared/section-heading';
import { pricingNote } from '@/src/config/pricing';

export function PricingPreview({ onSelectTier }: { onSelectTier?: (tierName: string) => void }) {
  return (
    <section id="pricing" className="scroll-mt-20 border-t border-border py-20 sm:py-28">
      <div className="container-page">
        <SectionHeading
          eyebrow="Pricing"
          title="Pay only for the execution tier each page requires."
          description="Transparent usage rates per 1,000 requests. Avoid full headless Chromium costs on static HTML and syndicated feeds."
        />
        <div className="mt-12">
          <PricingCards onSelectTier={onSelectTier} />
        </div>
        <p className="mt-10 text-center text-sm text-muted-foreground">
          {pricingNote}
        </p>
      </div>
    </section>
  );
}
