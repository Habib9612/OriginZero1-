import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import DatabaseSync from 'node:sqlite';

test('Fact-Delta Stream documentation and migration files exist', () => {
  const upSqlPath = path.resolve('server/db/migrations/023_fact_stream_and_dataset_lineage.up.sql');
  const downSqlPath = path.resolve('server/db/migrations/023_fact_stream_and_dataset_lineage.down.sql');
  assert.equal(fs.existsSync(upSqlPath), true);
  assert.equal(fs.existsSync(downSqlPath), true);

  const upSql = fs.readFileSync(upSqlPath, 'utf8');
  assert.match(upSql, /fact_watch_targets/);
  assert.match(upSql, /fact_watches/);
  assert.match(upSql, /fact_deltas/);
  assert.match(upSql, /fact_watch_check_logs/);
});

test('Fact-Stream and Dataset Lineage modules export correctly', async () => {
  process.env.ORIGINZERO_FACT_STREAM_ENABLED = 'true';
  process.env.ORIGINZERO_WATCH_SCHEDULER_ENABLED = 'false';
  process.env.ORIGINZERO_DATASET_LINEAGE_ENABLED = 'true';
  process.env.ORIGINZERO_DRIFT_TRIGGERS_ENABLED = 'true';

  const typesMod = await import('../server/fact-stream/types.ts');
  assert.ok(typesMod.FactStreamError);

  const extractorMod = await import('../server/fact-stream/factExtractor.ts');
  assert.ok(typeof extractorMod.extractFeedEntries === 'function');
  assert.ok(typeof extractorMod.signFactDeltaCertificate === 'function');
  assert.ok(typeof extractorMod.verifyFactDeltaCertificate === 'function');

  const watchStoreMod = await import('../server/fact-stream/watchStore.ts');
  assert.ok(watchStoreMod.WatchStore);

  const watchServiceMod = await import('../server/fact-stream/watchService.ts');
  assert.ok(watchServiceMod.WatchService);

  const watchSchedulerMod = await import('../server/fact-stream/watchScheduler.ts');
  assert.ok(watchSchedulerMod.WatchScheduler);

  const routesMod = await import('../server/fact-stream/routes.ts');
  assert.ok(typeof routesMod.createWatchRouter === 'function');
});
