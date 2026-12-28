import {useCallback} from 'react';
import {SourceIntelligencePanel} from '@/src/components/SourceIntelligencePanel';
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
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
          Site Intelligence
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          See how each website behaves, what feeds and structured data it offers, and which retrieval method works best.
        </p>
      </div>
      <SourceIntelligencePanel initSession={initSession} getHeaders={getHeaders} />
    </div>
  );
}
