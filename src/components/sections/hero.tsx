import { ArrowRight, Check } from 'lucide-react';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { buttonVariants } from '@/src/components/ui/button';
import { siteConfig } from '@/src/config/site';
import { heroData } from '@/src/data/home';
import { cn } from '@/src/lib/utils';

export function Hero() {
  const handleJoinWaitlistClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const section = document.getElementById('access');
    if (section) {
      section.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => {
        const emailInput = document.getElementById('access-email') as HTMLInputElement | null;
        emailInput?.focus();
      }, 350);
    }
  };

  return (
    <section className="relative bg-[#FFFFFF] pt-16 pb-20 sm:pt-24 sm:pb-28">
      <div className="container-page flex flex-col items-center text-center">
        <p className="font-mono text-xs font-medium tracking-[0.16em] text-[#6B7280] uppercase">
          {heroData.eyebrow}
        </p>

        <h1 className="mt-5 max-w-4xl font-heading text-[clamp(2.5rem,5.2vw,4.5rem)] leading-[1.03] font-semibold tracking-[-0.04em] text-[#111111] [text-wrap:balance]">
          {heroData.title}
        </h1>

        <p className="mt-6 max-w-2xl text-base leading-relaxed text-pretty text-[#6B7280] sm:text-xl">
          {heroData.description}
        </p>

        <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
          <a
            href={siteConfig.cta.waitlist.href}
            onClick={handleJoinWaitlistClick}
            className={cn(buttonVariants({ size: 'xl' }), 'w-full sm:w-auto')}
          >
            <span>{siteConfig.cta.waitlist.label}</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </a>
          <a
            href={siteConfig.cta.secondary.href}
            className={cn(buttonVariants({ variant: 'outline', size: 'xl' }), 'w-full sm:w-auto')}
          >
            {siteConfig.cta.secondary.label}
          </a>
        </div>

        <ul className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-[#6B7280]">
          {heroData.highlights.map((item) => (
            <li key={item} className="inline-flex items-center gap-2">
              <Check className="size-4 text-[#111111] shrink-0" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Product Preview Frame */}
      <div id="visualizer" className="container-page relative mt-14 scroll-mt-24 sm:mt-18">
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[1.35rem] border border-[#EAEAEA] bg-[#FFFFFF] p-1.5 sm:p-2">
          <InfrastructurePreview />
        </div>
      </div>
    </section>
  );
}
