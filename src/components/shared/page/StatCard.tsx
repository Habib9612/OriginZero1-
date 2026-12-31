/**
 * StatCard
 *
 * KPI metric card adapted from Tremor `Card` + `Metric` + `ProgressBar`
 * (https://github.com/tremorlabs/tremor):
 * - Uppercase mono label
 * - Large tabular display value (with optional mount NumberTicker)
 * - Directional delta badge (▲/▼)
 * - Optional progress bar, Sparkline, or custom footer slot
 * - Optional `hero` variant that spans 2 columns on desktop
 */
import type { ElementType, ReactNode } from 'react';
import { cn } from '@/src/lib/utils';
import { NumberTicker } from './NumberTicker';
import { Sparkline } from './Sparkline';

export type StatDeltaTone = 'positive' | 'negative' | 'neutral';

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  /** Optional numeric value to animate on mount via NumberTicker. */
  tickerValue?: number;
  tickerPrefix?: string;
  tickerSuffix?: string;
  tickerDecimals?: number;
  delta?: string;
  deltaTone?: StatDeltaTone;
  detail?: ReactNode;
  icon?: ElementType;
  sparkline?: number[];
  /** Optional 0–100 progress bar rendered beneath the value. */
  progress?: number;
  progressLabel?: string;
  variant?: 'default' | 'hero' | 'stone' | 'ink' | 'lime';
  colSpanHero?: boolean;
  action?: ReactNode;
  className?: string;
}

export function StatCard({
  label,
  value,
  tickerValue,
  tickerPrefix,
  tickerSuffix,
  tickerDecimals = 0,
  delta,
  deltaTone = 'neutral',
  detail,
  icon: Icon,
  sparkline,
  progress,
  progressLabel,
  variant = 'default',
  colSpanHero = false,
  action,
  className,
}: StatCardProps) {
  const isHero = variant === 'hero' || colSpanHero;
  const isDark = variant === 'ink';
  const isLime = variant === 'lime';

  const surfaceClass =
    variant === 'ink'
      ? 'border-oz-ink bg-oz-ink text-oz-white'
      : variant === 'lime'
        ? 'border-oz-ink bg-oz-lime text-oz-ink'
        : variant === 'hero'
          ? 'border-oz-indigo bg-oz-indigo text-oz-white'
          : variant === 'stone'
            ? 'border-oz-line bg-oz-stone text-oz-ink'
            : 'border-oz-line bg-oz-white text-oz-ink';

  const labelClass =
    isDark || variant === 'hero'
      ? 'text-oz-inverse-muted'
      : isLime
        ? 'text-oz-ink/75'
        : 'text-oz-muted';

  const detailClass =
    isDark || variant === 'hero'
      ? 'text-oz-inverse-muted'
      : isLime
        ? 'text-oz-ink/80'
        : 'text-oz-muted';

  const deltaClass = isDark || variant === 'hero'
    ? deltaTone === 'positive'
      ? 'border-oz-lime/40 bg-oz-lime/15 text-oz-lime'
      : deltaTone === 'negative'
        ? 'border-red-400/40 bg-red-500/20 text-red-200'
        : 'border-oz-white/20 bg-oz-white/10 text-oz-white/85'
    : deltaTone === 'positive'
      ? 'border-oz-ink/20 bg-oz-lime text-oz-ink'
      : deltaTone === 'negative'
        ? 'border-red-300 bg-red-50 text-red-700'
        : 'border-oz-line bg-oz-mist text-oz-muted-ink';

  const clampedProgress =
    typeof progress === 'number' ? Math.max(0, Math.min(100, progress)) : undefined;

  return (
    <div
      className={cn(
        'flex h-full min-w-0 flex-col justify-between rounded-none border p-4 md:p-5',
        isHero && 'lg:col-span-2',
        surfaceClass,
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            'font-mono text-[10px] font-semibold tracking-[0.14em] uppercase',
            labelClass
          )}
        >
          {label}
        </span>
        {Icon && (
          <span
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-none border',
              isDark || variant === 'hero'
                ? 'border-oz-white/20 bg-oz-white/10 text-oz-lime'
                : isLime
                  ? 'border-oz-ink bg-oz-ink text-oz-lime'
                  : 'border-oz-line bg-oz-mist text-oz-indigo'
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div
            className={cn(
              'leading-none font-semibold tracking-[-0.035em] tabular-nums',
              isHero ? 'text-[clamp(1.85rem,3vw,2.6rem)]' : 'text-[clamp(1.35rem,2vw,1.85rem)]',
              isDark ? 'text-oz-lime' : ''
            )}
          >
            {typeof tickerValue === 'number' ? (
              <NumberTicker
                value={tickerValue}
                prefix={tickerPrefix}
                suffix={tickerSuffix}
                decimalPlaces={tickerDecimals}
              />
            ) : (
              value
            )}
          </div>
          {delta && (
            <span
              className={cn(
                'mt-2 inline-flex items-center gap-1 rounded-none border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                deltaClass
              )}
            >
              {delta}
            </span>
          )}
        </div>

        {sparkline && sparkline.length >= 2 && (
          <Sparkline
            data={sparkline}
            width={isHero ? 128 : 88}
            height={isHero ? 36 : 28}
            tone={isDark || variant === 'hero' ? 'lime' : isLime ? 'ink' : 'indigo'}
          />
        )}
      </div>

      {clampedProgress !== undefined && (
        <div className="mt-3">
          {progressLabel && (
            <div
              className={cn(
                'mb-1 flex items-center justify-between font-mono text-[10px] tabular-nums',
                labelClass
              )}
            >
              <span>{progressLabel}</span>
              <span>{Math.round(clampedProgress)}%</span>
            </div>
          )}
          <div
            className={cn(
              'h-1.5 w-full overflow-hidden rounded-none',
              isDark || variant === 'hero' ? 'bg-oz-white/15' : 'bg-oz-stone'
            )}
          >
            <div
              className={cn(
                'h-full rounded-none transition-[width] duration-300',
                isDark || variant === 'hero'
                  ? 'bg-oz-lime'
                  : isLime
                    ? 'bg-oz-ink'
                    : 'bg-oz-indigo'
              )}
              style={{ width: `${clampedProgress}%` }}
            />
          </div>
        </div>
      )}

      {detail && <p className={cn('mt-2 mb-0 text-xs leading-snug', detailClass)}>{detail}</p>}
      {action && <div className="mt-3 border-t border-current/15 pt-2.5">{action}</div>}
    </div>
  );
}
