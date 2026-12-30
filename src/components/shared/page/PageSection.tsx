/**
 * PageSection
 *
 * Consistent inner-page section wrapper with OriginZero's max width (1552px),
 * generous vertical rhythm, optional alternating surface tone, and section header.
 *
 * Demo / Usage:
 *   <PageSection
 *     tone="stone"
 *     eyebrow="Capabilities"
 *     title="Everything your agents need to stay grounded."
 *     description="From cache hits to sandboxed browser runs."
 *   >
 *     <BentoGrid>...</BentoGrid>
 *   </PageSection>
 */
import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export interface PageSectionProps {
  id?: string;
  tone?: 'white' | 'stone' | 'indigo' | 'ink' | 'lime';
  eyebrow?: string;
  title?: ReactNode;
  description?: ReactNode;
  align?: 'left' | 'center';
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  bordered?: boolean;
}

export function PageSection({
  id,
  tone = 'white',
  eyebrow,
  title,
  description,
  align = 'left',
  children,
  className,
  innerClassName,
  bordered = true,
}: PageSectionProps) {
  const toneClass =
    tone === 'ink'
      ? 'bg-oz-ink text-oz-white'
      : tone === 'indigo'
        ? 'bg-oz-indigo text-oz-white'
        : tone === 'lime'
          ? 'bg-oz-lime text-oz-ink'
          : tone === 'stone'
            ? 'bg-oz-stone text-oz-ink'
            : 'bg-oz-white text-oz-ink';

  const borderClass = bordered
    ? tone === 'ink' || tone === 'indigo'
      ? 'border-t border-oz-white/10'
      : 'border-t border-oz-line'
    : '';

  const eyebrowClass =
    tone === 'ink'
      ? 'text-oz-lime'
      : tone === 'indigo'
        ? 'text-oz-lime'
        : tone === 'lime'
          ? 'text-oz-ink'
          : 'text-oz-indigo';

  const descClass =
    tone === 'ink' || tone === 'indigo'
      ? 'text-oz-inverse-muted'
      : tone === 'lime'
        ? 'text-oz-ink/80'
        : 'text-oz-muted';

  return (
    <section id={id} className={cn('w-full', toneClass, borderClass, className)}>
      <div className={cn('mx-auto w-full max-w-[1552px] px-5 py-16 md:px-8 md:py-24', innerClassName)}>
        {(eyebrow || title || description) && (
          <div
            className={cn(
              'mb-10 max-w-[760px] md:mb-14',
              align === 'center' && 'mx-auto text-center'
            )}
          >
            {eyebrow && (
              <p
                className={cn(
                  'm-0 mb-3 text-xs font-semibold tracking-[0.14em] uppercase',
                  eyebrowClass
                )}
              >
                {eyebrow}
              </p>
            )}
            {title && (
              <h2 className="m-0 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.1] font-semibold tracking-[-0.03em] [text-wrap:balance]">
                {title}
              </h2>
            )}
            {description && (
              <p className={cn('mt-4 mb-0 text-base leading-[1.6] md:text-lg', descClass)}>
                {description}
              </p>
            )}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
