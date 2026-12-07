import {createOriginZeroApp} from '../server.ts';
import {BenchmarkEngine} from '../server/benchmark/engine.ts';
import {BENCHMARK_DATASET} from '../server/benchmark/dataset.ts';

async function main() {
  console.log('=== ORIGINZERO PHASE 2.2 BENCHMARK & ROUTING INTELLIGENCE VALIDATION ===');
  const applet = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const engine = applet.engine;
  const benchmarkEngine = new BenchmarkEngine(engine);

  console.log(`Running expanded benchmark suite across ${BENCHMARK_DATASET.length} test cases...`);
  const runRecord = await benchmarkEngine.runBenchmark({includeCompetitors: false});

  console.log('\n--- PHASE 2.2 VALIDATION RESULTS ---');
  console.log(JSON.stringify(runRecord, null, 2));

  await engine.close();
  console.log('=== PHASE 2.2 VALIDATION COMPLETE ===');
}

void main().catch((err) => {
  console.error('Phase 2.2 validation failed:', err);
  process.exit(1);
});
