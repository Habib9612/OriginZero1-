import type {MouseEvent} from 'react';
import {cn} from '@/src/lib/utils';

export function Logo({
  className,
  href = '/',
  onClick,
}: {
  className?: string;
  href?: string;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <a
      href={href}
      onClick={onClick}
      className={cn(
        'group inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg py-1 px-1.5 -ml-1.5 transition-colors',
        className
      )}
      aria-label="OriginZero Home"
    >
      <div className="relative flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm group-hover:scale-105 transition-transform duration-200">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-4.5"
          aria-hidden="true"
        >
          {/* Coordinate axes crosshair subtle lines */}
          <path
            d="M12 2.5V5.5M12 18.5V21.5M2.5 12H5.5M18.5 12H21.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            className="text-white/40"
          />
          {/* Outer Origin Aperture */}
          <circle
            cx="12"
            cy="12"
            r="6.5"
            stroke="currentColor"
            strokeWidth="2"
            className="text-white"
          />
          {/* Electric Core Origin (0,0) */}
          <circle
            cx="12"
            cy="12"
            r="2.5"
            fill="#4F46E5"
            className="drop-shadow-[0_0_6px_rgba(79,70,229,0.8)]"
          />
        </svg>
      </div>
      <div className="flex items-center tracking-tight font-display font-bold text-[17px] leading-none">
        <span className="text-foreground transition-colors group-hover:text-brand-accent">Origin</span>
        <span className="text-brand-accent ml-0.5">Zero</span>
      </div>
    </a>
  );
}
