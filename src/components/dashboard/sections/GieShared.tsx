import { useCallback, useEffect, useState } from 'react';
import { Network, RefreshCw, ShieldAlert } from 'lucide-react';
import { ApiError, apiRequest } from '@/src/lib/apiClient';

export interface GieStatusDto {
  enabled: boolean;
  phase?: string;
  capabilities?: Record<string, boolean> | string[];
  deferredCapabilities?: string[];
}

export function isGieDisabledError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 503 || err.code === 'GIE_DISABLED';
  }
  if (err instanceof Error) {
    return err.message.includes('GIE_DISABLED') || err.message.includes('ORIGINZERO_GIE_ENABLED');
  }
  return false;
}

export function formatGieDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function useGieStatus() {
  const [status, setStatus] = useState<GieStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<GieStatusDto>('/api/v1/gie/status');
      setStatus(res);
    } catch (err) {
      if (isGieDisabledError(err)) {
        setStatus({ enabled: false });
      } else {
        setError(err instanceof Error ? err.message : 'Unable to reach Global Intelligence status.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { status, loading, error, reload: load };
}

export function GieDisabledEmptyState({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-8 shadow-subtle">
      <div className="mx-auto max-w-xl text-center space-y-4">
        <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-border bg-secondary text-brand-accent">
          <Network className="size-5" />
        </div>
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-amber-800">
            <ShieldAlert className="size-3" />
            <span>Opt-in Beta · Disabled</span>
          </div>
          <h2 className="text-lg font-semibold text-foreground">{title}</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">{description}</p>
        </div>

        <div className="rounded-lg border border-border bg-secondary/60 px-4 py-3 text-left font-mono text-xs text-foreground">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
            Enable in server environment
          </div>
          <code>ORIGINZERO_GIE_ENABLED=true</code>
        </div>

        <p className="text-xs text-muted-foreground">
          Global Intelligence Engine modules (L1/L2/L3 ontologies, entity resolution, bitemporal
          knowledge graph, and claim verification) are off by default until opted in.
        </p>

        {onRetry && (
          <div className="pt-1">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
            >
              <RefreshCw className="size-3.5" />
              <span>Re-check status</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function GieLoadingCard({ label = 'Loading Global Intelligence data...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card py-16 shadow-subtle">
      <div className="size-6 rounded-full border-2 border-border border-t-brand-accent animate-spin" />
      <span className="font-mono text-xs text-muted-foreground">{label}</span>
    </div>
  );
}
