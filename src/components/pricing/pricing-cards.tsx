import { useState } from 'react';
import { Check } from 'lucide-react';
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
          className="inline-flex flex-wrap items-center gap-1 rounded-none border border-oz-line bg-oz-stone p-1"
        >
          <button
            type="button"
            aria-pressed={billing === 'monthly'}
            onClick={() => setBilling('monthly')}
            className={cn(
              'min-h-10 rounded-none px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'monthly'
                ? 'bg-oz-ink text-oz-white'
                : 'text-oz-ink hover:bg-oz-violet-soft'
            )}
          >
            Monthly Billing
          </button>
          <button
            type="button"
            aria-pressed={billing === 'annual'}
            onClick={() => setBilling('annual')}
            className={cn(
              'min-h-10 rounded-none px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              billing === 'annual'
                ? 'bg-oz-ink text-oz-white'
                : 'text-oz-ink hover:bg-oz-violet-soft'
            )}
          >
            Annual Billing · Save up to 20%
          </button>
        </div>
      </div>

      {/* 5-Column Responsive Tier Grid */}
      <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-stretch">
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
        'relative flex flex-col justify-between rounded-none border p-6 text-oz-ink transition-[transform,border-color,box-shadow] duration-150 ease-out hover:-translate-y-0.5 motion-reduce:hover:translate-y-0',
        featured
          ? 'border-oz-indigo bg-oz-stone shadow-[0_14px_30px_-24px_rgba(75,4,211,0.35)]'
          : 'border-oz-line bg-oz-white hover:border-oz-indigo'
      )}
    >
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="m-0 text-base font-semibold tracking-tight text-oz-ink">
            {tier.name}
          </h3>
          {featured && (
            <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-oz-indigo">
              Popular
            </span>
          )}
        </div>

        <p className="mt-2 mb-0 text-xs leading-relaxed text-oz-muted line-clamp-3">
          {tier.tagline}
        </p>

        <div className="mt-5 flex items-baseline gap-1">
          <span className="text-3xl font-semibold tracking-[-0.03em] tabular-nums text-oz-ink">
            {price}
          </span>
          {price !== '$0' && price !== 'Custom' && (
            <span className="text-xs text-oz-muted">/mo</span>
          )}
        </div>
        <p className="mt-1 mb-0 font-mono text-[11px] text-oz-muted">
          {tier.cadence}
        </p>

        <button
          type="button"
          onClick={onSelect}
          className={cn(
            'mt-6 inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-none border px-4 text-xs font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-oz-indigo',
            featured
              ? 'border-oz-indigo bg-oz-indigo text-oz-white hover:border-oz-ink hover:bg-oz-ink'
              : 'border-oz-ink bg-oz-white text-oz-ink hover:bg-oz-ink hover:text-oz-white'
          )}
        >
          {tier.ctaLabel}
        </button>

        <div className="mt-6 border-t border-oz-line pt-4">
          <p className="m-0 text-[11px] font-semibold uppercase tracking-[0.1em] text-oz-ink">
            Included Limits
          </p>
          <dl className="mt-2.5 mb-0 space-y-1.5 text-xs text-oz-muted">
            <div className="flex justify-between gap-2">
              <dt>Retrievals:</dt>
              <dd className="m-0 font-medium text-oz-ink tabular-nums">{tier.specs.monthlyRequests}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Tokens:</dt>
              <dd className="m-0 font-medium text-oz-ink tabular-nums">{tier.specs.monthlyTokens}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Storage:</dt>
              <dd className="m-0 font-medium text-oz-ink">{tier.specs.vaultStorage}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Spaces:</dt>
              <dd className="m-0 font-medium text-oz-ink">{tier.specs.spaces}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Connectors:</dt>
              <dd className="m-0 font-medium text-oz-ink">{tier.specs.connectors}</dd>
            </div>
          </dl>
        </div>

        <ul className="mt-6 flex flex-col gap-2 border-t border-oz-line pt-4 text-xs text-oz-ink">
          {tier.features.map((feat) => (
            <li key={feat} className="flex items-start gap-2">
              <Check
                className="mt-0.5 size-3.5 shrink-0 text-oz-indigo"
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
