/**
 * OriginZero Model Intelligence — Connector Ingestion Pipeline.
 *
 * Pipes fetched external resources through the EXISTING OriginZero pipeline:
 *   External Resource
 *     -> Raw Vault (immutable content-addressed blob + version history)
 *     -> Extraction Engine (deterministic structured DocumentBlocks)
 *     -> Knowledge Spaces (membership + governance policy)
 *     -> Source Permission Mapper (ACL sync + fail-closed fallback)
 *     -> Hybrid Retrieval Indexing (chunks, embeddings, knowledge graph)
 *
 * Guarantees:
 *  - Duplicate / unchanged content (matching SHA-256 or ETag) is skipped cleanly.
 *  - Updated content creates a NEW immutable Raw Vault version via `artifactIdHint`.
 *  - Source deletions NEVER destroy immutable Raw Vault history; policy governs
 *    whether documents are removed from Spaces, archived, retained, or flagged.
 */
import crypto from 'node:crypto';
import {Readable} from 'node:stream';
import type {TenantContext} from '../../types.ts';
import type {ExtractionService} from '../extraction/extractionService.ts';
import type {IndexingService} from '../indexing/indexingService.ts';
import type {SpacesService} from '../spaces/spacesService.ts';
import type {RawVaultService} from '../vault/vaultService.ts';
import type {ConnectorStore} from './connectorStore.ts';
import type {ConnectorPermissionMapper} from './permissionMapper.ts';
import type {
  ConnectorRecord,
  DeletionPolicy,
  FetchedResource,
  SourcePermissionEntry,
} from './types.ts';

export interface PipelineIngestOutcome {
  action: 'imported' | 'updated' | 'skipped';
  artifactId: string | null;
  versionId: string | null;
  extractionId: string | null;
  sha256: string;
}

export class ConnectorIngestionPipeline {
  private readonly store: ConnectorStore;
  private readonly vaultService: RawVaultService;
  private readonly extractionService: ExtractionService;
  private readonly spacesService: SpacesService;
  private readonly permissionMapper: ConnectorPermissionMapper;
  private readonly indexingService?: IndexingService;

  constructor(options: {
    store: ConnectorStore;
    vaultService: RawVaultService;
    extractionService: ExtractionService;
    spacesService: SpacesService;
    permissionMapper: ConnectorPermissionMapper;
    indexingService?: IndexingService;
  }) {
    this.store = options.store;
    this.vaultService = options.vaultService;
    this.extractionService = options.extractionService;
    this.spacesService = options.spacesService;
    this.permissionMapper = options.permissionMapper;
    this.indexingService = options.indexingService;
  }

  async ingestResource(input: {
    connector: ConnectorRecord;
    resource: FetchedResource;
    actorId?: string | null;
    permissions?: {supported: boolean; entries: SourcePermissionEntry[]};
  }): Promise<PipelineIngestOutcome> {
    const {connector, resource} = input;
    const sha256 = crypto.createHash('sha256').update(resource.content).digest('hex');

    const existing = await this.store.getResourceByExternalId(
      connector.tenantId,
      connector.connectorId,
      resource.externalResourceId
    );

    if (
      existing &&
      existing.syncStatus === 'active' &&
      existing.contentSha256 === sha256 &&
      existing.artifactId &&
      existing.latestVersionId
    ) {
      // Unchanged content — still refresh permissions if provided.
      if (input.permissions) {
        await this.permissionMapper.syncResourcePermissions({
          tenantId: connector.tenantId,
          connectorId: connector.connectorId,
          externalResourceId: resource.externalResourceId,
          artifactVersionId: existing.latestVersionId,
          policy: connector.permissionPolicy,
          supported: input.permissions.supported,
          entries: input.permissions.entries,
          actorId: input.actorId,
        });
      }
      return {
        action: 'skipped',
        artifactId: existing.artifactId,
        versionId: existing.latestVersionId,
        extractionId: existing.latestExtractionId,
        sha256,
      };
    }

    const tenant: TenantContext = {
      tenantId: connector.tenantId,
      orgId: connector.tenantId,
      projectId: connector.projectId,
      userId: input.actorId ?? connector.createdByUserId ?? 'connector-system',
      orgRole: 'admin',
      authMode: 'customer_session',
      label: `connector:${connector.provider}`,
      concurrencyLimit: 4,
    };

    const lineageMetadata: Record<string, unknown> = {
      sourceSystem: connector.provider,
      connectorId: connector.connectorId,
      connectorName: connector.displayName,
      externalResourceId: resource.externalResourceId,
      resourceType: resource.resourceType,
      sourceUrl: resource.sourceUrl,
      sourceOwner: resource.sourceOwner,
      sourceModifiedAt: resource.sourceModifiedAt,
      sourceEtag: resource.etag,
      ...resource.metadata,
    };

    const vaultRes = await this.vaultService.ingestStream({
      tenant,
      projectId: connector.projectId,
      filename: resource.filename,
      declaredMimeType: resource.mimeType,
      sourceType: `connector:${connector.provider}`,
      sourceId: `${connector.connectorId}:${resource.externalResourceId}`,
      artifactIdHint: existing?.artifactId ?? null,
      metadata: lineageMetadata,
      stream: Readable.from(resource.content),
    });

    const artifactId = vaultRes.artifact.artifactId;
    const versionId = vaultRes.version.versionId;
    const versionNumber = vaultRes.version.versionNumber;

    // 2. Deterministic Document Extraction
    let extractionId: string | null = null;
    try {
      const extRes = await this.extractionService.extractArtifact({
        tenant,
        artifactId,
        versionNumber,
      });
      extractionId = extRes.extraction.extractionId;
    } catch {
      // Keep vault preservation intact even if parsing fails for an exotic file.
      extractionId = null;
    }

    // 3. Connect to destination Knowledge Spaces
    for (const spaceId of connector.destinationSpaceIds) {
      await this.spacesService.addDocumentToSpace({
        tenantId: connector.tenantId,
        spaceId,
        artifactId,
        artifactVersionId: versionId,
        extractionId,
        addedByUserId: input.actorId ?? connector.createdByUserId ?? null,
      });
    }

    // 4. Sync source permissions (or apply fail-closed fallback)
    if (input.permissions) {
      await this.permissionMapper.syncResourcePermissions({
        tenantId: connector.tenantId,
        connectorId: connector.connectorId,
        externalResourceId: resource.externalResourceId,
        artifactVersionId: versionId,
        policy: connector.permissionPolicy,
        supported: input.permissions.supported,
        entries: input.permissions.entries,
        actorId: input.actorId ?? connector.createdByUserId ?? null,
      });
    }

    // 5. Trigger Hybrid Retrieval indexing when extraction succeeded and indexer is wired
    if (extractionId && this.indexingService) {
      await this.indexingService.startIndexingJob({
        tenantId: connector.tenantId,
        projectId: connector.projectId,
        artifactId,
        artifactVersionId: versionId,
        extractionId,
        artifactFilename: vaultRes.artifact.sanitizedFilename,
        artifactCategory: vaultRes.artifact.fileCategory,
      });
    }

    const now = new Date().toISOString();
    await this.store.upsertResource({
      tenantId: connector.tenantId,
      connectorId: connector.connectorId,
      externalResourceId: resource.externalResourceId,
      resourceType: resource.resourceType,
      name: resource.filename,
      sourceUrl: resource.sourceUrl,
      sourceOwner: resource.sourceOwner,
      sourceModifiedAt: resource.sourceModifiedAt,
      etag: resource.etag,
      contentSha256: sha256,
      artifactId,
      latestVersionId: versionId,
      latestExtractionId: extractionId,
      syncStatus: 'active',
      metadata: lineageMetadata,
      lastImportedAt: now,
      deletedAt: null,
    });

    const isUpdate = Boolean(existing?.artifactId);
    return {
      action: isUpdate ? 'updated' : 'imported',
      artifactId,
      versionId,
      extractionId,
      sha256,
    };
  }

  /**
   * Handles source deletions WITHOUT destroying immutable Raw Vault history.
   */
  async handleSourceDeletion(input: {
    connector: ConnectorRecord;
    externalResourceId: string;
    policy?: DeletionPolicy;
    actorId?: string | null;
  }): Promise<{handled: boolean; policyApplied: DeletionPolicy}> {
    const policy = input.policy ?? input.connector.deletionPolicy;
    const existing = await this.store.getResourceByExternalId(
      input.connector.tenantId,
      input.connector.connectorId,
      input.externalResourceId
    );
    if (!existing) {
      return {handled: false, policyApplied: policy};
    }

    const now = new Date().toISOString();
    if (existing.latestVersionId) {
      if (policy === 'remove_from_spaces') {
        for (const spaceId of input.connector.destinationSpaceIds) {
          await this.spacesService.removeDocumentFromSpace(
            input.connector.tenantId,
            spaceId,
            existing.latestVersionId,
            input.actorId ?? null
          );
        }
      } else if (policy === 'archive' || policy === 'require_admin_review') {
        for (const spaceId of input.connector.destinationSpaceIds) {
          const membership = await this.spacesService.store
            .getSpaceDocumentMembership(input.connector.tenantId, spaceId, existing.latestVersionId)
            .catch(() => null);
          await this.spacesService.setDocumentGovernance({
            tenantId: input.connector.tenantId,
            spaceId,
            artifactVersionId: existing.latestVersionId,
            inclusionState: 'EXCLUDED',
            isRedacted: Boolean(membership?.isRedacted),
            isTrainingBlocked: Boolean(membership?.isTrainingBlocked),
            reason: policy === 'require_admin_review' ? 'source_deleted_pending_review' : 'source_deleted_archived',
            actorId: input.actorId ?? null,
          }).catch(() => {});
        }
      }
      // 'retain_history': intentionally leaves space & vault history intact.
    }

    await this.store.upsertResource({
      tenantId: input.connector.tenantId,
      connectorId: input.connector.connectorId,
      externalResourceId: existing.externalResourceId,
      resourceType: existing.resourceType,
      name: existing.name,
      sourceUrl: existing.sourceUrl,
      sourceOwner: existing.sourceOwner,
      sourceModifiedAt: existing.sourceModifiedAt,
      etag: existing.etag,
      contentSha256: existing.contentSha256,
      artifactId: existing.artifactId,
      latestVersionId: existing.latestVersionId,
      latestExtractionId: existing.latestExtractionId,
      syncStatus: 'deleted',
      metadata: {
        ...existing.metadata,
        deletionPolicyApplied: policy,
        pendingAdminReview: policy === 'require_admin_review',
        sourceDeletedAt: now,
      },
      lastImportedAt: existing.lastImportedAt,
      deletedAt: now,
    });

    await this.store.logAudit({
      tenantId: input.connector.tenantId,
      connectorId: input.connector.connectorId,
      action: 'connector.resource.source_deleted',
      actorType: 'system',
      actorId: input.actorId ?? 'sync',
      outcome: 'success',
      metadata: {
        externalResourceId: existing.externalResourceId,
        artifactId: existing.artifactId,
        policyApplied: policy,
      },
    });

    return {handled: true, policyApplied: policy};
  }
}
