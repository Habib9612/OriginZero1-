import { ArrowRight } from 'lucide-react';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function Hero() {
  const { navigate } = useCustomerAuth();

  return (
    <section className="bg-[#FAFAFA] pt-10 pb-14 sm:pt-16 sm:pb-24 lg:pt-20 lg:pb-28">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-8">
        <div className="mx-auto flex max-w-[780px] flex-col items-center text-center">
          <h1 className="text-[clamp(2rem,4.9vw,4rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
            The web data layer for AI agents and models.
          </h1>

          <p className="mt-5 max-w-[60ch] text-[1rem] leading-[1.6] text-[#56585D] sm:mt-6 sm:text-[1.125rem] md:text-[1.2rem]">
            Give your AI a URL — get back clean, ready-to-use data. OriginZero reads any page at
            the lowest possible cost, and turns your company&apos;s knowledge into datasets and
            fine-tuned models. One platform, two products.
          </p>

          <div className="mt-7 flex w-full flex-col items-stretch justify-center gap-3 sm:mt-8 sm:w-auto sm:flex-row sm:items-center">
            <a
              href={siteConfig.cta.primary.href}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#101116] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-85 sm:w-auto"
            >
              <span>{siteConfig.cta.primary.label}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </a>
            <a
              href={siteConfig.cta.secondary.href}
              onClick={(e) => {
                e.preventDefault();
                navigate(siteConfig.cta.secondary.href);
              }}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-[#101116]/25 bg-white px-6 text-[14px] font-medium text-[#101116] transition-colors hover:border-[#101116]/55 sm:w-auto"
            >
              {siteConfig.cta.secondary.label}
            </a>
          </div>

          <div className="mt-5 flex flex-col items-center gap-2 text-[13.5px] text-[#56585D] sm:flex-row sm:gap-6">
            <a
              href="/signup?product=agents"
              onClick={(e) => {
                e.preventDefault();
                navigate('/signup?product=agents');
              }}
              className="transition-colors hover:text-[#101116]"
            >
              Building AI agents? → Start with Web Retrieval
            </a>
            <a
              href="/signup?product=models"
              onClick={(e) => {
                e.preventDefault();
                navigate('/signup?product=models');
              }}
              className="transition-colors hover:text-[#101116]"
            >
              Training AI models? → Start with Model Studio
            </a>
          </div>
        </div>

        {/* Wide product window */}
        <div id="pipeline" className="mt-10 scroll-mt-24 sm:mt-14 lg:mt-16">
          <InfrastructurePreview />
        </div>
      </div>
    </section>
  );
}
