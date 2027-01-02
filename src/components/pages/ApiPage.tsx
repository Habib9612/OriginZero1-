import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { ArchitectureSection } from '@/src/components/sections/architecture';
import { ApiExplorer } from '@/src/components/api-explorer/ApiExplorer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { ExternalLink, Layers, ShieldCheck, Zap } from 'lucide-react';
import {
  BentoGrid,
  BentoItem,
  FeatureCard,
  PageHero,
  PageSection,
  SectionReveal,
} from '@/src/components/shared/page';

export function ApiPage() {
  const { navigate } = useCustomerAuth();

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116] flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        <PageHero
          eyebrow="INTERACTIVE REST API"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'REST API' },
          ]}
          title="Try any OriginZero endpoint live in your browser."
          subline="Test Web Retrieval, Knowledge Spaces, Hybrid Search, Workspace Chat, and Global Intelligence directly against your tenant — then copy working code."
          ctas={[
            { label: 'Get API Key', href: '/register', variant: 'primary' },
            { label: 'Read Quickstart Docs', href: '/docs', variant: 'secondary' },
          ]}
        >
          <a
            href="/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-none border border-oz-ink bg-oz-white px-5 text-xs font-semibold text-oz-ink transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo hover:text-oz-white"
          >
            <span>OpenAPI 3.1 Spec</span>
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </PageHero>

        <section
          aria-label="Interactive API Explorer"
          className="border-b border-[#E5E7EB] bg-[#FAFAFA] py-10 sm:py-14"
        >
          <div className="mx-auto max-w-[1320px] px-4 sm:px-8">
            <ApiExplorer />
          </div>
        </section>

        <PageSection tone="stone" eyebrow="Core API Guarantees" title="Engineered for safe, deterministic retrieval.">
          <BentoGrid columns={3}>
            <BentoItem span="third">
              <SectionReveal delay={0.04} className="h-full">
                <FeatureCard
                  icon={Zap}
                  title="Intelligent Routing"
                  description="Automatically routes requests to GHOST cache, LITE HTTP reader, or LIVE browser based on historical page success."
                />
              </SectionReveal>
            </BentoItem>
            <BentoItem span="third">
              <SectionReveal delay={0.1} className="h-full">
                <FeatureCard
                  icon={ShieldCheck}
                  title="Private-Address Blocking"
                  description="Blocks private and internal addresses, DNS rebinding, and unsafe protocols to protect your backend infrastructure."
                />
              </SectionReveal>
            </BentoItem>
            <BentoItem span="third">
              <SectionReveal delay={0.16} className="h-full">
                <FeatureCard
                  icon={Layers}
                  title="Source Intelligence"
                  description="Learns how each website behaves over time — tracking sitemaps, RSS feeds, freshness headers, and whether a browser is needed."
                />
              </SectionReveal>
            </BentoItem>
          </BentoGrid>
        </PageSection>

        <ArchitectureSection />
      </main>
      <SiteFooter />
    </div>
  );
}
