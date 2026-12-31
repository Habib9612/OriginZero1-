import {useCallback} from 'react';
import {SourceIntelligencePanel} from '@/src/components/SourceIntelligencePanel';
import {PageHero} from '@/src/components/shared/page';
import {useCustomerAuth} from '@/src/contexts/CustomerAuthContext';

export function IntelligenceSection() {
  const {getDashboardHeaders} = useCustomerAuth();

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
        eyebrow="Registry · Telemetry"
        title="Site Intelligence"
        subline="See how each website behaves, what feeds and structured data it offers, and which retrieval method works best."
      />
      <SourceIntelligencePanel initSession={initSession} getHeaders={getHeaders} />
    </div>
  );
}
