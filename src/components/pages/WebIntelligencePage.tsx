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
              High-Speed Web Extraction & Proxies
            </p>
            <h1 className="mt-3 text-[clamp(2.4rem,4.5vw,3.8rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-[#101116] [text-wrap:balance]">
              Sub-millisecond web extraction for autonomous AI.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-[#56585D]">
              One unified retrieval API and Streamable HTTP MCP server that dynamically routes requests across GHOST edge cache, direct HTTP Readability parsing, offline Python rescue adapters, and sandboxed Chromium browsers.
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
                <span>{authenticated ? 'Open Console Playground' : 'Start Free Pilot'}</span>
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
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Sub-10ms GHOST Cache</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                Revalidates ETags and Last-Modified headers via HTTP 304. Reuses verified Markdown representations with zero HTML parsing overhead.
              </p>
            </div>
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <ShieldCheck className="size-6 text-emerald-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Socket-Level SSRF Defense</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                Validates DNS resolution against RFC 1918 private ranges, link-local addresses, and cloud metadata IPs before establishing pinned outbound TCP sockets.
              </p>
            </div>
            <div className="rounded-xl border border-[#101116]/10 bg-white p-6 shadow-sm">
              <Layers className="size-6 text-purple-600" />
              <h3 className="mt-4 text-lg font-semibold text-[#101116]">Offline Rescue Adapters</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#56585D]">
                When Readability extraction density drops, raw HTML is dispatched in-memory to Trafilatura and Scrapling without outbound network privileges.
              </p>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
