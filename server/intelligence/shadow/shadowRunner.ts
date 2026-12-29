/**
 * OriginZero Phase 6 — Shadow Runner (`server/intelligence/shadow/shadowRunner.ts`).
 * Asynchronously re-tries expensive extractions through LITE to discover cheaper paths.
 */
import {executeLiteHttp} from '../../layers/lite.ts';
import {evaluateContentQuality} from '../../layers/edge.ts';
import {logStructured, telemetryStore} from '../../observability/telemetry.ts';
import type {SourceIntelligenceRegistry} from '../../registry/service.ts';
import type {SsrfValidationOptions} from '../../security/ssrf.ts';

let globalShadowCountPerMin = 0;
let lastMinuteTimestamp = Math.floor(Date.now() / 60000);
const domainLastCheckedMap = new Map<string, number>();

export async function runShadowRetrievalAsync(options: {
  url: string;
  tenantId: string;
  actualLayer: string;
  primaryQuality: number;
  registry?: SourceIntelligenceRegistry;
  ssrfOptions?: SsrfValidationOptions;
  allowLoopbackForTests?: boolean;
}): Promise<void> {
  const enabled = process.env.ORIGINZERO_SHADOW_RETRIEVAL_ENABLED?.trim().toLowerCase() === 'true';
  if (!enabled || (options.actualLayer !== 'live_browser' && options.actualLayer !== 'edge_feed_upgrade')) {
    return;
  }

  const nowMin = Math.floor(Date.now() / 60000);
  if (nowMin !== lastMinuteTimestamp) {
    lastMinuteTimestamp = nowMin;
    globalShadowCountPerMin = 0;
  }

  const globalMaxPerMin = 10;
  if (globalShadowCountPerMin >= globalMaxPerMin) {
    return;
  }

  let domain = '';
  try {
    const parsed = new URL(options.url);
    domain = parsed.hostname.toLowerCase();
  } catch {
    return;
  }

  const domainIntervalMs = 3600_000; // Max 1 shadow per domain per hour
  const lastDomainTime = domainLastCheckedMap.get(domain) ?? 0;
  if (Date.now() - lastDomainTime < domainIntervalMs) {
    return;
  }

  domainLastCheckedMap.set(domain, Date.now());
  globalShadowCountPerMin++;

  try {
    const ssrfOptions = options.ssrfOptions ?? (options.allowLoopbackForTests ? {allowLoopbackForTests: true} : undefined);
    const start = performance.now();
    const liteRes = await executeLiteHttp(options.url, {
      timeoutMs: 4000,
      maxBytes: 1024 * 1024,
      ssrfOptions,
    });
    const latencyMs = Math.round(performance.now() - start);

    if (liteRes.httpStatus >= 200 && liteRes.httpStatus < 300 && liteRes.extraction) {
      const shadowQuality = evaluateContentQuality(liteRes.extraction, liteRes.httpStatus);
      const qualityMet = shadowQuality.score >= 60 && shadowQuality.score >= options.primaryQuality - 15;

      if (qualityMet) {
        logStructured('info', 'shadow_verified_cheaper', {
          url: options.url,
          shadowScore: shadowQuality.score,
          primaryScore: options.primaryQuality,
          latencyMs,
        });
      } else {
        logStructured('info', 'shadow_confirmed_escalation', {
          url: options.url,
          shadowScore: shadowQuality.score,
          primaryScore: options.primaryQuality,
        });
      }

      telemetryStore.recordShadowCheck({
        verifiedCheaper: qualityMet,
        latencyMs,
      });
    }
  } catch (err) {
    logStructured('info', 'shadow_retrieval_failed', {
      url: options.url,
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
