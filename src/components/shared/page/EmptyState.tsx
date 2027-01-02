/**
 * EmptyState
 *
 * Consistent centered empty state for Agent Console and Model Studio dashboards:
 * - Sharp icon container in warm-stone tinted square
 * - Plain-English title and explanation
 * - Optional primary CTA button (sharp corners, ink background)
 *
 * Demo / Usage:
 *   <EmptyState
 *     icon={KeyRound}
 *     title="No API keys yet"
 *     description="Create your first key to start sending live web retrieval requests."
 *     actionLabel="Create API key"
 *     onAction={() => setCreating(true)}
 *   />
 */
import type { ElementType, ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export interface EmptyStateProps {
  icon: ElementType;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  docsHref?: string;
  docsLabel?: string;
  children?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  docsHref,
  docsLabel = 'Learn how',
  children,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-none border border-dashed border-oz-line bg-oz-mist/60 px-6 py-12 text-center',
        className
      )}
    >
      <div className="mb-4 flex size-12 items-center justify-center rounded-none border border-oz-violet-soft bg-oz-stone text-oz-indigo">
        <Icon className="size-6 text-slate-400" aria-hidden="true" />
      </div>
      <h3 className="m-0 text-base font-semibold tracking-[-0.02em] text-oz-ink">{title}</h3>
      <p className="mt-1.5 mb-0 max-w-[44ch] text-sm leading-relaxed text-oz-muted">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-none border border-oz-ink bg-oz-ink px-4 py-2 text-xs font-semibold text-oz-white transition-colors duration-150 hover:border-oz-indigo hover:bg-oz-indigo focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-oz-indigo"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </button>
      )}
      {docsHref && (
        <a
          href={docsHref}
          className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-oz-indigo underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-oz-indigo"
        >
          <span>{docsLabel}</span>
          <ArrowRight className="size-3" aria-hidden="true" />
        </a>
      )}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
