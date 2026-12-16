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
          className="inline-flex items-center gap-1 rounded-full border border-border bg-card p-1 shadow-subtle"
        >
          <button
            type="button"
            onClick={() => setBilling('monthly')}
            className={cn(
              'rounded-full px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'monthly'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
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
                ? 'bg-primary text-primary-foreground shadow-xs'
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
        'relative flex flex-col justify-between rounded-2xl bg-card p-8 text-foreground transition-shadow',
        featured
          ? 'border-2 border-brand-accent/70 shadow-float ring-1 ring-brand-accent/15'
          : 'border border-border shadow-subtle hover:shadow-soft'
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-lg font-semibold text-foreground">{tier.name}</h3>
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
            buttonVariants({ variant: featured ? 'default' : 'outline', size: 'xl' }),
            featured && 'bg-brand-accent text-white hover:bg-brand-accent/90',
            'mt-7 w-full cursor-pointer'
          )}
        >
          {tier.ctaLabel}
        </button>

        <ul className="mt-8 flex flex-col gap-3 border-t border-border pt-7 text-sm text-foreground">
          {tier.features.map((feat) => (
            <li key={feat} className="flex items-start gap-2.5">
              <Check
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  featured ? 'text-brand-accent' : 'text-emerald-600'
                )}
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
