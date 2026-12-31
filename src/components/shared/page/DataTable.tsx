/**
 * DataTable
 *
 * Dense sharp-bordered data table shell adapted from shadcn/ui `tasks` data-table
 * pattern: optional toolbar (search/filters/actions), scrollable table body with
 * hairline separators, and optional pagination/meta footer.
 */
import type { ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export interface DataTableProps {
  title?: ReactNode;
  eyebrow?: string;
  count?: number | string;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function DataTable({
  title,
  eyebrow,
  count,
  toolbar,
  footer,
  children,
  className,
}: DataTableProps) {
  const hasHeader = Boolean(title || eyebrow || toolbar || count !== undefined);

  return (
    <div className={cn('rounded-none border border-oz-line bg-oz-white', className)}>
      {hasHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-oz-line bg-oz-mist/60 px-4 py-3">
          <div className="min-w-0">
            {eyebrow && (
              <p className="m-0 font-mono text-[10px] font-semibold tracking-[0.14em] text-oz-muted uppercase">
                {eyebrow}
              </p>
            )}
            {(title || count !== undefined) && (
              <div className="flex items-center gap-2">
                {title && (
                  <h3 className="m-0 text-sm font-semibold tracking-[-0.015em] text-oz-ink">
                    {title}
                  </h3>
                )}
                {count !== undefined && (
                  <span className="rounded-none border border-oz-line bg-oz-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-oz-muted tabular-nums">
                    {count}
                  </span>
                )}
              </div>
            )}
          </div>
          {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
        </div>
      )}

      <div className="overflow-x-auto">{children}</div>

      {footer && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-oz-line bg-oz-mist/40 px-4 py-2.5 text-xs text-oz-muted">
          {footer}
        </div>
      )}
    </div>
  );
}
