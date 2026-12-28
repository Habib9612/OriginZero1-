import { ArrowRight, Check, Globe, Layers, ShieldCheck, Zap } from 'lucide-react';
import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { InfrastructurePreview } from '@/src/components/mockups/infrastructure-preview';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function WebIntelligencePage() {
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
            <span className="text-blue-600 font-medium">Web Intelligence</span>
          </div>

          <div className="mt-8 max-w-[800px]">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-blue-600">
              Web Retrieval for AI Agents
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              Web access for AI agents — any page, lowest cost, one API.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              Give your agent a URL and get back clean Markdown. OriginZero checks cache first,
              reads simple pages directly, verifies quality, and opens a real browser (headless
              Chromium) only when a page needs JavaScript.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={authenticated ? '/console' : '/signup?product=agents'}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(authenticated ? '/console' : '/signup?product=agents');
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-[#101116] px-6 text-sm font-medium text-white transition-opacity hover:opacity-85"
              >
                <span>{authenticated ? 'Open Agent Console' : 'Start with Web Retrieval'}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <a
                href="/api"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/api');
                }}
                className="inline-flex h-11 items-center justify-center rounded-lg border border-[#101116]/25 bg-white px-6 text-sm font-medium text-[#101116] transition-colors hover:border-[#101116]/55"
              >
                API Reference
              </a>
            </div>
          </div>

          <div className="mt-14">
            <InfrastructurePreview />
          </div>

          <div className="mt-20 grid gap-8 md:grid-cols-3">
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <Zap className="size-6 text-amber-500" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Instant cache (~1ms)</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                If a page has not changed since our last visit, OriginZero returns the saved copy
                immediately — no re-downloading, no re-processing.
              </p>
            </div>
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <ShieldCheck className="size-6 text-emerald-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Blocks private addresses</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                Every outbound request blocks private networks, local machines, and cloud metadata
                endpoints so agents cannot reach internal systems.
              </p>
            </div>
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <Layers className="size-6 text-purple-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Backup extraction pass</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                When the first text read looks thin, a second extraction engine retries in memory
                with outbound traffic disabled — before spending money on a browser.
              </p>
            </div>
          </div>

          <div className="mt-14 flex flex-col items-start justify-between gap-4 rounded-xl border border-[#101116]/10 bg-white p-6 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-semibold text-[#101116]">
                Also need to train models on your own company data?
              </p>
              <p className="mt-1 text-xs text-[#56585D]">
                Model Studio turns your documents and web data into approved datasets and fine-tuned models.
              </p>
            </div>
            <a
              href="/product/model-intelligence"
              onClick={(e) => {
                e.preventDefault();
                navigate('/product/model-intelligence');
              }}
              className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[#101116] hover:text-blue-600"
            >
              <span>Explore Model Studio</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
