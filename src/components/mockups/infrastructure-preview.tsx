import { useState } from 'react';
import { Cpu, Database, Globe, Layers, ShieldCheck, Terminal, Check } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export type TierKey = 'ghost' | 'lite' | 'edge' | 'live';

interface RoutePreset {
  id: string;
  label: string;
  url: string;
  tier: TierKey;
  tierLabel: string;
  latency: string;
  quality: number;
  freshness: string;
  savings: string;
  reason: string;
  markdown: string;
  json: Record<string, unknown>;
}

const ROUTE_PRESETS: RoutePreset[] = [
  {
    id: 'rss',
    label: 'Hacker News RSS',
    url: 'https://news.ycombinator.com/rss',
    tier: 'lite',
    tierLabel: 'LITE · Feed Stream',
    latency: '42 ms',
    quality: 96,
    freshness: 'Real-time XML',
    savings: '96% compute saved',
    reason: 'Detected native application/rss+xml syndication. Parsed structured feed items directly via undici without browser launch.',
    markdown: `# Hacker News Frontpage\n\n- **Show HN: OriginZero** — Adaptive web retrieval avoiding Chromium overhead for AI agents\n- **Socket-Level SSRF Guards** — Pinning resolved DNS IPv4/IPv6 connections in Node.js\n- **Why 85% of Agent Scrapes Never Need a Browser** — Measuring p50 latency across 1M requests`,
    json: {
      url: 'https://news.ycombinator.com/rss',
      selectedLayer: 'lite_feed',
      latencyMs: 42,
      qualityScore: 96,
      browserAllocated: false,
      itemCount: 30,
    },
  },
  {
    id: 'docs',
    label: 'Stripe API Docs',
    url: 'https://docs.stripe.com/api',
    tier: 'ghost',
    tierLabel: 'GHOST · 304 Cache',
    latency: '1 ms',
    quality: 94,
    freshness: 'ETag Verified (304)',
    savings: '99% compute saved',
    reason: 'Conditional If-None-Match check returned HTTP 304 Not Modified. Reused verified Markdown snapshot in 1ms.',
    markdown: `# Stripe API Reference\n\nThe Stripe API is organized around REST with predictable resource-oriented URLs, JSON request bodies, and standard HTTP response codes.\n\n## Authentication\nAuthenticate requests using your secret key in the Bearer Authorization header.`,
    json: {
      url: 'https://docs.stripe.com/api',
      selectedLayer: 'ghost',
      cacheStatus: 'REVALIDATED_304',
      latencyMs: 1,
      qualityScore: 94,
      browserAllocated: false,
    },
  },
  {
    id: 'wiki',
    label: 'Wikipedia Article',
    url: 'https://en.wikipedia.org/wiki/Web_crawler',
    tier: 'edge',
    tierLabel: 'EDGE · Readability',
    latency: '115 ms',
    quality: 92,
    freshness: 'Direct HTTP Stream',
    savings: '90% compute saved',
    reason: 'Server-rendered HTML passed semantic density gate (92/100). Stripped navigation chrome and emitted clean Markdown.',
    markdown: `# Web crawler\n\nA web crawler, sometimes called a spider or spiderbot, systematically browses the World Wide Web for indexing and agent retrieval.\n\n## Architecture\nStarting from seed URLs, crawlers resolve canonical links, verify robots policies, and extract structured text.`,
    json: {
      url: 'https://en.wikipedia.org/wiki/Web_crawler',
      selectedLayer: 'edge_readability',
      latencyMs: 115,
      qualityScore: 92,
      wordCount: 2480,
      browserAllocated: false,
    },
  },
  {
    id: 'spa',
    label: 'Linear Changelog (SPA)',
    url: 'https://linear.app/changelog',
    tier: 'live',
    tierLabel: 'LIVE · Chromium',
    latency: '890 ms',
    quality: 89,
    freshness: 'Hydrated DOM',
    savings: 'Allocated on demand',
    reason: 'Detected unhydrated client root shell (<div id="root"></div>). Escalated to isolated Playwright context with subrequest firewall.',
    markdown: `# Linear Changelog\n\n## Real-time Agent Workflows & Sub-issues\n- Instant command-menu indexing across workspaces\n- Ephemeral guest access and structured webhook triggers`,
    json: {
      url: 'https://linear.app/changelog',
      selectedLayer: 'live_browser',
      latencyMs: 890,
      qualityScore: 89,
      domHydrated: true,
      browserAllocated: true,
    },
  },
];

const PIPELINE_TIERS: {
  key: TierKey;
  name: string;
  role: string;
  icon: typeof Database;
  metric: string;
  colorClass: string;
  activeClass: string;
}[] = [
  {
    key: 'ghost',
    name: 'GHOST',
    role: 'Edge Cache & 304',
    icon: Database,
    metric: '1 ms',
    colorClass: 'text-emerald-600',
    activeClass: 'border-emerald-500/50 bg-emerald-50/60 ring-1 ring-emerald-500/20 text-emerald-950',
  },
  {
    key: 'lite',
    name: 'LITE',
    role: 'Direct HTTP & RSS',
    icon: Layers,
    metric: '42 ms',
    colorClass: 'text-sky-600',
    activeClass: 'border-sky-500/50 bg-sky-50/60 ring-1 ring-sky-500/20 text-sky-950',
  },
  {
    key: 'edge',
    name: 'EDGE',
    role: 'Semantic Quality',
    icon: Cpu,
    metric: '115 ms',
    colorClass: 'text-violet-600',
    activeClass: 'border-violet-500/50 bg-violet-50/60 ring-1 ring-violet-500/20 text-violet-950',
  },
  {
    key: 'live',
    name: 'LIVE',
    role: 'Playwright Sandbox',
    icon: Globe,
    metric: '890 ms',
    colorClass: 'text-amber-600',
    activeClass: 'border-amber-500/50 bg-amber-50/60 ring-1 ring-amber-500/20 text-amber-950',
  },
];

export function InfrastructurePreview() {
  const [selectedId, setSelectedId] = useState<string>('rss');
  const [viewMode, setViewMode] = useState<'markdown' | 'json'>('markdown');
  const [copied, setCopied] = useState(false);

  const active = ROUTE_PRESETS.find((r) => r.id === selectedId) ?? ROUTE_PRESETS[0];

  const handleCopy = () => {
    const text =
      viewMode === 'markdown'
        ? active.markdown
        : JSON.stringify(active.json, null, 2);
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card text-left shadow-soft">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/60 px-4 py-2.5">
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-slate-300" />
            <span className="size-2.5 rounded-full bg-slate-300" />
            <span className="size-2.5 rounded-full bg-slate-300" />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-center">
          <div className="flex max-w-md items-center gap-2 rounded-md border border-border bg-background px-3 py-1 font-mono text-[11px] text-foreground shadow-subtle">
            <ShieldCheck className="size-3.5 text-brand-accent shrink-0" aria-hidden="true" />
            <span className="truncate">{active.url}</span>
          </div>
        </div>

        <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline text-right shrink-0">
          POST /api/retrieve
        </span>
      </div>

      {/* Main Console Grid */}
      <div className="grid lg:grid-cols-[220px_1fr]">
        {/* Left Target Selector Rail */}
        <aside className="border-b border-border bg-muted/30 p-3 lg:border-r lg:border-b-0">
          <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-muted-foreground font-semibold">
            Sample Targets
          </p>
          <div className="mt-2 flex flex-row gap-1.5 overflow-x-auto lg:flex-col">
            {ROUTE_PRESETS.map((preset) => {
              const isSelected = preset.id === active.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setSelectedId(preset.id)}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                    isSelected
                      ? 'bg-card font-medium text-foreground shadow-subtle ring-1 ring-border border-l-2 border-l-brand-accent'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  )}
                >
                  <span className="truncate">{preset.label}</span>
                  <span className="font-mono text-[10px] text-brand-accent font-semibold tabular-nums shrink-0">
                    {preset.latency}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 hidden rounded-lg border border-border bg-card p-3 lg:block shadow-subtle">
            <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
              Active Route Policy
            </p>
            <p className="mt-1 text-xs font-semibold text-foreground">{active.savings}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Automatic layer selection without manual scraping rules.
            </p>
          </div>
        </aside>

        {/* Right Execution & Output Canvas */}
        <div className="min-w-0 p-4 sm:p-5">
          {/* 4-Tier Pipeline Strip */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PIPELINE_TIERS.map((tier) => {
              const Icon = tier.icon;
              const isActive = active.tier === tier.key;
              return (
                <div
                  key={tier.key}
                  className={cn(
                    'rounded-xl border p-2.5 transition-all duration-150',
                    isActive
                      ? tier.activeClass
                      : 'border-border bg-background/50 opacity-60'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold">
                      <Icon className={cn('size-3.5', isActive ? tier.colorClass : 'text-muted-foreground')} />
                      <span>{tier.name}</span>
                    </span>
                    {isActive && <Check className="size-3.5 text-current shrink-0" aria-hidden="true" />}
                  </div>
                  <p className="mt-0.5 text-[10px] text-muted-foreground truncate">{tier.role}</p>
                </div>
              );
            })}
          </div>

          {/* Metrics Row (Tabular Numerals) */}
          <div className="mt-3.5 grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-4">
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Layer Selected</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-foreground">{active.tierLabel}</p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Execution Latency</p>
              <p className="mt-0.5 font-mono text-xs font-bold tabular-nums text-brand-accent">{active.latency}</p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Extraction Score</p>
              <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">{active.quality} / 100</p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Source Freshness</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-foreground truncate">{active.freshness}</p>
            </div>
          </div>

          {/* Routing Trace Explanation */}
          <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
            <span className="font-mono font-semibold text-foreground">Routing trace: </span>
            {active.reason}
          </p>

          {/* Output Format Switcher + Clean Payload Frame */}
          <div className="mt-3.5 overflow-hidden rounded-xl border border-border bg-background">
            <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewMode('markdown')}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                    viewMode === 'markdown'
                      ? 'bg-card text-foreground shadow-subtle ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  Markdown
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('json')}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                    viewMode === 'json'
                      ? 'bg-card text-foreground shadow-subtle ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  JSON Response
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
                >
                  {copied ? 'Copied!' : 'Copy Payload'}
                </button>
                <span className="hidden items-center gap-1.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                  <Terminal className="size-3 text-brand-accent" aria-hidden="true" />
                  Zero boilerplate
                </span>
              </div>
            </div>

            <pre className="max-h-40 overflow-y-auto p-3.5 font-mono text-[11px] leading-relaxed text-foreground/90 whitespace-pre-wrap select-all">
              {viewMode === 'markdown'
                ? active.markdown
                : JSON.stringify(active.json, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
