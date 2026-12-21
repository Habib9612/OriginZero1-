/**
 * OriginZero Model Intelligence — Immutable Blob Storage Abstraction.
 *
 * Supports:
 *  - LocalFilesystemBlobAdapter (content-addressed local disk storage with atomic writes & symlink/traversal guards)
 *  - S3CompatibleBlobAdapter (vendor-neutral AWS Signature V4 REST adapter for AWS S3, MinIO, R2, GCS XML, B2, Spaces)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {
  VaultValidationError,
  type RawVaultConfig,
  type VaultS3Config,
  type VaultStorageDriver,
} from './types.ts';

const VALID_SHA256_RE = /^[a-f0-9]{64}$/;
const VALID_STORAGE_KEY_RE = /^blobs\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{64}\.bin$/;

export function buildContentAddressedStorageKey(sha256: string): string {
  const lower = sha256.trim().toLowerCase();
  if (!VALID_SHA256_RE.test(lower)) {
    throw new VaultValidationError('Invalid SHA-256 content digest.', 'INVALID_DIGEST', 400);
  }
  return `blobs/${lower.slice(0, 2)}/${lower.slice(2, 4)}/${lower}.bin`;
}

export function assertValidStorageKey(storageKey: string): void {
  if (!VALID_STORAGE_KEY_RE.test(storageKey)) {
    throw new VaultValidationError('Invalid storage key reference.', 'INVALID_STORAGE_KEY', 400);
  }
}

export interface PutBlobResult {
  storageKey: string;
  storageUri: string;
  written: boolean;
}

export interface VaultStorageAdapter {
  readonly driverName: VaultStorageDriver;
  putBlobStream(input: {
    sha256: string;
    sourceFilePath: string;
    byteSize: number;
    contentType: string;
  }): Promise<PutBlobResult>;
  openBlobReadStream(storageKey: string): Promise<Readable>;
  headBlob(storageKey: string): Promise<{exists: boolean; byteSize?: number}>;
  deleteBlob(storageKey: string): Promise<boolean>;
}

/**
 * Ensures neither the target path nor any intermediate path component under rootDir is a symlink,
 * and confirms strict directory containment (`resolved.startsWith(root + path.sep)`).
 */
function assertSafeLocalPath(rootDir: string, targetPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);

  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new VaultValidationError(
      'Resolved storage path escapes vault root directory.',
      'PATH_TRAVERSAL_REJECTED',
      400
    );
  }

  const rel = path.relative(resolvedRoot, resolvedTarget);
  const parts = rel.split(path.sep).filter(Boolean);

  if (fs.existsSync(resolvedRoot)) {
    const rootStat = fs.lstatSync(resolvedRoot);
    if (rootStat.isSymbolicLink()) {
      throw new VaultValidationError(
        'Vault root directory must not be a symbolic link.',
        'SYMLINK_REJECTED',
        500
      );
    }
  }

  let cursor = resolvedRoot;
  for (const part of parts) {
    if (part === '.' || part === '..') {
      throw new VaultValidationError(
        'Illegal relative segment in storage path.',
        'PATH_TRAVERSAL_REJECTED',
        400
      );
    }
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor)) {
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) {
        throw new VaultValidationError(
          'Symbolic links are forbidden inside vault storage.',
          'SYMLINK_REJECTED',
          400
        );
      }
    }
  }

  return resolvedTarget;
}

export interface S3AdapterOptions {
  timeoutMs?: number;
  maxRetries?: number;
  multipartThresholdBytes?: number;
  multipartPartSizeBytes?: number;
}

const DEFAULT_S3_TIMEOUT_MS = 30_000;
const DEFAULT_S3_MAX_RETRIES = 3;
const DEFAULT_MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024;
const DEFAULT_MULTIPART_PART_SIZE_BYTES = 5 * 1024 * 1024;

async function computeLocalFileSha256(filePath: string): Promise<{sha256: string; byteSize: number}> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let byteSize = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      byteSize += buf.length;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({sha256: hash.digest('hex'), byteSize}));
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export class LocalFilesystemBlobAdapter implements VaultStorageAdapter {
  readonly driverName = 'local' as const;
  private readonly rootDir: string;
  private readonly tmpDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    this.tmpDir = path.join(this.rootDir, '.tmp');
    fs.mkdirSync(this.rootDir, {recursive: true, mode: 0o700});
    fs.mkdirSync(this.tmpDir, {recursive: true, mode: 0o700});
  }

  getRootDir(): string {
    return this.rootDir;
  }

  private resolveKeyPath(storageKey: string): string {
    assertValidStorageKey(storageKey);
    const full = path.resolve(this.rootDir, storageKey);
    return assertSafeLocalPath(this.rootDir, full);
  }

  async putBlobStream(input: {
    sha256: string;
    sourceFilePath: string;
    byteSize: number;
    contentType: string;
  }): Promise<PutBlobResult> {
    const expectedSha = input.sha256.trim().toLowerCase();
    const storageKey = buildContentAddressedStorageKey(expectedSha);
    const targetPath = this.resolveKeyPath(storageKey);
    const storageUri = `local://${storageKey}`;

    if (fs.existsSync(targetPath)) {
      const existing = fs.lstatSync(targetPath);
      if (existing.isSymbolicLink()) {
        throw new VaultValidationError('Symbolic link collision in vault storage.', 'SYMLINK_REJECTED', 500);
      }
      if (existing.size === input.byteSize) {
        const verified = await computeLocalFileSha256(targetPath);
        if (verified.sha256 === expectedSha) {
          return {storageKey, storageUri, written: false};
        }
        throw new VaultValidationError(
          'Existing content-addressed blob failed SHA-256 integrity verification.',
          'BLOB_INTEGRITY_MISMATCH',
          500
        );
      }
    }

    const parentDir = path.dirname(targetPath);
    await fsp.mkdir(parentDir, {recursive: true, mode: 0o700});
    assertSafeLocalPath(this.rootDir, parentDir);

    const tempPart = path.join(
      this.tmpDir,
      `${expectedSha}.${crypto.randomBytes(6).toString('hex')}.part`
    );
    try {
      const hasher = crypto.createHash('sha256');
      let writtenBytes = 0;
      const srcStream = fs.createReadStream(input.sourceFilePath);
      srcStream.on('data', (chunk) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        writtenBytes += buf.length;
        hasher.update(buf);
      });
      await pipeline(srcStream, fs.createWriteStream(tempPart, {flags: 'wx', mode: 0o600}));
      const actualSha = hasher.digest('hex');
      if (actualSha !== expectedSha || writtenBytes !== input.byteSize) {
        throw new VaultValidationError(
          'Uploaded blob failed SHA-256 or byte-size verification before commit.',
          'BLOB_INTEGRITY_MISMATCH',
          500
        );
      }
      await fsp.rename(tempPart, targetPath);
      await fsp.chmod(targetPath, 0o600).catch(() => {});
      return {storageKey, storageUri, written: true};
    } catch (err) {
      await fsp.unlink(tempPart).catch(() => {});
      throw err;
    }
  }

  async openBlobReadStream(storageKey: string): Promise<Readable> {
    const targetPath = this.resolveKeyPath(storageKey);
    const st = await fsp.lstat(targetPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new VaultValidationError('Invalid blob object on disk.', 'SYMLINK_REJECTED', 400);
    }
    return fs.createReadStream(targetPath);
  }

  async verifyBlobIntegrity(storageKey: string): Promise<{ok: boolean; expectedSha256: string; actualSha256: string; byteSize: number}> {
    const targetPath = this.resolveKeyPath(storageKey);
    const expectedSha256 = path.basename(storageKey, '.bin').toLowerCase();
    const {sha256, byteSize} = await computeLocalFileSha256(targetPath);
    return {ok: sha256 === expectedSha256, expectedSha256, actualSha256: sha256, byteSize};
  }

  async headBlob(storageKey: string): Promise<{exists: boolean; byteSize?: number}> {
    try {
      const targetPath = this.resolveKeyPath(storageKey);
      const st = await fsp.lstat(targetPath);
      if (st.isSymbolicLink() || !st.isFile()) return {exists: false};
      return {exists: true, byteSize: st.size};
    } catch {
      return {exists: false};
    }
  }

  async deleteBlob(storageKey: string): Promise<boolean> {
    try {
      const targetPath = this.resolveKeyPath(storageKey);
      const st = await fsp.lstat(targetPath);
      if (st.isSymbolicLink()) {
        throw new VaultValidationError('Refusing to unlink symbolic link.', 'SYMLINK_REJECTED', 400);
      }
      await fsp.unlink(targetPath);
      return true;
    } catch (err: any) {
      if (err?.code === 'ENOENT') return false;
      throw err;
    }
  }
}

function hmacSha256(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256HexString(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function encodeS3PathSegments(rawPath: string): string {
  return rawPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Vendor-neutral S3-compatible REST storage adapter using AWS Signature Version 4.
 * Works with AWS S3, MinIO, Cloudflare R2, DigitalOcean Spaces, Backblaze B2, and GCS Interop.
 * Supports request timeouts, bounded retries on transient 429/5xx, and multipart uploads for large blobs.
 */
export class S3CompatibleBlobAdapter implements VaultStorageAdapter {
  readonly driverName = 's3' as const;
  private readonly cfg: VaultS3Config;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly multipartThresholdBytes: number;
  private readonly multipartPartSizeBytes: number;

  constructor(cfg: VaultS3Config, options: S3AdapterOptions = {}) {
    this.cfg = cfg;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_S3_TIMEOUT_MS;
    this.maxRetries = Math.max(1, options.maxRetries ?? DEFAULT_S3_MAX_RETRIES);
    this.multipartThresholdBytes = options.multipartThresholdBytes ?? DEFAULT_MULTIPART_THRESHOLD_BYTES;
    this.multipartPartSizeBytes = options.multipartPartSizeBytes ?? DEFAULT_MULTIPART_PART_SIZE_BYTES;
  }

  private buildObjectKey(storageKey: string): string {
    assertValidStorageKey(storageKey);
    return this.cfg.prefix ? `${this.cfg.prefix}/${storageKey}` : storageKey;
  }

  private buildTargetUrl(objectKey: string, queryString = ''): {url: URL; canonicalUri: string; canonicalQueryString: string} {
    const base = new URL(this.cfg.endpoint);
    const encodedObject = encodeS3PathSegments(objectKey);
    let fullPath: string;
    if (this.cfg.forcePathStyle) {
      const basePath = base.pathname.replace(/\/+$/, '');
      fullPath = `${basePath}/${encodeURIComponent(this.cfg.bucket)}/${encodedObject}`.replace(
        /\/{2,}/g,
        '/'
      );
    } else {
      base.hostname = `${this.cfg.bucket}.${base.hostname}`;
      const basePath = base.pathname.replace(/\/+$/, '');
      fullPath = `${basePath}/${encodedObject}`.replace(/\/{2,}/g, '/');
    }
    base.pathname = fullPath;
    if (queryString) {
      base.search = queryString;
    }
    // Canonical query string sorted alphabetically per AWS SigV4 spec
    const params = Array.from(base.searchParams.entries()).sort(([a], [b]) => a.localeCompare(b));
    const canonicalQueryString = params
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    return {url: base, canonicalUri: fullPath, canonicalQueryString};
  }

  private signRequest(input: {
    method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';
    canonicalUri: string;
    canonicalQueryString?: string;
    host: string;
    payloadSha256: string;
    extraHeaders?: Record<string, string>;
  }): Record<string, string> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);

    const baseHeaders: Record<string, string> = {
      host: input.host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': input.payloadSha256,
    };
    if (input.extraHeaders) {
      for (const [k, v] of Object.entries(input.extraHeaders)) {
        baseHeaders[k.toLowerCase()] = v;
      }
    }

    const sortedKeys = Object.keys(baseHeaders).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${baseHeaders[k].trim()}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      input.method,
      input.canonicalUri,
      input.canonicalQueryString ?? '',
      canonicalHeaders,
      signedHeaders,
      input.payloadSha256,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256HexString(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.cfg.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    const authorization = `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return {
      ...baseHeaders,
      authorization,
    };
  }

  private async fetchWithRetry(
    url: URL,
    makeInit: () => RequestInit,
    idempotent = true
  ): Promise<Response> {
    const attempts = idempotent ? this.maxRetries : 1;
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await fetch(url, {...makeInit(), signal: controller.signal});
        if (isRetryableStatus(res.status) && attempt < attempts) {
          await res.body?.cancel?.().catch(() => {});
          await sleepMs(100 * Math.pow(2, attempt - 1));
          continue;
        }
        return res;
      } catch (err) {
        lastError = err;
        if (attempt < attempts) {
          await sleepMs(100 * Math.pow(2, attempt - 1));
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('S3 request failed after retries.');
  }

  async headBlob(storageKey: string): Promise<{exists: boolean; byteSize?: number}> {
    const objectKey = this.buildObjectKey(storageKey);
    const {url, canonicalUri, canonicalQueryString} = this.buildTargetUrl(objectKey);
    const res = await this.fetchWithRetry(url, () => ({
      method: 'HEAD',
      headers: this.signRequest({
        method: 'HEAD',
        canonicalUri,
        canonicalQueryString,
        host: url.host,
        payloadSha256: sha256HexString(''),
      }),
    }));
    if (res.status === 404) return {exists: false};
    if (!res.ok) {
      throw new Error(`S3 HEAD failed with status ${res.status}`);
    }
    const len = Number(res.headers.get('content-length'));
    return {
      exists: true,
      byteSize: Number.isFinite(len) ? len : undefined,
    };
  }

  private async putMultipartBlob(input: {
    objectKey: string;
    sha256: string;
    sourceFilePath: string;
    byteSize: number;
    contentType: string;
  }): Promise<void> {
    // 1. InitiateMultipartUpload
    const initTarget = this.buildTargetUrl(input.objectKey, 'uploads=');
    const initRes = await this.fetchWithRetry(initTarget.url, () => ({
      method: 'POST',
      headers: this.signRequest({
        method: 'POST',
        canonicalUri: initTarget.canonicalUri,
        canonicalQueryString: initTarget.canonicalQueryString,
        host: initTarget.url.host,
        payloadSha256: sha256HexString(''),
        extraHeaders: {
          'content-type': 'application/octet-stream',
          'x-amz-meta-sha256': input.sha256.toLowerCase(),
          'x-amz-meta-detected-mime': input.contentType,
        },
      }),
    }));
    if (!initRes.ok) {
      throw new Error(`S3 InitiateMultipartUpload failed with status ${initRes.status}`);
    }
    const initXml = await initRes.text();
    const uploadIdMatch = /<UploadId>([^<]+)<\/UploadId>/i.exec(initXml);
    const uploadId = uploadIdMatch?.[1]?.trim();
    if (!uploadId) {
      throw new Error('S3 InitiateMultipartUpload response missing UploadId.');
    }

    const parts: Array<{partNumber: number; etag: string}> = [];
    const fh = await fsp.open(input.sourceFilePath, 'r');
    try {
      let partNumber = 1;
      let offset = 0;
      while (offset < input.byteSize) {
        const len = Math.min(this.multipartPartSizeBytes, input.byteSize - offset);
        const buf = Buffer.allocUnsafe(len);
        const {bytesRead} = await fh.read(buf, 0, len, offset);
        const slice = bytesRead === len ? buf : buf.subarray(0, bytesRead);
        const partSha = crypto.createHash('sha256').update(slice).digest('hex');

        const partTarget = this.buildTargetUrl(
          input.objectKey,
          `partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`
        );
        const partRes = await this.fetchWithRetry(partTarget.url, () => ({
          method: 'PUT',
          headers: this.signRequest({
            method: 'PUT',
            canonicalUri: partTarget.canonicalUri,
            canonicalQueryString: partTarget.canonicalQueryString,
            host: partTarget.url.host,
            payloadSha256: partSha,
            extraHeaders: {'content-length': String(slice.length)},
          }),
          body: slice,
        }));
        if (!partRes.ok) {
          throw new Error(`S3 UploadPart ${partNumber} failed with status ${partRes.status}`);
        }
        const etag = partRes.headers.get('etag') || `"part-${partNumber}"`;
        parts.push({partNumber, etag});
        offset += bytesRead;
        partNumber += 1;
      }

      // 3. CompleteMultipartUpload
      const completeXml = `<CompleteMultipartUpload>${parts
        .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
        .join('')}</CompleteMultipartUpload>`;
      const completeBody = Buffer.from(completeXml, 'utf8');
      const completeSha = crypto.createHash('sha256').update(completeBody).digest('hex');
      const completeTarget = this.buildTargetUrl(
        input.objectKey,
        `uploadId=${encodeURIComponent(uploadId)}`
      );
      const completeRes = await this.fetchWithRetry(completeTarget.url, () => ({
        method: 'POST',
        headers: this.signRequest({
          method: 'POST',
          canonicalUri: completeTarget.canonicalUri,
          canonicalQueryString: completeTarget.canonicalQueryString,
          host: completeTarget.url.host,
          payloadSha256: completeSha,
          extraHeaders: {
            'content-type': 'application/xml',
            'content-length': String(completeBody.length),
          },
        }),
        body: completeBody,
      }));
      if (!completeRes.ok) {
        throw new Error(`S3 CompleteMultipartUpload failed with status ${completeRes.status}`);
      }
    } catch (err) {
      // Abort incomplete multipart upload to avoid orphan billing charges
      const abortTarget = this.buildTargetUrl(
        input.objectKey,
        `uploadId=${encodeURIComponent(uploadId)}`
      );
      await this.fetchWithRetry(abortTarget.url, () => ({
        method: 'DELETE',
        headers: this.signRequest({
          method: 'DELETE',
          canonicalUri: abortTarget.canonicalUri,
          canonicalQueryString: abortTarget.canonicalQueryString,
          host: abortTarget.url.host,
          payloadSha256: sha256HexString(''),
        }),
      })).catch(() => {});
      throw err;
    } finally {
      await fh.close();
    }
  }

  async putBlobStream(input: {
    sha256: string;
    sourceFilePath: string;
    byteSize: number;
    contentType: string;
  }): Promise<PutBlobResult> {
    const storageKey = buildContentAddressedStorageKey(input.sha256);
    const objectKey = this.buildObjectKey(storageKey);
    const storageUri = `s3://${this.cfg.bucket}/${objectKey}`;

    const existing = await this.headBlob(storageKey);
    if (existing.exists && existing.byteSize === input.byteSize) {
      return {storageKey, storageUri, written: false};
    }

    if (input.byteSize > this.multipartThresholdBytes) {
      await this.putMultipartBlob({
        objectKey,
        sha256: input.sha256,
        sourceFilePath: input.sourceFilePath,
        byteSize: input.byteSize,
        contentType: input.contentType,
      });
      return {storageKey, storageUri, written: true};
    }

    const {url, canonicalUri, canonicalQueryString} = this.buildTargetUrl(objectKey);
    const res = await this.fetchWithRetry(
      url,
      () => ({
        method: 'PUT',
        headers: this.signRequest({
          method: 'PUT',
          canonicalUri,
          canonicalQueryString,
          host: url.host,
          payloadSha256: input.sha256.toLowerCase(),
          extraHeaders: {
            'content-type': 'application/octet-stream',
            'content-length': String(input.byteSize),
            'x-amz-meta-sha256': input.sha256.toLowerCase(),
            'x-amz-meta-detected-mime': input.contentType,
          },
        }),
        body: fs.createReadStream(input.sourceFilePath) as any,
        duplex: 'half',
      } as RequestInit),
      true
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`S3 PUT failed with status ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`);
    }

    return {storageKey, storageUri, written: true};
  }

  async openBlobReadStream(storageKey: string): Promise<Readable> {
    const objectKey = this.buildObjectKey(storageKey);
    const {url, canonicalUri, canonicalQueryString} = this.buildTargetUrl(objectKey);
    const res = await this.fetchWithRetry(url, () => ({
      method: 'GET',
      headers: this.signRequest({
        method: 'GET',
        canonicalUri,
        canonicalQueryString,
        host: url.host,
        payloadSha256: sha256HexString(''),
      }),
    }));
    if (res.status === 404) {
      throw new VaultValidationError('Requested blob object was not found in storage.', 'BLOB_NOT_FOUND', 404);
    }
    if (!res.ok || !res.body) {
      throw new Error(`S3 GET failed with status ${res.status}`);
    }
    return Readable.fromWeb(res.body as any);
  }

  async deleteBlob(storageKey: string): Promise<boolean> {
    const objectKey = this.buildObjectKey(storageKey);
    const {url, canonicalUri, canonicalQueryString} = this.buildTargetUrl(objectKey);
    const res = await this.fetchWithRetry(url, () => ({
      method: 'DELETE',
      headers: this.signRequest({
        method: 'DELETE',
        canonicalUri,
        canonicalQueryString,
        host: url.host,
        payloadSha256: sha256HexString(''),
      }),
    }));
    if (res.status === 404) return false;
    if (!res.ok && res.status !== 204) {
      throw new Error(`S3 DELETE failed with status ${res.status}`);
    }
    return true;
  }
}

export function createVaultStorageAdapter(config: RawVaultConfig): VaultStorageAdapter {
  if (config.storageDriver === 's3') {
    if (!config.s3) {
      throw new VaultValidationError(
        'S3 storage driver configured, but ORIGINZERO_VAULT_S3_* credentials/endpoint are incomplete.',
        'VAULT_STORAGE_MISCONFIGURED',
        500
      );
    }
    return new S3CompatibleBlobAdapter(config.s3);
  }
  return new LocalFilesystemBlobAdapter(config.localRootDir);
}
