import { ArrowRight } from 'lucide-react';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { siteConfig } from '@/src/config/site';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function Hero() {
  const { navigate } = useCustomerAuth();

  return (
    <section className="bg-[#FAFAFA] pt-14 pb-20 sm:pt-20 sm:pb-28">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="mx-auto flex max-w-[760px] flex-col items-center text-center">
          <h1 className="text-[clamp(2.5rem,5.2vw,4.25rem)] leading-[1.06] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
            Web retrieval and governed data infrastructure for AI.
          </h1>

          <p className="mt-6 max-w-[60ch] text-[1.125rem] leading-[1.6] text-[#56585D] sm:text-[1.2rem]">
            One platform for AI agents and production models: multi-layer web
            retrieval (GHOST, LITE, EDGE, LIVE) and MCP tooling alongside
            connectors, Raw Vault storage, Knowledge Spaces, hybrid retrieval,
            and continuous ModelOps.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a
              href={siteConfig.cta.primary.href}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#101116] px-6 text-[14px] font-medium text-white transition-opacity hover:opacity-85"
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
              className="inline-flex h-11 items-center justify-center rounded-lg border border-[#101116]/25 bg-white px-6 text-[14px] font-medium text-[#101116] transition-colors hover:border-[#101116]/55"
            >
              {siteConfig.cta.secondary.label}
            </a>
          </div>
        </div>

        {/* Wide OpenBot-style product window */}
        <div id="pipeline" className="mt-14 scroll-mt-24 sm:mt-16">
          <InfrastructurePreview />
        </div>
      </div>
    </section>
  );
}
