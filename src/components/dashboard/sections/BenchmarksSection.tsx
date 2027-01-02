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
        title="Speed benchmarks"
        subline="Compare speed, cost, and accuracy across fetch modes."
      />
      <BenchmarkDashboard getHeaders={getHeaders} initSession={initSession} />
    </div>
  );
}
