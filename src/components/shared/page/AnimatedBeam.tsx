/**
 * AnimatedBeam
 *
 * Traveling beam node pipeline adapted from Magic UI `animated-beam`
 * (https://github.com/magicuidesign/magic-ui) for OriginZero flows such as
 * GHOST -> LITE -> EDGE -> LIVE and Teacher -> Dataset -> Student.
 * Highlights nodes up to `activeIndex` and animates a beam track between them.
 * Renders statically when prefers-reduced-motion is enabled.
 */
import type { ElementType } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/src/lib/utils';
import { usePrefersReducedMotion } from './useReducedMotion';

export interface BeamNode {
  id: string;
  label: string;
  detail: string;
  metric?: string;
  icon?: ElementType;
  status?: 'idle' | 'active' | 'served' | 'skipped';
  onClick?: () => void;
}

export interface AnimatedBeamProps {
  nodes: BeamNode[];
  /** 0-based index of the final served/reached node. Lights track up to this node. */
  activeIndex?: number;
  eyebrow?: string;
  accent?: 'indigo' | 'lime';
  dark?: boolean;
  className?: string;
}

export function AnimatedBeam({
  nodes,
  activeIndex,
  eyebrow,
  accent = 'indigo',
  dark = false,
  className,
}: AnimatedBeamProps) {
  const reduce = usePrefersReducedMotion();
  const maxIndex = Math.max(1, nodes.length - 1);
  const resolvedActive =
    typeof activeIndex === 'number'
      ? Math.max(0, Math.min(maxIndex, activeIndex))
      : undefined;
  const fillPct =
    resolvedActive !== undefined ? `${Math.round((resolvedActive / maxIndex) * 100)}%` : '100%';

  const beamVia =
    accent === 'lime' || dark
      ? 'from-transparent via-oz-lime to-transparent'
      : 'from-transparent via-oz-indigo to-transparent';

  return (
    <div
      className={cn(
        'relative rounded-none border p-4 md:p-5',
        dark ? 'border-oz-white/15 bg-oz-ink text-oz-white' : 'border-oz-line bg-oz-white text-oz-ink',
        className
      )}
    >
      {eyebrow && (
        <p
          className={cn(
            'm-0 mb-3 font-mono text-[10px] font-semibold tracking-[0.14em] uppercase',
            dark ? 'text-oz-lime' : 'text-oz-muted'
          )}
        >
          {eyebrow}
        </p>
      )}

      <div className="relative">
        {/* Track behind nodes (horizontal on md+) */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-[26px] right-8 left-8 hidden h-[2px] overflow-hidden md:block',
            dark ? 'bg-oz-white/15' : 'bg-oz-line'
          )}
        >
          <div
            className={cn(
              'h-full transition-[width] duration-300',
              accent === 'lime' || dark ? 'bg-oz-lime/45' : 'bg-oz-indigo/35'
            )}
            style={{ width: fillPct }}
          />
          {!reduce && (
            <motion.div
              className={cn('absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r', beamVia)}
              initial={{ x: '-100%' }}
              animate={{ x: '340%' }}
              transition={{
                duration: 2.2,
                repeat: Infinity,
                ease: 'linear',
                repeatDelay: 0.35,
              }}
            />
          )}
        </div>

        <ol
          className={cn(
            'relative z-10 m-0 grid list-none gap-3 p-0',
            nodes.length === 2
              ? 'grid-cols-1 sm:grid-cols-2'
              : nodes.length === 3
                ? 'grid-cols-1 md:grid-cols-3'
                : nodes.length === 5
                  ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-5'
                  : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4'
          )}
        >
          {nodes.map((node, idx) => {
            const Icon = node.icon;
            const isServed =
              node.status === 'served' ||
              (resolvedActive !== undefined && idx === resolvedActive);
            const isTraversed =
              node.status === 'active' ||
              (resolvedActive !== undefined && idx < resolvedActive);
            const isInteractive = Boolean(node.onClick);
            const Tag = isInteractive ? 'button' : 'div';

            return (
              <li key={node.id} className="min-w-0">
                <Tag
                  type={isInteractive ? 'button' : undefined}
                  onClick={node.onClick}
                  className={cn(
                    'flex h-full w-full flex-col items-start rounded-none border p-3 text-left transition-colors duration-150',
                    isInteractive && 'cursor-pointer',
                    isServed
                      ? accent === 'lime'
                        ? 'border-oz-ink bg-oz-lime text-oz-ink'
                        : 'border-oz-indigo bg-oz-indigo text-oz-white'
                      : isTraversed
                        ? dark
                          ? 'border-oz-lime/60 bg-oz-white/10 text-oz-white'
                          : 'border-oz-indigo/50 bg-oz-stone text-oz-ink'
                        : dark
                          ? 'border-oz-white/15 bg-oz-white/5 text-oz-white/80'
                          : 'border-oz-line bg-oz-mist/70 text-oz-ink',
                    node.status === 'skipped' && 'opacity-55'
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className={cn(
                        'font-mono text-[10px] font-semibold tracking-[0.12em] uppercase tabular-nums',
                        isServed
                          ? accent === 'lime'
                            ? 'text-oz-ink/75'
                            : 'text-oz-lime'
                          : dark
                            ? 'text-oz-inverse-muted'
                            : 'text-oz-muted'
                      )}
                    >
                      0{idx + 1}
                    </span>
                    {Icon ? (
                      <Icon className="size-3.5 shrink-0 opacity-85" aria-hidden="true" />
                    ) : isServed ? (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-2 shrink-0 rounded-none',
                          accent === 'lime' ? 'bg-oz-ink' : 'bg-oz-lime'
                        )}
                      />
                    ) : null}
                  </div>
                  <span className="mt-1.5 text-sm font-semibold tracking-tight">{node.label}</span>
                  <span
                    className={cn(
                      'mt-0.5 text-xs leading-snug',
                      isServed
                        ? accent === 'lime'
                          ? 'text-oz-ink/80'
                          : 'text-oz-white/85'
                        : dark
                          ? 'text-oz-inverse-muted'
                          : 'text-oz-muted'
                    )}
                  >
                    {node.detail}
                  </span>
                  {node.metric && (
                    <span
                      className={cn(
                        'mt-2 inline-block border-t border-current/15 pt-1.5 font-mono text-[10px] font-semibold tabular-nums',
                        isServed
                          ? accent === 'lime'
                            ? 'text-oz-ink'
                            : 'text-oz-lime'
                          : dark
                            ? 'text-oz-lime'
                            : 'text-oz-indigo'
                      )}
                    >
                      {node.metric}
                    </span>
                  )}
                </Tag>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
