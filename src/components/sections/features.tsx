import { Check, Cpu, Database, Globe, Layers, ShieldCheck } from 'lucide-react';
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
    <section id="features" className="scroll-mt-20 border-t border-border py-20 sm:py-28">
      <div className="container-page">
        <SectionHeading
          eyebrow={featuresData.eyebrow}
          title={featuresData.title}
          description={featuresData.description}
        />

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {featuresData.items.map((item, i) => {
            const Icon = item.icon;
            return (
              <Reveal
                key={item.title}
                delay={i * 0.05}
                className={cn(spans[i] ?? 'lg:col-span-2', i === 0 && 'sm:col-span-2')}
              >
                <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card p-6 shadow-soft transition-shadow hover:shadow-float sm:p-7">
                  <FeatureArt visual={item.visual} />
                  <div className="mt-6 flex flex-col gap-2.5">
                    <span className="flex size-9 items-center justify-center rounded-lg border border-brand-accent/20 bg-brand-accent/10 text-brand-accent">
                      <Icon className="size-[1.1rem]" aria-hidden="true" />
                    </span>
                    <h3 className="text-lg font-semibold tracking-tight text-foreground">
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
      className="relative h-44 overflow-hidden rounded-xl border border-border bg-secondary sm:h-48"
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
    { label: 'GHOST Cache', share: 32, latency: '1 ms', bar: 'bg-emerald-500' },
    { label: 'LITE HTTP / Feeds', share: 53, latency: '42 ms', bar: 'bg-sky-500' },
    { label: 'EDGE Readability', share: 78, latency: '115 ms', bar: 'bg-violet-500' },
    { label: 'LIVE Chromium', share: 15, latency: '890 ms', bar: 'bg-amber-500' },
  ];
  return (
    <div className="absolute inset-0 flex flex-col justify-between p-5">
      <div className="flex items-baseline justify-between">
        <div>
          <p className="text-[11px] font-mono text-muted-foreground">Browser sessions avoided</p>
          <p className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums text-foreground">85.0%</p>
        </div>
        <span className="font-mono text-[11px] font-semibold text-brand-accent">4-tier dispatch</span>
      </div>
      <ul className="flex flex-col gap-2">
        {tiers.map((t) => (
          <li key={t.label} className="flex items-center gap-3 text-[11px]">
            <span className="w-28 truncate font-mono text-muted-foreground">{t.label}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
              <span className={cn('block h-full rounded-full', t.bar)} style={{ width: `${t.share}%` }} />
            </span>
            <span className="w-12 text-right font-mono tabular-nums text-foreground">{t.latency}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CacheArt() {
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-2.5 p-5">
      <div className="rounded-lg border border-border bg-card p-3 shadow-subtle">
        <div className="flex items-center justify-between text-[11px] font-mono">
          <span className="text-muted-foreground">If-None-Match</span>
          <span className="text-emerald-600 font-semibold">304 Not Modified</span>
        </div>
        <p className="mt-1.5 font-mono text-xs text-foreground truncate">
          etag: "6d8f-api-v1-verified"
        </p>
      </div>
      <div className="flex items-center justify-between px-1 text-[11px] font-mono text-muted-foreground">
        <span>Payload egress</span>
        <span className="text-foreground font-semibold tabular-nums">0 bytes · 1 ms</span>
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
    <div className="absolute inset-0 flex flex-col justify-center gap-2 p-5">
      {engines.map((e) => (
        <div
          key={e.name}
          className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 shadow-subtle"
        >
          <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
            <Layers className="size-3.5 text-violet-600" />
            {e.name}
          </span>
          <span className="font-mono text-[10px] text-muted-foreground">{e.role}</span>
        </div>
      ))}
    </div>
  );
}

function BrowserArt() {
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-2.5 p-5">
      <div className="rounded-lg border border-border bg-card p-3 shadow-subtle">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <Globe className="size-3.5 text-amber-600" />
          <span>Isolated BrowserContext</span>
        </div>
        <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
          Images, fonts & trackers blocked · DOM hydrated
        </p>
      </div>
      <div className="flex items-center gap-2 px-1 text-[11px] font-mono text-muted-foreground">
        <Check className="size-3.5 text-emerald-600" />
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
    <div className="absolute inset-0 flex flex-col justify-center gap-2 p-5">
      {checks.map((c) => (
        <div
          key={c.label}
          className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 shadow-subtle"
        >
          <ShieldCheck className="size-3.5 text-brand-accent shrink-0" />
          <span className="text-xs font-medium text-foreground truncate">{c.label}</span>
          <span className="ml-auto font-mono text-[10px] font-medium text-emerald-600">{c.state}</span>
        </div>
      ))}
    </div>
  );
}
