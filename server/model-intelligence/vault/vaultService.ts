/**
 * OriginZero Model Intelligence — Raw Vault Service.
 *
 * Streams untrusted uploads to a bounded temporary spool while computing SHA-256
 * digests on the fly, enforces filename/MIME/magic-byte/OOXML/zip-bomb checks,
 * persists deduplicated content-addressed blobs, maintains strictly immutable
 * artifact version records, streams exact original bytes on download, and runs
 * reference-counted garbage collection on deletion.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {getDatabase} from '../../db/index.ts';
import {logStructured} from '../../observability/telemetry.ts';
import type {TenantContext} from '../../types.ts';
import {
  assertDeclaredMimeCompatible,
  LISTED_SUPPORTED_EXTENSIONS,
  normalizeDeclaredMime,
  sanitizeVaultFilename,
  SUPPORTED_EXTENSIONS,
  validateSpooledFile,
} from './fileValidation.ts';
import {createVaultStorageAdapter, type VaultStorageAdapter} from './storageAdapter.ts';
import {
  loadRawVaultConfig,
  VaultValidationError,
  type RawVaultConfig,
  type VaultArtifact,
  type VaultArtifactVersion,
  type VaultIngestResult,
} from './types.ts';
import {
  VaultStore,
  type DeleteArtifactResult,
  type ListArtifactsFilter,
} from './vaultStore.ts';

export interface PostSpoolIngestParams {
  projectId: string | null;
  sourceType?: string;
  sourceId?: string | null;
  artifactIdHint?: string | null;
  metadata?: Record<string, unknown>;
}

export interface IngestUploadStreamInput {
  tenant: TenantContext;
  projectId: string | null;
  filename: string;
  declaredMimeType?: string | null;
  sourceType?: string;
  sourceId?: string | null;
  artifactIdHint?: string | null;
  metadata?: Record<string, unknown>;
  stream: Readable;
  ipAddress?: string | null;
  resolvePostSpoolParams?: () => Promise<PostSpoolIngestParams>;
}

export class RawVaultService {
  readonly config: RawVaultConfig;
  readonly store: VaultStore;
  readonly storage: VaultStorageAdapter;

  constructor(options: {
    config?: RawVaultConfig;
    store?: VaultStore;
    storage?: VaultStorageAdapter;
  } = {}) {
    this.config = options.config ?? loadRawVaultConfig();
    this.store = options.store ?? new VaultStore();
    this.storage = options.storage ?? createVaultStorageAdapter(this.config);
    fs.mkdirSync(this.config.spoolDir, {recursive: true, mode: 0o700});
  }

  getCapabilities(): {
    storageDriver: string;
    maxUploadBytes: number;
    maxZipEntries: number;
    maxZipUncompressedBytes: number;
    maxZipCompressionRatio: number;
    supportedExtensions: string[];
  } {
    return {
      storageDriver: this.storage.driverName,
      maxUploadBytes: this.config.maxUploadBytes,
      maxZipEntries: this.config.maxZipEntries,
      maxZipUncompressedBytes: this.config.maxZipUncompressedBytes,
      maxZipCompressionRatio: this.config.maxZipCompressionRatio,
      supportedExtensions: LISTED_SUPPORTED_EXTENSIONS,
    };
  }

  private async safeAuditLog(input: {
    tenant: TenantContext;
    action: string;
    resourceType: string;
    resourceId: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
  }): Promise<void> {
    try {
      const db = getDatabase();
      let validOrgId: string | null = null;
      if (input.tenant.orgId && input.tenant.orgId.startsWith('org_')) {
        const org = await db.getOrganization(input.tenant.orgId);
        if (org) validOrgId = org.orgId;
      }
      let validUserId: string | null = null;
      if (input.tenant.userId) {
        const user = await db.getUserById(input.tenant.userId);
        if (user) validUserId = user.id;
      }
      await db.recordAuditLog({
        auditId: `aud_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        orgId: validOrgId,
        userId: validUserId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        metadata: {
          tenantId: input.tenant.tenantId,
          projectId: input.tenant.projectId ?? null,
          ...(input.metadata ?? {}),
        },
        ipAddress: input.ipAddress ?? null,
      });
    } catch (err) {
      logStructured('warn', 'vault_audit_log_failed', {
        action: input.action,
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  /**
   * Streams incoming upload bytes through SHA-256 + byte cap enforcement onto an isolated
   * spool file, runs full signature & zip-bomb validation, stores the immutable blob by hash,
   * records artifact/version lineage, and guarantees spool cleanup.
   */
  async ingestStream(input: IngestUploadStreamInput): Promise<VaultIngestResult> {
    const {originalFilename, sanitizedFilename, extension} = sanitizeVaultFilename(input.filename);
    const spec = SUPPORTED_EXTENSIONS[extension];
    const declaredMime = normalizeDeclaredMime(input.declaredMimeType);
    assertDeclaredMimeCompatible(spec, declaredMime);

    const sourceType = (input.sourceType || 'upload').trim().slice(0, 64) || 'upload';
    const sourceId = input.sourceId?.trim() ? input.sourceId.trim().slice(0, 128) : null;
    const artifactIdHint = input.artifactIdHint?.trim() ? input.artifactIdHint.trim().slice(0, 64) : null;

    await fsp.mkdir(this.config.spoolDir, {recursive: true, mode: 0o700});
    const spoolPath = path.join(
      this.config.spoolDir,
      `spool_${crypto.randomUUID().replace(/-/g, '')}.tmp`
    );

    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    let busboyLimitTriggered = false;
    const maxBytes = this.config.maxUploadBytes;

    input.stream.once('limit', () => {
      busboyLimitTriggered = true;
      input.stream.destroy(
        new VaultValidationError(
          `Upload exceeds maximum allowed size of ${maxBytes} bytes.`,
          'FILE_TOO_LARGE',
          413
        )
      );
    });

    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        byteSize += chunk.byteLength;
        if (byteSize > maxBytes) {
          cb(
            new VaultValidationError(
              `Upload exceeds maximum allowed size of ${maxBytes} bytes.`,
              'FILE_TOO_LARGE',
              413
            )
          );
          return;
        }
        hash.update(chunk);
        cb(null, chunk);
      },
    });

    try {
      await pipeline(
        input.stream,
        meter,
        fs.createWriteStream(spoolPath, {flags: 'wx', mode: 0o600})
      );

      if (busboyLimitTriggered || (input.stream as unknown as {truncated?: boolean}).truncated) {
        throw new VaultValidationError(
          `Upload exceeds maximum allowed size of ${maxBytes} bytes.`,
          'FILE_TOO_LARGE',
          413
        );
      }

      const resolved = input.resolvePostSpoolParams
        ? await input.resolvePostSpoolParams()
        : null;
      const effectiveProjectId = resolved ? resolved.projectId : input.projectId;
      const effectiveSourceType =
        (resolved?.sourceType ?? sourceType).trim().slice(0, 64) || 'upload';
      const effectiveSourceId =
        resolved && resolved.sourceId !== undefined
          ? resolved.sourceId?.trim()
            ? resolved.sourceId.trim().slice(0, 128)
            : null
          : sourceId;
      const effectiveArtifactIdHint =
        resolved && resolved.artifactIdHint !== undefined
          ? resolved.artifactIdHint?.trim()
            ? resolved.artifactIdHint.trim().slice(0, 64)
            : null
          : artifactIdHint;
      const baseMetadata = resolved?.metadata ?? input.metadata ?? {};

      const {zipMeta} = validateSpooledFile({
        filePath: spoolPath,
        byteSize,
        spec,
        config: this.config,
      });

      const sha256 = hash.digest('hex');
      const putRes = await this.storage.putBlobStream({
        sha256,
        sourceFilePath: spoolPath,
        byteSize,
        contentType: spec.canonicalMimeType,
      });

      const mergedMeta: Record<string, unknown> = {
        ...baseMetadata,
        ...(zipMeta
          ? {
              ooxmlEntries: zipMeta.entryCount,
              ooxmlUncompressedBytes: zipMeta.totalUncompressedBytes,
            }
          : {}),
      };

      const saved = await this.store.recordIngestedArtifact({
        tenantId: input.tenant.tenantId,
        projectId: effectiveProjectId,
        sourceType: effectiveSourceType,
        sourceId: effectiveSourceId,
        artifactIdHint: effectiveArtifactIdHint,
        originalFilename,
        sanitizedFilename,
        fileExtension: spec.extension,
        fileCategory: spec.category,
        mimeType: spec.canonicalMimeType,
        declaredMimeType: declaredMime,
        byteSize,
        sha256,
        storageDriver: this.storage.driverName,
        storageKey: putRes.storageKey,
        physicalBlobCreated: putRes.written,
        metadata: mergedMeta,
        userId: input.tenant.userId ?? null,
      });

      await this.safeAuditLog({
        tenant: input.tenant,
        action: saved.newVersionCreated ? 'vault.artifact.version_added' : 'vault.artifact.uploaded',
        resourceType: 'vault_artifact',
        resourceId: saved.artifact.artifactId,
        metadata: {
          versionId: saved.version.versionId,
          versionNumber: saved.version.versionNumber,
          sha256,
          byteSize,
          fileExtension: spec.extension,
          deduplicated: saved.deduplicated,
        },
        ipAddress: input.ipAddress,
      });

      return saved;
    } finally {
      await fsp.unlink(spoolPath).catch(() => {});
    }
  }

  async listArtifacts(filter: ListArtifactsFilter): Promise<{items: VaultArtifact[]; total: number}> {
    return this.store.listArtifacts(filter);
  }

  async getArtifact(
    tenant: TenantContext,
    artifactId: string
  ): Promise<VaultArtifact> {
    const res = await this.store.getArtifact(tenant.tenantId, artifactId, tenant.projectId ?? null);
    if (res.forbidden) {
      throw new VaultValidationError('Access denied for this artifact.', 'FORBIDDEN', 403);
    }
    if (!res.artifact) {
      throw new VaultValidationError('Artifact not found.', 'ARTIFACT_NOT_FOUND', 404);
    }
    return res.artifact;
  }

  async listVersions(
    tenant: TenantContext,
    artifactId: string
  ): Promise<{artifact: VaultArtifact; versions: VaultArtifactVersion[]}> {
    const res = await this.store.listArtifactVersions(
      tenant.tenantId,
      artifactId,
      tenant.projectId ?? null
    );
    if (res.forbidden) {
      throw new VaultValidationError('Access denied for this artifact.', 'FORBIDDEN', 403);
    }
    if (!res.artifact) {
      throw new VaultValidationError('Artifact not found.', 'ARTIFACT_NOT_FOUND', 404);
    }
    return {artifact: res.artifact, versions: res.versions};
  }

  async openDownload(input: {
    tenant: TenantContext;
    artifactId: string;
    versionNumber?: number | null;
    ipAddress?: string | null;
  }): Promise<{
    artifact: VaultArtifact;
    version: VaultArtifactVersion;
    stream: Readable;
  }> {
    const res = await this.store.getDownloadTarget(
      input.tenant.tenantId,
      input.artifactId,
      input.versionNumber,
      input.tenant.projectId ?? null
    );
    if (res.forbidden) {
      throw new VaultValidationError('Access denied for this artifact.', 'FORBIDDEN', 403);
    }
    if (!res.artifact || !res.version) {
      throw new VaultValidationError('Artifact version not found.', 'ARTIFACT_NOT_FOUND', 404);
    }

    const stream = await this.storage.openBlobReadStream(res.version.storageKey);

    await this.safeAuditLog({
      tenant: input.tenant,
      action: 'vault.artifact.downloaded',
      resourceType: 'vault_artifact',
      resourceId: res.artifact.artifactId,
      metadata: {
        versionId: res.version.versionId,
        versionNumber: res.version.versionNumber,
        sha256: res.version.sha256,
      },
      ipAddress: input.ipAddress,
    });

    return {
      artifact: res.artifact,
      version: res.version,
      stream,
    };
  }

  async deleteOrArchive(input: {
    tenant: TenantContext;
    artifactId: string;
    mode?: 'deleted' | 'archived';
    ipAddress?: string | null;
  }): Promise<DeleteArtifactResult & {blobsDeletedCount: number}> {
    const res = await this.store.deleteOrArchiveArtifact(input.tenant.tenantId, input.artifactId, {
      mode: input.mode,
      scopedProjectId: input.tenant.projectId ?? null,
    });
    if (res.forbidden) {
      throw new VaultValidationError('Access denied for this artifact.', 'FORBIDDEN', 403);
    }
    if (!res.found || !res.artifact) {
      throw new VaultValidationError('Artifact not found.', 'ARTIFACT_NOT_FOUND', 404);
    }

    let blobsDeletedCount = 0;
    for (const blob of res.gcBlobs) {
      if (blob.storageDriver === this.storage.driverName) {
        const deleted = await this.storage.deleteBlob(blob.storageKey).catch(() => false);
        if (deleted) blobsDeletedCount += 1;
      }
    }

    await this.safeAuditLog({
      tenant: input.tenant,
      action: res.mode === 'archived' ? 'vault.artifact.archived' : 'vault.artifact.deleted',
      resourceType: 'vault_artifact',
      resourceId: input.artifactId,
      metadata: {
        mode: res.mode,
        blobsGarbageCollected: blobsDeletedCount,
      },
      ipAddress: input.ipAddress,
    });

    return {
      ...res,
      blobsDeletedCount,
    };
  }
}
