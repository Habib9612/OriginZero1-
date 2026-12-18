import { ArrowRight, Check } from 'lucide-react';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { buttonVariants } from '@/src/components/ui/button';
import { Eyebrow } from '@/src/components/shared/section-heading';
import { siteConfig } from '@/src/config/site';
import { heroData } from '@/src/data/home';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { cn } from '@/src/lib/utils';

export function Hero() {
  const { navigate } = useCustomerAuth();
  const titleParts = heroData.title.split(' for ');

  return (
    <section className="relative overflow-hidden bg-grid-architecture text-foreground pt-14 pb-20 sm:pt-22 sm:pb-28 border-b border-border">
      {/* Subtle architectural coordinate hairlines on pure white */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 640"
        fill="none"
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[1200px] max-w-none opacity-80"
      >
        <line x1="600" y1="0" x2="600" y2="640" stroke="url(#ozAxisLight)" strokeDasharray="2 6" />
        <circle cx="600" cy="140" r="220" stroke="url(#ozRingLight)" strokeDasharray="3 6" />
        <circle cx="600" cy="140" r="380" stroke="url(#ozRingLight)" />
        <circle cx="600" cy="140" r="540" stroke="url(#ozRingLight)" strokeOpacity="0.45" />
        <defs>
          <linearGradient id="ozRingLight" x1="600" y1="-80" x2="600" y2="580" gradientUnits="userSpaceOnUse">
            <stop stopColor="#CBD5E1" stopOpacity="0.7" />
            <stop offset="1" stopColor="#CBD5E1" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="ozAxisLight" x1="600" y1="0" x2="600" y2="640" gradientUnits="userSpaceOnUse">
            <stop stopColor="#4F46E5" stopOpacity="0.18" />
            <stop offset="1" stopColor="#4F46E5" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>

      <div className="container-page relative flex flex-col items-center text-center">
        <Eyebrow>{heroData.eyebrow}</Eyebrow>

        <h1 className="mt-6 max-w-4xl font-display text-[clamp(2.55rem,5.4vw,4.65rem)] leading-[1.03] font-bold tracking-tight text-foreground [text-wrap:balance]">
          {titleParts.length === 2 ? (
            <>
              {titleParts[0]}{' '}
              <span className="text-brand-accent">
                for {titleParts[1]}
              </span>
            </>
          ) : (
            heroData.title
          )}
        </h1>

        <p className="mt-6 max-w-2xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-[1.2rem]">
          {heroData.description}
        </p>

        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <a
            href={siteConfig.cta.waitlist.href}
            className={cn(
              buttonVariants({ size: 'xl', variant: 'accent' }),
              'w-full sm:w-auto group font-semibold'
            )}
          >
            <span>{siteConfig.cta.waitlist.label}</span>
            <ArrowRight className="size-4 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
          </a>
          <a
            href={siteConfig.cta.secondary.href}
            onClick={(e) => {
              e.preventDefault();
              navigate(siteConfig.cta.secondary.href);
            }}
            className={cn(buttonVariants({ variant: 'outline', size: 'xl' }), 'w-full sm:w-auto bg-white')}
          >
            {siteConfig.cta.secondary.label}
          </a>
        </div>

        <ul className="mt-10 grid grid-cols-1 gap-x-8 gap-y-2.5 text-left text-xs sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center lg:justify-center sm:text-sm text-muted-foreground">
          {heroData.highlights.map((item) => (
            <li key={item} className="inline-flex items-center gap-2">
              <Check className="size-3.5 text-brand-accent shrink-0" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Live Multi-Tier Pipeline Console Preview */}
      <div id="visualizer" className="container-page relative mt-12 scroll-mt-24 sm:mt-16">
        <div className="mx-auto max-w-5xl rounded-2xl border border-border bg-white p-2 shadow-float">
          <InfrastructurePreview />
        </div>
      </div>
    </section>
  );
}
