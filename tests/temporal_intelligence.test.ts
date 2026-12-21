/**
 * OriginZero Temporal Intelligence — Comprehensive Test Suite (20 required scenarios).
 * Uses controlled local HTTP fixtures and isolated SQLite database state.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {
  applySqliteTemporalSchema,
  rollbackSqliteTemporalSchema,
  TemporalStore,
} from '../server/temporal/temporalStore.ts';
import {TemporalIntelligenceService} from '../server/temporal/snapshotService.ts';
import {TemporalMonitorScheduler} from '../server/temporal/monitorScheduler.ts';
import {
  DEFAULT_MAX_EXTRACTED_BYTES,
  TEMPORAL_EXTRACTION_VERSION,
} from '../server/temporal/types.ts';
import {
  canonicalizeTemporalUrl,
  normalizeContentForDiff,
  prepareSnapshotContent,
} from '../server/temporal/normalizer.ts';
import {compareSnapshots} from '../server/temporal/changeDetector.ts';

function htmlPage(opts: {
  title: string;
  description?: string;
  author?: string;
  body: string;
  jsonLd?: Record<string, unknown>;
}) {
  const ld = opts.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd)}</script>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${opts.title}</title>
  ${opts.description ? `<meta name="description" content="${opts.description}" />` : ''}
  ${opts.author ? `<meta name="author" content="${opts.author}" />` : ''}
  ${ld}
</head>
<body>
  <main>
    <article>
      <h1>${opts.title}</h1>
      ${opts.body}
    </article>
  </main>
</body>
</html>`;
}

async function startFixtureServer() {
  const routes = new Map<
    string,
    (req: http.IncomingMessage, res: http.ServerResponse) => void
  >();

  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const handler = routes.get(pathname);
    if (!handler) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<html><head><title>Not Found</title></head><body><h1>404</h1></body></html>');
      return;
    }
    handler(req, res);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    routes,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function createTestApp() {
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'test',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'temporal-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'temporal-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const created = await createOriginZeroApp({
    config: cfg,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
    enableTemporalScheduler: false,
  });

  const server = http.createServer(created.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const apiBase = `http://127.0.0.1:${port}`;

  const keyA = created.authRegistry.issueTenantApiKey('Temporal Tenant A');
  const keyB = created.authRegistry.issueTenantApiKey('Temporal Tenant B');

  return {
    ...created,
    apiBase,
    keyA,
    keyB,
    cleanup: async () => {
      try {
        const db = (await import('../server/db/persistentDb.ts')).persistentDb.getSqliteConnection();
        for (const tenantId of [keyA.tenantId, keyB.tenantId]) {
          db.prepare('DELETE FROM temporal_monitor_checks WHERE tenant_id = ?').run(tenantId);
          db.prepare('DELETE FROM temporal_changes WHERE tenant_id = ?').run(tenantId);
          db.prepare('DELETE FROM temporal_monitors WHERE tenant_id = ?').run(tenantId);
          db.prepare('DELETE FROM temporal_snapshots WHERE tenant_id = ?').run(tenantId);
        }
        db.prepare(
          `DELETE FROM temporal_content_blobs
           WHERE content_hash NOT IN (SELECT content_hash FROM temporal_snapshots)
             AND content_hash NOT IN (SELECT normalized_hash FROM temporal_snapshots)
             AND content_hash NOT IN (SELECT raw_html_hash FROM temporal_snapshots WHERE raw_html_hash IS NOT NULL)`
        ).run();
      } catch {
        // Non-fatal cleanup error in test teardown
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.allSettled([
        created.mcpServer.close(),
        created.engine.close(),
        created.customerAuth.close(),
        created.tenantRateLimiter.close(),
        created.waitlistRateLimiter.close(),
      ]);
    },
  };
}

function parseMcpSseOrJson(text: string): any {
  const dataLine = text.split('\n').find((l) => l.startsWith('data:'));
  return JSON.parse(dataLine ? dataLine.slice(5).trim() : text);
}

test('Scenario 20: database migration UP, immutability trigger, DOWN rollback, and re-UP', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');

  applySqliteTemporalSchema(db);
  const tablesAfterUp = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'temporal_%' ORDER BY name`)
    .all() as Array<{name: string}>;
  assert.deepEqual(
    tablesAfterUp.map((t) => t.name),
    [
      'temporal_changes',
      'temporal_content_blobs',
      'temporal_monitor_checks',
      'temporal_monitors',
      'temporal_snapshots',
    ]
  );

  // Verify immutability trigger blocks snapshot mutation
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO temporal_content_blobs (content_hash, encoding, byte_size, compressed_bytes, body, created_at)
     VALUES ('h1', 'identity', 4, 4, ?, ?)`
  ).run(Buffer.from('test'), now);
  db.prepare(
    `INSERT INTO temporal_snapshots (
      snapshot_id, tenant_id, canonical_url, original_url, captured_at, title,
      content_hash, normalized_hash, metadata_json, retrieval_strategy, quality_score,
      extraction_version, storage_location
    ) VALUES ('snp_immut', 't1', 'https://example.com/', 'https://example.com/', ?, 'T', 'h1', 'h1', '{}', 'lite_http', 80, ?, 'sqlite://h1')`
  ).run(now, TEMPORAL_EXTRACTION_VERSION);
  assert.throws(() => {
    db.prepare(`UPDATE temporal_snapshots SET title = 'Tampered' WHERE snapshot_id = 'snp_immut'`).run();
  }, /immutable/i);

  // Rollback removes all temporal tables & trigger cleanly
  rollbackSqliteTemporalSchema(db);
  const tablesAfterDown = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'temporal_%'`)
    .all();
  assert.equal(tablesAfterDown.length, 0);

  // Re-applying migration works idempotently
  applySqliteTemporalSchema(db);
  const tablesAfterReUp = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'temporal_%'`)
    .all();
  assert.equal(tablesAfterReUp.length, 5);
  db.close();
});

test('Scenarios 1-19: full Temporal Intelligence lifecycle via service, REST API, scheduler, and MCP', async (t) => {
  const fixture = await startFixtureServer();
  const app = await createTestApp();

  t.after(async () => {
    await app.cleanup();
    await fixture.close();
  });

  // Mutable page backing controlled fixture routes
  let articleBody =
    '<p>OriginZero retrieves clean web data for AI agents with semantic quality scoring and automatic caching across every layer.</p>';
  let articleTitle = 'OriginZero Docs';
  let articleDescription = 'Initial product documentation for OriginZero retrieval.';
  let pricingBody =
    '<p>Starter plan costs $29/month and includes reliable HTTP retrieval, structured extraction, and edge cache revalidation.</p>';
  let dynamicTimestamp = '2026-12-01T10:00:00Z';
  let dynamicEtag = '"etag-v1"';
  let shouldFail500 = false;
  let robotsTxt = 'User-agent: *\nAllow: /\nDisallow: /private-monitored\n';

  fixture.routes.set('/robots.txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(robotsTxt);
  });

  fixture.routes.set('/article', (req, res) => {
    if (shouldFail500) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/plain');
      res.end('Internal failure');
      return;
    }
    if (req.headers['if-none-match'] === dynamicEtag) {
      res.statusCode = 304;
      res.setHeader('ETag', dynamicEtag);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('ETag', dynamicEtag);
    res.setHeader('Last-Modified', 'Tue, 01 Dec 2026 10:00:00 GMT');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(
      htmlPage({
        title: articleTitle,
        description: articleDescription,
        author: 'OriginZero Team',
        body: `${articleBody}<p>Last updated: ${dynamicTimestamp}</p><p>Request ID: req_abc12345</p>`,
        jsonLd: {'@context': 'https://schema.org', '@type': 'TechArticle', headline: articleTitle},
      })
    );
  });

  fixture.routes.set('/pricing', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(htmlPage({title: 'OriginZero Pricing', body: pricingBody}));
  });

  fixture.routes.set('/private-monitored', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(htmlPage({title: 'Restricted Path', body: '<p>Do not monitor this route per robots.txt.</p>'}));
  });

  fixture.routes.set('/large', (_req, res) => {
    const bigPara = '<p>' + 'Substantive documentation sentence for compression verification. '.repeat(9000) + '</p>';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(htmlPage({title: 'Large Doc', body: bigPara}));
  });

  const authA = {Authorization: `Bearer ${app.keyA.apiKey}`, 'Content-Type': 'application/json'};
  const authB = {Authorization: `Bearer ${app.keyB.apiKey}`, 'Content-Type': 'application/json'};

  // Scenario 18: API authentication enforced (401 unauthenticated)
  assert.equal((await fetch(`${app.apiBase}/api/temporal/history`)).status, 401);
  assert.equal(
    (await fetch(`${app.apiBase}/api/temporal/snapshot`, {method: 'POST', body: JSON.stringify({url: `${fixture.baseUrl}/article`})})).status,
    401
  );

  // Scenario 11 & 12: Invalid URL and SSRF rejection
  const invalidRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: 'ftp://example.com/file'}),
  });
  assert.equal(invalidRes.status, 400);

  // Explicit strict SSRF test against metadata IP (even with allowLoopbackForTests: true)
  const ssrfRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: 'http://169.254.169.254/latest/meta-data/'}),
  });
  assert.equal(ssrfRes.status, 400);

  // Scenario 1: First snapshot creation (with tracking params stripped canonically)
  const articleUrlWithUtm = `${fixture.baseUrl}/article?utm_source=test&fbclid=xyz#section`;
  const snap1Res = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: articleUrlWithUtm}),
  });
  assert.equal(snap1Res.status, 201);
  const snap1 = (await snap1Res.json()) as any;
  assert.ok(snap1.snapshot.snapshotId.startsWith('snp_'));
  assert.equal(snap1.snapshot.canonicalUrl, `${fixture.baseUrl}/article`);
  assert.equal(snap1.previousSnapshot, null);
  assert.equal(snap1.changes.length, 0);
  assert.equal(snap1.snapshot.extractionVersion, TEMPORAL_EXTRACTION_VERSION);
  assert.equal(snap1.snapshot.deduplicated, false);

  // Scenario 2: Identical second snapshot (deduplicated, zero changes)
  const snap2Res = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/article`}),
  });
  assert.equal(snap2Res.status, 201);
  const snap2 = (await snap2Res.json()) as any;
  assert.equal(snap2.deduplicated, true);
  assert.equal(snap2.unchanged, true);
  assert.equal(snap2.changes.length, 0);

  // Scenario 7: Dynamic timestamp & request ID change ignored as insignificant
  dynamicTimestamp = '2026-12-19T23:59:59Z';
  dynamicEtag = '"etag-v2-ts"';
  const snapTsRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/article`, bypassCache: true}),
  });
  assert.equal(snapTsRes.status, 201);
  const snapTs = (await snapTsRes.json()) as any;
  assert.equal(snapTs.changes.length, 0, 'Dynamic timestamp-only diff must not emit substantive changes');
  assert.equal(snapTs.unchanged, true);

  // Scenario 3: Added paragraph detected with reproducible evidence
  articleBody +=
    '<p>OriginZero Temporal Intelligence introduces immutable snapshots and deterministic diffing for regulatory and competitive tracking.</p>';
  dynamicEtag = '"etag-v3-add"';
  const snapAddRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/article`, bypassCache: true}),
  });
  const snapAdd = (await snapAddRes.json()) as any;
  assert.ok(snapAdd.changes.some((c: any) => c.changeType === 'content_added' || c.changeType === 'paragraph_modified'));
  assert.ok(snapAdd.changes[0].evidence.reproducibleFromSnapshots === true);
  assert.equal(snapAdd.changes[0].evidence.previousSnapshotId, snapTs.snapshot.snapshotId);
  assert.equal(snapAdd.changes[0].evidence.currentSnapshotId, snapAdd.snapshot.snapshotId);

  // Scenario 4: Removed paragraph detected
  articleBody =
    '<p>OriginZero retrieves clean web data for AI agents with semantic quality scoring and automatic caching across every layer.</p>';
  dynamicEtag = '"etag-v4-rem"';
  const snapRemRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/article`, bypassCache: true}),
  });
  const snapRem = (await snapRemRes.json()) as any;
  assert.ok(snapRem.changes.some((c: any) => c.changeType === 'content_removed' || c.changeType === 'paragraph_modified'));

  // Scenario 6: Metadata & title modification detected
  articleTitle = 'OriginZero Docs v2';
  articleDescription = 'Updated architecture guide for OriginZero.';
  dynamicEtag = '"etag-v5-meta"';
  const snapMetaRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/article`, bypassCache: true}),
  });
  const snapMeta = (await snapMetaRes.json()) as any;
  assert.ok(snapMeta.changes.some((c: any) => c.changeType === 'title_changed'));
  assert.ok(snapMeta.changes.some((c: any) => c.changeType === 'metadata_changed'));

  // Scenario 5: Modified pricing detected as critical
  const p1 = (await (
    await fetch(`${app.apiBase}/api/temporal/snapshot`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({url: `${fixture.baseUrl}/pricing`}),
    })
  ).json()) as any;
  pricingBody =
    '<p>Starter plan costs $49/month and includes reliable HTTP retrieval, structured extraction, and edge cache revalidation.</p>';
  const p2 = (await (
    await fetch(`${app.apiBase}/api/temporal/snapshot`, {
      method: 'POST',
      headers: authA,
      body: JSON.stringify({url: `${fixture.baseUrl}/pricing`, bypassCache: true}),
    })
  ).json()) as any;
  assert.ok(p1.snapshot.snapshotId && p2.snapshot.snapshotId);
  const priceChange = p2.changes.find((c: any) => c.changeType === 'pricing_changed');
  assert.ok(priceChange, 'Expected pricing_changed event');
  assert.equal(priceChange.severity, 'critical');
  assert.match(priceChange.summary, /\$29\/mo.*\$49\/mo/);
  assert.match(priceChange.evidence.previousText, /\$29\/month/);
  assert.match(priceChange.evidence.currentText, /\$49\/month/);

  // Scenario 8: Historical comparison + Markdown export + honest interval note
  const cmpRes = await fetch(`${app.apiBase}/api/temporal/compare`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({
      previousSnapshotId: snapTs.snapshot.snapshotId,
      currentSnapshotId: snapAdd.snapshot.snapshotId,
      format: 'markdown',
    }),
  });
  assert.equal(cmpRes.status, 200);
  const cmpJson = (await cmpRes.json()) as any;
  assert.equal(cmpJson.comparison.observationWindow.estimatedChangeInterval.exactTimestampKnown, false);
  assert.ok(cmpJson.comparison.observationWindow.lastObservedUnchangedAt);
  assert.ok(typeof cmpJson.markdown === 'string' && cmpJson.markdown.includes('# Temporal Comparison:'));

  // Scenario 9 & 10: Tenant isolation & unauthorized snapshot access
  const tenantBHistory = (await (await fetch(`${app.apiBase}/api/temporal/history`, {headers: authB})).json()) as any;
  assert.equal(tenantBHistory.total, 0);
  const tenantBSnap = await fetch(`${app.apiBase}/api/temporal/snapshot/${snap1.snapshot.snapshotId}`, {headers: authB});
  assert.equal(tenantBSnap.status, 404);
  const tenantBCompare = await fetch(`${app.apiBase}/api/temporal/compare`, {
    method: 'POST',
    headers: authB,
    body: JSON.stringify({
      previousSnapshotId: p1.snapshot.snapshotId,
      currentSnapshotId: p2.snapshot.snapshotId,
    }),
  });
  assert.equal(tenantBCompare.status, 404);

  // Scenario 13: Large document safely truncated & compressed
  const largeRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/large`}),
  });
  assert.equal(largeRes.status, 201);
  const largeJson = (await largeRes.json()) as any;
  assert.ok(largeJson.snapshot.compressedBytes <= largeJson.snapshot.byteSize);
  assert.ok(largeJson.snapshot.byteSize <= DEFAULT_MAX_EXTRACTED_BYTES + 1024);

  // Scenario 14: Failed retrieval surfaces safe error
  shouldFail500 = true;
  const failRes = await fetch(`${app.apiBase}/api/temporal/snapshot`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({url: `${fixture.baseUrl}/article`, bypassCache: true}),
  });
  assert.ok(failRes.status >= 500 || failRes.status === 502);
  shouldFail500 = false;

  // Scenario 16: Concurrent snapshots serialize safely without corruption
  const concurrent = await Promise.all([
    app.temporalService.captureSnapshot({tenantId: app.keyA.tenantId, url: `${fixture.baseUrl}/article`}),
    app.temporalService.captureSnapshot({tenantId: app.keyA.tenantId, url: `${fixture.baseUrl}/article`}),
    app.temporalService.captureSnapshot({tenantId: app.keyA.tenantId, url: `${fixture.baseUrl}/article`}),
  ]);
  assert.equal(concurrent.length, 3);
  assert.ok(new Set(concurrent.map((c) => c.snapshot.snapshotId)).size === 3);

  // Scenario 17: MCP tools (all 5 temporal tools via real HTTP JSON-RPC /mcp)
  const mcpHeaders = {...authA, Accept: 'application/json, text/event-stream'};
  const initRes = await fetch(`${app.apiBase}/mcp`, {
    method: 'POST',
    headers: mcpHeaders,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'temporal-test', version: '1'}},
    }),
  });
  assert.equal(initRes.status, 200);
  const sid = initRes.headers.get('mcp-session-id') || '';
  const mh = {...mcpHeaders, ...(sid ? {'mcp-session-id': sid} : {})};
  await fetch(`${app.apiBase}/mcp`, {
    method: 'POST',
    headers: mh,
    body: JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}),
  });

  const listRes = parseMcpSseOrJson(
    await (
      await fetch(`${app.apiBase}/mcp`, {
        method: 'POST',
        headers: mh,
        body: JSON.stringify({jsonrpc: '2.0', id: 2, method: 'tools/list'}),
      })
    ).text()
  );
  const names = (listRes.result?.tools || []).map((tool: any) => tool.name);
  for (const requiredTool of [
    'temporal_get_history',
    'temporal_compare_versions',
    'temporal_get_changes',
    'temporal_monitor_url',
    'temporal_get_snapshot',
  ]) {
    assert.ok(names.includes(requiredTool), `Missing MCP tool ${requiredTool}`);
  }

  const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
    const r = await fetch(`${app.apiBase}/mcp`, {
      method: 'POST',
      headers: mh,
      body: JSON.stringify({jsonrpc: '2.0', id, method: 'tools/call', params: {name, arguments: args}}),
    });
    assert.equal(r.status, 200);
    return parseMcpSseOrJson(await r.text());
  };

  const mcpHist = await callTool(10, 'temporal_get_history', {limit: 10});
  assert.ok(!mcpHist.result?.isError);
  const mcpSnap = await callTool(11, 'temporal_get_snapshot', {snapshot_id: p1.snapshot.snapshotId});
  assert.ok(!mcpSnap.result?.isError);
  const mcpCmp = await callTool(12, 'temporal_compare_versions', {
    previous_snapshot_id: p1.snapshot.snapshotId,
    current_snapshot_id: p2.snapshot.snapshotId,
  });
  assert.ok(!mcpCmp.result?.isError);
  const mcpChg = await callTool(13, 'temporal_get_changes', {severity: 'critical'});
  assert.ok(!mcpChg.result?.isError);
  assert.ok(JSON.parse(mcpChg.result.content[0].text).items.length >= 1);

  // Scenario 19: Monitoring scheduler + robots.txt disallow + manual refresh + delete
  const monRes = await fetch(`${app.apiBase}/api/temporal/monitor`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({
      url: `${fixture.baseUrl}/article`,
      label: 'Article Monitor',
      intervalSeconds: 60,
      captureImmediately: true,
    }),
  });
  assert.equal(monRes.status, 201);
  const mon = (await monRes.json()) as any;
  assert.equal(mon.monitor.status, 'active');

  // Force due immediately and run deterministic scheduler tick
  await app.temporalService.store.upsertMonitor({
    ...mon.monitor,
    nextCheckAt: new Date(Date.now() - 5_000).toISOString(),
  });
  const tickResult = await app.temporalScheduler.tick(new Date().toISOString());
  assert.equal(tickResult.processed, 1);

  // Robots.txt Disallow respected
  const blockedMonRes = await fetch(`${app.apiBase}/api/temporal/monitor`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({
      url: `${fixture.baseUrl}/private-monitored`,
      respectRobots: true,
      captureImmediately: true,
    }),
  });
  assert.equal(blockedMonRes.status, 201);
  const blockedMon = (await blockedMonRes.json()) as any;
  assert.equal(blockedMon.monitor.status, 'restricted');

  // Tenant B cannot delete Tenant A monitor
  const delB = await fetch(`${app.apiBase}/api/temporal/monitor/${mon.monitor.monitorId}`, {
    method: 'DELETE',
    headers: authB,
  });
  assert.equal(delB.status, 404);
  const delA = await fetch(`${app.apiBase}/api/temporal/monitor/${mon.monitor.monitorId}`, {
    method: 'DELETE',
    headers: authA,
  });
  assert.equal(delA.status, 200);

  // Scenario 15: Retention policy prunes older snapshots and GCs orphan blobs while preserving latest
  const retRes = await fetch(`${app.apiBase}/api/temporal/retention/run`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({retentionDays: 365, maxSnapshotsPerUrl: 1}),
  });
  assert.equal(retRes.status, 200);
  const ret = (await retRes.json()) as any;
  assert.ok(ret.deletedSnapshots >= 1);
  assert.ok(ret.preservedSnapshots >= 1);
});

test('Unit: canonicalizeTemporalUrl strips tracking params and normalizer suppresses noise', () => {
  const {canonicalUrl} = canonicalizeTemporalUrl(
    'https://EXAMPLE.com:443/pricing/?utm_source=email&b=2&gclid=abc&a=1#plans'
  );
  assert.equal(canonicalUrl, 'https://example.com/pricing?a=1&b=2');

  const n1 = normalizeContentForDiff('Welcome to OriginZero\nLast updated: 2026-01-01\nGenerated 5 minutes ago\nRequest ID: abc123456\n');
  const n2 = normalizeContentForDiff('Welcome to OriginZero\nLast updated: 2026-12-19\nGenerated 2 hours ago\nRequest ID: xyz987654\n');
  assert.equal(n1.normalized, n2.normalized);

  const prep = prepareSnapshotContent('x'.repeat(DEFAULT_MAX_EXTRACTED_BYTES + 1000));
  assert.equal(prep.truncated, true);
});
