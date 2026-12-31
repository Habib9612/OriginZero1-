import { useCallback } from 'react';
import { BenchmarkDashboard } from '@/src/components/BenchmarkDashboard';
import { PageHero } from '@/src/components/shared/page';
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
      <PageHero
        compact
        variant="light"
        eyebrow="Performance · Validation"
        title="Benchmarks"
        subline="Compare speed, cost, and accuracy across cache, direct fetch, quality check, and real browser runs. Export JSON results."
      />
      <BenchmarkDashboard getHeaders={getHeaders} initSession={initSession} />
    </div>
  );
}
