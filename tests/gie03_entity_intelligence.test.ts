import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {
  CORE_NAMESPACE_URI,
  CORE_ONTOLOGY_ID,
  EntityService,
  EntityStore,
  FINANCE_NAMESPACE_URI,
  OntologyService,
  OntologyStore,
  SQLITE_GIE_ENTITIES_UP_SQL,
  TECH_DOMAIN_ONTOLOGY_ID,
  TECH_NAMESPACE_URI,
  createGieRouter,
  type GieActor,
} from '../server/global-intelligence/index.ts';
import {
  normalizeEntityName,
  normalizeExternalIdentifier,
  romanizeHangul,
  transliterateArabic,
} from '../server/global-intelligence/entity-resolution/normalization.ts';

const c = (t: string) => `${CORE_NAMESPACE_URI}${t}`;
const tech = (t: string) => `${TECH_NAMESPACE_URI}${t}`;
const fin = (t: string) => `${FINANCE_NAMESPACE_URI}${t}`;

const adminActor: GieActor = {
  tenantId: 'org_platform',
  userId: 'usr_admin',
  apiKeyId: null,
  authMode: 'admin_key',
  orgRole: 'owner',
  isPlatformAdmin: true,
};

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

function createTestHarness() {
  const db = new DatabaseSync(':memory:');
  const ontStore = new OntologyStore({sqliteDb: db});
  const ontService = new OntologyService(ontStore);
  const entityStore = new EntityStore({sqliteDb: db});
  const entityService = new EntityService({store: entityStore, ontologyService: ontService});
  return {db, ontStore, ontService, entityStore, entityService};
}

test('GIE-03: Migration 014 is strictly additive and does not touch legacy mi_kg_entities or embeddings', () => {
  const migrations = getDefaultPostgresMigrations();
  const m14 = migrations.find((m) => m.version === 14);
  assert.ok(m14, 'Migration 14 must be registered');
  assert.strictEqual(m14.name, '014_gid_entities');

  const ddlOnly = m14.sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.ok(!ddlOnly.includes('mi_kg_entities'), 'Migration 14 DDL must not touch mi_kg_entities');
  assert.ok(!ddlOnly.includes('mi_kg_edges'), 'Migration 14 DDL must not touch mi_kg_edges');
  assert.ok(!ddlOnly.includes('mi_chunk_embeddings'), 'Migration 14 DDL must not touch mi_chunk_embeddings');
  assert.ok(!ddlOnly.toLowerCase().includes('pgvector'), 'Migration 14 must not introduce pgvector');
  assert.ok(!ddlOnly.toLowerCase().includes('alter table'), 'Migration 14 must not alter existing tables');

  const downPath = path.resolve(process.cwd(), 'server/db/migrations/014_gid_entities.down.sql');
  const downSql = fs.readFileSync(downPath, 'utf8');

  // Verify UP -> DOWN -> re-UP idempotency on SQLite
  const db = new DatabaseSync(':memory:');
  db.exec(SQLITE_GIE_ENTITIES_UP_SQL);
  const tablesUp = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'gid_entit%'`)
    .all() as Array<{name: string}>;
  assert.strictEqual(tablesUp.length, 9);

  db.exec(downSql);
  const tablesDown = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'gid_entit%'`)
    .all() as Array<{name: string}>;
  assert.strictEqual(tablesDown.length, 0);

  db.exec(SQLITE_GIE_ENTITIES_UP_SQL);
  const tablesReUp = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'gid_entit%'`)
    .all() as Array<{name: string}>;
  assert.strictEqual(tablesReUp.length, 9);
});

test('GIE-03: Reversible multilingual normalization (EN, FR, AR, KO) and namespace-qualified identifiers', () => {
  const en = normalizeEntityName('Apple Inc.');
  assert.strictEqual(en.original, 'Apple Inc.');
  assert.strictEqual(en.normalized, 'apple');
  assert.ok(en.removedSuffixes.includes('inc'));
  assert.ok(en.steps.length > 0);

  const fr = normalizeEntityName('Société Générale S.A.', 'fr');
  assert.strictEqual(fr.original, 'Société Générale S.A.');
  assert.strictEqual(fr.detectedLanguage, 'fr');
  assert.strictEqual(fr.normalized, 'generale');
  assert.ok(fr.steps.some((s) => s.rule === 'case_and_diacritic_fold'));

  const ar = normalizeEntityName('شَرِكَةُ أرامكو السعودية');
  assert.strictEqual(ar.detectedScript, 'Arab');
  assert.strictEqual(ar.detectedLanguage, 'ar');
  assert.ok(ar.transliteration && ar.transliteration.length > 0);
  assert.ok(ar.removedSuffixes.length > 0);
  assert.ok(transliterateArabic('الجزيرة').length >= 4);

  const ko = normalizeEntityName('삼성전자 주식회사');
  assert.strictEqual(ko.detectedScript, 'Hang');
  assert.strictEqual(ko.detectedLanguage, 'ko');
  assert.ok(ko.transliteration && ko.transliteration.includes('samseong'));
  assert.ok(romanizeHangul('현대자동차').includes('hyeondae'));

  // Namespace-qualified identifiers preserve namespace and normalize canonical form
  assert.deepStrictEqual(normalizeExternalIdentifier('doi', 'https://doi.org/10.1038/NATURE12373'), {
    namespace: 'doi',
    rawValue: 'https://doi.org/10.1038/NATURE12373',
    normalizedValue: '10.1038/nature12373',
  });
  assert.deepStrictEqual(normalizeExternalIdentifier('sec_cik', '320193'), {
    namespace: 'sec_cik',
    rawValue: '320193',
    normalizedValue: '0000320193',
  });
  assert.deepStrictEqual(normalizeExternalIdentifier('github_repo', 'https://github.com/OriginZero/Engine.git'), {
    namespace: 'github_repo',
    rawValue: 'https://github.com/OriginZero/Engine.git',
    normalizedValue: 'originzero/engine',
  });
  assert.deepStrictEqual(normalizeExternalIdentifier('wikidata', 'https://www.wikidata.org/wiki/q312'), {
    namespace: 'wikidata',
    rawValue: 'https://www.wikidata.org/wiki/q312',
    normalizedValue: 'Q312',
  });
  assert.deepStrictEqual(normalizeExternalIdentifier('arxiv', 'arXiv:2401.12345v2'), {
    namespace: 'arxiv',
    rawValue: 'arXiv:2401.12345v2',
    normalizedValue: '2401.12345',
  });
});

test('GIE-03: Ontology-backed entity recognition extracts multilingual mentions with offsets and keeps them unconfirmed', async () => {
  const {entityService} = createTestHarness();
  const sample = [
    'Apple Inc. (CIK: 320193, LEI: HWUPKR0MPOU8FGXBT394) filed Form 10-K with CEO Tim Cook.',
    'Advisory CVE-2024-3094 affects code at https://github.com/tukaani-project/xz and paper doi:10.1038/s41586-024-07487-w (arXiv:2402.09999v1, PMID:38500123).',
    'Société Générale S.A. reviewed EU AI Act compliance.',
    'أعلنت شركة أرامكو السعودية عن نتائجها.',
    '삼성전자 주식회사 반도체 연구.',
  ].join(' ');

  const mentions = await entityService.recognizeMentions(
    {
      sourceDocumentId: 'doc_raw_vault_001',
      blockId: 'blk_01',
      text: sample,
      ontologyId: TECH_DOMAIN_ONTOLOGY_ID,
      persist: true,
    },
    tenantAOwner
  );

  assert.ok(mentions.length >= 10, `Expected >=10 mentions, got ${mentions.length}`);
  // Every mention MUST be unconfirmed and preserve source lineage + ontology version
  for (const m of mentions) {
    assert.strictEqual(m.status, 'unconfirmed');
    assert.strictEqual(m.sourceDocumentId, 'doc_raw_vault_001');
    assert.strictEqual(m.blockId, 'blk_01');
    assert.ok(m.ontologyVersionId.length > 0);
    assert.ok(m.charStart !== null && m.charEnd !== null && m.charEnd > m.charStart);
    assert.strictEqual(sample.slice(m.charStart!, m.charEnd!), m.mentionText);
  }

  assert.ok(mentions.some((m) => m.mentionText.includes('CVE-2024-3094') && m.proposedTypeUri === tech('VulnerabilityCVE')));
  assert.ok(mentions.some((m) => m.extractedIdentifiers.some((id) => id.namespace === 'doi')));
  assert.ok(mentions.some((m) => m.extractedIdentifiers.some((id) => id.namespace === 'arxiv')));
  assert.ok(mentions.some((m) => m.extractedIdentifiers.some((id) => id.namespace === 'pmid')));
  assert.ok(mentions.some((m) => m.extractedIdentifiers.some((id) => id.namespace === 'github_repo')));
  assert.ok(mentions.some((m) => m.script === 'Arab'));
  assert.ok(mentions.some((m) => m.script === 'Hang'));
  assert.ok(mentions.some((m) => m.mentionText.includes('Société Générale')));

  // Verify persisted mentions can be retrieved by document
  const persisted = await entityService.listDocumentMentions('doc_raw_vault_001', tenantAOwner);
  assert.strictEqual(persisted.length, mentions.length);
});

test('GIE-03: Resolution pipeline safety (exact ID, conflicting IDs, homonyms, name-only & embedding-only guards, ontology & graph)', async () => {
  const {entityService} = createTestHarness();

  const appleInc = await entityService.createEntity(
    {
      scope: 'global',
      entityTypeUri: c('Company'),
      canonicalName: 'Apple Inc.',
      description: 'Consumer technology company maker of iPhone, Mac, and iPad led by Tim Cook.',
      aliases: [{text: 'Apple Computer', aliasKind: 'historical'}, {text: 'AAPL', aliasKind: 'brand'}],
      identifiers: [
        {namespace: 'sec_cik', value: '0000320193', isVerified: true, sourceRef: 'sec_edgar'},
        {namespace: 'lei', value: 'HWUPKR0MPOU8FGXBT394', isVerified: true, sourceRef: 'gleif'},
        {namespace: 'wikidata', value: 'Q312', isVerified: true, sourceRef: 'wikidata'},
      ],
      contextProfile: {
        domainKeywords: ['iphone', 'mac', 'ios', 'tim', 'cook', 'cupertino', 'semiconductor', 'app store'],
        countries: ['US'],
        industries: ['technology', 'consumer electronics'],
      },
      knownRelations: [
        {predicateKey: 'MAKES_PRODUCT', targetName: 'iPhone', verified: true},
        {predicateKey: 'LED_BY', targetName: 'Tim Cook', verified: true},
      ],
      embeddingVector: [0.95, 0.25, 0.05, 0.0],
      embeddingModel: 'test-emb',
      embeddingVersion: '1',
    },
    adminActor
  );

  const appleFruit = await entityService.createEntity(
    {
      scope: 'global',
      entityTypeUri: c('Material'),
      canonicalName: 'Apple',
      description: 'Edible fruit grown in orchards harvested for food and cider.',
      contextProfile: {
        domainKeywords: ['fruit', 'orchard', 'harvest', 'cider', 'tree', 'botanical', 'cultivar'],
        industries: ['agriculture', 'food'],
      },
      embeddingVector: [0.05, 0.1, 0.98, 0.1],
      embeddingModel: 'test-emb',
      embeddingVersion: '1',
    },
    adminActor
  );

  // 1. Exact verified identifier -> EXACT_MATCH
  const exactRes = await entityService.resolveEntity(
    {
      name: 'Apple Computer Inc.',
      proposedTypeUri: c('Company'),
      identifiers: [{namespace: 'sec_cik', value: '320193', isVerified: true}],
      contextText: 'Quarterly 10-K filing for iPhone sales.',
      country: 'USA',
    },
    tenantAOwner
  );
  assert.strictEqual(exactRes.decision, 'EXACT_MATCH');
  assert.strictEqual(exactRes.selectedEntityId, appleInc.entityId);
  assert.strictEqual(exactRes.signals?.probabilityCalibrated, false);
  assert.ok(exactRes.explanation.some((e) => e.includes('sec_cik:0000320193')));

  // 2. Conflicting namespace-qualified identifier -> CONFLICTING_IDENTIFIERS (NEVER auto-merge!)
  const conflictRes = await entityService.resolveEntity(
    {
      name: 'Apple Inc.',
      proposedTypeUri: c('Company'),
      identifiers: [{namespace: 'sec_cik', value: '0000999999', isVerified: true}],
      contextText: 'Apple Inc. filing',
    },
    tenantAOwner
  );
  assert.strictEqual(conflictRes.decision, 'CONFLICTING_IDENTIFIERS');
  assert.ok(conflictRes.signals?.conflictingIdNamespaces.includes('sec_cik'));

  // 3. Homonym disambiguation via context + ontology type
  const appleTechCtx = await entityService.resolveEntity(
    {
      name: 'Apple',
      proposedTypeUri: c('Company'),
      contextText: 'Apple announced a new iPhone release with CEO Tim Cook in Cupertino.',
      relationHints: [{predicateKey: 'MAKES_PRODUCT', targetName: 'iPhone', verified: true}],
    },
    tenantAOwner
  );
  assert.strictEqual(appleTechCtx.decision, 'HIGH_CONFIDENCE_MATCH');
  assert.strictEqual(appleTechCtx.selectedEntityId, appleInc.entityId);

  const appleFruitCtx = await entityService.resolveEntity(
    {
      name: 'Apple',
      proposedTypeUri: c('Material'),
      contextText: 'The apple fruit harvest at the orchard produced sweet cider this autumn.',
    },
    tenantAOwner
  );
  assert.strictEqual(appleFruitCtx.decision, 'HIGH_CONFIDENCE_MATCH');
  assert.strictEqual(appleFruitCtx.selectedEntityId, appleFruit.entityId);

  // 4. Name-only match without corroboration -> HUMAN_REVIEW_REQUIRED (never auto-merged!)
  const nameOnlyRes = await entityService.resolveEntity(
    {
      name: 'Apple',
      proposedTypeUri: c('Company'),
    },
    tenantAOwner
  );
  assert.ok(
    nameOnlyRes.decision === 'HUMAN_REVIEW_REQUIRED' || nameOnlyRes.decision === 'AMBIGUOUS',
    `Expected name-only guard, got ${nameOnlyRes.decision}`
  );

  // 5. Embedding-only match without name/context/id corroboration -> blocked from auto-merge
  const embOnlyRes = await entityService.resolveEntity(
    {
      name: 'Mystery Fruit Entity',
      proposedTypeUri: c('Company'),
      embeddingVector: [0.95, 0.25, 0.05, 0.0],
      embeddingModel: 'test-emb',
      embeddingVersion: '1',
    },
    tenantAOwner
  );
  assert.notStrictEqual(embOnlyRes.decision, 'EXACT_MATCH');
  assert.notStrictEqual(embOnlyRes.decision, 'HIGH_CONFIDENCE_MATCH');

  // 6. Ontology incompatibility blocks merging Person into Company even with same name
  const incompatibleRes = await entityService.resolveEntity(
    {
      name: 'Apple Inc.',
      proposedTypeUri: c('Person'),
      contextText: 'iPhone Tim Cook',
    },
    tenantAOwner
  );
  assert.notStrictEqual(incompatibleRes.decision, 'EXACT_MATCH');
  assert.notStrictEqual(incompatibleRes.decision, 'HIGH_CONFIDENCE_MATCH');

  // Verify conflicting/ambiguous resolutions automatically created human review queue items
  const reviews = await entityService.listReviews(tenantAOwner, 'pending');
  assert.ok(reviews.length >= 2);
  assert.ok(reviews.some((r) => r.reviewKind === 'identifier_conflict'));
});

test('GIE-03: Controlled merge, reverse merge, and entity split preserve non-destructive identity history', async () => {
  const {entityService} = createTestHarness();

  const survivor = await entityService.createEntity(
    {
      entityTypeUri: c('Company'),
      canonicalName: 'Toyota Motor Corporation',
      aliases: [{text: 'Toyota', aliasKind: 'brand'}],
      identifiers: [{namespace: 'lei', value: '5493006MHB84DD0ZWV18', isVerified: true}],
      contextProfile: {countries: ['JP'], domainKeywords: ['automotive', 'hybrid', 'vehicles']},
    },
    tenantAOwner
  );

  const absorbed = await entityService.createEntity(
    {
      entityTypeUri: c('Company'),
      canonicalName: 'Toyota Motor Co.',
      aliases: [{text: 'トヨタ自動車', aliasKind: 'localized', language: 'ja'}],
      identifiers: [{namespace: 'wikidata', value: 'Q53268', isVerified: true}],
      contextProfile: {countries: ['JP'], domainKeywords: ['manufacturing', 'corolla']},
      knownRelations: [{predicateKey: 'MAKES_PRODUCT', targetName: 'Corolla', verified: true}],
    },
    tenantAOwner
  );

  // Viewer role cannot merge
  await assert.rejects(
    () =>
      entityService.mergeEntities(
        {survivingEntityId: survivor.entityId, absorbedEntityId: absorbed.entityId, reason: 'Unauthorized attempt'},
        tenantAViewer
      ),
    (err: any) => err.statusCode === 403 && err.code === 'INSUFFICIENT_ROLE'
  );

  // Admin performs governed merge
  const mergeEvt = await entityService.mergeEntities(
    {
      survivingEntityId: survivor.entityId,
      absorbedEntityId: absorbed.entityId,
      reason: 'Confirmed same Japanese automaker via GLEIF LEI and Wikidata QID review.',
    },
    tenantAOwner
  );
  assert.strictEqual(mergeEvt.status, 'active');

  // Absorbed entity is NOT deleted — status is merged with pointer to survivor
  const absorbedAfter = await entityService.getEntityProfile(absorbed.entityId, tenantAOwner);
  assert.strictEqual(absorbedAfter.status, 'merged');
  assert.strictEqual(absorbedAfter.mergedIntoEntityId, survivor.entityId);
  assert.ok(absorbedAfter.identifiers.some((i) => i.namespace === 'wikidata'));

  // Survivor now holds absorbed entity's aliases, identifiers, and relations
  const survivorAfter = await entityService.getEntityProfile(survivor.entityId, tenantAOwner);
  assert.ok(survivorAfter.identifiers.some((i) => i.namespace === 'wikidata' && i.normalizedValue === 'Q53268'));
  assert.ok(survivorAfter.aliases.some((a) => a.aliasText === 'Toyota Motor Co.'));
  assert.ok(survivorAfter.knownRelations.some((r) => r.targetName === 'Corolla'));

  // Reverse the merge safely
  const reversed = await entityService.reverseMerge(
    mergeEvt.mergeId,
    'Reversal test: verifying non-destructive unmerge restores both records cleanly.',
    tenantAOwner
  );
  assert.strictEqual(reversed.mergeEvent.status, 'reversed');

  const absorbedRestored = await entityService.getEntityProfile(absorbed.entityId, tenantAOwner);
  assert.strictEqual(absorbedRestored.status, 'active');
  assert.strictEqual(absorbedRestored.mergedIntoEntityId, null);

  const survivorRestored = await entityService.getEntityProfile(survivor.entityId, tenantAOwner);
  assert.ok(!survivorRestored.identifiers.some((i) => i.namespace === 'wikidata'));

  // Split an alias & identifier off into a fresh entity
  const extraAlias = await entityService.addAlias(
    survivor.entityId,
    {aliasText: 'Lexus Division', aliasKind: 'brand'},
    tenantAOwner
  );
  const splitRes = await entityService.splitEntity(
    survivor.entityId,
    {
      newCanonicalName: 'Lexus',
      moveAliasIds: [extraAlias.aliasId],
      reason: 'Separate luxury vehicle brand into its own canonical entity.',
    },
    tenantAOwner
  );
  assert.strictEqual(splitRes.newEntity.canonicalName, 'Lexus');
  assert.ok(splitRes.newEntity.aliases.some((a) => a.aliasText === 'Lexus Division'));

  const history = await entityService.getIdentityHistory(survivor.entityId, tenantAOwner);
  assert.ok(history.some((h) => h.eventType === 'entity.merged_in'));
  assert.ok(history.some((h) => h.eventType === 'entity.merge_reversed_detached'));
  assert.ok(history.some((h) => h.eventType === 'entity.split_source'));
});

test('GIE-03: Strict tenant isolation & feature-flagged HTTP API endpoints', async () => {
  const {ontService, entityService} = createTestHarness();

  const privateA = await entityService.createEntity(
    {
      scope: 'tenant',
      entityTypeUri: c('Company'),
      canonicalName: 'Project Falcon Stealth Corp',
      aliases: [{text: 'SecretCodename99', aliasKind: 'alternative'}],
      identifiers: [{namespace: 'internal_erp', value: 'ERP-7788', isVerified: true}],
      contextProfile: {domainKeywords: ['falcon', 'stealth'], countries: ['US']},
    },
    tenantAOwner
  );

  // Tenant B cannot read, resolve, or merge Tenant A's private entity
  await assert.rejects(
    () => entityService.getEntityProfile(privateA.entityId, tenantBOwner),
    (err: any) => err.statusCode === 404
  );
  const tenantBSearch = await entityService.resolveEntity(
    {
      name: 'SecretCodename99',
      identifiers: [{namespace: 'internal_erp', value: 'ERP-7788', isVerified: true}],
      contextText: 'falcon stealth',
    },
    tenantBOwner
  );
  assert.strictEqual(tenantBSearch.decision, 'NO_MATCH');

  const tenantBEntity = await entityService.createEntity(
    {scope: 'tenant', entityTypeUri: c('Company'), canonicalName: 'Beta Corp'},
    tenantBOwner
  );
  await assert.rejects(
    () =>
      entityService.mergeEntities(
        {survivingEntityId: tenantBEntity.entityId, absorbedEntityId: privateA.entityId, reason: 'Cross-tenant attempt'},
        adminActor
      ),
    (err: any) => err.statusCode === 403 && err.code === 'CROSS_TENANT_MERGE_FORBIDDEN'
  );

  // HTTP router test: feature flag OFF returns 503 GIE_DISABLED
  const appOff = express();
  appOff.use(express.json());
  appOff.use((req, _res, next) => {
    (req as any).tenant = {tenantId: 'org_alpha', orgId: 'org_alpha', userId: 'usr_1', authMode: 'customer_session', orgRole: 'owner'};
    next();
  });
  appOff.use('/api/v1/gie', createGieRouter(ontService, {entityService, featureEnabledOverride: () => false}));
  const srvOff = appOff.listen(0);
  const addrOff = srvOff.address() as any;
  try {
    const r = await fetch(`http://127.0.0.1:${addrOff.port}/api/v1/gie/entities`);
    assert.strictEqual(r.status, 503);
    const body = (await r.json()) as any;
    assert.strictEqual(body.code, 'GIE_DISABLED');
  } finally {
    srvOff.close();
  }

  // HTTP router test: feature flag ON serves GIE-03 endpoints
  const appOn = express();
  appOn.use(express.json());
  appOn.use((req, _res, next) => {
    (req as any).tenant = {tenantId: 'org_alpha', orgId: 'org_alpha', userId: 'usr_alpha_owner', authMode: 'customer_session', orgRole: 'owner'};
    next();
  });
  appOn.use('/api/v1/gie', createGieRouter(ontService, {entityService, featureEnabledOverride: () => true}));
  const srvOn = appOn.listen(0);
  const addrOn = srvOn.address() as any;
  try {
    const statusRes = await fetch(`http://127.0.0.1:${addrOn.port}/api/v1/gie/status`);
    assert.strictEqual(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.ok(
      statusJson.phase === 'GIE-03' ||
        statusJson.phase === 'GIE-04' ||
        statusJson.phase === 'GIE-05' ||
        statusJson.phase === 'GIE-06' ||
        statusJson.phase === 'GIE-07',
      `Unexpected phase: ${statusJson.phase}`
    );

    const normRes = await fetch(`http://127.0.0.1:${addrOn.port}/api/v1/gie/entities/normalize`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({name: 'Société Exemple S.A.S.', language: 'fr'}),
    });
    assert.strictEqual(normRes.status, 200);
    const normJson = (await normRes.json()) as any;
    assert.strictEqual(normJson.normalized.normalized, 'exemple');

    const listRes = await fetch(`http://127.0.0.1:${addrOn.port}/api/v1/gie/entities`);
    assert.strictEqual(listRes.status, 200);
    const listJson = (await listRes.json()) as any;
    assert.ok(listJson.entities.some((e: any) => e.entityId === privateA.entityId));
  } finally {
    srvOn.close();
  }
});

test('GIE-03: Evaluation dataset benchmark (Precision, Recall, F1, False Merge Rate, Latency, Throughput, Memory)', async () => {
  const {entityService} = createTestHarness();
  const memBefore = process.memoryUsage().heapUsed;

  // Seed representative knowledge base covering global companies, homonyms,
  // subsidiaries, historical names, Arabic/French/Korean entities, software, and research.
  const seed = async (cfg: Parameters<EntityService['createEntity']>[0], actor: GieActor = adminActor) =>
    entityService.createEntity(cfg, actor);

  const eApple = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Apple Inc.',
    aliases: [{text: 'Apple Computer', aliasKind: 'historical'}],
    identifiers: [{namespace: 'sec_cik', value: '0000320193', isVerified: true}, {namespace: 'lei', value: 'HWUPKR0MPOU8FGXBT394', isVerified: true}],
    contextProfile: {domainKeywords: ['iphone', 'mac', 'tim', 'cook', 'cupertino', 'hardware', 'ios'], countries: ['US']},
    knownRelations: [{predicateKey: 'MAKES_PRODUCT', targetName: 'iPhone', verified: true}],
  });
  const eAppleFruit = await seed({
    scope: 'global',
    entityTypeUri: c('Material'),
    canonicalName: 'Apple',
    contextProfile: {domainKeywords: ['fruit', 'orchard', 'harvest', 'tree', 'botanical', 'cider']},
  });
  const eJaguarCars = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Jaguar Land Rover Limited',
    aliases: [{text: 'Jaguar', aliasKind: 'brand'}, {text: 'Jaguar Cars', aliasKind: 'historical'}],
    identifiers: [{namespace: 'lei', value: '213800WSGIIZCXF1P572', isVerified: true}],
    contextProfile: {domainKeywords: ['automotive', 'vehicle', 'car', 'ev', 'suv', 'motors'], countries: ['GB']},
  });
  const eJaguarAnimal = await seed({
    scope: 'global',
    entityTypeUri: c('Concept'),
    canonicalName: 'Jaguar',
    contextProfile: {domainKeywords: ['wildlife', 'habitat', 'panthera', 'rainforest', 'feline', 'species']},
  });
  const eAlphabet = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Alphabet Inc.',
    identifiers: [{namespace: 'sec_cik', value: '0001652044', isVerified: true}],
    contextProfile: {domainKeywords: ['google', 'search', 'cloud', 'parent', 'mountain', 'view'], countries: ['US']},
  });
  const eGoogle = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Google LLC',
    contextProfile: {domainKeywords: ['search', 'android', 'cloud', 'subsidiary', 'youtube'], countries: ['US']},
    knownRelations: [{predicateKey: 'SUBSIDIARY_OF', targetEntityId: eAlphabet.entityId, targetName: 'Alphabet Inc.', verified: true}],
  });
  const eMeta = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Meta Platforms Inc.',
    aliases: [{text: 'Facebook', aliasKind: 'historical'}, {text: 'Facebook Inc.', aliasKind: 'historical'}],
    identifiers: [{namespace: 'sec_cik', value: '0001326801', isVerified: true}],
    contextProfile: {domainKeywords: ['social', 'instagram', 'whatsapp', 'llama', 'menlo', 'park'], countries: ['US']},
  });
  const eAramco = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Saudi Aramco',
    aliases: [
      {text: 'أرامكو السعودية', aliasKind: 'localized', language: 'ar'},
      {text: 'Saudi Arabian Oil Company', aliasKind: 'legal_name'},
    ],
    identifiers: [{namespace: 'isin', value: 'SA14TG012N13', isVerified: true}],
    contextProfile: {domainKeywords: ['oil', 'energy', 'petroleum', 'dhahran', 'refining'], countries: ['SA']},
  });
  const eSamsung = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'Samsung Electronics Co., Ltd.',
    aliases: [
      {text: '삼성전자', aliasKind: 'localized', language: 'ko'},
      {text: 'Samseong Jeonja', aliasKind: 'transliteration', language: 'ko'},
    ],
    identifiers: [{namespace: 'isin', value: 'KR7005930003', isVerified: true}],
    contextProfile: {domainKeywords: ['semiconductor', 'dram', 'galaxy', 'suwon', 'foundry'], countries: ['KR']},
  });
  const eTotal = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'TotalEnergies SE',
    aliases: [{text: 'Total S.A.', aliasKind: 'historical', language: 'fr'}],
    identifiers: [{namespace: 'isin', value: 'FR0000120271', isVerified: true}],
    contextProfile: {domainKeywords: ['energy', 'lng', 'renewables', 'paris', 'france'], countries: ['FR']},
  });
  const eIbm = await seed({
    scope: 'global',
    entityTypeUri: c('Company'),
    canonicalName: 'International Business Machines Corporation',
    aliases: [{text: 'IBM', aliasKind: 'acronym'}],
    identifiers: [{namespace: 'sec_cik', value: '0000051143', isVerified: true}],
    contextProfile: {domainKeywords: ['mainframe', 'watson', 'quantum', 'armonk', 'enterprise'], countries: ['US']},
  });
  const ePrivateAlpha = await seed(
    {
      scope: 'tenant',
      entityTypeUri: c('Company'),
      canonicalName: 'Confidential Alpha Biotech',
      contextProfile: {domainKeywords: ['mrna', 'oncology', 'stealth'], countries: ['CH']},
    },
    tenantAOwner
  );

  // Add 80 background distractor entities to exercise blocking retrieval
  for (let i = 0; i < 80; i++) {
    await seed({
      scope: 'global',
      entityTypeUri: c('Company'),
      canonicalName: `Nordic Industrial Holdings ${i} AB`,
      contextProfile: {domainKeywords: ['industrial', 'logistics'], countries: ['SE']},
    });
  }

  // Labelled evaluation cases (expectedEntityId = null means MUST NOT auto-match)
  const cases: Array<{
    label: string;
    actor: GieActor;
    query: Parameters<EntityService['resolveEntity']>[0];
    expectedEntityId: string | null;
  }> = [
    {label: 'synonym+id apple', actor: tenantAOwner, query: {name: 'Apple Computer Inc.', proposedTypeUri: c('Company'), identifiers: [{namespace: 'sec_cik', value: '320193', isVerified: true}], contextText: 'iPhone sales'}, expectedEntityId: eApple.entityId},
    {label: 'homonym apple tech', actor: tenantAOwner, query: {name: 'Apple', proposedTypeUri: c('Company'), contextText: 'iPhone Tim Cook Cupertino ios'}, expectedEntityId: eApple.entityId},
    {label: 'homonym apple fruit', actor: tenantAOwner, query: {name: 'Apple', proposedTypeUri: c('Material'), contextText: 'orchard fruit harvest cider'}, expectedEntityId: eAppleFruit.entityId},
    {label: 'homonym jaguar car', actor: tenantAOwner, query: {name: 'Jaguar', proposedTypeUri: c('Company'), contextText: 'automotive ev suv vehicle', country: 'UK'}, expectedEntityId: eJaguarCars.entityId},
    {label: 'homonym jaguar animal', actor: tenantAOwner, query: {name: 'Jaguar', proposedTypeUri: c('Concept'), contextText: 'wildlife rainforest habitat panthera'}, expectedEntityId: eJaguarAnimal.entityId},
    {label: 'historical facebook->meta', actor: tenantAOwner, query: {name: 'Facebook Inc.', proposedTypeUri: c('Company'), contextText: 'social whatsapp instagram', country: 'US'}, expectedEntityId: eMeta.entityId},
    {label: 'acronym IBM', actor: tenantAOwner, query: {name: 'IBM', proposedTypeUri: c('Company'), contextText: 'quantum mainframe watson', country: 'US'}, expectedEntityId: eIbm.entityId},
    {label: 'subsidiary google!=alphabet', actor: tenantAOwner, query: {name: 'Google LLC', proposedTypeUri: c('Company'), contextText: 'android youtube search', country: 'US'}, expectedEntityId: eGoogle.entityId},
    {label: 'arabic aramco native+ctx', actor: tenantAOwner, query: {name: 'شركة أرامكو السعودية', proposedTypeUri: c('Company'), contextText: 'oil energy petroleum', country: 'SA'}, expectedEntityId: eAramco.entityId},
    {label: 'arabic aramco id', actor: tenantAOwner, query: {name: 'Saudi Arabian Oil Co.', proposedTypeUri: c('Company'), identifiers: [{namespace: 'isin', value: 'SA14TG012N13', isVerified: true}]}, expectedEntityId: eAramco.entityId},
    {label: 'korean samsung native+ctx', actor: tenantAOwner, query: {name: '삼성전자 주식회사', proposedTypeUri: c('Company'), contextText: 'semiconductor dram galaxy', country: 'KR'}, expectedEntityId: eSamsung.entityId},
    {label: 'korean samsung romanized+ctx', actor: tenantAOwner, query: {name: 'Samseong Jeonja', proposedTypeUri: c('Company'), contextText: 'semiconductor foundry', country: 'KR'}, expectedEntityId: eSamsung.entityId},
    {label: 'french historical total', actor: tenantAOwner, query: {name: 'Total S.A.', proposedTypeUri: c('Company'), contextText: 'energy lng paris', country: 'FR'}, expectedEntityId: eTotal.entityId},
    {label: 'duplicate record exact lei', actor: tenantAOwner, query: {name: 'Jaguar Land Rover Ltd', proposedTypeUri: c('Company'), identifiers: [{namespace: 'lei', value: '213800WSGIIZCXF1P572', isVerified: true}]}, expectedEntityId: eJaguarCars.entityId},
    // Negative / trap cases: MUST NOT auto-match (EXACT_MATCH or HIGH_CONFIDENCE_MATCH)
    {label: 'conflicting cik apple', actor: tenantAOwner, query: {name: 'Apple Inc.', proposedTypeUri: c('Company'), identifiers: [{namespace: 'sec_cik', value: '0000111222', isVerified: true}]}, expectedEntityId: null},
    {label: 'name-only ambiguous apple', actor: tenantAOwner, query: {name: 'Apple', proposedTypeUri: c('Company')}, expectedEntityId: null},
    {label: 'wrong ontology type meta person', actor: tenantAOwner, query: {name: 'Meta Platforms Inc.', proposedTypeUri: c('Person'), contextText: 'instagram whatsapp'}, expectedEntityId: null},
    {label: 'subsidiary trap google as alphabet', actor: tenantAOwner, query: {name: 'Google Cloud Division', proposedTypeUri: c('Company'), identifiers: [{namespace: 'sec_cik', value: '0009990001', isVerified: true}]}, expectedEntityId: null},
    {label: 'private tenant isolation check', actor: tenantBOwner, query: {name: 'Confidential Alpha Biotech', proposedTypeUri: c('Company'), contextText: 'mrna oncology', country: 'CH'}, expectedEntityId: null},
    {label: 'unknown brand-new entity', actor: tenantAOwner, query: {name: 'Zorblax Orbital Dynamics LLC', proposedTypeUri: c('Company'), contextText: 'propulsion satellites'}, expectedEntityId: null},
    {label: 'arabic translit alone (uncorroborated)', actor: tenantAOwner, query: {name: 'Al Jazeera Media', proposedTypeUri: c('Company')}, expectedEntityId: null},
    {label: 'conflicting country samsung', actor: tenantAOwner, query: {name: 'Samsung Electronics', proposedTypeUri: c('Company'), country: 'BR', contextText: 'shoes retail'}, expectedEntityId: null},
  ];

  // Keep reference so TypeScript doesn't warn on unused
  assert.ok(ePrivateAlpha.entityId.length > 0);
  assert.ok(eAlphabet.entityId.length > 0);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const retrievalLatencies: number[] = [];
  const totalLatencies: number[] = [];
  const tStart = performance.now();

  for (const tc of cases) {
    const res = await entityService.resolveEntity({...tc.query, ontologyId: CORE_ONTOLOGY_ID, persist: false}, tc.actor);
    retrievalLatencies.push(res.candidateRetrievalMs);
    totalLatencies.push(res.latencyMs);

    const isAutoMatch = res.decision === 'EXACT_MATCH' || res.decision === 'HIGH_CONFIDENCE_MATCH';
    if (tc.expectedEntityId !== null) {
      if (isAutoMatch && res.selectedEntityId === tc.expectedEntityId) {
        tp++;
      } else if (isAutoMatch && res.selectedEntityId !== tc.expectedEntityId) {
        fp++;
      } else {
        fn++;
      }
    } else {
      if (isAutoMatch) {
        fp++;
      } else {
        tn++;
      }
    }
  }

  const totalElapsedMs = performance.now() - tStart;
  const memAfter = process.memoryUsage().heapUsed;
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const falseMergeRate = fp / Math.max(1, fp + tn);
  const falseNonMatchRate = fn / Math.max(1, tp + fn);
  const avgRetrievalMs = retrievalLatencies.reduce((a, b) => a + b, 0) / retrievalLatencies.length;
  const avgTotalMs = totalLatencies.reduce((a, b) => a + b, 0) / totalLatencies.length;
  const throughputPerSec = (cases.length / Math.max(0.001, totalElapsedMs)) * 1000;
  const heapDeltaKb = (memAfter - memBefore) / 1024;

  console.log(
    JSON.stringify({
      benchmark: 'GIE-03-eval-v1',
      totalCases: cases.length,
      tp,
      fp,
      fn,
      tn,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      falseMergeRate: Number(falseMergeRate.toFixed(4)),
      falseNonMatchRate: Number(falseNonMatchRate.toFixed(4)),
      avgRetrievalLatencyMs: Number(avgRetrievalMs.toFixed(3)),
      avgResolutionLatencyMs: Number(avgTotalMs.toFixed(3)),
      throughputResolutionsPerSec: Number(throughputPerSec.toFixed(1)),
      heapDeltaKb: Number(heapDeltaKb.toFixed(1)),
    })
  );

  // Strict precision-first acceptance bars
  assert.strictEqual(fp, 0, `Expected 0 false merges, got ${fp}`);
  assert.ok(precision >= 0.99, `Expected precision >= 0.99, got ${precision}`);
  assert.ok(recall >= 0.85, `Expected recall >= 0.85, got ${recall}`);
  assert.ok(f1 >= 0.90, `Expected F1 >= 0.90, got ${f1}`);
});
