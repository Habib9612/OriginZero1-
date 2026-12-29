import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {ValkeyLeaderElector, type LeaderLockClient} from '../server/fact-stream/leaderElection.ts';
import {WatchScheduler} from '../server/fact-stream/watchScheduler.ts';
import type {WatchService} from '../server/fact-stream/watchService.ts';
import {getFunnelSummary, recordFunnelEvent} from '../server/observability/activationFunnel.ts';
import {buildWeeklyOpsDigest, emitWeeklyOpsDigest} from '../server/observability/opsDigest.ts';
import {LaneSaturatedError, WorkloadLaneController} from '../server/reliability/workloadLanes.ts';
import {TenantRateLimiter, type RateLimitRedisClient} from '../server/security/rateLimiter.ts';

function createMockLeaderRedis(): {
  client: LeaderLockClient;
  expireLock: () => void;
  getHolder: () => string | null;
} {
  let holder: string | null = null;
  let expiresAt = 0;

  const isAlive = () => {
    if (holder && Date.now() >= expiresAt) {
      holder = null;
    }
    return holder !== null;
  };

  const client: LeaderLockClient = {
    async set(_key, value, _pxMode, ttlMs, _nxMode) {
      if (!isAlive()) {
        holder = value;
        expiresAt = Date.now() + ttlMs;
        return 'OK';
      }
      return null;
    },
    async eval(script, _numKeys, _key, token, ttlMs) {
      if (!isAlive() || holder !== token) return 0;
      if (script.includes('PEXPIRE')) {
        expiresAt = Date.now() + Number(ttlMs ?? 30_000);
        return 1;
      }
      if (script.includes('DEL')) {
        holder = null;
        expiresAt = 0;
        return 1;
      }
      return 0;
    },
    async quit() {
      return 'OK';
    },
  };

  return {
    client,
    expireLock: () => {
      holder = null;
      expiresAt = 0;
    },
    getHolder: () => (isAlive() ? holder : null),
  };
}

function createMockRateLimitRedis(opts: {failOnExec?: boolean} = {}): {
  client: RateLimitRedisClient;
  counts: Map<string, number[]>;
} {
  const counts = new Map<string, number[]>();
  const client: RateLimitRedisClient = {
    multi() {
      const ops: Array<() => [Error | null, unknown]> = [];
      const pipe = {
        zremrangebyscore(key: string, _min: number, max: number) {
          ops.push(() => {
            const arr = (counts.get(key) ?? []).filter((t) => t > max);
            counts.set(key, arr);
            return [null, 0];
          });
          return pipe;
        },
        zcard(key: string) {
          ops.push(() => [null, (counts.get(key) ?? []).length]);
          return pipe;
        },
        zadd(key: string, score: number) {
          ops.push(() => {
            const arr = counts.get(key) ?? [];
            arr.push(score);
            counts.set(key, arr);
            return [null, 1];
          });
          return pipe;
        },
        pexpire() {
          ops.push(() => [null, 1]);
          return pipe;
        },
        async exec() {
          if (opts.failOnExec) {
            throw new Error('ECONNRESET: mock valkey unavailable');
          }
          return ops.map((fn) => fn());
        },
      };
      return pipe;
    },
    async zrange(key) {
      const arr = counts.get(key) ?? [];
      if (!arr.length) return [];
      return ['member', String(arr[0])];
    },
    async quit() {
      return 'OK';
    },
  };
  return {client, counts};
}

test('Phase 8: multi-node coordination, workload lanes, trust artifacts, and launch ops', async (t) => {
  await t.test('1. TenantRateLimiter uses Valkey when healthy, respects flag, and fails OPEN to memory on error', async () => {
    const healthyMock = createMockRateLimitRedis();
    const valkeyLimiter = new TenantRateLimiter(2, 60_000, {
      valkeyEnabled: true,
      redisClient: healthyMock.client,
      keyPrefix: 'oz:test:',
    });
    assert.equal(valkeyLimiter.getBackendMode(), 'valkey');

    const d1 = await valkeyLimiter.checkAsync('tenant-a');
    const d2 = await valkeyLimiter.checkAsync('tenant-a');
    const d3 = await valkeyLimiter.checkAsync('tenant-a');
    assert.equal(d1.backend, 'valkey');
    assert.equal(d1.allowed, true);
    assert.equal(d2.allowed, true);
    assert.equal(d3.allowed, false);

    // Flag disabled -> forces memory backend even with redisClient supplied
    const disabledFlagLimiter = new TenantRateLimiter(2, 60_000, {
      valkeyEnabled: false,
      redisClient: healthyMock.client,
    });
    assert.equal(disabledFlagLimiter.getBackendMode(), 'memory');
    const memDec = await disabledFlagLimiter.checkAsync('tenant-a');
    assert.equal(memDec.backend, 'memory');
    assert.equal(memDec.allowed, true);

    // Failing Valkey -> fails OPEN to in-memory (does not throw or reject valid traffic)
    const failingMock = createMockRateLimitRedis({failOnExec: true});
    const fallbackLimiter = new TenantRateLimiter(5, 60_000, {
      valkeyEnabled: true,
      redisClient: failingMock.client,
    });
    const fallbackRes = await fallbackLimiter.checkAsync('tenant-b');
    assert.equal(fallbackRes.allowed, true);
    assert.equal(fallbackRes.backend, 'memory');
    assert.equal(fallbackLimiter.getBackendMode(), 'memory');
  });

  await t.test('2. WatchScheduler leader election enforces single leader, renewal, release, and TTL failover', async () => {
    const lock = createMockLeaderRedis();
    const electorA = new ValkeyLeaderElector({nodeId: 'node-a', client: lock.client, ttlMs: 30_000});
    const electorB = new ValkeyLeaderElector({nodeId: 'node-b', client: lock.client, ttlMs: 30_000});

    let checksRun = 0;
    const fakeService = {
      store: {
        async listDueTargets() {
          return [{targetId: 't1', hostname: 'example.com'}];
        },
      },
      async checkTarget() {
        checksRun += 1;
      },
    } as unknown as WatchService;

    const schedA = new WatchScheduler({service: fakeService, leaderElector: electorA});
    const schedB = new WatchScheduler({service: fakeService, leaderElector: electorB});

    const tickA1 = await schedA.tick();
    const tickB1 = await schedB.tick();
    assert.equal(tickA1.leader, true);
    assert.equal(tickA1.processed, 1);
    assert.equal(tickB1.leader, false);
    assert.equal(tickB1.processed, 0);
    assert.equal(checksRun, 1);

    // Renewal keeps node-a as leader
    const tickA2 = await schedA.tick();
    assert.equal(tickA2.leader, true);
    assert.equal(tickA2.processed, 1);
    assert.equal(lock.getHolder(), 'node-a');

    // Explicit release / TTL expiry allows failover to node-b
    await electorA.release();
    assert.equal(lock.getHolder(), null);
    const tickB2 = await schedB.tick();
    assert.equal(tickB2.leader, true);
    assert.equal(tickB2.processed, 1);
    assert.equal(lock.getHolder(), 'node-b');

    // Simulated TTL expiry
    lock.expireLock();
    const tickA3 = await schedA.tick();
    assert.equal(tickA3.leader, true);
    assert.equal(lock.getHolder(), 'node-a');
  });

  await t.test('3. docker-compose.prod.yml defines Caddy LB, 2 app replicas, postgres, valkey, and isolated python-engine', () => {
    const composePath = path.resolve('docker-compose.prod.yml');
    const caddyPath = path.resolve('ops/Caddyfile');
    assert.equal(fs.existsSync(composePath), true);
    assert.equal(fs.existsSync(caddyPath), true);

    const compose = fs.readFileSync(composePath, 'utf8');
    for (const svc of ['lb:', 'app-1:', 'app-2:', 'postgres:', 'valkey:', 'python-engine:']) {
      assert.ok(compose.includes(svc), `Missing service ${svc} in docker-compose.prod.yml`);
    }
    assert.ok(compose.includes('ORIGINZERO_VALKEY_RATE_LIMIT'), 'Missing Valkey rate limit flag');
    assert.ok(compose.includes('VALKEY_URL'), 'Missing VALKEY_URL wiring');
    assert.ok(compose.includes('DATABASE_URL'), 'Missing DATABASE_URL wiring');
    assert.ok(compose.includes('originzero_internal'), 'Missing internal network isolation');
    assert.ok(compose.includes('internal: true'), 'originzero_internal must declare internal: true');

    // python-engine section must not expose host ports or egress network
    const pyBlock = compose.split('\n  python-engine:\n')[1]?.split('\nvolumes:')[0] ?? '';
    assert.ok(pyBlock.includes('originzero_internal'));
    assert.equal(pyBlock.includes('originzero_egress'), false);
    assert.equal(/\bports:\s*/.test(pyBlock), false);

    // Trust docs exist and do not claim unheld SOC 2 certification
    for (const docPath of ['docs/SECURITY.md', 'docs/DATA_HANDLING.md', 'docs/COMPLIANCE_ROADMAP.md']) {
      assert.equal(fs.existsSync(path.resolve(docPath)), true, `Missing ${docPath}`);
    }
    const roadmap = fs.readFileSync(path.resolve('docs/COMPLIANCE_ROADMAP.md'), 'utf8');
    assert.match(roadmap, /not yet certified|planned/i);
  });

  await t.test('4. WorkloadLaneController isolates lanes, queues background work, enforces agent per-tenant fairness, and splits LIVE 70/30', async () => {
    const lanes = new WorkloadLaneController({
      interactiveMaxConcurrent: 2,
      agentMaxConcurrent: 4,
      backgroundMaxConcurrent: 1,
      liveInteractiveAgentRatioPct: 70,
      backgroundQueueLimit: 4,
    });

    assert.deepEqual(lanes.getLiveSlotSplit(10), {interactiveAgentSlots: 7, backgroundSlots: 3});

    // Saturate background lane + queue a second job
    const relBg1 = await lanes.acquire('background');
    let bg2Started = false;
    const bg2Promise = lanes.acquire('background').then((rel) => {
      bg2Started = true;
      return rel;
    });
    assert.equal(bg2Started, false);
    assert.equal(lanes.getSnapshot().background.active, 1);
    assert.equal(lanes.getSnapshot().background.queued, 1);

    // Interactive lane is completely unblocked while background is saturated + queued
    const relInt1 = await lanes.acquire('interactive');
    const relInt2 = await lanes.acquire('interactive');
    await assert.rejects(() => lanes.acquire('interactive'), (err: unknown) => {
      return err instanceof LaneSaturatedError && err.retryAfterSeconds > 0 && err.lane === 'interactive';
    });
    relInt1();
    relInt2();

    // Release bg1 -> queued bg2 immediately receives slot
    relBg1();
    const relBg2 = await bg2Promise;
    assert.equal(bg2Started, true);
    relBg2();
    assert.equal(lanes.getSnapshot().background.active, 0);
    assert.equal(lanes.getSnapshot().background.queued, 0);

    // Agent lane per-tenant fairness: tenant-A burst (cap = floor(4/2) = 2) cannot starve tenant-B
    const relA1 = await lanes.acquire('agent', {tenantId: 'tenant-A'});
    const relA2 = await lanes.acquire('agent', {tenantId: 'tenant-A'});
    await assert.rejects(
      () => lanes.acquire('agent', {tenantId: 'tenant-A'}),
      LaneSaturatedError
    );
    const relB1 = await lanes.acquire('agent', {tenantId: 'tenant-B'});
    relA1();
    relA2();
    relB1();
  });

  await t.test('5. Ops digest returns emitted:false when flag off and builds plain-text summary when enabled', async () => {
    const offRes = await emitWeeklyOpsDigest({enabled: false});
    assert.equal(offRes.emitted, false);
    assert.equal(offRes.sentEmail, false);

    const onRes = await emitWeeklyOpsDigest({enabled: true});
    assert.equal(onRes.emitted, true);
    assert.ok(onRes.report?.plainText.includes('OriginZero Weekly Operations Digest'));
    const report = buildWeeklyOpsDigest();
    assert.ok(typeof report.metrics.error5xxRatePct24h === 'number');
    assert.ok(Array.isArray(report.metrics.topErrors));
  });

  await t.test('6. Server exposes counts-only /api/health.lanes, idempotent funnel events, and admin-only funnel/error-budget endpoints', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-phase8-'));
    const prevDbPath = process.env.ORIGINZERO_SQLITE_PATH;
    const prevDriver = process.env.ORIGINZERO_DATABASE_DRIVER;
    const prevAdminKey = process.env.ORIGINZERO_ADMIN_KEY;
    const prevHistoryPath = process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH;

    const adminKey = 'oz_test_admin_key_phase8_secure_987654';
    process.env.ORIGINZERO_DATABASE_DRIVER = 'sqlite';
    process.env.ORIGINZERO_SQLITE_PATH = path.join(tmpDir, 'phase8.sqlite');
    process.env.ORIGINZERO_ADMIN_KEY = adminKey;
    process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH = path.join(tmpDir, 'discovery-history.json');

    const {app, authRegistry, mcpServer} = await createOriginZeroApp({
      skipVite: true,
      allowLoopbackForTests: true,
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const port = (server.address() as {port: number}).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // /api/health exposes counts-only lanes
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as {
        lanes?: {
          interactive: {active: number; queued: number};
          agent: {active: number; queued: number};
          background: {active: number; queued: number};
        };
      };
      assert.ok(healthBody.lanes, 'Expected lanes on /api/health');
      assert.deepEqual(Object.keys(healthBody.lanes!).sort(), ['agent', 'background', 'interactive']);
      assert.deepEqual(Object.keys(healthBody.lanes!.interactive).sort(), ['active', 'queued']);

      // Idempotent funnel recording
      const t1 = `org_p8_${Date.now()}_a`;
      const t2 = `org_p8_${Date.now()}_b`;
      assert.equal(await recordFunnelEvent(t1, 'signup'), true);
      assert.equal(await recordFunnelEvent(t1, 'signup'), false); // duplicate ignored
      assert.equal(await recordFunnelEvent(t1, 'first_api_key'), true);
      assert.equal(await recordFunnelEvent(t1, 'first_retrieval'), true);
      assert.equal(await recordFunnelEvent(t2, 'signup'), true);

      const summary = await getFunnelSummary('console');
      assert.equal(summary.product, 'console');
      const signupStep = summary.steps.find((s) => s.step === 'signup');
      const apiKeyStep = summary.steps.find((s) => s.step === 'first_api_key');
      assert.ok(signupStep && signupStep.count >= 2);
      assert.ok(apiKeyStep && apiKeyStep.count >= 1);

      // Non-admin API key & unauthenticated requests get 403
      const issuedKey = await authRegistry.issueTenantApiKeyAsync('phase8-nonadmin-key', {
        environment: 'development',
      });
      for (const endpoint of ['/api/console/funnel', '/api/studio/funnel', '/api/admin/error-budget']) {
        const unauth = await fetch(`${baseUrl}${endpoint}`);
        assert.equal(unauth.status, 403, `${endpoint} unauth should be 403`);

        const nonAdmin = await fetch(`${baseUrl}${endpoint}`, {
          headers: {Authorization: `Bearer ${issuedKey.apiKey}`},
        });
        assert.equal(nonAdmin.status, 403, `${endpoint} non-admin should be 403`);

        const adminOk = await fetch(`${baseUrl}${endpoint}`, {
          headers: {'X-Admin-Key': adminKey},
        });
        assert.equal(adminOk.status, 200, `${endpoint} with admin key should be 200`);
      }

      const ebRes = await fetch(`${baseUrl}/api/admin/error-budget`, {
        headers: {'X-Admin-Key': adminKey},
      });
      const ebBody = (await ebRes.json()) as {
        windows?: {'1h'?: {totalRequests: number; error5xxRatePct: number}; '24h'?: {totalRequests: number}};
        lanes?: unknown;
      };
      assert.ok(ebBody.windows?.['1h']);
      assert.ok(ebBody.windows?.['24h']);
      assert.ok(ebBody.lanes);
    } finally {
      await mcpServer.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const restore = (k: string, v: string | undefined) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      };
      restore('ORIGINZERO_SQLITE_PATH', prevDbPath);
      restore('ORIGINZERO_DATABASE_DRIVER', prevDriver);
      restore('ORIGINZERO_ADMIN_KEY', prevAdminKey);
      restore('ORIGINZERO_DISCOVERY_HISTORY_PATH', prevHistoryPath);
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  });
});
