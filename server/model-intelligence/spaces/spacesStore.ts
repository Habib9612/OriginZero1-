/**
 * OriginZero Model Intelligence — Spaces, Permissions & Governance Dual-Driver Store.
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {applySqliteVaultSchema} from '../vault/vaultStore.ts';
import {applySqliteExtractionSchema} from '../extraction/extractionStore.ts';
import type {
  AccessAuditRecord,
  AccessPurpose,
  AvailableVaultDocument,
  GovernanceDecision,
  GovernancePolicy,
  GovernanceState,
  KnowledgeSpace,
  RedactionResultRecord,
  RedactionRule,
  ResourceAccessLevel,
  ResourcePermission,
  ResourceType,
  SpaceDocumentMembership,
  SpaceStatus,
  SubjectType,
} from './types.ts';
import {SpacesError} from './types.ts';

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

const SENSITIVE_AUDIT_KEYS = new Set([
  'content',
  'contenttext',
  'contentjson',
  'rawtext',
  'text',
  'body',
  'secret',
  'password',
  'token',
  'redactedblocks',
  'originalcontent',
]);

function sanitizeAuditMetadata(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!meta || typeof meta !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_AUDIT_KEYS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

export const SQLITE_SPACES_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_knowledge_spaces (
  space_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  project_scope TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  configuration_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_mi_spaces_tenant
  ON mi_knowledge_spaces(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_spaces_project
  ON mi_knowledge_spaces(tenant_id, project_id, status);

CREATE TABLE IF NOT EXISTS mi_space_documents (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL REFERENCES mi_raw_artifacts(artifact_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL REFERENCES mi_artifact_versions(version_id) ON DELETE CASCADE,
  extraction_id TEXT REFERENCES mi_extractions(extraction_id) ON DELETE SET NULL,
  governance_state TEXT NOT NULL DEFAULT 'INCLUDED',
  is_redacted INTEGER NOT NULL DEFAULT 0,
  is_training_blocked INTEGER NOT NULL DEFAULT 0,
  added_by_user_id TEXT,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(space_id, artifact_version_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_space_docs_space
  ON mi_space_documents(space_id, added_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_space_docs_artifact
  ON mi_space_documents(tenant_id, artifact_id);
CREATE INDEX IF NOT EXISTS idx_mi_space_docs_gov
  ON mi_space_documents(space_id, governance_state, is_training_blocked);

CREATE TABLE IF NOT EXISTS mi_resource_permissions (
  permission_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  access_level TEXT NOT NULL,
  granted_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, resource_type, resource_id, subject_type, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_perm_resource
  ON mi_resource_permissions(tenant_id, resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_mi_perm_subject
  ON mi_resource_permissions(tenant_id, subject_type, subject_id);

CREATE TABLE IF NOT EXISTS mi_governance_policies (
  policy_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  policy_name TEXT NOT NULL,
  default_inclusion_state TEXT NOT NULL DEFAULT 'INCLUDED',
  default_training_blocked INTEGER NOT NULL DEFAULT 0,
  auto_redaction_enabled INTEGER NOT NULL DEFAULT 0,
  rules_config_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_gov_policies
  ON mi_governance_policies(tenant_id, space_id);

CREATE TABLE IF NOT EXISTS mi_governance_decisions (
  decision_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  artifact_id TEXT NOT NULL,
  artifact_version_id TEXT NOT NULL,
  block_id TEXT,
  inclusion_state TEXT NOT NULL,
  is_redacted INTEGER NOT NULL DEFAULT 0,
  is_training_blocked INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  decided_by_user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_gov_decisions
  ON mi_governance_decisions(tenant_id, space_id, artifact_version_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_redaction_rules (
  rule_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  rule_name TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  pattern TEXT NOT NULL,
  mask_replacement TEXT NOT NULL DEFAULT '[REDACTED]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_redaction_rules
  ON mi_redaction_rules(tenant_id, space_id, is_active);

CREATE TABLE IF NOT EXISTS mi_redaction_results (
  result_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES mi_knowledge_spaces(space_id) ON DELETE CASCADE,
  artifact_version_id TEXT NOT NULL,
  extraction_id TEXT NOT NULL,
  transformation_version INTEGER NOT NULL DEFAULT 1,
  rules_applied_json TEXT NOT NULL DEFAULT '[]',
  redacted_blocks_json TEXT NOT NULL DEFAULT '[]',
  total_replacements INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(space_id, artifact_version_id, transformation_version)
);

CREATE INDEX IF NOT EXISTS idx_mi_redaction_results
  ON mi_redaction_results(tenant_id, space_id, artifact_version_id);

CREATE TABLE IF NOT EXISTS mi_access_audit (
  audit_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  space_id TEXT,
  artifact_version_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'retrieval',
  decision TEXT NOT NULL,
  denial_reason TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_access_audit_tenant_space
  ON mi_access_audit(tenant_id, space_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_access_audit_action
  ON mi_access_audit(tenant_id, action, created_at DESC);
`;

export const SQLITE_SPACES_DOWN_SQL = `
DROP TABLE IF EXISTS mi_access_audit;
DROP TABLE IF EXISTS mi_redaction_results;
DROP TABLE IF EXISTS mi_redaction_rules;
DROP TABLE IF EXISTS mi_governance_decisions;
DROP TABLE IF EXISTS mi_governance_policies;
DROP TABLE IF EXISTS mi_resource_permissions;
DROP TABLE IF EXISTS mi_space_documents;
DROP TABLE IF EXISTS mi_knowledge_spaces;
`;

export function applySqliteSpacesSchema(db: DatabaseSync): void {
  applySqliteVaultSchema(db);
  applySqliteExtractionSchema(db);
  db.exec(SQLITE_SPACES_UP_SQL);
}

export function rollbackSqliteSpacesSchema(db: DatabaseSync): void {
  db.exec(SQLITE_SPACES_DOWN_SQL);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SpacesStore {
  private readonly injectedSqlite?: DatabaseSync;
  private readonly injectedPg?: PostgresDatabaseAdapter;
  private initializedSqliteConnections = new WeakSet<DatabaseSync>();

  constructor(opts: {sqlite?: DatabaseSync; pg?: PostgresDatabaseAdapter} = {}) {
    this.injectedSqlite = opts.sqlite;
    this.injectedPg = opts.pg;
  }

  resolveBackend():
    | {driver: 'sqlite'; db: DatabaseSync}
    | {driver: 'postgres'; db: PostgresDatabaseAdapter} {
    if (this.injectedPg) {
      return {driver: 'postgres', db: this.injectedPg};
    }
    if (this.injectedSqlite) {
      if (!this.initializedSqliteConnections.has(this.injectedSqlite)) {
        applySqliteSpacesSchema(this.injectedSqlite);
        this.initializedSqliteConnections.add(this.injectedSqlite);
      }
      return {driver: 'sqlite', db: this.injectedSqlite};
    }
    const active = getDatabase();
    if (active.driver === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) throw new Error('PostgreSQL driver active but adapter missing.');
      return {driver: 'postgres', db: pg};
    }
    const sqlite = (active as unknown as PersistentDatabase).getSqliteConnection();
    if (!this.initializedSqliteConnections.has(sqlite)) {
      applySqliteSpacesSchema(sqlite);
      this.initializedSqliteConnections.add(sqlite);
    }
    return {driver: 'sqlite', db: sqlite};
  }

  // ── Knowledge Spaces ────────────────────────────────────────────────────────

  async createSpace(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    description?: string;
    configuration?: Record<string, unknown>;
    createdByUserId?: string | null;
  }): Promise<KnowledgeSpace> {
    const backend = this.resolveBackend();
    const spaceId = `spc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const configJson = JSON.stringify(input.configuration ?? {});
    const projectScope = input.projectId ?? '';

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_knowledge_spaces (
            space_id, tenant_id, project_id, project_scope, name, description, status,
            configuration_json, created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
        )
        .run(
          spaceId,
          input.tenantId,
          input.projectId ?? null,
          projectScope,
          input.name.trim(),
          input.description?.trim() ?? '',
          configJson,
          input.createdByUserId ?? null,
          now,
          now
        );
      return (await this.getSpaceById(input.tenantId, spaceId))!;
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_knowledge_spaces (
        space_id, tenant_id, project_id, project_scope, name, description, status,
        configuration_json, created_by_user_id, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10)`,
      [
        spaceId,
        input.tenantId,
        input.projectId ?? null,
        projectScope,
        input.name.trim(),
        input.description?.trim() ?? '',
        configJson,
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getSpaceById(input.tenantId, spaceId))!;
  }

  async listSpaces(
    tenantId: string,
    options: {
      projectId?: string | null;
      includeArchived?: boolean;
    } = {}
  ): Promise<KnowledgeSpace[]> {
    const backend = this.resolveBackend();
    const statusClause = options.includeArchived
      ? `status IN ('active', 'archived')`
      : `status = 'active'`;

    if (backend.driver === 'sqlite') {
      let sql = `SELECT * FROM mi_knowledge_spaces WHERE tenant_id = ? AND ${statusClause}`;
      const params: any[] = [tenantId];
      if (options.projectId !== undefined) {
        if (options.projectId === null) {
          sql += ` AND (project_id IS NULL OR project_id = '')`;
        } else {
          sql += ` AND project_id = ?`;
          params.push(options.projectId);
        }
      }
      sql += ` ORDER BY updated_at DESC`;
      const rows = backend.db.prepare(sql).all(...params) as any[];
      return Promise.all(rows.map((r) => this.enrichSpaceMetrics(r, backend)));
    }

    let sql = `SELECT * FROM mi_knowledge_spaces WHERE tenant_id = $1 AND ${statusClause}`;
    const params: any[] = [tenantId];
    if (options.projectId !== undefined) {
      if (options.projectId === null) {
        sql += ` AND (project_id IS NULL OR project_id = '')`;
      } else {
        params.push(options.projectId);
        sql += ` AND project_id = $${params.length}`;
      }
    }
    sql += ` ORDER BY updated_at DESC`;
    const res = await backend.db.executeQuery(sql, params);
    return Promise.all(res.rows.map((r) => this.enrichSpaceMetrics(r, backend)));
  }

  async getSpaceById(tenantId: string, spaceId: string): Promise<KnowledgeSpace | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT * FROM mi_knowledge_spaces WHERE space_id = ? AND tenant_id = ? LIMIT 1`)
        .get(spaceId, tenantId) as any;
      if (!row) return null;
      return this.enrichSpaceMetrics(row, backend);
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_knowledge_spaces WHERE space_id = $1 AND tenant_id = $2 LIMIT 1`,
      [spaceId, tenantId]
    );
    if (!res.rows[0]) return null;
    return this.enrichSpaceMetrics(res.rows[0], backend);
  }

  async updateSpace(
    tenantId: string,
    spaceId: string,
    patch: {
      name?: string;
      description?: string;
      status?: SpaceStatus;
      configuration?: Record<string, unknown>;
    }
  ): Promise<KnowledgeSpace | null> {
    const backend = this.resolveBackend();
    const existing = await this.getSpaceById(tenantId, spaceId);
    if (!existing) return null;

    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    const nextDesc = patch.description !== undefined ? patch.description.trim() : existing.description;
    const nextStatus = patch.status ?? existing.status;
    const nextConfig = patch.configuration
      ? JSON.stringify({...existing.configuration, ...patch.configuration})
      : JSON.stringify(existing.configuration);
    const now = new Date().toISOString();
    const deletedAt = nextStatus === 'deleted' ? now : null;

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `UPDATE mi_knowledge_spaces SET
            name = ?, description = ?, status = ?, configuration_json = ?, updated_at = ?, deleted_at = ?
           WHERE space_id = ? AND tenant_id = ?`
        )
        .run(nextName, nextDesc, nextStatus, nextConfig, now, deletedAt, spaceId, tenantId);
      return this.getSpaceById(tenantId, spaceId);
    }

    await backend.db.executeQuery(
      `UPDATE mi_knowledge_spaces SET
        name = $1, description = $2, status = $3, configuration_json = $4, updated_at = $5, deleted_at = $6
       WHERE space_id = $7 AND tenant_id = $8`,
      [nextName, nextDesc, nextStatus, nextConfig, now, deletedAt, spaceId, tenantId]
    );
    return this.getSpaceById(tenantId, spaceId);
  }

  async deleteSpace(
    tenantId: string,
    spaceId: string,
    mode: 'archive' | 'soft_delete' | 'hard_delete' = 'soft_delete'
  ): Promise<boolean> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();

    if (mode === 'archive') {
      const updated = await this.updateSpace(tenantId, spaceId, {status: 'archived'});
      return !!updated;
    }

    if (mode === 'soft_delete') {
      const updated = await this.updateSpace(tenantId, spaceId, {status: 'deleted'});
      return !!updated;
    }

    // Hard delete: cascade drops space and its memberships/governance without touching raw vault artifacts
    if (backend.driver === 'sqlite') {
      const res = backend.db
        .prepare(`DELETE FROM mi_knowledge_spaces WHERE space_id = ? AND tenant_id = ?`)
        .run(spaceId, tenantId);
      return res.changes > 0;
    }

    const res = await backend.db.executeQuery(
      `DELETE FROM mi_knowledge_spaces WHERE space_id = $1 AND tenant_id = $2`,
      [spaceId, tenantId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  private async enrichSpaceMetrics(
    row: any,
    backend: {driver: 'sqlite'; db: DatabaseSync} | {driver: 'postgres'; db: PostgresDatabaseAdapter}
  ): Promise<KnowledgeSpace> {
    const spaceId = String(row.space_id);
    let docCount = 0;
    let byteSum = 0;

    if (backend.driver === 'sqlite') {
      const docStat = backend.db
        .prepare(
          `SELECT COUNT(*) as count, COALESCE(SUM(v.byte_size), 0) as byte_sum
           FROM mi_space_documents sd
           JOIN mi_artifact_versions v ON v.version_id = sd.artifact_version_id
           WHERE sd.space_id = ?`
        )
        .get(spaceId) as any;
      if (docStat) {
        docCount = Number(docStat.count ?? 0);
        byteSum = Number(docStat.byte_sum ?? 0);
      }
    } else {
      const res = await backend.db.executeQuery(
        `SELECT COUNT(*) as count, COALESCE(SUM(v.byte_size), 0) as byte_sum
         FROM mi_space_documents sd
         JOIN mi_artifact_versions v ON v.version_id = sd.artifact_version_id
         WHERE sd.space_id = $1`,
        [spaceId]
      );
      if (res.rows[0]) {
        docCount = Number(res.rows[0].count ?? 0);
        byteSum = Number(res.rows[0].byte_sum ?? 0);
      }
    }

    return {
      spaceId,
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      projectScope: String(row.project_scope ?? ''),
      name: String(row.name),
      description: String(row.description ?? ''),
      status: String(row.status) as SpaceStatus,
      configuration: safeJsonParse<Record<string, unknown>>(row.configuration_json, {}),
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      documentCount: docCount,
      storageUsageBytes: byteSum,
    };
  }

  // ── Document Membership ─────────────────────────────────────────────────────

  async addDocumentToSpace(input: {
    tenantId: string;
    spaceId: string;
    artifactId: string;
    artifactVersionId: string;
    extractionId?: string | null;
    governanceState?: GovernanceState;
    isRedacted?: boolean;
    isTrainingBlocked?: boolean;
    addedByUserId?: string | null;
  }): Promise<SpaceDocumentMembership> {
    const backend = this.resolveBackend();
    const id = `sdoc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const govState = input.governanceState ?? 'INCLUDED';
    const isRedacted = input.isRedacted ? 1 : 0;
    const isTrainingBlocked = input.isTrainingBlocked ? 1 : 0;

    // Verify artifact, version, and optional extraction all belong to this tenant
    if (backend.driver === 'sqlite') {
      const art = backend.db
        .prepare(`SELECT tenant_id FROM mi_raw_artifacts WHERE artifact_id = ? LIMIT 1`)
        .get(input.artifactId) as any;
      if (!art || art.tenant_id !== input.tenantId) {
        throw new SpacesError('Forbidden: artifact does not belong to this tenant.', 403, 'TENANT_ISOLATION_VIOLATION');
      }

      const ver = backend.db
        .prepare(
          `SELECT version_id, artifact_id, tenant_id FROM mi_artifact_versions
           WHERE version_id = ? LIMIT 1`
        )
        .get(input.artifactVersionId) as any;
      if (!ver || ver.tenant_id !== input.tenantId || ver.artifact_id !== input.artifactId) {
        throw new SpacesError(
          'Forbidden: artifact version does not belong to this artifact or tenant.',
          403,
          'TENANT_ISOLATION_VIOLATION'
        );
      }

      if (input.extractionId) {
        const ext = backend.db
          .prepare(
            `SELECT extraction_id, tenant_id, artifact_version_id, status FROM mi_extractions
             WHERE extraction_id = ? LIMIT 1`
          )
          .get(input.extractionId) as any;
        if (!ext || ext.tenant_id !== input.tenantId || ext.artifact_version_id !== input.artifactVersionId) {
          throw new SpacesError(
            'Forbidden: extraction record does not match this tenant or artifact version.',
            403,
            'INVALID_EXTRACTION_REFERENCE'
          );
        }
      }

      backend.db
        .prepare(
          `INSERT INTO mi_space_documents (
            id, space_id, tenant_id, artifact_id, artifact_version_id, extraction_id,
            governance_state, is_redacted, is_training_blocked, added_by_user_id, added_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(space_id, artifact_version_id) DO UPDATE SET
            extraction_id = COALESCE(excluded.extraction_id, mi_space_documents.extraction_id),
            governance_state = excluded.governance_state,
            is_redacted = excluded.is_redacted,
            is_training_blocked = excluded.is_training_blocked,
            updated_at = excluded.updated_at`
        )
        .run(
          id,
          input.spaceId,
          input.tenantId,
          input.artifactId,
          input.artifactVersionId,
          input.extractionId ?? null,
          govState,
          isRedacted,
          isTrainingBlocked,
          input.addedByUserId ?? null,
          now,
          now
        );
      return (await this.getSpaceDocumentMembership(input.tenantId, input.spaceId, input.artifactVersionId))!;
    }

    const art = await backend.db.executeQuery(
      `SELECT tenant_id FROM mi_raw_artifacts WHERE artifact_id = $1 LIMIT 1`,
      [input.artifactId]
    );
    if (!art.rows[0] || art.rows[0].tenant_id !== input.tenantId) {
      throw new SpacesError('Forbidden: artifact does not belong to this tenant.', 403, 'TENANT_ISOLATION_VIOLATION');
    }

    const ver = await backend.db.executeQuery(
      `SELECT version_id, artifact_id, tenant_id FROM mi_artifact_versions
       WHERE version_id = $1 LIMIT 1`,
      [input.artifactVersionId]
    );
    if (
      !ver.rows[0] ||
      ver.rows[0].tenant_id !== input.tenantId ||
      ver.rows[0].artifact_id !== input.artifactId
    ) {
      throw new SpacesError(
        'Forbidden: artifact version does not belong to this artifact or tenant.',
        403,
        'TENANT_ISOLATION_VIOLATION'
      );
    }

    if (input.extractionId) {
      const ext = await backend.db.executeQuery(
        `SELECT extraction_id, tenant_id, artifact_version_id, status FROM mi_extractions
         WHERE extraction_id = $1 LIMIT 1`,
        [input.extractionId]
      );
      if (
        !ext.rows[0] ||
        ext.rows[0].tenant_id !== input.tenantId ||
        ext.rows[0].artifact_version_id !== input.artifactVersionId
      ) {
        throw new SpacesError(
          'Forbidden: extraction record does not match this tenant or artifact version.',
          403,
          'INVALID_EXTRACTION_REFERENCE'
        );
      }
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_space_documents (
        id, space_id, tenant_id, artifact_id, artifact_version_id, extraction_id,
        governance_state, is_redacted, is_training_blocked, added_by_user_id, added_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT(space_id, artifact_version_id) DO UPDATE SET
        extraction_id = COALESCE(EXCLUDED.extraction_id, mi_space_documents.extraction_id),
        governance_state = EXCLUDED.governance_state,
        is_redacted = EXCLUDED.is_redacted,
        is_training_blocked = EXCLUDED.is_training_blocked,
        updated_at = EXCLUDED.updated_at`,
      [
        id,
        input.spaceId,
        input.tenantId,
        input.artifactId,
        input.artifactVersionId,
        input.extractionId ?? null,
        govState,
        isRedacted,
        isTrainingBlocked,
        input.addedByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getSpaceDocumentMembership(input.tenantId, input.spaceId, input.artifactVersionId))!;
  }

  async removeDocumentFromSpace(
    tenantId: string,
    spaceId: string,
    artifactVersionId: string
  ): Promise<boolean> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const res = backend.db
        .prepare(
          `DELETE FROM mi_space_documents
           WHERE space_id = ? AND artifact_version_id = ? AND tenant_id = ?`
        )
        .run(spaceId, artifactVersionId, tenantId);
      return res.changes > 0;
    }
    const res = await backend.db.executeQuery(
      `DELETE FROM mi_space_documents
       WHERE space_id = $1 AND artifact_version_id = $2 AND tenant_id = $3`,
      [spaceId, artifactVersionId, tenantId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async moveDocumentBetweenSpaces(input: {
    tenantId: string;
    fromSpaceId: string;
    toSpaceId: string;
    artifactVersionId: string;
    userId?: string | null;
  }): Promise<SpaceDocumentMembership | null> {
    const existing = await this.getSpaceDocumentMembership(
      input.tenantId,
      input.fromSpaceId,
      input.artifactVersionId
    );
    if (!existing) return null;

    const added = await this.addDocumentToSpace({
      tenantId: input.tenantId,
      spaceId: input.toSpaceId,
      artifactId: existing.artifactId,
      artifactVersionId: existing.artifactVersionId,
      extractionId: existing.extractionId,
      governanceState: existing.governanceState,
      isRedacted: existing.isRedacted,
      isTrainingBlocked: existing.isTrainingBlocked,
      addedByUserId: input.userId ?? existing.addedByUserId,
    });

    await this.removeDocumentFromSpace(
      input.tenantId,
      input.fromSpaceId,
      input.artifactVersionId
    );

    return added;
  }

  async getSpaceDocumentMembership(
    tenantId: string,
    spaceId: string,
    artifactVersionId: string
  ): Promise<SpaceDocumentMembership | null> {
    const backend = this.resolveBackend();
    const sql = `
      SELECT sd.*,
             a.original_filename, a.file_category, a.file_extension,
             v.byte_size, e.block_count, e.status as extraction_status
      FROM mi_space_documents sd
      JOIN mi_raw_artifacts a ON a.artifact_id = sd.artifact_id
      JOIN mi_artifact_versions v ON v.version_id = sd.artifact_version_id
      LEFT JOIN mi_extractions e ON e.extraction_id = sd.extraction_id
      WHERE sd.space_id = ? AND sd.artifact_version_id = ? AND sd.tenant_id = ?
      LIMIT 1
    `;

    if (backend.driver === 'sqlite') {
      const row = backend.db.prepare(sql).get(spaceId, artifactVersionId, tenantId) as any;
      return row ? mapSpaceDocumentRow(row) : null;
    }

    const res = await backend.db.executeQuery(
      toPgPlaceholders(sql),
      [spaceId, artifactVersionId, tenantId]
    );
    return res.rows[0] ? mapSpaceDocumentRow(res.rows[0]) : null;
  }

  async listMembershipsForDocument(
    tenantId: string,
    artifactVersionId: string
  ): Promise<Array<SpaceDocumentMembership & {spaceName?: string; spaceStatus?: SpaceStatus}>> {
    const backend = this.resolveBackend();
    const sql = `
      SELECT sd.*,
             a.original_filename, a.file_category, a.file_extension,
             v.byte_size, e.block_count, e.status as extraction_status,
             s.name as space_name, s.status as space_status
      FROM mi_space_documents sd
      JOIN mi_knowledge_spaces s ON s.space_id = sd.space_id
      JOIN mi_raw_artifacts a ON a.artifact_id = sd.artifact_id
      JOIN mi_artifact_versions v ON v.version_id = sd.artifact_version_id
      LEFT JOIN mi_extractions e ON e.extraction_id = sd.extraction_id
      WHERE sd.tenant_id = ? AND sd.artifact_version_id = ? AND s.status != 'deleted'
      ORDER BY sd.added_at DESC
    `;

    if (backend.driver === 'sqlite') {
      const rows = backend.db.prepare(sql).all(tenantId, artifactVersionId) as any[];
      return rows.map((row) => ({
        ...mapSpaceDocumentRow(row),
        spaceName: row.space_name ? String(row.space_name) : undefined,
        spaceStatus: row.space_status ? (String(row.space_status) as SpaceStatus) : undefined,
      }));
    }

    const res = await backend.db.executeQuery(toPgPlaceholders(sql), [tenantId, artifactVersionId]);
    return res.rows.map((row) => ({
      ...mapSpaceDocumentRow(row),
      spaceName: row.space_name ? String(row.space_name) : undefined,
      spaceStatus: row.space_status ? (String(row.space_status) as SpaceStatus) : undefined,
    }));
  }

  async listAvailableVaultDocuments(
    tenantId: string,
    options: {projectId?: string | null; limit?: number} = {}
  ): Promise<AvailableVaultDocument[]> {
    const backend = this.resolveBackend();
    const safeLimit = Math.min(200, Math.max(1, options.limit ?? 100));
    const whereParts = [`a.tenant_id = ?`, `a.status = 'active'`];
    const params: any[] = [tenantId];

    if (options.projectId) {
      whereParts.push(`a.project_id = ?`);
      params.push(options.projectId);
    }

    const sql = `
      SELECT a.artifact_id, a.latest_version_id, a.latest_version_number,
             a.original_filename, a.file_category, a.file_extension,
             a.byte_size, a.project_id, a.created_at,
             e.extraction_id, e.status as extraction_status, e.block_count
      FROM mi_raw_artifacts a
      LEFT JOIN mi_extractions e ON e.extraction_id = (
        SELECT e2.extraction_id FROM mi_extractions e2
        WHERE e2.artifact_version_id = a.latest_version_id AND e2.tenant_id = a.tenant_id
        ORDER BY e2.extraction_version DESC
        LIMIT 1
      )
      WHERE ${whereParts.join(' AND ')}
      ORDER BY a.created_at DESC
      LIMIT ?
    `;
    params.push(safeLimit);

    const mapRow = (r: any): AvailableVaultDocument => ({
      artifactId: String(r.artifact_id),
      artifactVersionId: String(r.latest_version_id),
      versionNumber: Number(r.latest_version_number ?? 1),
      originalFilename: String(r.original_filename),
      fileCategory: String(r.file_category ?? 'unknown'),
      fileExtension: String(r.file_extension ?? ''),
      byteSize: Number(r.byte_size ?? 0),
      projectId: r.project_id ? String(r.project_id) : null,
      extractionId: r.extraction_id ? String(r.extraction_id) : null,
      extractionStatus: r.extraction_status ? String(r.extraction_status) : null,
      blockCount: Number(r.block_count ?? 0),
      createdAt: String(r.created_at),
    });

    if (backend.driver === 'sqlite') {
      const rows = backend.db.prepare(sql).all(...params) as any[];
      return rows.map(mapRow);
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return res.rows.map(mapRow);
  }

  async listSpaceDocuments(
    tenantId: string,
    spaceId: string,
    options: {
      governanceState?: GovernanceState;
      isTrainingBlocked?: boolean;
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<{documents: SpaceDocumentMembership[]; total: number}> {
    const backend = this.resolveBackend();
    const limit = Math.min(100, Math.max(1, options.limit ?? 50));
    const offset = Math.max(0, options.offset ?? 0);

    const whereParts: string[] = ['sd.space_id = ?', 'sd.tenant_id = ?'];
    const params: any[] = [spaceId, tenantId];

    if (options.governanceState) {
      whereParts.push('sd.governance_state = ?');
      params.push(options.governanceState);
    }
    if (options.isTrainingBlocked !== undefined) {
      whereParts.push('sd.is_training_blocked = ?');
      params.push(options.isTrainingBlocked ? 1 : 0);
    }

    const whereSql = whereParts.join(' AND ');

    if (backend.driver === 'sqlite') {
      const countRow = backend.db
        .prepare(`SELECT COUNT(*) as count FROM mi_space_documents sd WHERE ${whereSql}`)
        .get(...params) as any;
      const total = Number(countRow?.count ?? 0);

      const rows = backend.db
        .prepare(
          `SELECT sd.*,
                  a.original_filename, a.file_category, a.file_extension,
                  v.byte_size, e.block_count, e.status as extraction_status
           FROM mi_space_documents sd
           JOIN mi_raw_artifacts a ON a.artifact_id = sd.artifact_id
           JOIN mi_artifact_versions v ON v.version_id = sd.artifact_version_id
           LEFT JOIN mi_extractions e ON e.extraction_id = sd.extraction_id
           WHERE ${whereSql}
           ORDER BY sd.added_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as any[];

      return {
        documents: rows.map(mapSpaceDocumentRow),
        total,
      };
    }

    const pgParams = [...params];
    const pgWhere = whereParts
      .map((part, idx) => part.replace('?', `$${idx + 1}`))
      .join(' AND ');

    const countRes = await backend.db.executeQuery(
      `SELECT COUNT(*) as count FROM mi_space_documents sd WHERE ${pgWhere}`,
      pgParams
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    pgParams.push(limit, offset);
    const rowsRes = await backend.db.executeQuery(
      `SELECT sd.*,
              a.original_filename, a.file_category, a.file_extension,
              v.byte_size, e.block_count, e.status as extraction_status
       FROM mi_space_documents sd
       JOIN mi_raw_artifacts a ON a.artifact_id = sd.artifact_id
       JOIN mi_artifact_versions v ON v.version_id = sd.artifact_version_id
       LEFT JOIN mi_extractions e ON e.extraction_id = sd.extraction_id
       WHERE ${pgWhere}
       ORDER BY sd.added_at DESC
       LIMIT $${pgParams.length - 1} OFFSET $${pgParams.length}`,
      pgParams
    );

    return {
      documents: rowsRes.rows.map(mapSpaceDocumentRow),
      total,
    };
  }

  // ── Resource Permissions ────────────────────────────────────────────────────

  async assignPermission(input: {
    tenantId: string;
    resourceType: ResourceType;
    resourceId: string;
    subjectType: SubjectType;
    subjectId: string;
    accessLevel: ResourceAccessLevel;
    grantedByUserId?: string | null;
  }): Promise<ResourcePermission> {
    const backend = this.resolveBackend();
    const permissionId = `perm_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_resource_permissions (
            permission_id, tenant_id, resource_type, resource_id, subject_type,
            subject_id, access_level, granted_by_user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(tenant_id, resource_type, resource_id, subject_type, subject_id) DO UPDATE SET
            access_level = excluded.access_level,
            granted_by_user_id = excluded.granted_by_user_id`
        )
        .run(
          permissionId,
          input.tenantId,
          input.resourceType,
          input.resourceId,
          input.subjectType,
          input.subjectId,
          input.accessLevel,
          input.grantedByUserId ?? null,
          now
        );
      return (await this.getPermission(
        input.tenantId,
        input.resourceType,
        input.resourceId,
        input.subjectType,
        input.subjectId
      ))!;
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_resource_permissions (
        permission_id, tenant_id, resource_type, resource_id, subject_type,
        subject_id, access_level, granted_by_user_id, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT(tenant_id, resource_type, resource_id, subject_type, subject_id) DO UPDATE SET
        access_level = EXCLUDED.access_level,
        granted_by_user_id = EXCLUDED.granted_by_user_id`,
      [
        permissionId,
        input.tenantId,
        input.resourceType,
        input.resourceId,
        input.subjectType,
        input.subjectId,
        input.accessLevel,
        input.grantedByUserId ?? null,
        now,
      ]
    );
    return (await this.getPermission(
      input.tenantId,
      input.resourceType,
      input.resourceId,
      input.subjectType,
      input.subjectId
    ))!;
  }

  async getPermission(
    tenantId: string,
    resourceType: ResourceType,
    resourceId: string,
    subjectType: SubjectType,
    subjectId: string
  ): Promise<ResourcePermission | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT * FROM mi_resource_permissions
           WHERE tenant_id = ? AND resource_type = ? AND resource_id = ? AND subject_type = ? AND subject_id = ?
           LIMIT 1`
        )
        .get(tenantId, resourceType, resourceId, subjectType, subjectId) as any;
      return row ? mapPermissionRow(row) : null;
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_resource_permissions
       WHERE tenant_id = $1 AND resource_type = $2 AND resource_id = $3 AND subject_type = $4 AND subject_id = $5
       LIMIT 1`,
      [tenantId, resourceType, resourceId, subjectType, subjectId]
    );
    return res.rows[0] ? mapPermissionRow(res.rows[0]) : null;
  }

  async listPermissionsForResource(
    tenantId: string,
    resourceType: ResourceType,
    resourceId: string
  ): Promise<ResourcePermission[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const rows = backend.db
        .prepare(
          `SELECT * FROM mi_resource_permissions
           WHERE tenant_id = ? AND resource_type = ? AND resource_id = ?
           ORDER BY created_at DESC`
        )
        .all(tenantId, resourceType, resourceId) as any[];
      return rows.map(mapPermissionRow);
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_resource_permissions
       WHERE tenant_id = $1 AND resource_type = $2 AND resource_id = $3
       ORDER BY created_at DESC`,
      [tenantId, resourceType, resourceId]
    );
    return res.rows.map(mapPermissionRow);
  }

  // ── Governance Decisions & Policies ─────────────────────────────────────────

  async recordGovernanceDecision(input: {
    tenantId: string;
    spaceId: string | null;
    artifactId: string;
    artifactVersionId: string;
    blockId?: string | null;
    inclusionState: GovernanceState;
    isRedacted: boolean;
    isTrainingBlocked: boolean;
    reason?: string | null;
    decidedByUserId?: string | null;
  }): Promise<GovernanceDecision> {
    const backend = this.resolveBackend();
    const decisionId = `gov_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_governance_decisions (
            decision_id, tenant_id, space_id, artifact_id, artifact_version_id,
            block_id, inclusion_state, is_redacted, is_training_blocked, reason,
            decided_by_user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          decisionId,
          input.tenantId,
          input.spaceId ?? null,
          input.artifactId,
          input.artifactVersionId,
          input.blockId ?? null,
          input.inclusionState,
          input.isRedacted ? 1 : 0,
          input.isTrainingBlocked ? 1 : 0,
          input.reason ?? null,
          input.decidedByUserId ?? null,
          now
        );

      // If document level in a space, update space_documents record
      if (input.spaceId && !input.blockId) {
        backend.db
          .prepare(
            `UPDATE mi_space_documents SET
              governance_state = ?, is_redacted = ?, is_training_blocked = ?, updated_at = ?
             WHERE space_id = ? AND artifact_version_id = ? AND tenant_id = ?`
          )
          .run(
            input.inclusionState,
            input.isRedacted ? 1 : 0,
            input.isTrainingBlocked ? 1 : 0,
            now,
            input.spaceId,
            input.artifactVersionId,
            input.tenantId
          );
      }
    } else {
      await backend.db.executeQuery(
        `INSERT INTO mi_governance_decisions (
          decision_id, tenant_id, space_id, artifact_id, artifact_version_id,
          block_id, inclusion_state, is_redacted, is_training_blocked, reason,
          decided_by_user_id, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          decisionId,
          input.tenantId,
          input.spaceId ?? null,
          input.artifactId,
          input.artifactVersionId,
          input.blockId ?? null,
          input.inclusionState,
          input.isRedacted ? 1 : 0,
          input.isTrainingBlocked ? 1 : 0,
          input.reason ?? null,
          input.decidedByUserId ?? null,
          now,
        ]
      );

      if (input.spaceId && !input.blockId) {
        await backend.db.executeQuery(
          `UPDATE mi_space_documents SET
            governance_state = $1, is_redacted = $2, is_training_blocked = $3, updated_at = $4
           WHERE space_id = $5 AND artifact_version_id = $6 AND tenant_id = $7`,
          [
            input.inclusionState,
            input.isRedacted ? 1 : 0,
            input.isTrainingBlocked ? 1 : 0,
            now,
            input.spaceId,
            input.artifactVersionId,
            input.tenantId,
          ]
        );
      }
    }

    return {
      decisionId,
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactId: input.artifactId,
      artifactVersionId: input.artifactVersionId,
      blockId: input.blockId ?? null,
      inclusionState: input.inclusionState,
      isRedacted: input.isRedacted,
      isTrainingBlocked: input.isTrainingBlocked,
      reason: input.reason ?? null,
      decidedByUserId: input.decidedByUserId ?? null,
      createdAt: now,
    };
  }

  async listGovernanceDecisions(
    tenantId: string,
    spaceId?: string | null,
    artifactVersionId?: string
  ): Promise<GovernanceDecision[]> {
    const backend = this.resolveBackend();
    const whereParts: string[] = ['tenant_id = ?'];
    const params: any[] = [tenantId];

    if (spaceId !== undefined) {
      if (spaceId === null) {
        whereParts.push('space_id IS NULL');
      } else {
        whereParts.push('space_id = ?');
        params.push(spaceId);
      }
    }
    if (artifactVersionId) {
      whereParts.push('artifact_version_id = ?');
      params.push(artifactVersionId);
    }

    const sql = `SELECT * FROM mi_governance_decisions WHERE ${whereParts.join(' AND ')} ORDER BY created_at DESC LIMIT 100`;

    if (backend.driver === 'sqlite') {
      const rows = backend.db.prepare(sql).all(...params) as any[];
      return rows.map(mapDecisionRow);
    }

    const pgParams = [...params];
    const pgSql = toPgPlaceholders(sql);
    const res = await backend.db.executeQuery(pgSql, pgParams);
    return res.rows.map(mapDecisionRow);
  }

  async getLatestBlockGovernanceDecision(
    tenantId: string,
    spaceId: string,
    artifactVersionId: string,
    blockId: string
  ): Promise<GovernanceDecision | null> {
    const backend = this.resolveBackend();
    const sql = `
      SELECT * FROM mi_governance_decisions
      WHERE tenant_id = ? AND space_id = ? AND artifact_version_id = ? AND block_id = ?
      ORDER BY created_at DESC
      LIMIT 1
    `;
    if (backend.driver === 'sqlite') {
      const row = backend.db.prepare(sql).get(tenantId, spaceId, artifactVersionId, blockId) as any;
      return row ? mapDecisionRow(row) : null;
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), [
      tenantId,
      spaceId,
      artifactVersionId,
      blockId,
    ]);
    return res.rows[0] ? mapDecisionRow(res.rows[0]) : null;
  }

  async getGovernancePolicy(
    tenantId: string,
    spaceId: string
  ): Promise<GovernancePolicy | null> {
    const backend = this.resolveBackend();
    const sql = `
      SELECT * FROM mi_governance_policies
      WHERE tenant_id = ? AND space_id = ?
      ORDER BY updated_at DESC
      LIMIT 1
    `;
    if (backend.driver === 'sqlite') {
      const row = backend.db.prepare(sql).get(tenantId, spaceId) as any;
      return row ? mapPolicyRow(row) : null;
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), [tenantId, spaceId]);
    return res.rows[0] ? mapPolicyRow(res.rows[0]) : null;
  }

  async upsertGovernancePolicy(input: {
    tenantId: string;
    spaceId: string;
    policyName?: string;
    defaultInclusionState: GovernanceState;
    defaultTrainingBlocked: boolean;
    autoRedactionEnabled: boolean;
    rulesConfig?: Record<string, unknown>;
    createdByUserId?: string | null;
  }): Promise<GovernancePolicy> {
    const backend = this.resolveBackend();
    const existing = await this.getGovernancePolicy(input.tenantId, input.spaceId);
    const now = new Date().toISOString();
    const policyName = (input.policyName ?? existing?.policyName ?? 'Default Space Policy').trim();
    const rulesJson = JSON.stringify(input.rulesConfig ?? existing?.rulesConfig ?? {});

    if (existing) {
      if (backend.driver === 'sqlite') {
        backend.db
          .prepare(
            `UPDATE mi_governance_policies SET
              policy_name = ?, default_inclusion_state = ?, default_training_blocked = ?,
              auto_redaction_enabled = ?, rules_config_json = ?, updated_at = ?
             WHERE policy_id = ? AND tenant_id = ?`
          )
          .run(
            policyName,
            input.defaultInclusionState,
            input.defaultTrainingBlocked ? 1 : 0,
            input.autoRedactionEnabled ? 1 : 0,
            rulesJson,
            now,
            existing.policyId,
            input.tenantId
          );
        return (await this.getGovernancePolicy(input.tenantId, input.spaceId))!;
      }

      await backend.db.executeQuery(
        `UPDATE mi_governance_policies SET
          policy_name = $1, default_inclusion_state = $2, default_training_blocked = $3,
          auto_redaction_enabled = $4, rules_config_json = $5, updated_at = $6
         WHERE policy_id = $7 AND tenant_id = $8`,
        [
          policyName,
          input.defaultInclusionState,
          input.defaultTrainingBlocked ? 1 : 0,
          input.autoRedactionEnabled ? 1 : 0,
          rulesJson,
          now,
          existing.policyId,
          input.tenantId,
        ]
      );
      return (await this.getGovernancePolicy(input.tenantId, input.spaceId))!;
    }

    const policyId = `pol_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_governance_policies (
            policy_id, tenant_id, space_id, policy_name, default_inclusion_state,
            default_training_blocked, auto_redaction_enabled, rules_config_json,
            created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          policyId,
          input.tenantId,
          input.spaceId,
          policyName,
          input.defaultInclusionState,
          input.defaultTrainingBlocked ? 1 : 0,
          input.autoRedactionEnabled ? 1 : 0,
          rulesJson,
          input.createdByUserId ?? null,
          now,
          now
        );
      return (await this.getGovernancePolicy(input.tenantId, input.spaceId))!;
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_governance_policies (
        policy_id, tenant_id, space_id, policy_name, default_inclusion_state,
        default_training_blocked, auto_redaction_enabled, rules_config_json,
        created_by_user_id, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        policyId,
        input.tenantId,
        input.spaceId,
        policyName,
        input.defaultInclusionState,
        input.defaultTrainingBlocked ? 1 : 0,
        input.autoRedactionEnabled ? 1 : 0,
        rulesJson,
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getGovernancePolicy(input.tenantId, input.spaceId))!;
  }

  // ── Redaction Rules & Results ───────────────────────────────────────────────

  async createRedactionRule(input: {
    tenantId: string;
    spaceId?: string | null;
    ruleName: string;
    ruleType: RedactionRule['ruleType'];
    pattern: string;
    maskReplacement?: string;
    createdByUserId?: string | null;
  }): Promise<RedactionRule> {
    const backend = this.resolveBackend();
    const ruleId = `redrule_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const mask = input.maskReplacement ?? '[REDACTED]';

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_redaction_rules (
            rule_id, tenant_id, space_id, rule_name, rule_type, pattern,
            mask_replacement, is_active, created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          ruleId,
          input.tenantId,
          input.spaceId ?? null,
          input.ruleName.trim(),
          input.ruleType,
          input.pattern,
          mask,
          input.createdByUserId ?? null,
          now,
          now
        );
      return (await this.getRedactionRuleById(input.tenantId, ruleId))!;
    }

    await backend.db.executeQuery(
      `INSERT INTO mi_redaction_rules (
        rule_id, tenant_id, space_id, rule_name, rule_type, pattern,
        mask_replacement, is_active, created_by_user_id, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9, $10)`,
      [
        ruleId,
        input.tenantId,
        input.spaceId ?? null,
        input.ruleName.trim(),
        input.ruleType,
        input.pattern,
        mask,
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getRedactionRuleById(input.tenantId, ruleId))!;
  }

  async getRedactionRuleById(tenantId: string, ruleId: string): Promise<RedactionRule | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(`SELECT * FROM mi_redaction_rules WHERE rule_id = ? AND tenant_id = ? LIMIT 1`)
        .get(ruleId, tenantId) as any;
      return row ? mapRedactionRuleRow(row) : null;
    }
    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_redaction_rules WHERE rule_id = $1 AND tenant_id = $2 LIMIT 1`,
      [ruleId, tenantId]
    );
    return res.rows[0] ? mapRedactionRuleRow(res.rows[0]) : null;
  }

  async listRedactionRules(
    tenantId: string,
    spaceId?: string | null,
    includeInactive = false
  ): Promise<RedactionRule[]> {
    const backend = this.resolveBackend();
    const activeClause = includeInactive ? '' : 'AND is_active = 1';
    let spaceFilter = '';
    const params: any[] = [tenantId];

    if (spaceId !== undefined) {
      if (spaceId === null) {
        spaceFilter = 'AND space_id IS NULL';
      } else {
        spaceFilter = 'AND (space_id = ? OR space_id IS NULL)';
        params.push(spaceId);
      }
    }

    const sql = `SELECT * FROM mi_redaction_rules WHERE tenant_id = ? ${spaceFilter} ${activeClause} ORDER BY created_at DESC`;

    if (backend.driver === 'sqlite') {
      const rows = backend.db.prepare(sql).all(...params) as any[];
      return rows.map(mapRedactionRuleRow);
    }

    const pgParams = [...params];
    const pgSql = toPgPlaceholders(sql);
    const res = await backend.db.executeQuery(pgSql, pgParams);
    return res.rows.map(mapRedactionRuleRow);
  }

  async updateRedactionRuleStatus(
    tenantId: string,
    ruleId: string,
    isActive: boolean
  ): Promise<RedactionRule | null> {
    const backend = this.resolveBackend();
    const now = new Date().toISOString();
    if (backend.driver === 'sqlite') {
      const res = backend.db
        .prepare(
          `UPDATE mi_redaction_rules SET is_active = ?, updated_at = ?
           WHERE rule_id = ? AND tenant_id = ?`
        )
        .run(isActive ? 1 : 0, now, ruleId, tenantId);
      if (res.changes === 0) return null;
      return this.getRedactionRuleById(tenantId, ruleId);
    }
    const res = await backend.db.executeQuery(
      `UPDATE mi_redaction_rules SET is_active = $1, updated_at = $2
       WHERE rule_id = $3 AND tenant_id = $4`,
      [isActive ? 1 : 0, now, ruleId, tenantId]
    );
    if ((res.rowCount ?? 0) === 0) return null;
    return this.getRedactionRuleById(tenantId, ruleId);
  }

  async deleteRedactionRule(tenantId: string, ruleId: string): Promise<boolean> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const res = backend.db
        .prepare(`DELETE FROM mi_redaction_rules WHERE rule_id = ? AND tenant_id = ?`)
        .run(ruleId, tenantId);
      return res.changes > 0;
    }
    const res = await backend.db.executeQuery(
      `DELETE FROM mi_redaction_rules WHERE rule_id = $1 AND tenant_id = $2`,
      [ruleId, tenantId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async getExtractionMeta(
    tenantId: string,
    extractionId: string
  ): Promise<{extractionId: string; sourceVersionId: string; status: string} | null> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const row = backend.db
        .prepare(
          `SELECT extraction_id, artifact_version_id, status FROM mi_extractions
           WHERE extraction_id = ? AND tenant_id = ? LIMIT 1`
        )
        .get(extractionId, tenantId) as any;
      if (!row) return null;
      return {
        extractionId: String(row.extraction_id),
        sourceVersionId: String(row.artifact_version_id),
        status: String(row.status),
      };
    }
    const res = await backend.db.executeQuery(
      `SELECT extraction_id, artifact_version_id, status FROM mi_extractions
       WHERE extraction_id = $1 AND tenant_id = $2 LIMIT 1`,
      [extractionId, tenantId]
    );
    if (!res.rows[0]) return null;
    return {
      extractionId: String(res.rows[0].extraction_id),
      sourceVersionId: String(res.rows[0].artifact_version_id),
      status: String(res.rows[0].status),
    };
  }

  async saveRedactionResult(input: {
    tenantId: string;
    spaceId: string;
    artifactVersionId: string;
    extractionId: string;
    transformationVersion: number;
    rulesApplied: RedactionResultRecord['rulesApplied'];
    redactedBlocks: RedactionResultRecord['redactedBlocks'];
    totalReplacements: number;
  }): Promise<RedactionResultRecord> {
    const backend = this.resolveBackend();
    const resultId = `redres_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const rulesJson = JSON.stringify(input.rulesApplied);
    const blocksJson = JSON.stringify(input.redactedBlocks);

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_redaction_results (
            result_id, tenant_id, space_id, artifact_version_id, extraction_id,
            transformation_version, rules_applied_json, redacted_blocks_json,
            total_replacements, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(space_id, artifact_version_id, transformation_version) DO UPDATE SET
            rules_applied_json = excluded.rules_applied_json,
            redacted_blocks_json = excluded.redacted_blocks_json,
            total_replacements = excluded.total_replacements,
            created_at = excluded.created_at`
        )
        .run(
          resultId,
          input.tenantId,
          input.spaceId,
          input.artifactVersionId,
          input.extractionId,
          input.transformationVersion,
          rulesJson,
          blocksJson,
          input.totalReplacements,
          now
        );
    } else {
      await backend.db.executeQuery(
        `INSERT INTO mi_redaction_results (
          result_id, tenant_id, space_id, artifact_version_id, extraction_id,
          transformation_version, rules_applied_json, redacted_blocks_json,
          total_replacements, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT(space_id, artifact_version_id, transformation_version) DO UPDATE SET
          rules_applied_json = EXCLUDED.rules_applied_json,
          redacted_blocks_json = EXCLUDED.redacted_blocks_json,
          total_replacements = EXCLUDED.total_replacements,
          created_at = EXCLUDED.created_at`,
        [
          resultId,
          input.tenantId,
          input.spaceId,
          input.artifactVersionId,
          input.extractionId,
          input.transformationVersion,
          rulesJson,
          blocksJson,
          input.totalReplacements,
          now,
        ]
      );
    }

    return {
      resultId,
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      extractionId: input.extractionId,
      transformationVersion: input.transformationVersion,
      rulesApplied: input.rulesApplied,
      redactedBlocks: input.redactedBlocks,
      totalReplacements: input.totalReplacements,
      createdAt: now,
    };
  }

  async getLatestRedactionResult(
    tenantId: string,
    spaceId: string,
    artifactVersionId: string
  ): Promise<RedactionResultRecord | null> {
    const backend = this.resolveBackend();
    const sql = `
      SELECT * FROM mi_redaction_results
      WHERE space_id = ? AND artifact_version_id = ? AND tenant_id = ?
      ORDER BY transformation_version DESC
      LIMIT 1
    `;

    if (backend.driver === 'sqlite') {
      const row = backend.db.prepare(sql).get(spaceId, artifactVersionId, tenantId) as any;
      return row ? mapRedactionResultRow(row) : null;
    }

    const res = await backend.db.executeQuery(
      `SELECT * FROM mi_redaction_results
       WHERE space_id = $1 AND artifact_version_id = $2 AND tenant_id = $3
       ORDER BY transformation_version DESC
       LIMIT 1`,
      [spaceId, artifactVersionId, tenantId]
    );
    return res.rows[0] ? mapRedactionResultRow(res.rows[0]) : null;
  }

  // ── Access Audit Trail ──────────────────────────────────────────────────────

  async logAccessAudit(input: {
    tenantId: string;
    spaceId?: string | null;
    artifactVersionId?: string | null;
    action: string;
    actorType: 'user' | 'api_key' | 'system';
    actorId: string;
    purpose?: AccessPurpose;
    decision: 'ALLOWED' | 'DENIED';
    denialReason?: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<AccessAuditRecord> {
    const backend = this.resolveBackend();
    const auditId = `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const purpose = input.purpose ?? 'retrieval';
    const metaJson = JSON.stringify(sanitizeAuditMetadata(input.metadata));

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_access_audit (
            audit_id, tenant_id, space_id, artifact_version_id, action,
            actor_type, actor_id, purpose, decision, denial_reason, metadata_json,
            ip_address, user_agent, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          auditId,
          input.tenantId,
          input.spaceId ?? null,
          input.artifactVersionId ?? null,
          input.action,
          input.actorType,
          input.actorId,
          purpose,
          input.decision,
          input.denialReason ?? null,
          metaJson,
          input.ipAddress ?? null,
          input.userAgent ?? null,
          now
        );
    } else {
      await backend.db.executeQuery(
        `INSERT INTO mi_access_audit (
          audit_id, tenant_id, space_id, artifact_version_id, action,
          actor_type, actor_id, purpose, decision, denial_reason, metadata_json,
          ip_address, user_agent, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          auditId,
          input.tenantId,
          input.spaceId ?? null,
          input.artifactVersionId ?? null,
          input.action,
          input.actorType,
          input.actorId,
          purpose,
          input.decision,
          input.denialReason ?? null,
          metaJson,
          input.ipAddress ?? null,
          input.userAgent ?? null,
          now,
        ]
      );
    }

    return {
      auditId,
      tenantId: input.tenantId,
      spaceId: input.spaceId ?? null,
      artifactVersionId: input.artifactVersionId ?? null,
      action: input.action,
      actorType: input.actorType,
      actorId: input.actorId,
      purpose,
      decision: input.decision,
      denialReason: input.denialReason ?? null,
      metadata: input.metadata ?? {},
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: now,
    };
  }

  async listAccessAudit(
    tenantId: string,
    spaceId?: string | null,
    limit = 50
  ): Promise<AccessAuditRecord[]> {
    const backend = this.resolveBackend();
    const safeLimit = Math.min(200, Math.max(1, limit));

    if (backend.driver === 'sqlite') {
      let sql = `SELECT * FROM mi_access_audit WHERE tenant_id = ?`;
      const params: any[] = [tenantId];
      if (spaceId) {
        sql += ` AND space_id = ?`;
        params.push(spaceId);
      }
      sql += ` ORDER BY created_at DESC LIMIT ?`;
      params.push(safeLimit);
      const rows = backend.db.prepare(sql).all(...params) as any[];
      return rows.map(mapAuditRow);
    }

    let sql = `SELECT * FROM mi_access_audit WHERE tenant_id = $1`;
    const params: any[] = [tenantId];
    if (spaceId) {
      params.push(spaceId);
      sql += ` AND space_id = $${params.length}`;
    }
    params.push(safeLimit);
    sql += ` ORDER BY created_at DESC LIMIT $${params.length}`;
    const res = await backend.db.executeQuery(sql, params);
    return res.rows.map(mapAuditRow);
  }
}

function mapSpaceDocumentRow(row: any): SpaceDocumentMembership {
  return {
    id: String(row.id),
    spaceId: String(row.space_id),
    tenantId: String(row.tenant_id),
    artifactId: String(row.artifact_id),
    artifactVersionId: String(row.artifact_version_id),
    extractionId: row.extraction_id ? String(row.extraction_id) : null,
    governanceState: String(row.governance_state) as GovernanceState,
    isRedacted: Boolean(row.is_redacted),
    isTrainingBlocked: Boolean(row.is_training_blocked),
    addedByUserId: row.added_by_user_id ? String(row.added_by_user_id) : null,
    addedAt: String(row.added_at),
    updatedAt: String(row.updated_at),
    artifactFilename: row.original_filename ? String(row.original_filename) : undefined,
    artifactCategory: row.file_category ? String(row.file_category) : undefined,
    fileExtension: row.file_extension ? String(row.file_extension) : undefined,
    byteSize: row.byte_size !== undefined && row.byte_size !== null ? Number(row.byte_size) : undefined,
    blockCount: row.block_count !== undefined && row.block_count !== null ? Number(row.block_count) : undefined,
    extractionStatus: row.extraction_status ? String(row.extraction_status) : undefined,
  };
}

function mapPermissionRow(row: any): ResourcePermission {
  return {
    permissionId: String(row.permission_id),
    tenantId: String(row.tenant_id),
    resourceType: String(row.resource_type) as ResourceType,
    resourceId: String(row.resource_id),
    subjectType: String(row.subject_type) as SubjectType,
    subjectId: String(row.subject_id),
    accessLevel: String(row.access_level) as ResourceAccessLevel,
    grantedByUserId: row.granted_by_user_id ? String(row.granted_by_user_id) : null,
    createdAt: String(row.created_at),
  };
}

function mapDecisionRow(row: any): GovernanceDecision {
  return {
    decisionId: String(row.decision_id),
    tenantId: String(row.tenant_id),
    spaceId: row.space_id ? String(row.space_id) : null,
    artifactId: String(row.artifact_id),
    artifactVersionId: String(row.artifact_version_id),
    blockId: row.block_id ? String(row.block_id) : null,
    inclusionState: String(row.inclusion_state) as GovernanceState,
    isRedacted: Boolean(row.is_redacted),
    isTrainingBlocked: Boolean(row.is_training_blocked),
    reason: row.reason ? String(row.reason) : null,
    decidedByUserId: row.decided_by_user_id ? String(row.decided_by_user_id) : null,
    createdAt: String(row.created_at),
  };
}

function mapRedactionRuleRow(row: any): RedactionRule {
  return {
    ruleId: String(row.rule_id),
    tenantId: String(row.tenant_id),
    spaceId: row.space_id ? String(row.space_id) : null,
    ruleName: String(row.rule_name),
    ruleType: String(row.rule_type) as RedactionRule['ruleType'],
    pattern: String(row.pattern),
    maskReplacement: String(row.mask_replacement ?? '[REDACTED]'),
    isActive: Boolean(row.is_active),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapRedactionResultRow(row: any): RedactionResultRecord {
  return {
    resultId: String(row.result_id),
    tenantId: String(row.tenant_id),
    spaceId: String(row.space_id),
    artifactVersionId: String(row.artifact_version_id),
    extractionId: String(row.extraction_id),
    transformationVersion: Number(row.transformation_version ?? 1),
    rulesApplied: safeJsonParse(row.rules_applied_json, []),
    redactedBlocks: safeJsonParse(row.redacted_blocks_json, []),
    totalReplacements: Number(row.total_replacements ?? 0),
    createdAt: String(row.created_at),
  };
}

function mapPolicyRow(row: any): GovernancePolicy {
  return {
    policyId: String(row.policy_id),
    tenantId: String(row.tenant_id),
    spaceId: row.space_id ? String(row.space_id) : null,
    policyName: String(row.policy_name),
    defaultInclusionState: String(row.default_inclusion_state) as GovernanceState,
    defaultTrainingBlocked: Boolean(row.default_training_blocked),
    autoRedactionEnabled: Boolean(row.auto_redaction_enabled),
    rulesConfig: safeJsonParse<Record<string, unknown>>(row.rules_config_json, {}),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAuditRow(row: any): AccessAuditRecord {
  return {
    auditId: String(row.audit_id),
    tenantId: String(row.tenant_id),
    spaceId: row.space_id ? String(row.space_id) : null,
    artifactVersionId: row.artifact_version_id ? String(row.artifact_version_id) : null,
    action: String(row.action),
    actorType: String(row.actor_type) as any,
    actorId: String(row.actor_id),
    purpose: String(row.purpose) as any,
    decision: String(row.decision) as any,
    denialReason: row.denial_reason ? String(row.denial_reason) : null,
    metadata: safeJsonParse(row.metadata_json, {}),
    ipAddress: row.ip_address ? String(row.ip_address) : null,
    userAgent: row.user_agent ? String(row.user_agent) : null,
    createdAt: String(row.created_at),
  };
}
