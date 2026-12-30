/**
 * FeatureCard
 *
 * Landing-style feature card adapted to OriginZero tokens:
 * - Crisp white surface (or tinted variant), 1px soft violet border
 * - Optional icon in a sharp tinted square (bg-oz-stone text-oz-indigo)
 * - Semibold title, readable muted body copy, optional action link
 * - Subtle 2px hover lift and indigo-tinted border on interactive cards
 *
 * Demo / Usage:
 *   <FeatureCard
 *     icon={ShieldCheck}
 *     title="Blocks private addresses"
 *     description="Every hostname is resolved and verified before a socket opens."
 *     meta="Default-on guardrail"
 *     href="/resources/security"
 *     linkLabel="Read security model"
 *   />
 */
import type { ElementType, ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export interface FeatureCardProps {
  icon?: ElementType;
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  href?: string;
  linkLabel?: string;
  onClick?: () => void;
  onNavigate?: (href: string) => void;
  variant?: 'default' | 'stone' | 'ink' | 'lime';
  children?: ReactNode;
  className?: string;
}

export function FeatureCard({
  icon: Icon,
  eyebrow,
  title,
  description,
  meta,
  href,
  linkLabel = 'Learn more',
  onClick,
  onNavigate,
  variant = 'default',
  children,
  className,
}: FeatureCardProps) {
  const isInteractive = Boolean(href || onClick);

  const surfaceClass =
    variant === 'ink'
      ? 'bg-oz-ink text-oz-white border-oz-white/15'
      : variant === 'lime'
        ? 'bg-oz-lime text-oz-ink border-oz-ink/15'
        : variant === 'stone'
          ? 'bg-oz-stone text-oz-ink border-oz-line'
          : 'bg-oz-white text-oz-ink border-oz-line';

  const iconBoxClass =
    variant === 'ink'
      ? 'bg-oz-white/10 text-oz-lime border-oz-white/15'
      : variant === 'lime'
        ? 'bg-oz-ink text-oz-lime border-oz-ink'
        : 'bg-oz-stone text-oz-indigo border-oz-violet-soft';

  const bodyClass =
    variant === 'ink'
      ? 'text-oz-inverse-muted'
      : variant === 'lime'
        ? 'text-oz-ink/80'
        : 'text-oz-muted';

  return (
    <div
      onClick={!href ? onClick : undefined}
      className={cn(
        'group flex h-full flex-col rounded-none border p-6 transition-[transform,border-color,box-shadow] duration-150 ease-out md:p-7',
        surfaceClass,
        isInteractive &&
          'hover:-translate-y-0.5 hover:border-oz-indigo hover:shadow-[0_14px_30px_-24px_rgba(75,4,211,0.35)] motion-reduce:hover:translate-y-0',
        className
      )}
    >
      {Icon && (
        <div
          className={cn(
            'mb-5 inline-flex size-10 shrink-0 items-center justify-center rounded-none border',
            iconBoxClass
          )}
        >
          <Icon className="size-5" aria-hidden="true" />
        </div>
      )}

      {eyebrow && (
        <p
          className={cn(
            'm-0 mb-2 text-[11px] font-semibold tracking-[0.12em] uppercase',
            variant === 'ink' ? 'text-oz-lime' : 'text-oz-indigo'
          )}
        >
          {eyebrow}
        </p>
      )}

      <h3 className="m-0 text-lg leading-snug font-semibold tracking-[-0.02em] md:text-xl">
        {title}
      </h3>

      {description && (
        <p className={cn('mt-2.5 mb-0 text-sm leading-[1.6] md:text-[15px]', bodyClass)}>
          {description}
        </p>
      )}

      {children && <div className="mt-5 flex-1">{children}</div>}

      {(meta || href) && (
        <div
          className={cn(
            'mt-6 flex flex-wrap items-center justify-between gap-3 pt-4 border-t',
            variant === 'ink'
              ? 'border-oz-white/10'
              : variant === 'lime'
                ? 'border-oz-ink/15'
                : 'border-oz-line/70'
          )}
        >
          {meta ? (
            <span
              className={cn(
                'text-xs font-medium',
                variant === 'ink' ? 'text-oz-inverse-muted' : 'text-oz-muted'
              )}
            >
              {meta}
            </span>
          ) : (
            <span />
          )}

          {href && (
            <a
              href={href}
              onClick={(e) => {
                if (onClick) {
                  e.preventDefault();
                  onClick();
                } else if (onNavigate && href.startsWith('/')) {
                  e.preventDefault();
                  onNavigate(href);
                }
              }}
              className={cn(
                'inline-flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap transition-colors duration-150',
                variant === 'ink'
                  ? 'text-oz-lime hover:text-oz-white'
                  : 'text-oz-indigo hover:text-oz-ink'
              )}
            >
              <span>{linkLabel}</span>
              <ArrowRight
                className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
