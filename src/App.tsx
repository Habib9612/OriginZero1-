import {useState} from 'react';
import {ArrowRight, CheckCircle2, Layers} from 'lucide-react';
import {ComputeSavingsCalculator} from './components/ComputeSavingsCalculator';
import {Navbar} from './components/Navbar';
import {OriginZeroLogo} from './components/OriginZeroLogo';
import {RetrievalRouterLab} from './components/RetrievalRouterLab';
import {BOTTLENECKS, STACK_COMPARISON} from './data/originZeroData';

interface HeroRouteExample {
  id: string;
  label: string;
  target: string;
  tier: string;
  latency: string;
  costPer1k: string;
  saved: string;
  summary: string;
}

const HERO_EXAMPLES: HeroRouteExample[] = [
  {
    id: 'feed',
    label: 'JSON / RSS Feed',
    target: 'news.ycombinator.com/rss',
    tier: 'Tier 1 · Structured Feed',
    latency: '48 ms',
    costPer1k: '$0.12',
    saved: '96% compute saved',
    summary: 'Reads native XML/JSON feed directly. No HTML parsing and no browser launched.',
  },
  {
    id: 'http',
    label: 'Docs / Article Page',
    target: 'docs.stripe.com/api',
    tier: 'Tier 2 · Direct HTTP + Parser',
    latency: '145 ms',
    costPer1k: '$0.28',
    saved: '90% compute saved',
    summary: 'Streams static HTML and extracts clean Markdown without allocating Chromium.',
  },
  {
    id: 'browser',
    label: 'Dynamic JS App',
    target: 'app.linear.app/changelog',
    tier: 'Tier 3 · Managed Browser',
    latency: '1,420 ms',
    costPer1k: '$2.40',
    saved: 'Used only when required',
    summary: 'Escalates automatically when client-side JavaScript hydration is genuinely needed.',
  },
];

const PRICING_TIERS = [
  {
    name: 'Developer',
    audience: 'For prototyping and small agent workflows',
    price: '$0',
    cadence: '/ month',
    cta: 'Start free',
    highlighted: false,
    limits: [
      {label: 'Included monthly credits', value: '5,000 requests'},
      {label: 'Tier 1 & Tier 2 routing', value: 'Included'},
      {label: 'Managed browser fallback', value: 'Up to 500 pages'},
      {label: 'Concurrency limit', value: '5 requests / sec'},
      {label: 'Output formats', value: 'Markdown & JSON'},
    ],
  },
  {
    name: 'Growth',
    audience: 'For production AI agents scaling live web access',
    price: '$0.12',
    cadence: 'per 1k Tier 1 requests',
    cta: 'Request Growth key',
    highlighted: true,
    limits: [
      {label: 'Tier 1 (Feed & Cache)', value: '$0.12 / 1k req'},
      {label: 'Tier 2 (Direct HTTP)', value: '$0.28 / 1k req'},
      {label: 'Tier 3 (Browser fallback)', value: '$2.40 / 1k req'},
      {label: 'Concurrency limit', value: '100 requests / sec'},
      {label: 'Policy engine & traces', value: 'Full access'},
    ],
  },
  {
    name: 'Enterprise',
    audience: 'For high-volume pipelines and dedicated SLAs',
    price: 'Custom',
    cadence: 'volume commitment',
    cta: 'Contact engineering',
    highlighted: false,
    limits: [
      {label: 'Monthly volume', value: '10M+ requests'},
      {label: 'Dedicated egress & caches', value: 'Isolated VPC / regions'},
      {label: 'Custom extraction schemas', value: 'Guaranteed SLA'},
      {label: 'Concurrency limit', value: 'Custom burst limits'},
      {label: 'Support channel', value: 'Dedicated Slack & SLA'},
    ],
  },
];

export default function App() {
  const [heroExampleId, setHeroExampleId] = useState<string>('http');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [archImgFailed, setArchImgFailed] = useState(false);

  const [email, setEmail] = useState('');
  const [workload, setWorkload] = useState('Research & RAG Agents');
  const [volume, setVolume] = useState('100k – 1M requests / mo');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);

  const activeExample = HERO_EXAMPLES.find((e) => e.id === heroExampleId) ?? HERO_EXAMPLES[1];

  const handlePricingAction = (tierName: string) => {
    if (tierName === 'Enterprise') {
      setVolume('10M+ requests / mo');
    }
    const section = document.getElementById('access');
    section?.scrollIntoView({behavior: 'smooth'});
    setTimeout(() => {
      const emailInput = document.getElementById('access-email') as HTMLInputElement | null;
      emailInput?.focus();
    }, 350);
  };

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Please enter a valid work email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({email: email.trim(), workload, volume}),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Could not submit request. Please try again.');
        return;
      }
      setSubmittedEmail(email.trim());
    } catch {
      setFormError('Network error while submitting request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div id="top" className="min-h-screen bg-[#FAFAFA] text-[#09090B]">
      <Navbar />

      <main>
        {/* HERO SECTION — DEVELOPER INFRASTRUCTURE CLARITY */}
        <section
          id="vision"
          className="relative border-b border-zinc-200 bg-white bg-[radial-gradient(#e4e4e7_1px,transparent_1px)] [background-size:24px_24px]"
        >
          <div className="mx-auto max-w-[1200px] px-6 pt-16 pb-14 lg:px-10 lg:pt-20 lg:pb-16">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-between bg-white/90 backdrop-blur-xs rounded-xl p-6 sm:p-8 border border-zinc-200/80">
                <div>
                  <p className="text-sm font-medium text-[#1D4ED8]">
                    Intelligent Web Retrieval Infrastructure for AI Agents
                  </p>

                  <h1 className="mt-4 max-w-xl font-display text-[clamp(2.25rem,4vw,3.5rem)] font-bold leading-[1.06] tracking-tight text-zinc-950 [text-wrap:balance]">
                    Stop paying browser compute for pages that don’t need a browser.
                  </h1>

                  <p className="mt-5 max-w-xl text-base leading-relaxed text-zinc-600 sm:text-lg">
                    The internet was built for people, not AI agents. Instead of launching expensive
                    headless Chromium for every URL, OriginZero evaluates each target and routes it
                    through the fastest, lowest-cost method—returning clean Markdown and JSON behind
                    one API.
                  </p>

                  <div className="mt-8 flex flex-wrap items-center gap-4">
                    <a
                      href="#router"
                      className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-[#1D4ED8] px-5 py-3 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
                    >
                      <span>Test Live Router</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </a>
                    <a
                      href="#calculator"
                      className="inline-flex items-center whitespace-nowrap shrink-0 rounded-lg border border-zinc-300 bg-white px-5 py-3 text-sm font-medium text-zinc-900 transition-colors duration-150 hover:bg-zinc-50"
                    >
                      Calculate compute savings
                    </a>
                  </div>
                </div>

                {/* Plain-text core promise */}
                <div className="mt-10 border-t border-zinc-200 pt-5 text-xs font-medium text-zinc-500">
                  One API · Structured feeds, direct HTTP, and browser fallback · Clean Markdown &
                  JSON output
                </div>
              </div>

              {/* Right Focal Anchor: Interactive 3-Tier Router Preview + Bespoke Visual */}
              <div className="lg:col-span-6 flex flex-col gap-4">
                <div className="flex-1 min-h-[230px] overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100">
                  {heroImgFailed ? (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200 p-8 text-center">
                      <Layers className="h-10 w-10 text-zinc-500" aria-hidden="true" />
                      <p className="mt-3 text-sm font-medium text-zinc-800">
                        OriginZero Adaptive Retrieval Core
                      </p>
                    </div>
                  ) : (
                    <img
                      src="/src/assets/images/hero_retrieval_core_1796522394532.jpg"
                      alt="Precision optical manifold routing multiple retrieval sources into a unified output stream"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>

                {/* Interactive Quick-Inspect Method Switcher */}
                <div className="rounded-xl border border-zinc-200 bg-white p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-500">
                      See how OriginZero routes different URLs:
                    </span>
                    <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1">
                      {HERO_EXAMPLES.map((ex) => (
                        <button
                          key={ex.id}
                          type="button"
                          onClick={() => setHeroExampleId(ex.id)}
                          className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                            heroExampleId === ex.id
                              ? 'bg-white text-zinc-950 shadow-xs'
                              : 'text-zinc-600 hover:text-zinc-950'
                          }`}
                        >
                          {ex.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-zinc-100 pt-4">
                    <span className="font-mono text-xs text-zinc-600">{activeExample.target}</span>
                    <span className="text-xs font-semibold text-[#1D4ED8]">
                      {activeExample.tier}
                    </span>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-zinc-600">
                    {activeExample.summary}
                  </p>

                  <div className="mt-4 grid grid-cols-3 divide-x divide-zinc-200 border-t border-zinc-100 pt-3">
                    <div className="pr-3">
                      <div className="text-[11px] text-zinc-500">Response time</div>
                      <div className="font-mono text-sm font-semibold tabular-nums text-zinc-950">
                        {activeExample.latency}
                      </div>
                    </div>
                    <div className="px-3">
                      <div className="text-[11px] text-zinc-500">Cost / 1k req</div>
                      <div className="font-mono text-sm font-semibold tabular-nums text-zinc-950">
                        {activeExample.costPer1k}
                      </div>
                    </div>
                    <div className="pl-3">
                      <div className="text-[11px] text-zinc-500">Efficiency</div>
                      <div className="font-mono text-sm font-semibold tabular-nums text-emerald-700">
                        {activeExample.saved}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Full-Width 4-Column Proof Strip */}
            <div className="mt-14 grid grid-cols-1 divide-y divide-zinc-200 border-t border-zinc-200 bg-white/90 pt-8 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
              <div className="py-4 sm:pr-6 lg:py-0">
                <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-950">
                  Up to 84%
                </div>
                <p className="mt-1 text-sm text-zinc-600">
                  Lower compute spend compared to browser-only infrastructure
                </p>
              </div>
              <div className="py-4 sm:pl-6 lg:px-6 lg:py-0">
                <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-950">
                  145 ms
                </div>
                <p className="mt-1 text-sm text-zinc-600">
                  Median response across cached feeds and direct HTTP paths
                </p>
              </div>
              <div className="py-4 sm:pr-6 lg:px-6 lg:py-0">
                <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-950">
                  3 Tiers
                </div>
                <p className="mt-1 text-sm text-zinc-600">
                  Automatic escalation from feeds to HTTP to managed browsers
                </p>
              </div>
              <div className="py-4 sm:pl-6 lg:pl-6 lg:py-0">
                <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-950">
                  1 API
                </div>
                <p className="mt-1 text-sm text-zinc-600">
                  Zero Playwright pools, proxies, or custom parser glue to run
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* WHY ORIGINZERO IS BETTER — CLIENT CLARITY */}
        <section id="why-better" className="border-b border-zinc-200 bg-[#FAFAFA]">
          <div className="mx-auto max-w-[1200px] px-6 py-20 lg:px-10 lg:py-24">
            <div className="max-w-3xl">
              <p className="text-sm font-medium text-[#1D4ED8]">Why OriginZero</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                Browser-only platforms charge you for Chromium even on static HTML.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-zinc-600">
                Headless browser fleets treat every webpage like a complex interactive app. In
                production, most pages AI agents read are documentation, articles, product feeds, or
                server-rendered HTML. OriginZero routes around unnecessary browser execution so
                your agents run faster and your compute bill drops immediately.
              </p>
            </div>

            {/* Direct Comparison Panel */}
            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="rounded-xl border border-zinc-200 bg-white p-6 sm:p-8">
                <div className="text-xs font-semibold text-zinc-500">Conventional approach</div>
                <h3 className="mt-2 font-display text-xl font-semibold text-zinc-950">
                  Browser-First Infrastructure
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">
                  Provisions a full headless browser session or stitches together brittle scrapers
                  and retry scripts for every single URL.
                </p>
                <div className="mt-6 divide-y divide-zinc-200 border-t border-zinc-200 text-sm">
                  {STACK_COMPARISON.map((row) => (
                    <div key={row.dimension} className="py-3.5">
                      <div className="text-xs font-medium text-zinc-500">{row.dimension}</div>
                      <div className="mt-1 text-zinc-800">{row.naive}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[#1D4ED8]/30 bg-white p-6 sm:p-8">
                <div className="text-xs font-semibold text-[#1D4ED8]">Intelligent routing</div>
                <h3 className="mt-2 font-display text-xl font-semibold text-zinc-950">
                  OriginZero Retrieval Infrastructure
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">
                  Inspects the target origin first, resolves 85% of requests via feeds or direct
                  HTTP, and reserves browser rendering strictly for pages that need it.
                </p>
                <div className="mt-6 divide-y divide-zinc-200 border-t border-zinc-200 text-sm">
                  {STACK_COMPARISON.map((row) => (
                    <div key={row.dimension} className="py-3.5">
                      <div className="text-xs font-medium text-[#1D4ED8]">{row.dimension}</div>
                      <div className="mt-1 font-medium text-zinc-950">{row.originZero}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* The 5 Bottlenecks Solved */}
            <div className="mt-14 rounded-xl border border-zinc-200 bg-white p-6 sm:p-8">
              <div className="max-w-2xl">
                <h3 className="font-display text-xl font-semibold text-zinc-950">
                  Five web-access bottlenecks eliminated out of the box
                </h3>
                <p className="mt-1.5 text-sm text-zinc-600">
                  The problem is not simply retrieving a webpage—it is retrieving the right
                  information through the right method at the right cost.
                </p>
              </div>
              <ol className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
                {BOTTLENECKS.map((item) => (
                  <li key={item.number} className="border-t border-zinc-200 pt-4">
                    <div className="font-mono text-xs font-semibold tabular-nums text-[#1D4ED8]">
                      {item.number}
                    </div>
                    <h4 className="mt-2 font-display text-base font-semibold text-zinc-950">
                      {item.title}
                    </h4>
                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
                      {item.description}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* INTERACTIVE COMPUTE SAVINGS CALCULATOR */}
        <section id="calculator" className="border-b border-zinc-200 bg-white">
          <div className="mx-auto max-w-[1200px] px-6 py-20 lg:px-10 lg:py-24">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-[#1D4ED8]">Compute Savings</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                See how much browser compute and budget you save.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-zinc-600">
                Every request resolved via feed discovery or direct HTTP avoids booting a Chromium
                container—cutting infrastructure costs by 70% to 90% at production scale.
              </p>
            </div>

            <div className="mt-10">
              <ComputeSavingsCalculator />
            </div>
          </div>
        </section>

        {/* LIVE RETRIEVAL ROUTER LAB */}
        <section id="router" className="border-b border-zinc-200 bg-[#FAFAFA]">
          <div className="mx-auto max-w-[1200px] px-6 py-20 lg:px-10 lg:py-24">
            <div className="max-w-3xl">
              <p className="text-sm font-medium text-[#1D4ED8]">Live Router Lab</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                Try OriginZero on any public URL right now.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-zinc-600">
                Enter a webpage or JSON endpoint below and switch execution policies. Watch
                OriginZero inspect headers, detect feeds or client-side hydration markers, pick the
                lightest execution tier, and return clean agent-ready output.
              </p>
            </div>

            <div className="mt-10">
              <RetrievalRouterLab />
            </div>
          </div>
        </section>

        {/* ARCHITECTURE SECTION */}
        <section id="architecture" className="border-b border-zinc-200 bg-white">
          <div className="mx-auto max-w-[1200px] px-6 py-20 lg:px-10 lg:py-24">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-[#1D4ED8]">Architecture</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                One adaptive execution pipeline from request to clean context.
              </h2>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2 rounded-xl border border-zinc-200 bg-[#FAFAFA] overflow-hidden grid grid-cols-1 md:grid-cols-12">
                <div className="md:col-span-6 p-6 sm:p-8 flex flex-col justify-between">
                  <div>
                    <h3 className="font-display text-xl font-semibold text-zinc-950">
                      01. Three-Tier Escalation Engine
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-zinc-600">
                      Requests enter at Tier 1 (edge cache and structured RSS/JSON discovery),
                      fall through to Tier 2 (streaming HTTP with semantic readability extraction),
                      and escalate to Tier 3 (managed Chromium) only when JS rendering is required.
                    </p>
                  </div>
                  <div className="mt-6 pt-4 border-t border-zinc-200 text-xs text-zinc-500">
                    Automatic fallback · Zero manual retry logic
                  </div>
                </div>
                <div className="md:col-span-6 min-h-[240px] bg-zinc-100 border-t md:border-t-0 md:border-l border-zinc-200">
                  {archImgFailed ? (
                    <div className="flex h-full w-full items-center justify-center bg-zinc-100 p-6 text-xs text-zinc-500">
                      Three-tier execution architecture
                    </div>
                  ) : (
                    <img
                      src="/src/assets/images/architecture_tiered_engine_1796522395042.jpg"
                      alt="Three ascending matte slate and brushed titanium hardware modules representing OriginZero's three retrieval tiers"
                      referrerPolicy="no-referrer"
                      onError={() => setArchImgFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200 bg-[#FAFAFA] p-6 sm:p-8 flex flex-col justify-between">
                <div>
                  <h3 className="font-display text-xl font-semibold text-zinc-950">
                    02. Per-Request Policy Budgets
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-zinc-600">
                    Optimize each agent task explicitly for cost ceiling, latency SLA, or cache
                    freshness. Never burn expensive browser minutes on routine background polling.
                  </p>
                </div>
                <div className="mt-6 pt-4 border-t border-zinc-200 font-mono text-xs text-zinc-600">
                  balanced · lowest_cost · lowest_latency
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200 bg-[#FAFAFA] p-6 sm:p-8 flex flex-col justify-between">
                <div>
                  <h3 className="font-display text-xl font-semibold text-zinc-950">
                    03. Clean Token-Efficient Output
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-zinc-600">
                    Removes nav bars, ads, tracking scripts, and boilerplate HTML before your model
                    sees the payload—reducing LLM prompt tokens alongside retrieval compute.
                  </p>
                </div>
                <div className="mt-6 pt-4 border-t border-zinc-200 text-xs text-zinc-500">
                  Clean Markdown · Schema-validated JSON
                </div>
              </div>

              <div className="lg:col-span-2 rounded-xl border border-zinc-200 bg-[#FAFAFA] p-6 sm:p-8 flex flex-col justify-between">
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:items-center">
                  <div>
                    <h3 className="font-display text-xl font-semibold text-zinc-950">
                      04. Shared Origin Intelligence
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-zinc-600">
                      OriginZero remembers domain characteristics across requests—knowing instantly
                      which hosts provide clean RSS/JSON endpoints and which require JS hydration.
                    </p>
                  </div>
                  <div className="rounded-lg border border-zinc-200 bg-white p-4 font-mono text-xs leading-relaxed text-zinc-700">
                    <div className="text-zinc-500">Observed cross-web resolution</div>
                    <div className="mt-2 flex justify-between">
                      <span>Tier 1 · Feed & Cache</span>
                      <span className="tabular-nums font-medium text-zinc-950">32%</span>
                    </div>
                    <div className="mt-1 flex justify-between">
                      <span>Tier 2 · Direct HTTP</span>
                      <span className="tabular-nums font-medium text-zinc-950">53%</span>
                    </div>
                    <div className="mt-1 flex justify-between">
                      <span>Tier 3 · Browser Fallback</span>
                      <span className="tabular-nums font-medium text-zinc-950">15%</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* TRANSPARENT PRICING */}
        <section id="pricing" className="border-b border-zinc-200 bg-[#FAFAFA]">
          <div className="mx-auto max-w-[1200px] px-6 py-20 lg:px-10 lg:py-24">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-[#1D4ED8]">Pricing</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                Pay only for the execution tier each webpage actually needs.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-zinc-600">
                Transparent usage rates per 1,000 requests—no forced monthly browser seat minimums.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
              {PRICING_TIERS.map((tier) => (
                <div
                  key={tier.name}
                  className={`rounded-xl border bg-white p-6 sm:p-8 flex flex-col justify-between ${
                    tier.highlighted ? 'border-[#1D4ED8]' : 'border-zinc-200'
                  }`}
                >
                  <div>
                    <div className="text-xs font-semibold text-[#1D4ED8]">{tier.name}</div>
                    <p className="mt-1.5 text-sm text-zinc-600">{tier.audience}</p>
                    <div className="mt-5 flex items-baseline gap-2 border-b border-zinc-200 pb-5">
                      <span className="font-mono text-3xl font-bold tabular-nums text-zinc-950">
                        {tier.price}
                      </span>
                      <span className="text-xs text-zinc-500">{tier.cadence}</span>
                    </div>

                    <dl className="mt-5 divide-y divide-zinc-100 text-sm">
                      {tier.limits.map((limit) => (
                        <div key={limit.label} className="flex items-center justify-between py-2.5 gap-3">
                          <dt className="text-xs text-zinc-600">{limit.label}</dt>
                          <dd className="font-mono text-xs font-medium tabular-nums text-zinc-950 text-right">
                            {limit.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  <button
                    type="button"
                    onClick={() => handlePricingAction(tier.name)}
                    className={`mt-7 w-full whitespace-nowrap shrink-0 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors duration-150 ${
                      tier.highlighted
                        ? 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                        : 'border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50'
                    }`}
                  >
                    {tier.cta}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* EARLY ACCESS LEAD CAPTURE */}
        <section id="access" className="bg-white">
          <div className="mx-auto max-w-[1200px] px-6 py-20 lg:px-10 lg:py-24">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-6">
                <p className="text-sm font-medium text-[#1D4ED8]">Get Started</p>
                <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-zinc-950 sm:text-4xl [text-wrap:balance]">
                  Replace fragile scraping pipelines with one adaptive retrieval API.
                </h2>
                <p className="mt-4 max-w-lg text-base leading-relaxed text-zinc-600">
                  Request an API key to benchmark OriginZero against your current headless browser
                  or scraping setup. Includes TypeScript and Python SDKs plus full decision trace
                  headers.
                </p>
              </div>

              <div className="lg:col-span-6">
                <div className="rounded-xl border border-zinc-200 bg-[#FAFAFA] p-6 sm:p-8">
                  {submittedEmail ? (
                    <div className="py-4">
                      <div className="flex items-center gap-2 text-emerald-700">
                        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                        <h3 className="font-display text-lg font-semibold text-zinc-950">
                          Access request received
                        </h3>
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-zinc-600">
                        We registered <span className="font-medium text-zinc-900">{submittedEmail}</span>{' '}
                        for the <span className="font-medium text-zinc-900">{workload}</span> cohort (
                        {volume}).
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSubmittedEmail(null);
                          setEmail('');
                        }}
                        className="mt-5 whitespace-nowrap shrink-0 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100 transition-colors"
                      >
                        Submit another email
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleWaitlistSubmit} className="space-y-4">
                      <div>
                        <label
                          htmlFor="access-email"
                          className="block text-xs font-medium text-zinc-700"
                        >
                          Work email
                        </label>
                        <input
                          id="access-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="engineering@company.com"
                          className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="access-workload"
                            className="block text-xs font-medium text-zinc-700"
                          >
                            Primary workload
                          </label>
                          <select
                            id="access-workload"
                            value={workload}
                            onChange={(e) => setWorkload(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-950 focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
                          >
                            <option>Research & RAG Agents</option>
                            <option>Live Market & Price Monitoring</option>
                            <option>Workflow & Browser Automation</option>
                            <option>Structured Data Pipelines</option>
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="access-volume"
                            className="block text-xs font-medium text-zinc-700"
                          >
                            Monthly volume
                          </label>
                          <select
                            id="access-volume"
                            value={volume}
                            onChange={(e) => setVolume(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-950 focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
                          >
                            <option>Under 100k requests / mo</option>
                            <option>100k – 1M requests / mo</option>
                            <option>1M – 10M requests / mo</option>
                            <option>10M+ requests / mo</option>
                          </select>
                        </div>
                      </div>

                      {formError && (
                        <p role="alert" className="text-xs font-medium text-red-700">
                          {formError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full whitespace-nowrap shrink-0 rounded-lg bg-[#1D4ED8] px-5 py-3 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
                      >
                        {submitting ? 'Submitting...' : 'Request API Access'}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="border-t border-zinc-200 bg-[#FAFAFA]">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-4 px-6 py-8 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between lg:px-10">
          <div className="flex items-center gap-3">
            <OriginZeroLogo className="h-5 w-5 shrink-0" />
            <span className="font-display text-sm font-bold text-zinc-950">OriginZero</span>
            <span>Intelligent web retrieval infrastructure for AI agents</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#why-better" className="hover:text-zinc-900 transition-colors">
              Why OriginZero
            </a>
            <a href="#calculator" className="hover:text-zinc-900 transition-colors">
              Compute Savings
            </a>
            <a href="#router" className="hover:text-zinc-900 transition-colors">
              Router Lab
            </a>
            <a href="#pricing" className="hover:text-zinc-900 transition-colors">
              Pricing
            </a>
            <a href="mailto:hello@originzero.dev" className="hover:text-zinc-900 transition-colors">
              hello@originzero.dev
            </a>
            <span>© 2026 OriginZero</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
