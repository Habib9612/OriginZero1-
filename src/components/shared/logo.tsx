import type {MouseEvent} from 'react';
import {cn} from '@/src/lib/utils';

export function Logo({
  className,
  href = '#top',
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
        'inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] rounded-md',
        className
      )}
    >
      <img
        src="/logo.svg"
        alt="OriginZero"
        className="h-7 w-auto shrink-0"
      />
    </a>
  );
}
