/**
 * StatStrip
 *
 * Horizontal proof-number band matching OriginZero's architectural rhythm.
 * Supports static grid layout (default) or subtle CSS marquee mode (adapted from
 * Magic UI `marquee`: https://github.com/magicuidesign/magic-ui). Respects prefers-reduced-motion.
 *
 * Demo / Usage:
 *   <StatStrip
 *     stats={[
 *       { value: '4', label: 'Escalation tiers', detail: 'GHOST → LITE → EDGE → LIVE' },
 *       { value: '0', label: 'Private IPs allowed', detail: 'Strict SSRF guardrails' },
 *     ]}
 *   />
 */
import { cn } from '@/src/lib/utils';

export interface StatStripItem {
  value: string;
  label: string;
  detail?: string;
  delta?: string;
  trend?: 'up' | 'down' | 'neutral';
  accent?: boolean;
}

export interface StatStripProps {
  stats: StatStripItem[];
  variant?: 'light' | 'stone' | 'ink';
  marquee?: boolean;
  compact?: boolean;
  className?: string;
}

export function StatStrip({
  stats,
  variant = 'light',
  marquee = false,
  compact = false,
  className,
}: StatStripProps) {
  const surfaceClass =
    variant === 'ink'
      ? 'bg-oz-ink text-oz-white border border-oz-white/15'
      : variant === 'stone'
        ? 'bg-oz-stone text-oz-ink border border-oz-line'
        : 'bg-oz-white text-oz-ink border border-oz-line';

  const dividerClass = variant === 'ink' ? 'border-oz-white/10' : 'border-oz-line';
  const valueClass = variant === 'ink' ? 'text-oz-lime' : 'text-oz-ink';
  const labelClass = variant === 'ink' ? 'text-oz-white' : 'text-oz-ink';
  const detailClass = variant === 'ink' ? 'text-oz-inverse-muted' : 'text-oz-muted';

  if (marquee) {
    const items = [...stats, ...stats];
    return (
      <div className={cn('overflow-hidden', surfaceClass, className)} aria-label="Platform metrics">
        <div className="oz-marquee-track py-6">
          {items.map((stat, idx) => (
            <div
              key={`${stat.label}-${idx}`}
              className={cn(
                'flex shrink-0 items-baseline gap-4 border-r px-8',
                dividerClass
              )}
            >
              <span className={cn('font-mono text-2xl font-semibold tracking-tight tabular-nums', valueClass)}>
                {stat.value}
              </span>
              <span className={cn('text-sm font-semibold whitespace-nowrap', labelClass)}>
                {stat.label}
              </span>
              {stat.detail && (
                <span className={cn('text-xs whitespace-nowrap', detailClass)}>
                  {stat.detail}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('rounded-none', surfaceClass, className)}>
      <div className={cn('mx-auto w-full', compact ? 'px-0' : 'max-w-[1552px] px-5 md:px-8')}>
        <dl
          className={cn(
            'm-0 grid divide-y sm:divide-y-0 sm:divide-x',
            dividerClass,
            stats.length === 2
              ? 'grid-cols-1 sm:grid-cols-2'
              : stats.length === 3
                ? 'grid-cols-1 sm:grid-cols-3'
                : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
          )}
        >
          {stats.map((stat) => (
            <div
              key={stat.label}
              className={cn(
                'oz-swap-in',
                compact
                  ? 'px-4 py-4 md:px-5 md:py-5'
                  : 'py-6 md:px-6 md:first:pl-0 md:last:pr-0 md:py-8',
                stat.accent && (variant === 'ink' ? 'bg-oz-white/5' : 'bg-oz-stone/65')
              )}
            >
              <dt
                className={cn(
                  'm-0 font-mono text-[10px] font-semibold tracking-[0.12em] uppercase',
                  variant === 'ink' ? 'text-oz-inverse-muted' : 'text-oz-muted'
                )}
              >
                {stat.label}
              </dt>
              <div className="mt-2 flex flex-wrap items-baseline gap-2">
                <dd
                  className={cn(
                    'm-0 font-semibold tracking-[-0.03em] tabular-nums',
                    compact ? 'text-2xl md:text-3xl' : 'text-3xl md:text-4xl',
                    stat.accent && variant !== 'ink' ? 'text-oz-indigo' : valueClass
                  )}
                >
                  {stat.value}
                </dd>
                {stat.delta && (
                  <span
                    className={cn(
                      'font-mono text-[11px] font-semibold tabular-nums',
                      stat.trend === 'up'
                        ? 'text-emerald-700'
                        : stat.trend === 'down'
                          ? 'text-amber-700'
                          : detailClass
                    )}
                  >
                    {stat.trend === 'up' ? '↑ ' : stat.trend === 'down' ? '↓ ' : ''}
                    {stat.delta}
                  </span>
                )}
              </div>
              {stat.detail && (
                <p className={cn('mt-1.5 mb-0 text-xs leading-relaxed', detailClass)}>
                  {stat.detail}
                </p>
              )}
              {!stat.detail && !compact && (
                <span className={cn('sr-only', labelClass)}>{stat.label}</span>
              )}
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
