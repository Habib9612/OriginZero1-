import { SiteHeader } from '@/src/components/layout/site-header';
import { SiteFooter } from '@/src/components/layout/site-footer';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { Button } from '@/src/components/ui/button';
import { ArrowRight, Code, ShieldCheck, Zap, Layers, Terminal } from 'lucide-react';

export function ApiPage() {
  const { navigate } = useCustomerAuth();

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SiteHeader />
      <main className="flex-1">
        <section className="container-page py-20 sm:py-28">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-mono text-muted-foreground mb-6 shadow-subtle">
              <Code className="h-3.5 w-3.5 text-brand-accent" />
              <span>Unified Retrieval API</span>
            </div>
            <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-5xl lg:text-6xl text-foreground">
              One API across edge cache, direct HTTP, and browser sandboxes.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-muted-foreground leading-relaxed">
              OriginZero abstracts complex web scraping, anti-bot challenges, and JavaScript rendering behind a single lightning-fast REST endpoint.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-4">
              <Button onClick={() => navigate('/register')} size="lg" className="rounded-full">
                Get API Key <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
              <Button onClick={() => navigate('/docs')} variant="outline" size="lg" className="rounded-full">
                View Documentation
              </Button>
            </div>
          </div>

          <div className="mx-auto mt-16 max-w-4xl rounded-2xl border border-border bg-card p-8 sm:p-10 shadow-soft">
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-brand-accent" />
                <span className="font-mono text-xs font-medium text-foreground">POST /api/retrieve</span>
              </div>
              <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-mono font-medium text-emerald-700">
                Production Ready
              </span>
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <div>
                <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">Request Payload</h3>
                <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs text-slate-100 leading-relaxed">
{`{
  "url": "https://docs.stripe.com/api",
  "policy": "balanced",
  "allowBrowser": true,
  "bypassCache": false
}`}
                </pre>
              </div>
              <div>
                <h3 className="font-mono text-xs uppercase tracking-wider text-muted-foreground mb-3">JSON Response</h3>
                <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B0F19] p-4 font-mono text-xs text-emerald-300 leading-relaxed">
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

          <div className="mx-auto mt-16 max-w-4xl grid gap-6 sm:grid-cols-3">
            <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle">
              <div className="mb-3 flex size-9 items-center justify-center rounded-lg border border-border bg-secondary text-brand-accent">
                <Zap className="h-4 w-4" />
              </div>
              <h3 className="font-display font-semibold text-foreground">Intelligent Routing</h3>
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                Automatically routes requests to GHOST cache, LITE HTTP reader, or LIVE browser based on historical page success.
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle">
              <div className="mb-3 flex size-9 items-center justify-center rounded-lg border border-border bg-secondary text-brand-accent">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <h3 className="font-display font-semibold text-foreground">SSRF & IP Guard</h3>
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                Built-in private IP blocking, DNS rebinding protection, and strict protocol checks secure your backend infrastructure.
              </p>
            </div>
            <div className="rounded-2xl border border-border bg-card p-6 shadow-subtle">
              <div className="mb-3 flex size-9 items-center justify-center rounded-lg border border-border bg-secondary text-brand-accent">
                <Layers className="h-4 w-4" />
              </div>
              <h3 className="font-display font-semibold text-foreground">Source Intelligence</h3>
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
                Persistent domain profiling records anti-bot behavior, sitemaps, RSS feeds, and ETag freshness for every target.
              </p>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
