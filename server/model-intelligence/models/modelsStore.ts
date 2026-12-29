/**
 * OriginZero Model Intelligence — Phase 5 BYOM Dual-Driver Store (SQLite & PostgreSQL).
 *
 * Manages:
 *  - mi_model_credentials (AES-256-GCM encrypted secrets; metadata-only on list/get)
 *  - mi_model_configs (tenant-isolated model registry & default selection)
 *  - mi_model_usage (provider-separated token/latency/cost observability)
 *  - mi_model_audit (metadata-only audit trail — never stores prompts, raw text, or secrets)
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import type {
  CredentialMetadataRecord,
  CustomHttpConfig,
  EncryptedCredentialRow,
  ModelCapabilities,
  ModelConfigRecord,
  ModelLimits,
  ModelPricing,
  ModelUsageRecord,
  ProviderId,
} from './types.ts';
import {ModelGatewayError} from './types.ts';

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
  'apikey',
  'secret',
  'password',
  'token',
  'credential',
  'ciphertext',
  'ciphertextb64',
  'authorization',
  'x-api-key',
  'x-goog-api-key',
  'prompt',
  'content',
  'messages',
  'rawtext',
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

export const SQLITE_MODELS_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_model_credentials (
  credential_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  provider TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  masked_preview TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by_user_id TEXT,
  last_rotated_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_credentials_tenant
  ON mi_model_credentials(tenant_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_model_configs (
  model_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  endpoint_url TEXT,
  credential_id TEXT REFERENCES mi_model_credentials(credential_id) ON DELETE SET NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  pricing_json TEXT NOT NULL DEFAULT '{}',
  limits_json TEXT NOT NULL DEFAULT '{}',
  last_tested_at TEXT,
  last_test_status TEXT,
  last_test_error TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_configs_tenant
  ON mi_model_configs(tenant_id, is_enabled, is_default DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_model_usage (
  usage_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  workspace_id TEXT,
  conversation_id TEXT,
  request_id TEXT NOT NULL,
  model_id TEXT,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  retrieval_latency_ms INTEGER NOT NULL DEFAULT 0,
  inference_latency_ms INTEGER NOT NULL DEFAULT 0,
  total_latency_ms INTEGER NOT NULL DEFAULT 0,
  retrieval_result_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL,
  actual_cost_usd REAL,
  cost_source TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_usage_tenant_created
  ON mi_model_usage(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mi_model_usage_workspace
  ON mi_model_usage(tenant_id, workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mi_model_audit (
  audit_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  action TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_model_audit_tenant
  ON mi_model_audit(tenant_id, created_at DESC);
`;

export const SQLITE_MODELS_DOWN_SQL = `
DROP TABLE IF EXISTS mi_model_audit;
DROP TABLE IF EXISTS mi_model_usage;
DROP TABLE IF EXISTS mi_model_configs;
DROP TABLE IF EXISTS mi_model_credentials;
`;

function ensureSqliteModelsColumns(db: DatabaseSync): void {
  const cols = new Set(
    (db.prepare(`PRAGMA table_info(mi_model_usage)`).all() as Array<{name: string}>).map((c) => c.name)
  );
  if (!cols.has('actual_cost_usd')) {
    db.exec(`ALTER TABLE mi_model_usage ADD COLUMN actual_cost_usd REAL`);
  }
  if (!cols.has('cost_source')) {
    db.exec(`ALTER TABLE mi_model_usage ADD COLUMN cost_source TEXT`);
  }
}

export function applySqliteModelsSchema(db: DatabaseSync): void {
  db.exec(SQLITE_MODELS_UP_SQL);
  ensureSqliteModelsColumns(db);
}

export function rollbackSqliteModelsSchema(db: DatabaseSync): void {
  db.exec(SQLITE_MODELS_DOWN_SQL);
}

const DEFAULT_CAPABILITIES: ModelCapabilities = {
  contextWindow: null,
  maxOutputTokens: null,
  supportsStreaming: 'unknown',
  supportsToolCalling: 'unknown',
  inputModalities: ['text'],
  outputModalities: ['text'],
  capabilityStatus: 'unknown',
};

const DEFAULT_PRICING: ModelPricing = {
  inputCostPer1MTokensUsd: null,
  outputCostPer1MTokensUsd: null,
  currency: 'USD',
  source: 'unknown',
};

const DEFAULT_LIMITS: ModelLimits = {
  maxContextChars: 24_000,
  maxOutputTokens: 1024,
  timeoutMs: 45_000,
  maxResponseBytes: 4 * 1024 * 1024,
};

function computeConfigurationStatus(input: {
  provider: ProviderId;
  isEnabled: boolean;
  credentialId: string | null;
  credentialStatus: 'active' | 'revoked' | 'none';
}): ModelConfigRecord['configurationStatus'] {
  if (!input.isEnabled) return 'disabled';
  const requiresKey =
    input.provider === 'openai' || input.provider === 'anthropic' || input.provider === 'gemini';
  if (input.credentialStatus === 'revoked') return 'credential_revoked';
  if (requiresKey && (!input.credentialId || input.credentialStatus !== 'active')) {
    return 'missing_credential';
  }
  return 'configured';
}

function mapCredentialMeta(row: Record<string, any>): CredentialMetadataRecord {
  return {
    credentialId: String(row.credential_id),
    tenantId: String(row.tenant_id),
    label: String(row.label),
    provider: String(row.provider) as ProviderId,
    keyVersion: Number(row.key_version ?? 1),
    maskedPreview: String(row.masked_preview),
    status: row.status === 'revoked' ? 'revoked' : 'active',
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    lastRotatedAt: row.last_rotated_at ? String(row.last_rotated_at) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapModelConfig(row: Record<string, any>): ModelConfigRecord {
  const provider = String(row.provider) as ProviderId;
  const isEnabled = Boolean(Number(row.is_enabled ?? 1));
  const credentialId = row.credential_id ? String(row.credential_id) : null;
  const credentialStatus: 'active' | 'revoked' | 'none' = !credentialId
    ? 'none'
    : row.credential_status === 'active'
      ? 'active'
      : 'revoked';

  const capabilitiesParsed = safeJsonParse<Record<string, unknown>>(row.capabilities_json, {});
  const rawCustomHttp = capabilitiesParsed.__customHttp;
  const customHttp: CustomHttpConfig | null =
    rawCustomHttp && typeof rawCustomHttp === 'object' && !Array.isArray(rawCustomHttp)
      ? (rawCustomHttp as CustomHttpConfig)
      : null;
  const {__customHttp: _ignoredCustomHttp, ...capabilitiesRaw} = capabilitiesParsed;
  const pricingRaw = safeJsonParse<Partial<ModelPricing>>(row.pricing_json, {});
  const limitsRaw = safeJsonParse<Partial<ModelLimits>>(row.limits_json, {});

  const pricing: ModelPricing = {
    inputCostPer1MTokensUsd:
      typeof pricingRaw.inputCostPer1MTokensUsd === 'number' &&
      Number.isFinite(pricingRaw.inputCostPer1MTokensUsd)
        ? pricingRaw.inputCostPer1MTokensUsd
        : null,
    outputCostPer1MTokensUsd:
      typeof pricingRaw.outputCostPer1MTokensUsd === 'number' &&
      Number.isFinite(pricingRaw.outputCostPer1MTokensUsd)
        ? pricingRaw.outputCostPer1MTokensUsd
        : null,
    currency: 'USD',
    source:
      typeof pricingRaw.inputCostPer1MTokensUsd === 'number' ||
      typeof pricingRaw.outputCostPer1MTokensUsd === 'number'
        ? 'customer_configured'
        : 'unknown',
  };

  return {
    modelId: String(row.model_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    provider,
    modelName: String(row.model_name),
    displayName: String(row.display_name),
    endpointUrl: row.endpoint_url ? String(row.endpoint_url) : null,
    credentialId,
    credentialMaskedPreview: row.masked_preview ? String(row.masked_preview) : null,
    credentialStatus,
    isDefault: Boolean(Number(row.is_default ?? 0)),
    isEnabled,
    capabilities: {
      ...DEFAULT_CAPABILITIES,
      ...(capabilitiesRaw as Partial<ModelCapabilities>),
    },
    pricing,
    limits: {
      ...DEFAULT_LIMITS,
      ...limitsRaw,
    },
    customHttp,
    lastTestedAt: row.last_tested_at ? String(row.last_tested_at) : null,
    lastTestStatus:
      row.last_test_status === 'ok' || row.last_test_status === 'error'
        ? row.last_test_status
        : null,
    lastTestError: row.last_test_error ? String(row.last_test_error) : null,
    configurationStatus: computeConfigurationStatus({
      provider,
      isEnabled,
      credentialId,
      credentialStatus,
    }),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapUsageRow(row: Record<string, any>): ModelUsageRecord {
  return {
    usageId: String(row.usage_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    workspaceId: row.workspace_id ? String(row.workspace_id) : null,
    conversationId: row.conversation_id ? String(row.conversation_id) : null,
    requestId: String(row.request_id),
    modelId: row.model_id ? String(row.model_id) : null,
    provider: String(row.provider) as ProviderId,
    modelName: String(row.model_name),
    actorType: (row.actor_type as 'user' | 'api_key' | 'system') ?? 'system',
    actorId: String(row.actor_id),
    inputTokens: row.input_tokens === null || row.input_tokens === undefined ? null : Number(row.input_tokens),
    outputTokens:
      row.output_tokens === null || row.output_tokens === undefined ? null : Number(row.output_tokens),
    retrievalLatencyMs: Number(row.retrieval_latency_ms ?? 0),
    inferenceLatencyMs: Number(row.inference_latency_ms ?? 0),
    totalLatencyMs: Number(row.total_latency_ms ?? 0),
    retrievalResultCount: Number(row.retrieval_result_count ?? 0),
    estimatedCostUsd:
      row.estimated_cost_usd === null || row.estimated_cost_usd === undefined
        ? null
        : Number(row.estimated_cost_usd),
    actualCostUsd:
      row.actual_cost_usd === null || row.actual_cost_usd === undefined
        ? null
        : Number(row.actual_cost_usd),
    costSource: row.cost_source ? String(row.cost_source) : null,
    errorCode: row.error_code ? String(row.error_code) : null,
    createdAt: String(row.created_at),
  };
}

export class ModelsStore {
  private readonly injectedSqlite?: DatabaseSync;
  private readonly injectedPg?: PostgresDatabaseAdapter;
  private initializedSqlite = new WeakSet<DatabaseSync>();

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
      if (!this.initializedSqlite.has(this.injectedSqlite)) {
        applySqliteModelsSchema(this.injectedSqlite);
        this.initializedSqlite.add(this.injectedSqlite);
      }
      return {driver: 'sqlite', db: this.injectedSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) {
      return {driver: 'postgres', db: pg};
    }
    const persistent = getDatabase() as PersistentDatabase;
    const sqlite = persistent.getSqliteConnection();
    if (!this.initializedSqlite.has(sqlite)) {
      applySqliteModelsSchema(sqlite);
      this.initializedSqlite.add(sqlite);
    }
    return {driver: 'sqlite', db: sqlite};
  }

  private async runExec(sql: string, params: unknown[] = []): Promise<void> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      await backend.db.executeQuery(toPgPlaceholders(sql), params);
    } else {
      backend.db.prepare(sql).run(...(params as any[]));
    }
  }

  private async queryAll<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const backend = this.resolveBackend();
    if (backend.driver === 'postgres') {
      const res = await backend.db.executeQuery(toPgPlaceholders(sql), params);
      return res.rows as T[];
    }
    return backend.db.prepare(sql).all(...(params as any[])) as T[];
  }

  private async queryOne<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.queryAll<T>(sql, params);
    return rows[0] ?? null;
  }

  // ── Encrypted Credentials ───────────────────────────────────────────────────

  async createCredential(input: {
    tenantId: string;
    label: string;
    provider: ProviderId;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
    keyVersion: number;
    maskedPreview: string;
    createdByUserId?: string | null;
  }): Promise<CredentialMetadataRecord> {
    const now = new Date().toISOString();
    const credentialId = `cred_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

    await this.runExec(
      `INSERT INTO mi_model_credentials (
        credential_id, tenant_id, label, provider, ciphertext_b64, iv_b64, auth_tag_b64,
        key_version, masked_preview, status, created_by_user_id, last_rotated_at, revoked_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, NULL, ?, ?)`,
      [
        credentialId,
        input.tenantId,
        input.label.trim() || `${input.provider} credential`,
        input.provider,
        input.ciphertextB64,
        input.ivB64,
        input.authTagB64,
        input.keyVersion,
        input.maskedPreview,
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );

    return {
      credentialId,
      tenantId: input.tenantId,
      label: input.label.trim() || `${input.provider} credential`,
      provider: input.provider,
      keyVersion: input.keyVersion,
      maskedPreview: input.maskedPreview,
      status: 'active',
      createdByUserId: input.createdByUserId ?? null,
      lastRotatedAt: null,
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  async getCredentialMetadata(
    tenantId: string,
    credentialId: string
  ): Promise<CredentialMetadataRecord | null> {
    const row = await this.queryOne(
      `SELECT credential_id, tenant_id, label, provider, key_version, masked_preview,
              status, created_by_user_id, last_rotated_at, revoked_at, created_at, updated_at
         FROM mi_model_credentials
        WHERE tenant_id = ? AND credential_id = ?`,
      [tenantId, credentialId]
    );
    return row ? mapCredentialMeta(row) : null;
  }

  async listCredentialMetadata(tenantId: string): Promise<CredentialMetadataRecord[]> {
    const rows = await this.queryAll(
      `SELECT credential_id, tenant_id, label, provider, key_version, masked_preview,
              status, created_by_user_id, last_rotated_at, revoked_at, created_at, updated_at
         FROM mi_model_credentials
        WHERE tenant_id = ?
        ORDER BY updated_at DESC`,
      [tenantId]
    );
    return rows.map(mapCredentialMeta);
  }

  /**
   * INTERNAL ONLY: retrieves encrypted ciphertext columns for runtime decryption.
   * Never expose this object directly through HTTP or MCP responses.
   */
  async getEncryptedCredentialInternal(
    tenantId: string,
    credentialId: string
  ): Promise<EncryptedCredentialRow | null> {
    const row = await this.queryOne(
      `SELECT credential_id, tenant_id, label, provider, ciphertext_b64, iv_b64, auth_tag_b64,
              key_version, masked_preview, status, created_by_user_id, last_rotated_at, revoked_at,
              created_at, updated_at
         FROM mi_model_credentials
        WHERE tenant_id = ? AND credential_id = ?`,
      [tenantId, credentialId]
    );
    if (!row) return null;
    return {
      ...mapCredentialMeta(row),
      ciphertextB64: String(row.ciphertext_b64),
      ivB64: String(row.iv_b64),
      authTagB64: String(row.auth_tag_b64),
    };
  }

  async rotateCredential(input: {
    tenantId: string;
    credentialId: string;
    ciphertextB64: string;
    ivB64: string;
    authTagB64: string;
    keyVersion: number;
    maskedPreview: string;
  }): Promise<CredentialMetadataRecord | null> {
    const existing = await this.getCredentialMetadata(input.tenantId, input.credentialId);
    if (!existing) return null;
    const now = new Date().toISOString();
    await this.runExec(
      `UPDATE mi_model_credentials
          SET ciphertext_b64 = ?, iv_b64 = ?, auth_tag_b64 = ?, key_version = ?,
              masked_preview = ?, status = 'active', last_rotated_at = ?, revoked_at = NULL,
              updated_at = ?
        WHERE tenant_id = ? AND credential_id = ?`,
      [
        input.ciphertextB64,
        input.ivB64,
        input.authTagB64,
        input.keyVersion,
        input.maskedPreview,
        now,
        now,
        input.tenantId,
        input.credentialId,
      ]
    );
    return this.getCredentialMetadata(input.tenantId, input.credentialId);
  }

  async revokeCredential(tenantId: string, credentialId: string): Promise<boolean> {
    const existing = await this.getCredentialMetadata(tenantId, credentialId);
    if (!existing) return false;
    const now = new Date().toISOString();
    // Overwrite encrypted bytes with empty marker on revoke so key material cannot be decrypted later
    await this.runExec(
      `UPDATE mi_model_credentials
          SET ciphertext_b64 = '', iv_b64 = '', auth_tag_b64 = '', masked_preview = '[revoked]',
              status = 'revoked', revoked_at = ?, updated_at = ?
        WHERE tenant_id = ? AND credential_id = ?`,
      [now, now, tenantId, credentialId]
    );
    return true;
  }

  // ── Model Registry ──────────────────────────────────────────────────────────

  async createModelConfig(input: {
    tenantId: string;
    projectId?: string | null;
    provider: ProviderId;
    modelName: string;
    displayName: string;
    endpointUrl?: string | null;
    credentialId?: string | null;
    isDefault?: boolean;
    isEnabled?: boolean;
    capabilities?: Partial<ModelCapabilities>;
    pricing?: Partial<ModelPricing>;
    limits?: Partial<ModelLimits>;
    customHttp?: CustomHttpConfig | null;
    createdByUserId?: string | null;
  }): Promise<ModelConfigRecord> {
    const now = new Date().toISOString();
    const modelId = `mdl_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

    if (input.isDefault) {
      await this.runExec(
        `UPDATE mi_model_configs SET is_default = 0, updated_at = ? WHERE tenant_id = ?`,
        [now, input.tenantId]
      );
    }

    const capabilities: ModelCapabilities & {__customHttp?: CustomHttpConfig} = {
      ...DEFAULT_CAPABILITIES,
      ...(input.capabilities ?? {}),
      ...(input.customHttp ? {__customHttp: input.customHttp} : {}),
    };
    const pricing: ModelPricing = {
      inputCostPer1MTokensUsd:
        typeof input.pricing?.inputCostPer1MTokensUsd === 'number'
          ? input.pricing.inputCostPer1MTokensUsd
          : null,
      outputCostPer1MTokensUsd:
        typeof input.pricing?.outputCostPer1MTokensUsd === 'number'
          ? input.pricing.outputCostPer1MTokensUsd
          : null,
      currency: 'USD',
      source:
        typeof input.pricing?.inputCostPer1MTokensUsd === 'number' ||
        typeof input.pricing?.outputCostPer1MTokensUsd === 'number'
          ? 'customer_configured'
          : 'unknown',
    };
    const limits: ModelLimits = {...DEFAULT_LIMITS, ...(input.limits ?? {})};

    await this.runExec(
      `INSERT INTO mi_model_configs (
        model_id, tenant_id, project_id, provider, model_name, display_name, endpoint_url,
        credential_id, is_default, is_enabled, capabilities_json, pricing_json, limits_json,
        last_tested_at, last_test_status, last_test_error, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
      [
        modelId,
        input.tenantId,
        input.projectId ?? null,
        input.provider,
        input.modelName.trim(),
        input.displayName.trim() || input.modelName.trim(),
        input.endpointUrl?.trim() || null,
        input.credentialId ?? null,
        input.isDefault ? 1 : 0,
        input.isEnabled === false ? 0 : 1,
        JSON.stringify(capabilities),
        JSON.stringify(pricing),
        JSON.stringify(limits),
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );

    const created = await this.getModelConfigById(input.tenantId, modelId);
    if (!created) {
      throw new ModelGatewayError('Failed to persist model configuration.', 500, 'MODEL_CREATE_FAILED');
    }
    return created;
  }

  async getModelConfigById(tenantId: string, modelId: string): Promise<ModelConfigRecord | null> {
    const row = await this.queryOne(
      `SELECT m.*, c.masked_preview, c.status AS credential_status
         FROM mi_model_configs m
         LEFT JOIN mi_model_credentials c
           ON c.credential_id = m.credential_id AND c.tenant_id = m.tenant_id
        WHERE m.tenant_id = ? AND m.model_id = ?`,
      [tenantId, modelId]
    );
    return row ? mapModelConfig(row) : null;
  }

  async listModelConfigs(
    tenantId: string,
    options: {includeDisabled?: boolean; provider?: ProviderId} = {}
  ): Promise<ModelConfigRecord[]> {
    const clauses = ['m.tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (options.includeDisabled === false) {
      clauses.push('m.is_enabled = 1');
    }
    if (options.provider) {
      clauses.push('m.provider = ?');
      params.push(options.provider);
    }

    const rows = await this.queryAll(
      `SELECT m.*, c.masked_preview, c.status AS credential_status
         FROM mi_model_configs m
         LEFT JOIN mi_model_credentials c
           ON c.credential_id = m.credential_id AND c.tenant_id = m.tenant_id
        WHERE ${clauses.join(' AND ')}
        ORDER BY m.is_default DESC, m.updated_at DESC`,
      params
    );
    return rows.map(mapModelConfig);
  }

  async getDefaultModelConfig(tenantId: string): Promise<ModelConfigRecord | null> {
    const row = await this.queryOne(
      `SELECT m.*, c.masked_preview, c.status AS credential_status
         FROM mi_model_configs m
         LEFT JOIN mi_model_credentials c
           ON c.credential_id = m.credential_id AND c.tenant_id = m.tenant_id
        WHERE m.tenant_id = ? AND m.is_enabled = 1
        ORDER BY m.is_default DESC, m.updated_at DESC
        LIMIT 1`,
      [tenantId]
    );
    return row ? mapModelConfig(row) : null;
  }

  async updateModelConfig(
    tenantId: string,
    modelId: string,
    patch: {
      displayName?: string;
      modelName?: string;
      endpointUrl?: string | null;
      credentialId?: string | null;
      isDefault?: boolean;
      isEnabled?: boolean;
      capabilities?: Partial<ModelCapabilities>;
      pricing?: Partial<ModelPricing>;
      limits?: Partial<ModelLimits>;
      customHttp?: CustomHttpConfig | null;
      lastTestedAt?: string | null;
      lastTestStatus?: 'ok' | 'error' | null;
      lastTestError?: string | null;
    }
  ): Promise<ModelConfigRecord | null> {
    const existing = await this.getModelConfigById(tenantId, modelId);
    if (!existing) return null;

    const now = new Date().toISOString();
    if (patch.isDefault === true) {
      await this.runExec(
        `UPDATE mi_model_configs SET is_default = 0, updated_at = ? WHERE tenant_id = ?`,
        [now, tenantId]
      );
    }

    const nextDisplayName = patch.displayName !== undefined ? patch.displayName.trim() : existing.displayName;
    const nextModelName = patch.modelName !== undefined ? patch.modelName.trim() : existing.modelName;
    const nextEndpoint = patch.endpointUrl !== undefined ? patch.endpointUrl : existing.endpointUrl;
    const nextCredentialId = patch.credentialId !== undefined ? patch.credentialId : existing.credentialId;
    const nextIsDefault = patch.isDefault !== undefined ? patch.isDefault : existing.isDefault;
    const nextIsEnabled = patch.isEnabled !== undefined ? patch.isEnabled : existing.isEnabled;
    const nextCustomHttp = patch.customHttp !== undefined ? patch.customHttp : existing.customHttp ?? null;
    const nextCaps: ModelCapabilities & {__customHttp?: CustomHttpConfig} = {
      ...(patch.capabilities ? {...existing.capabilities, ...patch.capabilities} : existing.capabilities),
      ...(nextCustomHttp ? {__customHttp: nextCustomHttp} : {}),
    };
    const nextPricing: ModelPricing = patch.pricing
      ? {
          inputCostPer1MTokensUsd:
            patch.pricing.inputCostPer1MTokensUsd !== undefined
              ? patch.pricing.inputCostPer1MTokensUsd
              : existing.pricing.inputCostPer1MTokensUsd,
          outputCostPer1MTokensUsd:
            patch.pricing.outputCostPer1MTokensUsd !== undefined
              ? patch.pricing.outputCostPer1MTokensUsd
              : existing.pricing.outputCostPer1MTokensUsd,
          currency: 'USD',
          source: 'customer_configured',
        }
      : existing.pricing;
    if (
      nextPricing.inputCostPer1MTokensUsd === null &&
      nextPricing.outputCostPer1MTokensUsd === null
    ) {
      nextPricing.source = 'unknown';
    }
    const nextLimits = patch.limits ? {...existing.limits, ...patch.limits} : existing.limits;
    const nextTestedAt = patch.lastTestedAt !== undefined ? patch.lastTestedAt : existing.lastTestedAt;
    const nextTestStatus = patch.lastTestStatus !== undefined ? patch.lastTestStatus : existing.lastTestStatus;
    const nextTestError = patch.lastTestError !== undefined ? patch.lastTestError : existing.lastTestError;

    await this.runExec(
      `UPDATE mi_model_configs
          SET display_name = ?, model_name = ?, endpoint_url = ?, credential_id = ?,
              is_default = ?, is_enabled = ?, capabilities_json = ?, pricing_json = ?,
              limits_json = ?, last_tested_at = ?, last_test_status = ?, last_test_error = ?,
              updated_at = ?
        WHERE tenant_id = ? AND model_id = ?`,
      [
        nextDisplayName || nextModelName,
        nextModelName,
        nextEndpoint ? nextEndpoint.trim() : null,
        nextCredentialId,
        nextIsDefault ? 1 : 0,
        nextIsEnabled ? 1 : 0,
        JSON.stringify(nextCaps),
        JSON.stringify(nextPricing),
        JSON.stringify(nextLimits),
        nextTestedAt,
        nextTestStatus,
        nextTestError,
        now,
        tenantId,
        modelId,
      ]
    );

    return this.getModelConfigById(tenantId, modelId);
  }

  async deleteModelConfig(tenantId: string, modelId: string): Promise<boolean> {
    const existing = await this.getModelConfigById(tenantId, modelId);
    if (!existing) return false;
    await this.runExec(`DELETE FROM mi_model_configs WHERE tenant_id = ? AND model_id = ?`, [
      tenantId,
      modelId,
    ]);
    return true;
  }

  // ── Usage Observability ─────────────────────────────────────────────────────

  async recordUsage(input: Omit<ModelUsageRecord, 'usageId' | 'createdAt'>): Promise<ModelUsageRecord> {
    const usageId = `use_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const createdAt = new Date().toISOString();

    await this.runExec(
      `INSERT INTO mi_model_usage (
        usage_id, tenant_id, project_id, workspace_id, conversation_id, request_id,
        model_id, provider, model_name, actor_type, actor_id, input_tokens, output_tokens,
        retrieval_latency_ms, inference_latency_ms, total_latency_ms, retrieval_result_count,
        estimated_cost_usd, actual_cost_usd, cost_source, error_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        usageId,
        input.tenantId,
        input.projectId ?? null,
        input.workspaceId ?? null,
        input.conversationId ?? null,
        input.requestId,
        input.modelId ?? null,
        input.provider,
        input.modelName,
        input.actorType,
        input.actorId,
        input.inputTokens,
        input.outputTokens,
        Math.max(0, Math.round(input.retrievalLatencyMs)),
        Math.max(0, Math.round(input.inferenceLatencyMs)),
        Math.max(0, Math.round(input.totalLatencyMs)),
        Math.max(0, Math.round(input.retrievalResultCount)),
        input.estimatedCostUsd,
        input.actualCostUsd ?? null,
        input.costSource ?? null,
        input.errorCode ?? null,
        createdAt,
      ]
    );

    return {...input, usageId, createdAt};
  }

  async getWorkspaceDailyCount(tenantId: string, workspaceId: string): Promise<number> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const row = await this.queryOne<{cnt: number | string}>(
      `SELECT COUNT(*) AS cnt FROM mi_model_usage
        WHERE tenant_id = ? AND workspace_id = ? AND created_at >= ?`,
      [tenantId, workspaceId, since]
    );
    return Number(row?.cnt ?? 0);
  }

  async getUsageSummary(
    tenantId: string,
    options: {workspaceId?: string; limit?: number} = {}
  ): Promise<{
    totalRequests: number;
    errorCount: number;
    totalInputTokens: number | null;
    totalOutputTokens: number | null;
    totalEstimatedCostUsd: number | null;
    totalActualCostUsd: number | null;
    avgLatencyMs: number;
    byProvider: Array<{
      provider: ProviderId;
      requests: number;
      inputTokens: number | null;
      outputTokens: number | null;
      estimatedCostUsd: number | null;
      actualCostUsd: number | null;
      errors: number;
    }>;
    byModel: Array<{
      modelId: string | null;
      provider: ProviderId;
      modelName: string;
      requests: number;
      actualCostUsd: number | null;
      avgActualCostPerRequestUsd: number | null;
      estimatedCostUsd: number | null;
      costSource: string;
    }>;
    recent: ModelUsageRecord[];
  }> {
    const clauses = ['tenant_id = ?'];
    const params: unknown[] = [tenantId];
    if (options.workspaceId) {
      clauses.push('workspace_id = ?');
      params.push(options.workspaceId);
    }
    const whereSql = clauses.join(' AND ');
    const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 25)));

    const allRows = await this.queryAll(
      `SELECT * FROM mi_model_usage WHERE ${whereSql} ORDER BY created_at DESC LIMIT 500`,
      params
    );
    const records = allRows.map(mapUsageRow);

    let totalInput: number | null = null;
    let totalOutput: number | null = null;
    let totalCost: number | null = null;
    let totalActualCost: number | null = null;
    let latencySum = 0;
    let errorCount = 0;

    const providerMap = new Map<
      ProviderId,
      {
        provider: ProviderId;
        requests: number;
        inputTokens: number | null;
        outputTokens: number | null;
        estimatedCostUsd: number | null;
        actualCostUsd: number | null;
        errors: number;
      }
    >();

    const modelMap = new Map<
      string,
      {
        modelId: string | null;
        provider: ProviderId;
        modelName: string;
        requests: number;
        actualCostCount: number;
        actualCostUsd: number | null;
        estimatedCostUsd: number | null;
        costSource: string;
      }
    >();

    for (const r of records) {
      latencySum += r.totalLatencyMs;
      if (r.errorCode) errorCount++;
      if (r.inputTokens !== null) totalInput = (totalInput ?? 0) + r.inputTokens;
      if (r.outputTokens !== null) totalOutput = (totalOutput ?? 0) + r.outputTokens;
      if (r.estimatedCostUsd !== null) totalCost = (totalCost ?? 0) + r.estimatedCostUsd;
      if (r.actualCostUsd !== null && r.actualCostUsd !== undefined) {
        totalActualCost = (totalActualCost ?? 0) + r.actualCostUsd;
      }

      let p = providerMap.get(r.provider);
      if (!p) {
        p = {
          provider: r.provider,
          requests: 0,
          inputTokens: null,
          outputTokens: null,
          estimatedCostUsd: null,
          actualCostUsd: null,
          errors: 0,
        };
        providerMap.set(r.provider, p);
      }
      p.requests++;
      if (r.errorCode) p.errors++;
      if (r.inputTokens !== null) p.inputTokens = (p.inputTokens ?? 0) + r.inputTokens;
      if (r.outputTokens !== null) p.outputTokens = (p.outputTokens ?? 0) + r.outputTokens;
      if (r.estimatedCostUsd !== null) {
        p.estimatedCostUsd = (p.estimatedCostUsd ?? 0) + r.estimatedCostUsd;
      }
      if (r.actualCostUsd !== null && r.actualCostUsd !== undefined) {
        p.actualCostUsd = (p.actualCostUsd ?? 0) + r.actualCostUsd;
      }

      const mKey = r.modelId || `${r.provider}:${r.modelName}`;
      let m = modelMap.get(mKey);
      if (!m) {
        m = {
          modelId: r.modelId,
          provider: r.provider,
          modelName: r.modelName,
          requests: 0,
          actualCostCount: 0,
          actualCostUsd: null,
          estimatedCostUsd: null,
          costSource: r.costSource || (r.estimatedCostUsd !== null ? 'modeled' : 'unknown'),
        };
        modelMap.set(mKey, m);
      }
      m.requests++;
      if (r.actualCostUsd !== null && r.actualCostUsd !== undefined) {
        m.actualCostUsd = (m.actualCostUsd ?? 0) + r.actualCostUsd;
        m.actualCostCount++;
        m.costSource = r.costSource || 'litellm';
      }
      if (r.estimatedCostUsd !== null) {
        m.estimatedCostUsd = (m.estimatedCostUsd ?? 0) + r.estimatedCostUsd;
      }
    }

    return {
      totalRequests: records.length,
      errorCount,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalEstimatedCostUsd: totalCost !== null ? Number(totalCost.toFixed(6)) : null,
      totalActualCostUsd: totalActualCost !== null ? Number(totalActualCost.toFixed(6)) : null,
      avgLatencyMs: records.length > 0 ? Math.round(latencySum / records.length) : 0,
      byProvider: Array.from(providerMap.values()).map((p) => ({
        ...p,
        estimatedCostUsd:
          p.estimatedCostUsd !== null ? Number(p.estimatedCostUsd.toFixed(6)) : null,
        actualCostUsd: p.actualCostUsd !== null ? Number(p.actualCostUsd.toFixed(6)) : null,
      })),
      byModel: Array.from(modelMap.values()).map((m) => ({
        modelId: m.modelId,
        provider: m.provider,
        modelName: m.modelName,
        requests: m.requests,
        actualCostUsd: m.actualCostUsd !== null ? Number(m.actualCostUsd.toFixed(6)) : null,
        avgActualCostPerRequestUsd:
          m.actualCostUsd !== null && m.actualCostCount > 0
            ? Number((m.actualCostUsd / m.actualCostCount).toFixed(6))
            : null,
        estimatedCostUsd: m.estimatedCostUsd !== null ? Number(m.estimatedCostUsd.toFixed(6)) : null,
        costSource: m.costSource,
      })),
      recent: records.slice(0, limit),
    };
  }

  // ── Metadata-Only Audit Log ─────────────────────────────────────────────────

  async logAudit(input: {
    tenantId: string;
    resourceType: 'credential' | 'model' | 'workspace' | 'conversation';
    resourceId?: string | null;
    action: string;
    actorType: 'user' | 'api_key' | 'system';
    actorId: string;
    outcome: 'ALLOWED' | 'DENIED' | 'ERROR';
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
  }): Promise<string> {
    const auditId = `maud_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const now = new Date().toISOString();
    await this.runExec(
      `INSERT INTO mi_model_audit (
        audit_id, tenant_id, resource_type, resource_id, action, actor_type, actor_id,
        outcome, metadata_json, ip_address, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        auditId,
        input.tenantId,
        input.resourceType,
        input.resourceId ?? null,
        input.action,
        input.actorType,
        input.actorId,
        input.outcome,
        JSON.stringify(sanitizeAuditMetadata(input.metadata)),
        input.ipAddress ?? null,
        now,
      ]
    );
    return auditId;
  }

  async listAudit(
    tenantId: string,
    limit = 50
  ): Promise<
    Array<{
      auditId: string;
      resourceType: string;
      resourceId: string | null;
      action: string;
      actorType: string;
      actorId: string;
      outcome: string;
      metadata: Record<string, unknown>;
      createdAt: string;
    }>
  > {
    const rows = await this.queryAll(
      `SELECT audit_id, resource_type, resource_id, action, actor_type, actor_id,
              outcome, metadata_json, created_at
         FROM mi_model_audit
        WHERE tenant_id = ?
        ORDER BY created_at DESC
        LIMIT ?`,
      [tenantId, Math.min(200, Math.max(1, Math.trunc(limit)))]
    );
    return rows.map((r) => ({
      auditId: String(r.audit_id),
      resourceType: String(r.resource_type),
      resourceId: r.resource_id ? String(r.resource_id) : null,
      action: String(r.action),
      actorType: String(r.actor_type),
      actorId: String(r.actor_id),
      outcome: String(r.outcome),
      metadata: safeJsonParse<Record<string, unknown>>(r.metadata_json, {}),
      createdAt: String(r.created_at),
    }));
  }
}
