/**
 * SectionBand
 *
 * Full-width alternating surface wrapper (white / stone / ink / mist) so long
 * dashboard sections have clear visual rhythm instead of endless stacked cards.
 * Zero extra deps, sharp corners, OriginZero token utilities only.
 */
import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export interface SectionBandProps {
  id?: string;
  surface?: 'white' | 'stone' | 'mist' | 'ink';
  eyebrow?: string;
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  bordered?: boolean;
  compact?: boolean;
  className?: string;
}

export function SectionBand({
  id,
  surface = 'white',
  eyebrow,
  title,
  description,
  actions,
  children,
  bordered = true,
  compact = false,
  className,
}: SectionBandProps) {
  const surfaceClass =
    surface === 'ink'
      ? 'bg-oz-ink text-oz-white'
      : surface === 'stone'
        ? 'bg-oz-stone text-oz-ink'
        : surface === 'mist'
          ? 'bg-oz-mist text-oz-ink'
          : 'bg-oz-white text-oz-ink';

  const borderClass = bordered
    ? surface === 'ink'
      ? 'border border-oz-white/15'
      : 'border border-oz-line'
    : '';

  const eyebrowClass = surface === 'ink' ? 'text-oz-lime' : 'text-oz-indigo';
  const descClass = surface === 'ink' ? 'text-oz-inverse-muted' : 'text-oz-muted';
  const headerBorder = surface === 'ink' ? 'border-oz-white/10' : 'border-oz-line';

  return (
    <section
      id={id}
      className={cn(
        'w-full rounded-none',
        surfaceClass,
        borderClass,
        compact ? 'p-4 md:p-5' : 'p-5 md:p-7',
        className
      )}
    >
      {(eyebrow || title || description || actions) && (
        <div
          className={cn(
            'mb-5 flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between',
            headerBorder
          )}
        >
          <div className="min-w-0 max-w-[70ch]">
            {eyebrow && (
              <p
                className={cn(
                  'm-0 mb-1.5 font-mono text-[10px] font-semibold tracking-[0.14em] uppercase',
                  eyebrowClass
                )}
              >
                {eyebrow}
              </p>
            )}
            {title && (
              <h3 className="m-0 text-lg font-semibold leading-snug tracking-[-0.02em] md:text-xl">
                {title}
              </h3>
            )}
            {description && (
              <p className={cn('mt-1 mb-0 text-xs leading-relaxed md:text-sm', descClass)}>
                {description}
              </p>
            )}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
