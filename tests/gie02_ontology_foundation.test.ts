import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';
import {
  CORE_NAMESPACE_URI,
  CORE_ONTOLOGY_ID,
  FINANCE_DOMAIN_ONTOLOGY_ID,
  FINANCE_NAMESPACE_URI,
  OntologyService,
  OntologyStore,
  TECH_DOMAIN_ONTOLOGY_ID,
  TECH_NAMESPACE_URI,
  createGieRouter,
  isGieEnabled,
  validateOntologyDefinition,
  type GieActor,
  type OntologyDefinition,
} from '../server/global-intelligence/index.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';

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

const tenantBOwner: GieActor = {
  tenantId: 'org_beta',
  userId: 'usr_beta_owner',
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

function createTestService() {
  const db = new DatabaseSync(':memory:');
  const store = new OntologyStore({sqliteDb: db});
  const service = new OntologyService(store);
  return {db, store, service};
}

test('GIE-02: Feature flag defaults to disabled and blocks routes when off', async () => {
  assert.strictEqual(isGieEnabled({} as NodeJS.ProcessEnv), false);
  assert.strictEqual(isGieEnabled({ORIGINZERO_GIE_ENABLED: 'false'} as NodeJS.ProcessEnv), false);
  assert.strictEqual(isGieEnabled({ORIGINZERO_GIE_ENABLED: 'true'} as NodeJS.ProcessEnv), true);

  const {service} = createTestService();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).tenant = {
      tenantId: 'org_alpha',
      orgId: 'org_alpha',
      userId: 'usr_1',
      authMode: 'customer_session',
      orgRole: 'owner',
    };
    next();
  });
  app.use('/api/v1/gie', createGieRouter(service, {featureEnabledOverride: () => false}));

  const server = app.listen(0);
  const port = (server.address() as {port: number}).port;
  try {
    const statusRes = await fetch(`http://127.0.0.1:${port}/api/v1/gie/status`);
    assert.strictEqual(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as {enabled: boolean; phase: string};
    assert.strictEqual(statusBody.enabled, false);
    assert.ok(
      statusBody.phase === 'GIE-02' ||
        statusBody.phase === 'GIE-03' ||
        statusBody.phase === 'GIE-04' ||
        statusBody.phase === 'GIE-05' ||
        statusBody.phase === 'GIE-06' ||
        statusBody.phase === 'GIE-07',
      `Unexpected phase: ${statusBody.phase}`
    );

    const ontRes = await fetch(`http://127.0.0.1:${port}/api/v1/gie/ontologies`);
    assert.strictEqual(ontRes.status, 503);
    const errBody = (await ontRes.json()) as {code: string};
    assert.strictEqual(errBody.code, 'GIE_DISABLED');
  } finally {
    server.close();
  }
});

test('GIE-02: Canonical seed ontologies (L1 core + L2 technology & finance) and source policies', async () => {
  const {service} = createTestService();
  const list = await service.listOntologies(tenantAOwner);
  const ids = list.map((o) => o.ontologyId).sort();
  assert.deepStrictEqual(ids, [CORE_ONTOLOGY_ID, FINANCE_DOMAIN_ONTOLOGY_ID, TECH_DOMAIN_ONTOLOGY_ID]);

  const tech = await service.getOntologyWithActiveVersion(TECH_DOMAIN_ONTOLOGY_ID, tenantAOwner);
  assert.strictEqual(tech.ontology.level, 'domain');
  assert.strictEqual(tech.activeVersion?.semver, '1.0.0');
  assert.strictEqual(tech.inheritedOntologies[0]?.ontologyId, CORE_ONTOLOGY_ID);

  // Epistemic separation in core.v1
  const core = await service.getOntologyWithActiveVersion(CORE_ONTOLOGY_ID, tenantAOwner);
  const claim = core.activeVersion?.definition.types.find((t) => t.typeKey === 'Claim');
  const company = core.activeVersion?.definition.types.find((t) => t.typeKey === 'Company');
  assert.strictEqual(claim?.category, 'epistemic_meta');
  assert.strictEqual(company?.category, 'domain_entity');
  assert.strictEqual(company?.parentTypeUri, `${CORE_NAMESPACE_URI}Organization`);

  const policies = await service.listSourcePolicies(tenantAOwner);
  assert.ok(policies.length >= 6);
  assert.ok(policies.some((p) => p.sourceKey === 'sec_edgar' && p.commercialReuseAllowed));
  assert.ok(policies.some((p) => p.sourceKey === 'openalex' && p.licenceId === 'CC0-1.0'));
});

test('GIE-02: Strict namespace, inheritance cycle, and epistemic separation validation', async () => {
  const {service} = createTestService();
  const coreChain = await service.getOntologyWithActiveVersion(CORE_ONTOLOGY_ID, adminActor);
  const coreTypes = new Map(coreChain.activeVersion!.definition.types.map((t) => [t.uri, t]));
  const corePreds = new Map(coreChain.activeVersion!.definition.predicates.map((p) => [p.uri, p]));

  // 1. Missing parent anchor in L3
  const orphanDef: OntologyDefinition = {
    namespaceUri: 'urn:oz:tenant:org_alpha:ontology:custom:v1#',
    types: [
      {
        typeKey: 'OrphanThing',
        uri: 'urn:oz:tenant:org_alpha:ontology:custom:v1#OrphanThing',
        category: 'domain_entity',
        parentTypeUri: null,
        label: 'Orphan Thing',
        description: 'Missing L1 anchor',
        properties: [],
      },
    ],
    predicates: [],
  };
  const orphanRes = validateOntologyDefinition({
    level: 'customer',
    tenantScope: 'tenant:org_alpha',
    domainKey: null,
    definition: orphanDef,
    parentTypesByUri: coreTypes,
    parentPredicatesByUri: corePreds,
  });
  assert.strictEqual(orphanRes.valid, false);
  assert.ok(orphanRes.issues.some((i) => i.code === 'MISSING_PARENT_ANCHOR'));

  // 2. Inheritance cycle
  const ns = 'urn:oz:tenant:org_alpha:ontology:cycle:v1#';
  const cycleRes = validateOntologyDefinition({
    level: 'customer',
    tenantScope: 'tenant:org_alpha',
    domainKey: null,
    definition: {
      namespaceUri: ns,
      types: [
        {typeKey: 'Alpha', uri: `${ns}Alpha`, category: 'domain_entity', parentTypeUri: `${ns}Beta`, label: 'A', description: '', properties: []},
        {typeKey: 'Beta', uri: `${ns}Beta`, category: 'domain_entity', parentTypeUri: `${ns}Alpha`, label: 'B', description: '', properties: []},
      ],
      predicates: [],
    },
    parentTypesByUri: coreTypes,
    parentPredicatesByUri: corePreds,
  });
  assert.strictEqual(cycleRes.valid, false);
  assert.ok(cycleRes.issues.some((i) => i.code === 'INHERITANCE_CYCLE'));

  // 3. Epistemic predicate targeting domain entity must fail
  const badEpistemicRes = validateOntologyDefinition({
    level: 'customer',
    tenantScope: 'tenant:org_alpha',
    domainKey: null,
    definition: {
      namespaceUri: ns,
      types: [],
      predicates: [
        {
          predicateKey: 'BAD_SUPPORTS',
          uri: `${ns}BAD_SUPPORTS`,
          predicateKind: 'epistemic',
          domainUris: [`${CORE_NAMESPACE_URI}Company`],
          rangeUris: [`${CORE_NAMESPACE_URI}Company`],
          cardinality: 'many_to_many',
          isTemporal: true,
          requiresVerifiedForAuto: false,
          label: 'bad supports',
          description: 'Invalid domain/range for epistemic predicate',
        },
      ],
    },
    parentTypesByUri: coreTypes,
    parentPredicatesByUri: corePreds,
  });
  assert.strictEqual(badEpistemicRes.valid, false);
  assert.ok(badEpistemicRes.issues.some((i) => i.code === 'EPISTEMIC_DOMAIN_VIOLATION'));
  assert.ok(badEpistemicRes.issues.some((i) => i.code === 'EPISTEMIC_RANGE_VIOLATION'));
});

test('GIE-02: L3 tenant isolation, canonical protection, versioning, immutability & rollback', async () => {
  const {service} = createTestService();

  // Tenant A cannot mutate canonical L1/L2 ontologies
  await assert.rejects(
    () =>
      service.createDraftVersion(
        CORE_ONTOLOGY_ID,
        {semver: '1.1.0', definition: {namespaceUri: CORE_NAMESPACE_URI, types: [], predicates: []}, releaseNotes: 'unauthorized'},
        tenantAOwner
      ),
    {code: 'CANONICAL_ONTOLOGY_PROTECTED'}
  );

  // Automatic unverified modifications to canonical ontologies blocked even for admins
  await assert.rejects(
    () =>
      service.createDraftVersion(
        TECH_DOMAIN_ONTOLOGY_ID,
        {
          semver: '1.1.0',
          definition: {namespaceUri: TECH_NAMESPACE_URI, types: [], predicates: []},
          releaseNotes: 'auto change',
          automatedProposal: true,
        },
        adminActor
      ),
    {code: 'AUTO_MUTATION_FORBIDDEN'}
  );

  // Viewer cannot create L3 ontology
  await assert.rejects(
    () =>
      service.createOntology(
        {
          ontologyId: 'cust.alpha.ops',
          level: 'customer',
          namespaceUri: 'urn:oz:tenant:org_alpha:ontology:ops:v1#',
          displayName: 'Alpha Ops',
        },
        tenantAViewer
      ),
    {code: 'INSUFFICIENT_ROLE'}
  );

  // Tenant A cannot spoof Tenant B's namespace
  await assert.rejects(
    () =>
      service.createOntology(
        {
          ontologyId: 'cust.spoof',
          level: 'customer',
          namespaceUri: 'urn:oz:tenant:org_beta:ontology:spoof:v1#',
          displayName: 'Spoof',
        },
        tenantAOwner
      ),
    {code: 'NAMESPACE_VIOLATION'}
  );

  // Create valid L3 customer ontology for Tenant A inheriting from Finance L2
  const custNs = 'urn:oz:tenant:org_alpha:ontology:portfolio:v1#';
  const ont = await service.createOntology(
    {
      ontologyId: 'cust.alpha.portfolio',
      level: 'customer',
      namespaceUri: custNs,
      parentOntologyId: FINANCE_DOMAIN_ONTOLOGY_ID,
      displayName: 'Alpha Portfolio Ontology',
    },
    tenantAOwner
  );
  assert.strictEqual(ont.tenantScope, 'tenant:org_alpha');

  // Tenant B cannot see or inherit Tenant A's L3 ontology
  await assert.rejects(
    () => service.getOntologyWithActiveVersion('cust.alpha.portfolio', tenantBOwner),
    {code: 'ONTOLOGY_NOT_FOUND'}
  );
  await assert.rejects(
    () =>
      service.createOntology(
        {
          ontologyId: 'cust.beta.steal',
          level: 'customer',
          namespaceUri: 'urn:oz:tenant:org_beta:ontology:steal:v1#',
          parentOntologyId: 'cust.alpha.portfolio',
          displayName: 'Steal',
        },
        tenantBOwner
      ),
    {code: 'CROSS_TENANT_INHERITANCE_FORBIDDEN'}
  );

  // Draft v1.0.0 -> Publish
  const defV1: OntologyDefinition = {
    namespaceUri: custNs,
    types: [
      {
        typeKey: 'StrategicAccount',
        uri: `${custNs}StrategicAccount`,
        category: 'domain_entity',
        parentTypeUri: `${FINANCE_NAMESPACE_URI}Issuer`,
        label: 'Strategic Account',
        description: 'Internal tier-A customer account.',
        properties: [{key: 'accountTier', label: 'Tier', dataType: 'enum', required: true, enumValues: ['A', 'B']}],
      },
    ],
    predicates: [],
  };
  const d1 = await service.createDraftVersion('cust.alpha.portfolio', {semver: '1.0.0', definition: defV1, releaseNotes: 'Initial L3'}, tenantAOwner);
  assert.strictEqual(d1.validation.valid, true);
  const p1 = await service.publishVersion('cust.alpha.portfolio', d1.version.versionId, {}, tenantAOwner);
  assert.strictEqual(p1.version.status, 'published');

  // Published version cannot be re-published
  await assert.rejects(
    () => service.publishVersion('cust.alpha.portfolio', d1.version.versionId, {}, tenantAOwner),
    {code: 'VERSION_IMMUTABLE'}
  );

  // Draft v1.1.0 -> Publish -> Rollback to v1.0.0
  const defV2: OntologyDefinition = {
    ...defV1,
    types: [
      ...defV1.types,
      {
        typeKey: 'InternalDesk',
        uri: `${custNs}InternalDesk`,
        category: 'domain_entity',
        parentTypeUri: `${CORE_NAMESPACE_URI}Organization`,
        label: 'Internal Desk',
        description: 'Trading desk.',
        properties: [],
      },
    ],
  };
  const d2 = await service.createDraftVersion('cust.alpha.portfolio', {semver: '1.1.0', definition: defV2, releaseNotes: 'Add InternalDesk'}, tenantAOwner);
  await service.publishVersion('cust.alpha.portfolio', d2.version.versionId, {}, tenantAOwner);

  // Rollback requires reason
  await assert.rejects(
    () => service.rollbackToVersion('cust.alpha.portfolio', d1.version.versionId, 'no', tenantAOwner),
    {code: 'ROLLBACK_REASON_REQUIRED'}
  );

  const rolled = await service.rollbackToVersion('cust.alpha.portfolio', d1.version.versionId, 'Reverting unintended InternalDesk addition', tenantAOwner);
  assert.strictEqual(rolled.activeVersion.versionId, d1.version.versionId);
  assert.strictEqual(rolled.previousVersionId, d2.version.versionId);

  const versions = await service.listVersions('cust.alpha.portfolio', tenantAOwner);
  assert.strictEqual(versions.length, 2); // History preserved, never deleted
  assert.strictEqual(versions.find((v) => v.versionId === d2.version.versionId)?.status, 'rolled_back');

  const audit = await service.listAuditEvents('cust.alpha.portfolio', tenantAOwner);
  assert.ok(audit.some((e) => e.action === 'ontology.rolled_back'));
});

test('GIE-02: Instance validation, triple domain/range check, exports & ODKE+ snippets', async () => {
  const {service} = createTestService();

  // Valid CVE instance
  const ok = await service.validateInstance(
    TECH_DOMAIN_ONTOLOGY_ID,
    {
      typeUri: `${TECH_NAMESPACE_URI}VulnerabilityCVE`,
      properties: {canonicalName: 'Example Vulnerability', cveId: 'CVE-2026-12345', cvssScore: 7.5},
      tripleCheck: {
        subjectTypeUri: `${TECH_NAMESPACE_URI}SoftwarePackage`,
        predicateUri: `${TECH_NAMESPACE_URI}VULNERABLE_TO`,
        objectTypeUri: `${TECH_NAMESPACE_URI}VulnerabilityCVE`,
      },
    },
    tenantAOwner
  );
  assert.strictEqual(ok.instance.valid, true);
  assert.strictEqual(ok.triple?.valid, true);

  // Invalid CVE format & out-of-range CVSS score & bad domain/range
  const bad = await service.validateInstance(
    TECH_DOMAIN_ONTOLOGY_ID,
    {
      typeUri: `${TECH_NAMESPACE_URI}VulnerabilityCVE`,
      properties: {canonicalName: 'Bad CVE', cveId: 'NOT-A-CVE', cvssScore: 15},
      tripleCheck: {
        subjectTypeUri: `${CORE_NAMESPACE_URI}Person`,
        predicateUri: `${TECH_NAMESPACE_URI}VULNERABLE_TO`,
        objectTypeUri: `${CORE_NAMESPACE_URI}Company`,
      },
    },
    tenantAOwner
  );
  assert.strictEqual(bad.instance.valid, false);
  assert.strictEqual(bad.triple?.valid, false);

  // Exports
  const jsonld = await service.exportOntology(TECH_DOMAIN_ONTOLOGY_ID, 'jsonld', tenantAOwner);
  assert.strictEqual(jsonld.contentType, 'application/ld+json');
  assert.strictEqual((jsonld.body as any)['@type'], 'owl:Ontology');

  const shacl = await service.exportOntology(TECH_DOMAIN_ONTOLOGY_ID, 'shacl', tenantAOwner);
  assert.ok(typeof shacl.body === 'string' && shacl.body.includes('sh:NodeShape'));

  const ttl = await service.exportOntology(TECH_DOMAIN_ONTOLOGY_ID, 'turtle', tenantAOwner);
  assert.ok(typeof ttl.body === 'string' && ttl.body.includes('owl:Class'));

  // ODKE+ compact snippet slicing
  const snippet = await service.buildSnippet(TECH_DOMAIN_ONTOLOGY_ID, ['AIModel'], tenantAOwner);
  assert.ok(snippet.types.some((t) => t.typeKey === 'AIModel'));
  assert.ok(snippet.types.some((t) => t.typeKey === 'System')); // ancestor included
  assert.ok(!snippet.types.some((t) => t.typeKey === 'VulnerabilityCVE')); // unrelated pruned
});

test('GIE-02: Source policy rights & URL safety + Migration 013 registration + legacy tables untouched', async () => {
  const {service, db} = createTestService();

  // Rejects javascript: URLs
  await assert.rejects(
    () =>
      service.createSourcePolicy(
        {
          sourceKey: 'bad_source',
          displayName: 'Bad',
          sourceCategory: 'open_web',
          ownerName: 'Test',
          sourceUrl: 'javascript:alert(1)',
          licenceId: 'MIT',
          copyrightNotice: '',
          tosUrl: null,
          tosReviewedAt: null,
          robotsPolicy: 'strict_respect',
          privacyClassification: 'none',
          legalBasis: 'open_licence',
          retentionDays: 30,
          deletionRequiredOnRevoke: true,
          commercialReuseAllowed: false,
          aiTrainingEligible: false,
          rateLimitRps: 1,
          requiredUserAgent: null,
          isActive: true,
        },
        tenantAOwner
      ),
    {code: 'INVALID_URL'}
  );

  // Non-admin cannot create global source policy
  await assert.rejects(
    () =>
      service.createSourcePolicy(
        {
          scope: 'global',
          sourceKey: 'unauth_global',
          displayName: 'Unauthorized',
          sourceCategory: 'open_web',
          ownerName: 'Test',
          sourceUrl: 'https://example.org',
          licenceId: 'CC0-1.0',
          copyrightNotice: '',
          tosUrl: null,
          tosReviewedAt: null,
          robotsPolicy: 'strict_respect',
          privacyClassification: 'none',
          legalBasis: 'open_licence',
          retentionDays: 30,
          deletionRequiredOnRevoke: true,
          commercialReuseAllowed: true,
          aiTrainingEligible: false,
          rateLimitRps: 1,
          requiredUserAgent: null,
          isActive: true,
        },
        tenantAOwner
      ),
    {code: 'ADMIN_REQUIRED'}
  );

  // Canonical migration 013 registered and reversible
  const migrations = getDefaultPostgresMigrations();
  const m13 = migrations.find((m) => m.version === 13);
  assert.ok(m13 && m13.name === '013_gid_ontology_and_policies');
  assert.ok(m13.downSql && m13.downSql.includes('DROP TABLE IF EXISTS gid_ontologies'));

  // Execute downSql on test SQLite DB and verify no errors
  await service.listOntologies(tenantAOwner);
  db.exec(m13.downSql!);
  const remaining = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'gid_%'`)
    .all();
  assert.strictEqual(remaining.length, 0);

  // Verify legacy mi_kg_entities uniqueness constraint was NOT altered in migration 013
  const m13DdlOnly = m13.sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.ok(!m13DdlOnly.includes('mi_kg_entities'));
  assert.ok(!m13DdlOnly.includes('mi_chunk_embeddings'));

  // Verify python-engine trafilatura pin >= 1.8.0 (Apache-2.0)
  const reqs = fs.readFileSync(path.resolve(process.cwd(), 'python-engine', 'requirements.txt'), 'utf8');
  assert.ok(reqs.includes('trafilatura>=1.8.0'));
});
