/**
 * OriginZero Model Intelligence — Knowledge Spaces, Permissions & Governance Test Suite.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import express from 'express';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import type {DocumentBlock} from '../server/model-intelligence/extraction/types.ts';
import {authorizeKnowledgeAccess} from '../server/model-intelligence/spaces/accessControl.ts';
import {
  isSafeCustomRegex,
  RedactionEngine,
} from '../server/model-intelligence/spaces/redactionEngine.ts';
import {createSpacesRouter} from '../server/model-intelligence/spaces/routes.ts';
import {SpacesService} from '../server/model-intelligence/spaces/spacesService.ts';
import {
  applySqliteSpacesSchema,
  rollbackSqliteSpacesSchema,
  SpacesStore,
} from '../server/model-intelligence/spaces/spacesStore.ts';
import type {TenantContext} from '../server/types.ts';

function seedVaultAndExtraction(
  db: DatabaseSync,
  opts: {
    tenantId: string;
    projectId?: string | null;
    artifactId: string;
    versionId: string;
    extractionId: string;
    filename: string;
    byteSize?: number;
    extractionStatus?: string;
    blockText?: string;
  }
) {
  const now = new Date().toISOString();
  const sha = `sha_${opts.versionId}`.padEnd(64, '0').slice(0, 64);

  db.prepare(
    `INSERT INTO mi_raw_artifacts (
      artifact_id, tenant_id, project_id, source_type, original_filename, sanitized_filename,
      file_extension, file_category, mime_type, byte_size, latest_version_number,
      latest_version_id, latest_sha256, status, metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, 'upload', ?, ?, 'txt', 'text', 'text/plain', ?, 1, ?, ?, 'active', '{}', ?, ?)`
  ).run(
    opts.artifactId,
    opts.tenantId,
    opts.projectId ?? null,
    opts.filename,
    opts.filename,
    opts.byteSize ?? 1024,
    opts.versionId,
    sha,
    now,
    now
  );

  db.prepare(
    `INSERT INTO mi_artifact_versions (
      version_id, artifact_id, tenant_id, project_id, version_number, sha256,
      original_filename, mime_type, byte_size, storage_driver, storage_key,
      deduplicated, source_type, created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, 'text/plain', ?, 'local', ?, 0, 'upload', ?)`
  ).run(
    opts.versionId,
    opts.artifactId,
    opts.tenantId,
    opts.projectId ?? null,
    sha,
    opts.filename,
    opts.byteSize ?? 1024,
    `key/${opts.versionId}`,
    now
  );

  db.prepare(
    `INSERT INTO mi_extractions (
      extraction_id, tenant_id, artifact_id, artifact_version_id, source_sha256,
      parser_name, parser_version, extraction_version, status, document_metadata,
      block_count, created_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, 'native_text', '1.0.0', 1, ?, '{}', 1, ?, ?)`
  ).run(
    opts.extractionId,
    opts.tenantId,
    opts.artifactId,
    opts.versionId,
    sha,
    opts.extractionStatus ?? 'completed',
    now,
    now
  );

  db.prepare(
    `INSERT INTO mi_document_blocks (
      block_id, extraction_id, block_type, content_text, content_json,
      page_number, source_position, confidence, metadata, created_at
    ) VALUES (?, ?, 'paragraph', ?, ?, 1, 0, 1.0, '{}', ?)`
  ).run(
    `blk_${opts.extractionId}_1`,
    opts.extractionId,
    opts.blockText ?? 'Contact alice@example.com or 555-123-4567. SSN: 123-45-6789.',
    JSON.stringify({note: 'Card 4111-1111-1111-1111 and secret ProjectApollo'}),
    now
  );
}

function createFixture() {
  const db = new DatabaseSync(':memory:');
  applySqliteSpacesSchema(db);
  const store = new SpacesStore({sqlite: db});
  const service = new SpacesService({store});
  return {db, store, service};
}

test('Migration 006: SQLite UP -> DOWN -> re-UP and PostgreSQL registry', () => {
  const db = new DatabaseSync(':memory:');
  applySqliteSpacesSchema(db);

  const expectedTables = [
    'mi_knowledge_spaces',
    'mi_space_documents',
    'mi_resource_permissions',
    'mi_governance_policies',
    'mi_governance_decisions',
    'mi_redaction_rules',
    'mi_redaction_results',
    'mi_access_audit',
  ];

  const getTables = () =>
    (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'mi_%'`)
        .all() as Array<{name: string}>
    ).map((r) => r.name);

  for (const tbl of expectedTables) {
    assert.ok(getTables().includes(tbl), `Expected table ${tbl} after UP`);
  }

  rollbackSqliteSpacesSchema(db);
  for (const tbl of expectedTables) {
    assert.ok(!getTables().includes(tbl), `Expected table ${tbl} dropped after DOWN`);
  }
  // Raw Vault tables must survive Space schema rollback
  assert.ok(getTables().includes('mi_raw_artifacts'));

  applySqliteSpacesSchema(db);
  for (const tbl of expectedTables) {
    assert.ok(getTables().includes(tbl), `Expected table ${tbl} after re-UP`);
  }

  const pgMig = getDefaultPostgresMigrations().find((m) => m.version === 6);
  assert.ok(pgMig, 'Migration version 6 should be registered in getDefaultPostgresMigrations()');
  assert.equal(pgMig.name, '006_model_intelligence_spaces');
  assert.ok(pgMig.sql.includes('mi_knowledge_spaces'));
  assert.ok(pgMig.downSql?.includes('DROP TABLE IF EXISTS mi_knowledge_spaces'));
});

test('Space CRUD & Raw Vault preservation on delete', async () => {
  const {db, service} = createFixture();
  seedVaultAndExtraction(db, {
    tenantId: 'ten_a',
    projectId: 'proj_1',
    artifactId: 'art_1',
    versionId: 'ver_1',
    extractionId: 'ext_1',
    filename: 'contract.txt',
    byteSize: 2048,
  });

  const space = await service.createSpace({
    tenantId: 'ten_a',
    projectId: 'proj_1',
    name: 'Legal',
    description: 'Legal contracts',
    createdByUserId: 'usr_owner',
  });
  assert.equal(space.name, 'Legal');
  assert.equal(space.documentCount, 0);

  await service.addDocumentToSpace({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactId: 'art_1',
    artifactVersionId: 'ver_1',
    extractionId: 'ext_1',
    addedByUserId: 'usr_owner',
  });

  const renamed = await service.updateSpace('ten_a', space.spaceId, {name: 'Legal Ops'}, 'usr_owner');
  assert.equal(renamed?.name, 'Legal Ops');
  assert.equal(renamed?.documentCount, 1);
  assert.equal(renamed?.storageUsageBytes, 2048);

  // Archive hides from default list
  await service.deleteSpace('ten_a', space.spaceId, 'archive', 'usr_owner');
  assert.equal((await service.listSpaces('ten_a')).length, 0);
  assert.equal((await service.listSpaces('ten_a', {includeArchived: true})).length, 1);

  // Soft delete & hard delete never delete original Raw Vault artifact
  await service.deleteSpace('ten_a', space.spaceId, 'hard_delete', 'usr_owner');
  const vaultRow = db
    .prepare(`SELECT artifact_id FROM mi_raw_artifacts WHERE artifact_id = 'art_1'`)
    .get() as any;
  assert.equal(vaultRow?.artifact_id, 'art_1');
});

test('Membership: multi-space, batch, move, and cross-tenant rejection', async () => {
  const {db, service} = createFixture();
  seedVaultAndExtraction(db, {
    tenantId: 'ten_a',
    artifactId: 'art_a1',
    versionId: 'ver_a1',
    extractionId: 'ext_a1',
    filename: 'doc1.txt',
  });
  seedVaultAndExtraction(db, {
    tenantId: 'ten_b',
    artifactId: 'art_b1',
    versionId: 'ver_b1',
    extractionId: 'ext_b1',
    filename: 'tenant_b_secret.txt',
  });

  const s1 = await service.createSpace({tenantId: 'ten_a', name: 'Space 1'});
  const s2 = await service.createSpace({tenantId: 'ten_a', name: 'Space 2'});

  // Same document in multiple spaces
  await service.addDocumentToSpace({
    tenantId: 'ten_a',
    spaceId: s1.spaceId,
    artifactId: 'art_a1',
    artifactVersionId: 'ver_a1',
    extractionId: 'ext_a1',
  });
  await service.addDocumentToSpace({
    tenantId: 'ten_a',
    spaceId: s2.spaceId,
    artifactId: 'art_a1',
    artifactVersionId: 'ver_a1',
    extractionId: 'ext_a1',
  });

  const memberships = await service.listDocumentMemberships('ten_a', 'ver_a1');
  assert.equal(memberships.length, 2);

  // Cross-tenant artifact rejected
  await assert.rejects(
    () =>
      service.addDocumentToSpace({
        tenantId: 'ten_a',
        spaceId: s1.spaceId,
        artifactId: 'art_b1',
        artifactVersionId: 'ver_b1',
        extractionId: 'ext_b1',
      }),
    /Forbidden/
  );

  // Cross-tenant extraction rejected even when artifact belongs to tenant_a
  await assert.rejects(
    () =>
      service.addDocumentToSpace({
        tenantId: 'ten_a',
        spaceId: s1.spaceId,
        artifactId: 'art_a1',
        artifactVersionId: 'ver_a1',
        extractionId: 'ext_b1',
      }),
    /Forbidden/
  );

  // Move document from s1 to a fresh space s3
  const s3 = await service.createSpace({tenantId: 'ten_a', name: 'Space 3'});
  const moved = await service.moveDocumentBetweenSpaces({
    tenantId: 'ten_a',
    fromSpaceId: s1.spaceId,
    toSpaceId: s3.spaceId,
    artifactVersionId: 'ver_a1',
  });
  assert.equal(moved?.spaceId, s3.spaceId);
  assert.equal((await service.listSpaceDocuments('ten_a', s1.spaceId)).total, 0);
  assert.equal((await service.listSpaceDocuments('ten_a', s3.spaceId)).total, 1);
});

test('Governance: INCLUDED + TRAINING_BLOCKED, EXCLUDED, block-level, and policy defaults', async () => {
  const {db, store, service} = createFixture();
  seedVaultAndExtraction(db, {
    tenantId: 'ten_a',
    projectId: 'proj_1',
    artifactId: 'art_1',
    versionId: 'ver_1',
    extractionId: 'ext_1',
    filename: 'policy.txt',
  });

  const space = await service.createSpace({tenantId: 'ten_a', projectId: 'proj_1', name: 'Support'});
  await service.upsertGovernancePolicy({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    defaultInclusionState: 'INCLUDED',
    defaultTrainingBlocked: true,
    autoRedactionEnabled: false,
  });

  // Adding doc without explicit flags inherits policy default (INCLUDED + training blocked)
  const mem = await service.addDocumentToSpace({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactId: 'art_1',
    artifactVersionId: 'ver_1',
    extractionId: 'ext_1',
  });
  assert.equal(mem.governanceState, 'INCLUDED');
  assert.equal(mem.isTrainingBlocked, true);

  // Retrieval ALLOWED, training DENIED
  const retrievalRes = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    projectId: 'proj_1',
    orgRole: 'editor',
    purpose: 'retrieval',
  });
  assert.equal(retrievalRes.authorized, true);
  assert.equal(retrievalRes.isTrainingBlocked, true);

  const trainingRes = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    projectId: 'proj_1',
    orgRole: 'editor',
    purpose: 'training',
  });
  assert.equal(trainingRes.authorized, false);
  assert.match(trainingRes.reason ?? '', /GOVERNANCE_TRAINING_BLOCKED/);

  // Block-level EXCLUDED denies retrieval on that specific block only
  await service.setBlockGovernance({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    blockId: 'blk_ext_1_1',
    inclusionState: 'EXCLUDED',
    isRedacted: false,
    isTrainingBlocked: true,
    reason: 'Contains sensitive clause',
  });
  const blockedBlockRes = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    blockId: 'blk_ext_1_1',
    projectId: 'proj_1',
    orgRole: 'editor',
    purpose: 'retrieval',
  });
  assert.equal(blockedBlockRes.authorized, false);
  assert.match(blockedBlockRes.reason ?? '', /BLOCK_GOVERNANCE_EXCLUDED/);

  // Document-level EXCLUDED blocks retrieval and preview
  await service.setDocumentGovernance({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    inclusionState: 'EXCLUDED',
    isRedacted: false,
    isTrainingBlocked: true,
    reason: 'Under legal hold',
  });
  const excludedRetrieval = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    projectId: 'proj_1',
    orgRole: 'editor',
    purpose: 'retrieval',
  });
  assert.equal(excludedRetrieval.authorized, false);
  assert.match(excludedRetrieval.reason ?? '', /GOVERNANCE_EXCLUDED/);
});

test('Access Control: tenant isolation, project isolation, owner role, and explicit DENY precedence', async () => {
  const {db, store, service} = createFixture();
  seedVaultAndExtraction(db, {
    tenantId: 'ten_a',
    projectId: 'proj_1',
    artifactId: 'art_1',
    versionId: 'ver_1',
    extractionId: 'ext_1',
    filename: 'doc.txt',
  });
  const space = await service.createSpace({tenantId: 'ten_a', projectId: 'proj_1', name: 'Private'});
  await service.addDocumentToSpace({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactId: 'art_1',
    artifactVersionId: 'ver_1',
    extractionId: 'ext_1',
  });

  // Wrong tenant denied
  const crossTenant = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_b',
    spaceId: space.spaceId,
    orgRole: 'owner',
    purpose: 'admin',
  });
  assert.equal(crossTenant.authorized, false);

  // Missing or mismatched projectId denied for non-admin
  const missingProj = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    orgRole: 'editor',
    projectId: null,
    purpose: 'retrieval',
  });
  assert.equal(missingProj.authorized, false);
  assert.match(missingProj.reason ?? '', /PROJECT_SCOPE_MISMATCH/);

  // Owner allowed admin purpose (regression test for owner check fix)
  const ownerAdmin = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    orgRole: 'owner',
    purpose: 'admin',
  });
  assert.equal(ownerAdmin.authorized, true);

  // Viewer denied admin purpose
  const viewerAdmin = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    projectId: 'proj_1',
    orgRole: 'viewer',
    purpose: 'admin',
  });
  assert.equal(viewerAdmin.authorized, false);

  // Explicit DENY overrides role ALLOW
  await service.assignPermission({
    tenantId: 'ten_a',
    resourceType: 'space',
    resourceId: space.spaceId,
    subjectType: 'user',
    subjectId: 'usr_blocked',
    accessLevel: 'deny',
  });
  const deniedUser = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    userId: 'usr_blocked',
    projectId: 'proj_1',
    orgRole: 'owner',
    purpose: 'retrieval',
  });
  assert.equal(deniedUser.authorized, false);
  assert.match(deniedUser.reason ?? '', /RESOURCE_PERMISSION_DENIED/);

  // Document-level deny
  await service.assignPermission({
    tenantId: 'ten_a',
    resourceType: 'document',
    resourceId: 'ver_1',
    subjectType: 'api_key',
    subjectId: 'key_restricted',
    accessLevel: 'deny',
  });
  const deniedKey = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    apiKeyId: 'key_restricted',
    projectId: 'proj_1',
    authMode: 'api_key',
    purpose: 'retrieval',
  });
  assert.equal(deniedKey.authorized, false);
  assert.match(deniedKey.reason ?? '', /DOCUMENT_PERMISSION_DENIED/);

  // Block-level deny
  await service.assignPermission({
    tenantId: 'ten_a',
    resourceType: 'block',
    resourceId: 'blk_ext_1_1',
    subjectType: 'role',
    subjectId: 'viewer',
    accessLevel: 'deny',
  });
  const deniedBlock = await authorizeKnowledgeAccess(store, {
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    blockId: 'blk_ext_1_1',
    projectId: 'proj_1',
    orgRole: 'viewer',
    purpose: 'retrieval',
  });
  assert.equal(deniedBlock.authorized, false);
  assert.match(deniedBlock.reason ?? '', /BLOCK_PERMISSION_DENIED/);
});

test('Redaction Engine: preserves originals, preserves governance flags, versions transforms, and blocks unsafe regex', async () => {
  assert.equal(isSafeCustomRegex('(a+)+'), false);
  assert.equal(isSafeCustomRegex('(.*)*'), false);
  assert.equal(isSafeCustomRegex('PROJ-\\d{4}'), true);

  const engine = new RedactionEngine();
  const blocks: DocumentBlock[] = [
    {
      blockId: 'b1',
      extractionId: 'ext_1',
      parentBlockId: null,
      blockType: 'paragraph',
      contentText: 'Email bob@corp.io, phone 212-555-0199, card 4111-1111-1111-1111, ssn 123-45-6789',
      contentJson: {secretCode: 'PROJ-1234'},
      pageNumber: 1,
      sourcePosition: 0,
      boundingBox: null,
      confidence: 1,
      metadata: {},
      createdAt: new Date().toISOString(),
    },
  ];
  const {redactedBlocks, totalReplacements} = engine.redactDocumentBlocks(
    blocks,
    engine.getDefaultRules('ten_a')
  );
  assert.ok(totalReplacements >= 4);
  assert.ok(!redactedBlocks[0].contentText.includes('bob@corp.io'));
  assert.ok(!redactedBlocks[0].contentText.includes('123-45-6789'));
  assert.ok(!redactedBlocks[0].contentText.includes('4111-1111-1111-1111'));
  // Original block array untouched
  assert.ok(blocks[0].contentText.includes('bob@corp.io'));

  // Service integration: preserves isTrainingBlocked & governanceState + versions redaction
  const {db, store, service} = createFixture();
  seedVaultAndExtraction(db, {
    tenantId: 'ten_a',
    artifactId: 'art_1',
    versionId: 'ver_1',
    extractionId: 'ext_1',
    filename: 'pii.txt',
    blockText: 'Reach alice@example.com about ProjectApollo.',
  });
  const space = await service.createSpace({tenantId: 'ten_a', name: 'HR'});
  await service.addDocumentToSpace({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactId: 'art_1',
    artifactVersionId: 'ver_1',
    extractionId: 'ext_1',
    governanceState: 'INCLUDED',
    isTrainingBlocked: true,
  });

  await service.createRedactionRule({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    ruleName: 'Codename',
    ruleType: 'sensitive_term',
    pattern: 'ProjectApollo',
    maskReplacement: '[CODENAME]',
  });

  const v1 = await service.redactDocument({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    extractionId: 'ext_1',
  });
  assert.equal(v1.transformationVersion, 1);
  assert.ok(v1.redactedBlocks[0].contentText.includes('[EMAIL_REDACTED]'));
  assert.ok(v1.redactedBlocks[0].contentText.includes('[CODENAME]'));
  assert.ok(!v1.redactedBlocks[0].contentText.includes('alice@example.com'));
  assert.ok(!v1.redactedBlocks[0].contentText.includes('ProjectApollo'));

  // Critical regression check: redaction must NOT clobber isTrainingBlocked or artifactId!
  const mem = await store.getSpaceDocumentMembership('ten_a', space.spaceId, 'ver_1');
  assert.equal(mem?.isRedacted, true);
  assert.equal(mem?.isTrainingBlocked, true);
  assert.equal(mem?.governanceState, 'INCLUDED');

  const decisions = await store.listGovernanceDecisions('ten_a', space.spaceId, 'ver_1');
  assert.equal(decisions[0].artifactId, 'art_1');

  // Re-running redaction increments transformationVersion to 2
  const v2 = await service.redactDocument({
    tenantId: 'ten_a',
    spaceId: space.spaceId,
    artifactVersionId: 'ver_1',
    extractionId: 'ext_1',
  });
  assert.equal(v2.transformationVersion, 2);

  // Original extracted block in mi_document_blocks remains verbatim
  const rawBlock = db
    .prepare(`SELECT content_text FROM mi_document_blocks WHERE block_id = 'blk_ext_1_1'`)
    .get() as any;
  assert.ok(rawBlock.content_text.includes('alice@example.com'));

  // Audit log must never contain raw sensitive strings
  const audits = await service.getAccessAudit('ten_a', space.spaceId, 100);
  const auditSerialized = JSON.stringify(audits);
  assert.ok(!auditSerialized.includes('alice@example.com'));
  assert.ok(!auditSerialized.includes('ProjectApollo'));

  // Unsafe regex rejected by service
  await assert.rejects(
    () =>
      service.createRedactionRule({
        tenantId: 'ten_a',
        spaceId: space.spaceId,
        ruleName: 'Bad Regex',
        ruleType: 'custom_regex',
        pattern: '(a+)+',
      }),
    /unsafe/i
  );
});

test('REST API: RBAC enforcement, PUT /governance policy, available documents, and preview auth', async () => {
  const {db, service} = createFixture();
  seedVaultAndExtraction(db, {
    tenantId: 'ten_api',
    projectId: 'proj_api',
    artifactId: 'art_api',
    versionId: 'ver_api',
    extractionId: 'ext_api',
    filename: 'handbook.txt',
    blockText: 'Contact hr@company.com',
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const tenantId = req.get('x-tenant-id') || 'ten_api';
    const role = req.get('x-org-role') || 'owner';
    const projectId = req.get('x-project-id') || 'proj_api';
    (req as any).tenant = {
      tenantId,
      authMode: 'customer_session',
      label: 'Test',
      concurrencyLimit: 10,
      orgRole: role,
      projectId,
      userId: `usr_${role}_${tenantId}`,
    } satisfies TenantContext;
    next();
  });
  app.use('/api/model-intelligence/spaces', createSpacesRouter(service));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address() as import('node:net').AddressInfo;
  const base = `http://127.0.0.1:${addr.port}/api/model-intelligence/spaces`;

  try {
    // Viewer cannot create space
    const viewerCreate = await fetch(base, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-org-role': 'viewer'},
      body: JSON.stringify({name: 'Denied Space'}),
    });
    assert.equal(viewerCreate.status, 403);

    // Owner creates space
    const createRes = await fetch(base, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-org-role': 'owner'},
      body: JSON.stringify({name: 'Handbook Space'}),
    });
    assert.equal(createRes.status, 201);
    const {space} = (await createRes.json()) as any;

    // Available documents endpoint returns seeded vault doc
    const availRes = await fetch(`${base}/available-documents`);
    assert.equal(availRes.status, 200);
    const avail = (await availRes.json()) as any;
    assert.equal(avail.documents.length, 1);
    assert.equal(avail.documents[0].extractionStatus, 'completed');

    // Editor adds document
    const addRes = await fetch(`${base}/${space.spaceId}/documents`, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-org-role': 'editor'},
      body: JSON.stringify({
        artifactId: 'art_api',
        artifactVersionId: 'ver_api',
        extractionId: 'ext_api',
      }),
    });
    assert.equal(addRes.status, 201);

    // PUT /:spaceId/governance policy (editor denied, admin allowed)
    const editorPolicy = await fetch(`${base}/${space.spaceId}/governance`, {
      method: 'PUT',
      headers: {'content-type': 'application/json', 'x-org-role': 'editor'},
      body: JSON.stringify({defaultInclusionState: 'INCLUDED', defaultTrainingBlocked: true}),
    });
    assert.equal(editorPolicy.status, 403);

    const adminPolicy = await fetch(`${base}/${space.spaceId}/governance`, {
      method: 'PUT',
      headers: {'content-type': 'application/json', 'x-org-role': 'admin'},
      body: JSON.stringify({
        defaultInclusionState: 'INCLUDED',
        defaultTrainingBlocked: true,
        autoRedactionEnabled: false,
      }),
    });
    assert.equal(adminPolicy.status, 200);

    // Invalid status rejected cleanly with 400
    const badPatch = await fetch(`${base}/${space.spaceId}`, {
      method: 'PATCH',
      headers: {'content-type': 'application/json', 'x-org-role': 'editor'},
      body: JSON.stringify({status: 'bogus'}),
    });
    assert.equal(badPatch.status, 400);

    // Cross-tenant GET returns 404
    const crossGet = await fetch(`${base}/${space.spaceId}`, {
      headers: {'x-tenant-id': 'ten_other', 'x-org-role': 'owner'},
    });
    assert.equal(crossGet.status, 404);

    // Redact and preview
    const redactRes = await fetch(`${base}/${space.spaceId}/documents/ver_api/redact`, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-org-role': 'editor'},
      body: JSON.stringify({extractionId: 'ext_api'}),
    });
    assert.equal(redactRes.status, 200);

    const previewRes = await fetch(`${base}/${space.spaceId}/documents/ver_api/redacted-preview`, {
      headers: {'x-org-role': 'viewer'},
    });
    assert.equal(previewRes.status, 200);
    const preview = (await previewRes.json()) as any;
    assert.ok(preview.redactedBlocks[0].contentText.includes('[EMAIL_REDACTED]'));
    assert.ok(!preview.redactedBlocks[0].contentText.includes('hr@company.com'));

    // POST /authorize reflects allowed retrieval
    const authRes = await fetch(`${base}/authorize`, {
      method: 'POST',
      headers: {'content-type': 'application/json', 'x-org-role': 'viewer'},
      body: JSON.stringify({
        spaceId: space.spaceId,
        artifactVersionId: 'ver_api',
        purpose: 'retrieval',
      }),
    });
    assert.equal(authRes.status, 200);
    const authData = (await authRes.json()) as any;
    assert.equal(authData.authorized, true);

    // Viewer cannot delete space; admin can
    const viewerDel = await fetch(`${base}/${space.spaceId}`, {
      method: 'DELETE',
      headers: {'x-org-role': 'viewer'},
    });
    assert.equal(viewerDel.status, 403);

    const adminDel = await fetch(`${base}/${space.spaceId}?mode=soft_delete`, {
      method: 'DELETE',
      headers: {'x-org-role': 'admin'},
    });
    assert.equal(adminDel.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
