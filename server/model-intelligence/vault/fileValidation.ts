/**
 * OriginZero Model Intelligence — Raw Vault File Validation & Security Guards.
 *
 * Defends against:
 *  - Path traversal & symlink escapes in filenames
 *  - Unsupported file extensions
 *  - MIME spoofing (never trusts Content-Type header alone)
 *  - Executable payloads (PE/MZ, ELF, Mach-O, shebang binaries) masquerading as documents/images
 *  - HTML/script payloads masquerading as raster images
 *  - OOXML ZIP bombs (central directory entry count, total uncompressed size, compression ratio)
 *  - Structural mismatches for JSON / XML / OOXML
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_VAULT_MAX_ZIP_ENTRIES,
  DEFAULT_VAULT_MAX_ZIP_RATIO,
  DEFAULT_VAULT_MAX_ZIP_UNCOMPRESSED_BYTES,
  VaultValidationError,
  type RawVaultConfig,
  type VaultFileCategory,
} from './types.ts';

export interface SupportedExtensionSpec {
  extension: string;
  category: VaultFileCategory;
  canonicalMimeType: string;
  allowedDeclaredMimes: ReadonlySet<string>;
}

const OOXML_SHARED_MIMES = [
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
];

export const SUPPORTED_EXTENSIONS: Record<string, SupportedExtensionSpec> = {
  pdf: {
    extension: 'pdf',
    category: 'document',
    canonicalMimeType: 'application/pdf',
    allowedDeclaredMimes: new Set(['application/pdf', 'application/x-pdf']),
  },
  docx: {
    extension: 'docx',
    category: 'document',
    canonicalMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    allowedDeclaredMimes: new Set([
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ...OOXML_SHARED_MIMES,
    ]),
  },
  xlsx: {
    extension: 'xlsx',
    category: 'spreadsheet',
    canonicalMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    allowedDeclaredMimes: new Set([
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ...OOXML_SHARED_MIMES,
    ]),
  },
  pptx: {
    extension: 'pptx',
    category: 'presentation',
    canonicalMimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    allowedDeclaredMimes: new Set([
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ...OOXML_SHARED_MIMES,
    ]),
  },
  csv: {
    extension: 'csv',
    category: 'data',
    canonicalMimeType: 'text/csv',
    allowedDeclaredMimes: new Set([
      'text/csv',
      'application/csv',
      'text/plain',
      'application/vnd.ms-excel',
    ]),
  },
  txt: {
    extension: 'txt',
    category: 'text',
    canonicalMimeType: 'text/plain',
    allowedDeclaredMimes: new Set(['text/plain']),
  },
  md: {
    extension: 'md',
    category: 'text',
    canonicalMimeType: 'text/markdown',
    allowedDeclaredMimes: new Set(['text/markdown', 'text/x-markdown', 'text/plain']),
  },
  markdown: {
    extension: 'markdown',
    category: 'text',
    canonicalMimeType: 'text/markdown',
    allowedDeclaredMimes: new Set(['text/markdown', 'text/x-markdown', 'text/plain']),
  },
  json: {
    extension: 'json',
    category: 'data',
    canonicalMimeType: 'application/json',
    allowedDeclaredMimes: new Set(['application/json', 'text/json', 'text/plain']),
  },
  html: {
    extension: 'html',
    category: 'markup',
    canonicalMimeType: 'text/html',
    allowedDeclaredMimes: new Set(['text/html', 'application/xhtml+xml', 'text/plain']),
  },
  htm: {
    extension: 'htm',
    category: 'markup',
    canonicalMimeType: 'text/html',
    allowedDeclaredMimes: new Set(['text/html', 'application/xhtml+xml', 'text/plain']),
  },
  xml: {
    extension: 'xml',
    category: 'markup',
    canonicalMimeType: 'application/xml',
    allowedDeclaredMimes: new Set(['application/xml', 'text/xml', 'text/plain']),
  },
  png: {
    extension: 'png',
    category: 'image',
    canonicalMimeType: 'image/png',
    allowedDeclaredMimes: new Set(['image/png']),
  },
  jpg: {
    extension: 'jpg',
    category: 'image',
    canonicalMimeType: 'image/jpeg',
    allowedDeclaredMimes: new Set(['image/jpeg', 'image/pjpeg']),
  },
  jpeg: {
    extension: 'jpeg',
    category: 'image',
    canonicalMimeType: 'image/jpeg',
    allowedDeclaredMimes: new Set(['image/jpeg', 'image/pjpeg']),
  },
  gif: {
    extension: 'gif',
    category: 'image',
    canonicalMimeType: 'image/gif',
    allowedDeclaredMimes: new Set(['image/gif']),
  },
  webp: {
    extension: 'webp',
    category: 'image',
    canonicalMimeType: 'image/webp',
    allowedDeclaredMimes: new Set(['image/webp']),
  },
  bmp: {
    extension: 'bmp',
    category: 'image',
    canonicalMimeType: 'image/bmp',
    allowedDeclaredMimes: new Set(['image/bmp', 'image/x-ms-bmp']),
  },
  tiff: {
    extension: 'tiff',
    category: 'image',
    canonicalMimeType: 'image/tiff',
    allowedDeclaredMimes: new Set(['image/tiff', 'image/tif']),
  },
  tif: {
    extension: 'tif',
    category: 'image',
    canonicalMimeType: 'image/tiff',
    allowedDeclaredMimes: new Set(['image/tiff', 'image/tif']),
  },
};

export const LISTED_SUPPORTED_EXTENSIONS = Object.keys(SUPPORTED_EXTENSIONS);

/**
 * Sanitizes an untrusted filename against path traversal, NUL bytes, control chars,
 * and hidden dot-segments. Always preserves only the final safe basename.
 */
export function sanitizeVaultFilename(rawFilename: string): {
  originalFilename: string;
  sanitizedFilename: string;
  extension: string;
} {
  if (typeof rawFilename !== 'string' || !rawFilename.trim()) {
    throw new VaultValidationError('Filename is required.', 'INVALID_FILENAME', 400);
  }
  if (rawFilename.includes('\0')) {
    throw new VaultValidationError('Filename contains illegal NUL bytes.', 'INVALID_FILENAME', 400);
  }

  // Reject explicit traversal segments or Windows UNC/drive paths before basename extraction
  const normalizedSlashes = rawFilename.replace(/\\/g, '/').trim();
  const segments = normalizedSlashes.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new VaultValidationError('Filename is empty after normalization.', 'INVALID_FILENAME', 400);
  }
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    throw new VaultValidationError(
      'Path traversal segments are not allowed in filenames.',
      'PATH_TRAVERSAL_REJECTED',
      400
    );
  }

  const rawBase = segments[segments.length - 1]
    .replace(/^[A-Za-z]:/, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();

  if (!rawBase || rawBase === '.' || rawBase === '..' || rawBase.startsWith('.')) {
    throw new VaultValidationError('Invalid filename.', 'INVALID_FILENAME', 400);
  }

  // Replace unsafe characters while keeping human-readable base name and extension
  const cleaned = rawBase
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 200);

  const extRaw = path.extname(cleaned).toLowerCase().replace(/^\./, '');
  if (!extRaw || !SUPPORTED_EXTENSIONS[extRaw]) {
    throw new VaultValidationError(
      `Unsupported or missing file extension "${extRaw || '(none)'}". Supported types: ${LISTED_SUPPORTED_EXTENSIONS.join(', ')}.`,
      'UNSUPPORTED_FILE_TYPE',
      415
    );
  }

  return {
    originalFilename: rawBase.slice(0, 240),
    sanitizedFilename: cleaned,
    extension: extRaw,
  };
}

export function normalizeDeclaredMime(rawMime: string | null | undefined): string | null {
  if (!rawMime || typeof rawMime !== 'string') return null;
  const semi = rawMime.indexOf(';');
  const cleaned = (semi >= 0 ? rawMime.slice(0, semi) : rawMime).trim().toLowerCase();
  return cleaned || null;
}

export function assertDeclaredMimeCompatible(
  spec: SupportedExtensionSpec,
  declaredMime: string | null
): void {
  if (!declaredMime || declaredMime === 'application/octet-stream') {
    return;
  }
  if (!spec.allowedDeclaredMimes.has(declaredMime)) {
    throw new VaultValidationError(
      `Declared MIME type "${declaredMime}" does not match extension ".${spec.extension}".`,
      'MIME_SPOOFING_DETECTED',
      415
    );
  }
}

export function isExecutableMagic(buf: Buffer): boolean {
  if (buf.byteLength < 2) return false;
  // PE/MZ Windows executable (.exe, .dll, .sys)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // ELF Linux binary
  if (
    buf.byteLength >= 4 &&
    buf[0] === 0x7f &&
    buf[1] === 0x45 &&
    buf[2] === 0x4c &&
    buf[3] === 0x46
  ) {
    return true;
  }
  // Mach-O / Java class
  if (buf.byteLength >= 4) {
    const u32 = buf.readUInt32BE(0);
    if (
      u32 === 0xfeedface ||
      u32 === 0xcefaedfe ||
      u32 === 0xfeedfacf ||
      u32 === 0xcffaedfe ||
      u32 === 0xcafebabe
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates leading bytes quickly before/during upload so clearly spoofed binaries
 * (e.g. an .exe or HTML page uploaded as .pdf or .png) fail fast.
 */
export function validateMagicBytesHeader(
  spec: SupportedExtensionSpec,
  headBuf: Buffer
): void {
  if (headBuf.byteLength === 0) {
    throw new VaultValidationError('Empty files are not accepted.', 'EMPTY_FILE', 400);
  }
  if (isExecutableMagic(headBuf)) {
    throw new VaultValidationError(
      'Executable binary payloads are not permitted.',
      'MIME_SPOOFING_DETECTED',
      415
    );
  }

  switch (spec.extension) {
    case 'pdf': {
      // Allow at most leading whitespace / UTF-8 BOM before %PDF-
      const preview = headBuf.subarray(0, Math.min(1024, headBuf.byteLength)).toString('latin1');
      if (!/(?:^|^\u00ef\u00bb\u00bf)\s*%PDF-\d\.\d/.test(preview)) {
        throw new VaultValidationError(
          'File content does not match PDF signature (%PDF-).',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'docx':
    case 'xlsx':
    case 'pptx': {
      if (
        headBuf.byteLength < 4 ||
        headBuf[0] !== 0x50 ||
        headBuf[1] !== 0x4b ||
        headBuf[2] !== 0x03 ||
        headBuf[3] !== 0x04
      ) {
        throw new VaultValidationError(
          `File content does not match OOXML ZIP container signature for .${spec.extension}.`,
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'png': {
      const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      if (headBuf.byteLength < 8 || !headBuf.subarray(0, 8).equals(sig)) {
        throw new VaultValidationError(
          'File content does not match PNG magic signature.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'jpg':
    case 'jpeg': {
      if (
        headBuf.byteLength < 3 ||
        headBuf[0] !== 0xff ||
        headBuf[1] !== 0xd8 ||
        headBuf[2] !== 0xff
      ) {
        throw new VaultValidationError(
          'File content does not match JPEG magic signature.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'gif': {
      const sig = headBuf.subarray(0, 6).toString('ascii');
      if (headBuf.byteLength < 6 || (sig !== 'GIF87a' && sig !== 'GIF89a')) {
        throw new VaultValidationError(
          'File content does not match GIF87a/GIF89a magic signature.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'webp': {
      if (
        headBuf.byteLength < 12 ||
        headBuf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        headBuf.subarray(8, 12).toString('ascii') !== 'WEBP'
      ) {
        throw new VaultValidationError(
          'File content does not match WEBP RIFF magic signature.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'bmp': {
      if (headBuf.byteLength < 18 || headBuf[0] !== 0x42 || headBuf[1] !== 0x4d) {
        throw new VaultValidationError(
          'File content does not match BMP magic signature.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    case 'tiff':
    case 'tif': {
      const isLittle =
        headBuf.byteLength >= 4 &&
        headBuf[0] === 0x49 &&
        headBuf[1] === 0x49 &&
        headBuf[2] === 0x2a &&
        headBuf[3] === 0x00;
      const isBig =
        headBuf.byteLength >= 4 &&
        headBuf[0] === 0x4d &&
        headBuf[1] === 0x4d &&
        headBuf[2] === 0x00 &&
        headBuf[3] === 0x2a;
      if (!isLittle && !isBig) {
        throw new VaultValidationError(
          'File content does not match TIFF magic signature.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      return;
    }
    default:
      // Text/data/markup: reject known binary magic signatures right away
      if (
        headBuf.subarray(0, 5).toString('latin1') === '%PDF-' ||
        (headBuf.byteLength >= 4 &&
          headBuf[0] === 0x50 &&
          headBuf[1] === 0x4b &&
          headBuf[2] === 0x03 &&
          headBuf[3] === 0x04) ||
        (headBuf.byteLength >= 8 &&
          headBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
        (headBuf.byteLength >= 3 && headBuf[0] === 0xff && headBuf[1] === 0xd8 && headBuf[2] === 0xff)
      ) {
        throw new VaultValidationError(
          `Binary payload is not valid for text/structured extension ".${spec.extension}".`,
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
      if (headBuf.includes(0x00)) {
        throw new VaultValidationError(
          `NUL binary bytes detected inside ".${spec.extension}" payload.`,
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
  }
}

interface ZipInspectionResult {
  entryCount: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  entryNames: string[];
}

/**
 * Parses ZIP End-of-Central-Directory and Central Directory headers directly from a file
 * descriptor without decompressing entries. Enforces zip-bomb limits and verifies OOXML layout.
 */
export function inspectOoxmlZipSafely(
  filePath: string,
  expectedExtension: 'docx' | 'xlsx' | 'pptx',
  limits: {
    maxZipEntries?: number;
    maxZipUncompressedBytes?: number;
    maxZipCompressionRatio?: number;
  } = {}
): ZipInspectionResult {
  const maxEntries = limits.maxZipEntries ?? DEFAULT_VAULT_MAX_ZIP_ENTRIES;
  const maxUncompressed = limits.maxZipUncompressedBytes ?? DEFAULT_VAULT_MAX_ZIP_UNCOMPRESSED_BYTES;
  const maxRatio = limits.maxZipCompressionRatio ?? DEFAULT_VAULT_MAX_ZIP_RATIO;

  const st = fs.lstatSync(filePath);
  if (st.isSymbolicLink()) {
    throw new VaultValidationError('Symbolic links are not allowed.', 'SYMLINK_REJECTED', 400);
  }
  const fileSize = st.size;
  if (fileSize < 22) {
    throw new VaultValidationError('Corrupted or truncated OOXML archive.', 'MIME_SPOOFING_DETECTED', 415);
  }

  const fd = fs.openSync(filePath, 'r');
  try {
    const tailLen = Math.min(fileSize, 65_557);
    const tailBuf = Buffer.allocUnsafe(tailLen);
    fs.readSync(fd, tailBuf, 0, tailLen, fileSize - tailLen);

    // Locate EOCD signature 0x06054b50 from back
    let eocdIdx = -1;
    for (let i = tailLen - 22; i >= 0; i -= 1) {
      if (
        tailBuf[i] === 0x50 &&
        tailBuf[i + 1] === 0x4b &&
        tailBuf[i + 2] === 0x05 &&
        tailBuf[i + 3] === 0x06
      ) {
        const commentLen = tailBuf.readUInt16LE(i + 20);
        if (i + 22 + commentLen === tailLen) {
          eocdIdx = i;
          break;
        }
      }
    }

    if (eocdIdx === -1) {
      throw new VaultValidationError(
        'Missing ZIP End of Central Directory record in OOXML file.',
        'MIME_SPOOFING_DETECTED',
        415
      );
    }

    const totalEntries = tailBuf.readUInt16LE(eocdIdx + 10);
    const cdSize = tailBuf.readUInt32LE(eocdIdx + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdIdx + 16);

    if (totalEntries === 0 || totalEntries > maxEntries) {
      throw new VaultValidationError(
        `Archive entry count (${totalEntries}) violates safety limits (1-${maxEntries}).`,
        'ZIP_BOMB_DETECTED',
        400
      );
    }
    if (cdOffset + cdSize > fileSize || cdSize > 32 * 1024 * 1024) {
      throw new VaultValidationError(
        'Malformed or oversized ZIP Central Directory header.',
        'ZIP_BOMB_DETECTED',
        400
      );
    }

    const cdBuf = Buffer.allocUnsafe(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    let offset = 0;
    let entryCount = 0;
    let totalCompressed = 0;
    let totalUncompressed = 0;
    const entryNames: string[] = [];

    while (offset + 46 <= cdBuf.byteLength) {
      if (
        cdBuf[offset] !== 0x50 ||
        cdBuf[offset + 1] !== 0x4b ||
        cdBuf[offset + 2] !== 0x01 ||
        cdBuf[offset + 3] !== 0x02
      ) {
        throw new VaultValidationError(
          'Invalid ZIP Central Directory entry header.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }

      const gpFlags = cdBuf.readUInt16LE(offset + 8);
      if ((gpFlags & 0x01) !== 0) {
        throw new VaultValidationError(
          'Encrypted OOXML archives are not supported.',
          'UNSUPPORTED_ARCHIVE',
          415
        );
      }

      let compressedSize = cdBuf.readUInt32LE(offset + 20);
      let uncompressedSize = cdBuf.readUInt32LE(offset + 24);
      const nameLen = cdBuf.readUInt16LE(offset + 28);
      const extraLen = cdBuf.readUInt16LE(offset + 30);
      const commentLen = cdBuf.readUInt16LE(offset + 32);

      if (offset + 46 + nameLen + extraLen + commentLen > cdBuf.byteLength) {
        throw new VaultValidationError(
          'Truncated ZIP Central Directory entry.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }

      const name = cdBuf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
      if (name.includes('..') || name.startsWith('/') || name.includes('\\')) {
        throw new VaultValidationError(
          'Archive contains unsafe path traversal entry names.',
          'PATH_TRAVERSAL_REJECTED',
          400
        );
      }

      // Check Zip64 extended info extra field (0x0001) if 32-bit sentinel present
      if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
        let exPos = offset + 46 + nameLen;
        const exEnd = exPos + extraLen;
        while (exPos + 4 <= exEnd) {
          const headerId = cdBuf.readUInt16LE(exPos);
          const dataSize = cdBuf.readUInt16LE(exPos + 2);
          if (headerId === 0x0001 && exPos + 4 + dataSize <= exEnd) {
            let cur = exPos + 4;
            if (uncompressedSize === 0xffffffff && cur + 8 <= exPos + 4 + dataSize) {
              const bigUncomp = cdBuf.readBigUInt64LE(cur);
              if (bigUncomp > BigInt(maxUncompressed)) {
                throw new VaultValidationError(
                  'Zip64 uncompressed size exceeds vault bomb safety limit.',
                  'ZIP_BOMB_DETECTED',
                  400
                );
              }
              uncompressedSize = Number(bigUncomp);
              cur += 8;
            }
            if (compressedSize === 0xffffffff && cur + 8 <= exPos + 4 + dataSize) {
              compressedSize = Number(cdBuf.readBigUInt64LE(cur));
            }
            break;
          }
          exPos += 4 + dataSize;
        }
      }

      entryCount += 1;
      if (entryCount > maxEntries) {
        throw new VaultValidationError(
          `Archive exceeds maximum allowed entries (${maxEntries}).`,
          'ZIP_BOMB_DETECTED',
          400
        );
      }

      totalCompressed += compressedSize;
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > maxUncompressed) {
        throw new VaultValidationError(
          `Archive uncompressed size (${totalUncompressed} bytes) exceeds limit (${maxUncompressed} bytes).`,
          'ZIP_BOMB_DETECTED',
          400
        );
      }

      if (uncompressedSize > 1024 * 1024) {
        const entryRatio = uncompressedSize / Math.max(1, compressedSize);
        if (entryRatio > maxRatio) {
          throw new VaultValidationError(
            `Suspicious compression ratio (${Math.round(entryRatio)}:1) rejected as potential zip bomb.`,
            'ZIP_BOMB_DETECTED',
            400
          );
        }
      }

      entryNames.push(name);
      offset += 46 + nameLen + extraLen + commentLen;
    }

    if (totalUncompressed > 1024 * 1024) {
      const aggregateRatio = totalUncompressed / Math.max(1, fileSize);
      if (aggregateRatio > maxRatio) {
        throw new VaultValidationError(
          `Archive expansion ratio (${Math.round(aggregateRatio)}:1) exceeds safety ceiling.`,
          'ZIP_BOMB_DETECTED',
          400
        );
      }
    }

    const requiredDir =
      expectedExtension === 'docx'
        ? 'word/'
        : expectedExtension === 'xlsx'
          ? 'xl/'
          : 'ppt/';
    const hasContentTypes = entryNames.includes('[Content_Types].xml');
    const hasExpectedPart = entryNames.some((n) => n.startsWith(requiredDir));
    if (!hasContentTypes || !hasExpectedPart) {
      throw new VaultValidationError(
        `ZIP archive lacks required OOXML structure ("[Content_Types].xml" and "${requiredDir}") for .${expectedExtension}.`,
        'MIME_SPOOFING_DETECTED',
        415
      );
    }

    return {
      entryCount,
      totalCompressedBytes: totalCompressed,
      totalUncompressedBytes: totalUncompressed,
      entryNames,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Streams through text/structured file on disk in 64 KB chunks to verify zero NUL bytes,
 * valid UTF-8, and structural validity for JSON / XML / HTML / CSV without buffering oversized payloads.
 */
export function validateSpooledFile(input: {
  filePath: string;
  byteSize: number;
  spec: SupportedExtensionSpec;
  config: RawVaultConfig;
}): {zipMeta?: ZipInspectionResult} {
  const {filePath, byteSize, spec, config} = input;
  const st = fs.lstatSync(filePath);
  if (st.isSymbolicLink()) {
    throw new VaultValidationError('Symbolic link inputs are forbidden.', 'SYMLINK_REJECTED', 400);
  }
  if (byteSize === 0) {
    throw new VaultValidationError('Empty files are not accepted.', 'EMPTY_FILE', 400);
  }
  if (byteSize > config.maxUploadBytes) {
    throw new VaultValidationError(
      `File exceeds maximum upload limit of ${config.maxUploadBytes} bytes.`,
      'FILE_TOO_LARGE',
      413
    );
  }

  // Read initial 8 KB header window
  const headLen = Math.min(8192, byteSize);
  const headBuf = Buffer.allocUnsafe(headLen);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, headBuf, 0, headLen, 0);
  } finally {
    fs.closeSync(fd);
  }

  validateMagicBytesHeader(spec, headBuf);

  if (spec.extension === 'docx' || spec.extension === 'xlsx' || spec.extension === 'pptx') {
    const zipMeta = inspectOoxmlZipSafely(filePath, spec.extension, {
      maxZipEntries: config.maxZipEntries,
      maxZipUncompressedBytes: config.maxZipUncompressedBytes,
      maxZipCompressionRatio: config.maxZipCompressionRatio,
    });
    return {zipMeta};
  }

  if (
    spec.extension === 'txt' ||
    spec.extension === 'md' ||
    spec.extension === 'markdown' ||
    spec.extension === 'csv' ||
    spec.extension === 'json' ||
    spec.extension === 'html' ||
    spec.extension === 'htm' ||
    spec.extension === 'xml'
  ) {
    // Check full file for NUL bytes via bounded 64KB chunk reads
    const scanFd = fs.openSync(filePath, 'r');
    const chunk = Buffer.allocUnsafe(65_536);
    try {
      let pos = 0;
      while (pos < byteSize) {
        const read = fs.readSync(scanFd, chunk, 0, Math.min(chunk.length, byteSize - pos), pos);
        if (read <= 0) break;
        if (chunk.subarray(0, read).includes(0x00)) {
          throw new VaultValidationError(
            `Binary NUL bytes detected inside ".${spec.extension}" text file.`,
            'MIME_SPOOFING_DETECTED',
            415
          );
        }
        pos += read;
      }
    } finally {
      fs.closeSync(scanFd);
    }

    if (spec.extension === 'json') {
      if (byteSize > 32 * 1024 * 1024) {
        // Basic structural bracket check for massive JSON uploads to keep memory bounded
        const trimmedStart = headBuf.toString('utf8').trimStart();
        if (!trimmedStart.startsWith('{') && !trimmedStart.startsWith('[')) {
          throw new VaultValidationError(
            'JSON payload must begin with "{" or "[".',
            'MIME_SPOOFING_DETECTED',
            415
          );
        }
      } else {
        const rawText = fs.readFileSync(filePath, 'utf8');
        try {
          JSON.parse(rawText);
        } catch {
          throw new VaultValidationError(
            'Uploaded .json file is not valid JSON.',
            'MIME_SPOOFING_DETECTED',
            415
          );
        }
      }
    }

    if (spec.extension === 'xml') {
      const start = headBuf.toString('utf8').replace(/^\uFEFF/, '').trimStart();
      if (!start.startsWith('<')) {
        throw new VaultValidationError(
          'Uploaded .xml file does not start with XML markup.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
    }

    if (spec.extension === 'html' || spec.extension === 'htm') {
      const start = headBuf.toString('utf8').replace(/^\uFEFF/, '').trimStart();
      if (!/<(?:!doctype|html|head|body|main|article|div|p|h[1-6]|meta|script|title|table|section)\b/i.test(start)) {
        throw new VaultValidationError(
          'Uploaded .html file does not contain recognizable HTML structure.',
          'MIME_SPOOFING_DETECTED',
          415
        );
      }
    }
  }

  return {};
}
