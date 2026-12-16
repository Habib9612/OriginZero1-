import { ArrowRight, Check, Terminal } from 'lucide-react';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { buttonVariants } from '@/src/components/ui/button';
import { siteConfig } from '@/src/config/site';
import { heroData } from '@/src/data/home';
import { cn } from '@/src/lib/utils';

export function Hero() {
  return (
    <section className="relative overflow-hidden pt-12 pb-20 sm:pt-20 sm:pb-28">
      {/* Subtle architectural gradient glow */}
      <div
        className="pointer-events-none absolute inset-x-0 -top-40 -z-10 transform-gpu overflow-hidden blur-3xl sm:-top-80"
        aria-hidden="true"
      >
        <div
          className="relative left-[calc(50%-11rem)] aspect-[1155/678] w-[36.125rem] -translate-x-1/2 rotate-[30deg] bg-gradient-to-tr from-brand-accent/18 via-indigo-500/8 to-sky-500/12 opacity-65 sm:left-[calc(50%-30rem)] sm:w-[72.1875rem]"
        />
      </div>

      <div className="container-page flex flex-col items-center text-center">
        {/* Quiet Kicker */}
        <div className="inline-flex items-center gap-2 text-xs font-mono font-medium tracking-[0.12em] text-brand-accent uppercase">
          <Terminal className="size-3.5" aria-hidden="true" />
          <span>{heroData.eyebrow}</span>
        </div>

        <h1 className="mt-5 max-w-4xl font-display text-[clamp(2.5rem,5.2vw,4.5rem)] leading-[1.04] font-bold tracking-tight text-foreground [text-wrap:balance]">
          {heroData.title}
        </h1>

        <p className="mt-6 max-w-2xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-xl">
          {heroData.description}
        </p>

        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3.5 sm:w-auto sm:flex-row">
          <a
            href={siteConfig.cta.waitlist.href}
            className={cn(buttonVariants({ size: 'xl', variant: 'default' }), 'w-full sm:w-auto shadow-sm group')}
          >
            <span>{siteConfig.cta.waitlist.label}</span>
            <ArrowRight className="size-4 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
          </a>
          <a
            href={siteConfig.cta.secondary.href}
            className={cn(buttonVariants({ variant: 'outline', size: 'xl' }), 'w-full sm:w-auto')}
          >
            {siteConfig.cta.secondary.label}
          </a>
        </div>

        <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-2.5 text-xs sm:text-sm text-muted-foreground">
          {heroData.highlights.map((item) => (
            <li key={item} className="inline-flex items-center gap-2">
              <Check className="size-4 text-brand-accent shrink-0" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Product Preview Frame */}
      <div id="visualizer" className="container-page relative mt-12 scroll-mt-24 sm:mt-16">
        <div className="relative mx-auto max-w-5xl overflow-hidden rounded-2xl border border-border bg-card p-1.5 sm:p-2 shadow-float ring-1 ring-slate-900/[0.04]">
          <InfrastructurePreview />
        </div>
      </div>
    </section>
  );
}
