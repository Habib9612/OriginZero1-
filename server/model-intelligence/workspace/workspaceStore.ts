/**
 * OriginZero Model Intelligence — Phase 5 AI Workspace Dual-Driver Store.
 *
 * Manages:
 *  - mi_ai_workspaces
 *  - mi_workspace_permissions
 *  - mi_workspace_conversations
 *  - mi_workspace_messages
 */
import crypto from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {getDatabase, getPostgresAdapter} from '../../db/index.ts';
import type {PersistentDatabase} from '../../db/persistentDb.ts';
import type {PostgresDatabaseAdapter} from '../../db/postgresAdapter.ts';
import {applySqliteModelsSchema} from '../models/modelsStore.ts';
import type {ProviderId} from '../models/types.ts';
import type {
  AiWorkspaceRecord,
  ConversationRecord,
  GroundedConfidence,
  ValidatedCitation,
  WorkspaceBehaviorConfig,
  WorkspaceMessageRecord,
  WorkspacePermissionRecord,
  WorkspaceRetrievalConfig,
  WorkspaceStatus,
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

export const SQLITE_WORKSPACE_UP_SQL = `
CREATE TABLE IF NOT EXISTS mi_ai_workspaces (
  workspace_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  project_id TEXT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  model_id TEXT REFERENCES mi_model_configs(model_id) ON DELETE SET NULL,
  space_ids_json TEXT NOT NULL DEFAULT '[]',
  retrieval_config_json TEXT NOT NULL DEFAULT '{}',
  behavior_config_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ai_workspaces_tenant
  ON mi_ai_workspaces(tenant_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_workspace_permissions (
  permission_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES mi_ai_workspaces(workspace_id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  access_level TEXT NOT NULL,
  granted_by_user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, workspace_id, subject_type, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_mi_workspace_perms_ws
  ON mi_workspace_permissions(tenant_id, workspace_id);

CREATE TABLE IF NOT EXISTS mi_workspace_conversations (
  conversation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES mi_ai_workspaces(workspace_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by_actor_type TEXT NOT NULL,
  created_by_actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ws_conversations_ws
  ON mi_workspace_conversations(tenant_id, workspace_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS mi_workspace_messages (
  message_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES mi_ai_workspaces(workspace_id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES mi_workspace_conversations(conversation_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  model_id TEXT,
  provider TEXT,
  model_name TEXT,
  retrieval_id TEXT,
  citations_json TEXT NOT NULL DEFAULT '[]',
  confidence_json TEXT,
  usage_json TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mi_ws_messages_conv
  ON mi_workspace_messages(tenant_id, conversation_id, created_at ASC);
`;

export const SQLITE_WORKSPACE_DOWN_SQL = `
DROP TABLE IF EXISTS mi_workspace_messages;
DROP TABLE IF EXISTS mi_workspace_conversations;
DROP TABLE IF EXISTS mi_workspace_permissions;
DROP TABLE IF EXISTS mi_ai_workspaces;
`;

export function applySqliteWorkspaceSchema(db: DatabaseSync): void {
  applySqliteModelsSchema(db);
  db.exec(SQLITE_WORKSPACE_UP_SQL);
}

export const DEFAULT_RETRIEVAL_CONFIG: WorkspaceRetrievalConfig = {
  mode: 'hybrid',
  topK: 8,
  rerank: true,
  exactMatchPriority: true,
  maxContextChars: 16_000,
};

export const DEFAULT_BEHAVIOR_CONFIG: WorkspaceBehaviorConfig = {
  mode: 'grounded_only',
  systemInstructions: '',
  temperature: 0.2,
  maxOutputTokens: 1024,
  includeHistoryTurns: 4,
};

function mapWorkspace(row: Record<string, any>): AiWorkspaceRecord {
  return {
    workspaceId: String(row.workspace_id),
    tenantId: String(row.tenant_id),
    projectId: row.project_id ? String(row.project_id) : null,
    name: String(row.name),
    description: String(row.description ?? ''),
    status: (row.status as WorkspaceStatus) || 'active',
    modelId: row.model_id ? String(row.model_id) : null,
    spaceIds: safeJsonParse<string[]>(row.space_ids_json, []).filter(
      (s): s is string => typeof s === 'string' && s.trim().length > 0
    ),
    retrievalConfig: {
      ...DEFAULT_RETRIEVAL_CONFIG,
      ...safeJsonParse<Partial<WorkspaceRetrievalConfig>>(row.retrieval_config_json, {}),
    },
    behaviorConfig: {
      ...DEFAULT_BEHAVIOR_CONFIG,
      ...safeJsonParse<Partial<WorkspaceBehaviorConfig>>(row.behavior_config_json, {}),
    },
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapPermission(row: Record<string, any>): WorkspacePermissionRecord {
  return {
    permissionId: String(row.permission_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    subjectType: String(row.subject_type) as WorkspacePermissionRecord['subjectType'],
    subjectId: String(row.subject_id),
    accessLevel: String(row.access_level) as WorkspacePermissionRecord['accessLevel'],
    grantedByUserId: row.granted_by_user_id ? String(row.granted_by_user_id) : null,
    createdAt: String(row.created_at),
  };
}

function mapConversation(row: Record<string, any>): ConversationRecord {
  return {
    conversationId: String(row.conversation_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    status: row.status === 'archived' ? 'archived' : 'active',
    createdByActorType: (row.created_by_actor_type as ConversationRecord['createdByActorType']) || 'system',
    createdByActorId: String(row.created_by_actor_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMessage(row: Record<string, any>): WorkspaceMessageRecord {
  return {
    messageId: String(row.message_id),
    tenantId: String(row.tenant_id),
    workspaceId: String(row.workspace_id),
    conversationId: String(row.conversation_id),
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: String(row.content),
    modelId: row.model_id ? String(row.model_id) : null,
    provider: row.provider ? (String(row.provider) as ProviderId) : null,
    modelName: row.model_name ? String(row.model_name) : null,
    retrievalId: row.retrieval_id ? String(row.retrieval_id) : null,
    citations: safeJsonParse<ValidatedCitation[]>(row.citations_json, []),
    confidence: row.confidence_json
      ? safeJsonParse<GroundedConfidence | null>(row.confidence_json, null)
      : null,
    usage: row.usage_json ? safeJsonParse<WorkspaceMessageRecord['usage']>(row.usage_json, null) : null,
    status: (row.status as WorkspaceMessageRecord['status']) || 'completed',
    createdAt: String(row.created_at),
  };
}

export class WorkspaceStore {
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
    if (this.injectedPg) return {driver: 'postgres', db: this.injectedPg};
    if (this.injectedSqlite) {
      if (!this.initializedSqlite.has(this.injectedSqlite)) {
        applySqliteWorkspaceSchema(this.injectedSqlite);
        this.initializedSqlite.add(this.injectedSqlite);
      }
      return {driver: 'sqlite', db: this.injectedSqlite};
    }
    const pg = getPostgresAdapter();
    if (pg) return {driver: 'postgres', db: pg};
    const persistent = getDatabase() as PersistentDatabase;
    const sqlite = persistent.getSqliteConnection();
    if (!this.initializedSqlite.has(sqlite)) {
      applySqliteWorkspaceSchema(sqlite);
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

  // ── Workspaces ──────────────────────────────────────────────────────────────

  async createWorkspace(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    description?: string;
    modelId?: string | null;
    spaceIds?: string[];
    retrievalConfig?: Partial<WorkspaceRetrievalConfig>;
    behaviorConfig?: Partial<WorkspaceBehaviorConfig>;
    createdByUserId?: string | null;
  }): Promise<AiWorkspaceRecord> {
    const workspaceId = `ws_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const now = new Date().toISOString();
    const spaceIds = Array.from(new Set((input.spaceIds ?? []).filter((s) => s.trim().length > 0)));
    const retrievalConfig = {...DEFAULT_RETRIEVAL_CONFIG, ...(input.retrievalConfig ?? {})};
    const behaviorConfig = {...DEFAULT_BEHAVIOR_CONFIG, ...(input.behaviorConfig ?? {})};

    await this.runExec(
      `INSERT INTO mi_ai_workspaces (
        workspace_id, tenant_id, project_id, name, description, status, model_id,
        space_ids_json, retrieval_config_json, behavior_config_json,
        created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
      [
        workspaceId,
        input.tenantId,
        input.projectId ?? null,
        input.name.trim(),
        (input.description ?? '').trim(),
        input.modelId ?? null,
        JSON.stringify(spaceIds),
        JSON.stringify(retrievalConfig),
        JSON.stringify(behaviorConfig),
        input.createdByUserId ?? null,
        now,
        now,
      ]
    );

    return (await this.getWorkspaceById(input.tenantId, workspaceId))!;
  }

  async getWorkspaceById(tenantId: string, workspaceId: string): Promise<AiWorkspaceRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_ai_workspaces WHERE tenant_id = ? AND workspace_id = ?`,
      [tenantId, workspaceId]
    );
    return row ? mapWorkspace(row) : null;
  }

  async listWorkspaces(
    tenantId: string,
    options: {includeArchived?: boolean} = {}
  ): Promise<AiWorkspaceRecord[]> {
    const sql = options.includeArchived
      ? `SELECT * FROM mi_ai_workspaces WHERE tenant_id = ? AND status != 'deleted' ORDER BY updated_at DESC`
      : `SELECT * FROM mi_ai_workspaces WHERE tenant_id = ? AND status = 'active' ORDER BY updated_at DESC`;
    const rows = await this.queryAll(sql, [tenantId]);
    return rows.map(mapWorkspace);
  }

  async updateWorkspace(
    tenantId: string,
    workspaceId: string,
    patch: {
      name?: string;
      description?: string;
      status?: WorkspaceStatus;
      modelId?: string | null;
      spaceIds?: string[];
      retrievalConfig?: Partial<WorkspaceRetrievalConfig>;
      behaviorConfig?: Partial<WorkspaceBehaviorConfig>;
    }
  ): Promise<AiWorkspaceRecord | null> {
    const existing = await this.getWorkspaceById(tenantId, workspaceId);
    if (!existing) return null;
    const now = new Date().toISOString();

    const nextSpaceIds =
      patch.spaceIds !== undefined
        ? Array.from(new Set(patch.spaceIds.filter((s) => s.trim().length > 0)))
        : existing.spaceIds;
    const nextRetrieval = patch.retrievalConfig
      ? {...existing.retrievalConfig, ...patch.retrievalConfig}
      : existing.retrievalConfig;
    const nextBehavior = patch.behaviorConfig
      ? {...existing.behaviorConfig, ...patch.behaviorConfig}
      : existing.behaviorConfig;

    await this.runExec(
      `UPDATE mi_ai_workspaces
          SET name = ?, description = ?, status = ?, model_id = ?,
              space_ids_json = ?, retrieval_config_json = ?, behavior_config_json = ?,
              updated_at = ?
        WHERE tenant_id = ? AND workspace_id = ?`,
      [
        patch.name !== undefined ? patch.name.trim() : existing.name,
        patch.description !== undefined ? patch.description.trim() : existing.description,
        patch.status ?? existing.status,
        patch.modelId !== undefined ? patch.modelId : existing.modelId,
        JSON.stringify(nextSpaceIds),
        JSON.stringify(nextRetrieval),
        JSON.stringify(nextBehavior),
        now,
        tenantId,
        workspaceId,
      ]
    );

    return this.getWorkspaceById(tenantId, workspaceId);
  }

  async deleteWorkspace(
    tenantId: string,
    workspaceId: string,
    hardDelete = false
  ): Promise<boolean> {
    const existing = await this.getWorkspaceById(tenantId, workspaceId);
    if (!existing) return false;
    if (hardDelete) {
      await this.runExec(
        `DELETE FROM mi_ai_workspaces WHERE tenant_id = ? AND workspace_id = ?`,
        [tenantId, workspaceId]
      );
    } else {
      await this.runExec(
        `UPDATE mi_ai_workspaces SET status = 'deleted', updated_at = ? WHERE tenant_id = ? AND workspace_id = ?`,
        [new Date().toISOString(), tenantId, workspaceId]
      );
    }
    return true;
  }

  // ── Permissions ─────────────────────────────────────────────────────────────

  async upsertPermission(input: {
    tenantId: string;
    workspaceId: string;
    subjectType: 'user' | 'api_key' | 'role';
    subjectId: string;
    accessLevel: 'viewer' | 'editor' | 'admin' | 'owner' | 'deny';
    grantedByUserId?: string | null;
  }): Promise<WorkspacePermissionRecord> {
    const now = new Date().toISOString();
    const existing = await this.queryOne(
      `SELECT * FROM mi_workspace_permissions
        WHERE tenant_id = ? AND workspace_id = ? AND subject_type = ? AND subject_id = ?`,
      [input.tenantId, input.workspaceId, input.subjectType, input.subjectId]
    );

    if (existing) {
      await this.runExec(
        `UPDATE mi_workspace_permissions SET access_level = ?, granted_by_user_id = ?
          WHERE tenant_id = ? AND permission_id = ?`,
        [input.accessLevel, input.grantedByUserId ?? null, input.tenantId, existing.permission_id]
      );
      const updated = await this.queryOne(
        `SELECT * FROM mi_workspace_permissions WHERE tenant_id = ? AND permission_id = ?`,
        [input.tenantId, existing.permission_id]
      );
      return mapPermission(updated!);
    }

    const permissionId = `wperm_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    await this.runExec(
      `INSERT INTO mi_workspace_permissions (
        permission_id, tenant_id, workspace_id, subject_type, subject_id, access_level,
        granted_by_user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        permissionId,
        input.tenantId,
        input.workspaceId,
        input.subjectType,
        input.subjectId,
        input.accessLevel,
        input.grantedByUserId ?? null,
        now,
      ]
    );
    return {
      permissionId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      accessLevel: input.accessLevel,
      grantedByUserId: input.grantedByUserId ?? null,
      createdAt: now,
    };
  }

  async listPermissions(tenantId: string, workspaceId: string): Promise<WorkspacePermissionRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_workspace_permissions WHERE tenant_id = ? AND workspace_id = ? ORDER BY created_at DESC`,
      [tenantId, workspaceId]
    );
    return rows.map(mapPermission);
  }

  async deletePermission(tenantId: string, workspaceId: string, permissionId: string): Promise<boolean> {
    const existing = await this.queryOne(
      `SELECT permission_id FROM mi_workspace_permissions WHERE tenant_id = ? AND workspace_id = ? AND permission_id = ?`,
      [tenantId, workspaceId, permissionId]
    );
    if (!existing) return false;
    await this.runExec(
      `DELETE FROM mi_workspace_permissions WHERE tenant_id = ? AND workspace_id = ? AND permission_id = ?`,
      [tenantId, workspaceId, permissionId]
    );
    return true;
  }

  // ── Conversations & Messages ────────────────────────────────────────────────

  async createConversation(input: {
    tenantId: string;
    workspaceId: string;
    title: string;
    actorType: 'user' | 'api_key' | 'system';
    actorId: string;
  }): Promise<ConversationRecord> {
    const conversationId = `conv_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const now = new Date().toISOString();
    await this.runExec(
      `INSERT INTO mi_workspace_conversations (
        conversation_id, tenant_id, workspace_id, title, status,
        created_by_actor_type, created_by_actor_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
      [
        conversationId,
        input.tenantId,
        input.workspaceId,
        input.title.trim().slice(0, 140) || 'New conversation',
        input.actorType,
        input.actorId,
        now,
        now,
      ]
    );
    return (await this.getConversationById(input.tenantId, input.workspaceId, conversationId))!;
  }

  async getConversationById(
    tenantId: string,
    workspaceId: string,
    conversationId: string
  ): Promise<ConversationRecord | null> {
    const row = await this.queryOne(
      `SELECT * FROM mi_workspace_conversations
        WHERE tenant_id = ? AND workspace_id = ? AND conversation_id = ?`,
      [tenantId, workspaceId, conversationId]
    );
    return row ? mapConversation(row) : null;
  }

  async listConversations(
    tenantId: string,
    workspaceId: string,
    limit = 50
  ): Promise<ConversationRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_workspace_conversations
        WHERE tenant_id = ? AND workspace_id = ? AND status = 'active'
        ORDER BY updated_at DESC
        LIMIT ?`,
      [tenantId, workspaceId, Math.min(100, Math.max(1, Math.trunc(limit)))]
    );
    return rows.map(mapConversation);
  }

  async renameConversation(
    tenantId: string,
    workspaceId: string,
    conversationId: string,
    title: string
  ): Promise<ConversationRecord | null> {
    const existing = await this.getConversationById(tenantId, workspaceId, conversationId);
    if (!existing) return null;
    await this.runExec(
      `UPDATE mi_workspace_conversations SET title = ?, updated_at = ?
        WHERE tenant_id = ? AND workspace_id = ? AND conversation_id = ?`,
      [title.trim().slice(0, 140), new Date().toISOString(), tenantId, workspaceId, conversationId]
    );
    return this.getConversationById(tenantId, workspaceId, conversationId);
  }

  async deleteConversation(
    tenantId: string,
    workspaceId: string,
    conversationId: string
  ): Promise<boolean> {
    const existing = await this.getConversationById(tenantId, workspaceId, conversationId);
    if (!existing) return false;
    await this.runExec(
      `DELETE FROM mi_workspace_messages WHERE tenant_id = ? AND conversation_id = ?`,
      [tenantId, conversationId]
    );
    await this.runExec(
      `DELETE FROM mi_workspace_conversations WHERE tenant_id = ? AND workspace_id = ? AND conversation_id = ?`,
      [tenantId, workspaceId, conversationId]
    );
    return true;
  }

  async appendMessage(input: {
    tenantId: string;
    workspaceId: string;
    conversationId: string;
    role: 'user' | 'assistant';
    content: string;
    modelId?: string | null;
    provider?: ProviderId | null;
    modelName?: string | null;
    retrievalId?: string | null;
    citations?: ValidatedCitation[];
    confidence?: GroundedConfidence | null;
    usage?: WorkspaceMessageRecord['usage'];
    status?: WorkspaceMessageRecord['status'];
  }): Promise<WorkspaceMessageRecord> {
    const messageId = `msg_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const now = new Date().toISOString();

    await this.runExec(
      `INSERT INTO mi_workspace_messages (
        message_id, tenant_id, workspace_id, conversation_id, role, content,
        model_id, provider, model_name, retrieval_id, citations_json, confidence_json,
        usage_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        messageId,
        input.tenantId,
        input.workspaceId,
        input.conversationId,
        input.role,
        input.content,
        input.modelId ?? null,
        input.provider ?? null,
        input.modelName ?? null,
        input.retrievalId ?? null,
        JSON.stringify(input.citations ?? []),
        input.confidence ? JSON.stringify(input.confidence) : null,
        input.usage ? JSON.stringify(input.usage) : null,
        input.status ?? 'completed',
        now,
      ]
    );

    await this.runExec(
      `UPDATE mi_workspace_conversations SET updated_at = ? WHERE tenant_id = ? AND conversation_id = ?`,
      [now, input.tenantId, input.conversationId]
    );

    return {
      messageId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      modelId: input.modelId ?? null,
      provider: input.provider ?? null,
      modelName: input.modelName ?? null,
      retrievalId: input.retrievalId ?? null,
      citations: input.citations ?? [],
      confidence: input.confidence ?? null,
      usage: input.usage ?? null,
      status: input.status ?? 'completed',
      createdAt: now,
    };
  }

  async listMessages(
    tenantId: string,
    workspaceId: string,
    conversationId: string,
    limit = 200
  ): Promise<WorkspaceMessageRecord[]> {
    const rows = await this.queryAll(
      `SELECT * FROM mi_workspace_messages
        WHERE tenant_id = ? AND workspace_id = ? AND conversation_id = ?
        ORDER BY created_at ASC
        LIMIT ?`,
      [tenantId, workspaceId, conversationId, Math.min(500, Math.max(1, Math.trunc(limit)))]
    );
    return rows.map(mapMessage);
  }
}
