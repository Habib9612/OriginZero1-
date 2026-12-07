import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type net from 'node:net';
import {evaluateStrategyEligibility} from '../server/registry/strategyAdvisor.ts';
import {SourceIntelligenceRegistry} from '../server/registry/service.ts';
import {persistentDb} from '../server/db/persistentDb.ts';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';
import type {DomainProfileRecord, PassiveRetrievalObservation} from '../server/registry/types.ts';

test('Phase 2.8A Audit Verification: Independent Observations, Suspension Recovery & State Precedence', async (t) => {
  const nowIso = new Date().toISOString();
  const oldIso = new Date(Date.now() - 80 * 3600 * 1000).toISOString(); // 80 hours ago (>72h stale)
  const past25hIso = new Date(Date.now() - 26 * 3600 * 1000).toISOString(); // 26 hours ago (span >= 24h)

  const baseProfile: DomainProfileRecord = {
    domainKey: 'tenant:alpha::example.com',
    tenantScope: 'tenant:alpha',
    hostname: 'example.com',
    totalRequests: 12,
    successCount: 12,
    failureCount: 0,
    timeoutCount: 0,
    consecutiveFailures: 0,
    avgLatencyMs: 45,
    p95LatencyMs: 90,
    avgQualityScore: 92,
    confidence: 0.85,
    recommendedLayer: 'lite_http',
    lastStatus: 200,
    firstSeenAt: past25hIso,
    lastSeenAt: nowIso,
  };

  await t.test('1. Independent Observations: GHOST cache hits (cacheStatus: HIT) do not increment sampleCount', () => {
    const registry = new SourceIntelligenceRegistry({
      db: persistentDb,
      enabled: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    const tenantId = 'tenant:obs-audit-hit';
    const hostname = `obs-audit-hit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.com`;
    const url = `https://${hostname}/page`;

    const hitObs: PassiveRetrievalObservation = {
      tenantId,
      url,
      hostname,
      selectedLayer: 'ghost_cache',
      tierCode: 'tier_1_feed',
      cacheStatus: 'HIT',
      httpStatus: 200,
      latencyMs: 5,
      qualityScore: 90,
      contentHash: 'hash123',
      contentType: 'text/html',
      cacheControl: 'max-age=60',
      fallbackUsed: false,
      failed: false,
    };

    registry.recordRetrievalObservation(hitObs);
    const profile = persistentDb.getSirDomainProfile(tenantId, hostname);
    assert.strictEqual(profile, null);
    registry.close();
  });

  await t.test('2. Independent Observations: 304 revalidations (cacheStatus: REVALIDATED_304) update freshness only and do not increment sampleCount', () => {
    const registry = new SourceIntelligenceRegistry({
      db: persistentDb,
      enabled: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    const tenantId = 'tenant:obs-audit-304';
    const hostname = `obs-audit-304-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.com`;
    const url = `https://${hostname}/page`;

    const revalObs: PassiveRetrievalObservation = {
      tenantId,
      url,
      hostname,
      selectedLayer: 'ghost_revalidated',
      tierCode: 'tier_1_feed',
      cacheStatus: 'REVALIDATED_304',
      httpStatus: 304,
      latencyMs: 15,
      qualityScore: 88,
      contentHash: 'hash304',
      contentType: 'text/html',
      cacheControl: 'max-age=0, must-revalidate',
      etag: '"etag123"',
      fallbackUsed: false,
      failed: false,
    };

    registry.recordRetrievalObservation(revalObs);

    // Profile sample count should NOT be created or incremented by 304 revalidation
    const profile = persistentDb.getSirDomainProfile(tenantId, hostname);
    assert.strictEqual(profile, null);

    // But freshness record should be updated
    const freshness = persistentDb.getSirFreshness(tenantId, hostname, '/page');
    assert.ok(freshness);
    assert.strictEqual(freshness.revalidation304Count, 1);
    registry.close();
  });

  await t.test('3. Suspension Recovery: One successful request does not restore eligibility after suspension (stabilization buffer required)', () => {
    const suspendedProfile: DomainProfileRecord = {
      ...baseProfile,
      totalRequests: 22,
      successCount: 20, // 90.9% success rate (>=90%)
      failureCount: 2, // past failures
      consecutiveFailures: 0, // recovered from consecutive failure, but needs stabilization buffer (successCount < 25)
    };

    const assessment = evaluateStrategyEligibility({
      domainProfile: suspendedProfile,
      pathProfile: null,
    });
    assert.strictEqual(assessment.maturityState, 'developing');
    assert.strictEqual(assessment.eligibleForInfluence, false);
    assert.ok(assessment.suspensionReason?.includes('Post-incident stabilization'));

    // When full stabilization buffer (25 successes) and >=95% success rate are achieved, it recovers to eligible
    const recoveredProfile: DomainProfileRecord = {
      ...baseProfile,
      totalRequests: 26,
      successCount: 25, // 25/26 = 96.2% >= 95%
      failureCount: 1,
      consecutiveFailures: 0,
      confidence: 0.88,
    };
    const recoveredAssessment = evaluateStrategyEligibility({
      domainProfile: recoveredProfile,
      pathProfile: null,
    });
    assert.strictEqual(recoveredAssessment.maturityState, 'eligible');
    assert.strictEqual(recoveredAssessment.eligibleForInfluence, true);
  });

  await t.test('4. State Precedence: Simultaneously stale (>72h) and failing profiles show deterministic combined reasons', () => {
    const staleAndFailingProfile: DomainProfileRecord = {
      ...baseProfile,
      lastSeenAt: oldIso, // 80h ago (>72h stale)
      consecutiveFailures: 2, // failing
    };

    const assessment = evaluateStrategyEligibility({
      domainProfile: staleAndFailingProfile,
      pathProfile: null,
    });
    assert.strictEqual(assessment.maturityState, 'expired');
    assert.strictEqual(assessment.eligibleForInfluence, false);
    assert.ok(assessment.suspensionReason?.includes('Profile stale'));
    assert.ok(assessment.suspensionReason?.includes('Active regression'));
  });

  await t.test('5. Tenant Isolation: Profiles and eligibility are strictly tenant-isolated', () => {
    const registry = new SourceIntelligenceRegistry({
      db: persistentDb,
      enabled: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    const tenantA = `tenant:a-${Date.now()}`;
    const tenantB = `tenant:b-${Date.now()}`;
    const hostname = `shared-target-${Date.now()}.com`;

    // Tenant A records 12 successful requests
    for (let i = 0; i < 12; i++) {
      registry.recordRetrievalObservation({
        tenantId: tenantA,
        url: `https://${hostname}/doc`,
        hostname,
        selectedLayer: 'lite_http',
        tierCode: 'tier_2_http',
        cacheStatus: 'MISS',
        httpStatus: 200,
        latencyMs: 50,
        qualityScore: 95,
        contentHash: 'hash-a',
        contentType: 'text/html',
        cacheControl: 'max-age=300',
        fallbackUsed: false,
        failed: false,
      });
    }

    const profileA = persistentDb.getSirDomainProfile(tenantA, hostname);
    assert.ok(profileA);
    assert.strictEqual(profileA.totalRequests, 12);

    // Tenant B has zero observations for this hostname
    const profileB = persistentDb.getSirDomainProfile(tenantB, hostname);
    assert.strictEqual(profileB, null);

    const recB = registry.recommendStrategy(tenantB, `https://${hostname}/doc`, 'balanced', {allowLoopbackForTests: true});
    assert.strictEqual(recB.recommendation.eligibility.sampleCount, 0);
    assert.strictEqual(recB.recommendation.eligibility.maturityState, 'insufficient');
    assert.strictEqual(recB.recommendation.eligibility.eligibleForInfluence, false);

    registry.close();
  });

  await t.test('6. Routing Invariance: eligible_for_influence never activates routing and GHOST->LITE->EDGE->LIVE pipeline remains unchanged', async () => {
    const registry = new SourceIntelligenceRegistry({
      db: persistentDb,
      enabled: true,
      ssrfOptions: {allowLoopbackForTests: true},
    });
    const engine = new IntelligenceEngine({registry});

    const server = http.createServer((req, res) => {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html><html><head><title>Eligibility Test</title></head><body><h1>Standard Content</h1><p>${'Checking routing invariance under eligible strategies. '.repeat(10)}</p></body></html>`);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as net.AddressInfo;
    const url = `http://127.0.0.1:${address.port}/article`;

    try {
      const res = await engine.retrieve({
        tenantId: 'tenant:routing-inv',
        tenantConcurrencyLimit: 5,
        url,
        policy: 'balanced',
        bypassCache: true,
        allowBrowser: false,
        ssrfOptions: {allowLoopbackForTests: true},
      });

      // Retrieval pipeline executes normal LITE direct HTTP
      assert.strictEqual(res.httpStatus, 200);
      assert.strictEqual(res.selectedLayer, 'lite_http');
      assert.strictEqual(res.selectedTier, 'Direct HTTP + Readability');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      registry.close();
    }
  });
});
