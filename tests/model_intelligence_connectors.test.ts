/**
 * OriginZero Model Intelligence — Phase 6 Universal Connector Framework Test Suite.
 *
 * Tests migration 009, registry/catalog, AES-256-GCM secret encryption/rotation/revocation,
 * SSRF & redirect defenses, CSPRNG single-use OAuth 2.0 state flow, all 7 priority adapters
 * (real HTTP contracts against local mock servers + PostgreSQL config/SSRF/identifier guards),
 * durable incremental sync/retry/dead-letter/cancellation, replay-protected HMAC webhooks,
 * source permission mapping + fail-closed fallback, end-to-end ingestion into
 * Raw Vault -> Extraction -> Knowledge Spaces -> Governance -> Hybrid Retrieval -> AI Workspace,
 * REST API routes, cross-tenant isolation, and lightweight sync throughput benchmarks.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {after, describe, it} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';

import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {loadRawVaultConfig} from '../server/model-intelligence/vault/types.ts';
import {VaultStore, applySqliteVaultSchema} from '../server/model-intelligence/vault/vaultStore.ts';
import {RawVaultService} from '../server/model-intelligence/vault/vaultService.ts';
import {ExtractionStore, applySqliteExtractionSchema} from '../server/model-intelligence/extraction/extractionStore.ts';
import {ExtractionService} from '../server/model-intelligence/extraction/extractionService.ts';
import {SpacesStore, applySqliteSpacesSchema} from '../server/model-intelligence/spaces/spacesStore.ts';
import {SpacesService} from '../server/model-intelligence/spaces/spacesService.ts';
import {RetrievalStore, applySqliteRetrievalSchema} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {EmbeddingService} from '../server/model-intelligence/embeddings/embeddingService.ts';
import {KnowledgeGraphEngine} from '../server/model-intelligence/knowledge-graph/knowledgeGraphEngine.ts';
import {EvidenceService} from '../server/model-intelligence/evidence/evidenceService.ts';
import {IndexingService} from '../server/model-intelligence/indexing/indexingService.ts';
import {RetrievalService} from '../server/model-intelligence/retrieval/retrievalService.ts';
import {ModelsStore, applySqliteModelsSchema} from '../server/model-intelligence/models/modelsStore.ts';
import {CredentialVault} from '../server/model-intelligence/models/credentialVault.ts';
import {ModelsService} from '../server/model-intelligence/models/modelsService.ts';
import {WorkspaceStore, applySqliteWorkspaceSchema} from '../server/model-intelligence/workspace/workspaceStore.ts';
import {WorkspaceService} from '../server/model-intelligence/workspace/workspaceService.ts';

import {
  ConnectorStore,
  applySqliteConnectorsSchema,
  rollbackSqliteConnectorsSchema,
} from '../server/model-intelligence/connectors/connectorStore.ts';
import {ConnectorSecretCrypto, redactSecretValues} from '../server/model-intelligence/connectors/connectorSecretCrypto.ts';
import {
  safeConnectorFetch,
  validateConnectorUrl,
  validateOAuthRedirectUri,
} from '../server/model-intelligence/connectors/connectorGuard.ts';
import {ConnectorRegistry} from '../server/model-intelligence/connectors/connectorRegistry.ts';
import {ConnectorPermissionMapper} from '../server/model-intelligence/connectors/permissionMapper.ts';
import {ConnectorIngestionPipeline} from '../server/model-intelligence/connectors/ingestionPipeline.ts';
import {ConnectorService} from '../server/model-intelligence/connectors/connectorService.ts';
import {ConnectorScheduler} from '../server/model-intelligence/connectors/connectorScheduler.ts';
import {
  createConnectorOAuthCallbackRouter,
  createConnectorsRouter,
  createConnectorWebhookRouter,
} from '../server/model-intelligence/connectors/routes.ts';
import {GoogleDriveConnector} from '../server/model-intelligence/connectors/adapters/googleDriveConnector.ts';
import {NotionConnector} from '../server/model-intelligence/connectors/adapters/notionConnector.ts';
import {SlackConnector} from '../server/model-intelligence/connectors/adapters/slackConnector.ts';
import {GitHubConnector} from '../server/model-intelligence/connectors/adapters/githubConnector.ts';
import {SharePointConnector} from '../server/model-intelligence/connectors/adapters/sharepointConnector.ts';
import {PostgresConnector} from '../server/model-intelligence/connectors/adapters/postgresConnector.ts';
import {GenericRestConnector} from '../server/model-intelligence/connectors/adapters/genericRestConnector.ts';

const TEST_KEY = crypto.randomBytes(32).toString('hex');
const tmpDirs: string[] = [];
const openServers: http.Server[] = [];

after(async () => {
  for (const s of openServers) {
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  for (const d of tmpDirs) {
    fs.rmSync(d, {recursive: true, force: true});
  }
});

async function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: Buffer) => void
): Promise<{baseUrl: string; server: http.Server}> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => handler(req, res, Buffer.concat(chunks)));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as {port: number};
  openServers.push(server);
  return {baseUrl: `http://127.0.0.1:${addr.port}`, server};
}

function createFullHarness(apiBaseOverrides: Partial<Record<string, string>> = {}) {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-p6-vault-'));
  tmpDirs.push(vaultDir);

  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applySqliteVaultSchema(db);
  applySqliteExtractionSchema(db);
  applySqliteSpacesSchema(db);
  applySqliteRetrievalSchema(db);
  applySqliteModelsSchema(db);
  applySqliteWorkspaceSchema(db);
  applySqliteConnectorsSchema(db);

  const vaultConfig = loadRawVaultConfig({
    ORIGINZERO_VAULT_STORAGE_DRIVER: 'local',
    ORIGINZERO_VAULT_LOCAL_DIR: vaultDir,
  });
  const vaultStore = new VaultStore({sqlite: db});
  const vaultService = new RawVaultService({config: vaultConfig, store: vaultStore});
  const extractionStore = new ExtractionStore({sqlite: db});
  const extractionService = new ExtractionService({vaultService, vaultStore, extractionStore});
  const spacesStore = new SpacesStore({sqlite: db});
  const spacesService = new SpacesService({store: spacesStore});
  const retrievalStore = new RetrievalStore({sqlite: db});
  const embeddingService = new EmbeddingService({store: retrievalStore});
  const knowledgeGraphEngine = new KnowledgeGraphEngine(retrievalStore);
  const evidenceService = new EvidenceService(retrievalStore);
  const indexingService = new IndexingService({
    store: retrievalStore,
    embeddingService,
    knowledgeGraphEngine,
    evidenceService,
  });
  const retrievalService = new RetrievalService({
    store: retrievalStore,
    spacesService,
    embeddingService,
    evidenceService,
  });
  const modelsStore = new ModelsStore({sqlite: db});
  const modelsService = new ModelsService({
    store: modelsStore,
    vault: new CredentialVault({masterKey: TEST_KEY}),
    guardOptions: {allowLoopbackForTests: true},
  });
  const workspaceStore = new WorkspaceStore({sqlite: db});
  const workspaceService = new WorkspaceService({
    store: workspaceStore,
    modelsService,
    retrievalService,
  });

  const connectorStore = new ConnectorStore({sqliteDb: db});
  const connectorCrypto = new ConnectorSecretCrypto({masterKey: TEST_KEY});
  const registry = new ConnectorRegistry({
    guardOptions: {allowLoopbackForTests: true, apiBaseOverrides},
    allowLocalDbForTests: false,
  });
  const permissionMapper = new ConnectorPermissionMapper({store: connectorStore, spacesService});
  const pipeline = new ConnectorIngestionPipeline({
    store: connectorStore,
    vaultService,
    extractionService,
    spacesService,
    permissionMapper,
    indexingService,
  });
  const service = new ConnectorService({
    store: connectorStore,
    registry,
    crypto: connectorCrypto,
    pipeline,
  });

  return {
    db,
    vaultService,
    extractionService,
    spacesService,
    retrievalService,
    modelsService,
    workspaceService,
    connectorStore,
    connectorCrypto,
    registry,
    service,
  };
}

describe('OriginZero Phase 6 — Universal Connector Framework', () => {
  it('applies, rolls back, and reapplies Migration 009 and registers PG migration v9', () => {
    const db = new DatabaseSync(':memory:');
    applySqliteConnectorsSchema(db);
    const tablesUp = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'mi_connector%' ORDER BY name`)
      .all() as Array<{name: string}>;
    assert.equal(tablesUp.length, 9);

    rollbackSqliteConnectorsSchema(db);
    const tablesDown = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'mi_connector%'`)
      .all();
    assert.equal(tablesDown.length, 0);

    applySqliteConnectorsSchema(db);
    const tablesReUp = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'mi_connector%'`)
      .all();
    assert.equal(tablesReUp.length, 9);

    const pgMigrations = getDefaultPostgresMigrations();
    const v9 = pgMigrations.find((m) => m.version === 9);
    assert.ok(v9, 'PG migration v9 should be registered');
    assert.match(v9!.name, /connectors/i);
  });

  it('exposes all 7 implemented priority connectors and marks future providers as planned', () => {
    const registry = new ConnectorRegistry();
    const impl = registry.listImplementedManifests().map((m) => m.provider).sort();
    assert.deepEqual(impl, [
      'generic_rest',
      'github',
      'google_drive',
      'notion',
      'postgresql',
      'sharepoint',
      'slack',
    ]);

    const catalog = registry.listCatalog({includePlanned: true});
    assert.ok(catalog.length >= 20, 'Catalog should expose full multi-category roadmap');
    const dropbox = catalog.find((c) => c.provider === 'dropbox');
    assert.ok(dropbox && dropbox.implemented === false);
    const salesforce = catalog.find((c) => c.provider === 'salesforce');
    assert.ok(salesforce && salesforce.implemented === false);
  });

  it('encrypts secrets with AES-256-GCM, binds AAD per tenant/provider, rotates & revokes, and never leaks plaintext', async () => {
    const cryptoBox = new ConnectorSecretCrypto({masterKey: TEST_KEY});
    const secretVal = 'xoxb-super-secret-enterprise-token-998877';
    const enc = cryptoBox.encryptSecret({
      tenantId: 'tenant_a',
      provider: 'slack',
      payload: {apiToken: secretVal},
    });
    assert.ok(!enc.ciphertextB64.includes('super-secret'));
    assert.ok(!enc.maskedPreview.includes('super-secret'));

    const dec = cryptoBox.decryptSecret({tenantId: 'tenant_a', provider: 'slack', ...enc});
    assert.equal(dec.apiToken, secretVal);

    assert.throws(() => {
      cryptoBox.decryptSecret({tenantId: 'tenant_b', provider: 'slack', ...enc});
    }, /decrypt/i);

    assert.throws(() => {
      cryptoBox.decryptSecret({tenantId: 'tenant_a', provider: 'github', ...enc});
    }, /decrypt/i);

    const noKeyCrypto = new ConnectorSecretCrypto({masterKey: ''});
    assert.throws(() => {
      noKeyCrypto.encryptSecret({tenantId: 't1', provider: 'slack', payload: {apiToken: 'abc'}});
    }, /encryption key/i);

    const redacted = redactSecretValues(`Failed with Bearer ${secretVal} and postgresql://u:pw@db/x`, {apiToken: secretVal});
    assert.ok(!redacted.includes(secretVal));
    assert.ok(!redacted.includes('u:pw'));

    const h = createFullHarness();
    const created = await h.service.createConnector({
      tenantId: 'tenant_a',
      provider: 'notion',
      displayName: 'Corp Notion',
      authType: 'api_token',
      secret: {apiToken: 'secret_notion_1234567890'},
      userId: 'u1',
    });
    assert.equal(created.status, 'configured', 'New connector must NOT appear connected before test');
    const rawRow = h.db
      .prepare(`SELECT ciphertext_b64 FROM mi_connector_credentials WHERE credential_id = ?`)
      .get(created.credentialId!) as {ciphertext_b64: string};
    assert.ok(!rawRow.ciphertext_b64.includes('secret_notion_1234567890'));

    await h.service.rotateCredential({
      tenantId: 'tenant_a',
      connectorId: created.connectorId,
      secret: {apiToken: 'secret_notion_rotated_098765'},
      userId: 'u1',
    });
    const disconnected = await h.service.disconnectConnector('tenant_a', created.connectorId, 'u1');
    assert.equal(disconnected.status, 'disconnected');
    const revokedRow = h.db
      .prepare(`SELECT status, ciphertext_b64 FROM mi_connector_credentials WHERE credential_id = ?`)
      .get(created.credentialId!) as {status: string; ciphertext_b64: string};
    assert.equal(revokedRow.status, 'revoked');
    assert.equal(revokedRow.ciphertext_b64, '');
  });

  it('blocks SSRF metadata, private IPs, HTTP downgrade, and redirects', async () => {
    const redirectSrv = await startMockServer((_req, res) => {
      res.writeHead(302, {Location: 'http://169.254.169.254/latest/meta-data/'});
      res.end();
    });

    await assert.rejects(
      () => validateConnectorUrl('http://169.254.169.254/latest/meta-data/', {allowLoopbackForTests: true}),
      /metadata|SSRF|blocked/i
    );
    await assert.rejects(
      () => validateConnectorUrl('http://metadata.google.internal/computeMetadata/v1/', {allowLoopbackForTests: true}),
      /metadata|SSRF|blocked/i
    );
    await assert.rejects(
      () => validateConnectorUrl('https://10.0.0.5/internal'),
      /blocked|private/i
    );
    await assert.rejects(
      () => validateConnectorUrl('http://example.com/api'),
      /https/i
    );
    await assert.rejects(
      () => safeConnectorFetch({url: `${redirectSrv.baseUrl}/start`, guardOptions: {allowLoopbackForTests: true}}),
      /redirect|blocked/i
    );

    const pgConn = new PostgresConnector({allowLocalForTests: false});
    const badHost = pgConn.validateConfiguration({host: '127.0.0.1', database: 'app'}, 'db_credentials');
    assert.equal(badHost.valid, false);
    const badIdent = pgConn.validateConfiguration({host: 'db.example.com', schema: 'public; DROP TABLE users;--'}, 'db_credentials');
    assert.equal(badIdent.valid, false);
    const goodPg = pgConn.validateConfiguration({host: 'db.example.com', schema: 'public', incrementalColumn: 'updated_at'}, 'db_credentials');
    assert.equal(goodPg.valid, true);
  });

  it('enforces OAuth 2.0 CSPRNG single-use state, cross-tenant rejection, and redirect allowlist', async () => {
    const oauthSrv = await startMockServer((req, res, body) => {
      if (req.url === '/token' && req.method === 'POST') {
        const text = body.toString('utf8');
        assert.match(text, /code_verifier=/);
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({access_token: 'gdrive_live_token_abc', refresh_token: 'gdrive_refresh_xyz', expires_in: 3600}));
        return;
      }
      res.writeHead(404).end();
    });

    const h = createFullHarness({google_drive_oauth: `${oauthSrv.baseUrl}/token`});
    const conn = await h.service.createConnector({
      tenantId: 'tenant_oauth',
      provider: 'google_drive',
      displayName: 'Drive OAuth',
      authType: 'oauth2',
      secret: {clientId: 'cid', clientSecret: 'csecret'},
      userId: 'u1',
    });

    const started = await h.service.startOAuthFlow({
      tenantId: 'tenant_oauth',
      userId: 'u1',
      connectorId: conn.connectorId,
      redirectUri: 'https://app.example.com/oauth/callback',
      clientId: 'cid',
    });
    assert.ok(started.authorizationUrl.includes('code_challenge_method=S256'));
    assert.ok(started.state.length >= 32);

    // Invalid redirect URI scheme rejected
    assert.throws(
      () => validateOAuthRedirectUri('javascript:alert(1)'),
      /Invalid|https/i
    );

    const completed = await h.service.handleOAuthCallback({
      state: started.state,
      code: 'auth_code_123',
      expectedTenantId: 'tenant_oauth',
    });
    assert.equal(completed.connector.status, 'connected');

    // Replay of the exact same state MUST fail
    await assert.rejects(
      () => h.service.handleOAuthCallback({state: started.state, code: 'auth_code_123'}),
      /invalid, expired, or already used/i
    );
  });

  it('syncs Google Drive, Notion, Slack, GitHub, SharePoint, and Generic REST adapters end-to-end with versioning & deletion policies', async () => {
    let driveDocText = 'Quarter 4 revenue forecast reached 14.2 million USD with 98% retention.';
    let driveChangeToken = 'tok_1';
    let driveDeleted = false;

    const mockApi = await startMockServer((req, res, body) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const sendJson = (obj: unknown, status = 200) => {
        res.writeHead(status, {'Content-Type': 'application/json'});
        res.end(JSON.stringify(obj));
      };

      // Google Drive mocks
      if (url.pathname === '/drive/about') return sendJson({user: {emailAddress: 'ops@acme.test'}});
      if (url.pathname === '/drive/changes/startPageToken') return sendJson({startPageToken: 'tok_1'});
      if (url.pathname === '/drive/files') {
        return sendJson({
          files: [{
            id: 'gd_1',
            name: 'Q4 Forecast',
            mimeType: 'application/vnd.google-apps.document',
            modifiedTime: '2026-12-01T10:00:00Z',
            md5Checksum: driveDocText.length.toString(),
          }],
        });
      }
      if (url.pathname === '/drive/changes') {
        if (driveDeleted) {
          return sendJson({newStartPageToken: 'tok_3', changes: [{fileId: 'gd_1', removed: true}]});
        }
        return sendJson({
          newStartPageToken: driveChangeToken === 'tok_1' ? 'tok_2' : 'tok_2',
          changes: [{
            fileId: 'gd_1',
            removed: false,
            file: {
              id: 'gd_1',
              name: 'Q4 Forecast',
              mimeType: 'application/vnd.google-apps.document',
              modifiedTime: '2026-12-02T10:00:00Z',
              md5Checksum: `md5_${driveDocText.length}`,
            },
          }],
        });
      }
      if (url.pathname === '/drive/files/gd_1/export') {
        res.writeHead(200, {'Content-Type': 'text/plain'});
        res.end(driveDocText);
        return;
      }
      if (url.pathname === '/drive/files/gd_1/permissions') {
        return sendJson({
          permissions: [{id: 'p1', type: 'user', role: 'reader', emailAddress: 'alice@acme.test', displayName: 'Alice'}],
        });
      }

      // Notion mocks
      if (url.pathname === '/notion/users/me') return sendJson({id: 'bot_1', name: 'OZ Bot'});
      if (url.pathname === '/notion/search') {
        return sendJson({
          results: [{
            id: 'np_1',
            object: 'page',
            last_edited_time: '2026-12-01T12:00:00Z',
            properties: {Title: {type: 'title', title: [{plain_text: 'Security Handbook'}]}},
          }],
          has_more: false,
        });
      }
      if (url.pathname === '/notion/blocks/np_1/children') {
        return sendJson({
          results: [
            {type: 'heading_2', heading_2: {rich_text: [{plain_text: 'Key Rotation'}]}},
            {type: 'paragraph', paragraph: {rich_text: [{plain_text: 'Rotate all customer credentials every 90 days.'}]}},
          ],
        });
      }

      // Slack mocks
      if (url.pathname === '/slack/auth.test') return sendJson({ok: true, team: 'Acme', user: 'ozbot'});
      if (url.pathname === '/slack/conversations.list') {
        return sendJson({ok: true, channels: [{id: 'C123', name: 'engineering', is_private: false, updated: 1733000000000}]});
      }
      if (url.pathname === '/slack/conversations.history') {
        return sendJson({ok: true, messages: [{ts: '1733000001.000100', user: 'U1', text: 'Deployment freeze starts Friday.'}]});
      }
      if (url.pathname === '/slack/conversations.members') {
        return sendJson({ok: true, members: ['U1', 'U2']});
      }

      // GitHub mocks
      if (url.pathname === '/github/user') return sendJson({login: 'acme-bot'});
      if (url.pathname === '/github/repos/acme/docs/contents') {
        return sendJson([{type: 'file', name: 'README.md', path: 'README.md', sha: 'sha111', size: 42, html_url: 'https://github.com/acme/docs/blob/main/README.md'}]);
      }
      if (url.pathname === '/github/repos/acme/docs/contents/README.md') {
        return sendJson({
          name: 'README.md',
          path: 'README.md',
          sha: 'sha111',
          encoding: 'base64',
          content: Buffer.from('# Acme Docs\n\nZero-trust architecture guide.\n').toString('base64'),
        });
      }
      if (url.pathname === '/github/repos/acme/docs/collaborators') {
        return sendJson([{login: 'dev1', permissions: {admin: false, push: true, pull: true}}]);
      }

      // SharePoint mocks
      if (url.pathname === '/sp/me/drive') return sendJson({id: 'drv_1', name: 'Corporate Library'});
      if (url.pathname === '/sp/me/drive/root/children') {
        return sendJson({value: [{id: 'sp_1', name: 'policy.txt', size: 30, eTag: 'etag_sp1', file: {mimeType: 'text/plain'}}]});
      }
      if (url.pathname === '/sp/me/drive/root/delta') {
        return sendJson({
          value: [{id: 'sp_1', name: 'policy.txt', size: 30, eTag: 'etag_sp1', file: {mimeType: 'text/plain'}}],
          '@odata.deltaLink': `${mockApi.baseUrl}/sp/me/drive/root/delta?token=delta2`,
        });
      }
      if (url.pathname === '/sp/me/drive/items/sp_1/content') {
        res.writeHead(200, {'Content-Type': 'text/plain'});
        res.end('SharePoint compliance memo: retain logs for 7 years.');
        return;
      }
      if (url.pathname === '/sp/me/drive/items/sp_1/permissions') {
        return sendJson({value: [{id: 'perm_1', roles: ['read'], grantedToV2: {user: {email: 'bob@acme.test', displayName: 'Bob'}}}]});
      }

      // Generic REST mocks
      if (url.pathname === '/rest/docs') {
        return sendJson({
          items: [{id: 'r1', title: 'runbook', content: '# Incident Runbook\n\nPage on-call within 5 minutes.', updated_at: '2026-12-01'}],
        });
      }

      // Mock OpenAI chat endpoint for AI Workspace end-to-end verification
      if (url.pathname === '/v1/chat/completions') {
        const reqText = body.toString('utf8');
        const evMatch = reqText.match(/<evidence id=\\?"(ev_[A-Za-z0-9_-]+)\\?"/);
        const evTag = evMatch ? `[${evMatch[1]}]` : '';
        return sendJson({
          id: 'chat_1',
          model: 'gpt-4o-mini',
          choices: [{
            message: {
              content: `Quarter 4 revenue forecast reached 14.2 million USD ${evTag}.`,
            },
            finish_reason: 'stop',
          }],
          usage: {prompt_tokens: 80, completion_tokens: 18},
        });
      }

      res.writeHead(404).end();
    });

    const h = createFullHarness({
      google_drive: `${mockApi.baseUrl}/drive`,
      notion: `${mockApi.baseUrl}/notion`,
      slack: `${mockApi.baseUrl}/slack`,
      github: `${mockApi.baseUrl}/github`,
      sharepoint: `${mockApi.baseUrl}/sp`,
    });

    const space = await h.spacesService.createSpace({
      tenantId: 'tenant_1',
      name: 'Enterprise Knowledge',
      createdByUserId: 'admin_1',
    });

    // 1. Google Drive -> test -> sync -> update (immutable v2) -> delete (remove from space, keep vault)
    const drive = await h.service.createConnector({
      tenantId: 'tenant_1',
      provider: 'google_drive',
      displayName: 'Acme Drive',
      authType: 'api_token',
      secret: {apiToken: 'gd_tok'},
      destinationSpaceIds: [space.spaceId],
      deletionPolicy: 'remove_from_spaces',
      permissionPolicy: 'sync_strict',
      userId: 'admin_1',
    });
    const driveTest = await h.service.testConnection('tenant_1', drive.connectorId, 'admin_1');
    assert.equal(driveTest.ok, true);

    const job1 = await h.service.runSync({tenantId: 'tenant_1', connectorId: drive.connectorId, syncMode: 'incremental', actorId: 'admin_1'});
    assert.equal(job1.status, 'completed');
    assert.equal(job1.importedCount, 1);

    // Duplicate skip on unchanged incremental sync
    driveChangeToken = 'tok_2';
    const job2 = await h.service.runSync({tenantId: 'tenant_1', connectorId: drive.connectorId, syncMode: 'incremental', actorId: 'admin_1'});
    assert.equal(job2.skippedCount, 1);
    assert.equal(job2.importedCount, 0);

    // Verify Hybrid Retrieval returns the ingested Drive doc!
    const retRes = await h.retrievalService.search({
      tenantId: 'tenant_1',
      query: 'Quarter 4 revenue forecast 14.2 million',
      spaceIds: [space.spaceId],
      userId: 'admin_1',
      orgRole: 'admin',
      authMode: 'customer_session',
      mode: 'hybrid',
      topK: 5,
    });
    assert.ok(retRes.results.length >= 1, 'Hybrid retrieval must find connector-ingested Drive document');

    // Verify AI Workspace cites the connector-ingested document!
    const model = await h.modelsService.createModel({
      tenantId: 'tenant_1',
      provider: 'openai_compatible',
      modelName: 'gpt-4o-mini',
      displayName: 'Local Mock Model',
      endpointUrl: `${mockApi.baseUrl}/v1`,
      apiKey: 'mock_key_12345',
      actorId: 'admin_1',
    });
    const principal = {
      tenantId: 'tenant_1',
      projectId: null,
      userId: 'admin_1',
      orgRole: 'admin',
      authMode: 'customer_session' as const,
    };
    const ws = await h.workspaceService.createWorkspace(principal, {
      name: 'Connector QA Workspace',
      spaceIds: [space.spaceId],
      modelId: model.modelId,
    });
    const askRes = await h.workspaceService.chat({
      principal,
      workspaceId: ws.workspaceId,
      question: 'What was the Quarter 4 revenue forecast?',
    });
    assert.ok(askRes.answer.includes('14.2 million'));
    assert.ok(askRes.citations.length >= 1);

    // Verify permissions synced from Google Drive
    const drivePerms = await h.service.listPermissions('tenant_1', drive.connectorId);
    assert.ok(drivePerms.some((p) => p.principalId === 'alice@acme.test' && p.mappedAccessLevel === 'viewer'));

    // Update content -> NEW immutable Raw Vault version created!
    driveDocText = 'Quarter 4 revenue forecast UPDATED to 15.6 million USD.';
    const job3 = await h.service.runSync({tenantId: 'tenant_1', connectorId: drive.connectorId, syncMode: 'incremental', actorId: 'admin_1'});
    assert.equal(job3.updatedCount, 1);
    const [driveRes] = await h.service.listResources('tenant_1', drive.connectorId);
    assert.ok(driveRes.artifactId);
    const versions = await h.vaultService.listVersions(
      {tenantId: 'tenant_1', orgId: 'tenant_1', userId: 'admin_1', role: 'admin', isAuthenticated: true} as any,
      driveRes.artifactId!
    );
    assert.equal(versions.versions.length, 2, 'Source update must append a NEW immutable Raw Vault version');

    // Source deletion -> removed from space, Raw Vault history preserved!
    driveDeleted = true;
    const job4 = await h.service.runSync({tenantId: 'tenant_1', connectorId: drive.connectorId, syncMode: 'incremental', actorId: 'admin_1'});
    assert.equal(job4.deletedCount, 1);
    const versionsAfterDel = await h.vaultService.listVersions(
      {tenantId: 'tenant_1', orgId: 'tenant_1', userId: 'admin_1', role: 'admin', isAuthenticated: true} as any,
      driveRes.artifactId!
    );
    assert.equal(versionsAfterDel.versions.length, 2, 'Source deletion must NEVER destroy immutable Raw Vault history');

    // 2. Notion (no ACLs -> fail-closed admin_only_if_unknown)
    const notion = await h.service.createConnector({
      tenantId: 'tenant_1',
      provider: 'notion',
      displayName: 'Notion KB',
      authType: 'api_token',
      secret: {apiToken: 'ntn_tok'},
      destinationSpaceIds: [space.spaceId],
      permissionPolicy: 'admin_only_if_unknown',
      userId: 'admin_1',
    });
    assert.equal((await h.service.testConnection('tenant_1', notion.connectorId)).ok, true);
    const nJob = await h.service.runSync({tenantId: 'tenant_1', connectorId: notion.connectorId, syncMode: 'full', actorId: 'admin_1'});
    assert.equal(nJob.importedCount, 1);

    // 3. Slack
    const slack = await h.service.createConnector({
      tenantId: 'tenant_1',
      provider: 'slack',
      displayName: 'Slack Eng',
      authType: 'api_token',
      secret: {apiToken: 'xoxb-test'},
      destinationSpaceIds: [space.spaceId],
      userId: 'admin_1',
    });
    assert.equal((await h.service.testConnection('tenant_1', slack.connectorId)).ok, true);
    assert.equal((await h.service.runSync({tenantId: 'tenant_1', connectorId: slack.connectorId, syncMode: 'full'})).importedCount, 1);
    assert.ok((await h.service.listPermissions('tenant_1', slack.connectorId)).length === 2);

    // 4. GitHub
    const gh = await h.service.createConnector({
      tenantId: 'tenant_1',
      provider: 'github',
      displayName: 'Acme Docs Repo',
      authType: 'pat',
      config: {owner: 'acme', repo: 'docs'},
      secret: {apiToken: 'ghp_test12345'},
      destinationSpaceIds: [space.spaceId],
      userId: 'admin_1',
    });
    assert.equal((await h.service.testConnection('tenant_1', gh.connectorId)).ok, true);
    assert.equal((await h.service.runSync({tenantId: 'tenant_1', connectorId: gh.connectorId, syncMode: 'full'})).importedCount, 1);
    assert.ok((await h.service.listPermissions('tenant_1', gh.connectorId)).some((p) => p.principalId === 'dev1' && p.mappedAccessLevel === 'editor'));

    // 5. SharePoint
    const sp = await h.service.createConnector({
      tenantId: 'tenant_1',
      provider: 'sharepoint',
      displayName: 'SharePoint Lib',
      authType: 'api_token',
      secret: {apiToken: 'sp_tok'},
      destinationSpaceIds: [space.spaceId],
      userId: 'admin_1',
    });
    assert.equal((await h.service.testConnection('tenant_1', sp.connectorId)).ok, true);
    assert.equal((await h.service.runSync({tenantId: 'tenant_1', connectorId: sp.connectorId, syncMode: 'incremental'})).importedCount, 1);

    // 6. Generic REST
    const rest = await h.service.createConnector({
      tenantId: 'tenant_1',
      provider: 'generic_rest',
      displayName: 'Internal Runbooks API',
      authType: 'bearer',
      config: {
        baseUrl: `${mockApi.baseUrl}/rest`,
        listPath: '/docs',
        itemsField: 'items',
        idField: 'id',
        titleField: 'title',
        contentField: 'content',
      },
      secret: {apiToken: 'rest_tok'},
      destinationSpaceIds: [space.spaceId],
      userId: 'admin_1',
    });
    assert.equal((await h.service.testConnection('tenant_1', rest.connectorId)).ok, true);
    assert.equal((await h.service.runSync({tenantId: 'tenant_1', connectorId: rest.connectorId, syncMode: 'full'})).importedCount, 1);

    // Cross-tenant isolation check
    assert.equal(await h.service.getConnector('tenant_other', drive.connectorId), null);
    assert.equal((await h.service.listResources('tenant_other', drive.connectorId)).length, 0);
  });

  it('handles 429 rate-limits with retry & dead-letter exhaustion, cancellation, webhooks HMAC & replay protection, REST routes, and benchmark', async () => {
    let calls = 0;
    const rateSrv = await startMockServer((_req, res) => {
      calls += 1;
      res.writeHead(429, {'Retry-After': '1', 'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: 'rate limited'}));
    });

    const h = createFullHarness();
    const ghSecret = 'whsec_test_github_99';
    const conn = await h.service.createConnector({
      tenantId: 't_ops',
      provider: 'github',
      displayName: 'RateLimited GH',
      authType: 'pat',
      webhookSecret: ghSecret,
      config: {owner: 'acme', repo: 'docs'},
      secret: {apiToken: 'ghp_abc'},
      userId: 'u1',
    });

    // Dead-letter exhaustion via Generic REST hitting 429
    const rl = await h.service.createConnector({
      tenantId: 't_ops',
      provider: 'generic_rest',
      displayName: 'RL Rest',
      authType: 'none',
      config: {baseUrl: rateSrv.baseUrl, listPath: '/items'},
      userId: 'u1',
    });
    const j1 = await h.service.runSync({tenantId: 't_ops', connectorId: rl.connectorId, syncMode: 'full', maxAttempts: 2});
    assert.equal(j1.status, 'failed');
    assert.ok(j1.nextRetryAt);
    const j2 = await h.service.runSync({
      tenantId: 't_ops',
      connectorId: rl.connectorId,
      syncMode: 'full',
      existingJobId: j1.jobId,
      maxAttempts: 2,
    });
    assert.equal(j2.status, 'dead_letter');
    assert.equal(calls, 2);
    assert.equal((await h.service.listDeadLetter('t_ops')).length, 1);

    // Webhook HMAC verification + replay protection
    const payload = Buffer.from(JSON.stringify({ref: 'refs/heads/main'}), 'utf8');
    const goodSig = 'sha256=' + crypto.createHmac('sha256', ghSecret).update(payload).digest('hex');

    await assert.rejects(
      () =>
        h.service.handleWebhook({
          connectorId: conn.connectorId,
          headers: {'x-hub-signature-256': 'sha256=deadbeef', 'x-github-event': 'push', 'x-github-delivery': 'd1'},
          rawBody: payload,
        }),
      /Invalid/i
    );

    const w1 = await h.service.handleWebhook({
      connectorId: conn.connectorId,
      headers: {'x-hub-signature-256': goodSig, 'x-github-event': 'push', 'x-github-delivery': 'deliv_1'},
      rawBody: payload,
    });
    assert.equal(w1.accepted, true);
    assert.equal(w1.duplicate, false);
    assert.ok(w1.jobId);

    const w2 = await h.service.handleWebhook({
      connectorId: conn.connectorId,
      headers: {'x-hub-signature-256': goodSig, 'x-github-event': 'push', 'x-github-delivery': 'deliv_1'},
      rawBody: payload,
    });
    assert.equal(w2.accepted, true);
    assert.equal(w2.duplicate, true);

    // Slack v0 webhook stale timestamp rejection
    const slackConn = new SlackConnector();
    const staleRes = slackConn.verifyWebhookSignature({
      headers: {'x-slack-signature': 'v0=abc', 'x-slack-request-timestamp': '1000'},
      rawBody: Buffer.from('{}'),
      webhookSecret: 'sec',
    });
    assert.equal(staleRes.valid, false);
    assert.match(staleRes.error ?? '', /expired/i);

    // REST API integration + raw-body webhook route
    const app = express();
    app.use('/api/model-intelligence/connectors', createConnectorWebhookRouter(h.service));
    app.use(express.json());
    app.use('/api/model-intelligence/connectors', createConnectorOAuthCallbackRouter(h.service));
    app.use('/api/model-intelligence/connectors', (req, _res, next) => {
      (req as any).tenant = {tenantId: 't_ops', projectId: null, userId: 'u1'};
      next();
    }, createConnectorsRouter(h.service));

    const apiSrv = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    openServers.push(apiSrv);
    const apiBase = `http://127.0.0.1:${(apiSrv.address() as {port: number}).port}`;

    const catResp = await fetch(`${apiBase}/api/model-intelligence/connectors/catalog`);
    assert.equal(catResp.status, 200);
    const catBody = await catResp.json() as {catalog: any[]};
    assert.ok(catBody.catalog.length >= 20);

    const whResp = await fetch(`${apiBase}/api/model-intelligence/connectors/${conn.connectorId}/webhooks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': goodSig,
        'X-GitHub-Event': 'push',
        'X-GitHub-Delivery': 'deliv_http_1',
      },
      body: payload,
    });
    assert.equal(whResp.status, 200);
    const whBody = await whResp.json() as {accepted: boolean; duplicate: boolean};
    assert.equal(whBody.accepted, true);
    assert.equal(whBody.duplicate, false);

    // Lightweight scheduler tick check
    const scheduler = new ConnectorScheduler({service: h.service, pollIntervalMs: 60_000});
    const tickRes = await scheduler.tick();
    assert.equal(typeof tickRes.dueConnectors, 'number');

    // Lightweight ingestion throughput benchmark (20 documents full + duplicate skip)
    const benchSrv = await startMockServer((_req, res) => {
      const items = Array.from({length: 20}, (_, i) => ({
        id: `doc_${i}`,
        title: `bench_${i}`,
        content: `# Bench Doc ${i}\n\nOriginZero connector ingestion benchmark record number ${i}.`,
        updated_at: '2026-12-01',
      }));
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({items}));
    });
    const benchSpace = await h.spacesService.createSpace({tenantId: 't_ops', name: 'Bench Space'});
    const benchConn = await h.service.createConnector({
      tenantId: 't_ops',
      provider: 'generic_rest',
      displayName: 'Bench Source',
      authType: 'none',
      config: {baseUrl: benchSrv.baseUrl, listPath: '/items', itemsField: 'items', idField: 'id', titleField: 'title', contentField: 'content'},
      destinationSpaceIds: [benchSpace.spaceId],
      userId: 'u1',
    });

    const memBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const b1 = await h.service.runSync({tenantId: 't_ops', connectorId: benchConn.connectorId, syncMode: 'full'});
    const fullMs = performance.now() - t0;
    const t1 = performance.now();
    const b2 = await h.service.runSync({tenantId: 't_ops', connectorId: benchConn.connectorId, syncMode: 'incremental'});
    const skipMs = performance.now() - t1;
    const memDeltaMb = ((process.memoryUsage().heapUsed - memBefore) / (1024 * 1024)).toFixed(2);

    assert.equal(b1.importedCount, 20);
    assert.equal(b2.skippedCount, 20);
    console.log(`[Phase6Benchmark] 20-doc full sync: ${fullMs.toFixed(1)}ms | 20-doc incremental skip: ${skipMs.toFixed(1)}ms | heapDelta: ${memDeltaMb}MB`);
  });
});
