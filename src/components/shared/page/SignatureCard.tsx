/**
 * SignatureCard
 *
 * High-emphasis hero metric card with OriginZero lime or indigo accent treatment.
 * Use sparingly (max 1-2 per dashboard section) to create clear visual hierarchy
 * above supporting neutral tiles.
 */
import type { ElementType, ReactNode } from 'react';
import { cn } from '@/src/lib/utils';

export interface SignatureCardProps {
  accent?: 'lime' | 'indigo' | 'ink';
  eyebrow?: string;
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  icon?: ElementType;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function SignatureCard({
  accent = 'lime',
  eyebrow,
  label,
  value,
  detail,
  icon: Icon,
  action,
  children,
  className,
}: SignatureCardProps) {
  const surfaceClass =
    accent === 'indigo'
      ? 'border-oz-indigo bg-oz-indigo text-oz-white'
      : accent === 'ink'
        ? 'border-oz-ink bg-oz-ink text-oz-white'
        : 'border-oz-ink bg-oz-lime text-oz-ink';

  const eyebrowClass =
    accent === 'indigo'
      ? 'text-oz-lime'
      : accent === 'ink'
        ? 'text-oz-lime'
        : 'text-oz-ink/75';

  const valueClass =
    accent === 'indigo'
      ? 'text-oz-white'
      : accent === 'ink'
        ? 'text-oz-lime'
        : 'text-oz-ink';

  const detailClass =
    accent === 'indigo'
      ? 'text-oz-white/80'
      : accent === 'ink'
        ? 'text-oz-inverse-muted'
        : 'text-oz-ink/80';

  const iconBoxClass =
    accent === 'indigo'
      ? 'border-oz-white/20 bg-oz-white/10 text-oz-lime'
      : accent === 'ink'
        ? 'border-oz-lime/30 bg-oz-white/5 text-oz-lime'
        : 'border-oz-ink bg-oz-ink text-oz-lime';

  return (
    <div
      className={cn(
        'relative flex h-full flex-col justify-between rounded-none border p-5 md:p-6 transition-transform duration-150 ease-out hover:-translate-y-0.5 motion-reduce:hover:translate-y-0',
        surfaceClass,
        className
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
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
          <div className="text-xs font-semibold">{label}</div>
        </div>
        {Icon && (
          <div
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-none border',
              iconBoxClass
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="mt-4">
        <div
          className={cn(
            'text-[clamp(1.75rem,3vw,2.75rem)] font-semibold leading-none tracking-[-0.035em] tabular-nums',
            valueClass
          )}
        >
          {value}
        </div>
        {detail && <p className={cn('mt-2 mb-0 text-xs leading-relaxed', detailClass)}>{detail}</p>}
      </div>

      {children && <div className="mt-4">{children}</div>}
      {action && <div className="mt-4 pt-3 border-t border-current/15">{action}</div>}
    </div>
  );
}
