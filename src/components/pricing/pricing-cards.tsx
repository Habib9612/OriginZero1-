import { useState } from 'react';
import { Check } from 'lucide-react';
import { buttonVariants } from '@/src/components/ui/button';
import { pricingTiers, type PricingTier } from '@/src/config/pricing';
import { cn } from '@/src/lib/utils';

type Billing = 'monthly' | 'annual';

export function PricingCards({ onSelectTier }: { onSelectTier?: (tierName: string) => void }) {
  const [billing, setBilling] = useState<Billing>('monthly');

  const handleAction = (tierName: string) => {
    if (onSelectTier) {
      onSelectTier(tierName);
      return;
    }
    const section = document.getElementById('access');
    section?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div>
      {/* Billing Segmented Toggle */}
      <div className="flex justify-center">
        <div
          role="group"
          aria-label="Billing interval"
          className="inline-flex items-center gap-1 rounded-full border border-[#EAEAEA] bg-[#FFFFFF] p-1"
        >
          <button
            type="button"
            onClick={() => setBilling('monthly')}
            className={cn(
              'rounded-full px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'monthly'
                ? 'bg-[#111111] text-[#FFFFFF]'
                : 'text-[#6B7280] hover:text-[#111111]'
            )}
          >
            Pay-as-you-go
          </button>
          <button
            type="button"
            onClick={() => setBilling('annual')}
            className={cn(
              'rounded-full px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'annual'
                ? 'bg-[#111111] text-[#FFFFFF]'
                : 'text-[#6B7280] hover:text-[#111111]'
            )}
          >
            Annual Commit · Save 25%
          </button>
        </div>
      </div>

      {/* 3-Column Tier Grid */}
      <div className="mt-10 grid gap-5 lg:grid-cols-3 lg:items-stretch">
        {pricingTiers.map((tier) => (
          <PricingCard
            key={tier.id}
            tier={tier}
            billing={billing}
            onSelect={() => handleAction(tier.name)}
          />
        ))}
      </div>
    </div>
  );
}

function PricingCard({
  tier,
  billing,
  onSelect,
}: {
  tier: PricingTier;
  billing: Billing;
  onSelect: () => void;
}) {
  const featured = Boolean(tier.highlighted);
  const price = billing === 'annual' ? tier.annualPrice : tier.monthlyPrice;

  return (
    <article
      className={cn(
        'relative flex flex-col justify-between rounded-2xl bg-[#FFFFFF] p-8 text-[#111111]',
        featured
          ? 'border-2 border-[#111111]'
          : 'border border-[#EAEAEA]'
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-lg font-semibold text-[#111111]">{tier.name}</h3>
          {featured && (
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#111111]">
              Recommended
            </span>
          )}
        </div>

        <p className="mt-2 text-sm leading-relaxed text-[#6B7280]">
          {tier.tagline}
        </p>

        <div className="mt-7 flex items-baseline gap-2">
          <span className="font-display text-4xl font-semibold tracking-[-0.04em] tabular-nums text-[#111111] sm:text-5xl">
            {price}
          </span>
        </div>
        <p className="mt-1.5 font-mono text-xs text-[#6B7280]">
          {tier.cadence}
        </p>

        <button
          type="button"
          onClick={onSelect}
          className={cn(
            buttonVariants({ variant: featured ? 'default' : 'outline', size: 'xl' }),
            'mt-7 w-full cursor-pointer'
          )}
        >
          {tier.ctaLabel}
        </button>

        <ul className="mt-8 flex flex-col gap-3 border-t border-[#EAEAEA] pt-7 text-sm text-[#111111]">
          {tier.features.map((feat) => (
            <li key={feat} className="flex items-start gap-2.5">
              <Check className="mt-0.5 size-4 shrink-0 text-[#111111]" aria-hidden="true" />
              <span>{feat}</span>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}
