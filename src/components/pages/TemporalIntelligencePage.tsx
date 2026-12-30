import { Clock, GitCommit, History, ShieldAlert } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import {
  BentoGrid,
  BentoItem,
  FeatureCard,
  PageHero,
  PageSection,
  SectionReveal,
} from '@/src/components/shared/page';

export function TemporalIntelligencePage() {
  const { navigate, authenticated } = useCustomerAuth();

  return (
    <div className="oz-marketing min-h-screen bg-oz-white text-oz-ink">
      <SiteHeader />
      <main id="main-content">
        <PageHero
          eyebrow="TIME-TRAVEL SNAPSHOTS & SEMANTIC DRIFT"
          variant="violet"
          onNavigate={navigate}
          breadcrumbs={[
            { label: 'Home', href: '/' },
            { label: 'Product' },
            { label: 'Temporal Intelligence' },
          ]}
          title="Track how knowledge evolves across time."
          subline="Knowledge is not static. OriginZero's Temporal Intelligence layer captures immutable point-in-time snapshots of web and private documents, scores semantic drift, generates structural visual diffs, and alerts you when critical policies or documentation change."
          ctas={[
            {
              label: authenticated ? 'Open Console Diffs' : 'Start Free Pilot',
              href: authenticated ? '/console' : '/register',
              variant: 'primary',
            },
            {
              label: 'Read Documentation',
              href: '/docs',
              variant: 'secondary',
            },
          ]}
        />

        <PageSection tone="white" eyebrow="Core Capabilities" title="Every revision chained, diffed, and monitored.">
          <BentoGrid columns={3}>
            <BentoItem span="third">
              <SectionReveal delay={0.04} className="h-full">
                <FeatureCard
                  icon={History}
                  title="Immutable Version Chain"
                  description="Every crawl or revision creates a cryptographically chained revision entry. Query the exact state of any document at any timestamp."
                />
              </SectionReveal>
            </BentoItem>
            <BentoItem span="third">
              <SectionReveal delay={0.1} className="h-full">
                <FeatureCard
                  icon={GitCommit}
                  title="Structural & Semantic Diffs"
                  description="Inspect word-level additions, removals, and structural section shifts with Levenshtein and token-similarity metrics."
                />
              </SectionReveal>
            </BentoItem>
            <BentoItem span="third">
              <SectionReveal delay={0.16} className="h-full">
                <FeatureCard
                  icon={ShieldAlert}
                  title="Drift & Staleness Alerts"
                  description="Automated background monitors flag when knowledge space evidence diverges significantly from previous answers or current reality."
                />
              </SectionReveal>
            </BentoItem>
          </BentoGrid>
        </PageSection>

        <PageSection
          tone="stone"
          eyebrow="Snapshot Comparison"
          title="Inspect exact wording changes instead of noisy HTML diffs."
        >
          <SectionReveal>
            <div className="border border-oz-line bg-oz-white p-6 md:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-oz-line pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center border border-oz-violet-soft bg-oz-stone text-oz-indigo">
                    <Clock className="size-4" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-xs font-semibold text-oz-ink">
                    Snapshot Comparison: doc_sla_terms (v1.2 vs v1.3)
                  </span>
                </div>
                <span className="font-mono text-xs font-semibold text-oz-indigo tabular-nums">
                  Drift score: 0.14 (Minor revision)
                </span>
              </div>

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                <div className="border border-destructive/30 bg-destructive/5 p-5">
                  <span className="font-mono text-xs font-semibold text-destructive">
                    Previous (2026-08-14)
                  </span>
                  <p className="mt-3 mb-0 text-sm leading-relaxed text-oz-ink line-through opacity-75">
                    The Enterprise SLA guarantees a response time of within 4 hours during business days, with compensation credits capped at 15% of monthly fees.
                  </p>
                </div>
                <div className="border border-success/30 bg-success/5 p-5">
                  <span className="font-mono text-xs font-semibold text-success">
                    Current (2026-10-02)
                  </span>
                  <p className="mt-3 mb-0 text-sm leading-relaxed text-oz-ink">
                    The Enterprise SLA guarantees a response time of within{' '}
                    <strong className="font-semibold text-success">1 hour 24/7/365</strong>, with compensation credits capped at{' '}
                    <strong className="font-semibold text-success">30%</strong> of monthly fees.
                  </p>
                </div>
              </div>
            </div>
          </SectionReveal>
        </PageSection>
      </main>
      <SiteFooter />
    </div>
  );
}
