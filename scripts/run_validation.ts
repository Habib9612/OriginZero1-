import {createOriginZeroApp} from '../server.ts';
import {BENCHMARK_DATASET, BENCHMARK_DATASET_VERSION} from '../server/benchmark/dataset.ts';
import {BenchmarkEngine} from '../server/benchmark/engine.ts';

async function main() {
  console.log(`=== ORIGINZERO PHASE 2.4 BENCHMARK VALIDATION (${BENCHMARK_DATASET_VERSION}) ===`);
  const applet = await createOriginZeroApp({
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
  });

  const engine = applet.engine;
  const benchmarkEngine = new BenchmarkEngine(engine);

  try {
    console.log(
      `Running ${BENCHMARK_DATASET.length} test cases (isolated local fixture server enabled for controlled_fixture routes; strict SSRF enforced for public_live & ds-100)...`
    );
    const runRecord = await benchmarkEngine.runBenchmark({
      includeCompetitors: false,
      allowLocalFixtures: true,
    });

    console.log('\n--- PUBLIC-LIVE SPLIT ---');
    console.log(JSON.stringify(runRecord.splits.publicLive, null, 2));

    console.log('\n--- CONTROLLED LOCAL FIXTURE SPLIT ---');
    console.log(JSON.stringify(runRecord.splits.controlledFixture, null, 2));

    console.log('\n--- FULL RUN RECORD ---');
    console.log(JSON.stringify(runRecord, null, 2));
    console.log(`=== PHASE 2.4 VALIDATION COMPLETE (runId=${runRecord.runId}) ===`);
  } finally {
    await engine.close();
  }
}

void main().catch((err) => {
  console.error('Phase 2.4 validation failed:', err);
  process.exit(1);
});
