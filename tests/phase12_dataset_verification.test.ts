import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';

import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {DatasetStore} from '../server/model-intelligence/datasets/datasetStore.ts';
import {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import {createDatasetsRouter} from '../server/model-intelligence/datasets/routes.ts';
import {computeDatasetFreshness} from '../server/model-intelligence/datasets/freshness.ts';
import {detectRecordLicense, validateSpdxLicense} from '../server/model-intelligence/datasets/license.ts';
import {computeVerifiedStatus} from '../server/model-intelligence/datasets/verification.ts';
import {HtmlParser} from '../server/model-intelligence/extraction/parsers/htmlParser.ts';
import {SpacesService} from '../server/model-intelligence/spaces/spacesService.ts';
import {SpacesStore} from '../server/model-intelligence/spaces/spacesStore.ts';
import {RetrievalStore} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {IntelligenceEngine} from '../server/intelligence/routerEngine.ts';

const MIGRATIONS_TO_LOAD = [
  '003_model_intelligence.up.sql',
  '004_model_intelligence_extraction.up.sql',
  '005_model_intelligence_retrieval.up.sql',
  '006_model_intelligence_spaces.up.sql',
  '010_model_intelligence_training_studio.up.sql',
  '021_model_studio_oss_integrations.up.sql',
  '023_fact_stream_and_dataset_lineage.up.sql',
  '027_dataset_freshness_license_verification.up.sql',
];

function createIsolatedDatasetDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const file of MIGRATIONS_TO_LOAD) {
    const rawSql = fs.readFileSync(path.resolve(process.cwd(), 'server/db/migrations', file), 'utf8');
    // Remove Postgres-only PL/pgSQL or IF NOT EXISTS ALTER syntax incompatible with SQLite
    const sanitized = rawSql
      .replace(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$ LANGUAGE plpgsql;/gi, '')
      .replace(/DROP TRIGGER IF EXISTS[\s\S]*?;/gi, '')
      .replace(/CREATE TRIGGER[\s\S]*?;/gi, '')
      .replace(/WHERE source_id IS NOT NULL AND status != 'deleted';/gi, ';')
      .replace(/ADD COLUMN IF NOT EXISTS /gi, 'ADD COLUMN ')
      .replace(/ALTER TABLE mi_subscription_plans[\s\S]*?;/gi, '')
      .replace(/BIGINT/gi, 'INTEGER');
    try {
      db.exec(sanitized);
    } catch {
      // Fallback statement-by-statement for any already-present column in ALTER
      for (const stmt of sanitized.split(';')) {
        const s = stmt.trim();
        if (!s) continue;
        try {
          db.exec(`${s};`);
        } catch {
          // Ignore duplicate column error in SQLite
        }
      }
    }
  }

  // Also ensure WatchStore's SQLite schema columns exist for cadence/delta testing
  db.exec(`
    DROP TABLE IF EXISTS fact_deltas;
    DROP TABLE IF EXISTS fact_watches;
    DROP TABLE IF EXISTS fact_watch_targets;
    CREATE TABLE fact_watch_targets (
      target_id TEXT PRIMARY KEY,
      canonical_url TEXT NOT NULL UNIQUE,
      hostname TEXT NOT NULL,
      path_pattern TEXT NOT NULL DEFAULT '/',
      adaptive_interval_seconds INTEGER NOT NULL DEFAULT 3600,
      next_check_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE fact_watches (
      watch_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      target_id TEXT NOT NULL REFERENCES fact_watch_targets(target_id) ON DELETE CASCADE,
      check_interval_hint INTEGER NOT NULL DEFAULT 3600,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE fact_deltas (
      delta_id TEXT PRIMARY KEY,
      target_id TEXT NOT NULL REFERENCES fact_watch_targets(target_id) ON DELETE CASCADE,
      watch_id TEXT NOT NULL REFERENCES fact_watches(watch_id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL,
      detected_at TEXT NOT NULL
    );
  `);

  return db;
}

function createQuality(score = 90) {
  return {
    completeness: score,
    accuracy: score,
    evidenceCoverage: score,
    diversity: score,
    duplicationPenalty: 0,
    governanceCompliance: 100,
    freshness: score,
    overallScore: score,
    explanation: ['test score'],
  };
}

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

function createServiceForDb(db: DatabaseSync) {
  const store = new DatasetStore({sqliteDb: db});
  const spacesStore = new SpacesStore({sqlite: db});
  const spacesService = new SpacesService({store: spacesStore});
  const retrievalStore = new RetrievalStore({sqlite: db});
  const service = new DatasetService({store, spacesService, retrievalStore});
  return {store, service};
}

async function startTestApp(service: DatasetService, engine?: IntelligenceEngine) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).tenant = {tenantId: 'tenant_p12', projectId: 'proj_1', userId: 'user_1'};
    next();
  });
  app.use(
    '/api/model-intelligence/datasets',
    createDatasetsRouter(service, {
      engine,
      allowLoopbackForTests: true,
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as {port: number};
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/api/model-intelligence/datasets`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Migration 027 exists and is registered in postgresMigrations', () => {
  const upPath = path.resolve(process.cwd(), 'server/db/migrations/027_dataset_freshness_license_verification.up.sql');
  const downPath = path.resolve(process.cwd(), 'server/db/migrations/027_dataset_freshness_license_verification.down.sql');
  assert.equal(fs.existsSync(upPath), true);
  assert.equal(fs.existsSync(downPath), true);

  const upSql = fs.readFileSync(upPath, 'utf8');
  assert.match(upSql, /freshness_score/);
  assert.match(upSql, /freshness_computed_at/);
  assert.match(upSql, /verified_at/);
  assert.match(upSql, /source_license/);
  assert.match(upSql, /license_source/);

  const pgMigs = getDefaultPostgresMigrations();
  const mig27 = pgMigs.find((m) => m.version === 27);
  assert.ok(mig27, 'Migration 27 must be registered');
  assert.equal(mig27.name, '027_dataset_freshness_license_verification');
});

test('Flag-OFF isolation: responses and endpoints are unchanged/404 when flags are false', async () => {
  await withEnv(
    {
      ORIGINZERO_DATASET_FRESHNESS: 'false',
      ORIGINZERO_LICENSE_TRACKING: 'false',
      ORIGINZERO_VERIFIED_DATASETS: 'false',
    },
    async () => {
      const db = createIsolatedDatasetDb();
      const {store, service} = createServiceForDb(db);
      const ds = await service.createDataset({tenantId: 'tenant_p12', name: 'Flag Off Dataset'});
      const ver = await store.createVersion({datasetId: ds.datasetId, tenantId: 'tenant_p12', versionNumber: 1, recordCount: 1});
      const rec = await store.saveRecord({
        datasetId: ds.datasetId,
        versionId: ver.versionId,
        tenantId: 'tenant_p12',
        externalId: 'r1',
        prompt: 'What is OriginZero?',
        completion: 'An intelligence runtime.',
        sourceMetadata: {
          artifactId: 'art1',
          artifactVersionId: 'av1',
          spaceId: 'spc1',
          blockIds: [],
          chunkIds: [],
          governanceState: 'INCLUDED',
          isRedacted: false,
          isTrainingBlocked: false,
          sourceFilename: 'doc.md',
        },
        qualityScores: createQuality(95),
        validationStatus: 'approved',
      });

      const srv = await startTestApp(service);
      try {
        const detailRes = await fetch(`${srv.baseUrl}/${ds.datasetId}`);
        assert.equal(detailRes.status, 200);
        const detailJson = await detailRes.json();
        assert.equal(detailJson.freshness, undefined);
        assert.equal(detailJson.licenseSummary, undefined);
        assert.equal(detailJson.verification, undefined);
        assert.equal(detailJson.dataset.freshnessScore, undefined);
        assert.equal(detailJson.dataset.verifiedAt, undefined);

        const verRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/verification`);
        assert.equal(verRes.status, 404);

        const bulkRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/records/set-license`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({sourceLicense: 'MIT'}),
        });
        assert.equal(bulkRes.status, 404);

        const patchRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/records/${rec.recordId}`, {
          method: 'PATCH',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({sourceLicense: 'MIT'}),
        });
        assert.equal(patchRes.status, 404);
      } finally {
        await srv.close();
        db.close();
      }
    }
  );
});

test('Freshness scoring: exact 2x cadence boundary, 90d fallback, delta staleness, and 1h cache', async () => {
  await withEnv({ORIGINZERO_DATASET_FRESHNESS: 'true'}, async () => {
    const db = createIsolatedDatasetDb();
    const {store, service} = createServiceForDb(db);
    const ds = await service.createDataset({tenantId: 'tenant_p12', name: 'Freshness Test'});

    // Empty dataset
    const emptyFreshness = await computeDatasetFreshness(store, 'tenant_p12', ds.datasetId);
    assert.equal(emptyFreshness.totalCount, 0);
    assert.equal(emptyFreshness.staleCount, 0);
    assert.equal(emptyFreshness.score, 0);

    const ver = await store.createVersion({datasetId: ds.datasetId, tenantId: 'tenant_p12', versionNumber: 1, recordCount: 2});

    const baseTimeMs = Date.parse('2026-06-01T00:00:00.000Z');
    const urlCadence = 'https://docs.example.com/watched';
    const urlNoCadence = 'https://docs.example.com/unwatched';

    // Insert watch target with cadence = 3600s -> 2x cadence = 7200s
    db.prepare(
      `INSERT INTO fact_watch_targets (target_id, canonical_url, hostname, path_pattern, adaptive_interval_seconds, next_check_at, created_at, updated_at)
       VALUES (?, ?, ?, '/', ?, ?, ?, ?)`
    ).run('tgt_1', urlCadence, 'docs.example.com', 3600, new Date(baseTimeMs).toISOString(), new Date(baseTimeMs).toISOString(), new Date(baseTimeMs).toISOString());
    db.prepare(
      `INSERT INTO fact_watches (watch_id, tenant_id, target_id, check_interval_hint, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`
    ).run('w_1', 'tenant_p12', 'tgt_1', 3600, new Date(baseTimeMs).toISOString(), new Date(baseTimeMs).toISOString());

    await store.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId: 'tenant_p12',
      externalId: 'rec_cadence',
      prompt: 'Cadence record prompt',
      completion: 'Cadence record completion',
      sourceUrl: urlCadence,
      retrievedAt: new Date(baseTimeMs).toISOString(),
      contentHash: 'hash_1',
      sourceMetadata: {sourceUrl: urlCadence},
      qualityScores: createQuality(92),
      validationStatus: 'approved',
    });

    // Record without cadence retrieved 89 days ago relative to exact check time
    const exact2xNow = new Date(baseTimeMs + 7200 * 1000);
    await store.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId: 'tenant_p12',
      externalId: 'rec_nocadence',
      prompt: 'Unwatched record prompt',
      completion: 'Unwatched record completion',
      sourceUrl: urlNoCadence,
      retrievedAt: new Date(exact2xNow.getTime() - 89 * 86_400_000).toISOString(),
      contentHash: 'hash_2',
      sourceMetadata: {sourceUrl: urlNoCadence},
      qualityScores: createQuality(92),
      validationStatus: 'approved',
    });

    // Boundary: at EXACTLY 2x cadence (7200s) + 89 days -> both FRESH (score 100)
    const atBoundary = await computeDatasetFreshness(store, 'tenant_p12', ds.datasetId, {
      now: exact2xNow,
      force: true,
    });
    assert.equal(atBoundary.staleCount, 0);
    assert.equal(atBoundary.score, 100);

    // Boundary: 1 second past 2x cadence (7201s) -> cadence record becomes STALE (score 50)
    const pastBoundary = await computeDatasetFreshness(store, 'tenant_p12', ds.datasetId, {
      now: new Date(baseTimeMs + 7201 * 1000),
      force: true,
    });
    assert.equal(pastBoundary.staleCount, 1);
    assert.equal(pastBoundary.score, 50);

    // 1-hour cache verification: calling without force at +100s still returns cached score=50 and cached timestamp
    await store.updateDatasetFreshness('tenant_p12', ds.datasetId, 88, new Date(baseTimeMs + 7201 * 1000).toISOString());
    const cachedRes = await computeDatasetFreshness(store, 'tenant_p12', ds.datasetId, {
      now: new Date(baseTimeMs + 7301 * 1000),
      force: false,
    });
    assert.equal(cachedRes.score, 88);

    // 91 days later -> unwatched record is also stale (2 of 2 stale -> score 0)
    const wayLater = await computeDatasetFreshness(store, 'tenant_p12', ds.datasetId, {
      now: new Date(exact2xNow.getTime() + 2 * 86_400_000), // 89 + 2 = 91 days old
      force: true,
    });
    assert.equal(wayLater.staleCount, 2);
    assert.equal(wayLater.score, 0);

    // Fact-delta newer than retrievedAt makes fresh record stale immediately
    await store.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId: 'tenant_p12',
      externalId: 'rec_fresh_delta',
      prompt: 'Fresh delta prompt',
      completion: 'Fresh delta completion',
      sourceUrl: urlCadence,
      retrievedAt: new Date(baseTimeMs).toISOString(),
      contentHash: 'hash_3',
      sourceMetadata: {sourceUrl: urlCadence},
      qualityScores: createQuality(92),
      validationStatus: 'approved',
    });
    db.prepare(`INSERT INTO fact_deltas (delta_id, target_id, watch_id, tenant_id, detected_at) VALUES (?, ?, ?, ?, ?)`)
      .run('dlt_1', 'tgt_1', 'w_1', 'tenant_p12', new Date(baseTimeMs + 1000).toISOString());

    const afterDelta = await computeDatasetFreshness(store, 'tenant_p12', ds.datasetId, {
      now: new Date(baseTimeMs + 2000), // well under 2x cadence and inside 90d window for rec_nocadence
      force: true,
    });
    assert.equal(afterDelta.staleCount, 2);
    assert.equal(afterDelta.score, 33);
    db.close();
  });
});

test('License detection order, HTML extraction, SPDX validation, and bulk assignment', async () => {
  // 1. Detection priority: declared > inferred > manual > unknown
  assert.deepEqual(
    detectRecordLicense({
      declaredCandidates: ['https://creativecommons.org/licenses/by/4.0/'],
      inferredCandidates: ['MIT'],
      manualLicense: 'Apache-2.0',
    }),
    {sourceLicense: 'CC-BY-4.0', licenseSource: 'declared'}
  );

  assert.deepEqual(
    detectRecordLicense({
      declaredCandidates: ['Not-A-License'],
      inferredCandidates: ['MIT'],
      manualLicense: 'Apache-2.0',
    }),
    {sourceLicense: 'MIT', licenseSource: 'inferred'}
  );

  assert.deepEqual(
    detectRecordLicense({
      declaredCandidates: [],
      inferredCandidates: [],
      manualLicense: 'GPL-3.0-only',
    }),
    {sourceLicense: 'GPL-3.0-only', licenseSource: 'manual'}
  );

  assert.deepEqual(
    detectRecordLicense({
      declaredCandidates: ['Custom Proprietary Terms'],
      inferredCandidates: [],
      manualLicense: null,
    }),
    {sourceLicense: null, licenseSource: 'unknown'}
  );

  // 2. SPDX validation: reject invalid, accept canonical
  assert.throws(() => validateSpdxLicense('GPL-ish'), {statusCode: 400, code: 'INVALID_SPDX_LICENSE'});
  assert.equal(validateSpdxLicense('GPL-3.0-only'), 'GPL-3.0-only');

  // 3. HtmlParser extracts <link rel="license"> and JSON-LD license
  const tmpHtml = path.join(os.tmpdir(), `oz-p12-lic-${Date.now()}.html`);
  fs.writeFileSync(
    tmpHtml,
    `<html><head>
      <title>Licensed Docs</title>
      <link rel="license" href="https://creativecommons.org/licenses/by/4.0/" />
      <script type="application/ld+json">{"@context":"https://schema.org","license":"MIT"}</script>
    </head><body><h1>Docs</h1><p>Content long enough for dataset block parsing testing.</p></body></html>`
  );
  try {
    const parser = new HtmlParser();
    const parsed = await parser.parse({
      filePath: tmpHtml,
      filename: 'docs.html',
      mimeType: 'text/html',
      byteSize: fs.statSync(tmpHtml).size,
      sha256: 'test_sha256',
      versionId: 'ver_test',
      artifactId: 'art_test',
      tenantId: 'tenant_p12',
    });
    assert.equal(parsed.documentMetadata.license, 'https://creativecommons.org/licenses/by/4.0/');
    assert.deepEqual(parsed.documentMetadata.declaredLicenses, [
      'https://creativecommons.org/licenses/by/4.0/',
      'MIT',
    ]);
  } finally {
    fs.unlinkSync(tmpHtml);
  }

  // 4. API SPDX enforcement, bulk set-license, licenseSummary & ?license filter
  await withEnv({ORIGINZERO_LICENSE_TRACKING: 'true'}, async () => {
    const db = createIsolatedDatasetDb();
    const {store, service} = createServiceForDb(db);
    const ds = await service.createDataset({tenantId: 'tenant_p12', name: 'License Dataset'});
    const ver = await store.createVersion({datasetId: ds.datasetId, tenantId: 'tenant_p12', versionNumber: 1, recordCount: 2});

    const r1 = await store.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId: 'tenant_p12',
      externalId: 'r1',
      prompt: 'P1',
      completion: 'C1',
      sourceLicense: 'MIT',
      licenseSource: 'declared',
      sourceMetadata: {sourceFilename: 'a.md'},
      qualityScores: createQuality(90),
      validationStatus: 'approved',
    });
    const r2 = await store.saveRecord({
      datasetId: ds.datasetId,
      versionId: ver.versionId,
      tenantId: 'tenant_p12',
      externalId: 'r2',
      prompt: 'P2',
      completion: 'C2',
      sourceLicense: null,
      licenseSource: 'unknown',
      sourceMetadata: {sourceFilename: 'b.md'},
      qualityScores: createQuality(90),
      validationStatus: 'approved',
    });

    const srv = await startTestApp(service);
    try {
      const badPatch = await fetch(`${srv.baseUrl}/${ds.datasetId}/records/${r2.recordId}`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({sourceLicense: 'GPL-ish'}),
      });
      assert.equal(badPatch.status, 400);

      const goodPatch = await fetch(`${srv.baseUrl}/${ds.datasetId}/records/${r2.recordId}`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({sourceLicense: 'GPL-3.0-only'}),
      });
      assert.equal(goodPatch.status, 200);
      const patched = await goodPatch.json();
      assert.equal(patched.record.sourceLicense, 'GPL-3.0-only');
      assert.equal(patched.record.licenseSource, 'manual');

      const filteredRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/records?license=GPL-3.0-only`);
      const filteredJson = await filteredRes.json();
      assert.equal(filteredJson.records.length, 1);
      assert.equal(filteredJson.records[0].recordId, r2.recordId);

      const badBulk = await fetch(`${srv.baseUrl}/${ds.datasetId}/records/set-license`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({sourceLicense: 'INVALID-SPDX'}),
      });
      assert.equal(badBulk.status, 400);

      const bulkRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/records/set-license`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({recordIds: [r1.recordId], sourceLicense: 'Apache-2.0'}),
      });
      assert.equal(bulkRes.status, 200);
      const bulkJson = await bulkRes.json();
      assert.equal(bulkJson.updatedCount, 1);
      assert.equal(bulkJson.licenseSummary['Apache-2.0'], 1);
      assert.equal(bulkJson.licenseSummary['GPL-3.0-only'], 1);
      assert.equal(bulkJson.licenseSummary.unknown, 0);
    } finally {
      await srv.close();
      db.close();
    }
  });
});

test('Verified Dataset Badge: 5 criteria, verified_at lifecycle, manifest block, delta -> re-retrieve -> approve flow', async () => {
  await withEnv(
    {
      ORIGINZERO_DATASET_LINEAGE_ENABLED: 'true',
      ORIGINZERO_DATASET_FRESHNESS: 'true',
      ORIGINZERO_LICENSE_TRACKING: 'true',
      ORIGINZERO_VERIFIED_DATASETS: 'true',
    },
    async () => {
      // Spin up local HTTP source server for re-retrieval integration
      let fetchCounter = 0;
      const sourceServer = http.createServer((_req, res) => {
        fetchCounter += 1;
        res.setHeader('Content-Type', 'text/html');
        res.end(`<html><head><title>OriginZero Spec v${fetchCounter}</title></head><body><p>OriginZero architectural update revision ${fetchCounter} provides deterministic verifiable retrieval provenance.</p></body></html>`);
      });
      await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', resolve));
      const srcPort = (sourceServer.address() as {port: number}).port;
      const sourceUrl = `http://127.0.0.1:${srcPort}/spec`;

      const db = createIsolatedDatasetDb();
      const {store, service} = createServiceForDb(db);
      const engine = new IntelligenceEngine();
      const srv = await startTestApp(service, engine);

      try {
        const ds = await service.createDataset({tenantId: 'tenant_p12', name: 'Verified KB'});

        // 0 records -> NOT verified
        const emptyVerif = await computeVerifiedStatus(store, 'tenant_p12', ds.datasetId);
        assert.equal(emptyVerif.verified, false);
        assert.equal(emptyVerif.verifiedAt, null);

        const ver = await store.createVersion({datasetId: ds.datasetId, tenantId: 'tenant_p12', versionNumber: 1, recordCount: 1});
        const rec = await store.saveRecord({
          datasetId: ds.datasetId,
          versionId: ver.versionId,
          tenantId: 'tenant_p12',
          externalId: 'r_ver_1',
          prompt: 'Explain OriginZero retrieval.',
          completion: 'Initial verified answer.',
          sourceUrl,
          retrievedAt: new Date().toISOString(),
          contentHash: null, // missing hash -> provenance criterion fails
          sourceLicense: null, // missing license -> license criterion fails
          licenseSource: 'unknown',
          sourceMetadata: {
            artifactId: 'art1',
            artifactVersionId: 'av1',
            spaceId: 'spc1',
            blockIds: [],
            chunkIds: [],
            governanceState: 'INCLUDED',
            isRedacted: false,
            isTrainingBlocked: false,
            sourceFilename: 'spec.html',
            sourceUrl,
          },
          qualityScores: createQuality(55), // below threshold 70
          validationStatus: 'pending_review', // not approved
        });

        // Verify all failing criteria report exact messages
        const vFail = await computeVerifiedStatus(store, 'tenant_p12', ds.datasetId);
        assert.equal(vFail.verified, false);
        assert.equal(vFail.criteria.freshness.met, true);
        assert.equal(vFail.criteria.provenance.met, false);
        assert.match(vFail.criteria.provenance.detail, /lack provenance/i);
        assert.equal(vFail.criteria.licensing.met, false);
        assert.match(vFail.criteria.licensing.detail, /License unknown/i);
        assert.equal(vFail.criteria.governance.met, false);
        assert.match(vFail.criteria.governance.detail, /pending_review/i);
        assert.equal(vFail.criteria.quality.met, false);

        // Fix provenance, quality, license, governance -> badge is earned
        db.prepare(`UPDATE mi_dataset_records SET content_hash = ?, quality_scores_json = ? WHERE record_id = ?`)
          .run('sha256_abc123', JSON.stringify(createQuality(92)), rec.recordId);

        await fetch(`${srv.baseUrl}/${ds.datasetId}/records/${rec.recordId}`, {
          method: 'PATCH',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({sourceLicense: 'MIT', validationStatus: 'approved'}),
        });

        const verRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/verification`);
        assert.equal(verRes.status, 200);
        const verJson = await verRes.json();
        assert.equal(verJson.verified, true);
        assert.ok(verJson.verifiedAt, 'verifiedAt must be populated once earned');

        // Manifest export includes verification block when earned
        const manifestExport = await service.exportDataset('tenant_p12', ds.datasetId, ver.versionId, 'manifest');
        const manifestObj = JSON.parse(manifestExport.body);
        assert.equal(manifestObj.verification.verified, true);
        assert.equal(manifestObj.verification.verifiedAt, verJson.verifiedAt);

        // Delta arrives -> freshness drops to 0, verified_at cleared
        await service.propagateFactDelta({
          tenantId: 'tenant_p12',
          sourceUrl,
          deltaId: 'delta_p12_1',
          detectedAt: new Date(Date.now() + 5000).toISOString(),
        });

        const afterDeltaRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/verification`);
        const afterDeltaJson = await afterDeltaRes.json();
        assert.equal(afterDeltaJson.verified, false);
        assert.equal(afterDeltaJson.verifiedAt, null);
        assert.equal(afterDeltaJson.criteria.freshness.met, false);

        // Re-retrieve stale sources -> creates v2 with pending_review; freshness=100, badge still NOT earned until human approval
        const reRetrieveRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/re-retrieve`, {method: 'POST'});
        assert.equal(reRetrieveRes.status, 201);
        const reRetrieveJson = await reRetrieveRes.json();
        assert.equal(reRetrieveJson.refreshedCount, 1);

        const afterRefreshVerRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/verification`);
        const afterRefreshVer = await afterRefreshVerRes.json();
        assert.equal(afterRefreshVer.criteria.freshness.met, true);
        assert.equal(afterRefreshVer.criteria.provenance.met, true);
        assert.equal(afterRefreshVer.criteria.licensing.met, true);
        assert.equal(afterRefreshVer.criteria.governance.met, false);
        assert.equal(afterRefreshVer.verified, false);

        // Approve the new v2 record -> badge is re-earned!
        const v2RecsRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/records?versionId=${reRetrieveJson.version.versionId}`);
        const v2RecsJson = await v2RecsRes.json();
        assert.equal(v2RecsJson.records.length, 1);
        await fetch(`${srv.baseUrl}/${ds.datasetId}/records/${v2RecsJson.records[0].recordId}`, {
          method: 'PATCH',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({validationStatus: 'approved'}),
        });

        const finalVerRes = await fetch(`${srv.baseUrl}/${ds.datasetId}/verification`);
        const finalVer = await finalVerRes.json();
        assert.equal(finalVer.verified, true);
        assert.ok(finalVer.verifiedAt);
      } finally {
        await srv.close();
        await new Promise<void>((resolve) => sourceServer.close(() => resolve()));
        db.close();
      }
    }
  );
});
