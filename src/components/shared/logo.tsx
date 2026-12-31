import type { MouseEvent } from 'react';
import { cn } from '@/src/lib/utils';

export function Logo({
  className,
  href = '/',
  onClick,
  dark = false,
  variant = 'mark',
}: {
  className?: string;
  href?: string;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
  dark?: boolean;
  variant?: 'default' | 'mark';
}) {
  if (variant === 'mark') {
    return (
      <a
        href={href}
        onClick={onClick}
        aria-label="OriginZero home"
        className={cn(
          'inline-flex items-center gap-2 text-current no-underline whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current',
          dark ? 'text-white' : 'text-[#0e0d14]',
          className
        )}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="size-8 shrink-0"
        >
          <path
            d="M12 2V5.2M12 18.8V22M2 12H5.2M18.8 12H22"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="6.25" stroke="currentColor" strokeWidth="1.85" />
          <circle cx="12" cy="12" r="2.4" fill="#4b04d3" />
        </svg>
        <span className="font-heading text-xl font-semibold tracking-[-0.03em]">
          OriginZero
        </span>
      </a>
    );
  }

  return (
    <a
      href={href}
      onClick={onClick}
      className={cn(
        'group inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-none py-1 px-1.5 -ml-1.5 transition-colors',
        className
      )}
      aria-label="OriginZero Home"
    >
      <div
        className={cn(
          'relative flex size-8 shrink-0 items-center justify-center rounded-none transition-transform duration-200 group-hover:scale-[1.03]',
          dark
            ? 'bg-[#0E1528] text-white ring-1 ring-white/15 shadow-sm shadow-indigo-500/20'
            : 'bg-[#090D16] text-white ring-1 ring-slate-900/15 shadow-sm'
        )}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-4.5"
          aria-hidden="true"
        >
          <path
            d="M12 2V5.2M12 18.8V22M2 12H5.2M18.8 12H22"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            className="text-slate-400"
          />
          <circle
            cx="12"
            cy="12"
            r="6.25"
            stroke="currentColor"
            strokeWidth="1.85"
            className="text-white"
          />
          <circle cx="12" cy="12" r="2.4" fill="#6366F1" />
        </svg>
      </div>
      <div className="flex items-baseline tracking-[-0.03em] font-display font-bold text-[17px] leading-none">
        <span className={cn('transition-colors', dark ? 'text-white' : 'text-foreground')}>
          Origin
        </span>
        <span className={cn(dark ? 'text-indigo-400' : 'text-brand-accent')}>Zero</span>
      </div>
    </a>
  );
}
