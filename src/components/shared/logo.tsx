import { cn } from '@/src/lib/utils';

export function Logo({ className }: { className?: string }) {
  return (
    <a
      href="#top"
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
