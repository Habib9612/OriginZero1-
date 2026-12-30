import { ArrowRight, Layers, ShieldCheck, Zap } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  AnimatedPipelineBeam,
  BentoGrid,
  BentoItem,
  FeatureCard,
  PageHero,
  PageSection,
  SectionReveal,
  StatStrip,
} from '@/src/components/shared/page';

export function WebIntelligencePage() {
  const { navigate, authenticated } = useCustomerAuth();

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="WEB RETRIEVAL FOR AI AGENTS"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Product' },
            { label: 'Web Intelligence' },
          ]}
          title="Web access for AI agents — any page, lowest cost, one API."
          subline="Give your agent a URL and get back clean Markdown. OriginZero checks cache first, reads simple pages directly, verifies quality, and opens a real browser (headless Chromium) only when a page needs JavaScript."
          ctas={[
            {
              label: authenticated ? 'Open Agent Console' : 'Start with Web Retrieval',
              href: authenticated ? '/console' : '/signup?product=agents',
              variant: 'primary',
            },
            {
              label: 'API Reference',
              href: '/api',
              variant: 'secondary',
            },
          ]}
        />

        <StatStrip
          variant="ink"
          stats={[
            { value: '~1ms', label: 'Instant cache', detail: 'GHOST conditional 304 hit' },
            { value: '4', label: 'Escalation layers', detail: 'GHOST → LITE → EDGE → LIVE' },
            { value: '0', label: 'Private IPs allowed', detail: 'DNS-pinned SSRF guardrails' },
            { value: '1', label: 'Unified API & MCP', detail: 'Header-only tenant auth' },
          ]}
        />

        <PageSection
          tone="white"
          eyebrow="Escalation Pipeline"
          title="Always the cheapest layer that returns real content."
          description="Requests flow left to right and stop as soon as clean, verified Markdown is available."
        >
          <SectionReveal>
            <AnimatedPipelineBeam
              accent="indigo"
              nodes={[
                { id: 'ghost', label: 'GHOST', detail: 'Cache · ~1ms' },
                { id: 'lite', label: 'LITE', detail: 'Direct HTTP' },
                { id: 'edge', label: 'EDGE', detail: 'Offline rescue' },
                { id: 'live', label: 'LIVE', detail: 'Headless browser' },
              ]}
            />
          </SectionReveal>

          <SectionReveal delay={0.08} className="mt-8">
            <InfrastructurePreview />
          </SectionReveal>
        </PageSection>

        <PageSection
          tone="stone"
          eyebrow="Core Guarantees"
          title="Built for reliability, safety, and predictable cost."
        >
          <BentoGrid>
            <BentoItem span="wide">
              <SectionReveal delay={0.04} className="h-full">
                <FeatureCard
                  icon={Zap}
                  eyebrow="Layer 01 · Cache"
                  title="Instant cache (~1ms)"
                  description="If a page has not changed since our last visit, OriginZero returns the saved copy immediately — no re-downloading, no re-processing."
                  meta="ETag / If-None-Match 304"
                />
              </SectionReveal>
            </BentoItem>
            <BentoItem span="narrow">
              <SectionReveal delay={0.1} className="h-full">
                <FeatureCard
                  icon={ShieldCheck}
                  eyebrow="Security Guardrail"
                  title="Blocks private addresses"
                  description="Every outbound request blocks private networks, local machines, and cloud metadata endpoints so agents cannot reach internal systems."
                  meta="Default-on socket validation"
                />
              </SectionReveal>
            </BentoItem>
            <BentoItem span="full">
              <SectionReveal delay={0.16} className="h-full">
                <FeatureCard
                  icon={Layers}
                  eyebrow="Layer 03 · Quality Gate"
                  title="Backup extraction pass"
                  description="When the first text read looks thin, a second extraction engine retries in memory with outbound traffic disabled — before spending money on a browser."
                  meta="Zero outbound egress during rescue"
                  variant="ink"
                />
              </SectionReveal>
            </BentoItem>
          </BentoGrid>
        </PageSection>

        <PageSection tone="white" innerClassName="py-12 md:py-16">
          <SectionReveal>
            <div className="flex flex-col items-start justify-between gap-6 border border-oz-line bg-oz-stone p-6 sm:flex-row sm:items-center md:p-8">
              <div>
                <p className="m-0 text-base font-semibold text-oz-ink">
                  Also need to train models on your own company data?
                </p>
                <p className="mt-1.5 mb-0 text-sm text-oz-muted">
                  Model Studio turns your documents and web data into approved datasets and fine-tuned models.
                </p>
              </div>
              <a
                href="/product/model-intelligence"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/product/model-intelligence');
                }}
                className="group inline-flex min-h-11 shrink-0 items-center gap-2 border border-oz-ink bg-oz-ink px-5 text-sm font-semibold text-oz-white transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo"
              >
                <span>Explore Model Studio</span>
                <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
              </a>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
