import { cn } from '@/src/lib/utils';

export function getTierColorClasses(layerOrTier: string): {
  badge: string;
  bar: string;
  dot: string;
  text: string;
} {
  const v = layerOrTier.toLowerCase();
  if (v.includes('ghost')) {
    return {
      badge: 'border-emerald-200/90 bg-emerald-50 text-emerald-800',
      bar: 'bg-emerald-500',
      dot: 'bg-emerald-500',
      text: 'text-emerald-700',
    };
  }
  if (v.includes('lite')) {
    return {
      badge: 'border-sky-200/90 bg-sky-50 text-sky-800',
      bar: 'bg-sky-500',
      dot: 'bg-sky-500',
      text: 'text-sky-700',
    };
  }
  if (v.includes('edge')) {
    return {
      badge: 'border-violet-200/90 bg-violet-50 text-violet-800',
      bar: 'bg-violet-500',
      dot: 'bg-violet-500',
      text: 'text-violet-700',
    };
  }
  if (v.includes('live') || v.includes('browser')) {
    return {
      badge: 'border-amber-200/90 bg-amber-50 text-amber-800',
      bar: 'bg-amber-500',
      dot: 'bg-amber-500',
      text: 'text-amber-700',
    };
  }
  return {
    badge: 'border-border bg-secondary text-foreground',
    bar: 'bg-brand-accent',
    dot: 'bg-slate-400',
    text: 'text-foreground',
  };
}

export function getTierPlainLabel(layerOrTier: string): string | null {
  const v = layerOrTier.toLowerCase();
  if (v.includes('ghost')) return 'cache';
  if (v.includes('lite')) return 'direct fetch';
  if (v.includes('edge')) return 'quality check';
  if (v.includes('live') || v.includes('browser')) return 'browser';
  return null;
}

export function TierBadge({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  const colors = getTierColorClasses(label);
  const plain = getTierPlainLabel(label);
  return (
    <span
      title={plain ? `${label} — ${plain}` : label}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium whitespace-nowrap',
        colors.badge,
        className
      )}
    >
      <span className={cn('size-1.5 rounded-full shrink-0', colors.dot)} aria-hidden="true" />
      <span>{label}</span>
      {plain && <span className="font-sans text-[10px] font-normal opacity-75">({plain})</span>}
    </span>
  );
}
