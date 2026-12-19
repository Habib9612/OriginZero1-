import {
  probeDatabase,
  probeCache,
  probeEmail,
  probeGemini,
  probeLiveBrowser,
  probeStripe,
  probeMcp,
  probeInfisical,
} from './providerAdapters.ts';
import type { IntegrationHealthResult } from './inventory.ts';

export interface FullIntegrationAudit {
  timestamp: string;
  overallStatus: 'OPERATIONAL' | 'DEGRADED' | 'ACTION_REQUIRED';
  stats: {
    total: number;
    connected: number;
    missingCredentials: number;
    invalidCredentials: number;
    notRequired: number;
    failed: number;
  };
  integrations: IntegrationHealthResult[];
}

export async function runFullIntegrationAudit(): Promise<FullIntegrationAudit> {
  const results: IntegrationHealthResult[] = await Promise.all([
    probeDatabase(),
    probeCache(),
    probeEmail(),
    probeGemini(),
    probeLiveBrowser(),
    probeStripe(),
    probeMcp(),
    probeInfisical(),
  ]);

  let connected = 0;
  let missingCredentials = 0;
  let invalidCredentials = 0;
  let notRequired = 0;
  let failed = 0;

  for (const item of results) {
    if (item.status === 'CONNECTED') connected++;
    else if (item.status === 'MISSING_CREDENTIALS') missingCredentials++;
    else if (item.status === 'INVALID_CREDENTIALS') invalidCredentials++;
    else if (item.status === 'NOT_REQUIRED') notRequired++;
    else failed++;
  }

  let overallStatus: FullIntegrationAudit['overallStatus'] = 'OPERATIONAL';
  if (failed > 0 || invalidCredentials > 0) {
    overallStatus = 'ACTION_REQUIRED';
  } else if (missingCredentials > 0) {
    overallStatus = 'DEGRADED';
  }

  return {
    timestamp: new Date().toISOString(),
    overallStatus,
    stats: {
      total: results.length,
      connected,
      missingCredentials,
      invalidCredentials,
      notRequired,
      failed,
    },
    integrations: results,
  };
}
