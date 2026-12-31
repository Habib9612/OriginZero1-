/**
 * ConnectorCard
 *
 * Integration / model provider card adapted from Dub.co integration grid:
 * sharp icon tile, name, one-line description, optional mono endpoint/meta,
 * status chip, and single action slot. Also supports a dashed "Add" variant.
 */
import type { ElementType, ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export type ConnectorStatusTone = 'connected' | 'warning' | 'error' | 'idle' | 'coming-soon';

export interface ConnectorCardProps {
  icon?: ElementType;
  name: string;
  description?: string;
  meta?: ReactNode;
  statusLabel?: string;
  statusTone?: ConnectorStatusTone;
  action?: ReactNode;
  children?: ReactNode;
  dashed?: boolean;
  onClick?: () => void;
  className?: string;
}

const STATUS_CLASSES: Record<ConnectorStatusTone, string> = {
  connected: 'border-oz-ink/20 bg-oz-lime text-oz-ink',
  warning: 'border-amber-300 bg-amber-50 text-amber-800',
  error: 'border-red-300 bg-red-50 text-red-700',
  idle: 'border-oz-line bg-oz-mist text-oz-muted-ink',
  'coming-soon': 'border-oz-violet-soft bg-oz-stone text-oz-indigo',
};

export function ConnectorCard({
  icon: Icon,
  name,
  description,
  meta,
  statusLabel,
  statusTone = 'idle',
  action,
  children,
  dashed = false,
  onClick,
  className,
}: ConnectorCardProps) {
  if (dashed) {
    const Wrapper = onClick ? 'button' : 'div';
    return (
      <Wrapper
        type={onClick ? 'button' : undefined}
        onClick={onClick}
        className={cn(
          'flex h-full min-h-[148px] w-full flex-col items-center justify-center gap-2 rounded-none border border-dashed border-oz-line bg-oz-mist/40 p-5 text-center transition-colors duration-150',
          onClick && 'cursor-pointer hover:border-oz-indigo hover:bg-oz-stone/60',
          className
        )}
      >
        <span className="flex size-9 items-center justify-center rounded-none border border-oz-line bg-oz-white text-oz-indigo">
          {Icon ? <Icon className="size-4" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
        </span>
        <span className="text-sm font-semibold text-oz-ink">{name}</span>
        {description && <span className="max-w-[28ch] text-xs text-oz-muted">{description}</span>}
        {action && <div className="mt-1">{action}</div>}
      </Wrapper>
    );
  }

  return (
    <div
      className={cn(
        'flex h-full min-w-0 flex-col justify-between rounded-none border border-oz-line bg-oz-white p-4 transition-colors duration-150 hover:border-oz-indigo/50',
        className
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {Icon && (
              <span className="flex size-9 shrink-0 items-center justify-center rounded-none border border-oz-violet-soft bg-oz-stone text-oz-indigo">
                <Icon className="size-4" aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              <h3 className="m-0 truncate text-sm font-semibold tracking-[-0.015em] text-oz-ink">
                {name}
              </h3>
              {meta && (
                <div className="mt-0.5 truncate font-mono text-[10px] text-oz-muted">{meta}</div>
              )}
            </div>
          </div>
          {statusLabel && (
            <span
              className={cn(
                'shrink-0 rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.06em] uppercase',
                STATUS_CLASSES[statusTone]
              )}
            >
              {statusLabel}
            </span>
          )}
        </div>

        {description && (
          <p className="mt-2.5 mb-0 text-xs leading-relaxed text-oz-muted">{description}</p>
        )}
        {children && <div className="mt-3">{children}</div>}
      </div>

      {action && (
        <div className="mt-4 flex items-center justify-end gap-2 border-t border-oz-line/70 pt-3">
          {action}
        </div>
      )}
    </div>
  );
}
