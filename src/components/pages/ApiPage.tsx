import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { ArchitectureSection } from '@/src/components/sections/architecture';
import { Eyebrow } from '@/src/components/shared/section-heading';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { ArrowRight, ShieldCheck, Zap, Layers, Terminal } from 'lucide-react';

export function ApiPage() {
  const { navigate } = useCustomerAuth();

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {/* Clean White API Hero Stage */}
        <section className="relative overflow-hidden border-b border-border bg-grid-architecture text-foreground py-20 sm:py-24">
          <div className="container-page relative">
            <div className="mx-auto max-w-3xl text-center">
              <Eyebrow>Unified Retrieval API</Eyebrow>
              <h1 className="mt-5 font-display text-3xl font-bold tracking-tight sm:text-5xl lg:text-6xl text-foreground [text-wrap:balance]">
                One API across edge cache, direct HTTP, and browser sandboxes.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
                OriginZero abstracts complex web scraping, anti-bot challenges, and JavaScript rendering behind a single lightning-fast REST endpoint.
              </p>
              <div className="mt-8 flex flex-wrap justify-center gap-3.5">
                <Button onClick={() => navigate('/register')} variant="accent" size="xl">
                  Get API Key <ArrowRight className="size-4" />
                </Button>
                <Button onClick={() => navigate('/docs')} variant="outline" size="xl">
                  View Documentation
                </Button>
              </div>
            </div>

            <div className="mx-auto mt-14 max-w-4xl rounded-xl border border-border bg-white p-6 sm:p-8 shadow-card">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div className="flex items-center gap-2.5">
                  <Terminal className="h-4 w-4 text-brand-accent" />
                  <span className="font-mono text-xs font-semibold text-foreground">POST /api/retrieve</span>
                </div>
                <span className="font-mono text-[11px] font-medium text-brand-accent">
                  Production Ready
                </span>
              </div>

              <div className="mt-6 grid gap-6 lg:grid-cols-2">
                <div>
                  <h2 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Request Payload</h2>
                  <pre className="overflow-x-auto rounded-lg border border-[#1E293B] bg-[#090D16] p-4 font-mono text-xs text-slate-100 leading-relaxed">
{`{
  "url": "https://docs.stripe.com/api",
  "policy": "balanced",
  "allowBrowser": true,
  "bypassCache": false
}`}
                  </pre>
                </div>
                <div>
                  <h2 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">JSON Response</h2>
                  <pre className="overflow-x-auto rounded-lg border border-[#1E293B] bg-[#090D16] p-4 font-mono text-xs text-slate-100 leading-relaxed">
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
          </div>
        </section>

        {/* Core API Guarantees */}
        <section className="container-page py-16">
          <h2 className="sr-only">Core API Guarantees</h2>
          <div className="mx-auto max-w-5xl grid divide-y divide-border overflow-hidden rounded-xl border border-border bg-white shadow-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-6 sm:p-7 transition-colors hover:bg-[#F8FAFC]">
              <Zap className="mb-4 h-4.5 w-4.5 text-brand-accent" aria-hidden="true" />
              <h3 className="font-display font-semibold text-foreground">Intelligent Routing</h3>
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                Automatically routes requests to GHOST cache, LITE HTTP reader, or LIVE browser based on historical page success.
              </p>
            </div>
            <div className="p-6 sm:p-7 transition-colors hover:bg-[#F8FAFC]">
              <ShieldCheck className="mb-4 h-4.5 w-4.5 text-brand-accent" aria-hidden="true" />
              <h3 className="font-display font-semibold text-foreground">SSRF &amp; IP Guard</h3>
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                Built-in private IP blocking, DNS rebinding protection, and strict protocol checks secure your backend infrastructure.
              </p>
            </div>
            <div className="p-6 sm:p-7 transition-colors hover:bg-[#F8FAFC]">
              <Layers className="mb-4 h-4.5 w-4.5 text-brand-accent" aria-hidden="true" />
              <h3 className="font-display font-semibold text-foreground">Source Intelligence</h3>
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                Persistent domain profiling records anti-bot behavior, sitemaps, RSS feeds, and ETag freshness for every target.
              </p>
            </div>
          </div>
        </section>

        <ArchitectureSection />
      </main>
      <SiteFooter />
    </div>
  );
}
