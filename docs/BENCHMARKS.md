# Reproducing OriginZero Benchmarks

OriginZero includes a deterministic benchmark dataset (`v2.4-verified-100` in `server/benchmark/dataset.ts`) containing:

- **54 controlled local fixtures** served by `server/benchmark/fixtureServer.ts` (static HTML, SPAs requiring headless Chromium, RSS/Atom feeds, sitemaps, JSON-LD, pagination, redirects, volatile pages, anti-bot/restricted responses, and SSRF guard targets).
- **46 public live URLs** for optional live-internet evaluation.

## 1. Run Controlled Local Fixtures (Reproducible, Offline)

Use `IntelligenceEngine` + `startBenchmarkFixtureServer()` with a temporary SQLite database so you do not pollute `./data/originzero.db`:

```bash
export CHROME_EXECUTABLE_PATH="$(which chromium || which google-chrome)"
npx tsx -e "
import('node:fs').then(async fs => {
  const os = await import('node:os');
  const path = await import('node:path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-bench-'));
  process.env.ORIGINZERO_SQLITE_PATH = path.join(tmpDir, 'bench.db');
  process.env.NODE_ENV = 'test';
  const { loadOriginZeroConfig } = await import('./server/config/env.ts');
  const { initializeDatabase, closeDatabase } = await import('./server/db/index.ts');
  const { SourceIntelligenceRegistry } = await import('./server/registry/service.ts');
  const { IntelligenceEngine } = await import('./server/intelligence/routerEngine.ts');
  const { BenchmarkEngine } = await import('./server/benchmark/engine.ts');
  await initializeDatabase();
  const engine = new IntelligenceEngine({ config: loadOriginZeroConfig(), registry: new SourceIntelligenceRegistry() });
  const bench = new BenchmarkEngine(engine);
  const run = await bench.runBenchmark({ allowLocalFixtures: true, subsetCategories: ['static_html', 'javascript_heavy', 'inaccessible'] });
  console.log(JSON.stringify(run.splits.controlledFixture, null, 2));
  await engine.close?.();
  await closeDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
"
```

*Note:* `server/benchmark/routes.ts` intentionally leaves `allowLocalFixtures: false` in production (`server.ts:1424`) so production API requests can never reach loopback addresses.

## 2. Run via the Benchmark API Route

With a running server and a verified customer API key (`oz_live_...`):

```bash
# Inspect dataset metadata
curl -H "Authorization: Bearer $OZ_API_KEY" \
  http://127.0.0.1:3000/api/benchmarks/dataset

# Trigger a run (public URLs only in production mode)
curl -X POST http://127.0.0.1:3000/api/benchmarks/run \
  -H "Authorization: Bearer $OZ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"subsetCategories":["static_html","documentation"]}'
```

## 3. Standalone Extractor A/B Benchmark

To compare native Readability+Turndown vs. live Trafilatura 2.4.0 via the Python sidecar:

```bash
# Requires ./venv with trafilatura/fastapi/uvicorn installed
npx tsx scripts/benchmark_extractors.ts
```

## 4. Cost Modeling Reference

Modeled cost comparisons in `BENCHMARK_RESULTS.md` use `server/billing/costUnits.ts` (`ghost_cache`: 0.05 units / `$0.12` per 1k, `lite_feed`: 0.8 units / `$0.12` per 1k, `lite_http`: 1.0 unit / `$0.28` per 1k, `live_browser`: 25.0 units / `$2.40` per 1k). These are relative billing/compute models, not real cloud provider invoices.
