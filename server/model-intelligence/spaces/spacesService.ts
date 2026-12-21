/**
 * OriginZero Model Intelligence — Knowledge Spaces & Governance Orchestrator Service.
 */
import type {DocumentBlock} from '../extraction/types.ts';
import {isSafeCustomRegex, RedactionEngine} from './redactionEngine.ts';
import {SpacesStore} from './spacesStore.ts';
import {authorizeKnowledgeAccess} from './accessControl.ts';
import type {
  AccessAuditRecord,
  AvailableVaultDocument,
  GovernanceDecision,
  GovernancePolicy,
  GovernanceState,
  KnowledgeAccessRequest,
  KnowledgeAuthorizationResult,
  KnowledgeSpace,
  RedactedBlock,
  RedactionResultRecord,
  RedactionRule,
  RedactionRuleType,
  ResourceAccessLevel,
  ResourcePermission,
  ResourceType,
  SpaceDocumentMembership,
  SpaceStatus,
  SubjectType,
} from './types.ts';
import {SpacesError} from './types.ts';

const VALID_SPACE_STATUSES = new Set<SpaceStatus>(['active', 'archived', 'deleted']);
const VALID_RULE_TYPES = new Set<RedactionRuleType>([
  'email',
  'phone',
  'credit_card',
  'ssn',
  'custom_regex',
  'sensitive_term',
]);

export class SpacesService {
  readonly store: SpacesStore;
  readonly redactionEngine: RedactionEngine;

  constructor(options: {store?: SpacesStore; redactionEngine?: RedactionEngine} = {}) {
    this.store = options.store ?? new SpacesStore();
    this.redactionEngine = options.redactionEngine ?? new RedactionEngine();
  }

  // ── Space Management ────────────────────────────────────────────────────────

  async createSpace(input: {
    tenantId: string;
    projectId?: string | null;
    name: string;
    description?: string;
    configuration?: Record<string, unknown>;
    createdByUserId?: string | null;
  }): Promise<KnowledgeSpace> {
    const space = await this.store.createSpace(input);

    // Seed default governance policy for the space
    const defaultInclusionState: GovernanceState =
      input.configuration?.defaultInclusionState === 'EXCLUDED' ? 'EXCLUDED' : 'INCLUDED';
    const defaultTrainingBlocked = Boolean(input.configuration?.defaultTrainingBlocked ?? false);
    const autoRedactionEnabled = Boolean(input.configuration?.autoRedactOnAdd ?? false);

    await this.store.upsertGovernancePolicy({
      tenantId: input.tenantId,
      spaceId: space.spaceId,
      policyName: `${space.name} Default Policy`,
      defaultInclusionState,
      defaultTrainingBlocked,
      autoRedactionEnabled,
      rulesConfig: {},
      createdByUserId: input.createdByUserId ?? null,
    });

    // Seed default baseline redaction rules for the space
    const defaultRules = this.redactionEngine.getDefaultRules(input.tenantId, space.spaceId);
    for (const rule of defaultRules) {
      await this.store.createRedactionRule(rule);
    }

    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: space.spaceId,
      action: 'space_created',
      actorType: input.createdByUserId ? 'user' : 'system',
      actorId: input.createdByUserId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {name: space.name, projectId: space.projectId},
    });

    return space;
  }

  async listSpaces(
    tenantId: string,
    options?: {projectId?: string | null; includeArchived?: boolean}
  ): Promise<KnowledgeSpace[]> {
    return this.store.listSpaces(tenantId, options);
  }

  async getSpace(tenantId: string, spaceId: string): Promise<KnowledgeSpace | null> {
    return this.store.getSpaceById(tenantId, spaceId);
  }

  async updateSpace(
    tenantId: string,
    spaceId: string,
    patch: {name?: string; description?: string; status?: SpaceStatus; configuration?: Record<string, unknown>},
    actorId?: string | null
  ): Promise<KnowledgeSpace | null> {
    if (patch.status !== undefined && !VALID_SPACE_STATUSES.has(patch.status)) {
      throw new SpacesError(
        'Invalid space status. Must be active, archived, or deleted.',
        400,
        'INVALID_STATUS'
      );
    }
    if (patch.name !== undefined && patch.name.trim().length === 0) {
      throw new SpacesError('Space name cannot be empty.', 400, 'INVALID_NAME');
    }

    const updated = await this.store.updateSpace(tenantId, spaceId, patch);
    if (updated) {
      await this.store.logAccessAudit({
        tenantId,
        spaceId,
        action: 'space_updated',
        actorType: actorId ? 'user' : 'system',
        actorId: actorId || 'system',
        purpose: 'admin',
        decision: 'ALLOWED',
        metadata: {
          updatedFields: Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined),
          status: updated.status,
        },
      });
    }
    return updated;
  }

  async deleteSpace(
    tenantId: string,
    spaceId: string,
    mode: 'archive' | 'soft_delete' | 'hard_delete' = 'soft_delete',
    actorId?: string | null
  ): Promise<boolean> {
    const ok = await this.store.deleteSpace(tenantId, spaceId, mode);
    if (ok) {
      await this.store.logAccessAudit({
        tenantId,
        spaceId,
        action: mode === 'archive' ? 'space_archived' : 'space_deleted',
        actorType: actorId ? 'user' : 'system',
        actorId: actorId || 'system',
        purpose: 'admin',
        decision: 'ALLOWED',
        metadata: {mode},
      });
    }
    return ok;
  }

  // ── Document Membership ─────────────────────────────────────────────────────

  async listAvailableVaultDocuments(
    tenantId: string,
    options?: {projectId?: string | null; limit?: number}
  ): Promise<AvailableVaultDocument[]> {
    return this.store.listAvailableVaultDocuments(tenantId, options);
  }

  async listDocumentMemberships(
    tenantId: string,
    artifactVersionId: string
  ): Promise<Array<SpaceDocumentMembership & {spaceName?: string; spaceStatus?: SpaceStatus}>> {
    return this.store.listMembershipsForDocument(tenantId, artifactVersionId);
  }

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
    const space = await this.store.getSpaceById(input.tenantId, input.spaceId);
    if (!space) {
      throw new SpacesError('Knowledge Space not found.', 404, 'SPACE_NOT_FOUND');
    }
    if (space.status === 'deleted') {
      throw new SpacesError('Cannot add documents to a deleted Knowledge Space.', 400, 'SPACE_DELETED');
    }

    const policy = await this.store.getGovernancePolicy(input.tenantId, input.spaceId);
    const defaultGovState =
      input.governanceState ??
      policy?.defaultInclusionState ??
      space.configuration.defaultInclusionState ??
      'INCLUDED';
    const defaultTrainingBlocked =
      input.isTrainingBlocked !== undefined
        ? input.isTrainingBlocked
        : policy?.defaultTrainingBlocked ?? Boolean(space.configuration.defaultTrainingBlocked ?? false);

    let membership = await this.store.addDocumentToSpace({
      ...input,
      governanceState: defaultGovState,
      isTrainingBlocked: defaultTrainingBlocked,
    });

    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      action: 'document_added',
      actorType: input.addedByUserId ? 'user' : 'system',
      actorId: input.addedByUserId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {
        artifactId: input.artifactId,
        extractionId: membership.extractionId,
        extractionStatus: membership.extractionStatus ?? 'missing',
        governanceState: membership.governanceState,
        isTrainingBlocked: membership.isTrainingBlocked,
      },
    });

    // Auto-redact if enabled on policy or Space config and extraction succeeded
    const autoRedact = policy?.autoRedactionEnabled || Boolean(space.configuration.autoRedactOnAdd);
    if (
      autoRedact &&
      membership.extractionId &&
      membership.extractionStatus !== 'failed'
    ) {
      try {
        await this.redactDocument({
          tenantId: input.tenantId,
          spaceId: input.spaceId,
          artifactVersionId: input.artifactVersionId,
          extractionId: membership.extractionId,
          actorId: input.addedByUserId,
        });
        const refreshed = await this.store.getSpaceDocumentMembership(
          input.tenantId,
          input.spaceId,
          input.artifactVersionId
        );
        if (refreshed) membership = refreshed;
      } catch {
        // Redaction can be retried explicitly without blocking document membership
      }
    }

    return membership;
  }

  async removeDocumentFromSpace(
    tenantId: string,
    spaceId: string,
    artifactVersionId: string,
    actorId?: string | null
  ): Promise<boolean> {
    const ok = await this.store.removeDocumentFromSpace(tenantId, spaceId, artifactVersionId);
    if (ok) {
      await this.store.logAccessAudit({
        tenantId,
        spaceId,
        artifactVersionId,
        action: 'document_removed',
        actorType: actorId ? 'user' : 'system',
        actorId: actorId || 'system',
        purpose: 'admin',
        decision: 'ALLOWED',
      });
    }
    return ok;
  }

  async moveDocumentBetweenSpaces(input: {
    tenantId: string;
    fromSpaceId: string;
    toSpaceId: string;
    artifactVersionId: string;
    actorId?: string | null;
  }): Promise<SpaceDocumentMembership | null> {
    const targetSpace = await this.store.getSpaceById(input.tenantId, input.toSpaceId);
    if (!targetSpace || targetSpace.status === 'deleted') {
      throw new SpacesError('Target Knowledge Space not found.', 404, 'TARGET_SPACE_NOT_FOUND');
    }

    const membership = await this.store.moveDocumentBetweenSpaces({
      tenantId: input.tenantId,
      fromSpaceId: input.fromSpaceId,
      toSpaceId: input.toSpaceId,
      artifactVersionId: input.artifactVersionId,
      userId: input.actorId,
    });

    if (membership) {
      await this.store.logAccessAudit({
        tenantId: input.tenantId,
        spaceId: input.toSpaceId,
        artifactVersionId: input.artifactVersionId,
        action: 'document_moved',
        actorType: input.actorId ? 'user' : 'system',
        actorId: input.actorId || 'system',
        purpose: 'admin',
        decision: 'ALLOWED',
        metadata: {fromSpaceId: input.fromSpaceId, toSpaceId: input.toSpaceId},
      });
    }

    return membership;
  }

  async listSpaceDocuments(
    tenantId: string,
    spaceId: string,
    options?: {governanceState?: GovernanceState; isTrainingBlocked?: boolean; limit?: number; offset?: number}
  ): Promise<{documents: SpaceDocumentMembership[]; total: number}> {
    return this.store.listSpaceDocuments(tenantId, spaceId, options);
  }

  // ── Governance Policies & Decisions ─────────────────────────────────────────

  async getGovernancePolicy(tenantId: string, spaceId: string): Promise<GovernancePolicy | null> {
    return this.store.getGovernancePolicy(tenantId, spaceId);
  }

  async upsertGovernancePolicy(input: {
    tenantId: string;
    spaceId: string;
    policyName?: string;
    defaultInclusionState: GovernanceState;
    defaultTrainingBlocked: boolean;
    autoRedactionEnabled: boolean;
    rulesConfig?: Record<string, unknown>;
    actorId?: string | null;
  }): Promise<GovernancePolicy> {
    const space = await this.store.getSpaceById(input.tenantId, input.spaceId);
    if (!space) {
      throw new SpacesError('Knowledge Space not found.', 404, 'SPACE_NOT_FOUND');
    }

    const policy = await this.store.upsertGovernancePolicy({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      policyName: input.policyName,
      defaultInclusionState: input.defaultInclusionState,
      defaultTrainingBlocked: input.defaultTrainingBlocked,
      autoRedactionEnabled: input.autoRedactionEnabled,
      rulesConfig: input.rulesConfig,
      createdByUserId: input.actorId ?? null,
    });

    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      action: 'governance_policy_updated',
      actorType: input.actorId ? 'user' : 'system',
      actorId: input.actorId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {
        policyId: policy.policyId,
        defaultInclusionState: policy.defaultInclusionState,
        defaultTrainingBlocked: policy.defaultTrainingBlocked,
        autoRedactionEnabled: policy.autoRedactionEnabled,
      },
    });

    return policy;
  }

  async setDocumentGovernance(input: {
    tenantId: string;
    spaceId: string;
    artifactVersionId: string;
    inclusionState: GovernanceState;
    isRedacted: boolean;
    isTrainingBlocked: boolean;
    reason?: string | null;
    actorId?: string | null;
  }): Promise<GovernanceDecision> {
    const mem = await this.store.getSpaceDocumentMembership(
      input.tenantId,
      input.spaceId,
      input.artifactVersionId
    );
    if (!mem) {
      throw new SpacesError(
        'Document does not exist in this Knowledge Space.',
        404,
        'DOCUMENT_NOT_IN_SPACE'
      );
    }

    const decision = await this.store.recordGovernanceDecision({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactId: mem.artifactId,
      artifactVersionId: input.artifactVersionId,
      inclusionState: input.inclusionState,
      isRedacted: input.isRedacted,
      isTrainingBlocked: input.isTrainingBlocked,
      reason: input.reason,
      decidedByUserId: input.actorId,
    });

    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      action: 'governance_changed',
      actorType: input.actorId ? 'user' : 'system',
      actorId: input.actorId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {
        inclusionState: input.inclusionState,
        isRedacted: input.isRedacted,
        isTrainingBlocked: input.isTrainingBlocked,
        reason: input.reason ?? null,
      },
    });

    return decision;
  }

  async setBlockGovernance(input: {
    tenantId: string;
    spaceId: string;
    artifactVersionId: string;
    blockId: string;
    inclusionState: GovernanceState;
    isRedacted: boolean;
    isTrainingBlocked: boolean;
    reason?: string | null;
    actorId?: string | null;
  }): Promise<GovernanceDecision> {
    const mem = await this.store.getSpaceDocumentMembership(
      input.tenantId,
      input.spaceId,
      input.artifactVersionId
    );
    if (!mem) {
      throw new SpacesError(
        'Document does not exist in this Knowledge Space.',
        404,
        'DOCUMENT_NOT_IN_SPACE'
      );
    }

    const decision = await this.store.recordGovernanceDecision({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactId: mem.artifactId,
      artifactVersionId: input.artifactVersionId,
      blockId: input.blockId,
      inclusionState: input.inclusionState,
      isRedacted: input.isRedacted,
      isTrainingBlocked: input.isTrainingBlocked,
      reason: input.reason,
      decidedByUserId: input.actorId,
    });

    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      action: 'block_governance_changed',
      actorType: input.actorId ? 'user' : 'system',
      actorId: input.actorId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {
        blockId: input.blockId,
        inclusionState: input.inclusionState,
        isRedacted: input.isRedacted,
        isTrainingBlocked: input.isTrainingBlocked,
      },
    });

    return decision;
  }

  async listGovernanceDecisions(
    tenantId: string,
    spaceId?: string | null,
    artifactVersionId?: string
  ): Promise<GovernanceDecision[]> {
    return this.store.listGovernanceDecisions(tenantId, spaceId, artifactVersionId);
  }

  // ── Permissions ────────────────────────────────────────────────────────────

  async assignPermission(input: {
    tenantId: string;
    resourceType: ResourceType;
    resourceId: string;
    subjectType: SubjectType;
    subjectId: string;
    accessLevel: ResourceAccessLevel;
    grantedByUserId?: string | null;
  }): Promise<ResourcePermission> {
    if (input.resourceType === 'space') {
      const space = await this.store.getSpaceById(input.tenantId, input.resourceId);
      if (!space) {
        throw new SpacesError('Knowledge Space not found.', 404, 'SPACE_NOT_FOUND');
      }
    }

    const perm = await this.store.assignPermission(input);
    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.resourceType === 'space' ? input.resourceId : null,
      artifactVersionId: input.resourceType === 'document' ? input.resourceId : null,
      action: 'permission_changed',
      actorType: input.grantedByUserId ? 'user' : 'system',
      actorId: input.grantedByUserId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        accessLevel: input.accessLevel,
      },
    });
    return perm;
  }

  async listPermissions(
    tenantId: string,
    resourceType: ResourceType,
    resourceId: string
  ): Promise<ResourcePermission[]> {
    return this.store.listPermissionsForResource(tenantId, resourceType, resourceId);
  }

  // ── Redaction ──────────────────────────────────────────────────────────────

  async createRedactionRule(input: {
    tenantId: string;
    spaceId?: string | null;
    ruleName: string;
    ruleType: RedactionRule['ruleType'];
    pattern: string;
    maskReplacement?: string;
    actorId?: string | null;
  }): Promise<RedactionRule> {
    if (!VALID_RULE_TYPES.has(input.ruleType)) {
      throw new SpacesError('Invalid redaction rule type.', 400, 'INVALID_RULE_TYPE');
    }
    if (input.ruleType === 'custom_regex') {
      if (!isSafeCustomRegex(input.pattern)) {
        throw new SpacesError(
          'Custom regex pattern is too long or uses unsafe nested quantifiers.',
          400,
          'INVALID_REGEX'
        );
      }
      try {
        new RegExp(input.pattern, 'gi');
      } catch {
        throw new SpacesError('Invalid regular expression syntax.', 400, 'INVALID_REGEX');
      }
    }

    const rule = await this.store.createRedactionRule({
      ...input,
      createdByUserId: input.actorId,
    });
    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      action: 'redaction_rule_created',
      actorType: input.actorId ? 'user' : 'system',
      actorId: input.actorId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {ruleId: rule.ruleId, ruleName: rule.ruleName, ruleType: rule.ruleType},
    });
    return rule;
  }

  async listRedactionRules(
    tenantId: string,
    spaceId?: string | null,
    includeInactive = false
  ): Promise<RedactionRule[]> {
    return this.store.listRedactionRules(tenantId, spaceId, includeInactive);
  }

  async updateRedactionRuleStatus(
    tenantId: string,
    spaceId: string,
    ruleId: string,
    isActive: boolean,
    actorId?: string | null
  ): Promise<RedactionRule | null> {
    const existing = await this.store.getRedactionRuleById(tenantId, ruleId);
    if (!existing || (existing.spaceId !== null && existing.spaceId !== spaceId)) {
      return null;
    }
    const updated = await this.store.updateRedactionRuleStatus(tenantId, ruleId, isActive);
    if (updated) {
      await this.store.logAccessAudit({
        tenantId,
        spaceId,
        action: 'redaction_rule_updated',
        actorType: actorId ? 'user' : 'system',
        actorId: actorId || 'system',
        purpose: 'admin',
        decision: 'ALLOWED',
        metadata: {ruleId, isActive},
      });
    }
    return updated;
  }

  async deleteRedactionRule(
    tenantId: string,
    spaceId: string,
    ruleId: string,
    actorId?: string | null
  ): Promise<boolean> {
    const existing = await this.store.getRedactionRuleById(tenantId, ruleId);
    if (!existing || existing.spaceId !== spaceId) {
      return false;
    }
    const ok = await this.store.deleteRedactionRule(tenantId, ruleId);
    if (ok) {
      await this.store.logAccessAudit({
        tenantId,
        spaceId,
        action: 'redaction_rule_deleted',
        actorType: actorId ? 'user' : 'system',
        actorId: actorId || 'system',
        purpose: 'admin',
        decision: 'ALLOWED',
        metadata: {ruleId},
      });
    }
    return ok;
  }

  async redactDocument(input: {
    tenantId: string;
    spaceId: string;
    artifactVersionId: string;
    extractionId: string;
    blocks?: DocumentBlock[];
    actorId?: string | null;
  }): Promise<RedactionResultRecord> {
    const membership = await this.store.getSpaceDocumentMembership(
      input.tenantId,
      input.spaceId,
      input.artifactVersionId
    );
    if (!membership) {
      throw new SpacesError(
        'Document does not exist in this Knowledge Space.',
        404,
        'DOCUMENT_NOT_IN_SPACE'
      );
    }

    // Verify extraction belongs to this tenant & artifact version before reading blocks
    const extMeta = await this.store.getExtractionMeta(input.tenantId, input.extractionId);
    if (!extMeta || extMeta.sourceVersionId !== input.artifactVersionId) {
      throw new SpacesError(
        'Forbidden: extraction record does not match this tenant or document version.',
        403,
        'INVALID_EXTRACTION_REFERENCE'
      );
    }
    if (extMeta.status === 'failed') {
      throw new SpacesError(
        'Cannot redact a failed extraction record.',
        400,
        'EXTRACTION_FAILED'
      );
    }

    const rules = await this.store.listRedactionRules(input.tenantId, input.spaceId);

    // Load original extracted blocks verbatim (read-only) if not passed in
    let blocks = input.blocks;
    if (!blocks || blocks.length === 0) {
      const backend = this.store.resolveBackend();
      if (backend.driver === 'sqlite') {
        const rows = backend.db
          .prepare(
            `SELECT b.* FROM mi_document_blocks b
             JOIN mi_extractions e ON e.extraction_id = b.extraction_id
             WHERE b.extraction_id = ? AND e.tenant_id = ?
             ORDER BY b.source_position ASC`
          )
          .all(input.extractionId, input.tenantId) as any[];
        blocks = rows.map(mapRawBlockRow);
      } else {
        const res = await backend.db.executeQuery(
          `SELECT b.* FROM mi_document_blocks b
           JOIN mi_extractions e ON e.extraction_id = b.extraction_id
           WHERE b.extraction_id = $1 AND e.tenant_id = $2
           ORDER BY b.source_position ASC`,
          [input.extractionId, input.tenantId]
        );
        blocks = res.rows.map(mapRawBlockRow);
      }
    }

    const {redactedBlocks, rulesApplied, totalReplacements} = this.redactionEngine.redactDocumentBlocks(
      blocks ?? [],
      rules
    );

    const latest = await this.store.getLatestRedactionResult(
      input.tenantId,
      input.spaceId,
      input.artifactVersionId
    );
    const versionNumber = latest ? latest.transformationVersion + 1 : 1;

    const saved = await this.store.saveRedactionResult({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      extractionId: input.extractionId,
      transformationVersion: versionNumber,
      rulesApplied,
      redactedBlocks,
      totalReplacements,
    });

    // Preserve existing artifactId, governanceState, and isTrainingBlocked!
    await this.store.recordGovernanceDecision({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactId: membership.artifactId,
      artifactVersionId: input.artifactVersionId,
      inclusionState: membership.governanceState,
      isRedacted: totalReplacements > 0 || membership.isRedacted,
      isTrainingBlocked: membership.isTrainingBlocked,
      reason: `Automated redaction transformation v${versionNumber} (${totalReplacements} replacements)`,
      decidedByUserId: input.actorId,
    });

    await this.store.logAccessAudit({
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      action: 'redaction_executed',
      actorType: input.actorId ? 'user' : 'system',
      actorId: input.actorId || 'system',
      purpose: 'admin',
      decision: 'ALLOWED',
      metadata: {
        transformationVersion: versionNumber,
        totalReplacements,
        rulesMatched: rulesApplied.map((r) => ({ruleType: r.ruleType, count: r.matchesCount})),
      },
    });

    return saved;
  }

  async getRedactedPreview(input: {
    tenantId: string;
    spaceId: string;
    artifactVersionId: string;
    userId?: string | null;
    apiKeyId?: string | null;
    orgRole?: string | null;
    authMode?: KnowledgeAccessRequest['authMode'];
    projectId?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{
    transformationVersion: number;
    redactedBlocks: RedactedBlock[];
    totalReplacements: number;
    rulesApplied: RedactionResultRecord['rulesApplied'];
    createdAt: string;
  } | null> {
    const auth = await authorizeKnowledgeAccess(this.store, {
      tenantId: input.tenantId,
      spaceId: input.spaceId,
      artifactVersionId: input.artifactVersionId,
      userId: input.userId,
      apiKeyId: input.apiKeyId,
      orgRole: input.orgRole,
      authMode: input.authMode,
      projectId: input.projectId,
      purpose: 'preview',
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    if (!auth.authorized) {
      throw new SpacesError(
        `Access denied: ${auth.reason ?? 'Unauthorized preview request.'}`,
        403,
        'FORBIDDEN'
      );
    }

    const result = await this.store.getLatestRedactionResult(
      input.tenantId,
      input.spaceId,
      input.artifactVersionId
    );
    if (!result) return null;

    return {
      transformationVersion: result.transformationVersion,
      redactedBlocks: result.redactedBlocks,
      totalReplacements: result.totalReplacements,
      rulesApplied: result.rulesApplied,
      createdAt: result.createdAt,
    };
  }

  // ── Access Authorization ────────────────────────────────────────────────────

  async authorizeAccess(request: KnowledgeAccessRequest): Promise<KnowledgeAuthorizationResult> {
    return authorizeKnowledgeAccess(this.store, request);
  }

  // ── Access Audit Trail ──────────────────────────────────────────────────────

  async getAccessAudit(tenantId: string, spaceId?: string | null, limit = 50): Promise<AccessAuditRecord[]> {
    return this.store.listAccessAudit(tenantId, spaceId, limit);
  }
}

function mapRawBlockRow(r: any): DocumentBlock {
  let contentJson: Record<string, unknown> = {};
  let metadata: Record<string, unknown> = {};
  try {
    contentJson = typeof r.content_json === 'string' ? JSON.parse(r.content_json || '{}') : r.content_json ?? {};
  } catch {
    contentJson = {};
  }
  try {
    const rawMeta = r.metadata ?? r.metadata_json;
    metadata = typeof rawMeta === 'string' ? JSON.parse(rawMeta || '{}') : rawMeta ?? {};
  } catch {
    metadata = {};
  }
  return {
    blockId: String(r.block_id),
    extractionId: String(r.extraction_id),
    parentBlockId: r.parent_block_id ? String(r.parent_block_id) : null,
    blockType: String(r.block_type) as any,
    contentText: String(r.content_text ?? ''),
    contentJson,
    pageNumber: r.page_number !== null && r.page_number !== undefined ? Number(r.page_number) : null,
    sourcePosition: r.source_position !== null && r.source_position !== undefined ? Number(r.source_position) : null,
    boundingBox: r.bounding_box ? String(r.bounding_box) : null,
    confidence: Number(r.confidence ?? 1.0),
    metadata,
    createdAt: String(r.created_at),
  };
}
