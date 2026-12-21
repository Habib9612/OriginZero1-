/**
 * OriginZero Model Intelligence — Raw Vault Domain Types & Configuration.
 *
 * Phase 1 Raw Vault preserves customer files verbatim via content-addressed
 * immutable storage without running extraction, OCR, chunking, or training yet.
 */
import path from 'node:path';

export type VaultStorageDriver = 'local' | 's3';

export type VaultFileCategory = 'document' | 'spreadsheet' | 'presentation' | 'data' | 'text' | 'markup' | 'image';

export type VaultArtifactStatus = 'active' | 'archived' | 'deleted';

export type VaultProcessingStatus = 'not_processed';

export interface VaultStorageBlobRecord {
  blobHash: string;
  storageDriver: VaultStorageDriver;
  storageKey: string;
  byteSize: number;
  detectedMimeType: string;
  refCount: number;
  createdAt: string;
}

export interface VaultArtifactVersion {
  versionId: string;
  artifactId: string;
  tenantId: string;
  projectId: string | null;
  versionNumber: number;
  sha256: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  storageDriver: VaultStorageDriver;
  storageKey: string;
  deduplicated: boolean;
  sourceType: string;
  sourceId: string | null;
  uploadedByUserId: string | null;
  createdAt: string;
}

export interface VaultArtifact {
  artifactId: string;
  tenantId: string;
  projectId: string | null;
  sourceType: string;
  sourceId: string | null;
  originalFilename: string;
  sanitizedFilename: string;
  fileExtension: string;
  fileCategory: VaultFileCategory;
  mimeType: string;
  declaredMimeType: string | null;
  byteSize: number;
  latestVersionNumber: number;
  latestVersionId: string;
  latestSha256: string;
  processingStatus: VaultProcessingStatus;
  status: VaultArtifactStatus;
  metadata: Record<string, unknown>;
  createdByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface VaultIngestResult {
  artifact: VaultArtifact;
  version: VaultArtifactVersion;
  deduplicated: boolean;
  physicalBlobCreated: boolean;
  newVersionCreated: boolean;
}

export interface VaultS3Config {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface RawVaultConfig {
  storageDriver: VaultStorageDriver;
  localRootDir: string;
  spoolDir: string;
  maxUploadBytes: number;
  maxZipEntries: number;
  maxZipUncompressedBytes: number;
  maxZipCompressionRatio: number;
  s3: VaultS3Config | null;
}

export const DEFAULT_VAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const DEFAULT_VAULT_MAX_ZIP_ENTRIES = 2000;
export const DEFAULT_VAULT_MAX_ZIP_UNCOMPRESSED_BYTES = 200 * 1024 * 1024; // 200 MB
export const DEFAULT_VAULT_MAX_ZIP_RATIO = 100;

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function loadRawVaultConfig(env: NodeJS.ProcessEnv = process.env): RawVaultConfig {
  const rawDriver = (env.ORIGINZERO_VAULT_STORAGE_DRIVER || 'local').trim().toLowerCase();
  const storageDriver: VaultStorageDriver = rawDriver === 's3' ? 's3' : 'local';

  const localRootDir = path.resolve(
    env.ORIGINZERO_VAULT_LOCAL_DIR?.trim() || path.join(process.cwd(), 'data', 'raw-vault')
  );
  const spoolDir = path.resolve(
    env.ORIGINZERO_VAULT_SPOOL_DIR?.trim() || path.join(localRootDir, '.spool')
  );

  const maxUploadBytes = parseBoundedInt(
    env.ORIGINZERO_VAULT_MAX_UPLOAD_BYTES,
    DEFAULT_VAULT_MAX_UPLOAD_BYTES,
    1024,
    512 * 1024 * 1024
  );

  const maxZipEntries = parseBoundedInt(
    env.ORIGINZERO_VAULT_MAX_ZIP_ENTRIES,
    DEFAULT_VAULT_MAX_ZIP_ENTRIES,
    10,
    50_000
  );

  const maxZipUncompressedBytes = parseBoundedInt(
    env.ORIGINZERO_VAULT_MAX_ZIP_UNCOMPRESSED_BYTES,
    DEFAULT_VAULT_MAX_ZIP_UNCOMPRESSED_BYTES,
    1024,
    1024 * 1024 * 1024
  );

  const maxZipCompressionRatio = parseBoundedInt(
    env.ORIGINZERO_VAULT_MAX_ZIP_RATIO,
    DEFAULT_VAULT_MAX_ZIP_RATIO,
    5,
    1000
  );

  const s3Endpoint = env.ORIGINZERO_VAULT_S3_ENDPOINT?.trim() || '';
  const s3Bucket = env.ORIGINZERO_VAULT_S3_BUCKET?.trim() || '';
  const s3AccessKey = env.ORIGINZERO_VAULT_S3_ACCESS_KEY_ID?.trim() || '';
  const s3SecretKey = env.ORIGINZERO_VAULT_S3_SECRET_ACCESS_KEY?.trim() || '';

  const s3: VaultS3Config | null =
    s3Endpoint && s3Bucket && s3AccessKey && s3SecretKey
      ? {
          endpoint: s3Endpoint.replace(/\/+$/, ''),
          region: env.ORIGINZERO_VAULT_S3_REGION?.trim() || 'us-east-1',
          bucket: s3Bucket,
          prefix: (env.ORIGINZERO_VAULT_S3_PREFIX?.trim() || 'originzero-vault').replace(/^\/+|\/+$/g, ''),
          accessKeyId: s3AccessKey,
          secretAccessKey: s3SecretKey,
          forcePathStyle: (env.ORIGINZERO_VAULT_S3_FORCE_PATH_STYLE || 'true').trim().toLowerCase() !== 'false',
        }
      : null;

  return {
    storageDriver,
    localRootDir,
    spoolDir,
    maxUploadBytes,
    maxZipEntries,
    maxZipUncompressedBytes,
    maxZipCompressionRatio,
    s3,
  };
}

export class VaultValidationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, code = 'VAULT_VALIDATION_ERROR', statusCode = 400) {
    super(message);
    this.name = 'VaultValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}
