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
          SIR Intelligence Center
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Inspect Source Intelligence Registry domain profiles, verified capabilities, discovery evidence, freshness, and shadow strategy telemetry.
        </p>
      </div>
      <SourceIntelligencePanel initSession={initSession} getHeaders={getHeaders} />
    </div>
  );
}
