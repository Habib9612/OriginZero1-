/**
 * Sparkline
 *
 * Minimal zero-dependency SVG sparkline using OriginZero tokens.
 * Draws a crisp stroke with optional subtle area fill and lime last-point dot.
 */
import { useId } from 'react';
import { cn } from '@/src/lib/utils';

export interface SparklineProps {
  data: number[];
  width?: number;
  height?: number;
  tone?: 'indigo' | 'lime' | 'ink';
  showArea?: boolean;
  showLastDot?: boolean;
  ariaLabel?: string;
  className?: string;
}

export function Sparkline({
  data,
  width = 120,
  height = 28,
  tone = 'indigo',
  showArea = true,
  showLastDot = true,
  ariaLabel,
  className,
}: SparklineProps) {
  const gradientId = useId();
  const values = data.filter((v) => Number.isFinite(v));

  if (values.length < 2) {
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={cn('block overflow-visible', className)}
        role={ariaLabel ? 'img' : undefined}
        aria-label={ariaLabel}
        aria-hidden={ariaLabel ? undefined : true}
      >
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeWidth={1.5}
          strokeDasharray="3 3"
        />
      </svg>
    );
  }

  const padX = 2;
  const padY = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const plotW = Math.max(1, width - padX * 2);
  const plotH = Math.max(1, height - padY * 2);

  const coords = values.map((v, i) => {
    const x = padX + (i / (values.length - 1)) * plotW;
    const y = padY + plotH - ((v - min) / range) * plotH;
    return { x, y };
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${(height - 1).toFixed(1)} L ${first.x.toFixed(1)} ${(height - 1).toFixed(1)} Z`;

  const strokeColor =
    tone === 'lime'
      ? 'var(--color-oz-lime)'
      : tone === 'ink'
        ? 'var(--color-oz-ink)'
        : 'var(--color-oz-indigo)';
  const dotColor = tone === 'lime' ? 'var(--color-oz-white)' : 'var(--color-oz-lime)';
  const dotStroke = tone === 'lime' ? 'var(--color-oz-ink)' : 'var(--color-oz-ink)';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn('block shrink-0 overflow-visible', className)}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
    >
      {showArea && (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.22} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity={0.01} />
          </linearGradient>
        </defs>
      )}
      {showArea && <path d={areaPath} fill={`url(#${gradientId})`} />}
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={1.75}
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      {showLastDot && (
        <rect
          x={last.x - 2.5}
          y={last.y - 2.5}
          width={5}
          height={5}
          fill={dotColor}
          stroke={dotStroke}
          strokeWidth={1}
        />
      )}
    </svg>
  );
}
