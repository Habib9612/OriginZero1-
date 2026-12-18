import { Check } from 'lucide-react';
import { Reveal } from '@/src/components/shared/reveal';
import { SectionHeading } from '@/src/components/shared/section-heading';
import { featuresData, type FeatureVisual } from '@/src/data/home';
import { cn } from '@/src/lib/utils';

const spans = [
  'lg:col-span-4',
  'lg:col-span-2',
  'lg:col-span-2',
  'lg:col-span-2',
  'lg:col-span-2',
];

export function Features() {
  return (
    <section id="features" className="scroll-mt-20 bg-white py-20 sm:py-28">
      <div className="container-page">
        <SectionHeading
          eyebrow={featuresData.eyebrow}
          title={featuresData.title}
          description={featuresData.description}
        />

        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-6">
          {featuresData.items.map((item, i) => {
            return (
              <Reveal
                key={item.title}
                delay={i * 0.04}
                className={cn(spans[i] ?? 'lg:col-span-2', i === 0 && 'sm:col-span-2')}
              >
                <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-border bg-white text-foreground shadow-subtle transition-all duration-200 card-interactive">
                  <FeatureArt visual={item.visual} />
                  <div className="flex flex-1 flex-col gap-2.5 p-6 sm:p-7">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-brand-accent">
                        0{i + 1}
                      </span>
                      <span className="h-px flex-1 bg-border" aria-hidden="true" />
                    </div>
                    <h3 className="mt-1 font-display text-lg font-semibold tracking-tight text-foreground">
                      {item.title}
                    </h3>
                    <p className="text-[0.95rem] leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </article>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function FeatureArt({ visual }: { visual: FeatureVisual }) {
  return (
    <div
      aria-hidden="true"
      className="relative h-48 overflow-hidden border-b border-border bg-dot-architecture sm:h-52"
    >
      {visual === 'routing' && <RoutingArt />}
      {visual === 'cache' && <CacheArt />}
      {visual === 'python' && <PythonArt />}
      {visual === 'browser' && <BrowserArt />}
      {visual === 'security' && <SecurityArt />}
    </div>
  );
}

function RoutingArt() {
  const tiers = [
    { label: 'GHOST Cache', share: 32, latency: '1 ms', bar: 'bg-brand-accent' },
    { label: 'LITE HTTP / Feeds', share: 53, latency: '42 ms', bar: 'bg-primary' },
    { label: 'EDGE Readability', share: 78, latency: '115 ms', bar: 'bg-slate-600' },
    { label: 'LIVE Chromium', share: 15, latency: '890 ms', bar: 'bg-slate-300' },
  ];
  return (
    <div className="relative z-10 flex h-full flex-col justify-between p-6">
      <div className="flex items-baseline justify-between">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Browser sessions avoided
          </p>
          <p className="mt-1 font-display text-3xl font-bold tracking-tight tabular-nums text-foreground">
            85.0%
          </p>
        </div>
        <span className="font-mono text-[11px] font-semibold text-brand-accent">
          4-tier dispatch
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {tiers.map((t) => (
          <li key={t.label} className="flex items-center gap-3 text-[11px]">
            <span className="w-28 truncate font-mono text-foreground">{t.label}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/90">
              <span className={cn('block h-full rounded-full', t.bar)} style={{ width: `${t.share}%` }} />
            </span>
            <span className="w-12 text-right font-mono font-medium tabular-nums text-foreground">{t.latency}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CacheArt() {
  return (
    <div className="relative z-10 flex h-full flex-col justify-between p-6">
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-white font-mono text-xs shadow-subtle">
        <div className="flex items-center justify-between px-3.5 py-2.5">
          <span className="text-muted-foreground">If-None-Match</span>
          <span className="font-semibold text-brand-accent">304 Not Modified</span>
        </div>
        <div className="px-3.5 py-2.5 text-foreground truncate">
          etag: "6d8f-api-v1-verified"
        </div>
        <div className="flex items-center justify-between bg-[#F8FAFC] px-3.5 py-2 text-[11px] text-muted-foreground">
          <span>Payload egress</span>
          <span className="font-semibold tabular-nums text-foreground">0 bytes · 1 ms</span>
        </div>
      </div>
    </div>
  );
}

function PythonArt() {
  const engines = [
    { name: 'Trafilatura', role: 'Article extraction' },
    { name: 'Crawl4AI', role: 'Markdown synthesis' },
    { name: 'Scrapling', role: 'Adaptive selectors' },
  ];
  return (
    <div className="relative z-10 flex h-full flex-col justify-center p-6">
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-white shadow-subtle">
        {engines.map((e) => (
          <div key={e.name} className="flex items-center justify-between px-3.5 py-2.5">
            <span className="text-xs font-semibold text-foreground">{e.name}</span>
            <span className="font-mono text-[11px] text-muted-foreground">{e.role}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function BrowserArt() {
  return (
    <div className="relative z-10 flex h-full flex-col justify-between p-6">
      <div className="rounded-lg border border-border bg-white p-3.5 shadow-subtle space-y-1.5">
        <div className="flex items-center justify-between text-xs font-semibold text-foreground">
          <span>Isolated BrowserContext</span>
          <span className="font-mono text-[10px] font-semibold text-brand-accent">L3</span>
        </div>
        <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
          Images, fonts &amp; trackers blocked · DOM hydrated
        </p>
      </div>
      <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground">
        <Check className="size-3.5 text-brand-accent shrink-0" />
        <span>Allocated only when static HTML fails</span>
      </div>
    </div>
  );
}

function SecurityArt() {
  const checks = [
    { label: 'DNS socket pinning', state: 'Verified' },
    { label: 'RFC1918 & metadata block', state: 'Enforced' },
    { label: 'Playwright context.route', state: 'Active' },
  ];
  return (
    <div className="relative z-10 flex h-full flex-col justify-center p-6">
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-white shadow-subtle">
        {checks.map((c) => (
          <div key={c.label} className="flex items-center justify-between gap-2.5 px-3.5 py-2.5">
            <span className="text-xs font-medium text-foreground truncate">{c.label}</span>
            <span className="font-mono text-[10px] font-semibold text-brand-accent">{c.state}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
