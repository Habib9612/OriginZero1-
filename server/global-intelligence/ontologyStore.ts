/**
 * OriginZero GIE-02 — Dual-Driver Ontology & Source Policy Store (SQLite & PostgreSQL).
 *
 * Strictly additive: creates and accesses ONLY `gid_*` tables.
 * Never touches `mi_kg_entities`, `mi_kg_edges`, or `mi_chunk_embeddings`.
 */
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../db/index.ts';
import type {PersistentDatabase} from '../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../db/postgresAdapter.ts';
import {
  GieError,
  type OntologyAuditEventRecord,
  type OntologyDefinition,
  type OntologyLevel,
  type OntologyRecord,
  type OntologyVersionRecord,
  type OntologyVersionStatus,
  type PrivacyClassification,
  type RobotsPolicy,
  type SourceCategory,
  type SourceLegalBasis,
  type SourcePolicyRecord,
} from './types.ts';

export const SQLITE_GIE_UP_SQL = `
CREATE TABLE IF NOT EXISTS gid_ontologies (
  ontology_id TEXT PRIMARY KEY,
  level TEXT NOT NULL CHECK (level IN ('core', 'domain', 'customer')),
  namespace_uri TEXT NOT NULL UNIQUE,
  domain_key TEXT,
  tenant_scope TEXT NOT NULL,
  parent_ontology_id TEXT,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  active_version_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gid_ontologies_scope ON gid_ontologies(tenant_scope, level, is_active);
CREATE INDEX IF NOT EXISTS idx_gid_ontologies_parent ON gid_ontologies(parent_ontology_id);

CREATE TABLE IF NOT EXISTS gid_ontology_versions (
  version_id TEXT PRIMARY KEY,
  ontology_id TEXT NOT NULL REFERENCES gid_ontologies(ontology_id) ON DELETE CASCADE,
  semver TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'deprecated', 'rolled_back')),
  parent_version_id TEXT,
  definition_json TEXT NOT NULL,
  shacl_shapes_ttl TEXT NOT NULL DEFAULT '',
  content_hash_sha256 TEXT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  published_by_user_id TEXT,
  published_at TEXT,
  rolled_back_from_version_id TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_ontology_versions_semver ON gid_ontology_versions(ontology_id, semver);
CREATE INDEX IF NOT EXISTS idx_gid_ontology_versions_status ON gid_ontology_versions(ontology_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS gid_ontology_types (
  type_row_id TEXT PRIMARY KEY,
  ontology_id TEXT NOT NULL REFERENCES gid_ontologies(ontology_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES gid_ontology_versions(version_id) ON DELETE CASCADE,
  type_key TEXT NOT NULL,
  uri TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('domain_entity', 'event', 'artifact', 'epistemic_meta', 'analytical_meta')),
  parent_type_uri TEXT,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  properties_json TEXT NOT NULL DEFAULT '[]',
  is_abstract INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_ontology_types_version_key ON gid_ontology_types(version_id, type_key);
CREATE INDEX IF NOT EXISTS idx_gid_ontology_types_uri ON gid_ontology_types(uri);

CREATE TABLE IF NOT EXISTS gid_ontology_predicates (
  predicate_row_id TEXT PRIMARY KEY,
  ontology_id TEXT NOT NULL REFERENCES gid_ontologies(ontology_id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES gid_ontology_versions(version_id) ON DELETE CASCADE,
  predicate_key TEXT NOT NULL,
  uri TEXT NOT NULL,
  predicate_kind TEXT NOT NULL CHECK (predicate_kind IN ('domain', 'taxonomic', 'epistemic', 'provenance')),
  domain_uris_json TEXT NOT NULL DEFAULT '[]',
  range_uris_json TEXT NOT NULL DEFAULT '[]',
  cardinality TEXT NOT NULL DEFAULT 'many_to_many' CHECK (cardinality IN ('one_to_one', 'one_to_many', 'many_to_one', 'many_to_many')),
  inverse_predicate_uri TEXT,
  is_temporal INTEGER NOT NULL DEFAULT 1,
  requires_verified_for_auto INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_ontology_predicates_version_key ON gid_ontology_predicates(version_id, predicate_key);
CREATE INDEX IF NOT EXISTS idx_gid_ontology_predicates_uri ON gid_ontology_predicates(uri);

CREATE TABLE IF NOT EXISTS gid_ontology_audit_events (
  audit_id TEXT PRIMARY KEY,
  tenant_scope TEXT NOT NULL,
  ontology_id TEXT,
  version_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  previous_version_id TEXT,
  new_version_id TEXT,
  reason TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gid_ontology_audit_scope ON gid_ontology_audit_events(tenant_scope, ontology_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gid_source_policies (
  policy_id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  source_category TEXT NOT NULL CHECK (source_category IN ('regulatory', 'scientific', 'open_web', 'archive', 'customer_connector', 'upload')),
  tenant_scope TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  source_url TEXT,
  licence_id TEXT NOT NULL,
  copyright_notice TEXT NOT NULL DEFAULT '',
  tos_url TEXT,
  tos_reviewed_at TEXT,
  robots_policy TEXT NOT NULL DEFAULT 'strict_respect' CHECK (robots_policy IN ('strict_respect', 'api_contract', 'customer_authorized', 'not_applicable')),
  privacy_classification TEXT NOT NULL DEFAULT 'potential_pii_redact' CHECK (privacy_classification IN ('none', 'public_figures_only', 'potential_pii_redact', 'prohibited')),
  legal_basis TEXT NOT NULL CHECK (legal_basis IN ('public_domain', 'open_licence', 'contractual_consent', 'customer_controller')),
  retention_days INTEGER NOT NULL DEFAULT 365,
  deletion_required_on_revoke INTEGER NOT NULL DEFAULT 1,
  commercial_reuse_allowed INTEGER NOT NULL DEFAULT 0,
  ai_training_eligible INTEGER NOT NULL DEFAULT 0,
  rate_limit_rps REAL NOT NULL DEFAULT 1,
  required_user_agent TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gid_source_policies_scope_key ON gid_source_policies(tenant_scope, source_key);
CREATE INDEX IF NOT EXISTS idx_gid_source_policies_active ON gid_source_policies(tenant_scope, is_active, commercial_reuse_allowed);
`;

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

const initializedSqliteDbs = new WeakSet<DatabaseSync>();

function ensureSqliteGieSchema(db: DatabaseSync): void {
  if (initializedSqliteDbs.has(db)) return;
  db.exec(SQLITE_GIE_UP_SQL);
  initializedSqliteDbs.add(db);
}

function toPgSql(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapOntologyRow(r: Record<string, unknown>): OntologyRecord {
  return {
    ontologyId: String(r.ontology_id),
    level: String(r.level) as OntologyLevel,
    namespaceUri: String(r.namespace_uri),
    domainKey: r.domain_key ? String(r.domain_key) : null,
    tenantScope: String(r.tenant_scope),
    parentOntologyId: r.parent_ontology_id ? String(r.parent_ontology_id) : null,
    displayName: String(r.display_name),
    description: String(r.description ?? ''),
    activeVersionId: r.active_version_id ? String(r.active_version_id) : null,
    isActive: Number(r.is_active) === 1 || r.is_active === true,
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapVersionRow(r: Record<string, unknown>): OntologyVersionRecord {
  return {
    versionId: String(r.version_id),
    ontologyId: String(r.ontology_id),
    semver: String(r.semver),
    status: String(r.status) as OntologyVersionStatus,
    parentVersionId: r.parent_version_id ? String(r.parent_version_id) : null,
    definition: safeJsonParse<OntologyDefinition>(r.definition_json, {
      namespaceUri: '',
      types: [],
      predicates: [],
    }),
    shaclShapesTtl: String(r.shacl_shapes_ttl ?? ''),
    contentHashSha256: String(r.content_hash_sha256),
    releaseNotes: String(r.release_notes ?? ''),
    publishedByUserId: r.published_by_user_id ? String(r.published_by_user_id) : null,
    publishedAt: r.published_at ? String(r.published_at) : null,
    rolledBackFromVersionId: r.rolled_back_from_version_id ? String(r.rolled_back_from_version_id) : null,
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
  };
}

function mapAuditRow(r: Record<string, unknown>): OntologyAuditEventRecord {
  return {
    auditId: String(r.audit_id),
    tenantScope: String(r.tenant_scope),
    ontologyId: r.ontology_id ? String(r.ontology_id) : null,
    versionId: r.version_id ? String(r.version_id) : null,
    action: String(r.action),
    actorType: String(r.actor_type) as OntologyAuditEventRecord['actorType'],
    actorId: String(r.actor_id),
    previousVersionId: r.previous_version_id ? String(r.previous_version_id) : null,
    newVersionId: r.new_version_id ? String(r.new_version_id) : null,
    reason: String(r.reason ?? ''),
    metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json, {}),
    createdAt: String(r.created_at),
  };
}

function mapPolicyRow(r: Record<string, unknown>): SourcePolicyRecord {
  return {
    policyId: String(r.policy_id),
    sourceKey: String(r.source_key),
    displayName: String(r.display_name),
    sourceCategory: String(r.source_category) as SourceCategory,
    tenantScope: String(r.tenant_scope),
    ownerName: String(r.owner_name),
    sourceUrl: r.source_url ? String(r.source_url) : null,
    licenceId: String(r.licence_id),
    copyrightNotice: String(r.copyright_notice ?? ''),
    tosUrl: r.tos_url ? String(r.tos_url) : null,
    tosReviewedAt: r.tos_reviewed_at ? String(r.tos_reviewed_at) : null,
    robotsPolicy: String(r.robots_policy) as RobotsPolicy,
    privacyClassification: String(r.privacy_classification) as PrivacyClassification,
    legalBasis: String(r.legal_basis) as SourceLegalBasis,
    retentionDays: Number(r.retention_days),
    deletionRequiredOnRevoke: Number(r.deletion_required_on_revoke) === 1 || r.deletion_required_on_revoke === true,
    commercialReuseAllowed: Number(r.commercial_reuse_allowed) === 1 || r.commercial_reuse_allowed === true,
    aiTrainingEligible: Number(r.ai_training_eligible) === 1 || r.ai_training_eligible === true,
    rateLimitRps: Number(r.rate_limit_rps),
    requiredUserAgent: r.required_user_agent ? String(r.required_user_agent) : null,
    isActive: Number(r.is_active) === 1 || r.is_active === true,
    createdByUserId: r.created_by_user_id ? String(r.created_by_user_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class OntologyStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      ensureSqliteGieSchema(this.explicitSqlite);
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync; db?: DatabaseSync};
    const raw = (pDb as any).rawDb ?? (pDb as any).db;
    if (!raw) {
      throw new GieError('Database handle unavailable for Global Intelligence Engine.', 503, 'DB_UNAVAILABLE');
    }
    ensureSqliteGieSchema(raw);
    return {driver: 'sqlite', db: raw};
  }

  private async queryAll(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      const res = await backend.db.executeQuery(toPgSql(sql), params);
      return (res.rows ?? []) as Record<string, unknown>[];
    }
    return backend.db.prepare(sql).all(...(params as any[])) as Record<string, unknown>[];
  }

  private async queryOne(sql: string, params: unknown[] = []): Promise<Record<string, unknown> | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private async execute(sql: string, params: unknown[] = []): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      await backend.db.executeQuery(toPgSql(sql), params);
      return;
    }
    backend.db.prepare(sql).run(...(params as any[]));
  }

  async runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      return backend.db.runInTransaction(fn);
    }
    backend.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      backend.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        backend.db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  // ---- Ontologies ----

  async getOntologyById(ontologyId: string): Promise<OntologyRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_ontologies WHERE ontology_id = ?`, [ontologyId]);
    return row ? mapOntologyRow(row) : null;
  }

  async getOntologyByNamespace(namespaceUri: string): Promise<OntologyRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_ontologies WHERE namespace_uri = ?`, [namespaceUri]);
    return row ? mapOntologyRow(row) : null;
  }

  async listOntologiesForTenant(tenantScope: string, includeAllGlobal = true): Promise<OntologyRecord[]> {
    if (includeAllGlobal) {
      const rows = await this.queryAll(
        `SELECT * FROM gid_ontologies WHERE (tenant_scope = 'global' OR tenant_scope = ?) AND is_active = 1 ORDER BY level ASC, ontology_id ASC`,
        [tenantScope]
      );
      return rows.map(mapOntologyRow);
    }
    const rows = await this.queryAll(
      `SELECT * FROM gid_ontologies WHERE tenant_scope = ? AND is_active = 1 ORDER BY ontology_id ASC`,
      [tenantScope]
    );
    return rows.map(mapOntologyRow);
  }

  async insertOntology(rec: OntologyRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_ontologies (
        ontology_id, level, namespace_uri, domain_key, tenant_scope, parent_ontology_id,
        display_name, description, active_version_id, is_active, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rec.ontologyId,
        rec.level,
        rec.namespaceUri,
        rec.domainKey,
        rec.tenantScope,
        rec.parentOntologyId,
        rec.displayName,
        rec.description,
        rec.activeVersionId,
        rec.isActive ? 1 : 0,
        rec.createdByUserId,
        rec.createdAt,
        rec.updatedAt,
      ]
    );
  }

  async setActiveVersion(ontologyId: string, versionId: string, updatedAt: string): Promise<void> {
    await this.execute(
      `UPDATE gid_ontologies SET active_version_id = ?, updated_at = ? WHERE ontology_id = ?`,
      [versionId, updatedAt, ontologyId]
    );
  }

  // ---- Versions ----

  async getVersionById(versionId: string): Promise<OntologyVersionRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_ontology_versions WHERE version_id = ?`, [versionId]);
    return row ? mapVersionRow(row) : null;
  }

  async getVersionBySemver(ontologyId: string, semver: string): Promise<OntologyVersionRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM gid_ontology_versions WHERE ontology_id = ? AND semver = ?`,
      [ontologyId, semver]
    );
    return row ? mapVersionRow(row) : null;
  }

  async listVersions(ontologyId: string): Promise<OntologyVersionRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_ontology_versions WHERE ontology_id = ? ORDER BY created_at DESC`,
      [ontologyId]
    );
    return rows.map(mapVersionRow);
  }

  async insertVersion(v: OntologyVersionRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_ontology_versions (
        version_id, ontology_id, semver, status, parent_version_id, definition_json,
        shacl_shapes_ttl, content_hash_sha256, release_notes, published_by_user_id,
        published_at, rolled_back_from_version_id, created_by_user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        v.versionId,
        v.ontologyId,
        v.semver,
        v.status,
        v.parentVersionId,
        JSON.stringify(v.definition),
        v.shaclShapesTtl,
        v.contentHashSha256,
        v.releaseNotes,
        v.publishedByUserId,
        v.publishedAt,
        v.rolledBackFromVersionId,
        v.createdByUserId,
        v.createdAt,
      ]
    );
  }

  async markVersionPublished(params: {
    versionId: string;
    shaclShapesTtl: string;
    contentHashSha256: string;
    publishedByUserId: string | null;
    publishedAt: string;
  }): Promise<void> {
    await this.execute(
      `UPDATE gid_ontology_versions
       SET status = 'published', shacl_shapes_ttl = ?, content_hash_sha256 = ?, published_by_user_id = ?, published_at = ?
       WHERE version_id = ? AND status = 'draft'`,
      [
        params.shaclShapesTtl,
        params.contentHashSha256,
        params.publishedByUserId,
        params.publishedAt,
        params.versionId,
      ]
    );
  }

  async markVersionRolledBack(versionId: string, rolledBackFromVersionId: string): Promise<void> {
    await this.execute(
      `UPDATE gid_ontology_versions SET status = 'rolled_back', rolled_back_from_version_id = ? WHERE version_id = ?`,
      [rolledBackFromVersionId, versionId]
    );
  }

  async restoreVersionStatusPublished(versionId: string): Promise<void> {
    await this.execute(
      `UPDATE gid_ontology_versions SET status = 'published' WHERE version_id = ?`,
      [versionId]
    );
  }

  async indexVersionCatalog(v: OntologyVersionRecord, createdAt: string): Promise<void> {
    // Idempotent replace for draft->published indexing ONLY
    await this.execute(`DELETE FROM gid_ontology_types WHERE version_id = ?`, [v.versionId]);
    await this.execute(`DELETE FROM gid_ontology_predicates WHERE version_id = ?`, [v.versionId]);

    for (const t of v.definition.types) {
      await this.execute(
        `INSERT INTO gid_ontology_types (
          type_row_id, ontology_id, version_id, type_key, uri, category,
          parent_type_uri, label, description, properties_json, is_abstract, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `gtype_${v.versionId}_${t.typeKey}`,
          v.ontologyId,
          v.versionId,
          t.typeKey,
          t.uri,
          t.category,
          t.parentTypeUri,
          t.label,
          t.description,
          JSON.stringify(t.properties ?? []),
          t.isAbstract ? 1 : 0,
          createdAt,
        ]
      );
    }

    for (const p of v.definition.predicates) {
      await this.execute(
        `INSERT INTO gid_ontology_predicates (
          predicate_row_id, ontology_id, version_id, predicate_key, uri, predicate_kind,
          domain_uris_json, range_uris_json, cardinality, inverse_predicate_uri,
          is_temporal, requires_verified_for_auto, label, description, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `gpred_${v.versionId}_${p.predicateKey}`,
          v.ontologyId,
          v.versionId,
          p.predicateKey,
          p.uri,
          p.predicateKind,
          JSON.stringify(p.domainUris ?? []),
          JSON.stringify(p.rangeUris ?? []),
          p.cardinality,
          p.inversePredicateUri ?? null,
          p.isTemporal ? 1 : 0,
          p.requiresVerifiedForAuto ? 1 : 0,
          p.label,
          p.description,
          createdAt,
        ]
      );
    }
  }

  // ---- Audit trail (append-only) ----

  async recordAudit(ev: OntologyAuditEventRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_ontology_audit_events (
        audit_id, tenant_scope, ontology_id, version_id, action, actor_type, actor_id,
        previous_version_id, new_version_id, reason, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ev.auditId,
        ev.tenantScope,
        ev.ontologyId,
        ev.versionId,
        ev.action,
        ev.actorType,
        ev.actorId,
        ev.previousVersionId,
        ev.newVersionId,
        ev.reason,
        JSON.stringify(ev.metadata ?? {}),
        ev.createdAt,
      ]
    );
  }

  async listAuditEvents(ontologyId: string, tenantScope: string, limit = 50): Promise<OntologyAuditEventRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = await this.queryAll(
      `SELECT * FROM gid_ontology_audit_events
       WHERE ontology_id = ? AND (tenant_scope = 'global' OR tenant_scope = ?)
       ORDER BY created_at DESC LIMIT ?`,
      [ontologyId, tenantScope, safeLimit]
    );
    return rows.map(mapAuditRow);
  }

  // ---- Source Rights Policies ----

  async listSourcePolicies(tenantScope: string): Promise<SourcePolicyRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM gid_source_policies
       WHERE tenant_scope = 'global' OR tenant_scope = ?
       ORDER BY tenant_scope ASC, source_key ASC`,
      [tenantScope]
    );
    return rows.map(mapPolicyRow);
  }

  async getSourcePolicyById(policyId: string): Promise<SourcePolicyRecord | null> {
    const row = await this.queryOne(`SELECT * FROM gid_source_policies WHERE policy_id = ?`, [policyId]);
    return row ? mapPolicyRow(row) : null;
  }

  async getSourcePolicyByKey(tenantScope: string, sourceKey: string): Promise<SourcePolicyRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM gid_source_policies WHERE tenant_scope = ? AND source_key = ?`,
      [tenantScope, sourceKey]
    );
    return row ? mapPolicyRow(row) : null;
  }

  async insertSourcePolicy(p: SourcePolicyRecord): Promise<void> {
    await this.execute(
      `INSERT INTO gid_source_policies (
        policy_id, source_key, display_name, source_category, tenant_scope, owner_name,
        source_url, licence_id, copyright_notice, tos_url, tos_reviewed_at, robots_policy,
        privacy_classification, legal_basis, retention_days, deletion_required_on_revoke,
        commercial_reuse_allowed, ai_training_eligible, rate_limit_rps, required_user_agent,
        is_active, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        p.policyId,
        p.sourceKey,
        p.displayName,
        p.sourceCategory,
        p.tenantScope,
        p.ownerName,
        p.sourceUrl,
        p.licenceId,
        p.copyrightNotice,
        p.tosUrl,
        p.tosReviewedAt,
        p.robotsPolicy,
        p.privacyClassification,
        p.legalBasis,
        p.retentionDays,
        p.deletionRequiredOnRevoke ? 1 : 0,
        p.commercialReuseAllowed ? 1 : 0,
        p.aiTrainingEligible ? 1 : 0,
        p.rateLimitRps,
        p.requiredUserAgent,
        p.isActive ? 1 : 0,
        p.createdByUserId,
        p.createdAt,
        p.updatedAt,
      ]
    );
  }

  async updateSourcePolicy(policyId: string, fields: Partial<SourcePolicyRecord>, updatedAt: string): Promise<void> {
    const current = await this.getSourcePolicyById(policyId);
    if (!current) {
      throw new GieError('Source policy not found.', 404, 'POLICY_NOT_FOUND');
    }
    const merged: SourcePolicyRecord = {
      ...current,
      ...fields,
      policyId: current.policyId,
      sourceKey: current.sourceKey,
      tenantScope: current.tenantScope,
      updatedAt,
    };
    await this.execute(
      `UPDATE gid_source_policies SET
        display_name = ?, owner_name = ?, source_url = ?, licence_id = ?, copyright_notice = ?,
        tos_url = ?, tos_reviewed_at = ?, robots_policy = ?, privacy_classification = ?,
        legal_basis = ?, retention_days = ?, deletion_required_on_revoke = ?,
        commercial_reuse_allowed = ?, ai_training_eligible = ?, rate_limit_rps = ?,
        required_user_agent = ?, is_active = ?, updated_at = ?
       WHERE policy_id = ?`,
      [
        merged.displayName,
        merged.ownerName,
        merged.sourceUrl,
        merged.licenceId,
        merged.copyrightNotice,
        merged.tosUrl,
        merged.tosReviewedAt,
        merged.robotsPolicy,
        merged.privacyClassification,
        merged.legalBasis,
        merged.retentionDays,
        merged.deletionRequiredOnRevoke ? 1 : 0,
        merged.commercialReuseAllowed ? 1 : 0,
        merged.aiTrainingEligible ? 1 : 0,
        merged.rateLimitRps,
        merged.requiredUserAgent,
        merged.isActive ? 1 : 0,
        merged.updatedAt,
        policyId,
      ]
    );
  }
}
