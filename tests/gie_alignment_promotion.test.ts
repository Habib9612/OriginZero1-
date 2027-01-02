import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import express from 'express';
import {
  AlignmentService,
  AlignmentStore,
  CORE_NAMESPACE_URI,
  CORE_ONTOLOGY_ID,
  GieError,
  OntologyService,
  OntologyStore,
  PromotionService,
  TECH_DOMAIN_ONTOLOGY_ID,
  TECH_NAMESPACE_URI,
  createGieRouter,
  getGieConfigSummary,
  type GieActor,
  type OntologyDefinition,
} from '../server/global-intelligence/index.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';

const platformAdmin: GieActor = {
  tenantId: 'org_platform',
  userId: 'usr_platform_admin',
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

function setupGieHarness() {
  const db = new DatabaseSync(':memory:');
  const ontologyStore = new OntologyStore({sqliteDb: db});
  const ontologyService = new OntologyService(ontologyStore);
  const alignmentStore = new AlignmentStore({sqliteDb: db});
  const alignmentService = new AlignmentService({ontologyService, store: alignmentStore});
  const promotionService = new PromotionService({
    ontologyService,
    alignmentStore,
    alignmentService,
  });
  return {db, ontologyStore, ontologyService, alignmentStore, alignmentService, promotionService};
}

async function createAndPublishCustomerOntology(
  ontologyService: OntologyService,
  actor: GieActor,
  ontologyId: string,
  namespaceUri: string,
  parentOntologyId: string,
  definition: Omit<OntologyDefinition, 'namespaceUri'>
) {
  await ontologyService.createOntology(
    {
      ontologyId,
      level: 'customer',
      namespaceUri,
      parentOntologyId,
      displayName: `Customer Ontology ${ontologyId}`,
      description: 'Test L3 ontology',
    },
    actor
  );
  const draft = await ontologyService.createDraftVersion(
    ontologyId,
    {
      semver: '1.0.0',
      definition: {namespaceUri, ...definition},
      releaseNotes: 'Initial L3 version',
    },
    actor
  );
  assert.equal(draft.validation.valid, true, JSON.stringify(draft.validation.issues));
  const published = await ontologyService.publishVersion(
    ontologyId,
    draft.version.versionId,
    {manualReviewConfirmed: true},
    actor
  );
  return published;
}

test('GIE-06: Config promotes ontology_alignment_and_promotion_gie06 and registers migration 29', () => {
  const summary = getGieConfigSummary({ORIGINZERO_GIE_ENABLED: 'true'} as NodeJS.ProcessEnv);
  assert.equal(summary.phase, 'GIE-07');
  assert.ok(summary.capabilities.includes('ontology_alignment_and_promotion_gie06'));
  assert.ok(!summary.deferredCapabilities.includes('ontology_alignment_and_promotion_gie06'));
  assert.equal(summary.deferredCapabilities.length, 0);

  const migrations = getDefaultPostgresMigrations();
  const mig29 = migrations.find((m) => m.version === 29);
  assert.ok(mig29, 'Expected migration version 29 (029_gie_alignment) to be registered');
  assert.match(mig29.name, /gie_alignment/);
  assert.match(mig29.sql, /gie_alignment_proposals/);
  assert.match(mig29.sql, /gie_promotion_requests/);
});

test('GIE-06: Alignment scoring, banding, <0.5 filtering, rationale, accept & reject lifecycle', async () => {
  const {ontologyService, alignmentService} = setupGieHarness();
  const ns = 'urn:oz:tenant:org_alpha:ontology:align1#';
  const ontId = 'tenant.alpha.align1';

  const initialPub = await createAndPublishCustomerOntology(
    ontologyService,
    tenantAOwner,
    ontId,
    ns,
    TECH_DOMAIN_ONTOLOGY_ID,
    {
      types: [
        // High lexical + structural match to core Company (>0.85 -> recommended)
        {
          typeKey: 'CompanyProfile',
          uri: `${ns}CompanyProfile`,
          category: 'domain_entity',
          parentTypeUri: `${CORE_NAMESPACE_URI}Organization`,
          label: 'Company',
          description: 'Duplicate-like local Company',
          properties: [
            {key: 'ticker', label: 'Ticker', dataType: 'string'},
            {key: 'lei', label: 'LEI', dataType: 'string'},
          ],
        },
        // Unrelated novel type (should score < 0.5 and be omitted from Company/etc.)
        {
          typeKey: 'QuantumResonator',
          uri: `${ns}QuantumResonator`,
          category: 'domain_entity',
          parentTypeUri: `${CORE_NAMESPACE_URI}Entity`,
          label: 'Quantum Resonator',
          description: 'Novel physics hardware component',
          properties: [{key: 'cavityFrequencyGhz', label: 'Cavity Freq', dataType: 'number'}],
        },
      ],
      predicates: [],
    }
  );

  // Viewer cannot compute alignments
  await assert.rejects(
    () => alignmentService.computeAlignments(ontId, tenantAViewer),
    (err: unknown) => err instanceof GieError && err.statusCode === 403
  );

  // Cross-tenant cannot compute alignments (fail-closed 404)
  await assert.rejects(
    () => alignmentService.computeAlignments(ontId, tenantBOwner),
    (err: unknown) => err instanceof GieError && err.statusCode === 404
  );

  const computed = await alignmentService.computeAlignments(ontId, tenantAOwner);
  assert.ok(computed.proposals.length >= 1);

  // Every surfaced proposal must have confidence >= 0.5, valid band, and human-readable rationale
  for (const p of computed.proposals) {
    assert.ok(p.confidence >= 0.5, `Expected confidence >= 0.5, got ${p.confidence}`);
    assert.equal(p.band, p.confidence > 0.85 ? 'recommended' : 'suggested');
    assert.ok(p.rationale.summary.length > 5);
  }

  const companyMatch = computed.proposals.find(
    (p) => p.localUri === `${ns}CompanyProfile` && p.targetUri === `${CORE_NAMESPACE_URI}Company`
  );
  assert.ok(companyMatch, 'Expected alignment candidate CompanyProfile -> core:Company');
  assert.equal(companyMatch.band, 'recommended');
  assert.match(companyMatch.rationale.summary, /labels match/);
  assert.match(companyMatch.rationale.summary, /2\/2 properties compatible/);

  // Nothing auto-applied to ontology yet
  const beforeDetail = await ontologyService.getOntologyWithActiveVersion(ontId, tenantAOwner);
  assert.equal(beforeDetail.activeVersion?.versionId, initialPub.version.versionId);
  assert.equal(beforeDetail.activeVersion?.definition.externalAlignments?.length ?? 0, 0);

  // Reject another proposal (if any) leaves ontology unchanged
  const other = computed.proposals.find((p) => p.proposalId !== companyMatch.proposalId);
  if (other) {
    const rej = await alignmentService.decideProposal(other.proposalId, {decision: 'rejected'}, tenantAOwner);
    assert.equal(rej.proposal.status, 'rejected');
    assert.equal(rej.publishedVersion, null);
    const afterRej = await ontologyService.getOntologyWithActiveVersion(ontId, tenantAOwner);
    assert.equal(afterRej.activeVersion?.versionId, initialPub.version.versionId);
  }

  // Tenant B cannot see or decide Tenant A's proposals
  const tenantBList = await alignmentService.listProposals(tenantBOwner);
  assert.equal(tenantBList.length, 0);
  await assert.rejects(
    () => alignmentService.decideProposal(companyMatch.proposalId, {decision: 'accepted'}, tenantBOwner),
    (err: unknown) => err instanceof GieError && err.statusCode === 404
  );

  // Accept writes externalAlignments via a NEW published version
  const accepted = await alignmentService.decideProposal(
    companyMatch.proposalId,
    {decision: 'accepted', reason: 'Confirmed exact match to core Company.'},
    tenantAOwner
  );
  assert.equal(accepted.proposal.status, 'accepted');
  assert.ok(accepted.publishedVersion);
  assert.notEqual(accepted.publishedVersion.versionId, initialPub.version.versionId);
  assert.equal(accepted.publishedVersion.semver, '1.0.1');
  assert.ok(
    accepted.publishedVersion.definition.externalAlignments?.some(
      (a) =>
        a.localUri === `${ns}CompanyProfile` &&
        a.externalUri === `${CORE_NAMESPACE_URI}Company` &&
        a.standard === CORE_ONTOLOGY_ID
    )
  );

  // Re-deciding fails 409
  await assert.rejects(
    () => alignmentService.decideProposal(companyMatch.proposalId, {decision: 'rejected'}, tenantAOwner),
    (err: unknown) => err instanceof GieError && err.statusCode === 409
  );
});

test('GIE-06: Promotion rejects near-duplicates (409), gates admin (403), merges + rewrites URIs + deprecates L3', async () => {
  const {ontologyService, promotionService} = setupGieHarness();
  const ns = 'urn:oz:tenant:org_alpha:ontology:promo1#';
  const ontId = 'tenant.alpha.promo1';

  await createAndPublishCustomerOntology(
    ontologyService,
    tenantAOwner,
    ontId,
    ns,
    TECH_DOMAIN_ONTOLOGY_ID,
    {
      types: [
        {
          typeKey: 'EnterpriseVendor',
          uri: `${ns}EnterpriseVendor`,
          category: 'domain_entity',
          parentTypeUri: `${CORE_NAMESPACE_URI}Company`,
          label: 'Company',
          description: 'Matches canonical Company closely',
          properties: [
            {key: 'ticker', label: 'Ticker', dataType: 'string'},
            {key: 'lei', label: 'LEI', dataType: 'string'},
          ],
        },
        {
          typeKey: 'NeuralAccelerator',
          uri: `${ns}NeuralAccelerator`,
          category: 'domain_entity',
          parentTypeUri: `${CORE_NAMESPACE_URI}Entity`,
          label: 'Neural Accelerator',
          description: 'Specialized AI inference chip',
          properties: [{key: 'topsFp8', label: 'FP8 TOPS', dataType: 'number'}],
        },
        {
          typeKey: 'TensorChiplet',
          uri: `${ns}TensorChiplet`,
          category: 'domain_entity',
          parentTypeUri: `${ns}NeuralAccelerator`,
          label: 'Tensor Chiplet',
          description: 'Modular die inside a neural accelerator',
          properties: [{key: 'dieAreaMm2', label: 'Die Area', dataType: 'number'}],
        },
      ],
      predicates: [],
    }
  );

  // Duplicate check rejects 409 pointing to core:Company
  await assert.rejects(
    () =>
      promotionService.createPromotionRequest(
        ontId,
        {
          typeUris: [`${ns}EnterpriseVendor`],
          targetLevel: 'domain',
          targetDomainKey: 'technology',
          justification: 'Trying to promote a duplicate.',
        },
        tenantAOwner
      ),
    (err: unknown) => {
      if (!(err instanceof GieError)) return false;
      assert.equal(err.statusCode, 409);
      assert.equal(err.code, 'DUPLICATE_TYPE_DETECTED');
      assert.equal((err.details as any)?.existingCanonicalUri, `${CORE_NAMESPACE_URI}Company`);
      return true;
    }
  );

  // Novel sibling types submit cleanly
  const req = await promotionService.createPromotionRequest(
    ontId,
    {
      typeUris: [`${ns}NeuralAccelerator`, `${ns}TensorChiplet`],
      targetLevel: 'domain',
      targetDomainKey: 'technology',
      justification: 'Broadly useful AI hardware types across tenants.',
    },
    tenantAOwner
  );
  assert.equal(req.status, 'pending');

  // Tenant B cannot view Tenant A's promotion request
  assert.equal((await promotionService.listPromotionRequests(tenantBOwner)).length, 0);
  await assert.rejects(
    () => promotionService.getPromotionRequest(req.requestId, tenantBOwner),
    (err: unknown) => err instanceof GieError && err.statusCode === 404
  );

  // Tenant A org-owner cannot self-approve (platform admin required)
  await assert.rejects(
    () => promotionService.reviewPromotionRequest(req.requestId, {decision: 'approved'}, tenantAOwner),
    (err: unknown) => err instanceof GieError && err.statusCode === 403
  );

  // Platform admin approves & merges into domain.technology
  const reviewRes = await promotionService.reviewPromotionRequest(
    req.requestId,
    {decision: 'approved', reason: 'Reviewed and accepted for L2 technology ontology.'},
    platformAdmin
  );
  assert.equal(reviewRes.request.status, 'merged');
  assert.equal(reviewRes.targetOntologyId, TECH_DOMAIN_ONTOLOGY_ID);
  assert.ok(reviewRes.mergedVersionId);
  assert.ok(reviewRes.customerDeprecatedVersionId);

  // Target L2 contains rewritten URIs, rewired sibling parentTypeUri, and provenance releaseNotes
  const techDetail = await ontologyService.getOntologyWithActiveVersion(
    TECH_DOMAIN_ONTOLOGY_ID,
    platformAdmin
  );
  assert.equal(techDetail.activeVersion?.versionId, reviewRes.mergedVersionId);
  assert.match(
    techDetail.activeVersion?.releaseNotes || '',
    new RegExp(`promoted from tenant:org_alpha ontology:${ontId} v1\\.0\\.0`)
  );
  const promotedAccel = techDetail.activeVersion?.definition.types.find(
    (t) => t.uri === `${TECH_NAMESPACE_URI}NeuralAccelerator`
  );
  const promotedChiplet = techDetail.activeVersion?.definition.types.find(
    (t) => t.uri === `${TECH_NAMESPACE_URI}TensorChiplet`
  );
  assert.ok(promotedAccel, 'Expected NeuralAccelerator in domain.technology');
  assert.ok(promotedChiplet, 'Expected TensorChiplet in domain.technology');
  assert.equal(
    promotedChiplet.parentTypeUri,
    `${TECH_NAMESPACE_URI}NeuralAccelerator`,
    'Expected sibling parentTypeUri to be rewired to canonical URI'
  );

  // Customer L3 ontology has a new published version deprecating promoted terms with successorUri
  const customerDetail = await ontologyService.getOntologyWithActiveVersion(ontId, tenantAOwner);
  const deprecatedAccel = customerDetail.activeVersion?.definition.types.find(
    (t) => t.uri === `${ns}NeuralAccelerator`
  );
  assert.equal(deprecatedAccel?.deprecated, true);
  assert.equal(deprecatedAccel?.successorUri, `${TECH_NAMESPACE_URI}NeuralAccelerator`);
});

test('GIE-06: Promotion conflict check rejects colliding canonical key/semantics with 422', async () => {
  const {ontologyService, promotionService} = setupGieHarness();
  const ns = 'urn:oz:tenant:org_alpha:ontology:conflict1#';
  const ontId = 'tenant.alpha.conflict1';

  // Use a key that already exists in domain.technology (e.g. AIModel or SoftwareProduct)
  const techDetail = await ontologyService.getOntologyWithActiveVersion(
    TECH_DOMAIN_ONTOLOGY_ID,
    platformAdmin
  );
  const existingType = techDetail.activeVersion!.definition.types[0];

  await createAndPublishCustomerOntology(
    ontologyService,
    tenantAOwner,
    ontId,
    ns,
    TECH_DOMAIN_ONTOLOGY_ID,
    {
      types: [
        {
          // Same typeKey as canonical type, completely different label & properties (bypasses lexical duplicate check)
          typeKey: existingType.typeKey,
          uri: `${ns}${existingType.typeKey}`,
          category: 'domain_entity',
          parentTypeUri: `${CORE_NAMESPACE_URI}Entity`,
          label: 'Custom Unrelated Concept XYZ',
          description: 'Colliding key with different semantics',
          properties: [{key: 'totallyDifferentProp', label: 'Diff', dataType: 'boolean'}],
        },
      ],
      predicates: [],
    }
  );

  const req = await promotionService.createPromotionRequest(
    ontId,
    {
      typeUris: [`${ns}${existingType.typeKey}`],
      targetLevel: 'domain',
      targetDomainKey: 'technology',
      justification: 'Testing semantic conflict rejection.',
    },
    tenantAOwner
  );

  await assert.rejects(
    () => promotionService.reviewPromotionRequest(req.requestId, {decision: 'approved'}, platformAdmin),
    (err: unknown) => err instanceof GieError && err.statusCode === 422 && err.code === 'PROMOTION_CONFLICT'
  );

  // Target ontology active version must remain unchanged
  const afterTech = await ontologyService.getOntologyWithActiveVersion(
    TECH_DOMAIN_ONTOLOGY_ID,
    platformAdmin
  );
  assert.equal(afterTech.activeVersion?.versionId, techDetail.activeVersion?.versionId);
});

test('GIE-06: Express router exposes all 7 alignment & promotion endpoints with auth gating', async () => {
  const {ontologyService, alignmentService, promotionService} = setupGieHarness();
  const ns = 'urn:oz:tenant:org_alpha:ontology:http1#';
  const ontId = 'tenant.alpha.http1';

  await createAndPublishCustomerOntology(
    ontologyService,
    tenantAOwner,
    ontId,
    ns,
    TECH_DOMAIN_ONTOLOGY_ID,
    {
      types: [
        {
          typeKey: 'BioSensorNode',
          uri: `${ns}BioSensorNode`,
          category: 'domain_entity',
          parentTypeUri: `${CORE_NAMESPACE_URI}Entity`,
          label: 'Bio Sensor Node',
          description: 'Novel telemetry node',
          properties: [{key: 'samplingHz', label: 'Sampling Hz', dataType: 'integer'}],
        },
      ],
      predicates: [],
    }
  );

  let activeAuth: 'owner' | 'admin' | 'beta' = 'owner';
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).tenant =
      activeAuth === 'admin'
        ? {tenantId: 'org_platform', orgId: 'org_platform', userId: 'usr_admin', authMode: 'admin_key', orgRole: 'owner'}
        : activeAuth === 'beta'
          ? {tenantId: 'org_beta', orgId: 'org_beta', userId: 'usr_beta', authMode: 'customer_session', orgRole: 'owner'}
          : {tenantId: 'org_alpha', orgId: 'org_alpha', userId: 'usr_alpha', authMode: 'customer_session', orgRole: 'owner'};
    next();
  });
  app.use(
    '/api/v1/gie',
    createGieRouter(ontologyService, {
      featureEnabledOverride: () => true,
      alignmentService,
      promotionService,
    })
  );

  const server = app.listen(0);
  const port = (server.address() as {port: number}).port;
  const base = `http://127.0.0.1:${port}/api/v1/gie`;
  try {
    const compRes = await fetch(`${base}/ontologies/${ontId}/alignments/compute`, {method: 'POST'});
    assert.equal(compRes.status, 200);

    const listAlnRes = await fetch(`${base}/alignments?ontologyId=${ontId}`);
    assert.equal(listAlnRes.status, 200);

    const createPromRes = await fetch(`${base}/ontologies/${ontId}/promotions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        typeUris: [`${ns}BioSensorNode`],
        targetLevel: 'domain',
        targetDomainKey: 'technology',
        justification: 'Promote BioSensorNode via HTTP test.',
      }),
    });
    assert.equal(createPromRes.status, 201);
    const {promotion} = (await createPromRes.json()) as {promotion: {requestId: string}};

    // Non-admin review -> 403
    const forbidRes = await fetch(`${base}/promotions/${promotion.requestId}/review`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({decision: 'approved'}),
    });
    assert.equal(forbidRes.status, 403);

    // Cross-tenant GET -> 404
    activeAuth = 'beta';
    const crossRes = await fetch(`${base}/promotions/${promotion.requestId}`);
    assert.equal(crossRes.status, 404);

    // Platform admin approve -> 200 merged
    activeAuth = 'admin';
    const approveRes = await fetch(`${base}/promotions/${promotion.requestId}/review`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({decision: 'approved'}),
    });
    assert.equal(approveRes.status, 200);
    const approvedBody = (await approveRes.json()) as {request: {status: string; mergedVersionId: string}};
    assert.equal(approvedBody.request.status, 'merged');
    assert.ok(approvedBody.request.mergedVersionId);

    // Tenant owner can read mergedVersionId via GET /promotions/:requestId
    activeAuth = 'owner';
    const getRes = await fetch(`${base}/promotions/${promotion.requestId}`);
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as {promotion: {status: string; mergedVersionId: string}};
    assert.equal(getBody.promotion.status, 'merged');
    assert.equal(getBody.promotion.mergedVersionId, approvedBody.request.mergedVersionId);
  } finally {
    server.close();
  }
});
