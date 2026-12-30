import { Bot, Sparkles } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export type ProductMode = 'agents' | 'models';

interface ProductSwitcherProps {
  active: ProductMode;
  onSelect: (mode: ProductMode) => void;
  className?: string;
}

export function ProductSwitcher({ active, onSelect, className }: ProductSwitcherProps) {
  return (
    <div
      role="group"
      aria-label="Switch OriginZero product"
      className={cn(
        'inline-flex items-center rounded-none border border-oz-line bg-oz-stone/50 p-0.5',
        className
      )}
    >
      <button
        type="button"
        aria-pressed={active === 'agents'}
        onClick={() => onSelect('agents')}
        className={cn(
          'inline-flex min-h-[32px] items-center gap-1.5 rounded-none px-3 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap',
          active === 'agents'
            ? 'bg-oz-indigo text-oz-white'
            : 'text-oz-muted hover:text-oz-ink'
        )}
      >
        <Bot className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Agents</span>
      </button>
      <button
        type="button"
        aria-pressed={active === 'models'}
        onClick={() => onSelect('models')}
        className={cn(
          'inline-flex min-h-[32px] items-center gap-1.5 rounded-none px-3 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap',
          active === 'models'
            ? 'bg-oz-ink text-oz-lime'
            : 'text-oz-muted hover:text-oz-ink'
        )}
      >
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Models</span>
      </button>
    </div>
  );
}
