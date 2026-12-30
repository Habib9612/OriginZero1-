import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { ArchitectureSection } from '@/src/components/sections/architecture';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Layers, ShieldCheck, Terminal, Zap } from 'lucide-react';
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
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        <PageHero
          eyebrow="UNIFIED RETRIEVAL API"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Developers' },
            { label: 'REST API' },
          ]}
          title="One API across edge cache, direct HTTP, and browser sandboxes."
          subline="OriginZero handles page fetching, feed discovery, and JavaScript rendering behind a single REST endpoint."
          ctas={[
            { label: 'Get API Key', href: '/register', variant: 'primary' },
            { label: 'View Documentation', href: '/docs', variant: 'secondary' },
          ]}
        />

        <PageSection tone="white" eyebrow="Request & Response" title="Clean Markdown and structured routing trace in one call.">
          <SectionReveal>
            <div className="rounded-none border border-oz-line bg-oz-white p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-oz-line pb-4">
                <div className="flex items-center gap-2.5">
                  <Terminal className="h-4 w-4 text-oz-indigo" aria-hidden="true" />
                  <span className="font-mono text-xs font-semibold text-oz-ink">POST /api/retrieve</span>
                </div>
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-oz-indigo">
                  Production Ready
                </span>
              </div>

              <div className="mt-6 grid gap-6 lg:grid-cols-2">
                <div>
                  <h2 className="m-0 mb-3 font-mono text-xs uppercase tracking-wider text-oz-muted">
                    Request Payload
                  </h2>
                  <pre className="m-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-4 font-mono text-xs text-oz-stone leading-relaxed">
{`{
  "url": "https://docs.stripe.com/api",
  "policy": "balanced",
  "allowBrowser": true,
  "bypassCache": false
}`}
                  </pre>
                </div>
                <div>
                  <h2 className="m-0 mb-3 font-mono text-xs uppercase tracking-wider text-oz-muted">
                    JSON Response
                  </h2>
                  <pre className="m-0 overflow-x-auto rounded-none border border-oz-ink bg-oz-ink p-4 font-mono text-xs text-oz-stone leading-relaxed">
{`{
  "requestId": "oz_9f81a7b2-3c1",
  "status": "success",
  "selectedLayer": "lite_http",
  "cacheStatus": "HIT",
  "httpStatus": 200,
  "qualityScore": 94,
  "latencyMs": 42,
  "markdown": "# Stripe API Reference\\n..."
}`}
                  </pre>
                </div>
              </div>
            </div>
          </SectionReveal>
        </PageSection>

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
