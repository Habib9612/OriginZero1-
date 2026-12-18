import { cn } from '@/src/lib/utils';

interface SectionHeadingProps {
  eyebrow?: string;
  title: string;
  description?: string;
  align?: 'center' | 'left';
  as?: 'h1' | 'h2';
  dark?: boolean;
  className?: string;
}

export function Eyebrow({
  children,
  dark = false,
  className,
}: {
  children: React.ReactNode;
  dark?: boolean;
  className?: string;
}) {
  return (
    <p
      className={cn(
        'inline-flex items-center gap-2 font-mono text-[11px] font-semibold tracking-[0.16em] uppercase',
        dark ? 'text-indigo-300' : 'text-brand-accent',
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn('inline-block h-px w-5', dark ? 'bg-indigo-400/70' : 'bg-brand-accent/60')}
      />
      <span>{children}</span>
    </p>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = 'center',
  as: Heading = 'h2',
  dark = false,
  className,
}: SectionHeadingProps) {
  return (
    <div
      className={cn(
        'flex max-w-2xl flex-col gap-3.5',
        align === 'center' && 'mx-auto items-center text-center',
        className
      )}
    >
      {eyebrow && <Eyebrow dark={dark}>{eyebrow}</Eyebrow>}
      <Heading
        className={cn(
          'font-heading text-3xl font-semibold tracking-[-0.035em] [text-wrap:balance] sm:text-[2.65rem] sm:leading-[1.08]',
          dark ? 'text-white' : 'text-foreground'
        )}
      >
        {title}
      </Heading>
      {description && (
        <p
          className={cn(
            'text-base leading-relaxed text-pretty sm:text-[1.08rem]',
            dark ? 'text-slate-300' : 'text-muted-foreground'
          )}
        >
          {description}
        </p>
      )}
    </div>
  );
}
