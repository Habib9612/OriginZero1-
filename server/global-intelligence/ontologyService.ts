/**
 * OriginZero GIE-02 — Ontology Registry & Source Policy Service.
 *
 * Security & Governance Invariants:
 * - Level 1 (core) and Level 2 (domain) ontologies are global canonical schemas;
 *   only platform administrators may create, draft, publish, or roll them back.
 * - Level 3 (customer) ontologies are strictly tenant-scoped (`tenant:<id>`),
 *   additive only, and cannot override or pollute L1/L2 or other tenants.
 * - Published versions are immutable; updates require a new semver draft + validation + publish.
 * - Rollbacks switch `active_version_id` without deleting historical versions and
 *   require an explicit reason recorded in the append-only audit log.
 * - Automatic or unverified modifications to canonical definitions are explicitly blocked.
 */
import crypto from 'node:crypto';
import {getDatabase} from '../db/index.ts';
import {OntologyStore} from './ontologyStore.ts';
import {
  buildOntologySnippet,
  computeOntologyHash,
  exportOntologyJsonLd,
  exportOntologyTurtle,
  generateShaclTurtle,
  isValidHttpUrl,
  isValidSemver,
  validateInstanceAgainstOntology,
  validateOntologyDefinition,
  validateTripleSignature,
} from './ontologyValidator.ts';
import {
  CORE_ONTOLOGY_ID,
  CORE_V1_DEFINITION,
  DEFAULT_SOURCE_POLICIES,
  FINANCE_DOMAIN_ONTOLOGY_ID,
  FINANCE_DOMAIN_V1_DEFINITION,
  TECH_DOMAIN_ONTOLOGY_ID,
  TECH_DOMAIN_V1_DEFINITION,
} from './seedOntologies.ts';
import {
  GieError,
  type GieActor,
  type OntologyDefinition,
  type OntologyLevel,
  type OntologyPredicateDefinition,
  type OntologyRecord,
  type OntologySnippetResult,
  type OntologyTypeDefinition,
  type OntologyValidationResult,
  type OntologyVersionRecord,
  type ResolvedOntologyChain,
  type SourcePolicyRecord,
} from './types.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function tenantScopeFor(tenantId: string): string {
  return `tenant:${tenantId}`;
}

function actorMeta(actor: GieActor): {actorType: 'admin' | 'user' | 'api_key'; actorId: string} {
  if (actor.isPlatformAdmin && actor.authMode === 'admin_key') {
    return {actorType: 'admin', actorId: actor.userId || 'admin_key'};
  }
  if (actor.apiKeyId) {
    return {actorType: 'api_key', actorId: actor.apiKeyId};
  }
  return {actorType: actor.isPlatformAdmin ? 'admin' : 'user', actorId: actor.userId || 'unknown'};
}

function isOrgAdminRole(actor: GieActor): boolean {
  if (actor.isPlatformAdmin || actor.authMode === 'admin_key' || actor.authMode === 'preview_session') {
    return true;
  }
  const role = (actor.orgRole || '').toLowerCase();
  return role === 'owner' || role === 'admin';
}

export class OntologyService {
  readonly store: OntologyStore;
  private seeded = false;
  private seedPromise: Promise<void> | null = null;

  constructor(store?: OntologyStore) {
    this.store = store ?? new OntologyStore();
  }

  async ensureSeeded(): Promise<void> {
    if (this.seeded) return;
    if (this.seedPromise) return this.seedPromise;
    this.seedPromise = (async () => {
      try {
        await this.seedDefaultsInternal();
        this.seeded = true;
      } finally {
        this.seedPromise = null;
      }
    })();
    return this.seedPromise;
  }

  private async seedCanonicalOntology(params: {
    ontologyId: string;
    level: 'core' | 'domain';
    domainKey: string | null;
    parentOntologyId: string | null;
    displayName: string;
    description: string;
    definition: OntologyDefinition;
  }): Promise<void> {
    const existing = await this.store.getOntologyById(params.ontologyId);
    if (existing) return;

    const now = new Date().toISOString();
    let parentTypes: Map<string, OntologyTypeDefinition> | undefined;
    let parentPreds: Map<string, OntologyPredicateDefinition> | undefined;
    let parentVersionId: string | null = null;

    if (params.parentOntologyId) {
      const parentChain = await this.resolveChainInternal(params.parentOntologyId, 'global');
      parentTypes = parentChain.typesByUri;
      parentPreds = parentChain.predicatesByUri;
      parentVersionId = parentChain.activeVersion.versionId;
    }

    const validation = validateOntologyDefinition({
      level: params.level,
      tenantScope: 'global',
      domainKey: params.domainKey,
      definition: params.definition,
      parentTypesByUri: parentTypes,
      parentPredicatesByUri: parentPreds,
    });
    if (!validation.valid) {
      throw new GieError(
        `Canonical seed ontology "${params.ontologyId}" failed validation.`,
        500,
        'SEED_VALIDATION_FAILED',
        validation.issues
      );
    }

    const semver = '1.0.0';
    const versionId = `gver_${params.ontologyId.replace(/[^a-zA-Z0-9]/g, '_')}_1_0_0`;
    const hash = computeOntologyHash(params.definition);
    const shacl = generateShaclTurtle(params.definition, semver);

    await this.store.runInTransaction(async () => {
      await this.store.insertOntology({
        ontologyId: params.ontologyId,
        level: params.level,
        namespaceUri: params.definition.namespaceUri,
        domainKey: params.domainKey,
        tenantScope: 'global',
        parentOntologyId: params.parentOntologyId,
        displayName: params.displayName,
        description: params.description,
        activeVersionId: null,
        isActive: true,
        createdByUserId: 'system_seed',
        createdAt: now,
        updatedAt: now,
      });

      const version: OntologyVersionRecord = {
        versionId,
        ontologyId: params.ontologyId,
        semver,
        status: 'published',
        parentVersionId,
        definition: params.definition,
        shaclShapesTtl: shacl,
        contentHashSha256: hash,
        releaseNotes: 'Initial GIE-02 canonical seed version.',
        publishedByUserId: 'system_seed',
        publishedAt: now,
        rolledBackFromVersionId: null,
        createdByUserId: 'system_seed',
        createdAt: now,
      };
      await this.store.insertVersion(version);
      await this.store.indexVersionCatalog(version, now);
      await this.store.setActiveVersion(params.ontologyId, versionId, now);
      await this.store.recordAudit({
        auditId: newId('gaud'),
        tenantScope: 'global',
        ontologyId: params.ontologyId,
        versionId,
        action: 'ontology.seeded_published',
        actorType: 'system_seed',
        actorId: 'gie02_seed',
        previousVersionId: null,
        newVersionId: versionId,
        reason: 'Canonical GIE-02 foundation seed.',
        metadata: {semver, contentHashSha256: hash},
        createdAt: now,
      });
    });
  }

  private async seedDefaultsInternal(): Promise<void> {
    await this.seedCanonicalOntology({
      ontologyId: CORE_ONTOLOGY_ID,
      level: 'core',
      domainKey: null,
      parentOntologyId: null,
      displayName: 'OriginZero Global Core Ontology (L1)',
      description: 'Compact domain-neutral upper ontology separating domain entities, events, artifacts, epistemic meta-types, and analytical signals.',
      definition: CORE_V1_DEFINITION,
    });

    await this.seedCanonicalOntology({
      ontologyId: TECH_DOMAIN_ONTOLOGY_ID,
      level: 'domain',
      domainKey: 'technology',
      parentOntologyId: CORE_ONTOLOGY_ID,
      displayName: 'Technology Domain Ontology (L2)',
      description: 'Software, AI models, cloud services, standards, repos, and CVEs inheriting from Global Core.',
      definition: TECH_DOMAIN_V1_DEFINITION,
    });

    await this.seedCanonicalOntology({
      ontologyId: FINANCE_DOMAIN_ONTOLOGY_ID,
      level: 'domain',
      domainKey: 'finance',
      parentOntologyId: CORE_ONTOLOGY_ID,
      displayName: 'Finance Domain Ontology (L2)',
      description: 'Issuers, securities, regulatory filings, indicators, funding rounds, and earnings inheriting from Global Core.',
      definition: FINANCE_DOMAIN_V1_DEFINITION,
    });

    const now = new Date().toISOString();
    for (const policy of DEFAULT_SOURCE_POLICIES) {
      const existing = await this.store.getSourcePolicyByKey('global', policy.sourceKey);
      if (existing) continue;
      await this.store.insertSourcePolicy({
        ...policy,
        policyId: `gpol_${policy.sourceKey}`,
        createdByUserId: 'system_seed',
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  private assertCanReadOntology(ont: OntologyRecord, actor: GieActor): void {
    if (ont.tenantScope === 'global') return;
    const expected = tenantScopeFor(actor.tenantId);
    if (ont.tenantScope !== expected) {
      // Fail-closed 404 to prevent cross-tenant existence probing
      throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    }
  }

  private assertCanMutateOntology(ont: OntologyRecord, actor: GieActor): void {
    if (ont.level === 'core' || ont.level === 'domain') {
      if (!actor.isPlatformAdmin) {
        throw new GieError(
          'Platform administrator approval is required to modify Global Core or Domain ontologies.',
          403,
          'CANONICAL_ONTOLOGY_PROTECTED'
        );
      }
      return;
    }
    // Customer (L3) ontology
    const expected = tenantScopeFor(actor.tenantId);
    if (ont.tenantScope !== expected) {
      throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    }
    if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to modify customer ontologies.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }
  }

  private async resolveChainInternal(ontologyId: string, callerTenantScope: string): Promise<ResolvedOntologyChain> {
    const chain: Array<{ontology: OntologyRecord; version: OntologyVersionRecord}> = [];
    const seen = new Set<string>();
    let cursorId: string | null = ontologyId;

    while (cursorId) {
      if (seen.has(cursorId)) {
        throw new GieError(`Ontology parent cycle detected at "${cursorId}".`, 500, 'ONTOLOGY_CHAIN_CYCLE');
      }
      seen.add(cursorId);

      const ont = await this.store.getOntologyById(cursorId);
      if (!ont) {
        throw new GieError(`Ontology "${cursorId}" not found.`, 404, 'ONTOLOGY_NOT_FOUND');
      }
      if (ont.tenantScope !== 'global' && ont.tenantScope !== callerTenantScope) {
        throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
      }
      if (!ont.activeVersionId) {
        throw new GieError(`Ontology "${ont.ontologyId}" has no published active version.`, 409, 'NO_ACTIVE_VERSION');
      }
      const ver = await this.store.getVersionById(ont.activeVersionId);
      if (!ver) {
        throw new GieError(`Active version "${ont.activeVersionId}" missing for "${ont.ontologyId}".`, 500, 'VERSION_MISSING');
      }
      chain.unshift({ontology: ont, version: ver});
      cursorId = ont.parentOntologyId;
    }

    const typesByUri = new Map<string, OntologyTypeDefinition>();
    const predicatesByUri = new Map<string, OntologyPredicateDefinition>();
    for (const item of chain) {
      for (const t of item.version.definition.types) {
        typesByUri.set(t.uri, t);
      }
      for (const p of item.version.definition.predicates) {
        predicatesByUri.set(p.uri, p);
      }
    }

    const leaf = chain[chain.length - 1];
    return {
      ontology: leaf.ontology,
      activeVersion: leaf.version,
      chain,
      typesByUri,
      predicatesByUri,
    };
  }

  // ---- Read Operations ----

  async resolveOntologyChain(ontologyId: string, actor: GieActor): Promise<ResolvedOntologyChain> {
    await this.ensureSeeded();
    return this.resolveChainInternal(ontologyId, tenantScopeFor(actor.tenantId));
  }

  async listOntologies(actor: GieActor): Promise<OntologyRecord[]> {
    await this.ensureSeeded();
    return this.store.listOntologiesForTenant(tenantScopeFor(actor.tenantId), true);
  }

  async getOntologyWithActiveVersion(ontologyId: string, actor: GieActor): Promise<{
    ontology: OntologyRecord;
    activeVersion: OntologyVersionRecord | null;
    inheritedOntologies: Array<{ontologyId: string; level: OntologyLevel; semver: string}>;
  }> {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanReadOntology(ont, actor);

    if (!ont.activeVersionId) {
      return {ontology: ont, activeVersion: null, inheritedOntologies: []};
    }
    const chain = await this.resolveChainInternal(ontologyId, tenantScopeFor(actor.tenantId));
    return {
      ontology: chain.ontology,
      activeVersion: chain.activeVersion,
      inheritedOntologies: chain.chain.slice(0, -1).map((item) => ({
        ontologyId: item.ontology.ontologyId,
        level: item.ontology.level,
        semver: item.version.semver,
      })),
    };
  }

  async listVersions(ontologyId: string, actor: GieActor): Promise<OntologyVersionRecord[]> {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanReadOntology(ont, actor);
    return this.store.listVersions(ontologyId);
  }

  async getVersion(ontologyId: string, versionId: string, actor: GieActor): Promise<OntologyVersionRecord> {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanReadOntology(ont, actor);
    const ver = await this.store.getVersionById(versionId);
    if (!ver || ver.ontologyId !== ontologyId) {
      throw new GieError('Ontology version not found.', 404, 'VERSION_NOT_FOUND');
    }
    return ver;
  }

  async exportOntology(
    ontologyId: string,
    format: 'jsonld' | 'turtle' | 'shacl',
    actor: GieActor
  ): Promise<{contentType: string; body: string | Record<string, unknown>}> {
    await this.ensureSeeded();
    const chain = await this.resolveChainInternal(ontologyId, tenantScopeFor(actor.tenantId));
    if (format === 'jsonld') {
      return {contentType: 'application/ld+json', body: exportOntologyJsonLd(chain)};
    }
    if (format === 'shacl') {
      return {contentType: 'text/turtle', body: chain.activeVersion.shaclShapesTtl};
    }
    return {contentType: 'text/turtle', body: exportOntologyTurtle(chain)};
  }

  async buildSnippet(
    ontologyId: string,
    typeUrisOrKeys: string[] | undefined,
    actor: GieActor
  ): Promise<OntologySnippetResult> {
    await this.ensureSeeded();
    const chain = await this.resolveChainInternal(ontologyId, tenantScopeFor(actor.tenantId));
    return buildOntologySnippet(chain, typeUrisOrKeys);
  }

  async validateInstance(
    ontologyId: string,
    params: {
      typeUri: string;
      properties: Record<string, unknown>;
      tripleCheck?: {subjectTypeUri: string; predicateUri: string; objectTypeUri: string};
    },
    actor: GieActor
  ): Promise<{instance: OntologyValidationResult; triple?: OntologyValidationResult}> {
    await this.ensureSeeded();
    const chain = await this.resolveChainInternal(ontologyId, tenantScopeFor(actor.tenantId));
    const instance = validateInstanceAgainstOntology(chain, {
      typeUri: params.typeUri,
      properties: params.properties,
    });
    if (params.tripleCheck) {
      return {
        instance,
        triple: validateTripleSignature(chain, params.tripleCheck),
      };
    }
    return {instance};
  }

  async listAuditEvents(ontologyId: string, actor: GieActor, limit = 50) {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanReadOntology(ont, actor);
    return this.store.listAuditEvents(ontologyId, tenantScopeFor(actor.tenantId), limit);
  }

  // ---- Write Operations (Governed, Versioned, Auditable) ----

  async createOntology(
    input: {
      ontologyId: string;
      level: OntologyLevel;
      namespaceUri: string;
      domainKey?: string | null;
      parentOntologyId?: string | null;
      displayName: string;
      description?: string;
    },
    actor: GieActor
  ): Promise<OntologyRecord> {
    await this.ensureSeeded();

    if (input.level === 'core' || input.level === 'domain') {
      if (!actor.isPlatformAdmin) {
        throw new GieError(
          'Platform administrator privileges required to create Global Core or Domain ontologies.',
          403,
          'CANONICAL_ONTOLOGY_PROTECTED'
        );
      }
    } else if (!isOrgAdminRole(actor)) {
      throw new GieError(
        'Organization owner or admin role is required to create a customer ontology.',
        403,
        'INSUFFICIENT_ROLE'
      );
    }

    const tenantScope = input.level === 'customer' ? tenantScopeFor(actor.tenantId) : 'global';
    const domainKey = input.level === 'domain' ? (input.domainKey?.trim().toLowerCase() || null) : null;
    if (input.level === 'domain' && !domainKey) {
      throw new GieError('domainKey is required for Level 2 domain ontologies.', 400, 'VALIDATION_ERROR');
    }

    const expectedParent = input.parentOntologyId?.trim() || (input.level === 'core' ? null : CORE_ONTOLOGY_ID);
    if (expectedParent) {
      const parentOnt = await this.store.getOntologyById(expectedParent);
      if (!parentOnt) {
        throw new GieError(`Parent ontology "${expectedParent}" not found.`, 404, 'PARENT_NOT_FOUND');
      }
      if (parentOnt.tenantScope !== 'global' && parentOnt.tenantScope !== tenantScope) {
        throw new GieError('Cannot inherit from another tenant ontology.', 403, 'CROSS_TENANT_INHERITANCE_FORBIDDEN');
      }
    }

    // Validate namespace isolation up front
    const nsIssues = validateOntologyDefinition({
      level: input.level,
      tenantScope,
      domainKey,
      definition: {namespaceUri: input.namespaceUri, types: [], predicates: []},
    }).issues.filter((i) => i.code.includes('NAMESPACE') || i.code.includes('SCOPE'));
    if (nsIssues.length > 0) {
      throw new GieError('Ontology namespace or scope violates L1/L2/L3 isolation rules.', 400, 'NAMESPACE_VIOLATION', nsIssues);
    }

    const existingId = await this.store.getOntologyById(input.ontologyId);
    if (existingId) {
      throw new GieError(`Ontology "${input.ontologyId}" already exists.`, 409, 'ONTOLOGY_EXISTS');
    }
    const existingNs = await this.store.getOntologyByNamespace(input.namespaceUri);
    if (existingNs) {
      throw new GieError(`Namespace "${input.namespaceUri}" is already registered.`, 409, 'NAMESPACE_EXISTS');
    }

    const now = new Date().toISOString();
    const rec: OntologyRecord = {
      ontologyId: input.ontologyId,
      level: input.level,
      namespaceUri: input.namespaceUri,
      domainKey,
      tenantScope,
      parentOntologyId: expectedParent,
      displayName: input.displayName.trim(),
      description: (input.description ?? '').trim(),
      activeVersionId: null,
      isActive: true,
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
    };

    const meta = actorMeta(actor);
    await this.store.runInTransaction(async () => {
      await this.store.insertOntology(rec);
      await this.store.recordAudit({
        auditId: newId('gaud'),
        tenantScope,
        ontologyId: rec.ontologyId,
        versionId: null,
        action: 'ontology.created',
        actorType: meta.actorType,
        actorId: meta.actorId,
        previousVersionId: null,
        newVersionId: null,
        reason: `Created ${rec.level} ontology.`,
        metadata: {namespaceUri: rec.namespaceUri, parentOntologyId: rec.parentOntologyId},
        createdAt: now,
      });
    });

    try {
      await getDatabase().recordAuditLog({
        auditId: newId('aud'),
        orgId: actor.tenantId,
        userId: actor.userId,
        action: 'gie.ontology_created',
        resourceType: 'gid_ontology',
        resourceId: rec.ontologyId,
        metadata: {level: rec.level, tenantScope: rec.tenantScope},
      });
    } catch {}

    return rec;
  }

  async createDraftVersion(
    ontologyId: string,
    input: {
      semver: string;
      definition: OntologyDefinition;
      releaseNotes: string;
      automatedProposal?: boolean;
    },
    actor: GieActor
  ): Promise<{version: OntologyVersionRecord; validation: OntologyValidationResult}> {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanMutateOntology(ont, actor);

    if (input.automatedProposal && (ont.level === 'core' || ont.level === 'domain')) {
      throw new GieError(
        'Automatic unverified modifications to canonical Global Core or Domain ontologies are prohibited.',
        403,
        'AUTO_MUTATION_FORBIDDEN'
      );
    }

    if (!isValidSemver(input.semver)) {
      throw new GieError(`Invalid semver "${input.semver}". Expected e.g. 1.1.0.`, 400, 'INVALID_SEMVER');
    }
    if (input.definition.namespaceUri !== ont.namespaceUri) {
      throw new GieError(
        `Definition namespaceUri must match ontology namespace "${ont.namespaceUri}".`,
        400,
        'NAMESPACE_MISMATCH'
      );
    }
    const existing = await this.store.getVersionBySemver(ontologyId, input.semver);
    if (existing) {
      throw new GieError(`Version "${input.semver}" already exists (versions are immutable).`, 409, 'VERSION_EXISTS');
    }

    let parentTypes: Map<string, OntologyTypeDefinition> | undefined;
    let parentPreds: Map<string, OntologyPredicateDefinition> | undefined;
    let parentVersionId: string | null = null;
    if (ont.parentOntologyId) {
      const parentChain = await this.resolveChainInternal(ont.parentOntologyId, ont.tenantScope);
      parentTypes = parentChain.typesByUri;
      parentPreds = parentChain.predicatesByUri;
      parentVersionId = parentChain.activeVersion.versionId;
    }

    const validation = validateOntologyDefinition({
      level: ont.level,
      tenantScope: ont.tenantScope,
      domainKey: ont.domainKey,
      definition: input.definition,
      parentTypesByUri: parentTypes,
      parentPredicatesByUri: parentPreds,
    });

    const now = new Date().toISOString();
    const version: OntologyVersionRecord = {
      versionId: newId('gver'),
      ontologyId,
      semver: input.semver.trim(),
      status: 'draft',
      parentVersionId,
      definition: input.definition,
      shaclShapesTtl: validation.valid ? generateShaclTurtle(input.definition, input.semver.trim()) : '',
      contentHashSha256: computeOntologyHash(input.definition),
      releaseNotes: input.releaseNotes.trim(),
      publishedByUserId: null,
      publishedAt: null,
      rolledBackFromVersionId: null,
      createdByUserId: actor.userId,
      createdAt: now,
    };

    const meta = actorMeta(actor);
    await this.store.runInTransaction(async () => {
      await this.store.insertVersion(version);
      await this.store.recordAudit({
        auditId: newId('gaud'),
        tenantScope: ont.tenantScope,
        ontologyId,
        versionId: version.versionId,
        action: 'ontology.draft_created',
        actorType: meta.actorType,
        actorId: meta.actorId,
        previousVersionId: ont.activeVersionId,
        newVersionId: version.versionId,
        reason: version.releaseNotes || 'Draft created.',
        metadata: {semver: version.semver, valid: validation.valid, issueCount: validation.issues.length},
        createdAt: now,
      });
    });

    return {version, validation};
  }

  async publishVersion(
    ontologyId: string,
    versionId: string,
    params: {releaseNotes?: string; manualReviewConfirmed?: boolean},
    actor: GieActor
  ): Promise<{ontology: OntologyRecord; version: OntologyVersionRecord}> {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanMutateOntology(ont, actor);

    const ver = await this.store.getVersionById(versionId);
    if (!ver || ver.ontologyId !== ontologyId) {
      throw new GieError('Ontology version not found.', 404, 'VERSION_NOT_FOUND');
    }
    if (ver.status !== 'draft') {
      throw new GieError(
        `Version "${ver.semver}" is already "${ver.status}" and cannot be re-published (use rollback to switch active version).`,
        409,
        'VERSION_IMMUTABLE'
      );
    }

    if ((ont.level === 'core' || ont.level === 'domain') && params.manualReviewConfirmed !== true) {
      throw new GieError(
        'Explicit manualReviewConfirmed=true is required to publish canonical Global Core or Domain ontologies.',
        400,
        'MANUAL_REVIEW_REQUIRED'
      );
    }

    let parentTypes: Map<string, OntologyTypeDefinition> | undefined;
    let parentPreds: Map<string, OntologyPredicateDefinition> | undefined;
    if (ont.parentOntologyId) {
      const parentChain = await this.resolveChainInternal(ont.parentOntologyId, ont.tenantScope);
      parentTypes = parentChain.typesByUri;
      parentPreds = parentChain.predicatesByUri;
    }

    const validation = validateOntologyDefinition({
      level: ont.level,
      tenantScope: ont.tenantScope,
      domainKey: ont.domainKey,
      definition: ver.definition,
      parentTypesByUri: parentTypes,
      parentPredicatesByUri: parentPreds,
    });
    if (!validation.valid) {
      throw new GieError(
        'Ontology draft failed validation and cannot be published.',
        422,
        'ONTOLOGY_VALIDATION_FAILED',
        validation.issues
      );
    }

    const now = new Date().toISOString();
    const shacl = generateShaclTurtle(ver.definition, ver.semver);
    const hash = computeOntologyHash(ver.definition);
    const prevVersionId = ont.activeVersionId;
    const meta = actorMeta(actor);

    await this.store.runInTransaction(async () => {
      await this.store.markVersionPublished({
        versionId: ver.versionId,
        shaclShapesTtl: shacl,
        contentHashSha256: hash,
        publishedByUserId: actor.userId ?? meta.actorId,
        publishedAt: now,
      });
      await this.store.indexVersionCatalog(ver, now);
      await this.store.setActiveVersion(ontologyId, ver.versionId, now);
      await this.store.recordAudit({
        auditId: newId('gaud'),
        tenantScope: ont.tenantScope,
        ontologyId,
        versionId: ver.versionId,
        action: 'ontology.version_published',
        actorType: meta.actorType,
        actorId: meta.actorId,
        previousVersionId: prevVersionId,
        newVersionId: ver.versionId,
        reason: params.releaseNotes?.trim() || ver.releaseNotes || 'Published validated version.',
        metadata: {semver: ver.semver, contentHashSha256: hash, manualReviewConfirmed: Boolean(params.manualReviewConfirmed)},
        createdAt: now,
      });
    });

    const updatedOnt = (await this.store.getOntologyById(ontologyId))!;
    const updatedVer = (await this.store.getVersionById(versionId))!;
    return {ontology: updatedOnt, version: updatedVer};
  }

  async rollbackToVersion(
    ontologyId: string,
    targetVersionId: string,
    reason: string,
    actor: GieActor
  ): Promise<{ontology: OntologyRecord; previousVersionId: string | null; activeVersion: OntologyVersionRecord}> {
    await this.ensureSeeded();
    const ont = await this.store.getOntologyById(ontologyId);
    if (!ont) throw new GieError('Ontology not found.', 404, 'ONTOLOGY_NOT_FOUND');
    this.assertCanMutateOntology(ont, actor);

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      throw new GieError('A rollback reason (minimum 5 characters) is required.', 400, 'ROLLBACK_REASON_REQUIRED');
    }

    const target = await this.store.getVersionById(targetVersionId);
    if (!target || target.ontologyId !== ontologyId) {
      throw new GieError('Target rollback version not found.', 404, 'VERSION_NOT_FOUND');
    }
    if (target.status === 'draft') {
      throw new GieError('Cannot roll back to an unpublished draft version.', 409, 'CANNOT_ROLLBACK_TO_DRAFT');
    }
    if (ont.activeVersionId === targetVersionId) {
      throw new GieError('Target version is already active.', 409, 'ALREADY_ACTIVE');
    }

    const now = new Date().toISOString();
    const prevVersionId = ont.activeVersionId;
    const meta = actorMeta(actor);

    await this.store.runInTransaction(async () => {
      if (prevVersionId) {
        await this.store.markVersionRolledBack(prevVersionId, targetVersionId);
      }
      await this.store.restoreVersionStatusPublished(targetVersionId);
      await this.store.setActiveVersion(ontologyId, targetVersionId, now);
      await this.store.recordAudit({
        auditId: newId('gaud'),
        tenantScope: ont.tenantScope,
        ontologyId,
        versionId: targetVersionId,
        action: 'ontology.rolled_back',
        actorType: meta.actorType,
        actorId: meta.actorId,
        previousVersionId: prevVersionId,
        newVersionId: targetVersionId,
        reason: trimmedReason,
        metadata: {targetSemver: target.semver},
        createdAt: now,
      });
    });

    const updatedOnt = (await this.store.getOntologyById(ontologyId))!;
    const activeVersion = (await this.store.getVersionById(targetVersionId))!;
    return {ontology: updatedOnt, previousVersionId: prevVersionId, activeVersion};
  }

  // ---- Source Rights & Policy Registry ----

  async listSourcePolicies(actor: GieActor): Promise<SourcePolicyRecord[]> {
    await this.ensureSeeded();
    return this.store.listSourcePolicies(tenantScopeFor(actor.tenantId));
  }

  async getSourcePolicy(policyId: string, actor: GieActor): Promise<SourcePolicyRecord> {
    await this.ensureSeeded();
    const policy = await this.store.getSourcePolicyById(policyId);
    if (!policy) throw new GieError('Source policy not found.', 404, 'POLICY_NOT_FOUND');
    if (policy.tenantScope !== 'global' && policy.tenantScope !== tenantScopeFor(actor.tenantId)) {
      throw new GieError('Source policy not found.', 404, 'POLICY_NOT_FOUND');
    }
    return policy;
  }

  async createSourcePolicy(
    input: Omit<SourcePolicyRecord, 'policyId' | 'createdByUserId' | 'createdAt' | 'updatedAt' | 'tenantScope'> & {
      scope?: 'global' | 'tenant';
    },
    actor: GieActor
  ): Promise<SourcePolicyRecord> {
    await this.ensureSeeded();
    const isGlobal = input.scope === 'global';
    if (isGlobal && !actor.isPlatformAdmin) {
      throw new GieError('Platform admin privileges required for global source policies.', 403, 'ADMIN_REQUIRED');
    }
    if (!isGlobal && !isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role required for tenant source policies.', 403, 'INSUFFICIENT_ROLE');
    }

    if (input.sourceUrl && !isValidHttpUrl(input.sourceUrl)) {
      throw new GieError('sourceUrl must be a valid http or https URL.', 400, 'INVALID_URL');
    }
    if (input.tosUrl && !isValidHttpUrl(input.tosUrl)) {
      throw new GieError('tosUrl must be a valid http or https URL.', 400, 'INVALID_URL');
    }

    const tenantScope = isGlobal ? 'global' : tenantScopeFor(actor.tenantId);
    const existing = await this.store.getSourcePolicyByKey(tenantScope, input.sourceKey);
    if (existing) {
      throw new GieError(`Source policy "${input.sourceKey}" already exists in this scope.`, 409, 'POLICY_EXISTS');
    }

    const now = new Date().toISOString();
    const rec: SourcePolicyRecord = {
      policyId: newId('gpol'),
      sourceKey: input.sourceKey,
      displayName: input.displayName,
      sourceCategory: input.sourceCategory,
      tenantScope,
      ownerName: input.ownerName,
      sourceUrl: input.sourceUrl ?? null,
      licenceId: input.licenceId,
      copyrightNotice: input.copyrightNotice ?? '',
      tosUrl: input.tosUrl ?? null,
      tosReviewedAt: input.tosReviewedAt ?? null,
      robotsPolicy: input.robotsPolicy,
      privacyClassification: input.privacyClassification,
      legalBasis: input.legalBasis,
      retentionDays: input.retentionDays,
      deletionRequiredOnRevoke: input.deletionRequiredOnRevoke,
      commercialReuseAllowed: input.commercialReuseAllowed,
      aiTrainingEligible: input.aiTrainingEligible,
      rateLimitRps: input.rateLimitRps,
      requiredUserAgent: input.requiredUserAgent ?? null,
      isActive: input.isActive,
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
    };

    await this.store.insertSourcePolicy(rec);
    return rec;
  }

  async updateSourcePolicy(
    policyId: string,
    patch: Partial<SourcePolicyRecord>,
    actor: GieActor
  ): Promise<SourcePolicyRecord> {
    await this.ensureSeeded();
    const current = await this.getSourcePolicy(policyId, actor);
    if (current.tenantScope === 'global' && !actor.isPlatformAdmin) {
      throw new GieError('Platform admin privileges required to update global source policies.', 403, 'ADMIN_REQUIRED');
    }
    if (current.tenantScope !== 'global' && !isOrgAdminRole(actor)) {
      throw new GieError('Organization owner or admin role required.', 403, 'INSUFFICIENT_ROLE');
    }
    if (patch.sourceUrl && !isValidHttpUrl(patch.sourceUrl)) {
      throw new GieError('sourceUrl must be a valid http or https URL.', 400, 'INVALID_URL');
    }
    if (patch.tosUrl && !isValidHttpUrl(patch.tosUrl)) {
      throw new GieError('tosUrl must be a valid http or https URL.', 400, 'INVALID_URL');
    }
    await this.store.updateSourcePolicy(policyId, patch, new Date().toISOString());
    return (await this.store.getSourcePolicyById(policyId))!;
  }
}
