/**
 * BentoGrid & BentoItem
 *
 * Pattern adapted from Magic UI `bento-grid` (https://github.com/magicuidesign/magic-ui),
 * restyled to OriginZero tokens and 12-column responsive layout matching agents-bento.tsx.
 * Collapses cleanly to a single column on mobile (375px).
 *
 * Demo / Usage:
 *   <BentoGrid>
 *     <BentoItem span="wide">
 *       <FeatureCard ... />
 *     </BentoItem>
 *     <BentoItem span="narrow">
 *       <FeatureCard ... />
 *     </BentoItem>
 *   </BentoGrid>
 */
import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export interface BentoGridProps {
  children: ReactNode;
  className?: string;
  columns?: 2 | 3 | 12;
}

export function BentoGrid({ children, className, columns = 12 }: BentoGridProps) {
  const colClass =
    columns === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : columns === 3
        ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
        : 'grid-cols-1 lg:grid-cols-12';

  return <div className={cn('grid gap-3 md:gap-4', colClass, className)}>{children}</div>;
}

export interface BentoItemProps {
  children: ReactNode;
  span?: 'wide' | 'narrow' | 'half' | 'third' | 'full';
  className?: string;
}

const SPAN_CLASSES: Record<NonNullable<BentoItemProps['span']>, string> = {
  wide: 'lg:col-span-7',
  narrow: 'lg:col-span-5',
  half: 'lg:col-span-6',
  third: 'lg:col-span-4',
  full: 'lg:col-span-12',
};

export function BentoItem({ children, span = 'half', className }: BentoItemProps) {
  return <div className={cn('min-w-0', SPAN_CLASSES[span], className)}>{children}</div>;
}
