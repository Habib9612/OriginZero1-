import { Quote } from 'lucide-react';
import { Reveal } from '@/src/components/shared/reveal';
import { SectionHeading } from '@/src/components/shared/section-heading';
import { benchmarkStats, testimonialsData } from '@/src/data/home';
import { cn } from '@/src/lib/utils';

function initials(name: string) {
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2);
}

export function Testimonials() {
  const [featured, ...rest] = testimonialsData.items;

  return (
    <section id="customers" className="scroll-mt-20 border-t border-border bg-white py-20 sm:py-28">
      <div className="container-page">
        {/* 4-Column Telemetry Stats Strip */}
        <dl className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-white shadow-subtle lg:grid-cols-4 lg:divide-y-0">
          {benchmarkStats.map((s, idx) => (
            <div key={s.label} className="flex flex-col-reverse gap-1.5 p-6 sm:p-8">
              <dt className="text-sm text-muted-foreground">{s.label}</dt>
              <dd
                className={cn(
                  'font-display text-3xl font-semibold tracking-[-0.03em] tabular-nums sm:text-4xl',
                  idx === 0 ? 'text-brand-accent' : 'text-foreground'
                )}
              >
                {s.value}
              </dd>
            </div>
          ))}
        </dl>

        <SectionHeading
          className="mt-20 sm:mt-24"
          eyebrow={testimonialsData.eyebrow}
          title={testimonialsData.title}
        />

        <div className="mt-14 grid gap-5 lg:grid-cols-3">
          <Reveal className="lg:row-span-2">
            <figure className="relative flex h-full flex-col justify-between overflow-hidden rounded-xl border border-border bg-[#F8FAFC] p-8 text-foreground shadow-subtle card-interactive sm:p-10">
              <Quote className="size-7 text-brand-accent" aria-hidden="true" />
              <blockquote className="mt-6 text-xl leading-snug font-medium text-foreground sm:text-2xl">
                “{featured.quote}”
              </blockquote>
              <figcaption className="mt-10 flex items-center gap-3">
                <Avatar name={featured.name} className="size-11" highlight />
                <span>
                  <span className="block text-sm font-semibold text-foreground">{featured.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {featured.role}, {featured.company}
                  </span>
                </span>
              </figcaption>
            </figure>
          </Reveal>

          {rest.map((t, i) => (
            <Reveal key={t.name} delay={0.05 * (i + 1)}>
              <figure className="flex h-full flex-col justify-between rounded-xl border border-border bg-white p-7 shadow-subtle card-interactive">
                <blockquote className="text-[0.95rem] leading-relaxed text-foreground">
                  “{t.quote}”
                </blockquote>
                <figcaption className="mt-6 flex items-center gap-3">
                  <Avatar name={t.name} />
                  <span>
                    <span className="block text-sm font-semibold text-foreground">{t.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t.role}, {t.company}
                    </span>
                  </span>
                </figcaption>
              </figure>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function Avatar({
  name,
  className,
  highlight = false,
}: {
  name: string;
  className?: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold',
        highlight
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-secondary text-foreground',
        className
      )}
    >
      {initials(name)}
    </div>
  );
}
