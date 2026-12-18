import { useState } from 'react';
import { SectionHeading } from '@/src/components/shared/section-heading';
import { ComputeSavingsCalculator } from '@/src/components/ComputeSavingsCalculator';
import { cn } from '@/src/lib/utils';

interface TierDetail {
  id: string;
  name: string;
  role: string;
  headline: string;
  mechanism: string;
  latencyRange: string;
  unitCost: string;
  typicalShare: string;
  idealFor: string[];
  techStack: string;
}

const TIERS: TierDetail[] = [
  {
    id: 'ghost',
    name: 'GHOST',
    role: 'Reuse · Cache & 304',
    headline: 'Cryptographic Edge Cache & Conditional Revalidation',
    mechanism:
      'GHOST checks tenant-partitioned Valkey and bounded LRU caches using SHA-256 URL hashes. When TTL expires, conditional If-None-Match requests return 304 Not Modified in 1ms with zero payload egress.',
    latencyRange: '1 – 5 ms',
    unitCost: '$0.12 / 1k',
    typicalShare: '32% of production requests',
    idealFor: [
      'Repeated agent research queries',
      'Documentation and API references',
      'High-frequency changelog polling',
      'Cached syndication feeds',
    ],
    techStack: 'Valkey / Redis · Bounded LRU · SHA-256 · HTTP 304',
  },
  {
    id: 'lite',
    name: 'LITE',
    role: 'Fetch · HTTP & Feeds',
    headline: 'Streaming HTTP & Syndication Discovery',
    mechanism:
      'LITE streams HTTP payloads directly over undici with socket-level DNS pinning to guarantee SSRF isolation. Native RSS 2.0, Atom, and JSON payloads are parsed immediately without DOM rendering.',
    latencyRange: '35 – 75 ms',
    unitCost: '$0.12 – $0.28 / 1k',
    typicalShare: '53% of production requests',
    idealFor: [
      'Server-rendered articles & blogs',
      'RSS, Atom, and JSON feeds',
      'Static documentation portals',
      'Public REST payloads',
    ],
    techStack: 'undici · fast-xml-parser · Socket DNS Pinning',
  },
  {
    id: 'edge',
    name: 'EDGE',
    role: 'Extract · Semantic Gate',
    headline: 'Deterministic Readability & Quality Scoring',
    mechanism:
      'EDGE processes HTML through Mozilla Readability, Turndown Markdown, and the Python Trafilatura / Crawl4AI sidecar. It grades content density (0–100) and upgrades to alternate feeds when present.',
    latencyRange: '80 – 150 ms',
    unitCost: '$0.28 / 1k',
    typicalShare: 'Evaluates 100% of HTML pages',
    idealFor: [
      'Ad-heavy news & editorial pages',
      'Product specs & long-form prose',
      'Token-optimized LLM Markdown',
      'Structured JSON-LD extraction',
    ],
    techStack: 'linkedom · @mozilla/readability · Turndown · Trafilatura',
  },
  {
    id: 'live',
    name: 'LIVE',
    role: 'Browser · Playwright',
    headline: 'Isolated Chromium Contexts on Demand',
    mechanism:
      'LIVE launches ephemeral Playwright BrowserContexts only when EDGE detects client-side hydration shells. In-page subrequests pass through context.route SSRF firewalls while heavy media is blocked.',
    latencyRange: '800 – 1,400 ms',
    unitCost: '$2.40 / 1k',
    typicalShare: '15% of production requests',
    idealFor: [
      'Client-rendered React & Next.js SPAs',
      'Interactive dashboards & changelogs',
      'Authenticated or dynamic DOM state',
      'JavaScript-dependent web apps',
    ],
    techStack: 'Playwright Chromium · Subrequest SSRF Firewall',
  },
];

const TIER_COLORS: Record<string, { badge: string; text: string; topBar: string; activeBorder: string }> = {
  ghost: {
    badge: 'bg-indigo-50 text-brand-accent border-brand-accent/25',
    text: 'text-brand-accent',
    topBar: 'border-t-brand-accent',
    activeBorder: 'border-brand-accent/50 shadow-soft',
  },
  lite: {
    badge: 'bg-indigo-50 text-brand-accent border-brand-accent/25',
    text: 'text-brand-accent',
    topBar: 'border-t-brand-accent',
    activeBorder: 'border-brand-accent/50 shadow-soft',
  },
  edge: {
    badge: 'bg-indigo-50 text-brand-accent border-brand-accent/25',
    text: 'text-brand-accent',
    topBar: 'border-t-brand-accent',
    activeBorder: 'border-brand-accent/50 shadow-soft',
  },
  live: {
    badge: 'bg-indigo-50 text-brand-accent border-brand-accent/25',
    text: 'text-brand-accent',
    topBar: 'border-t-brand-accent',
    activeBorder: 'border-brand-accent/50 shadow-soft',
  },
};

export function ArchitectureSection() {
  const [mode, setMode] = useState<'pipeline' | 'savings'>('pipeline');
  const [selectedTierId, setSelectedTierId] = useState<string>('ghost');

  const activeTier = TIERS.find((t) => t.id === selectedTierId) ?? TIERS[0];
  const activeColor = TIER_COLORS[activeTier.id] || TIER_COLORS.ghost;

  return (
    <section id="architecture" className="scroll-mt-20 border-t border-border py-20 sm:py-24 bg-white">
      <div className="container-page">
        <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-end">
          <SectionHeading
            align="left"
            eyebrow="Intelligence Engine"
            title="Not every web request needs a browser."
            description="OriginZero orchestrates four progressive execution layers so your agents pay for headless Chromium only when JavaScript rendering is genuinely required."
          />

          {/* Interactive View Segmented Control */}
          <div
            role="tablist"
            aria-label="Architecture view"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-secondary p-1 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pipeline'}
              onClick={() => setMode('pipeline')}
              className={cn(
                'rounded-md px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                mode === 'pipeline'
                  ? 'bg-primary text-primary-foreground shadow-subtle'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              4-Tier Pipeline
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'savings'}
              onClick={() => setMode('savings')}
              className={cn(
                'rounded-md px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                mode === 'savings'
                  ? 'bg-primary text-primary-foreground shadow-subtle'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Compute Savings Model
            </button>
          </div>
        </div>

        {mode === 'pipeline' ? (
          <div className="mt-12 space-y-5">
            {/* Tier Selector Rail */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {TIERS.map((tier) => {
                const isSelected = tier.id === activeTier.id;
                const colors = TIER_COLORS[tier.id] || TIER_COLORS.ghost;
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setSelectedTierId(tier.id)}
                    className={cn(
                      'rounded-xl border border-t-2 p-4 sm:p-5 text-left transition-all duration-150 cursor-pointer',
                      isSelected
                        ? cn('bg-white', colors.topBar, colors.activeBorder)
                        : 'border-border border-t-border bg-secondary/50 hover:bg-white hover:border-slate-300'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn('font-mono text-xs font-bold tracking-tight', isSelected ? colors.text : 'text-foreground')}>
                        {tier.name}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-muted-foreground font-semibold">
                        {tier.latencyRange}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground">{tier.role}</p>
                  </button>
                );
              })}
            </div>

            {/* Tier Spotlight Panel */}
            <div className="rounded-xl border border-border bg-white p-6 shadow-subtle sm:p-8 lg:p-10">
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
                <div className="space-y-4 lg:col-span-7">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-md border px-2.5 py-0.5 font-mono text-xs font-semibold',
                      activeColor.badge
                    )}
                  >
                    {activeTier.name} · {activeTier.role}
                  </span>
                  <h3 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                    {activeTier.headline}
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                    {activeTier.mechanism}
                  </p>

                  <div className="border-t border-border pt-5">
                    <h4 className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                      Ideal Workloads
                    </h4>
                    <ul className="mt-3 grid grid-cols-1 divide-y divide-border overflow-hidden rounded-lg border border-border bg-[#F8FAFC] text-xs text-foreground sm:grid-cols-2 sm:divide-x">
                      {activeTier.idealFor.map((item) => (
                        <li key={item} className="px-3.5 py-2.5">
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-[#F8FAFC] p-6 text-foreground lg:col-span-5">
                  <p className="border-b border-border pb-3 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                    Execution Specifications
                  </p>
                  <dl className="mt-4 space-y-3 font-mono text-xs">
                    <div className="flex justify-between border-b border-border pb-2.5">
                      <dt className="text-muted-foreground">Latency Profile</dt>
                      <dd className="font-semibold tabular-nums text-foreground">{activeTier.latencyRange}</dd>
                    </div>
                    <div className="flex justify-between border-b border-border pb-2.5">
                      <dt className="text-muted-foreground">Unit Cost</dt>
                      <dd className="font-semibold tabular-nums text-brand-accent">{activeTier.unitCost}</dd>
                    </div>
                    <div className="flex justify-between border-b border-border pb-2.5">
                      <dt className="text-muted-foreground">Traffic Share</dt>
                      <dd className="font-semibold text-foreground">{activeTier.typicalShare}</dd>
                    </div>
                    <div className="pt-1">
                      <dt className="text-muted-foreground">Runtime Stack</dt>
                      <dd className="mt-2 rounded-lg border border-border bg-white px-3 py-2.5 text-[11px] leading-relaxed text-foreground">
                        {activeTier.techStack}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-12">
            <ComputeSavingsCalculator />
          </div>
        )}
      </div>
    </section>
  );
}
