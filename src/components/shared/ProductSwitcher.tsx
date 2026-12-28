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
        'inline-flex items-center rounded-lg border border-border bg-secondary/70 p-0.5 shadow-inner',
        className
      )}
    >
      <button
        type="button"
        aria-pressed={active === 'agents'}
        onClick={() => onSelect('agents')}
        className={cn(
          'inline-flex min-h-[30px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-all cursor-pointer whitespace-nowrap',
          active === 'agents'
            ? 'bg-[#101116] text-white shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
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
          'inline-flex min-h-[30px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-all cursor-pointer whitespace-nowrap',
          active === 'models'
            ? 'bg-[#0F766E] text-white shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Models</span>
      </button>
    </div>
  );
}
