import { useCallback } from 'react';
import { BenchmarkDashboard } from '@/src/components/BenchmarkDashboard';
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';

export function BenchmarksSection() {
  const { getDashboardHeaders } = useCustomerAuth();

  const initSession = useCallback(async () => '__cookie_session__', []);
  const getHeaders = useCallback(
    (_tokenOverride?: string | null) => getDashboardHeaders(),
    [getDashboardHeaders]
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
          Benchmarks
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Compare speed, cost, and accuracy across cache, direct fetch, quality check, and real browser runs. Export JSON results.
        </p>
      </div>
      <BenchmarkDashboard getHeaders={getHeaders} initSession={initSession} />
    </div>
  );
}
