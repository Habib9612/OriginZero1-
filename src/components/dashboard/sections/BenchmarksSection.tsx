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
          Run live dataset benchmark suites against OriginZero GHOST → LITE → EDGE → LIVE and export reproducible JSON metrics.
        </p>
      </div>
      <BenchmarkDashboard getHeaders={getHeaders} initSession={initSession} />
    </div>
  );
}
