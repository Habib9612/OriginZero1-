/**
 * AnimatedPipelineBeam
 *
 * Signature pipeline flow visualizer adapted from Magic UI `animated-beam`
 * (https://github.com/magicuidesign/magic-ui) using OriginZero tokens and motion/react.
 * Renders nodes connected by a horizontal track with an animated pulse beam flowing
 * from left to right. Renders statically when prefers-reduced-motion is enabled.
 *
 * Demo / Usage:
 *   <AnimatedPipelineBeam
 *     accent="indigo"
 *     nodes={[
 *       { id: 'ghost', label: 'GHOST', detail: 'Cache' },
 *       { id: 'lite', label: 'LITE', detail: 'HTTP' },
 *       { id: 'edge', label: 'EDGE', detail: 'Check' },
 *       { id: 'live', label: 'LIVE', detail: 'Browser' },
 *     ]}
 *   />
 */
import { motion } from 'motion/react';
import { cn } from '@/src/lib/utils';
import { usePrefersReducedMotion } from './useReducedMotion';

export interface PipelineNode {
  id: string;
  label: string;
  detail: string;
  active?: boolean;
  onClick?: () => void;
}

export interface AnimatedPipelineBeamProps {
  nodes: PipelineNode[];
  accent?: 'indigo' | 'lime';
  dark?: boolean;
  className?: string;
}

export function AnimatedPipelineBeam({
  nodes,
  accent = 'indigo',
  dark = false,
  className,
}: AnimatedPipelineBeamProps) {
  const reduce = usePrefersReducedMotion();

  const trackBg = dark ? 'bg-oz-white/15' : 'bg-oz-line';
  const beamColor =
    accent === 'lime'
      ? 'from-transparent via-oz-lime to-transparent'
      : dark
        ? 'from-transparent via-oz-lime to-transparent'
        : 'from-transparent via-oz-indigo to-transparent';

  return (
    <div
      className={cn(
        'relative rounded-none border p-4 md:p-5',
        dark ? 'border-oz-white/15 bg-oz-ink' : 'border-oz-line bg-oz-white',
        className
      )}
    >
      {/* Horizontal animated beam line (hidden on narrow mobile where nodes stack) */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-[34px] right-10 left-10 hidden h-[2px] overflow-hidden md:block',
          trackBg
        )}
      >
        {!reduce ? (
          <motion.div
            className={cn('h-full w-1/3 bg-gradient-to-r', beamColor)}
            initial={{ x: '-100%' }}
            animate={{ x: '400%' }}
            transition={{
              duration: 2.8,
              repeat: Infinity,
              ease: 'linear',
              repeatDelay: 0.4,
            }}
          />
        ) : (
          <div
            className={cn(
              'h-full w-full',
              accent === 'lime' || dark ? 'bg-oz-lime/40' : 'bg-oz-indigo/40'
            )}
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
                : nodes.length === 6
                  ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-6'
                  : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4'
        )}
      >
        {nodes.map((node, idx) => {
          const isInteractive = Boolean(node.onClick);
          const Tag = isInteractive ? 'button' : 'div';
          return (
            <li key={node.id} className="min-w-0">
              <Tag
                type={isInteractive ? 'button' : undefined}
                onClick={node.onClick}
                aria-pressed={isInteractive ? Boolean(node.active) : undefined}
                className={cn(
                  'flex w-full flex-col items-start rounded-none border p-3 text-left transition-colors duration-150',
                  isInteractive && 'cursor-pointer',
                  node.active
                    ? accent === 'lime'
                      ? 'border-oz-ink bg-oz-lime text-oz-ink'
                      : 'border-oz-indigo bg-oz-indigo text-oz-white'
                    : dark
                      ? 'border-oz-white/15 bg-oz-white/5 text-oz-white hover:border-oz-lime/60'
                      : 'border-oz-line bg-oz-stone text-oz-ink hover:border-oz-indigo/60'
                )}
              >
                <span
                  className={cn(
                    'font-mono text-[10px] font-semibold tracking-[0.12em] uppercase tabular-nums',
                    node.active
                      ? accent === 'lime'
                        ? 'text-oz-ink/70'
                        : 'text-oz-lime'
                      : dark
                        ? 'text-oz-inverse-muted'
                        : 'text-oz-muted'
                  )}
                >
                  0{idx + 1}
                </span>
                <span className="mt-1 text-sm font-semibold tracking-tight">{node.label}</span>
                <span
                  className={cn(
                    'mt-0.5 text-xs',
                    node.active
                      ? accent === 'lime'
                        ? 'text-oz-ink/80'
                        : 'text-oz-white/80'
                      : dark
                        ? 'text-oz-inverse-muted'
                        : 'text-oz-muted'
                  )}
                >
                  {node.detail}
                </span>
              </Tag>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
