/**
 * Timeline
 *
 * Vertical activity rail adapted from Plane activity timeline: sharp icon/dot
 * marker rail on the left connected by a hairline rule, with actor, summary,
 * optional metadata, and monospace timestamp on the right.
 */
import type { ElementType, ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export type TimelineTone = 'indigo' | 'lime' | 'ink' | 'muted' | 'warning' | 'danger';

export interface TimelineItem {
  id: string;
  icon?: ElementType;
  tone?: TimelineTone;
  title: ReactNode;
  description?: ReactNode;
  timestamp?: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode;
}

export interface TimelineProps {
  items: TimelineItem[];
  className?: string;
  compact?: boolean;
}

const NODE_TONE: Record<TimelineTone, string> = {
  indigo: 'border-oz-indigo bg-oz-indigo text-oz-white',
  lime: 'border-oz-ink bg-oz-lime text-oz-ink',
  ink: 'border-oz-ink bg-oz-ink text-oz-lime',
  muted: 'border-oz-line bg-oz-mist text-oz-muted',
  warning: 'border-amber-500 bg-amber-50 text-amber-800',
  danger: 'border-red-500 bg-red-50 text-red-700',
};

export function Timeline({ items, className, compact = false }: TimelineProps) {
  return (
    <ol className={cn('m-0 list-none p-0', className)}>
      {items.map((item, idx) => {
        const Icon = item.icon;
        const isLast = idx === items.length - 1;
        const toneClass = NODE_TONE[item.tone ?? 'muted'];

        return (
          <li
            key={item.id}
            className={cn(
              'relative grid grid-cols-[24px_minmax(0,1fr)] gap-3',
              !isLast && (compact ? 'pb-3' : 'pb-4')
            )}
          >
            <div className="relative flex flex-col items-center">
              <span
                className={cn(
                  'relative z-10 flex size-6 shrink-0 items-center justify-center rounded-none border',
                  toneClass
                )}
              >
                {Icon ? (
                  <Icon className="size-3" aria-hidden="true" />
                ) : (
                  <span className="size-1.5 rounded-none bg-current" aria-hidden="true" />
                )}
              </span>
              {!isLast && (
                <span
                  aria-hidden="true"
                  className="absolute top-6 bottom-0 w-px bg-oz-line"
                />
              )}
            </div>

            <div className="min-w-0 pt-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-oz-ink">{item.title}</span>
                  {item.badge}
                </div>
                {item.timestamp && (
                  <span className="shrink-0 font-mono text-[10px] text-oz-muted tabular-nums">
                    {item.timestamp}
                  </span>
                )}
              </div>
              {item.description && (
                <div className="mt-0.5 text-xs leading-relaxed text-oz-muted">
                  {item.description}
                </div>
              )}
              {item.meta && <div className="mt-1.5">{item.meta}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
