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
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary p-1 shadow-subtle"
        >
          <button
            type="button"
            aria-pressed={billing === 'monthly'}
            onClick={() => setBilling('monthly')}
            className={cn(
              'rounded-md px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'monthly'
                ? 'bg-primary text-primary-foreground shadow-subtle'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            Pay-as-you-go
          </button>
          <button
            type="button"
            aria-pressed={billing === 'annual'}
            onClick={() => setBilling('annual')}
            className={cn(
              'rounded-md px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'annual'
                ? 'bg-primary text-primary-foreground shadow-subtle'
                : 'text-muted-foreground hover:text-foreground'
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
        'card-interactive relative flex flex-col justify-between rounded-xl p-8 bg-white text-foreground',
        featured
          ? 'border border-brand-accent ring-1 ring-brand-accent/20 shadow-card'
          : 'border border-border shadow-subtle'
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-lg font-semibold text-foreground">
            {tier.name}
          </h3>
          {featured && (
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-brand-accent">
              Recommended
            </span>
          )}
        </div>

        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {tier.tagline}
        </p>

        <div className="mt-7 flex items-baseline gap-2">
          <span className="font-display text-4xl font-semibold tracking-[-0.04em] tabular-nums text-foreground sm:text-5xl">
            {price}
          </span>
        </div>
        <p className="mt-1.5 font-mono text-xs text-muted-foreground">
          {tier.cadence}
        </p>

        <button
          type="button"
          onClick={onSelect}
          className={cn(
            buttonVariants({ variant: featured ? 'accent' : 'outline', size: 'xl' }),
            'mt-7 w-full cursor-pointer'
          )}
        >
          {tier.ctaLabel}
        </button>

        <ul className="mt-8 flex flex-col gap-3 border-t border-border pt-7 text-sm text-foreground">
          {tier.features.map((feat) => (
            <li key={feat} className="flex items-start gap-2.5">
              <Check
                className="mt-0.5 size-4 shrink-0 text-brand-accent"
                aria-hidden="true"
              />
              <span>{feat}</span>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}
