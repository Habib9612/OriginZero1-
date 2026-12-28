import { useState } from 'react';
import { Check } from 'lucide-react';
import { buttonVariants } from '@/src/components/ui/button';
import { pricingTiers, type PricingTier } from '@/src/config/pricing';
import { cn } from '@/src/lib/utils';

type Billing = 'monthly' | 'annual';

export function PricingCards({ onSelectTier }: { onSelectTier?: (tierName: string) => void }) {
  const [billing, setBilling] = useState<Billing>('annual');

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
      {/* Billing Interval Segmented Control */}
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
            Monthly Billing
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
            Annual Billing · Save up to 20%
          </button>
        </div>
      </div>

      {/* 5-Column Responsive Tier Grid */}
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-5 lg:items-stretch">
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
        'relative flex flex-col justify-between rounded-xl p-6 bg-white text-foreground transition-all',
        featured
          ? 'border-2 border-brand-accent ring-1 ring-brand-accent/20 shadow-md'
          : 'border border-border shadow-subtle hover:border-border/80'
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-1">
          <h3 className="text-base font-bold text-foreground">
            {tier.name}
          </h3>
          {featured && (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-brand-accent">
              Popular
            </span>
          )}
        </div>

        <p className="mt-2 text-xs leading-relaxed text-muted-foreground line-clamp-3">
          {tier.tagline}
        </p>

        <div className="mt-5 flex items-baseline gap-1">
          <span className="font-display text-3xl font-bold tracking-tight tabular-nums text-foreground">
            {price}
          </span>
          {price !== '$0' && price !== 'Custom' && (
            <span className="text-xs text-muted-foreground">/mo</span>
          )}
        </div>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">
          {tier.cadence}
        </p>

        <button
          type="button"
          onClick={onSelect}
          className={cn(
            buttonVariants({ variant: featured ? 'accent' : 'outline', size: 'lg' }),
            'mt-6 w-full text-xs font-semibold cursor-pointer'
          )}
        >
          {tier.ctaLabel}
        </button>

        <div className="mt-6 border-t border-border pt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-foreground">
            Included Limits
          </p>
          <dl className="mt-2 space-y-1.5 text-xs text-muted-foreground">
            <div className="flex justify-between gap-2">
              <dt>Retrievals:</dt>
              <dd className="font-medium text-foreground tabular-nums">{tier.specs.monthlyRequests}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Tokens:</dt>
              <dd className="font-medium text-foreground tabular-nums">{tier.specs.monthlyTokens}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Storage:</dt>
              <dd className="font-medium text-foreground">{tier.specs.vaultStorage}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Spaces:</dt>
              <dd className="font-medium text-foreground">{tier.specs.spaces}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Connectors:</dt>
              <dd className="font-medium text-foreground">{tier.specs.connectors}</dd>
            </div>
          </dl>
        </div>

        <ul className="mt-6 flex flex-col gap-2 border-t border-border pt-4 text-xs text-foreground">
          {tier.features.map((feat) => (
            <li key={feat} className="flex items-start gap-2">
              <Check
                className="mt-0.5 size-3.5 shrink-0 text-brand-accent"
                aria-hidden="true"
              />
              <span className="leading-tight">{feat}</span>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}
