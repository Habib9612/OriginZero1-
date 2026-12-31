/**
 * StatusTracker
 *
 * Discrete uptime / health bar adapted from Tremor `Tracker`
 * (https://github.com/tremorlabs/tremor). Sharp OriginZero blocks communicate
 * operational status at a glance without rounded chrome.
 */
import { cn } from '@/src/lib/utils';

export type TrackerStatus = 'ok' | 'degraded' | 'incident' | 'idle';

export interface StatusTrackerItem {
  id: string;
  label: string;
  status: TrackerStatus;
  detail?: string;
}

export interface StatusTrackerProps {
  items: StatusTrackerItem[];
  title?: string;
  summary?: string;
  leftLabel?: string;
  rightLabel?: string;
  showLegend?: boolean;
  className?: string;
  compact?: boolean;
}

const STATUS_STYLE: Record<TrackerStatus, string> = {
  ok: 'bg-oz-lime border-oz-ink/20',
  degraded: 'bg-amber-400 border-amber-700/20',
  incident: 'bg-red-500 border-red-800/30',
  idle: 'bg-oz-stone border-oz-line',
};

const STATUS_LABEL: Record<TrackerStatus, string> = {
  ok: 'Operational',
  degraded: 'Degraded',
  incident: 'Incident',
  idle: 'Idle',
};

export function StatusTracker({
  items,
  title,
  summary,
  leftLabel,
  rightLabel,
  showLegend = true,
  className,
  compact = false,
}: StatusTrackerProps) {
  return (
    <div className={cn('rounded-none border border-oz-line bg-oz-white p-4 md:p-5', className)}>
      {(title || summary) && (
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          {title && (
            <h3 className="m-0 font-mono text-[10px] font-semibold tracking-[0.14em] text-oz-muted uppercase">
              {title}
            </h3>
          )}
          {summary && (
            <span className="font-mono text-xs font-semibold text-oz-ink tabular-nums">
              {summary}
            </span>
          )}
        </div>
      )}

      <div
        className={cn('flex w-full items-center gap-[3px]', compact ? 'h-4' : 'h-6')}
        role="img"
        aria-label={title ? `${title}: ${items.length} status slots` : 'Status tracker'}
      >
        {items.map((item) => {
          const tip = [item.label, STATUS_LABEL[item.status], item.detail]
            .filter(Boolean)
            .join(' — ');
          return (
            <div
              key={item.id}
              title={tip}
              className={cn(
                'h-full min-w-[4px] flex-1 rounded-none border transition-opacity duration-100 hover:opacity-80',
                STATUS_STYLE[item.status]
              )}
            />
          );
        })}
      </div>

      {(leftLabel || rightLabel) && (
        <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[10px] tracking-[0.06em] text-oz-muted uppercase">
          <span>{leftLabel ?? ''}</span>
          <span>{rightLabel ?? ''}</span>
        </div>
      )}

      {showLegend && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-oz-line/70 pt-2.5">
          {(['ok', 'degraded', 'incident', 'idle'] as TrackerStatus[]).map((status) => (
            <span
              key={status}
              className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.08em] text-oz-muted uppercase"
            >
              <span
                aria-hidden="true"
                className={cn('inline-block size-2.5 rounded-none border', STATUS_STYLE[status])}
              />
              {STATUS_LABEL[status]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
