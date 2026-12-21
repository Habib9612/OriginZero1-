/**
 * OriginZero Model Intelligence — Document Extraction & Structuring Service.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {getDatabase} from '../../db/index.ts';
import {logStructured} from '../../observability/telemetry.ts';
import type {TenantContext} from '../../types.ts';
import {RawVaultService} from '../vault/vaultService.ts';
import {VaultStore} from '../vault/vaultStore.ts';
import {ExtractionRegistry} from './extractionRegistry.ts';
import {ExtractionStore} from './extractionStore.ts';
import {validateDocumentBlocks} from './documentStructure.ts';
import {emitObservedTrace} from '../observability/telemetryHook.ts';
import type {DocumentBlock, ExtractionRecord, ExtractionStatus} from './types.ts';

export class ExtractionService {
  readonly vaultService: RawVaultService;
  readonly vaultStore: VaultStore;
  readonly extractionStore: ExtractionStore;
  readonly registry: ExtractionRegistry;
  readonly tmpDir: string;

  constructor(options: {
    vaultService?: RawVaultService;
    vaultStore?: VaultStore;
    extractionStore?: ExtractionStore;
    registry?: ExtractionRegistry;
  } = {}) {
    this.vaultService = options.vaultService ?? new RawVaultService();
    this.vaultStore = options.vaultStore ?? new VaultStore();
    this.extractionStore = options.extractionStore ?? new ExtractionStore();
    this.registry = options.registry ?? new ExtractionRegistry();
    this.tmpDir = path.join(os.tmpdir(), 'oz-extraction-tmp');
    fsp.mkdir(this.tmpDir, {recursive: true, mode: 0o700}).catch(() => {});
  }

  getCapabilities(): {
    supportedExtensions: string[];
    maxExtractionBytes: number;
    supportedBlockTypes: string[];
  } {
    return {
      supportedExtensions: this.registry.getSupportedExtensions(),
      maxExtractionBytes: this.vaultService.config.maxUploadBytes,
      supportedBlockTypes: [
        'document',
        'section',
        'heading',
        'paragraph',
        'table',
        'table_row',
        'table_cell',
        'list',
        'list_item',
        'code',
        'image',
        'figure',
        'caption',
        'page',
        'header',
        'footer',
        'unknown',
      ],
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
      logStructured('warn', 'extraction_audit_log_failed', {
        action: input.action,
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  /**
   * Resolves the immutable artifact version, reads original bytes from storage adapter,
   * verifies SHA-256 integrity, runs the correct parser, validates structure, and
   * persists the structured extraction representation.
   */
  async extractArtifact(input: {
    tenant: TenantContext;
    artifactId: string;
    versionNumber?: number | null;
    ipAddress?: string | null;
  }): Promise<{extraction: ExtractionRecord; blocks: DocumentBlock[]}> {
    const startedAtIso = new Date().toISOString();
    const t0 = performance.now();
    const artifactRes = await this.vaultService.getArtifact(input.tenant, input.artifactId);
    const targetVersionNumber = input.versionNumber ?? artifactRes.latestVersionNumber;

    const versionsRes = await this.vaultService.listVersions(input.tenant, input.artifactId);
    const version = versionsRes.versions.find((v) => v.versionNumber === targetVersionNumber);
    if (!version) {
      throw Object.assign(new Error('Specified artifact version not found.'), {
        statusCode: 404,
        code: 'VERSION_NOT_FOUND',
      });
    }

    const parser = this.registry.getParser(artifactRes.fileExtension);
    if (!parser) {
      throw Object.assign(new Error(`No parser registered for extension ".${artifactRes.fileExtension}".`), {
        statusCode: 415,
        code: 'UNSUPPORTED_PARSER',
      });
    }

    // Read blob stream from storage adapter and spool to temporary file for parsing
    const readStream = await this.vaultService.storage.openBlobReadStream(version.storageKey);
    const tmpPath = path.join(this.tmpDir, `ext_${crypto.randomUUID().replace(/-/g, '')}.bin`);
    const writeStream = fs.createWriteStream(tmpPath, {flags: 'wx', mode: 0o600});

    const hash = crypto.createHash('sha256');
    let byteSize = 0;

    await new Promise<void>((resolve, reject) => {
      readStream.on('data', (chunk) => {
        byteSize += chunk.byteLength;
        hash.update(chunk);
      });
      readStream.on('error', (err) => reject(err));
      writeStream.on('error', (err) => reject(err));
      writeStream.on('finish', () => resolve());
      readStream.pipe(writeStream);
    });

    const computedSha = hash.digest('hex');
    if (computedSha !== version.sha256) {
      await fsp.unlink(tmpPath).catch(() => {});
      throw Object.assign(new Error('SHA-256 integrity verification failed for stored blob.'), {
        statusCode: 500,
        code: 'INTEGRITY_CHECK_FAILED',
      });
    }

    try {
      const parseResult = await parser.parse({
        filePath: tmpPath,
        filename: artifactRes.sanitizedFilename,
        mimeType: version.mimeType,
        byteSize,
        sha256: computedSha,
        versionId: version.versionId,
        artifactId: artifactRes.artifactId,
        tenantId: input.tenant.tenantId,
      });

      const fullBlocks: Array<Omit<DocumentBlock, 'extractionId' | 'createdAt'>> = parseResult.blocks.map((b) => ({
        ...b,
        blockId: b.blockId || `blk_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        parentBlockId: b.parentBlockId ?? null,
        contentText: b.contentText ?? '',
        contentJson: b.contentJson ?? {},
        pageNumber: b.pageNumber ?? null,
        sourcePosition: b.sourcePosition ?? null,
        boundingBox: b.boundingBox ?? null,
        confidence: b.confidence ?? 1.0,
        metadata: b.metadata ?? {},
      }));

      validateDocumentBlocks(fullBlocks);

      const saved = await this.extractionStore.saveExtractionResult({
        tenantId: input.tenant.tenantId,
        artifactId: artifactRes.artifactId,
        artifactVersionId: version.versionId,
        sourceSha256: computedSha,
        parserName: parser.parserName,
        parserVersion: parser.parserVersion,
        status: 'extracted',
        documentMetadata: parseResult.documentMetadata ?? {},
        blocks: fullBlocks,
      });

      await this.safeAuditLog({
        tenant: input.tenant,
        action: 'extraction.completed',
        resourceType: 'mi_extraction',
        resourceId: saved.extraction.extractionId,
        metadata: {
          artifactId: artifactRes.artifactId,
          versionId: version.versionId,
          parserName: parser.parserName,
          blockCount: saved.blocks.length,
        },
        ipAddress: input.ipAddress,
      });

      void emitObservedTrace({
        tenantId: input.tenant.tenantId,
        projectId: input.tenant.projectId ?? null,
        actorType: input.tenant.apiKeyId ? 'api_key' : input.tenant.userId ? 'user' : 'system',
        actorId: input.tenant.apiKeyId || input.tenant.userId || 'system',
        operationType: 'document_extraction',
        status: 'ok',
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          extractionId: saved.extraction.extractionId,
          artifactId: artifactRes.artifactId,
          versionId: version.versionId,
          parserName: parser.parserName,
          blockCount: saved.blocks.length,
        },
      });

      return saved;
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Unknown parsing error';
      const savedFail = await this.extractionStore.saveExtractionResult({
        tenantId: input.tenant.tenantId,
        artifactId: artifactRes.artifactId,
        artifactVersionId: version.versionId,
        sourceSha256: computedSha,
        parserName: parser.parserName,
        parserVersion: parser.parserVersion,
        status: 'failed',
        documentMetadata: {},
        blocks: [],
        errorCode: 'EXTRACTION_FAILED',
        errorMessage: errMessage,
      });
      void emitObservedTrace({
        tenantId: input.tenant.tenantId,
        projectId: input.tenant.projectId ?? null,
        actorType: input.tenant.apiKeyId ? 'api_key' : input.tenant.userId ? 'user' : 'system',
        actorId: input.tenant.apiKeyId || input.tenant.userId || 'system',
        operationType: 'document_extraction',
        status: 'error',
        errorCategory: 'extraction_error',
        errorMessage: errMessage,
        durationMs: performance.now() - t0,
        startedAt: startedAtIso,
        completedAt: new Date().toISOString(),
        metadata: {
          extractionId: savedFail.extraction.extractionId,
          artifactId: artifactRes.artifactId,
          versionId: version.versionId,
          parserName: parser.parserName,
        },
      });
      throw Object.assign(new Error(`Extraction failed: ${errMessage}`), {
        statusCode: 422,
        code: 'EXTRACTION_FAILED',
        extractionId: savedFail.extraction.extractionId,
      });
    } finally {
      await fsp.unlink(tmpPath).catch(() => {});
    }
  }

  async listExtractions(tenantId: string, artifactId: string): Promise<ExtractionRecord[]> {
    return this.extractionStore.listExtractions(tenantId, artifactId);
  }

  async getExtraction(tenantId: string, extractionId: string): Promise<ExtractionRecord> {
    const res = await this.extractionStore.getExtraction(tenantId, extractionId);
    if (res.forbidden) {
      throw Object.assign(new Error('Access denied for this extraction.'), {statusCode: 403, code: 'FORBIDDEN'});
    }
    if (!res.extraction) {
      throw Object.assign(new Error('Extraction not found.'), {statusCode: 404, code: 'EXTRACTION_NOT_FOUND'});
    }
    return res.extraction;
  }

  async listBlocks(
    tenantId: string,
    extractionId: string,
    limit = 100,
    offset = 0
  ): Promise<{blocks: DocumentBlock[]; total: number}> {
    const res = await this.extractionStore.listBlocks(tenantId, extractionId, limit, offset);
    if (res.forbidden) {
      throw Object.assign(new Error('Access denied for this extraction blocks.'), {statusCode: 403, code: 'FORBIDDEN'});
    }
    return {blocks: res.blocks, total: res.total};
  }

  async getBlock(tenantId: string, extractionId: string, blockId: string): Promise<DocumentBlock> {
    const res = await this.extractionStore.getBlock(tenantId, extractionId, blockId);
    if (res.forbidden) {
      throw Object.assign(new Error('Access denied.'), {statusCode: 403, code: 'FORBIDDEN'});
    }
    if (!res.block) {
      throw Object.assign(new Error('Document block not found.'), {statusCode: 404, code: 'BLOCK_NOT_FOUND'});
    }
    return res.block;
  }

  async reprocessExtraction(input: {
    tenant: TenantContext;
    extractionId: string;
    ipAddress?: string | null;
  }): Promise<{extraction: ExtractionRecord; blocks: DocumentBlock[]}> {
    const ext = await this.getExtraction(input.tenant.tenantId, input.extractionId);
    // Find artifact to get artifactId
    return this.extractArtifact({
      tenant: input.tenant,
      artifactId: ext.artifactId,
      ipAddress: input.ipAddress,
    });
  }
}

import fs from 'node:fs';
