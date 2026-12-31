/**
 * NumberTicker
 *
 * Mount count-up ticker adapted from Magic UI `number-ticker`
 * (https://github.com/magicuidesign/magic-ui). Uses cubic ease-out via
 * requestAnimationFrame and renders the final value immediately when
 * prefers-reduced-motion is enabled.
 */
import { useEffect, useState } from 'react';
import { cn } from '@/src/lib/utils';
import { usePrefersReducedMotion } from './useReducedMotion';

export interface NumberTickerProps {
  value: number;
  direction?: 'up' | 'down';
  startValue?: number;
  durationMs?: number;
  decimalPlaces?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  format?: (val: number) => string;
}

export function NumberTicker({
  value,
  direction = 'up',
  startValue = 0,
  durationMs = 650,
  decimalPlaces = 0,
  prefix = '',
  suffix = '',
  className,
  format,
}: NumberTickerProps) {
  const reduce = usePrefersReducedMotion();
  const safeTarget = Number.isFinite(value) ? value : 0;
  const safeStart = Number.isFinite(startValue) ? startValue : 0;
  const initial = reduce ? safeTarget : direction === 'down' ? safeTarget : safeStart;
  const [displayValue, setDisplayValue] = useState<number>(initial);

  useEffect(() => {
    if (reduce) {
      setDisplayValue(safeTarget);
      return;
    }

    const from = direction === 'down' ? safeTarget : safeStart;
    const to = direction === 'down' ? safeStart : safeTarget;
    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / Math.max(1, durationMs));
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (to - from) * eased;
      setDisplayValue(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplayValue(to);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [safeTarget, safeStart, direction, durationMs, reduce]);

  const formatted = format
    ? format(displayValue)
    : displayValue.toLocaleString(undefined, {
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      });

  return (
    <span className={cn('inline-block tabular-nums', className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
