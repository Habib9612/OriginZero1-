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
    <section id="customers" className="scroll-mt-20 border-t border-[#EAEAEA] bg-[#FFFFFF] py-20 sm:py-28">
      <div className="container-page">
        {/* 4-Column Stats Band */}
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-[#EAEAEA] bg-[#EAEAEA] lg:grid-cols-4">
          {benchmarkStats.map((s) => (
            <div key={s.label} className="flex flex-col-reverse gap-1.5 bg-[#FFFFFF] p-6 sm:p-8">
              <dt className="text-sm text-[#6B7280]">{s.label}</dt>
              <dd className="font-display text-3xl font-semibold tracking-[-0.03em] tabular-nums text-[#111111] sm:text-4xl">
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

        <div className="mt-14 grid gap-4 lg:grid-cols-3">
          <Reveal className="lg:row-span-2">
            <figure className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-8 text-[#111111] sm:p-10">
              <Quote className="size-7 text-[#111111]" aria-hidden="true" />
              <blockquote className="mt-6 text-xl leading-snug font-medium text-[#111111] sm:text-2xl">
                “{featured.quote}”
              </blockquote>
              <figcaption className="mt-10 flex items-center gap-3">
                <Avatar name={featured.name} className="size-11" />
                <span>
                  <span className="block text-sm font-semibold text-[#111111]">{featured.name}</span>
                  <span className="block text-xs text-[#6B7280]">
                    {featured.role}, {featured.company}
                  </span>
                </span>
              </figcaption>
            </figure>
          </Reveal>

          {rest.map((t, i) => (
            <Reveal key={t.name} delay={0.05 * (i + 1)}>
              <figure className="flex h-full flex-col justify-between rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-7">
                <blockquote className="text-[0.95rem] leading-relaxed text-[#111111]">
                  “{t.quote}”
                </blockquote>
                <figcaption className="mt-6 flex items-center gap-3">
                  <Avatar name={t.name} />
                  <span>
                    <span className="block text-sm font-semibold text-[#111111]">{t.name}</span>
                    <span className="block text-xs text-[#6B7280]">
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

function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full bg-[#111111] text-xs font-semibold text-[#FFFFFF]',
        className
      )}
    >
      {initials(name)}
    </span>
  );
}
