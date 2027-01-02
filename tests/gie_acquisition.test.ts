import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';
import {
  AcquisitionService,
  AcquisitionStore,
  EntityService,
  EntityStore,
  GieError,
  OntologyService,
  OntologyStore,
  RelationshipService,
  RelationshipStore,
  VerificationService,
  VerificationStore,
  createGieRouter,
  extractSignalsFromSource,
  getGieConfigSummary,
  isLlmExtractionEnabled,
  normalizeAndDedupeSignals,
  type GieActor,
} from '../server/global-intelligence/index.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';

const tenantAOwner: GieActor = {
  tenantId: 'org_alpha',
  userId: 'usr_alpha_owner',
  apiKeyId: null,
  authMode: 'customer_session',
  orgRole: 'owner',
  isPlatformAdmin: false,
};

const tenantAViewer: GieActor = {
  tenantId: 'org_alpha',
  userId: 'usr_alpha_viewer',
  apiKeyId: null,
  authMode: 'customer_session',
  orgRole: 'viewer',
  isPlatformAdmin: false,
};

const tenantBOwner: GieActor = {
  tenantId: 'org_beta',
  userId: 'usr_beta_owner',
  apiKeyId: null,
  authMode: 'customer_session',
  orgRole: 'owner',
  isPlatformAdmin: false,
};

function setupHarness() {
  const db = new DatabaseSync(':memory:');
  const ontologyStore = new OntologyStore({sqliteDb: db});
  const ontologyService = new OntologyService(ontologyStore);
  const entityStore = new EntityStore({sqliteDb: db});
  const entityService = new EntityService({ontologyService, store: entityStore});
  const relationshipStore = new RelationshipStore({sqliteDb: db});
  const relationshipService = new RelationshipService({
    ontologyService,
    entityService,
    store: relationshipStore,
  });
  const verificationStore = new VerificationStore({sqliteDb: db});
  const verificationService = new VerificationService({
    ontologyService,
    entityService,
    relationshipService,
    store: verificationStore,
  });
  const acquisitionStore = new AcquisitionStore({sqliteDb: db});
  const acquisitionService = new AcquisitionService({
    ontologyService,
    entityService,
    relationshipService,
    verificationService,
    store: acquisitionStore,
  });
  return {
    db,
    ontologyService,
    entityService,
    entityStore,
    relationshipService,
    verificationService,
    acquisitionStore,
    acquisitionService,
  };
}

const SAMPLE_JSONLD_HTML = `<!doctype html>
<html>
<head>
  <meta property="og:site_name" content="TechLedger" />
  <meta property="article:published_time" content="2027-01-01T00:00:00Z" />
  <meta property="og:title" content="Acme acquires BetaLabs" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Corporation",
    "name": "Acme Robotics Inc.",
    "foundingDate": "2020-05-12",
    "founder": { "@type": "Person", "name": "Jane Founder" },
    "address": { "@type": "PostalAddress", "addressLocality": "Paris", "addressCountry": "FR" }
  }
  </script>
</head>
<body>
  <p>Acme Robotics Inc. acquired BetaLabs in a landmark deal. Acme Robotics Inc. is located in Paris, France.</p>
</body>
</html>`;

test('GIE-07: Config completes GIE-07 with empty deferredCapabilities and migration 22 registered', () => {
  const summary = getGieConfigSummary({ORIGINZERO_GIE_ENABLED: 'true'} as NodeJS.ProcessEnv);
  assert.equal(summary.phase, 'GIE-07');
  assert.ok(summary.capabilities.includes('global_acquisition_and_signals_gie07'));
  assert.deepEqual(summary.deferredCapabilities, []);

  const mig22 = getDefaultPostgresMigrations().find((m) => m.version === 22);
  assert.ok(mig22, 'Expected migration version 22 (022_gie_acquisition)');
  assert.match(mig22.name, /gie_acquisition/);
  assert.match(mig22.sql, /gie_acquisition_runs/);
  assert.match(mig22.sql, /gie_signals/);
});

test('GIE-07: JSON-LD, OpenGraph, and pattern extraction preserve provenance; LLM extraction off by default', async () => {
  assert.equal(isLlmExtractionEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(isLlmExtractionEnabled({ORIGINZERO_GIE_LLM_EXTRACTION: 'false'} as NodeJS.ProcessEnv), false);
  assert.equal(isLlmExtractionEnabled({ORIGINZERO_GIE_LLM_EXTRACTION: 'true'} as NodeJS.ProcessEnv), true);

  let llmCalled = false;
  const raw = await extractSignalsFromSource(
    {
      sourceType: 'url',
      sourceRef: 'https://example.com/acme-news',
      html: SAMPLE_JSONLD_HTML,
      retrievalLayer: 'lite_http',
      llmExtractor: async () => {
        llmCalled = true;
        return [];
      },
    },
    {} as NodeJS.ProcessEnv
  );

  assert.equal(llmCalled, false, 'LLM extractor must NOT run when ORIGINZERO_GIE_LLM_EXTRACTION is off');
  assert.ok(raw.some((s) => s.signalType === 'entity' && s.payload.kind === 'entity' && s.payload.name.includes('Acme Robotics')));
  assert.ok(raw.some((s) => s.signalType === 'entity' && s.payload.kind === 'entity' && s.payload.name === 'Jane Founder'));
  assert.ok(raw.some((s) => s.signalType === 'relationship' && s.payload.kind === 'relationship' && s.payload.predicateKey === 'FOUNDED_BY'));
  assert.ok(raw.some((s) => s.signalType === 'claim' && s.payload.kind === 'claim' && s.payload.predicateKey === 'FOUNDED_DATE'));
  assert.ok(raw.every((s) => Boolean(s.payload.provenance.sourceRef && s.payload.provenance.extractionMethod && s.payload.provenance.evidenceSpan)));

  // When confidence floor drops low signals and merges duplicates
  const normalized = normalizeAndDedupeSignals([
    ...raw,
    {
      signalType: 'entity',
      confidence: 0.2,
      payload: {
        kind: 'entity',
        name: 'Low Confidence Noise',
        canonicalName: 'low confidence noise',
        entityTypeUri: 'urn:oz:core:v1#Entity',
        entityTypeLabel: 'Entity',
        context: 'noise',
        provenance: {
          sourceType: 'url',
          sourceRef: 'https://example.com/acme-news',
          extractionMethod: 'pattern:heuristic',
          extractedAt: new Date().toISOString(),
          evidenceSpan: 'noise',
        },
      },
    },
  ]);
  assert.ok(!normalized.some((s) => s.payload.kind === 'entity' && s.payload.name === 'Low Confidence Noise'));
  const hashes = new Set(normalized.map((s) => s.contentHash));
  assert.equal(hashes.size, normalized.length, 'Content hashes must be unique after deduplication');
});

test('GIE-07: Acquisition is idempotent (content-hash dedupe), routes to existing queues, and isolates tenants', async () => {
  const {acquisitionService, entityStore} = setupHarness();

  // First run extracts signals
  const run1 = await acquisitionService.runAcquisition(
    {
      sourceType: 'url',
      sourceRef: 'https://example.com/acme-news',
      html: SAMPLE_JSONLD_HTML,
      retrievalLayer: 'edge',
    },
    tenantAOwner
  );
  assert.equal(run1.run.status, 'completed');
  assert.ok(run1.signals.length >= 4);
  assert.equal(run1.deduplicatedCount, 0);

  // Re-running on same source yields zero new signals
  const run2 = await acquisitionService.runAcquisition(
    {
      sourceType: 'url',
      sourceRef: 'https://example.com/acme-news',
      html: SAMPLE_JSONLD_HTML,
      retrievalLayer: 'edge',
    },
    tenantAOwner
  );
  assert.equal(run2.run.signalsExtracted, 0);
  assert.ok(run2.deduplicatedCount >= 4);

  // Tenant B cannot see Tenant A's runs or signals
  assert.equal((await acquisitionService.listRuns(tenantBOwner)).length, 0);
  assert.equal((await acquisitionService.listSignals(tenantBOwner)).length, 0);
  await assert.rejects(
    () => acquisitionService.getRunDetail(run1.run.runId, tenantBOwner),
    (err: unknown) => err instanceof GieError && err.statusCode === 404
  );

  // Viewer cannot run acquisition
  await assert.rejects(
    () =>
      acquisitionService.runAcquisition(
        {sourceType: 'document', sourceRef: 'doc_1', text: 'Alpha Corp acquired Beta Corp.'},
        tenantAViewer
      ),
    (err: unknown) => err instanceof GieError && err.statusCode === 403
  );

  // Entity signal -> existing GIE-03 entity review queue
  const entitySig = run1.signals.find((s) => s.signalType === 'entity')!;
  const entityProp = await acquisitionService.proposeSignal(entitySig.signalId, tenantAOwner);
  assert.equal(entityProp.queue, 'entity_review');
  assert.equal(entityProp.signal.status, 'proposed');
  const entityReviews = await entityStore.listReviews('tenant:org_alpha', 'pending', 50);
  assert.ok(
    entityReviews.some((r) => r.reviewId === entityProp.reviewRefId),
    'Entity signal must land in existing GIE-03 review queue'
  );

  // Reject another signal & verify stats
  const otherSig = run1.signals.find((s) => s.signalId !== entitySig.signalId)!;
  const rejected = await acquisitionService.rejectSignal(otherSig.signalId, 'Not relevant', tenantAOwner);
  assert.equal(rejected.status, 'rejected');

  // Opt-in hooks stay inert when disabled
  const hookOff = await acquisitionService.handleRetrievalHook(
    {url: 'https://example.com/off', layer: 'lite_http', html: SAMPLE_JSONLD_HTML, autoAcquireEnabled: false},
    tenantAOwner
  );
  assert.equal(hookOff.triggered, false);

  const snapNoChange = await acquisitionService.handleSnapshotDiffHook(
    {snapshotId: 'snp_1', url: 'https://example.com/snap', changedText: '', hasChanges: false, autoAcquireEnabled: true},
    tenantAOwner
  );
  assert.equal(snapNoChange.triggered, false);

  const stats = await acquisitionService.getStats(tenantAOwner);
  assert.equal(stats.totalRuns, 2);
  assert.equal(stats.proposedSignals, 1);
  assert.equal(stats.rejectedSignals, 1);
});

test('GIE-07: HTTP routes enforce flag-off 503 and expose all 7 acquisition endpoints', async () => {
  const {ontologyService, acquisitionService} = setupHarness();
  let flagOn = false;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).tenant = {
      tenantId: 'org_alpha',
      orgId: 'org_alpha',
      userId: 'usr_alpha',
      authMode: 'customer_session',
      orgRole: 'owner',
    };
    next();
  });
  app.use(
    '/api/v1/gie',
    createGieRouter(ontologyService, {
      featureEnabledOverride: () => flagOn,
      acquisitionService,
    })
  );

  const server = app.listen(0);
  const port = (server.address() as {port: number}).port;
  const base = `http://127.0.0.1:${port}/api/v1/gie`;
  try {
    // Flag off -> 503
    const offRes = await fetch(`${base}/acquisition/stats`);
    assert.equal(offRes.status, 503);

    flagOn = true;
    const runRes = await fetch(`${base}/acquisition/runs`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        sourceType: 'url',
        sourceRef: 'https://example.com/http-test',
        html: SAMPLE_JSONLD_HTML,
      }),
    });
    assert.equal(runRes.status, 201);
    const runBody = (await runRes.json()) as {run: {runId: string}; signals: Array<{signalId: string}>};
    assert.ok(runBody.signals.length > 0);

    const listRunsRes = await fetch(`${base}/acquisition/runs`);
    assert.equal(listRunsRes.status, 200);

    const detailRes = await fetch(`${base}/acquisition/runs/${runBody.run.runId}`);
    assert.equal(detailRes.status, 200);

    const sigsRes = await fetch(`${base}/acquisition/signals?status=pending`);
    assert.equal(sigsRes.status, 200);

    const statsRes = await fetch(`${base}/acquisition/stats`);
    assert.equal(statsRes.status, 200);
    const statsBody = (await statsRes.json()) as {stats: {totalRuns: number; pendingSignals: number}};
    assert.equal(statsBody.stats.totalRuns, 1);
    assert.equal(statsBody.stats.pendingSignals, runBody.signals.length);

    const rejRes = await fetch(`${base}/acquisition/signals/${runBody.signals[0].signalId}/reject`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({reason: 'Noise'}),
    });
    assert.equal(rejRes.status, 200);
  } finally {
    server.close();
  }
});
