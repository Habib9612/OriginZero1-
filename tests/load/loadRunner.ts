/**
 * OriginZero Load Test Suite (Native Node.js + undici runner).
 *
 * Choice rationale: Uses built-in Node.js + undici (already a dependency) instead of
 * k6 or autocannon so it runs cleanly in CI-less containers and developer machines with
 * zero extra binary installs or network downloads.
 *
 * Usage (manual pre-release gate; excluded from default CI):
 *   npm run test:load
 *
 * Hot paths covered:
 *  1. POST /api/retrieve — cached (GHOST) target p95 < 500ms, uncached (LITE) target p95 < 3000ms
 *  2. POST /api/model-intelligence/retrieval/query — keyword & hybrid modes at 50 concurrent tenants
 *  3. GET /api/health + GET /api/ready — target p95 < 100ms under load
 *  4. Auth middleware overhead — API-key validation throughput (target 500 req/s)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {Pool} from 'undici';
import {createOriginZeroApp} from '../../server.ts';
import {closeDatabase, getDatabase} from '../../server/db/index.ts';
import type {PersistentDatabase} from '../../server/db/persistentDb.ts';
import {startFixtureServer} from './fixtureServer.ts';

interface LatencyStats {
  name: string;
  requests: number;
  errors: number;
  durationMs: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  target: string;
  passed: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function runBenchmark(opts: {
  name: string;
  pool: Pool;
  totalRequests: number;
  concurrency: number;
  target: string;
  checkPass: (stats: Omit<LatencyStats, 'passed'>) => boolean;
  buildRequest: (idx: number) => {
    method: 'GET' | 'POST';
    path: string;
    headers?: Record<string, string>;
    body?: string;
  };
}): Promise<LatencyStats> {
  const latencies: number[] = [];
  let errors = 0;
  let firstError = '';
  let nextIdx = 0;
  const startedAt = performance.now();

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= opts.totalRequests) return;
      const req = opts.buildRequest(idx);
      const t0 = performance.now();
      try {
        const res = await opts.pool.request({
          path: req.path,
          method: req.method,
          headers: req.headers,
          body: req.body,
          headersTimeout: 10_000,
          bodyTimeout: 10_000,
        });
        if (res.statusCode < 200 || res.statusCode >= 300) {
          errors += 1;
          if (!firstError) {
            const text = await res.body.text().catch(() => '');
            firstError = `HTTP ${res.statusCode}: ${text.slice(0, 200)}`;
          } else {
            await res.body.dump();
          }
        } else {
          await res.body.dump();
        }
      } catch (err) {
        errors += 1;
        if (!firstError) {
          firstError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        latencies.push(performance.now() - t0);
      }
    }
  };

  await Promise.all(Array.from({length: opts.concurrency}, () => worker()));
  const durationMs = Math.max(1, performance.now() - startedAt);
  latencies.sort((a, b) => a - b);

  if (firstError) {
    console.warn(`[load] ${opts.name} sample error -> ${firstError}`);
  }

  const partial: Omit<LatencyStats, 'passed'> = {
    name: opts.name,
    requests: opts.totalRequests,
    errors,
    durationMs: Number(durationMs.toFixed(1)),
    rps: Number(((opts.totalRequests / durationMs) * 1000).toFixed(1)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    maxMs: Number((latencies[latencies.length - 1] ?? 0).toFixed(2)),
    target: opts.target,
  };
  return {...partial, passed: opts.checkPass(partial)};
}

function inspectExplainPlans(): Array<{query: string; plan: string}> {
  const db = getDatabase();
  if (db.driver !== 'sqlite') return [];
  const sqlite = (db as unknown as PersistentDatabase).getSqliteConnection();
  const queries = [
    `SELECT * FROM api_keys WHERE key_hash = 'test_hash' AND is_revoked = 0 LIMIT 1`,
    `SELECT * FROM mi_knowledge_spaces WHERE tenant_id = 'tenant_load_0' AND status = 'active' ORDER BY updated_at DESC LIMIT 20`,
    `SELECT * FROM mi_chunks WHERE tenant_id = 'tenant_load_0' AND is_active = 1 LIMIT 20`,
  ];
  const plans: Array<{query: string; plan: string}> = [];
  for (const q of queries) {
    try {
      const rows = sqlite.prepare(`EXPLAIN QUERY PLAN ${q}`).all() as Array<Record<string, unknown>>;
      plans.push({
        query: q,
        plan: rows.map((r) => String(r.detail ?? '')).join(' | '),
      });
    } catch {
      plans.push({query: q, plan: 'table unavailable or schema differs'});
    }
  }
  return plans;
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-load-'));
  const sqlitePath = path.join(tmpDir, 'load.db');
  const adminKey = `oz_admin_load_${crypto.randomBytes(12).toString('hex')}`;

  process.env.ORIGINZERO_ENV_CODE = 'test';
  process.env.NODE_ENV = 'test';
  process.env.ORIGINZERO_DATABASE_DRIVER = 'sqlite';
  process.env.ORIGINZERO_SQLITE_PATH = sqlitePath;
  process.env.ORIGINZERO_ADMIN_KEY = adminKey;
  process.env.ORIGINZERO_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.ORIGINZERO_MODEL_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  process.env.ORIGINZERO_REQUIRE_API_KEY = 'true';
  process.env.ORIGINZERO_RATE_LIMIT_MAX = '100000';
  process.env.ORIGINZERO_GLOBAL_RATE_LIMIT = '100000';

  const fixture = await startFixtureServer();
  const {app, engine, authRegistry, registry} = await createOriginZeroApp({
    skipVite: true,
    allowLoopbackForTests: true,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const pool = new Pool(baseUrl, {connections: 64, pipelining: 1});

  try {
    // Provision 50 distinct tenants & API keys for concurrent retrieval & auth tests
    const tenantCount = 50;
    const tenants: Array<{tenantId: string; apiKey: string; spaceId: string}> = [];

    for (let i = 0; i < tenantCount; i += 1) {
      const issued = await authRegistry.issueTenantApiKeyAsync(`load-key-${i}`, {
        environment: 'production',
        concurrencyLimit: 100,
      });

      const spaceRes = await pool.request({
        path: '/api/model-intelligence/spaces',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': issued.apiKey,
        },
        body: JSON.stringify({
          name: `Load Space ${i}`,
          description: 'Load test knowledge space',
        }),
      });
      const spaceBody = (await spaceRes.body.json().catch(() => ({}))) as {space?: {spaceId?: string}};
      tenants.push({
        tenantId: issued.tenantId,
        apiKey: issued.apiKey,
        spaceId: spaceBody.space?.spaceId || '',
      });
    }

    // Warm one fixture page in GHOST cache + warm connection pool & search path
    const cachedUrl = `${fixture.baseUrl}/article-1`;
    await pool
      .request({
        path: '/api/health',
        method: 'GET',
      })
      .then((r) => r.body.dump());
    await pool
      .request({
        path: '/api/retrieve',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': tenants[0].apiKey,
        },
        body: JSON.stringify({url: cachedUrl, policy: 'lowest_latency'}),
      })
      .then((r) => r.body.dump());
    await pool
      .request({
        path: '/api/model-intelligence/retrieval/search/lexical',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': tenants[0].apiKey,
        },
        body: JSON.stringify({query: 'warmup', topK: 5}),
      })
      .then((r) => r.body.dump());

    const results: LatencyStats[] = [];

    // 1a. Health endpoint under load
    results.push(
      await runBenchmark({
        name: 'GET /api/health',
        pool,
        totalRequests: 200,
        concurrency: 20,
        target: 'p95 < 100ms',
        checkPass: (s) => s.errors === 0 && s.p95Ms < 100,
        buildRequest: () => ({method: 'GET', path: '/api/health'}),
      })
    );

    // 1b. Ready endpoint under load
    results.push(
      await runBenchmark({
        name: 'GET /api/ready',
        pool,
        totalRequests: 200,
        concurrency: 20,
        target: 'p95 < 100ms',
        checkPass: (s) => s.errors === 0 && s.p95Ms < 100,
        buildRequest: () => ({method: 'GET', path: '/api/ready'}),
      })
    );

    // 2a. POST /api/retrieve — cached (GHOST)
    results.push(
      await runBenchmark({
        name: 'POST /api/retrieve (cached GHOST)',
        pool,
        totalRequests: 150,
        concurrency: 15,
        target: 'p95 < 500ms',
        checkPass: (s) => s.errors === 0 && s.p95Ms < 500,
        buildRequest: (i) => ({
          method: 'POST',
          path: '/api/retrieve',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': tenants[i % 10].apiKey,
          },
          body: JSON.stringify({url: cachedUrl, policy: 'lowest_latency', bypassCache: false}),
        }),
      })
    );

    // 2b. POST /api/retrieve — uncached (LITE vs local fixture)
    results.push(
      await runBenchmark({
        name: 'POST /api/retrieve (uncached LITE)',
        pool,
        totalRequests: 60,
        concurrency: 10,
        target: 'p95 < 3000ms',
        checkPass: (s) => s.errors === 0 && s.p95Ms < 3000,
        buildRequest: (i) => ({
          method: 'POST',
          path: '/api/retrieve',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': tenants[i % 10].apiKey,
          },
          body: JSON.stringify({
            url: `${fixture.baseUrl}/article-2?n=${i}`,
            policy: 'lowest_latency',
            bypassCache: true,
            allowBrowser: false,
          }),
        }),
      })
    );

    // 3a. Retrieval search — keyword mode across 50 concurrent tenants
    results.push(
      await runBenchmark({
        name: 'POST /api/model-intelligence/retrieval/search (keyword, 50 tenants)',
        pool,
        totalRequests: 200,
        concurrency: 50,
        target: 'p95 < 500ms',
        checkPass: (s) => s.errors === 0 && s.p95Ms < 500,
        buildRequest: (i) => {
          const t = tenants[i % tenants.length];
          return {
            method: 'POST',
            path: '/api/model-intelligence/retrieval/search/lexical',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': t.apiKey,
            },
            body: JSON.stringify({
              query: 'OriginZero caching tiers',
              ...(t.spaceId ? {spaceIds: [t.spaceId]} : {}),
              topK: 5,
            }),
          };
        },
      })
    );

    // 3b. Retrieval search — hybrid mode across 50 concurrent tenants
    results.push(
      await runBenchmark({
        name: 'POST /api/model-intelligence/retrieval/search (hybrid, 50 tenants)',
        pool,
        totalRequests: 200,
        concurrency: 50,
        target: 'p95 < 500ms',
        checkPass: (s) => s.errors === 0 && s.p95Ms < 500,
        buildRequest: (i) => {
          const t = tenants[i % tenants.length];
          return {
            method: 'POST',
            path: '/api/model-intelligence/retrieval/search/hybrid',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': t.apiKey,
            },
            body: JSON.stringify({
              query: 'hybrid search evaluation',
              ...(t.spaceId ? {spaceIds: [t.spaceId]} : {}),
              topK: 5,
            }),
          };
        },
      })
    );

    // 4. Auth middleware overhead (API-key validation at high concurrency)
    results.push(
      await runBenchmark({
        name: 'Auth middleware (GET /api/model-intelligence/spaces)',
        pool,
        totalRequests: 500,
        concurrency: 50,
        target: 'rps >= 500 or p95 < 100ms',
        checkPass: (s) => s.errors === 0 && (s.rps >= 500 || s.p95Ms < 100),
        buildRequest: (i) => ({
          method: 'GET',
          path: '/api/model-intelligence/spaces',
          headers: {'X-API-Key': tenants[i % tenants.length].apiKey},
        }),
      })
    );

    const explainPlans = inspectExplainPlans();
    console.log(JSON.stringify({timestamp: new Date().toISOString(), results, explainPlans}, null, 2));

    const outPath = process.env.LOAD_REPORT_OUT;
    if (outPath) {
      const lines = [
        '# OriginZero Load Test Baseline Report',
        '',
        `- **Timestamp**: ${new Date().toISOString()}`,
        `- **Runner**: Native Node.js + \`undici.Pool\` (\`tests/load/loadRunner.ts\`)`,
        `- **Why not k6/autocannon**: Zero extra external binary or package installs required; runs deterministically against an in-process localhost fixture server with zero external egress.`,
        `- **Database**: SQLite (WAL mode, temp DB)`,
        `- **CI Status**: Excluded from default CI (` + '`npm run test:load`' + ` is run manually before releases).`,
        '',
        '## Measured Results',
        '',
        '| Workload | Requests | Errors | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target | Pass |',
        '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |',
        ...results.map(
          (r) =>
            `| ${r.name} | ${r.requests} | ${r.errors} | ${r.rps} | ${r.p50Ms} | ${r.p95Ms} | ${r.p99Ms} | ${r.maxMs} | ${r.target} | ${r.passed ? 'PASS' : 'FAIL'} |`
        ),
        '',
        '## EXPLAIN QUERY PLAN (Hot Queries)',
        '',
        ...explainPlans.map((p) => `- \`${p.query}\`\n  - Plan: ${p.plan}`),
        '',
        '## Notes & Production Caveats',
        '',
        '- Measurements above were captured on a single local Node.js process with SQLite WAL and an in-process fixture server (`tests/load/fixtureServer.ts`).',
        '- Multi-instance horizontal load, TLS termination, and live PostgreSQL + Valkey pooling should be re-baselined in staging before high-traffic launches.',
        '',
      ];
      fs.mkdirSync(path.dirname(outPath), {recursive: true});
      fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
    }

    const failed = results.filter((r) => !r.passed);
    if (failed.length > 0) {
      console.error(`Load test targets not met: ${failed.map((f) => f.name).join(', ')}`);
      process.exitCode = 1;
    }
  } finally {
    registry.scheduler.stop();
    await pool.close().catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await engine.close().catch(() => {});
    await fixture.close().catch(() => {});
    await closeDatabase().catch(() => {});
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
}

main().catch((err) => {
  console.error('Load runner failed:', err);
  process.exit(1);
});
