/**
 * OriginZero Model Intelligence — Phase 6 Universal Connectors Dual-Driver Store.
 *
 * Manages SQLite & PostgreSQL persistence for:
 *  - mi_connector_credentials (AES-256-GCM encrypted secrets; metadata-only on public reads)
 *  - mi_connectors (tenant/project-scoped connector instances & sync policy)
 *  - mi_connector_oauth_states (CSPRNG single-use short-lived OAuth state)
 *  - mi_connector_resources (source-to-vault immutable lineage map)
 *  - mi_connector_checkpoints (durable incremental sync cursors & change tokens)
 *  - mi_connector_permissions (source ACL entries & OriginZero mappings)
 *  - mi_connector_sync_jobs (durable job queue, retry, cancellation, dead-letter)
 *  - mi_connector_webhook_events (replay-protected idempotent webhook events)
 *  - mi_connector_audit (metadata-only audit trail)
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {
  ConnectorError,
  type ConnectorAuthType,
  type ConnectorCategory,
  type ConnectorCheckpoint,
  type ConnectorPermissionRecord,
  type ConnectorRecord,
  type ConnectorResourceRecord,
  type ConnectorStatus,
  type DeletionPolicy,
  type PermissionPolicy,
  type SyncJobRecord,
  type SyncJobStatus,
  type SyncMode,
} from './types.ts';

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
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

const SENSITIVE_AUDIT_KEYS = new Set([
  'accesstoken',
  'refreshtoken',
  'apitoken',
  'apikey',
  'secret',
  'webhooksecret',
  'clientsecret',
  'password',
  'connectionstring',
  'serviceaccountjson',
  'token',
  'credential',
  'ciphertext',
  'ciphertextb64',
  'authorization',
  'codeverifier',
  'code',
  'rawbody',
]);

function sanitizeAuditMetadata(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta || typeof meta !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

export const SQLITE_CONNECTORS_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_connector_credentials (
  credential_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  auth_type TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  masked_preview TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by_user_id TEXT,
  last_rotated_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_conn_creds_tenant
  ON mi_connector_credentials(tenant_id, provider, status);

CREATE TABLE IF NOT EXISTS mi_connectors (
  connector_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  provider TEXT NOT NULL,
  category TEXT NOT NULL,
  display_name TEXT NOT NULL,
  connector_version TEXT NOT NULL DEFAULT '1.0.0',
  auth_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'configured',
  credential_id TEXT REFERENCES mi_connector_credentials(credential_id) ON DELETE SET NULL,
  webhook_secret_credential_id TEXT REFERENCES mi_connector_credentials(credential_id) ON DELETE SET NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  destination_space_ids_json TEXT NOT NULL DEFAULT '[]',
  selected_resource_ids_json TEXT NOT NULL DEFAULT '[]',
  sync_mode TEXT NOT NULL DEFAULT 'incremental',
  sync_interval_seconds INTEGER NOT NULL DEFAULT 3600,
  next_sync_at TEXT,
  deletion_policy TEXT NOT NULL DEFAULT 'remove_from_spaces',
  permission_policy TEXT NOT NULL DEFAULT 'admin_only_if_unknown',
  last_sync_at TEXT,
  last_sync_status TEXT,
  last_sync_error TEXT,
  last_tested_at TEXT,
  last_test_status TEXT,
  last_test_error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_connectors_tenant
  ON mi_connectors(tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_connectors_due
  ON mi_connectors(status, next_sync_at);

CREATE TABLE IF NOT EXISTS mi_connector_oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_verifier_ciphertext_b64 TEXT,
  code_verifier_iv_b64 TEXT,
  code_verifier_tag_b64 TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_conn_oauth_expires
  ON mi_connector_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS mi_connector_resources (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  external_resource_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  name TEXT NOT NULL,
  source_url TEXT,
  source_owner TEXT,
  source_modified_at TEXT,
  etag TEXT,
  content_sha256 TEXT,
  artifact_id TEXT,
  latest_version_id TEXT,
  latest_extraction_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'active',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  last_imported_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(connector_id, external_resource_id)
);
CREATE INDEX IF NOT EXISTS idx_mi_conn_resources_conn
  ON mi_connector_resources(tenant_id, connector_id, sync_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_connector_checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL DEFAULT 'default',
  cursor_value TEXT,
  change_token TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  UNIQUE(connector_id, scope_key)
);

CREATE TABLE IF NOT EXISTS mi_connector_permissions (
  permission_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  external_resource_id TEXT NOT NULL,
  principal_type TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  principal_display TEXT,
  source_role TEXT NOT NULL,
  mapped_access_level TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  UNIQUE(connector_id, external_resource_id, principal_type, principal_id)
);
CREATE INDEX IF NOT EXISTS idx_mi_conn_perms_res
  ON mi_connector_permissions(tenant_id, connector_id, external_resource_id);

CREATE TABLE IF NOT EXISTS mi_connector_sync_jobs (
  job_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  sync_mode TEXT NOT NULL DEFAULT 'incremental',
  status TEXT NOT NULL DEFAULT 'queued',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  discovered_count INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  deleted_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  dead_letter_reason TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_conn_jobs_conn
  ON mi_connector_sync_jobs(tenant_id, connector_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_conn_jobs_status
  ON mi_connector_sync_jobs(status, next_retry_at);

CREATE TABLE IF NOT EXISTS mi_connector_webhook_events (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL REFERENCES mi_connectors(connector_id) ON DELETE CASCADE,
  delivery_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL DEFAULT 0,
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  error_message TEXT,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE(connector_id, delivery_id)
);

CREATE TABLE IF NOT EXISTS mi_connector_audit (
  audit_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mi_conn_audit_tenant
  ON mi_connector_audit(tenant_id, created_at DESC);
`;

export const SQLITE_CONNECTORS_DOWN_SQL = `
DROP TABLE IF EXISTS mi_connector_audit;
DROP TABLE IF EXISTS mi_connector_webhook_events;
DROP TABLE IF EXISTS mi_connector_sync_jobs;
DROP TABLE IF EXISTS mi_connector_permissions;
DROP TABLE IF EXISTS mi_connector_checkpoints;
DROP TABLE IF EXISTS mi_connector_resources;
DROP TABLE IF EXISTS mi_connector_oauth_states;
DROP TABLE IF EXISTS mi_connectors;
DROP TABLE IF EXISTS mi_connector_credentials;
`;

export function applySqliteConnectorsSchema(db: DatabaseSync): void {
  db.exec(SQLITE_CONNECTORS_UP_SQL);
}

export function rollbackSqliteConnectorsSchema(db: DatabaseSync): void {
  db.exec(SQLITE_CONNECTORS_DOWN_SQL);
}

export interface EncryptedConnectorCredentialRow {
  credentialId: string;
  tenantId: string;
  provider: string;
  authType: string;
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  keyVersion: number;
  maskedPreview: string;
  scopes: string[];
  expiresAt: string | null;
  status: 'active' | 'revoked';
}

export interface OAuthStateRecord {
  stateHash: string;
  tenantId: string;
  userId: string;
  connectorId: string;
  provider: string;
  redirectUri: string;
  codeVerifierCiphertextB64: string | null;
  codeVerifierIvB64: string | null;
  codeVerifierTagB64: string | null;
  expiresAt: string;
  consumedAt: string | null;
}

export interface ConnectorAuditRecord {
  auditId: string;
  tenantId: string;
  connectorId: string | null;
  action: string;
  actorType: string;
  actorId: string;
  outcome: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

type DbBackend =
  | {driver: 'sqlite'; db: DatabaseSync}
  | {driver: 'postgres'; db: PostgresDatabaseAdapter};

export class ConnectorStore {
  private readonly explicitSqlite?: DatabaseSync;
  private readonly explicitPg?: PostgresDatabaseAdapter;
  private sqliteInitialized = false;

  constructor(options: {sqliteDb?: DatabaseSync; pgAdapter?: PostgresDatabaseAdapter} = {}) {
    this.explicitSqlite = options.sqliteDb;
    this.explicitPg = options.pgAdapter;
  }

  private resolveBackend(): DbBackend {
    if (this.explicitPg) return {driver: 'postgres', db: this.explicitPg};
    if (this.explicitSqlite) {
      if (!this.sqliteInitialized) {
        applySqliteConnectorsSchema(this.explicitSqlite);
        this.sqliteInitialized = true;
      }
      return {driver: 'sqlite', db: this.explicitSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const pDb = getDatabase() as PersistentDatabase & {rawDb?: DatabaseSync};
    const raw = (pDb as unknown as {db?: DatabaseSync; rawDb?: DatabaseSync}).rawDb ??
      (pDb as unknown as {db?: DatabaseSync}).db;
    if (!raw) {
      throw new ConnectorError('Database handle unavailable for connectors.', 503, 'DB_UNAVAILABLE');
    }
    if (!this.sqliteInitialized) {
      applySqliteConnectorsSchema(raw);
      this.sqliteInitialized = true;
    }
    return {driver: 'sqlite', db: raw};
  }

  private async queryAll(sql: string, params: unknown[] = []): Promise<any[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      return backend.db.prepare(sql).all(...(params as any[])) as any[];
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return res.rows as any[];
  }

  private async queryOne(sql: string, params: unknown[] = []): Promise<any | null> {
    const rows = await this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private async execute(sql: string, params: unknown[] = []): Promise<{changes: number}> {
    const backend = this.resolveBackend();
    if (backend.driver === 'sqlite') {
      const info = backend.db.prepare(sql).run(...(params as any[])) as {changes?: number | bigint};
      return {changes: Number(info.changes ?? 0)};
    }
    const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
    return {changes: Number(res.rowCount ?? 0)};
  }

  // ── Credentials ────────────────────────────────────────────────────────────

  async saveCredential(input: {
    credentialId?: string;
    tenantId: string;
    provider: string;
    authType: string;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
    keyVersion: number;
    maskedPreview: string;
    scopes?: string[];
    expiresAt?: string | null;
    createdByUserId?: string | null;
  }): Promise<{credentialId: string; maskedPreview: string; expiresAt: string | null}> {
    const credentialId = input.credentialId ?? `ccrd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_connector_credentials (
        credential_id, tenant_id, provider, auth_type, ciphertext_b64, iv_b64, auth_tag_b64,
        key_version, masked_preview, scopes_json, expires_at, status, created_by_user_id,
        last_rotated_at, revoked_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, ?, ?)`,
      [
        credentialId,
        input.tenantId,
        input.provider,
        input.authType,
        input.ciphertextB64,
        input.ivB64,
        input.authTagB64,
        input.keyVersion,
        input.maskedPreview,
        JSON.stringify(input.scopes ?? []),
        input.expiresAt ?? null,
        input.createdByUserId ?? null,
        now,
        now,
        now,
      ]
    );
    return {credentialId, maskedPreview: input.maskedPreview, expiresAt: input.expiresAt ?? null};
  }

  async rotateCredential(input: {
    tenantId: string;
    credentialId: string;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
    keyVersion: number;
    maskedPreview: string;
    scopes?: string[];
    expiresAt?: string | null;
  }): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.execute(
      `UPDATE mi_connector_credentials
       SET ciphertext_b64 = ?, iv_b64 = ?, auth_tag_b64 = ?, key_version = ?,
           masked_preview = ?, scopes_json = ?, expires_at = ?, status = 'active',
           last_rotated_at = ?, revoked_at = NULL, updated_at = ?
       WHERE tenant_id = ? AND credential_id = ?`,
      [
        input.ciphertextB64,
        input.ivB64,
        input.authTagB64,
        input.keyVersion,
        input.maskedPreview,
        JSON.stringify(input.scopes ?? []),
        input.expiresAt ?? null,
        now,
        now,
        input.tenantId,
        input.credentialId,
      ]
    );
    return res.changes > 0;
  }

  async revokeCredential(tenantId: string, credentialId: string): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.execute(
      `UPDATE mi_connector_credentials
       SET status = 'revoked', ciphertext_b64 = '', iv_b64 = '', auth_tag_b64 = '',
           revoked_at = ?, updated_at = ?
       WHERE tenant_id = ? AND credential_id = ?`,
      [now, now, tenantId, credentialId]
    );
    return res.changes > 0;
  }

  /** Internal only — never expose raw row over HTTP. */
  async getCredentialSecretRow(
    tenantId: string,
    credentialId: string
  ): Promise<EncryptedConnectorCredentialRow | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_connector_credentials
       WHERE tenant_id = ? AND credential_id = ? AND status = 'active' LIMIT 1`,
      [tenantId, credentialId]
    );
    if (!row) return null;
    return {
      credentialId: String(row.credential_id),
      tenantId: String(row.tenant_id),
      provider: String(row.provider),
      authType: String(row.auth_type),
      ciphertextB64: String(row.ciphertext_b64),
      ivB64: String(row.iv_b64),
      authTagB64: String(row.auth_tag_b64),
      keyVersion: Number(row.key_version ?? 1),
      maskedPreview: String(row.masked_preview),
      scopes: safeJsonParse<string[]>(row.scopes_json, []),
      expiresAt: row.expires_at ? String(row.expires_at) : null,
      status: String(row.status) === 'revoked' ? 'revoked' : 'active',
    };
  }

  // ── Connectors ─────────────────────────────────────────────────────────────

  private mapConnectorRow(row: any): ConnectorRecord {
    const credStatusRaw = row.credential_status ? String(row.credential_status) : '';
    return {
      connectorId: String(row.connector_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      provider: String(row.provider),
      category: String(row.category) as ConnectorCategory,
      displayName: String(row.display_name),
      connectorVersion: String(row.connector_version ?? '1.0.0'),
      authType: String(row.auth_type) as ConnectorAuthType,
      status: String(row.status) as ConnectorStatus,
      credentialId: row.credential_id ? String(row.credential_id) : null,
      credentialMaskedPreview: row.credential_masked_preview ? String(row.credential_masked_preview) : null,
      credentialStatus:
        credStatusRaw === 'active' ? 'active' : credStatusRaw === 'revoked' ? 'revoked' : 'none',
      credentialExpiresAt: row.credential_expires_at ? String(row.credential_expires_at) : null,
      webhookConfigured: Boolean(row.webhook_secret_credential_id),
      config: safeJsonParse<Record<string, unknown>>(row.config_json, {}),
      destinationSpaceIds: safeJsonParse<string[]>(row.destination_space_ids_json, []),
      selectedResourceIds: safeJsonParse<string[]>(row.selected_resource_ids_json, []),
      syncMode: String(row.sync_mode ?? 'incremental') as SyncMode,
      syncIntervalSeconds: Number(row.sync_interval_seconds ?? 3600),
      nextSyncAt: row.next_sync_at ? String(row.next_sync_at) : null,
      deletionPolicy: String(row.deletion_policy ?? 'remove_from_spaces') as DeletionPolicy,
      permissionPolicy: String(row.permission_policy ?? 'admin_only_if_unknown') as PermissionPolicy,
      lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
      lastSyncStatus: row.last_sync_status ? String(row.last_sync_status) : null,
      lastSyncError: row.last_sync_error ? String(row.last_sync_error) : null,
      lastTestedAt: row.last_tested_at ? String(row.last_tested_at) : null,
      lastTestStatus: row.last_test_status === 'ok' ? 'ok' : row.last_test_status === 'error' ? 'error' : null,
      lastTestError: row.last_test_error ? String(row.last_test_error) : null,
      createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private connectorSelectSql(): string {
    return `
      SELECT c.*,
             cr.masked_preview AS credential_masked_preview,
             cr.status AS credential_status,
             cr.expires_at AS credential_expires_at
      FROM mi_connectors c
      LEFT JOIN mi_connector_credentials cr
        ON cr.credential_id = c.credential_id AND cr.tenant_id = c.tenant_id
    `;
  }

  async createConnector(input: {
    connectorId?: string;
    tenantId: string;
    projectId?: string | null;
    provider: string;
    category: ConnectorCategory;
    displayName: string;
    connectorVersion: string;
    authType: ConnectorAuthType;
    status?: ConnectorStatus;
    credentialId?: string | null;
    webhookSecretCredentialId?: string | null;
    config?: Record<string, unknown>;
    destinationSpaceIds?: string[];
    selectedResourceIds?: string[];
    syncMode?: SyncMode;
    syncIntervalSeconds?: number;
    nextSyncAt?: string | null;
    deletionPolicy?: DeletionPolicy;
    permissionPolicy?: PermissionPolicy;
    createdByUserId?: string | null;
  }): Promise<ConnectorRecord> {
    const connectorId = input.connectorId ?? `conn_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_connectors (
        connector_id, tenant_id, project_id, provider, category, display_name, connector_version,
        auth_type, status, credential_id, webhook_secret_credential_id, config_json,
        destination_space_ids_json, selected_resource_ids_json, sync_mode, sync_interval_seconds,
        next_sync_at, deletion_policy, permission_policy, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        connectorId,
        input.tenantId,
        input.projectId ?? null,
        input.provider,
        input.category,
        input.displayName.trim(),
        input.connectorVersion,
        input.authType,
        input.status ?? 'configured',
        input.credentialId ?? null,
        input.webhookSecretCredentialId ?? null,
        JSON.stringify(input.config ?? {}),
        JSON.stringify(input.destinationSpaceIds ?? []),
        JSON.stringify(input.selectedResourceIds ?? []),
        input.syncMode ?? 'incremental',
        Math.max(0, Math.trunc(input.syncIntervalSeconds ?? 3600)),
        input.nextSyncAt ?? null,
        input.deletionPolicy ?? 'remove_from_spaces',
        input.permissionPolicy ?? 'admin_only_if_unknown',
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );
    return (await this.getConnectorById(input.tenantId, connectorId))!;
  }

  async getConnectorById(tenantId: string, connectorId: string): Promise<ConnectorRecord | null> {
    const row = await this.queryOne(
      `${this.connectorSelectSql()} WHERE c.tenant_id = ? AND c.connector_id = ? LIMIT 1`,
      [tenantId, connectorId]
    );
    return row ? this.mapConnectorRow(row) : null;
  }

  /** Internal webhook/callback lookup (caller MUST verify state or HMAC signature). */
  async getConnectorByIdInternal(connectorId: string): Promise<(ConnectorRecord & {webhookSecretCredentialId: string | null}) | null> {
    const row = await this.queryOne(
      `${this.connectorSelectSql()} WHERE c.connector_id = ? LIMIT 1`,
      [connectorId]
    );
    if (!row) return null;
    return {
      ...this.mapConnectorRow(row),
      webhookSecretCredentialId: row.webhook_secret_credential_id ? String(row.webhook_secret_credential_id) : null,
    };
  }

  async listConnectors(tenantId: string, options?: {projectId?: string | null; provider?: string}): Promise<ConnectorRecord[]> {
    const clauses: string[] = ['c.tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (options?.projectId) {
      clauses.push('(c.project_id = ? OR c.project_id IS NULL)');
      params.push(options.projectId);
    }
    if (options?.provider) {
      clauses.push('c.provider = ?');
      params.push(options.provider);
    }
    const rows = await this.queryAll(
      `${this.connectorSelectSql()} WHERE ${clauses.join(' AND ')} ORDER BY c.updated_at DESC`,
      params
    );
    return rows.map((r) => this.mapConnectorRow(r));
  }

  async listDueConnectors(nowIso: string, limit = 25): Promise<ConnectorRecord[]> {
    const rows = await this.queryAll(
      `${this.connectorSelectSql()}
       WHERE c.status = 'connected'
         AND c.sync_interval_seconds > 0
         AND c.next_sync_at IS NOT NULL
         AND c.next_sync_at <= ?
       ORDER BY c.next_sync_at ASC
       LIMIT ?`,
      [nowIso, Math.max(1, Math.min(100, limit))]
    );
    return rows.map((r) => this.mapConnectorRow(r));
  }

  async updateConnector(
    tenantId: string,
    connectorId: string,
    patch: {
      displayName?: string;
      status?: ConnectorStatus;
      authType?: ConnectorAuthType;
      credentialId?: string | null;
      webhookSecretCredentialId?: string | null;
      config?: Record<string, unknown>;
      destinationSpaceIds?: string[];
      selectedResourceIds?: string[];
      syncMode?: SyncMode;
      syncIntervalSeconds?: number;
      nextSyncAt?: string | null;
      deletionPolicy?: DeletionPolicy;
      permissionPolicy?: PermissionPolicy;
      lastSyncAt?: string | null;
      lastSyncStatus?: string | null;
      lastSyncError?: string | null;
      lastTestedAt?: string | null;
      lastTestStatus?: 'ok' | 'error' | null;
      lastTestError?: string | null;
    }
  ): Promise<ConnectorRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];

    const add = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };

    if (patch.displayName !== undefined) add('display_name', patch.displayName.trim());
    if (patch.status !== undefined) add('status', patch.status);
    if (patch.authType !== undefined) add('auth_type', patch.authType);
    if (patch.credentialId !== undefined) add('credential_id', patch.credentialId);
    if (patch.webhookSecretCredentialId !== undefined) add('webhook_secret_credential_id', patch.webhookSecretCredentialId);
    if (patch.config !== undefined) add('config_json', JSON.stringify(patch.config));
    if (patch.destinationSpaceIds !== undefined) add('destination_space_ids_json', JSON.stringify(patch.destinationSpaceIds));
    if (patch.selectedResourceIds !== undefined) add('selected_resource_ids_json', JSON.stringify(patch.selectedResourceIds));
    if (patch.syncMode !== undefined) add('sync_mode', patch.syncMode);
    if (patch.syncIntervalSeconds !== undefined) add('sync_interval_seconds', Math.max(0, Math.trunc(patch.syncIntervalSeconds)));
    if (patch.nextSyncAt !== undefined) add('next_sync_at', patch.nextSyncAt);
    if (patch.deletionPolicy !== undefined) add('deletion_policy', patch.deletionPolicy);
    if (patch.permissionPolicy !== undefined) add('permission_policy', patch.permissionPolicy);
    if (patch.lastSyncAt !== undefined) add('last_sync_at', patch.lastSyncAt);
    if (patch.lastSyncStatus !== undefined) add('last_sync_status', patch.lastSyncStatus);
    if (patch.lastSyncError !== undefined) add('last_sync_error', patch.lastSyncError);
    if (patch.lastTestedAt !== undefined) add('last_tested_at', patch.lastTestedAt);
    if (patch.lastTestStatus !== undefined) add('last_test_status', patch.lastTestStatus);
    if (patch.lastTestError !== undefined) add('last_test_error', patch.lastTestError);

    if (sets.length === 0) return this.getConnectorById(tenantId, connectorId);

    add('updated_at', new Date().toISOString());
    params.push(tenantId, connectorId);

    const res = await this.execute(
      `UPDATE mi_connectors SET ${sets.join(', ')} WHERE tenant_id = ? AND connector_id = ?`,
      params
    );
    if (res.changes === 0) return null;
    return this.getConnectorById(tenantId, connectorId);
  }

  async deleteConnector(tenantId: string, connectorId: string): Promise<boolean> {
    const res = await this.execute(
      `DELETE FROM mi_connectors WHERE tenant_id = ? AND connector_id = ?`,
      [tenantId, connectorId]
    );
    return res.changes > 0;
  }

  // ── OAuth States (CSPRNG single-use) ───────────────────────────────────────

  async createOAuthState(input: {
    stateHash: string;
    tenantId: string;
    userId: string;
    connectorId: string;
    provider: string;
    redirectUri: string;
    codeVerifierCiphertextB64?: string | null;
    codeVerifierIvB64?: string | null;
    codeVerifierTagB64?: string | null;
    expiresAt: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_connector_oauth_states (
        state_hash, tenant_id, user_id, connector_id, provider, redirect_uri,
        code_verifier_ciphertext_b64, code_verifier_iv_b64, code_verifier_tag_b64,
        expires_at, consumed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      [
        input.stateHash,
        input.tenantId,
        input.userId,
        input.connectorId,
        input.provider,
        input.redirectUri,
        input.codeVerifierCiphertextB64 ?? null,
        input.codeVerifierIvB64 ?? null,
        input.codeVerifierTagB64 ?? null,
        input.expiresAt,
        now,
      ]
    );
  }

  async consumeOAuthState(stateHash: string, nowIso = new Date().toISOString()): Promise<OAuthStateRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_connector_oauth_states WHERE state_hash = ? LIMIT 1`,
      [stateHash]
    );
    if (!row) return null;
    const upd = await this.execute(
      `UPDATE mi_connector_oauth_states
       SET consumed_at = ?
       WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
      [nowIso, stateHash, nowIso]
    );
    if (upd.changes === 0) return null;
    return {
      stateHash: String(row.state_hash),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      connectorId: String(row.connector_id),
      provider: String(row.provider),
      redirectUri: String(row.redirect_uri),
      codeVerifierCiphertextB64: row.code_verifier_ciphertext_b64 ? String(row.code_verifier_ciphertext_b64) : null,
      codeVerifierIvB64: row.code_verifier_iv_b64 ? String(row.code_verifier_iv_b64) : null,
      codeVerifierTagB64: row.code_verifier_tag_b64 ? String(row.code_verifier_tag_b64) : null,
      expiresAt: String(row.expires_at),
      consumedAt: nowIso,
    };
  }

  // ── Connector Resources (Lineage Map) ──────────────────────────────────────

  private mapResourceRow(row: any): ConnectorResourceRecord {
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      connectorId: String(row.connector_id),
      externalResourceId: String(row.external_resource_id),
      resourceType: String(row.resource_type),
      name: String(row.name),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      sourceOwner: row.source_owner ? String(row.source_owner) : null,
      sourceModifiedAt: row.source_modified_at ? String(row.source_modified_at) : null,
      etag: row.etag ? String(row.etag) : null,
      contentSha256: row.content_sha256 ? String(row.content_sha256) : null,
      artifactId: row.artifact_id ? String(row.artifact_id) : null,
      latestVersionId: row.latest_version_id ? String(row.latest_version_id) : null,
      latestExtractionId: row.latest_extraction_id ? String(row.latest_extraction_id) : null,
      syncStatus: String(row.sync_status ?? 'active') as ConnectorResourceRecord['syncStatus'],
      metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
      lastImportedAt: row.last_imported_at ? String(row.last_imported_at) : null,
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async getResourceByExternalId(
    tenantId: string,
    connectorId: string,
    externalResourceId: string
  ): Promise<ConnectorResourceRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_connector_resources
       WHERE tenant_id = ? AND connector_id = ? AND external_resource_id = ? LIMIT 1`,
      [tenantId, connectorId, externalResourceId]
    );
    return row ? this.mapResourceRow(row) : null;
  }

  async upsertResource(input: {
    tenantId: string;
    connectorId: string;
    externalResourceId: string;
    resourceType: string;
    name: string;
    sourceUrl?: string | null;
    sourceOwner?: string | null;
    sourceModifiedAt?: string | null;
    etag?: string | null;
    contentSha256?: string | null;
    artifactId?: string | null;
    latestVersionId?: string | null;
    latestExtractionId?: string | null;
    syncStatus: 'active' | 'deleted' | 'skipped' | 'error';
    metadata?: Record<string, unknown>;
    lastImportedAt?: string | null;
    deletedAt?: string | null;
  }): Promise<ConnectorResourceRecord> {
    const now = new Date().toISOString();
    const id = `cres_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_connector_resources (
            id, tenant_id, connector_id, external_resource_id, resource_type, name,
            source_url, source_owner, source_modified_at, etag, content_sha256,
            artifact_id, latest_version_id, latest_extraction_id, sync_status,
            metadata_json, last_imported_at, deleted_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(connector_id, external_resource_id) DO UPDATE SET
            resource_type = excluded.resource_type,
            name = excluded.name,
            source_url = COALESCE(excluded.source_url, mi_connector_resources.source_url),
            source_owner = COALESCE(excluded.source_owner, mi_connector_resources.source_owner),
            source_modified_at = COALESCE(excluded.source_modified_at, mi_connector_resources.source_modified_at),
            etag = excluded.etag,
            content_sha256 = COALESCE(excluded.content_sha256, mi_connector_resources.content_sha256),
            artifact_id = COALESCE(excluded.artifact_id, mi_connector_resources.artifact_id),
            latest_version_id = COALESCE(excluded.latest_version_id, mi_connector_resources.latest_version_id),
            latest_extraction_id = COALESCE(excluded.latest_extraction_id, mi_connector_resources.latest_extraction_id),
            sync_status = excluded.sync_status,
            metadata_json = excluded.metadata_json,
            last_imported_at = COALESCE(excluded.last_imported_at, mi_connector_resources.last_imported_at),
            deleted_at = excluded.deleted_at,
            updated_at = excluded.updated_at`
        )
        .run(
          id,
          input.tenantId,
          input.connectorId,
          input.externalResourceId,
          input.resourceType,
          input.name,
          input.sourceUrl ?? null,
          input.sourceOwner ?? null,
          input.sourceModifiedAt ?? null,
          input.etag ?? null,
          input.contentSha256 ?? null,
          input.artifactId ?? null,
          input.latestVersionId ?? null,
          input.latestExtractionId ?? null,
          input.syncStatus,
          JSON.stringify(input.metadata ?? {}),
          input.lastImportedAt ?? null,
          input.deletedAt ?? null,
          now,
          now
        );
    } else {
      await backend.db.executeQuery(
        `INSERT INTO mi_connector_resources (
          id, tenant_id, connector_id, external_resource_id, resource_type, name,
          source_url, source_owner, source_modified_at, etag, content_sha256,
          artifact_id, latest_version_id, latest_extraction_id, sync_status,
          metadata_json, last_imported_at, deleted_at, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
        ON CONFLICT(connector_id, external_resource_id) DO UPDATE SET
          resource_type = EXCLUDED.resource_type,
          name = EXCLUDED.name,
          source_url = COALESCE(EXCLUDED.source_url, mi_connector_resources.source_url),
          source_owner = COALESCE(EXCLUDED.source_owner, mi_connector_resources.source_owner),
          source_modified_at = COALESCE(EXCLUDED.source_modified_at, mi_connector_resources.source_modified_at),
          etag = EXCLUDED.etag,
          content_sha256 = COALESCE(EXCLUDED.content_sha256, mi_connector_resources.content_sha256),
          artifact_id = COALESCE(EXCLUDED.artifact_id, mi_connector_resources.artifact_id),
          latest_version_id = COALESCE(EXCLUDED.latest_version_id, mi_connector_resources.latest_version_id),
          latest_extraction_id = COALESCE(EXCLUDED.latest_extraction_id, mi_connector_resources.latest_extraction_id),
          sync_status = EXCLUDED.sync_status,
          metadata_json = EXCLUDED.metadata_json,
          last_imported_at = COALESCE(EXCLUDED.last_imported_at, mi_connector_resources.last_imported_at),
          deleted_at = EXCLUDED.deleted_at,
          updated_at = EXCLUDED.updated_at`,
        [
          id,
          input.tenantId,
          input.connectorId,
          input.externalResourceId,
          input.resourceType,
          input.name,
          input.sourceUrl ?? null,
          input.sourceOwner ?? null,
          input.sourceModifiedAt ?? null,
          input.etag ?? null,
          input.contentSha256 ?? null,
          input.artifactId ?? null,
          input.latestVersionId ?? null,
          input.latestExtractionId ?? null,
          input.syncStatus,
          JSON.stringify(input.metadata ?? {}),
          input.lastImportedAt ?? null,
          input.deletedAt ?? null,
          now,
          now,
        ]
      );
    }
    return (await this.getResourceByExternalId(input.tenantId, input.connectorId, input.externalResourceId))!;
  }

  async listResources(
    tenantId: string,
    connectorId: string,
    options?: {status?: string; limit?: number}
  ): Promise<ConnectorResourceRecord[]> {
    const clauses: string[] = ['tenant_id = ?', 'connector_id = ?'];
    const params: unknown[] = [tenantId, connectorId];
    if (options?.status) {
      clauses.push('sync_status = ?');
      params.push(options.status);
    }
    const limit = Math.max(1, Math.min(500, options?.limit ?? 200));
    params.push(limit);
    const rows = await this.queryAll(
      `SELECT * FROM mi_connector_resources WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => this.mapResourceRow(r));
  }

  // ── Checkpoints ────────────────────────────────────────────────────────────

  async getCheckpoint(
    tenantId: string,
    connectorId: string,
    scopeKey = 'default'
  ): Promise<ConnectorCheckpoint | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_connector_checkpoints
       WHERE tenant_id = ? AND connector_id = ? AND scope_key = ? LIMIT 1`,
      [tenantId, connectorId, scopeKey]
    );
    if (!row) return null;
    return {
      scopeKey: String(row.scope_key),
      cursorValue: row.cursor_value ? String(row.cursor_value) : null,
      changeToken: row.change_token ? String(row.change_token) : null,
      metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
      updatedAt: String(row.updated_at),
    };
  }

  async saveCheckpoint(
    tenantId: string,
    connectorId: string,
    next: Omit<ConnectorCheckpoint, 'updatedAt'>
  ): Promise<ConnectorCheckpoint> {
    const now = new Date().toISOString();
    const id = `cckp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const backend = this.resolveBackend();

    if (backend.driver === 'sqlite') {
      backend.db
        .prepare(
          `INSERT INTO mi_connector_checkpoints (
            checkpoint_id, tenant_id, connector_id, scope_key, cursor_value, change_token, metadata_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(connector_id, scope_key) DO UPDATE SET
            cursor_value = excluded.cursor_value,
            change_token = excluded.change_token,
            metadata_json = excluded.metadata_json,
            updated_at = excluded.updated_at`
        )
        .run(
          id,
          tenantId,
          connectorId,
          next.scopeKey || 'default',
          next.cursorValue ?? null,
          next.changeToken ?? null,
          JSON.stringify(next.metadata ?? {}),
          now
        );
    } else {
      await backend.db.executeQuery(
        `INSERT INTO mi_connector_checkpoints (
          checkpoint_id, tenant_id, connector_id, scope_key, cursor_value, change_token, metadata_json, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(connector_id, scope_key) DO UPDATE SET
          cursor_value = EXCLUDED.cursor_value,
          change_token = EXCLUDED.change_token,
          metadata_json = EXCLUDED.metadata_json,
          updated_at = EXCLUDED.updated_at`,
        [
          id,
          tenantId,
          connectorId,
          next.scopeKey || 'default',
          next.cursorValue ?? null,
          next.changeToken ?? null,
          JSON.stringify(next.metadata ?? {}),
          now,
        ]
      );
    }
    return {
      scopeKey: next.scopeKey || 'default',
      cursorValue: next.cursorValue ?? null,
      changeToken: next.changeToken ?? null,
      metadata: next.metadata ?? {},
      updatedAt: now,
    };
  }

  // ── Source Permissions ─────────────────────────────────────────────────────

  async replaceResourcePermissions(
    tenantId: string,
    connectorId: string,
    externalResourceId: string,
    entries: Array<{
      principalType: string;
      principalId: string;
      principalDisplay: string | null;
      sourceRole: string;
      mappedAccessLevel: string;
    }>
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.execute(
      `DELETE FROM mi_connector_permissions
       WHERE tenant_id = ? AND connector_id = ? AND external_resource_id = ?`,
      [tenantId, connectorId, externalResourceId]
    );
    for (const e of entries) {
      const id = `cprm_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      await this.execute(
        `INSERT INTO mi_connector_permissions (
          permission_id, tenant_id, connector_id, external_resource_id,
          principal_type, principal_id, principal_display, source_role, mapped_access_level, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          tenantId,
          connectorId,
          externalResourceId,
          e.principalType,
          e.principalId,
          e.principalDisplay,
          e.sourceRole,
          e.mappedAccessLevel,
          now,
        ]
      );
    }
  }

  async listConnectorPermissions(
    tenantId: string,
    connectorId: string,
    externalResourceId?: string
  ): Promise<ConnectorPermissionRecord[]> {
    const clauses: string[] = ['tenant_id = ?', 'connector_id = ?'];
    const params: unknown[] = [tenantId, connectorId];
    if (externalResourceId) {
      clauses.push('external_resource_id = ?');
      params.push(externalResourceId);
    }
    const rows = await this.queryAll(
      `SELECT * FROM mi_connector_permissions WHERE ${clauses.join(' AND ')} ORDER BY synced_at DESC`,
      params
    );
    return rows.map((r) => ({
      permissionId: String(r.permission_id),
      tenantId: String(r.tenant_id),
      connectorId: String(r.connector_id),
      externalResourceId: String(r.external_resource_id),
      principalType: String(r.principal_type),
      principalId: String(r.principal_id),
      principalDisplay: r.principal_display ? String(r.principal_display) : null,
      sourceRole: String(r.source_role),
      mappedAccessLevel: String(r.mapped_access_level),
      syncedAt: String(r.synced_at),
    }));
  }

  // ── Sync Jobs ──────────────────────────────────────────────────────────────

  private mapJobRow(row: any): SyncJobRecord {
    return {
      jobId: String(row.job_id),
      tenantId: String(row.tenant_id),
      projectId: row.project_id ? String(row.project_id) : null,
      connectorId: String(row.connector_id),
      triggerType: String(row.trigger_type ?? 'manual') as SyncJobRecord['triggerType'],
      syncMode: String(row.sync_mode ?? 'incremental') as SyncMode,
      status: String(row.status ?? 'queued') as SyncJobStatus,
      attemptCount: Number(row.attempt_count ?? 0),
      maxAttempts: Number(row.max_attempts ?? 3),
      nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
      cancelRequested: Number(row.cancel_requested ?? 0) === 1,
      discoveredCount: Number(row.discovered_count ?? 0),
      importedCount: Number(row.imported_count ?? 0),
      updatedCount: Number(row.updated_count ?? 0),
      skippedCount: Number(row.skipped_count ?? 0),
      deletedCount: Number(row.deleted_count ?? 0),
      failedCount: Number(row.failed_count ?? 0),
      errorSummary: row.error_summary ? String(row.error_summary) : null,
      deadLetterReason: row.dead_letter_reason ? String(row.dead_letter_reason) : null,
      details: safeJsonParse<Record<string, unknown>>(row.details_json, {}),
      startedAt: row.started_at ? String(row.started_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
      createdAt: String(row.created_at),
    };
  }

  async createSyncJob(input: {
    tenantId: string;
    projectId?: string | null;
    connectorId: string;
    triggerType: 'manual' | 'scheduled' | 'webhook';
    syncMode: SyncMode;
    maxAttempts?: number;
    details?: Record<string, unknown>;
  }): Promise<SyncJobRecord> {
    const jobId = `csyn_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    await this.execute(
      `INSERT INTO mi_connector_sync_jobs (
        job_id, tenant_id, project_id, connector_id, trigger_type, sync_mode,
        status, attempt_count, max_attempts, cancel_requested, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, 0, ?, ?)`,
      [
        jobId,
        input.tenantId,
        input.projectId ?? null,
        input.connectorId,
        input.triggerType,
        input.syncMode,
        Math.max(1, Math.min(10, input.maxAttempts ?? 3)),
        JSON.stringify(input.details ?? {}),
        now,
      ]
    );
    return (await this.getSyncJob(input.tenantId, jobId))!;
  }

  async getSyncJob(tenantId: string, jobId: string): Promise<SyncJobRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_connector_sync_jobs WHERE tenant_id = ? AND job_id = ? LIMIT 1`,
      [tenantId, jobId]
    );
    return row ? this.mapJobRow(row) : null;
  }

  async updateSyncJob(
    tenantId: string,
    jobId: string,
    patch: Partial<{
      status: SyncJobStatus;
      attemptCount: number;
      nextRetryAt: string | null;
      discoveredCount: number;
      importedCount: number;
      updatedCount: number;
      skippedCount: number;
      deletedCount: number;
      failedCount: number;
      errorSummary: string | null;
      deadLetterReason: string | null;
      details: Record<string, unknown>;
      startedAt: string | null;
      completedAt: string | null;
    }>
  ): Promise<SyncJobRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    const add = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.status !== undefined) add('status', patch.status);
    if (patch.attemptCount !== undefined) add('attempt_count', patch.attemptCount);
    if (patch.nextRetryAt !== undefined) add('next_retry_at', patch.nextRetryAt);
    if (patch.discoveredCount !== undefined) add('discovered_count', patch.discoveredCount);
    if (patch.importedCount !== undefined) add('imported_count', patch.importedCount);
    if (patch.updatedCount !== undefined) add('updated_count', patch.updatedCount);
    if (patch.skippedCount !== undefined) add('skipped_count', patch.skippedCount);
    if (patch.deletedCount !== undefined) add('deleted_count', patch.deletedCount);
    if (patch.failedCount !== undefined) add('failed_count', patch.failedCount);
    if (patch.errorSummary !== undefined) add('error_summary', patch.errorSummary);
    if (patch.deadLetterReason !== undefined) add('dead_letter_reason', patch.deadLetterReason);
    if (patch.details !== undefined) add('details_json', JSON.stringify(patch.details));
    if (patch.startedAt !== undefined) add('started_at', patch.startedAt);
    if (patch.completedAt !== undefined) add('completed_at', patch.completedAt);

    if (sets.length === 0) return this.getSyncJob(tenantId, jobId);
    params.push(tenantId, jobId);
    await this.execute(
      `UPDATE mi_connector_sync_jobs SET ${sets.join(', ')} WHERE tenant_id = ? AND job_id = ?`,
      params
    );
    return this.getSyncJob(tenantId, jobId);
  }

  async requestCancelSyncJob(tenantId: string, connectorId: string, jobId: string): Promise<boolean> {
    const res = await this.execute(
      `UPDATE mi_connector_sync_jobs
       SET cancel_requested = 1
       WHERE tenant_id = ? AND connector_id = ? AND job_id = ?
         AND status IN ('queued', 'running', 'failed')`,
      [tenantId, connectorId, jobId]
    );
    return res.changes > 0;
  }

  async listSyncJobs(tenantId: string, connectorId: string, limit = 50): Promise<SyncJobRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_connector_sync_jobs
       WHERE tenant_id = ? AND connector_id = ?
       ORDER BY created_at DESC LIMIT ?`,
      [tenantId, connectorId, Math.max(1, Math.min(200, limit))]
    );
    return rows.map((r) => this.mapJobRow(r));
  }

  async listDeadLetterJobs(tenantId: string, connectorId?: string, limit = 50): Promise<SyncJobRecord[]> {
    const clauses: string[] = ['tenant_id = ?', "status = 'dead_letter'"];
    const params: unknown[] = [tenantId];
    if (connectorId) {
      clauses.push('connector_id = ?');
      params.push(connectorId);
    }
    params.push(Math.max(1, Math.min(200, limit)));
    const rows = await this.queryAll(
      `SELECT * FROM mi_connector_sync_jobs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => this.mapJobRow(r));
  }

  async listDueRetryJobs(nowIso: string, limit = 20): Promise<SyncJobRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_connector_sync_jobs
       WHERE status = 'failed'
         AND cancel_requested = 0
         AND next_retry_at IS NOT NULL
         AND next_retry_at <= ?
         AND attempt_count < max_attempts
       ORDER BY next_retry_at ASC LIMIT ?`,
      [nowIso, Math.max(1, Math.min(100, limit))]
    );
    return rows.map((r) => this.mapJobRow(r));
  }

  // ── Webhook Events (Idempotent & Replay-Protected) ─────────────────────────

  async recordWebhookEvent(input: {
    tenantId: string;
    connectorId: string;
    deliveryId: string;
    provider: string;
    eventType: string;
    signatureValid: boolean;
    payloadSha256: string;
    status: 'received' | 'processed' | 'ignored' | 'rejected';
    errorMessage?: string | null;
  }): Promise<{inserted: boolean; eventId: string}> {
    const eventId = `cwhk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    try {
      await this.execute(
        `INSERT INTO mi_connector_webhook_events (
          event_id, tenant_id, connector_id, delivery_id, provider, event_type,
          signature_valid, payload_sha256, status, error_message, received_at, processed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          eventId,
          input.tenantId,
          input.connectorId,
          input.deliveryId,
          input.provider,
          input.eventType,
          input.signatureValid ? 1 : 0,
          input.payloadSha256,
          input.status,
          input.errorMessage ?? null,
          now,
          input.status === 'received' ? null : now,
        ]
      );
      return {inserted: true, eventId};
    } catch (err: any) {
      const msg = String(err?.message ?? '');
      if (/unique|constraint|duplicate/i.test(msg)) {
        return {inserted: false, eventId: ''};
      }
      throw err;
    }
  }

  async markWebhookEventStatus(
    tenantId: string,
    eventId: string,
    status: 'processed' | 'ignored' | 'rejected',
    errorMessage?: string | null
  ): Promise<void> {
    await this.execute(
      `UPDATE mi_connector_webhook_events
       SET status = ?, error_message = ?, processed_at = ?
       WHERE tenant_id = ? AND event_id = ?`,
      [status, errorMessage ?? null, new Date().toISOString(), tenantId, eventId]
    );
  }

  // ── Audit Trail (Metadata-Only) ────────────────────────────────────────────

  async logAudit(input: {
    tenantId: string;
    connectorId?: string | null;
    action: string;
    actorType: 'user' | 'system' | 'webhook' | 'scheduler';
    actorId: string;
    outcome: 'success' | 'failure' | 'denied';
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
  }): Promise<void> {
    const auditId = `caud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const safeMeta = sanitizeAuditMetadata(input.metadata);
    await this.execute(
      `INSERT INTO mi_connector_audit (
        audit_id, tenant_id, connector_id, action, actor_type, actor_id, outcome,
        metadata_json, ip_address, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        auditId,
        input.tenantId,
        input.connectorId ?? null,
        input.action,
        input.actorType,
        input.actorId,
        input.outcome,
        JSON.stringify(safeMeta),
        input.ipAddress ?? null,
        new Date().toISOString(),
      ]
    );
  }

  async listAudit(tenantId: string, connectorId?: string, limit = 100): Promise<ConnectorAuditRecord[]> {
    const clauses: string[] = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (connectorId) {
      clauses.push('connector_id = ?');
      params.push(connectorId);
    }
    params.push(Math.max(1, Math.min(500, limit)));
    const rows = await this.queryAll(
      `SELECT * FROM mi_connector_audit WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map((r) => ({
      auditId: String(r.audit_id),
      tenantId: String(r.tenant_id),
      connectorId: r.connector_id ? String(r.connector_id) : null,
      action: String(r.action),
      actorType: String(r.actor_type),
      actorId: String(r.actor_id),
      outcome: String(r.outcome),
      metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json, {}),
      ipAddress: r.ip_address ? String(r.ip_address) : null,
      createdAt: String(r.created_at),
    }));
  }
}
