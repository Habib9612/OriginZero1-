import { ArrowRight, Check, Clock, History, RefreshCw, ShieldAlert, GitCommit } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function TemporalIntelligencePage() {
  const { navigate, authenticated } = useCustomerAuth();

  return (
    <div className="oz-marketing min-h-screen bg-[#FAFAFA] text-[#101116]">
      <SiteHeader />
      <main id="main-content" className="py-12 sm:py-16">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <div className="flex items-center gap-2 text-xs font-mono text-[#56585D]">
            <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="hover:text-[#101116]">Home</a>
            <span>/</span>
            <span className="text-[#101116] font-medium">Product</span>
            <span>/</span>
            <span className="text-blue-600 font-medium">Temporal Intelligence</span>
          </div>

          <div className="mt-8 max-w-[800px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Time-Travel Snapshots & Semantic Drift
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              Track how knowledge evolves across time.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              Knowledge is not static. OriginZero's Temporal Intelligence layer captures immutable point-in-time snapshots of web and private documents, scores semantic drift, generates structural visual diffs, and alerts you when critical policies or documentation change.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={authenticated ? '/console' : '/register'}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(authenticated ? '/console' : '/register');
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#101116] px-6 text-sm font-medium text-white transition-opacity hover:opacity-85"
              >
                <span>{authenticated ? 'Open Console Diffs' : 'Start Free Pilot'}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <a
                href="/docs"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/docs');
                }}
                className="inline-flex h-11 items-center justify-center rounded-lg border border-[#101116]/25 bg-white px-6 text-sm font-medium text-[#101116] transition-colors hover:border-[#101116]/55"
              >
                Read Documentation
              </a>
            </div>
          </div>

          {/* Feature Pillars */}
          <div className="mt-16 grid gap-8 md:grid-cols-3">
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <History className="size-6 text-blue-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Immutable Version Chain</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                Every crawl or revision creates a cryptographically chained revision entry. Query the exact state of any document at any timestamp.
              </p>
            </div>
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <GitCommit className="size-6 text-purple-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Structural & Semantic Diffs</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                Inspect word-level additions, removals, and structural section shifts with Levenshtein and token-similarity metrics.
              </p>
            </div>
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <ShieldAlert className="size-6 text-amber-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Drift & Staleness Alerts</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                Automated background monitors flag when knowledge space evidence diverges significantly from previous answers or current reality.
              </p>
            </div>
          </div>

          {/* Interactive Visual Diff Demonstration */}
          <div className="mt-16 rounded-2xl border border-[#101116]/10 bg-white p-8 shadow-sm">
            <div className="flex items-center justify-between border-b border-[#101116]/10 pb-4">
              <div className="flex items-center gap-3">
                <Clock className="size-5 text-[#56585D]" />
                <span className="font-mono text-xs font-semibold text-[#101116]">
                  Snapshot Comparison: doc_sla_terms (v1.2 vs v1.3)
                </span>
              </div>
              <span className="font-mono text-xs text-blue-600 font-medium">
                Drift score: 0.14 (Minor revision)
              </span>
            </div>

            <div className="mt-6 grid gap-6 md:grid-cols-2">
              <div className="rounded-xl border border-red-200 bg-red-50/50 p-5">
                <span className="font-mono text-xs font-semibold text-red-700">Previous (2026-08-14)</span>
                <p className="mt-3 text-xs leading-relaxed text-[#101116] line-through opacity-75">
                  The Enterprise SLA guarantees a response time of within 4 hours during business days, with compensation credits capped at 15% of monthly fees.
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-5">
                <span className="font-mono text-xs font-semibold text-emerald-700">Current (2026-10-02)</span>
                <p className="mt-3 text-xs leading-relaxed text-[#101116]">
                  The Enterprise SLA guarantees a response time of within <strong className="text-emerald-800">1 hour 24/7/365</strong>, with compensation credits capped at <strong className="text-emerald-800">30%</strong> of monthly fees.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
