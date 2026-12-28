/**
 * OriginZero Model Intelligence — Phase 5 AI Workspace Orchestrator Service.
 *
 * Implements the full governed, grounded Q&A pipeline across Phases 1–5:
 *   Auth -> Workspace ACL (deny wins) -> Daily quota -> Phase 4 governed hybrid retrieval
 *   -> Injection-resistant context -> BYOM completion/streaming -> Strict citation validation
 *   -> Conversation persistence -> Provider-separated usage & metadata-only audit logging.
 *
 * Historical conversation reads dynamically RE-AUTHORIZE every cited document/space
 * against `authorizeKnowledgeAccess()` so revoked access never leaks past citations.
 */
import crypto from 'node:crypto';
import type {ModelsService} from '../models/modelsService.ts';
import {ModelGatewayError, type ProviderId, type TokenUsage} from '../models/types.ts';
import type {RetrievalService} from '../retrieval/retrievalService.ts';
import type {GovernedRetrievalResponse} from '../retrieval/types.ts';
import {authorizeKnowledgeAccess} from '../spaces/accessControl.ts';
import {validateAnswerCitations} from './citationValidator.ts';
import {buildGroundedContext} from './contextBuilder.ts';
import {
  emitObservedTrace,
  newCorrelationId,
  notifyMonitoringEvent,
  runWithCorrelation,
} from '../observability/telemetryHook.ts';
import {
  DEFAULT_BEHAVIOR_CONFIG,
  DEFAULT_RETRIEVAL_CONFIG,
  WorkspaceStore,
} from './workspaceStore.ts';
import {
  WorkspaceError,
  type AiWorkspaceRecord,
  type ConversationRecord,
  type GroundedAnswerResponse,
  type WorkspaceBehaviorConfig,
  type WorkspaceMessageRecord,
  type WorkspacePermissionRecord,
  type WorkspaceRetrievalConfig,
  type WorkspaceStatus,
  type WorkspaceStreamEvent,
} from './types.ts';

export interface WorkspacePrincipal {
  tenantId: string;
  projectId?: string | null;
  userId?: string | null;
  apiKeyId?: string | null;
  orgRole?: string | null;
  authMode?: 'api_key' | 'admin_key' | 'preview_session' | 'customer_session';
  ipAddress?: string | null;
  userAgent?: string | null;
}

const ACCESS_RANK: Record<'viewer' | 'editor' | 'admin' | 'owner', number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

function actorFromPrincipal(p: WorkspacePrincipal): {
  actorType: 'user' | 'api_key' | 'system';
  actorId: string;
} {
  if (p.apiKeyId) return {actorType: 'api_key', actorId: p.apiKeyId};
  if (p.userId) return {actorType: 'user', actorId: p.userId};
  return {actorType: 'system', actorId: 'anonymous'};
}

function normalizeRole(p: WorkspacePrincipal): {
  roleName: string;
  level: 'viewer' | 'editor' | 'admin' | 'owner';
  isOrgAdmin: boolean;
} {
  if (p.authMode === 'admin_key' || p.authMode === 'preview_session') {
    return {roleName: 'owner', level: 'owner', isOrgAdmin: true};
  }
  const raw = (p.orgRole ?? '').toLowerCase();
  if (raw === 'owner') return {roleName: 'owner', level: 'owner', isOrgAdmin: true};
  if (raw === 'admin') return {roleName: 'admin', level: 'admin', isOrgAdmin: true};
  if (raw === 'editor' || raw === 'member') return {roleName: 'editor', level: 'editor', isOrgAdmin: false};
  if (raw === 'viewer') return {roleName: 'viewer', level: 'viewer', isOrgAdmin: false};
  if (p.authMode === 'api_key' && !raw) {
    return {roleName: 'editor', level: 'editor', isOrgAdmin: false};
  }
  return {roleName: raw || 'viewer', level: 'viewer', isOrgAdmin: false};
}

function deriveTitle(question: string): string {
  const clean = question.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New conversation';
  return clean.length <= 64 ? clean : `${clean.slice(0, 61)}...`;
}

export class WorkspaceService {
  readonly store: WorkspaceStore;
  readonly modelsService: ModelsService;
  readonly retrievalService: RetrievalService;
  private readonly dailyRequestLimit: number;

  constructor(options: {
    store?: WorkspaceStore;
    modelsService: ModelsService;
    retrievalService: RetrievalService;
    dailyRequestLimit?: number;
  }) {
    this.store = options.store ?? new WorkspaceStore();
    this.modelsService = options.modelsService;
    this.retrievalService = options.retrievalService;
    const envLimit = Number(process.env.ORIGINZERO_WORKSPACE_DAILY_REQUEST_LIMIT ?? 500);
    this.dailyRequestLimit = Math.max(
      1,
      Math.trunc(options.dailyRequestLimit ?? (Number.isFinite(envLimit) && envLimit > 0 ? envLimit : 500))
    );
  }

  // ── Fail-Closed Workspace Authorization ─────────────────────────────────────

  async authorizeWorkspaceAccess(
    principal: WorkspacePrincipal,
    workspaceId: string,
    purpose: 'read' | 'chat' | 'admin'
  ): Promise<AiWorkspaceRecord> {
    if (!principal.tenantId) {
      throw new WorkspaceError('Authentication required.', 401, 'UNAUTHENTICATED');
    }
    const workspace = await this.store.getWorkspaceById(principal.tenantId, workspaceId);
    if (!workspace || workspace.status === 'deleted') {
      throw new WorkspaceError('AI Workspace not found.', 404, 'WORKSPACE_NOT_FOUND');
    }

    const baseRole = normalizeRole(principal);
    if (workspace.projectId && !baseRole.isOrgAdmin) {
      if (!principal.projectId || workspace.projectId !== principal.projectId) {
        throw new WorkspaceError(
          'Forbidden: workspace belongs to a different project scope.',
          403,
          'PROJECT_SCOPE_MISMATCH'
        );
      }
    }

    if (workspace.status === 'archived' && purpose !== 'admin' && purpose !== 'read') {
      throw new WorkspaceError('AI Workspace is archived.', 400, 'WORKSPACE_ARCHIVED');
    }

    const perms = await this.store.listPermissions(principal.tenantId, workspaceId);
    let effectiveLevel: 'viewer' | 'editor' | 'admin' | 'owner' = baseRole.level;
    let matchedAllow: 'viewer' | 'editor' | 'admin' | 'owner' | null = null;

    for (const perm of perms) {
      const matches =
        (perm.subjectType === 'user' && Boolean(principal.userId) && perm.subjectId === principal.userId) ||
        (perm.subjectType === 'api_key' && Boolean(principal.apiKeyId) && perm.subjectId === principal.apiKeyId) ||
        (perm.subjectType === 'role' && perm.subjectId.toLowerCase() === baseRole.roleName);
      if (!matches) continue;
      if (perm.accessLevel === 'deny') {
        throw new WorkspaceError(
          'Access explicitly denied by workspace permission policy.',
          403,
          'WORKSPACE_ACCESS_DENIED'
        );
      }
      if (matchedAllow === null || ACCESS_RANK[perm.accessLevel] > ACCESS_RANK[matchedAllow]) {
        matchedAllow = perm.accessLevel;
      }
    }
    if (matchedAllow !== null) effectiveLevel = matchedAllow;

    if (purpose === 'admin' && ACCESS_RANK[effectiveLevel] < ACCESS_RANK.editor) {
      throw new WorkspaceError(
        'Insufficient permissions to manage this AI Workspace.',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    return workspace;
  }

  // ── Workspace CRUD ──────────────────────────────────────────────────────────

  async createWorkspace(
    principal: WorkspacePrincipal,
    input: {
      name: string;
      description?: string;
      modelId?: string | null;
      spaceIds?: string[];
      retrievalConfig?: Partial<WorkspaceRetrievalConfig>;
      behaviorConfig?: Partial<WorkspaceBehaviorConfig>;
    }
  ): Promise<AiWorkspaceRecord> {
    if (!input.name?.trim()) {
      throw new WorkspaceError('Workspace name is required.', 400, 'INVALID_NAME');
    }
    if (input.modelId) {
      const model = await this.modelsService.getModel(principal.tenantId, input.modelId);
      if (!model) {
        throw new WorkspaceError('Selected model not found in this tenant.', 404, 'MODEL_NOT_FOUND');
      }
    }

    // Validate selected space IDs belong to this tenant (fail-closed)
    const spaceIds = Array.from(new Set((input.spaceIds ?? []).filter((s) => typeof s === 'string' && s.trim())));
    for (const spaceId of spaceIds) {
      const sp = await this.retrievalService.spacesService.getSpace(principal.tenantId, spaceId);
      if (!sp || sp.status === 'deleted') {
        throw new WorkspaceError(
          `Knowledge Space "${spaceId}" not found or unavailable in this tenant.`,
          404,
          'SPACE_NOT_FOUND'
        );
      }
    }

    const created = await this.store.createWorkspace({
      tenantId: principal.tenantId,
      projectId: principal.projectId ?? null,
      name: input.name,
      description: input.description,
      modelId: input.modelId ?? null,
      spaceIds,
      retrievalConfig: {
        ...DEFAULT_RETRIEVAL_CONFIG,
        ...(input.retrievalConfig ?? {}),
        topK: Math.min(25, Math.max(1, Math.trunc(input.retrievalConfig?.topK ?? DEFAULT_RETRIEVAL_CONFIG.topK))),
        maxContextChars: Math.min(
          64_000,
          Math.max(1000, Math.trunc(input.retrievalConfig?.maxContextChars ?? DEFAULT_RETRIEVAL_CONFIG.maxContextChars))
        ),
      },
      behaviorConfig: {
        ...DEFAULT_BEHAVIOR_CONFIG,
        ...(input.behaviorConfig ?? {}),
      },
      createdByUserId: principal.userId ?? principal.apiKeyId ?? null,
    });

    const actor = actorFromPrincipal(principal);
    await this.modelsService.store.logAudit({
      tenantId: principal.tenantId,
      resourceType: 'workspace',
      resourceId: created.workspaceId,
      action: 'workspace_created',
      actorType: actor.actorType,
      actorId: actor.actorId,
      outcome: 'ALLOWED',
      metadata: {name: created.name, spaceCount: created.spaceIds.length, modelId: created.modelId},
      ipAddress: principal.ipAddress ?? null,
    });

    return created;
  }

  async listWorkspaces(
    principal: WorkspacePrincipal,
    options?: {includeArchived?: boolean}
  ): Promise<AiWorkspaceRecord[]> {
    const all = await this.store.listWorkspaces(principal.tenantId, options);
    const out: AiWorkspaceRecord[] = [];
    for (const ws of all) {
      try {
        await this.authorizeWorkspaceAccess(principal, ws.workspaceId, 'read');
        out.push(ws);
      } catch {
        // Hide denied or out-of-scope workspaces
      }
    }
    return out;
  }

  async getWorkspace(principal: WorkspacePrincipal, workspaceId: string): Promise<AiWorkspaceRecord> {
    return this.authorizeWorkspaceAccess(principal, workspaceId, 'read');
  }

  async updateWorkspace(
    principal: WorkspacePrincipal,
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
  ): Promise<AiWorkspaceRecord> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'admin');

    if (patch.modelId) {
      const model = await this.modelsService.getModel(principal.tenantId, patch.modelId);
      if (!model) {
        throw new WorkspaceError('Selected model not found in this tenant.', 404, 'MODEL_NOT_FOUND');
      }
    }
    if (patch.spaceIds) {
      for (const spaceId of patch.spaceIds) {
        const sp = await this.retrievalService.spacesService.getSpace(principal.tenantId, spaceId);
        if (!sp || sp.status === 'deleted') {
          throw new WorkspaceError(
            `Knowledge Space "${spaceId}" not found or unavailable in this tenant.`,
            404,
            'SPACE_NOT_FOUND'
          );
        }
      }
    }

    const updated = await this.store.updateWorkspace(principal.tenantId, workspaceId, patch);
    if (!updated) throw new WorkspaceError('AI Workspace not found.', 404, 'WORKSPACE_NOT_FOUND');

    const actor = actorFromPrincipal(principal);
    await this.modelsService.store.logAudit({
      tenantId: principal.tenantId,
      resourceType: 'workspace',
      resourceId: workspaceId,
      action: 'workspace_updated',
      actorType: actor.actorType,
      actorId: actor.actorId,
      outcome: 'ALLOWED',
      metadata: {updatedFields: Object.keys(patch).filter((k) => (patch as any)[k] !== undefined)},
      ipAddress: principal.ipAddress ?? null,
    });

    if (patch.behaviorConfig) {
      void notifyMonitoringEvent({
        tenantId: principal.tenantId,
        eventType: 'on_prompt_change',
        resourceId: workspaceId,
      });
    }
    if (patch.retrievalConfig || patch.spaceIds) {
      void notifyMonitoringEvent({
        tenantId: principal.tenantId,
        eventType: 'on_retrieval_change',
        resourceId: workspaceId,
      });
    }
    if (patch.modelId !== undefined) {
      void notifyMonitoringEvent({
        tenantId: principal.tenantId,
        eventType: 'on_model_change',
        resourceId: patch.modelId ?? workspaceId,
      });
    }

    return updated;
  }

  async deleteWorkspace(principal: WorkspacePrincipal, workspaceId: string): Promise<boolean> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'admin');
    const ok = await this.store.deleteWorkspace(principal.tenantId, workspaceId, false);
    if (ok) {
      const actor = actorFromPrincipal(principal);
      await this.modelsService.store.logAudit({
        tenantId: principal.tenantId,
        resourceType: 'workspace',
        resourceId: workspaceId,
        action: 'workspace_deleted',
        actorType: actor.actorType,
        actorId: actor.actorId,
        outcome: 'ALLOWED',
        ipAddress: principal.ipAddress ?? null,
      });
    }
    return ok;
  }

  // ── Permissions Management ──────────────────────────────────────────────────

  async listPermissions(
    principal: WorkspacePrincipal,
    workspaceId: string
  ): Promise<WorkspacePermissionRecord[]> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'admin');
    return this.store.listPermissions(principal.tenantId, workspaceId);
  }

  async setPermission(
    principal: WorkspacePrincipal,
    workspaceId: string,
    input: {
      subjectType: 'user' | 'api_key' | 'role';
      subjectId: string;
      accessLevel: 'viewer' | 'editor' | 'admin' | 'owner' | 'deny';
    }
  ): Promise<WorkspacePermissionRecord> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'admin');
    return this.store.upsertPermission({
      tenantId: principal.tenantId,
      workspaceId,
      subjectType: input.subjectType,
      subjectId: input.subjectId.trim(),
      accessLevel: input.accessLevel,
      grantedByUserId: principal.userId ?? principal.apiKeyId ?? null,
    });
  }

  async removePermission(
    principal: WorkspacePrincipal,
    workspaceId: string,
    permissionId: string
  ): Promise<boolean> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'admin');
    return this.store.deletePermission(principal.tenantId, workspaceId, permissionId);
  }

  // ── Conversations with Live Re-Authorization ────────────────────────────────

  async listConversations(
    principal: WorkspacePrincipal,
    workspaceId: string
  ): Promise<ConversationRecord[]> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'read');
    return this.store.listConversations(principal.tenantId, workspaceId);
  }

  async getConversationAuthorized(
    principal: WorkspacePrincipal,
    workspaceId: string,
    conversationId: string
  ): Promise<{
    conversation: ConversationRecord;
    messages: WorkspaceMessageRecord[];
    revokedCitationsRemoved: number;
  }> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'read');
    const conversation = await this.store.getConversationById(
      principal.tenantId,
      workspaceId,
      conversationId
    );
    if (!conversation) {
      throw new WorkspaceError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    }

    const rawMessages = await this.store.listMessages(
      principal.tenantId,
      workspaceId,
      conversationId
    );

    // Re-authorize every historical citation against current Phase 3 governance
    let revokedCitationsRemoved = 0;
    const authCache = new Map<string, boolean>();
    const messages: WorkspaceMessageRecord[] = [];

    for (const msg of rawMessages) {
      if (msg.role !== 'assistant' || msg.citations.length === 0) {
        messages.push(msg);
        continue;
      }
      const allowedCitations = [];
      for (const cit of msg.citations) {
        const key = `${cit.spaceId}|${cit.artifactVersionId}`;
        let allowed = authCache.get(key);
        if (allowed === undefined) {
          const res = await authorizeKnowledgeAccess(this.retrievalService.spacesService.store, {
            tenantId: principal.tenantId,
            spaceId: cit.spaceId,
            artifactVersionId: cit.artifactVersionId,
            userId: principal.userId,
            apiKeyId: principal.apiKeyId,
            orgRole: principal.orgRole,
            authMode: principal.authMode,
            projectId: principal.projectId,
            purpose: 'retrieval',
          });
          allowed = res.authorized;
          authCache.set(key, allowed);
        }
        if (allowed) {
          allowedCitations.push(cit);
        } else {
          revokedCitationsRemoved++;
        }
      }
      messages.push({...msg, citations: allowedCitations});
    }

    return {conversation, messages, revokedCitationsRemoved};
  }

  async renameConversation(
    principal: WorkspacePrincipal,
    workspaceId: string,
    conversationId: string,
    title: string
  ): Promise<ConversationRecord> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'read');
    const updated = await this.store.renameConversation(
      principal.tenantId,
      workspaceId,
      conversationId,
      title
    );
    if (!updated) {
      throw new WorkspaceError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
    }
    return updated;
  }

  async deleteConversation(
    principal: WorkspacePrincipal,
    workspaceId: string,
    conversationId: string
  ): Promise<boolean> {
    await this.authorizeWorkspaceAccess(principal, workspaceId, 'read');
    return this.store.deleteConversation(principal.tenantId, workspaceId, conversationId);
  }

  // ── Grounded Q&A Pipeline (Non-Streaming) ───────────────────────────────────

  async chat(input: {
    principal: WorkspacePrincipal;
    workspaceId: string;
    question: string;
    conversationId?: string | null;
    modelIdOverride?: string | null;
    spaceIdsOverride?: string[];
    signal?: AbortSignal;
  }): Promise<GroundedAnswerResponse> {
    const startedAtIso = new Date().toISOString();
    const totalStart = performance.now();
    const requestId = `chat_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const actor = actorFromPrincipal(input.principal);
    const question = String(input.question ?? '').trim();
    if (!question) {
      throw new WorkspaceError('Question cannot be empty.', 400, 'INVALID_QUESTION');
    }

    return runWithCorrelation(
      {
        correlationId: newCorrelationId(),
        tenantId: input.principal.tenantId,
        projectId: input.principal.projectId ?? null,
      },
      async () => {

    // 1. Authorize workspace
    const workspace = await this.authorizeWorkspaceAccess(
      input.principal,
      input.workspaceId,
      'chat'
    );

    // 2. Enforce daily request quota
    const usedToday = await this.modelsService.store.getWorkspaceDailyCount(
      input.principal.tenantId,
      workspace.workspaceId
    );
    if (usedToday >= this.dailyRequestLimit) {
      throw new WorkspaceError(
        `Workspace daily request limit (${this.dailyRequestLimit}) reached.`,
        429,
        'DAILY_LIMIT_EXCEEDED'
      );
    }

    // 3. Determine strict Knowledge Space scope (override MUST be a subset of workspace.spaceIds)
    const allowedSpaceIds = this.resolveScopedSpaces(workspace, input.spaceIdsOverride);

    // 4. Resolve or create conversation
    const conversation = await this.resolveOrCreateConversation(
      input.principal,
      workspace.workspaceId,
      input.conversationId,
      question
    );

    const priorMessages = await this.store.listMessages(
      input.principal.tenantId,
      workspace.workspaceId,
      conversation.conversationId,
      30
    );

    const userMsg = await this.store.appendMessage({
      tenantId: input.principal.tenantId,
      workspaceId: workspace.workspaceId,
      conversationId: conversation.conversationId,
      role: 'user',
      content: question,
      status: 'completed',
    });

    // 5. Governed Phase 4 Hybrid Retrieval
    const retrievalStart = performance.now();
    const retrievalResponse: GovernedRetrievalResponse =
      allowedSpaceIds.length > 0
        ? await this.retrievalService.search({
            tenantId: input.principal.tenantId,
            projectId: input.principal.projectId ?? null,
            userId: input.principal.userId ?? null,
            apiKeyId: input.principal.apiKeyId ?? null,
            orgRole: input.principal.orgRole ?? null,
            authMode: input.principal.authMode,
            query: question,
            spaceIds: allowedSpaceIds,
            mode: workspace.retrievalConfig.mode,
            topK: workspace.retrievalConfig.topK,
            rerank: workspace.retrievalConfig.rerank,
            exactMatchPriority: workspace.retrievalConfig.exactMatchPriority,
            ipAddress: input.principal.ipAddress ?? null,
            userAgent: input.principal.userAgent ?? null,
          })
        : {
            retrievalId: 'ret_empty_scope',
            query: question,
            normalizedQuery: question.toLowerCase(),
            modeRequested: workspace.retrievalConfig.mode,
            modeUsed: workspace.retrievalConfig.mode,
            results: [],
            total: 0,
            telemetry: {
              latencyMs: 0,
              embeddingLatencyMs: 0,
              rerankingLatencyMs: 0,
              candidateCount: 0,
              resultCount: 0,
              authorizedSpaces: 0,
              authorizedDocuments: 0,
              excludedDocumentsFiltered: 0,
              redactedDocumentsServed: 0,
              cacheHit: false,
              embeddingAvailable: false,
              degradedToLexical: false,
              rerankerUsed: null,
            },
            warnings: ['No Knowledge Spaces are bound to this AI Workspace.'],
          };
    const retrievalLatencyMs = Math.round(performance.now() - retrievalStart);
    const warnings = [...retrievalResponse.warnings];
    const hasTrainingBlockedSource = retrievalResponse.results.some((r) => r.isTrainingBlocked);

    // 6. Fail-closed abstention when no authorized evidence exists in strict modes
    if (
      retrievalResponse.results.length === 0 &&
      workspace.behaviorConfig.mode !== 'hybrid_labeled'
    ) {
      const abstainAnswer =
        allowedSpaceIds.length === 0
          ? 'No Knowledge Spaces are currently assigned to this AI Workspace. Assign at least one authorized Knowledge Space to receive grounded answers.'
          : 'Insufficient authorized evidence was found in the selected Knowledge Spaces to answer this question.';

      const confidence = {
        level: 'insufficient' as const,
        reason:
          allowedSpaceIds.length === 0
            ? 'No Knowledge Spaces assigned to this workspace.'
            : 'No authorized evidence matched this query.',
        verifiedCitationCount: 0,
        retrievedHitCount: 0,
        strippedInvalidCitations: [],
        abstained: true,
      };

      const assistantMsg = await this.store.appendMessage({
        tenantId: input.principal.tenantId,
        workspaceId: workspace.workspaceId,
        conversationId: conversation.conversationId,
        role: 'assistant',
        content: abstainAnswer,
        retrievalId: allowedSpaceIds.length > 0 ? retrievalResponse.retrievalId : null,
        citations: [],
        confidence,
        usage: {inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0},
        status: 'abstained',
      });

      const totalLatencyMs = Math.round(performance.now() - totalStart);
      void emitObservedTrace({
        tenantId: input.principal.tenantId,
        projectId: input.principal.projectId ?? null,
        actorType: actor.actorType,
        actorId: actor.actorId,
        operationType: 'workspace_chat',
        status: 'ok',
        workspaceId: workspace.workspaceId,
        spaceId: allowedSpaceIds[0] ?? null,
        durationMs: totalLatencyMs,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          requestId,
          abstained: true,
          reason: confidence.reason,
        },
      });
      return {
        requestId,
        workspaceId: workspace.workspaceId,
        conversationId: conversation.conversationId,
        userMessageId: userMsg.messageId,
        assistantMessageId: assistantMsg.messageId,
        answer: abstainAnswer,
        citations: [],
        confidence,
        retrievalId: allowedSpaceIds.length > 0 ? retrievalResponse.retrievalId : null,
        model: {modelId: workspace.modelId, provider: null, modelName: null},
        usage: {inputTokens: 0, outputTokens: 0},
        estimatedCostUsd: 0,
        telemetry: {
          retrievalLatencyMs,
          inferenceLatencyMs: 0,
          totalLatencyMs,
          authorizedSpaces: retrievalResponse.telemetry.authorizedSpaces,
          authorizedDocuments: retrievalResponse.telemetry.authorizedDocuments,
          excludedDocumentsFiltered: retrievalResponse.telemetry.excludedDocumentsFiltered,
          redactedDocumentsServed: retrievalResponse.telemetry.redactedDocumentsServed,
          retrievalResultCount: 0,
          hasTrainingBlockedSource: false,
          abstained: true,
        },
        warnings,
      };
    }

    // 7. Build injection-resistant context
    const built = buildGroundedContext({
      question,
      hits: retrievalResponse.results,
      behavior: workspace.behaviorConfig,
      history: priorMessages.map((m) => ({role: m.role, content: m.content})),
      maxContextChars: workspace.retrievalConfig.maxContextChars,
    });
    if (built.truncatedCount > 0) {
      warnings.push(
        `${built.truncatedCount} lower-ranked evidence excerpt(s) were omitted to stay within context budget.`
      );
    }

    // 8. Execute BYOM model completion
    const targetModelId = input.modelIdOverride ?? workspace.modelId;
    const inferenceStart = performance.now();
    let modelResult: Awaited<ReturnType<ModelsService['complete']>>;
    try {
      modelResult = await this.modelsService.complete({
        tenantId: input.principal.tenantId,
        modelId: targetModelId,
        messages: built.messages,
        temperature: workspace.behaviorConfig.temperature,
        maxOutputTokens: workspace.behaviorConfig.maxOutputTokens,
        signal: input.signal,
      });
    } catch (err) {
      const inferenceLatencyMs = Math.round(performance.now() - inferenceStart);
      const errCode = err instanceof ModelGatewayError ? err.code : 'PROVIDER_ERROR';
      await this.modelsService.store.recordUsage({
        tenantId: input.principal.tenantId,
        projectId: input.principal.projectId ?? null,
        workspaceId: workspace.workspaceId,
        conversationId: conversation.conversationId,
        requestId,
        modelId: targetModelId ?? null,
        provider: 'openai_compatible',
        modelName: 'error',
        actorType: actor.actorType,
        actorId: actor.actorId,
        inputTokens: null,
        outputTokens: null,
        retrievalLatencyMs,
        inferenceLatencyMs,
        totalLatencyMs: Math.round(performance.now() - totalStart),
        retrievalResultCount: built.includedHits.length,
        estimatedCostUsd: null,
        errorCode: errCode,
      });
      throw err;
    }

    const inferenceLatencyMs = Math.round(performance.now() - inferenceStart);

    // 9. Validate citations strictly against actual authorized hits
    const validated = validateAnswerCitations({
      rawAnswer: modelResult.response.content,
      authorizedHits: built.includedHits,
      behaviorMode: workspace.behaviorConfig.mode,
    });
    if (validated.confidence.strippedInvalidCitations.length > 0) {
      warnings.push(
        `Stripped ${validated.confidence.strippedInvalidCitations.length} unverified citation reference(s).`
      );
    }

    // 10. Persist assistant message
    const assistantMsg = await this.store.appendMessage({
      tenantId: input.principal.tenantId,
      workspaceId: workspace.workspaceId,
      conversationId: conversation.conversationId,
      role: 'assistant',
      content: validated.cleanedAnswer,
      modelId: modelResult.model.modelId,
      provider: modelResult.model.provider,
      modelName: modelResult.response.modelName,
      retrievalId: retrievalResponse.retrievalId,
      citations: validated.citations,
      confidence: validated.confidence,
      usage: {
        ...modelResult.response.usage,
        estimatedCostUsd: modelResult.response.estimatedCostUsd,
      },
      status: validated.confidence.abstained ? 'abstained' : 'completed',
    });

    const totalLatencyMs = Math.round(performance.now() - totalStart);

    // 11. Record usage & metadata-only audit
    await this.modelsService.store.recordUsage({
      tenantId: input.principal.tenantId,
      projectId: input.principal.projectId ?? null,
      workspaceId: workspace.workspaceId,
      conversationId: conversation.conversationId,
      requestId,
      modelId: modelResult.model.modelId,
      provider: modelResult.model.provider,
      modelName: modelResult.response.modelName,
      actorType: actor.actorType,
      actorId: actor.actorId,
      inputTokens: modelResult.response.usage.inputTokens ?? 0,
      outputTokens: modelResult.response.usage.outputTokens ?? 0,
      retrievalLatencyMs,
      inferenceLatencyMs,
      totalLatencyMs,
      retrievalResultCount: built.includedHits.length,
      estimatedCostUsd: modelResult.response.estimatedCostUsd,
      actualCostUsd: modelResult.response.actualCostUsd ?? null,
      costSource: modelResult.response.costSource ?? null,
      errorCode: null,
    });

    await this.modelsService.store.logAudit({
      tenantId: input.principal.tenantId,
      resourceType: 'workspace',
      resourceId: workspace.workspaceId,
      action: 'workspace_chat',
      actorType: actor.actorType,
      actorId: actor.actorId,
      outcome: 'ALLOWED',
      metadata: {
        requestId,
        conversationId: conversation.conversationId,
        retrievalId: retrievalResponse.retrievalId,
        provider: modelResult.model.provider,
        modelName: modelResult.response.modelName,
        verifiedCitations: validated.citations.length,
        strippedCitations: validated.confidence.strippedInvalidCitations.length,
        confidenceLevel: validated.confidence.level,
      },
      ipAddress: input.principal.ipAddress ?? null,
    });

    void emitObservedTrace({
      tenantId: input.principal.tenantId,
      projectId: input.principal.projectId ?? null,
      actorType: actor.actorType,
      actorId: actor.actorId,
      operationType: 'workspace_chat',
      status: 'ok',
      provider: modelResult.model.provider,
      modelName: modelResult.response.modelName,
      modelId: modelResult.model.modelId,
      retrievalStrategy: workspace.retrievalConfig.mode,
      workspaceId: workspace.workspaceId,
      spaceId: allowedSpaceIds[0] ?? null,
      evidenceRefs: validated.citations.map((c) => c.evidenceId),
      inputTokens: modelResult.response.usage.inputTokens ?? 0,
      outputTokens: modelResult.response.usage.outputTokens ?? 0,
      estimatedCostUsd: modelResult.response.estimatedCostUsd,
      costSource:
        modelResult.model.pricing.source === 'customer_configured' ? 'customer_configured' : 'unknown',
      durationMs: totalLatencyMs,
      startedAt: startedAtIso,
      completedAt: new Date().toISOString(),
      metadata: {
        requestId,
        retrievalId: retrievalResponse.retrievalId,
        retrievalLatencyMs,
        inferenceLatencyMs,
        verifiedCitations: validated.citations.length,
        strippedCitations: validated.confidence.strippedInvalidCitations.length,
        abstained: validated.confidence.abstained,
      },
    });

    return {
      requestId,
      workspaceId: workspace.workspaceId,
      conversationId: conversation.conversationId,
      userMessageId: userMsg.messageId,
      assistantMessageId: assistantMsg.messageId,
      answer: validated.cleanedAnswer,
      citations: validated.citations,
      confidence: validated.confidence,
      retrievalId: retrievalResponse.retrievalId,
      model: {
        modelId: modelResult.model.modelId,
        provider: modelResult.model.provider,
        modelName: modelResult.response.modelName,
      },
      usage: modelResult.response.usage,
      estimatedCostUsd: modelResult.response.estimatedCostUsd,
      telemetry: {
        retrievalLatencyMs,
        inferenceLatencyMs,
        totalLatencyMs,
        authorizedSpaces: retrievalResponse.telemetry.authorizedSpaces,
        authorizedDocuments: retrievalResponse.telemetry.authorizedDocuments,
        excludedDocumentsFiltered: retrievalResponse.telemetry.excludedDocumentsFiltered,
        redactedDocumentsServed: retrievalResponse.telemetry.redactedDocumentsServed,
        retrievalResultCount: built.includedHits.length,
        hasTrainingBlockedSource,
        abstained: validated.confidence.abstained,
      },
      warnings,
    };
      }
    );
  }

  // ── Grounded Q&A Pipeline (SSE Streaming) ───────────────────────────────────

  async *chatStream(input: {
    principal: WorkspacePrincipal;
    workspaceId: string;
    question: string;
    conversationId?: string | null;
    modelIdOverride?: string | null;
    spaceIdsOverride?: string[];
    signal?: AbortSignal;
  }): AsyncGenerator<WorkspaceStreamEvent, void, unknown> {
    const startedAtIso = new Date().toISOString();
    const totalStart = performance.now();
    const correlationId = newCorrelationId();
    const requestId = `chat_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const actor = actorFromPrincipal(input.principal);
    const question = String(input.question ?? '').trim();
    if (!question) {
      throw new WorkspaceError('Question cannot be empty.', 400, 'INVALID_QUESTION');
    }

    const workspace = await this.authorizeWorkspaceAccess(
      input.principal,
      input.workspaceId,
      'chat'
    );

    const usedToday = await this.modelsService.store.getWorkspaceDailyCount(
      input.principal.tenantId,
      workspace.workspaceId
    );
    if (usedToday >= this.dailyRequestLimit) {
      throw new WorkspaceError(
        `Workspace daily request limit (${this.dailyRequestLimit}) reached.`,
        429,
        'DAILY_LIMIT_EXCEEDED'
      );
    }

    const allowedSpaceIds = this.resolveScopedSpaces(workspace, input.spaceIdsOverride);
    const conversation = await this.resolveOrCreateConversation(
      input.principal,
      workspace.workspaceId,
      input.conversationId,
      question
    );

    const priorMessages = await this.store.listMessages(
      input.principal.tenantId,
      workspace.workspaceId,
      conversation.conversationId,
      30
    );

    const userMsg = await this.store.appendMessage({
      tenantId: input.principal.tenantId,
      workspaceId: workspace.workspaceId,
      conversationId: conversation.conversationId,
      role: 'user',
      content: question,
      status: 'completed',
    });

    let traceEmitted = false;
    let traceStatus: 'ok' | 'error' = 'ok';
    let streamOutcome: 'completed' | 'abstained' | 'client_disconnected' | 'cancelled' | 'error' = 'completed';
    let errorCategory: 'none' | 'timeout' | 'upstream_provider_error' | 'internal_error' | null = null;
    let errorMessage: string | null = null;
    let retrievalId: string | null = null;
    let retrievalLatencyMs = 0;
    let inferenceLatencyMs = 0;
    let firstTokenLatencyMs: number | null = null;
    let chunksEmitted = 0;
    let fullText = '';
    let resolvedModelId: string | null = input.modelIdOverride ?? workspace.modelId;
    let resolvedProvider: ProviderId | null = null;
    let resolvedModelName: string | null = null;
    let resolvedCostSource: 'customer_configured' | 'unknown' = 'unknown';
    let usage: TokenUsage = {inputTokens: null, outputTokens: null};
    let estimatedCostUsd: number | null = null;
    let evidenceRefs: string[] = [];
    let verifiedCitationsCount = 0;
    let strippedCitationsCount = 0;
    let finalYielded = false;

    const emitStreamTrace = () => {
      if (traceEmitted) return;
      traceEmitted = true;
      const totalLatencyMs = Math.round(performance.now() - totalStart);
      void emitObservedTrace({
        correlationId,
        tenantId: input.principal.tenantId,
        projectId: input.principal.projectId ?? null,
        actorType: actor.actorType,
        actorId: actor.actorId,
        operationType: 'workspace_chat',
        status: traceStatus,
        errorCategory,
        errorMessage,
        provider: resolvedProvider,
        modelName: resolvedModelName,
        modelId: resolvedModelId,
        retrievalStrategy: workspace.retrievalConfig.mode,
        workspaceId: workspace.workspaceId,
        spaceId: allowedSpaceIds[0] ?? null,
        evidenceRefs,
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        estimatedCostUsd,
        costSource: resolvedCostSource,
        durationMs: totalLatencyMs,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          requestId,
          retrievalId,
          streaming: true,
          streamOutcome,
          retrievalLatencyMs,
          inferenceLatencyMs,
          ttftMs: firstTokenLatencyMs,
          chunksEmitted,
          partialChars: fullText.length,
          verifiedCitations: verifiedCitationsCount,
          strippedCitations: strippedCitationsCount,
          abstained: streamOutcome === 'abstained',
        },
      });
    };

    try {
      const retrievalStart = performance.now();
      const retrievalResponse: GovernedRetrievalResponse =
        allowedSpaceIds.length > 0
          ? await runWithCorrelation(
              {
                correlationId,
                tenantId: input.principal.tenantId,
                projectId: input.principal.projectId ?? null,
              },
              () =>
                this.retrievalService.search({
                  tenantId: input.principal.tenantId,
                  projectId: input.principal.projectId ?? null,
                  userId: input.principal.userId ?? null,
                  apiKeyId: input.principal.apiKeyId ?? null,
                  orgRole: input.principal.orgRole ?? null,
                  authMode: input.principal.authMode,
                  query: question,
                  spaceIds: allowedSpaceIds,
                  mode: workspace.retrievalConfig.mode,
                  topK: workspace.retrievalConfig.topK,
                  rerank: workspace.retrievalConfig.rerank,
                  exactMatchPriority: workspace.retrievalConfig.exactMatchPriority,
                  ipAddress: input.principal.ipAddress ?? null,
                  userAgent: input.principal.userAgent ?? null,
                })
            )
          : {
              retrievalId: 'ret_empty_scope',
              query: question,
              normalizedQuery: question.toLowerCase(),
              modeRequested: workspace.retrievalConfig.mode,
              modeUsed: workspace.retrievalConfig.mode,
              results: [],
              total: 0,
              telemetry: {
                latencyMs: 0,
                embeddingLatencyMs: 0,
                rerankingLatencyMs: 0,
                candidateCount: 0,
                resultCount: 0,
                authorizedSpaces: 0,
                authorizedDocuments: 0,
                excludedDocumentsFiltered: 0,
                redactedDocumentsServed: 0,
                cacheHit: false,
                embeddingAvailable: false,
                degradedToLexical: false,
                rerankerUsed: null,
              },
              warnings: ['No Knowledge Spaces are bound to this AI Workspace.'],
            };
      retrievalLatencyMs = Math.round(performance.now() - retrievalStart);
      retrievalId = allowedSpaceIds.length > 0 ? retrievalResponse.retrievalId : null;
      const warnings = [...retrievalResponse.warnings];
      const hasTrainingBlockedSource = retrievalResponse.results.some((r) => r.isTrainingBlocked);

      if (
        retrievalResponse.results.length === 0 &&
        workspace.behaviorConfig.mode !== 'hybrid_labeled'
      ) {
        const abstainAnswer =
          allowedSpaceIds.length === 0
            ? 'No Knowledge Spaces are currently assigned to this AI Workspace. Assign at least one authorized Knowledge Space to receive grounded answers.'
            : 'Insufficient authorized evidence was found in the selected Knowledge Spaces to answer this question.';

        const confidence = {
          level: 'insufficient' as const,
          reason:
            allowedSpaceIds.length === 0
              ? 'No Knowledge Spaces assigned to this workspace.'
              : 'No authorized evidence matched this query.',
          verifiedCitationCount: 0,
          retrievedHitCount: 0,
          strippedInvalidCitations: [],
          abstained: true,
        };
        const assistantMsg = await this.store.appendMessage({
          tenantId: input.principal.tenantId,
          workspaceId: workspace.workspaceId,
          conversationId: conversation.conversationId,
          role: 'assistant',
          content: abstainAnswer,
          retrievalId,
          citations: [],
          confidence,
          usage: {inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0},
          status: 'abstained',
        });

        streamOutcome = 'abstained';
        usage = {inputTokens: 0, outputTokens: 0};
        estimatedCostUsd = 0;

        yield {
          type: 'meta',
          requestId,
          workspaceId: workspace.workspaceId,
          conversationId: conversation.conversationId,
          retrievalId,
          authorizedEvidenceIds: [],
          retrievalLatencyMs,
          warnings,
        };
        finalYielded = true;
        yield {
          type: 'final',
          response: {
            requestId,
            workspaceId: workspace.workspaceId,
            conversationId: conversation.conversationId,
            userMessageId: userMsg.messageId,
            assistantMessageId: assistantMsg.messageId,
            answer: abstainAnswer,
            citations: [],
            confidence,
            retrievalId,
            model: {modelId: workspace.modelId, provider: null, modelName: null},
            usage: {inputTokens: 0, outputTokens: 0},
            estimatedCostUsd: 0,
            telemetry: {
              retrievalLatencyMs,
              inferenceLatencyMs: 0,
              totalLatencyMs: Math.round(performance.now() - totalStart),
              authorizedSpaces: retrievalResponse.telemetry.authorizedSpaces,
              authorizedDocuments: retrievalResponse.telemetry.authorizedDocuments,
              excludedDocumentsFiltered: retrievalResponse.telemetry.excludedDocumentsFiltered,
              redactedDocumentsServed: retrievalResponse.telemetry.redactedDocumentsServed,
              retrievalResultCount: 0,
              hasTrainingBlockedSource: false,
              abstained: true,
            },
            warnings,
          },
        };
        emitStreamTrace();
        return;
      }

      const built = buildGroundedContext({
        question,
        hits: retrievalResponse.results,
        behavior: workspace.behaviorConfig,
        history: priorMessages.map((m) => ({role: m.role, content: m.content})),
        maxContextChars: workspace.retrievalConfig.maxContextChars,
      });

      yield {
        type: 'meta',
        requestId,
        workspaceId: workspace.workspaceId,
        conversationId: conversation.conversationId,
        retrievalId: retrievalResponse.retrievalId,
        authorizedEvidenceIds: built.includedHits.map((h) => h.evidence.evidenceId),
        retrievalLatencyMs,
        warnings,
      };

      const inferenceStart = performance.now();
      const streamGen = this.modelsService.stream({
        tenantId: input.principal.tenantId,
        modelId: input.modelIdOverride ?? workspace.modelId,
        messages: built.messages,
        temperature: workspace.behaviorConfig.temperature,
        maxOutputTokens: workspace.behaviorConfig.maxOutputTokens,
        signal: input.signal,
      });

      while (true) {
        if (input.signal?.aborted) {
          streamOutcome = 'client_disconnected';
          traceStatus = 'error';
          errorCategory = 'timeout';
          errorMessage = 'Client disconnected before stream completed.';
          await streamGen.return?.(undefined).catch(() => {});
          break;
        }
        const nextStep = await runWithCorrelation(
          {
            correlationId,
            tenantId: input.principal.tenantId,
            projectId: input.principal.projectId ?? null,
          },
          () => streamGen.next()
        );
        if (nextStep.done) break;
        const event = nextStep.value;
        resolvedModelId = event.model.modelId;
        resolvedProvider = event.model.provider;
        resolvedModelName = event.model.modelName;
        resolvedCostSource =
          event.model.pricing.source === 'customer_configured' ? 'customer_configured' : 'unknown';

        if (event.chunk.type === 'delta' && event.chunk.text) {
          if (firstTokenLatencyMs === null) {
            firstTokenLatencyMs = Math.round(performance.now() - inferenceStart);
          }
          chunksEmitted += 1;
          fullText += event.chunk.text;
          yield {type: 'provisional_delta', text: event.chunk.text};
        } else if (event.chunk.type === 'usage' && event.chunk.usage) {
          usage = event.chunk.usage;
          if (event.estimatedCostUsd !== undefined) {
            estimatedCostUsd = event.estimatedCostUsd;
          }
        }
      }

      inferenceLatencyMs = Math.round(performance.now() - inferenceStart);

      if (streamOutcome === 'client_disconnected') {
        if (fullText.length > 0) {
          await this.store.appendMessage({
            tenantId: input.principal.tenantId,
            workspaceId: workspace.workspaceId,
            conversationId: conversation.conversationId,
            role: 'assistant',
            content: fullText,
            modelId: resolvedModelId,
            provider: resolvedProvider,
            modelName: resolvedModelName,
            retrievalId: retrievalResponse.retrievalId,
            citations: [],
            usage: {...usage, estimatedCostUsd},
            status: 'interrupted',
          });
        }
        emitStreamTrace();
        return;
      }

      const validated = validateAnswerCitations({
        rawAnswer: fullText,
        authorizedHits: built.includedHits,
        behaviorMode: workspace.behaviorConfig.mode,
      });
      evidenceRefs = validated.citations.map((c) => c.evidenceId);
      verifiedCitationsCount = validated.citations.length;
      strippedCitationsCount = validated.confidence.strippedInvalidCitations.length;

      if (validated.confidence.strippedInvalidCitations.length > 0) {
        warnings.push(
          `Stripped ${validated.confidence.strippedInvalidCitations.length} unverified citation reference(s).`
        );
      }

      const assistantMsg = await this.store.appendMessage({
        tenantId: input.principal.tenantId,
        workspaceId: workspace.workspaceId,
        conversationId: conversation.conversationId,
        role: 'assistant',
        content: validated.cleanedAnswer,
        modelId: resolvedModelId,
        provider: resolvedProvider,
        modelName: resolvedModelName,
        retrievalId: retrievalResponse.retrievalId,
        citations: validated.citations,
        confidence: validated.confidence,
        usage: {...usage, estimatedCostUsd},
        status: validated.confidence.abstained ? 'abstained' : 'completed',
      });

      const totalLatencyMs = Math.round(performance.now() - totalStart);
      if (validated.confidence.abstained) {
        streamOutcome = 'abstained';
      }

      if (resolvedProvider) {
        await this.modelsService.store.recordUsage({
          tenantId: input.principal.tenantId,
          projectId: input.principal.projectId ?? null,
          workspaceId: workspace.workspaceId,
          conversationId: conversation.conversationId,
          requestId,
          modelId: resolvedModelId,
          provider: resolvedProvider,
          modelName: resolvedModelName ?? 'unknown',
          actorType: actor.actorType,
          actorId: actor.actorId,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          retrievalLatencyMs,
          inferenceLatencyMs,
          totalLatencyMs,
          retrievalResultCount: built.includedHits.length,
          estimatedCostUsd,
          errorCode: null,
        });
      }

      finalYielded = true;
      yield {
        type: 'final',
        response: {
          requestId,
          workspaceId: workspace.workspaceId,
          conversationId: conversation.conversationId,
          userMessageId: userMsg.messageId,
          assistantMessageId: assistantMsg.messageId,
          answer: validated.cleanedAnswer,
          citations: validated.citations,
          confidence: validated.confidence,
          retrievalId: retrievalResponse.retrievalId,
          model: {
            modelId: resolvedModelId,
            provider: resolvedProvider,
            modelName: resolvedModelName,
          },
          usage,
          estimatedCostUsd,
          telemetry: {
            retrievalLatencyMs,
            inferenceLatencyMs,
            totalLatencyMs,
            authorizedSpaces: retrievalResponse.telemetry.authorizedSpaces,
            authorizedDocuments: retrievalResponse.telemetry.authorizedDocuments,
            excludedDocumentsFiltered: retrievalResponse.telemetry.excludedDocumentsFiltered,
            redactedDocumentsServed: retrievalResponse.telemetry.redactedDocumentsServed,
            retrievalResultCount: built.includedHits.length,
            hasTrainingBlockedSource,
            abstained: validated.confidence.abstained,
          },
          warnings,
        },
      };
      emitStreamTrace();
    } catch (err) {
      if (input.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        streamOutcome = 'cancelled';
        traceStatus = 'error';
        errorCategory = 'timeout';
        errorMessage = 'Streaming request cancelled or disconnected.';
      } else {
        streamOutcome = 'error';
        traceStatus = 'error';
        errorCategory =
          err instanceof ModelGatewayError && err.code === 'PROVIDER_TIMEOUT'
            ? 'timeout'
            : err instanceof ModelGatewayError
              ? 'upstream_provider_error'
              : 'internal_error';
        errorMessage = err instanceof Error ? err.message.slice(0, 300) : 'Streaming error.';
      }
      if (resolvedProvider) {
        await this.modelsService.store.recordUsage({
          tenantId: input.principal.tenantId,
          projectId: input.principal.projectId ?? null,
          workspaceId: workspace.workspaceId,
          conversationId: conversation.conversationId,
          requestId,
          modelId: resolvedModelId,
          provider: resolvedProvider,
          modelName: resolvedModelName ?? 'unknown',
          actorType: actor.actorType,
          actorId: actor.actorId,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          retrievalLatencyMs,
          inferenceLatencyMs: Math.round(performance.now() - totalStart) - retrievalLatencyMs,
          totalLatencyMs: Math.round(performance.now() - totalStart),
          retrievalResultCount: 0,
          estimatedCostUsd,
          errorCode: err instanceof ModelGatewayError ? err.code : 'STREAM_ERROR',
        }).catch(() => {});
      }
      emitStreamTrace();
      throw err;
    } finally {
      if (!traceEmitted) {
        if (!finalYielded) {
          streamOutcome = 'client_disconnected';
          traceStatus = 'error';
          errorCategory = 'timeout';
          errorMessage = 'Consumer terminated stream before completion.';
        }
        emitStreamTrace();
      }
    }
  }

  private resolveScopedSpaces(
    workspace: AiWorkspaceRecord,
    override?: string[]
  ): string[] {
    if (!override || override.length === 0) return workspace.spaceIds;
    const allowedSet = new Set(workspace.spaceIds);
    return override.filter((s) => allowedSet.has(s));
  }

  private async resolveOrCreateConversation(
    principal: WorkspacePrincipal,
    workspaceId: string,
    conversationId: string | null | undefined,
    question: string
  ): Promise<ConversationRecord> {
    if (conversationId) {
      const existing = await this.store.getConversationById(
        principal.tenantId,
        workspaceId,
        conversationId
      );
      if (!existing) {
        throw new WorkspaceError('Conversation not found.', 404, 'CONVERSATION_NOT_FOUND');
      }
      return existing;
    }
    const actor = actorFromPrincipal(principal);
    return this.store.createConversation({
      tenantId: principal.tenantId,
      workspaceId,
      title: deriveTitle(question),
      actorType: actor.actorType,
      actorId: actor.actorId,
    });
  }
}
