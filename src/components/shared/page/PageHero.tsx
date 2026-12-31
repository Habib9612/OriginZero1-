/**
 * PageHero
 *
 * Inner-page hero matching the live OriginZero landing page language:
 * - Uppercase tracked eyebrow (indigo on light/violet, lime on ink)
 * - clamp()-sized semibold headline with tight tracking and balanced wrap
 * - Concise max-w-[60ch] subline
 * - Optional breadcrumb trail and sharp primary/secondary CTAs
 * - Subtle architectural grid/wash backdrop in light, violet, or ink variant
 *
 * Demo / Usage:
 *   <PageHero
 *     eyebrow="WEB RETRIEVAL FOR AI AGENTS"
 *     title="Fast, verified web retrieval built for production agents."
 *     subline="One API routes every URL through the cheapest layer that works."
 *     variant="violet"
 *     breadcrumbs={[{ label: 'Home', href: '/' }, { label: 'Web Intelligence' }]}
 *     ctas={[
 *       { label: 'Get API access', href: '/register?product=agents', variant: 'primary' },
 *       { label: 'Read docs', href: '/docs', variant: 'secondary' },
 *     ]}
 *   />
 */
import type { ReactNode } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/src/lib/utils';
import { usePrefersReducedMotion } from './useReducedMotion';

export interface PageHeroBreadcrumb {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface PageHeroCta {
  label: string;
  href?: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'lime';
}

export interface PageHeroProps {
  eyebrow?: string;
  title: ReactNode;
  subline?: ReactNode;
  ctas?: PageHeroCta[];
  breadcrumbs?: PageHeroBreadcrumb[];
  variant?: 'light' | 'violet' | 'ink';
  /** Compact density for dashboard section headers inside ConsoleShell/StudioShell */
  compact?: boolean;
  /** Optional right-aligned action controls slot (used primarily with compact mode) */
  actions?: ReactNode;
  /** Optional right-side visual/demo slot for split heroes */
  aside?: ReactNode;
  /** Optional extra content below subline/CTAs */
  children?: ReactNode;
  className?: string;
  onNavigate?: (href: string) => void;
}

export function PageHero({
  eyebrow,
  title,
  subline,
  ctas,
  breadcrumbs,
  variant = 'light',
  compact = false,
  actions,
  aside,
  children,
  className,
  onNavigate,
}: PageHeroProps) {
  const reduce = usePrefersReducedMotion();

  const surfaceClasses =
    variant === 'ink'
      ? compact
        ? 'bg-oz-ink text-oz-white border border-oz-ink'
        : 'bg-oz-ink text-oz-white border-b border-oz-white/10'
      : variant === 'violet'
        ? compact
          ? 'bg-oz-stone text-oz-ink border border-oz-ink'
          : 'bg-oz-stone text-oz-ink border-b border-oz-line'
        : compact
          ? 'bg-oz-white text-oz-ink border border-oz-ink'
          : 'bg-oz-white text-oz-ink border-b border-oz-line';

  const gridStyle =
    variant === 'ink'
      ? 'bg-[linear-gradient(to_right,rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.04)_1px,transparent_1px)] bg-[size:48px_48px]'
      : variant === 'violet'
        ? 'bg-[linear-gradient(to_right,rgba(75,4,211,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(75,4,211,0.05)_1px,transparent_1px)] bg-[size:48px_48px]'
        : 'bg-[linear-gradient(to_right,rgba(14,13,20,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(14,13,20,0.035)_1px,transparent_1px)] bg-[size:48px_48px]';

  const renderCta = (cta: PageHeroCta, idx: number) => {
    const style = cta.variant ?? (idx === 0 ? 'primary' : 'secondary');
    const base =
      'group inline-flex min-h-11 items-center justify-center gap-2 rounded-none border px-5 py-2.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-[background-color,border-color,color,transform] duration-150 ease-out cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-oz-indigo';

    const styleClass =
      style === 'lime'
        ? 'border-oz-lime bg-oz-lime text-oz-ink hover:bg-oz-ink hover:border-oz-ink hover:text-oz-lime'
        : style === 'secondary'
          ? variant === 'ink'
            ? 'border-oz-white/30 bg-transparent text-oz-white hover:border-oz-white hover:bg-oz-white/10'
            : 'border-oz-ink bg-oz-white text-oz-ink hover:bg-oz-stone hover:border-oz-indigo hover:text-oz-indigo'
          : variant === 'ink'
            ? 'border-oz-lime bg-oz-lime text-oz-ink hover:bg-oz-white hover:border-oz-white'
            : 'border-oz-ink bg-oz-ink text-oz-white hover:bg-oz-indigo hover:border-oz-indigo';

    const content = (
      <>
        <span>{cta.label}</span>
        {style !== 'secondary' && (
          <ArrowRight
            className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        )}
      </>
    );

    if (cta.href) {
      return (
        <a
          key={cta.label}
          href={cta.href}
          onClick={(e) => {
            if (cta.onClick) {
              e.preventDefault();
              cta.onClick();
            } else if (onNavigate && cta.href && cta.href.startsWith('/')) {
              e.preventDefault();
              onNavigate(cta.href);
            }
          }}
          className={cn(base, styleClass)}
        >
          {content}
        </a>
      );
    }

    return (
      <button key={cta.label} type="button" onClick={cta.onClick} className={cn(base, styleClass)}>
        {content}
      </button>
    );
  };

  const HeroWrap = reduce ? 'div' : motion.div;
  const motionProps = reduce
    ? {}
    : {
        initial: { opacity: 0, y: compact ? 6 : 16 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: compact ? 0.24 : 0.45, ease: [0.16, 1, 0.3, 1] as const },
      };

  if (compact) {
    return (
      <section className={cn('relative isolate overflow-x-clip rounded-none', surfaceClasses, className)}>
        <div
          aria-hidden="true"
          className={cn('pointer-events-none absolute inset-0 -z-10', gridStyle)}
        />
        <div className="px-5 py-5 md:px-6 md:py-6">
          <HeroWrap
            {...motionProps}
            className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
          >
            <div className="min-w-0 max-w-[68ch]">
              {eyebrow && (
                <p
                  className={cn(
                    'm-0 mb-1.5 font-mono text-[10px] font-semibold tracking-[0.14em] uppercase',
                    variant === 'ink' ? 'text-oz-lime' : 'text-oz-indigo'
                  )}
                >
                  {eyebrow}
                </p>
              )}
              <h2
                className={cn(
                  'm-0 text-xl leading-tight font-semibold tracking-[-0.03em] md:text-2xl [text-wrap:balance]',
                  variant === 'ink' ? 'text-oz-white' : 'text-oz-ink'
                )}
              >
                {title}
              </h2>
              {subline && (
                <p
                  className={cn(
                    'mt-1.5 mb-0 text-xs leading-relaxed md:text-sm',
                    variant === 'ink' ? 'text-oz-inverse-muted' : 'text-oz-muted'
                  )}
                >
                  {subline}
                </p>
              )}
            </div>
            {(actions || (ctas && ctas.length > 0)) && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {actions}
                {ctas && ctas.map((cta, idx) => renderCta(cta, idx))}
              </div>
            )}
          </HeroWrap>
          {children && <div className="mt-4">{children}</div>}
        </div>
      </section>
    );
  }

  return (
    <section className={cn('relative isolate overflow-x-clip', surfaceClasses, className)}>
      <div
        aria-hidden="true"
        className={cn('pointer-events-none absolute inset-0 -z-10', gridStyle)}
      />
      {variant === 'violet' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 right-0 -z-10 h-[360px] w-[520px] bg-oz-violet/50 blur-[110px]"
        />
      )}
      {variant === 'ink' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 right-0 -z-10 h-[360px] w-[520px] bg-oz-indigo/35 blur-[120px]"
        />
      )}

      <div className="mx-auto w-full max-w-[1552px] px-5 py-14 md:px-8 md:py-20 lg:py-24">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-6">
            <ol className="m-0 flex flex-wrap items-center gap-1.5 list-none p-0 text-xs font-medium">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <li key={`${crumb.label}-${idx}`} className="flex items-center gap-1.5">
                    {idx > 0 && (
                      <ChevronRight
                        className={cn(
                          'size-3.5 shrink-0',
                          variant === 'ink' ? 'text-oz-white/40' : 'text-oz-muted/60'
                        )}
                        aria-hidden="true"
                      />
                    )}
                    {isLast || (!crumb.href && !crumb.onClick) ? (
                      <span
                        aria-current={isLast ? 'page' : undefined}
                        className={cn(
                          variant === 'ink' ? 'text-oz-lime' : 'text-oz-indigo',
                          'font-semibold'
                        )}
                      >
                        {crumb.label}
                      </span>
                    ) : (
                      <a
                        href={crumb.href ?? '#'}
                        onClick={(e) => {
                          if (crumb.onClick) {
                            e.preventDefault();
                            crumb.onClick();
                          } else if (onNavigate && crumb.href) {
                            e.preventDefault();
                            onNavigate(crumb.href);
                          }
                        }}
                        className={cn(
                          'transition-colors duration-150',
                          variant === 'ink'
                            ? 'text-oz-inverse-muted hover:text-oz-white'
                            : 'text-oz-muted hover:text-oz-ink'
                        )}
                      >
                        {crumb.label}
                      </a>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        )}

        <div
          className={cn(
            'grid gap-10 lg:gap-12',
            aside ? 'lg:grid-cols-12 lg:items-center' : 'max-w-[920px]'
          )}
        >
          <HeroWrap {...motionProps} className={cn('min-w-0', aside && 'lg:col-span-7')}>
            {eyebrow && (
              <p
                className={cn(
                  'm-0 mb-4 text-xs font-semibold tracking-[0.14em] uppercase',
                  variant === 'ink' ? 'text-oz-lime' : 'text-oz-indigo'
                )}
              >
                {eyebrow}
              </p>
            )}

            <h1
              className={cn(
                'm-0 text-[clamp(2.1rem,4.5vw,3.75rem)] leading-[1.06] font-semibold tracking-[-0.035em] [text-wrap:balance]',
                variant === 'ink' ? 'text-oz-white' : 'text-oz-ink'
              )}
            >
              {title}
            </h1>

            {subline && (
              <p
                className={cn(
                  'mt-5 mb-0 max-w-[60ch] text-base leading-[1.6] md:text-lg',
                  variant === 'ink' ? 'text-oz-inverse-muted' : 'text-oz-muted'
                )}
              >
                {subline}
              </p>
            )}

            {ctas && ctas.length > 0 && (
              <div className="mt-8 flex flex-wrap items-center gap-3">
                {ctas.map((cta, idx) => renderCta(cta, idx))}
              </div>
            )}

            {children && <div className="mt-8">{children}</div>}
          </HeroWrap>

          {aside && <div className="min-w-0 lg:col-span-5">{aside}</div>}
        </div>
      </div>
    </section>
  );
}
