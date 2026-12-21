/**
 * OriginZero Model Intelligence — Raw Vault Comprehensive Test & Benchmark Suite.
 *
 * Covers all 20 required correctness, security, versioning, deduplication, S3,
 * tenant/project isolation, migration, and non-interference scenarios plus real
 * measured throughput and memory-overhead benchmarks.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {getDatabase} from '../server/db/index.ts';
import type {PersistentDatabase} from '../server/db/persistentDb.ts';
import {getDefaultPostgresMigrations} from '../server/db/postgresMigrations.ts';
import {S3CompatibleBlobAdapter} from '../server/model-intelligence/vault/storageAdapter.ts';
import {loadRawVaultConfig, type RawVaultConfig} from '../server/model-intelligence/vault/types.ts';
import {
  applySqliteVaultSchema,
  rollbackSqliteVaultSchema,
} from '../server/model-intelligence/vault/vaultStore.ts';

function buildMinimalZip(
  entries: Array<{
    name: string;
    data: Buffer;
    forgedUncompressedSize?: number;
    forgedCompressedSize?: number;
  }>
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const compSize = entry.forgedCompressedSize ?? data.byteLength;
    const uncompSize = entry.forgedUncompressedSize ?? data.byteLength;

    const lfh = Buffer.alloc(30 + nameBuf.byteLength);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0, 6); // flags
    lfh.writeUInt16LE(0, 8); // store (method 0)
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(0, 14); // crc32 (0 fine for structure inspection)
    lfh.writeUInt32LE(data.byteLength, 18);
    lfh.writeUInt32LE(data.byteLength, 22);
    lfh.writeUInt16LE(nameBuf.byteLength, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    localParts.push(lfh, data);

    const cdh = Buffer.alloc(46 + nameBuf.byteLength);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(compSize, 20);
    cdh.writeUInt32LE(uncompSize, 24);
    cdh.writeUInt16LE(nameBuf.byteLength, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);
    cdParts.push(cdh);

    offset += lfh.byteLength + data.byteLength;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function makeSampleOoxml(ext: 'docx' | 'xlsx' | 'pptx', extraSuffix = 'v1'): Buffer {
  const partName =
    ext === 'docx'
      ? 'word/document.xml'
      : ext === 'xlsx'
        ? 'xl/workbook.xml'
        : 'ppt/presentation.xml';
  return buildMinimalZip([
    {
      name: '[Content_Types].xml',
      data: Buffer.from('<?xml version="1.0"?><Types></Types>', 'utf8'),
    },
    {
      name: partName,
      data: Buffer.from(`<?xml version="1.0"?><root rev="${extraSuffix}"/>`, 'utf8'),
    },
  ]);
}

async function createOrgAndProjects(suffix: string, projectNames: string[]) {
  const db = getDatabase() as unknown as PersistentDatabase;
  const userId = `usr_${suffix}`;
  const orgId = `org_${suffix}`;
  db.createUser({
    id: userId,
    email: `vault-${suffix}@example.com`,
    name: `Vault Owner ${suffix}`,
    passwordHash: 'test-hash-not-used',
    emailVerified: true,
  });
  db.createOrganizationWithOwner({
    orgId,
    name: `Vault Org ${suffix}`,
    slug: `vault-org-${suffix}`,
    ownerUserId: userId,
  });
  const projects = projectNames.map((name, idx) =>
    db.createProject({
      projectId: `proj_${suffix}_${idx + 1}`,
      orgId,
      name,
      environment: idx === 0 ? 'production' : 'development',
      createdByUserId: userId,
    })
  );
  return {orgId, userId, projects};
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function createVaultTestApp(vaultOverrides: Partial<RawVaultConfig> = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-raw-vault-test-'));
  const vaultRoot = path.join(tempRoot, 'vault');
  const spoolDir = path.join(vaultRoot, '.spool');

  const baseVault = loadRawVaultConfig({
    ORIGINZERO_VAULT_LOCAL_DIR: vaultRoot,
    ORIGINZERO_VAULT_SPOOL_DIR: spoolDir,
    ORIGINZERO_VAULT_MAX_UPLOAD_BYTES: String(25 * 1024 * 1024),
  });
  const rawVaultConfig: RawVaultConfig = {
    ...baseVault,
    ...vaultOverrides,
  };

  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'test',
      ORIGINZERO_LIVE_ENABLED: 'false',
      ORIGINZERO_SESSION_SECRET: 'vault-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'vault-test-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );

  const created = await createOriginZeroApp({
    config: cfg,
    rawVaultConfig,
    allowLoopbackForTests: true,
    skipVite: true,
    enableRegistryScheduler: false,
    enableTemporalScheduler: false,
  });

  const server = http.createServer(created.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as {port: number}).port;
  const apiBase = `http://127.0.0.1:${port}`;

  const keyA = created.authRegistry.issueTenantApiKey('Vault Tenant A');
  const keyB = created.authRegistry.issueTenantApiKey('Vault Tenant B');

  return {
    ...created,
    tempRoot,
    vaultRoot,
    apiBase,
    keyA,
    keyB,
    cleanup: async () => {
      try {
        await created.temporalScheduler.stop();
        created.registry.scheduler.stop();
      } catch {}
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tempRoot, {recursive: true, force: true});
    },
  };
}

async function uploadMultipart(
  apiBase: string,
  token: string,
  opts: {
    filename: string;
    bytes: Buffer;
    mimeType?: string;
    fields?: Record<string, string>;
    fieldsAfterFile?: boolean;
  }
) {
  const form = new FormData();
  if (!opts.fieldsAfterFile && opts.fields) {
    for (const [k, v] of Object.entries(opts.fields)) {
      form.append(k, v);
    }
  }
  const blob = new Blob([new Uint8Array(opts.bytes)], {
    type: opts.mimeType ?? 'application/octet-stream',
  });
  form.append('file', blob, opts.filename);
  if (opts.fieldsAfterFile && opts.fields) {
    for (const [k, v] of Object.entries(opts.fields)) {
      form.append(k, v);
    }
  }

  const res = await fetch(`${apiBase}/api/model-intelligence/vault/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: form,
  });
  const json = await res.json().catch(() => null);
  return {status: res.status, json};
}

test('Raw Vault Scenarios 1-9: supports PDF, DOCX, XLSX, PPTX, CSV, TXT, MD, JSON, HTML, XML, and safe raster images with verbatim byte roundtrip', async () => {
  const app = await createVaultTestApp();
  try {
    const validCases: Array<{
      filename: string;
      mime: string;
      bytes: Buffer;
      expectedExt: string;
    }> = [
      {
        filename: 'annual-report.pdf',
        mime: 'application/pdf',
        bytes: Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1'),
        expectedExt: 'pdf',
      },
      {
        filename: 'handbook.docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        bytes: makeSampleOoxml('docx'),
        expectedExt: 'docx',
      },
      {
        filename: 'ledger.xlsx',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        bytes: makeSampleOoxml('xlsx'),
        expectedExt: 'xlsx',
      },
      {
        filename: 'board-deck.pptx',
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        bytes: makeSampleOoxml('pptx'),
        expectedExt: 'pptx',
      },
      {
        filename: 'customers.csv',
        mime: 'text/csv',
        bytes: Buffer.from('id,company,plan\n1,Acme,enterprise\n2,Beta,growth\n', 'utf8'),
        expectedExt: 'csv',
      },
      {
        filename: 'notes.txt',
        mime: 'text/plain',
        bytes: Buffer.from('OriginZero Raw Vault test line\r\nexact bytes preserved.\r\n', 'utf8'),
        expectedExt: 'txt',
      },
      {
        filename: 'architecture.md',
        mime: 'text/markdown',
        bytes: Buffer.from('# Architecture\n\n- Phase 1: Raw Vault\n', 'utf8'),
        expectedExt: 'md',
      },
      {
        filename: 'config.json',
        mime: 'application/json',
        bytes: Buffer.from('{\n  "version": 1,\n  "flags": [true, false]\n}\n', 'utf8'),
        expectedExt: 'json',
      },
      {
        filename: 'policy.html',
        mime: 'text/html',
        bytes: Buffer.from('<!doctype html><html><body><h1>Policy</h1></body></html>', 'utf8'),
        expectedExt: 'html',
      },
      {
        filename: 'feed.xml',
        mime: 'application/xml',
        bytes: Buffer.from('<?xml version="1.0" encoding="UTF-8"?><items><item id="1"/></items>', 'utf8'),
        expectedExt: 'xml',
      },
      {
        filename: 'diagram.png',
        mime: 'image/png',
        bytes: Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          Buffer.from('PNG_IHDR_SIMULATED_BYTES'),
        ]),
        expectedExt: 'png',
      },
      {
        filename: 'photo.jpg',
        mime: 'image/jpeg',
        bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]),
        expectedExt: 'jpg',
      },
      {
        filename: 'chart.gif',
        mime: 'image/gif',
        bytes: Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!', 'latin1'),
        expectedExt: 'gif',
      },
      {
        filename: 'scan.webp',
        mime: 'image/webp',
        bytes: Buffer.from('RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00test', 'latin1'),
        expectedExt: 'webp',
      },
      {
        filename: 'bitmap.bmp',
        mime: 'image/bmp',
        bytes: Buffer.from('BM\x3a\x00\x00\x00\x00\x00\x00\x00\x36\x00\x00\x00\x28\x00\x00\x00', 'latin1'),
        expectedExt: 'bmp',
      },
      {
        filename: 'scan.tiff',
        mime: 'image/tiff',
        bytes: Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]),
        expectedExt: 'tiff',
      },
    ];

    for (const c of validCases) {
      const expectedDigest = sha256Hex(c.bytes);
      const up = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
        filename: c.filename,
        bytes: c.bytes,
        mimeType: c.mime,
      });
      assert.equal(up.status, 201, `Expected 201 for ${c.filename}, got ${up.status}: ${JSON.stringify(up.json)}`);
      assert.equal(up.json.artifact.fileExtension, c.expectedExt);
      assert.equal(up.json.artifact.latestSha256, expectedDigest);
      assert.equal(up.json.artifact.processingStatus, 'not_processed');
      assert.equal(up.json.version.byteSize, c.bytes.byteLength);

      const dlRes = await fetch(
        `${app.apiBase}/api/model-intelligence/vault/artifacts/${up.json.artifact.artifactId}/download`,
        {headers: {Authorization: `Bearer ${app.keyA.apiKey}`}}
      );
      assert.equal(dlRes.status, 200);
      assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(dlRes.headers.get('x-originzero-sha256'), expectedDigest);
      const downloaded = Buffer.from(await dlRes.arrayBuffer());
      assert.ok(downloaded.equals(c.bytes), `Verbatim roundtrip failed for ${c.filename}`);
    }
  } finally {
    await app.cleanup();
  }
});

test('Raw Vault Scenarios 10-14: rejects unsupported types, MIME spoofing, malformed JSON, zip bombs, oversized files, and path traversal/symlinks', async () => {
  const app = await createVaultTestApp({
    maxUploadBytes: 64 * 1024, // 64 KB cap for fast oversized test
    maxZipEntries: 50,
    maxZipUncompressedBytes: 5 * 1024 * 1024,
    maxZipCompressionRatio: 50,
  });
  try {
    // 10. Unsupported extensions
    for (const badName of ['payload.exe', 'install.sh', 'run.bat', 'native.dll']) {
      const res = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
        filename: badName,
        bytes: Buffer.from('MZ\x90\x00test', 'latin1'),
      });
      assert.equal(res.status, 415);
      assert.equal(res.json.code, 'UNSUPPORTED_FILE_TYPE');
    }

    // 11a. Executable masquerading as PDF
    const exeAsPdf = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'invoice.pdf',
      mimeType: 'application/pdf',
      bytes: Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00', 'latin1'),
    });
    assert.equal(exeAsPdf.status, 415);
    assert.equal(exeAsPdf.json.code, 'MIME_SPOOFING_DETECTED');

    // 11b. HTML script masquerading as PNG
    const htmlAsPng = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'avatar.png',
      mimeType: 'image/png',
      bytes: Buffer.from('<!doctype html><script>alert(1)</script>', 'utf8'),
    });
    assert.equal(htmlAsPng.status, 415);
    assert.equal(htmlAsPng.json.code, 'MIME_SPOOFING_DETECTED');

    // 11c. Non-OOXML plain ZIP masquerading as DOCX
    const plainZipAsDocx = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'fake.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: buildMinimalZip([{name: 'readme.txt', data: Buffer.from('not an ooxml doc', 'utf8')}]),
    });
    assert.equal(plainZipAsDocx.status, 415);
    assert.equal(plainZipAsDocx.json.code, 'MIME_SPOOFING_DETECTED');

    // 11d. Declared MIME disagrees with extension
    const mimeMismatch = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'doc.pdf',
      mimeType: 'image/png',
      bytes: Buffer.from('%PDF-1.7\nhello', 'latin1'),
    });
    assert.equal(mimeMismatch.status, 415);
    assert.equal(mimeMismatch.json.code, 'MIME_SPOOFING_DETECTED');

    // 11e. Malformed JSON rejected
    const badJson = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'broken.json',
      mimeType: 'application/json',
      bytes: Buffer.from('{not valid json', 'utf8'),
    });
    assert.equal(badJson.status, 415);
    assert.equal(badJson.json.code, 'MIME_SPOOFING_DETECTED');

    // 12. Oversized file limit enforced cleanly (HTTP 413)
    const oversizedBuf = Buffer.alloc(90 * 1024, 0x41);
    const tooBigRes = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'huge.txt',
      mimeType: 'text/plain',
      bytes: oversizedBuf,
    });
    assert.equal(tooBigRes.status, 413);
    assert.equal(tooBigRes.json.code, 'FILE_TOO_LARGE');

    // 13. Zip-bomb OOXML archive rejected via Central Directory inspection
    const bombBytes = buildMinimalZip([
      {
        name: '[Content_Types].xml',
        data: Buffer.from('<Types/>', 'utf8'),
      },
      {
        name: 'word/document.xml',
        data: Buffer.from('compressed-bomb', 'utf8'),
        forgedCompressedSize: 15,
        forgedUncompressedSize: 500 * 1024 * 1024, // 500 MB bomb > 5 MB cap
      },
    ]);
    const bombRes = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'bomb.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: bombBytes,
    });
    assert.equal(bombRes.status, 400);
    assert.equal(bombRes.json.code, 'ZIP_BOMB_DETECTED');

    // 14a. Path traversal filenames & NUL bytes rejected cleanly
    const traversalNames = ['../../etc/passwd.txt', '..\\..\\secret.json', 'dir/../evil.csv'];
    for (const trav of traversalNames) {
      const res = await fetch(`${app.apiBase}/api/model-intelligence/vault/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${app.keyA.apiKey}`,
          'Content-Type': 'application/octet-stream',
          'X-File-Name': trav,
        },
        body: Buffer.from('hello world', 'utf8'),
      });
      const j = await res.json();
      assert.equal(res.status, 400, `Expected 400 for ${trav}`);
      assert.equal(j.code, 'PATH_TRAVERSAL_REJECTED');
    }

    // 14b. Symlink escape guard inside LocalFilesystemBlobAdapter
    const targetOutside = path.join(app.tempRoot, 'outside.txt');
    fs.writeFileSync(targetOutside, 'secret-outside');
    const fakeHash = 'aa'.repeat(32);
    const symDir = path.join(app.vaultRoot, 'blobs', 'aa', 'aa');
    fs.mkdirSync(symDir, {recursive: true});
    fs.symlinkSync(targetOutside, path.join(symDir, `${fakeHash}.bin`));
    await assert.rejects(
      () => app.rawVaultService.storage.openBlobReadStream(`blobs/aa/aa/${fakeHash}.bin`),
      (err: any) => err?.code === 'SYMLINK_REJECTED'
    );
  } finally {
    await app.cleanup();
  }
});

test('Raw Vault Scenarios 15-17: trailing-field multipart streaming, raw octet-stream, immutable versioning, SQLite UPDATE trigger, cross-tenant dedup & ref-counted GC', async () => {
  const app = await createVaultTestApp();
  try {
    // 15a. Multipart upload where trailing fields (projectId, sourceType, sourceId, metadata) appear AFTER the file part
    const suffix = crypto.randomUUID().slice(0, 8);
    const {orgId, projects} = await createOrgAndProjects(suffix, ['Vault Proj A']);
    const projA = projects[0];
    const orgKey = app.authRegistry.issueTenantApiKey('Org A Admin', {
      orgId,
    });

    const v1Bytes = Buffer.from(`# Policy v1 (${suffix})\nInitial release.\n`, 'utf8');
    const mpTrailing = await uploadMultipart(app.apiBase, orgKey.apiKey, {
      filename: 'handbook.md',
      mimeType: 'text/markdown',
      bytes: v1Bytes,
      fieldsAfterFile: true,
      fields: {
        projectId: projA.projectId,
        sourceType: 'notion',
        sourceId: 'page-handbook',
        metadata: JSON.stringify({department: 'security'}),
      },
    });
    assert.equal(mpTrailing.status, 201);
    assert.equal(mpTrailing.json.artifact.projectId, projA.projectId);
    assert.equal(mpTrailing.json.artifact.sourceType, 'notion');
    assert.equal(mpTrailing.json.artifact.sourceId, 'page-handbook');
    assert.equal(mpTrailing.json.artifact.metadata.department, 'security');
    assert.equal(mpTrailing.json.version.versionNumber, 1);
    assert.equal(mpTrailing.json.physicalBlobCreated, true);

    // 15b. Direct binary octet-stream upload
    const v2Bytes = Buffer.from(`# Policy v2 (${suffix})\nUpdated clause 4.\n`, 'utf8');
    const rawRes = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/upload?sourceType=notion&sourceId=page-handbook`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${orgKey.apiKey}`,
          'Content-Type': 'application/octet-stream',
          'X-File-Name': 'handbook-v2.md',
          'X-Project-Id': projA.projectId,
          'X-Vault-Metadata': JSON.stringify({reviewer: 'ciso'}),
        },
        body: v2Bytes,
      }
    );
    const rawJson = await rawRes.json();
    assert.equal(rawRes.status, 201);
    assert.equal(rawJson.artifact.artifactId, mpTrailing.json.artifact.artifactId);
    assert.equal(rawJson.newVersionCreated, true);
    assert.equal(rawJson.version.versionNumber, 2);

    // 16a. Both versions remain downloadable individually with exact bytes
    const versionsRes = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${rawJson.artifact.artifactId}/versions`,
      {headers: {Authorization: `Bearer ${orgKey.apiKey}`}}
    );
    assert.equal(versionsRes.status, 200);
    const versionsJson = await versionsRes.json();
    assert.equal(versionsJson.versions.length, 2);

    const dlV1 = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${rawJson.artifact.artifactId}/download?version=1`,
      {headers: {Authorization: `Bearer ${orgKey.apiKey}`}}
    );
    const dlV2 = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${rawJson.artifact.artifactId}/download?version=2`,
      {headers: {Authorization: `Bearer ${orgKey.apiKey}`}}
    );
    assert.ok(Buffer.from(await dlV1.arrayBuffer()).equals(v1Bytes));
    assert.ok(Buffer.from(await dlV2.arrayBuffer()).equals(v2Bytes));

    // 16b. SQLite immutability trigger prevents UPDATE on mi_artifact_versions
    const sqlite = (getDatabase() as unknown as PersistentDatabase).getSqliteConnection();
    assert.throws(() => {
      sqlite
        .prepare(`UPDATE mi_artifact_versions SET sha256 = 'tampered' WHERE version_id = ?`)
        .run(rawJson.version.versionId);
    }, /immutable/i);

    // 17. Cross-tenant dedup + Archive + Ref-counted GC
    const sharedPayload = Buffer.from(`IDENTICAL_CONTRACT_CONTENT_${suffix}\n`, 'utf8');
    const sharedHash = sha256Hex(sharedPayload);
    const upA1 = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'contract-a1.txt',
      mimeType: 'text/plain',
      bytes: sharedPayload,
    });
    assert.equal(upA1.json.physicalBlobCreated, true);
    const blobDiskPath = path.join(
      app.vaultRoot,
      'blobs',
      sharedHash.slice(0, 2),
      sharedHash.slice(2, 4),
      `${sharedHash}.bin`
    );
    assert.equal(fs.existsSync(blobDiskPath), true);

    const upA2 = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'contract-a2.txt',
      mimeType: 'text/plain',
      bytes: sharedPayload,
    });
    assert.equal(upA2.json.physicalBlobCreated, false);
    assert.equal(upA2.json.deduplicated, true);

    const upB1 = await uploadMultipart(app.apiBase, app.keyB.apiKey, {
      filename: 'contract-b1.txt',
      mimeType: 'text/plain',
      bytes: sharedPayload,
    });
    assert.equal(upB1.json.physicalBlobCreated, false);
    assert.equal(upB1.json.deduplicated, true);

    // Archive Tenant A's first artifact -> preserves blob & download
    const archRes = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${upA1.json.artifact.artifactId}?mode=archive`,
      {method: 'DELETE', headers: {Authorization: `Bearer ${app.keyA.apiKey}`}}
    );
    const archJson = await archRes.json();
    assert.equal(archRes.status, 200);
    assert.equal(archJson.mode, 'archived');
    assert.equal(archJson.blobsDeletedCount, 0);
    assert.equal(fs.existsSync(blobDiskPath), true);

    // Delete both of Tenant A's artifacts -> blob MUST survive because Tenant B still references it
    const delA1 = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${upA1.json.artifact.artifactId}`,
      {method: 'DELETE', headers: {Authorization: `Bearer ${app.keyA.apiKey}`}}
    );
    assert.equal((await delA1.json()).blobsDeletedCount, 0);
    const delA2 = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${upA2.json.artifact.artifactId}`,
      {method: 'DELETE', headers: {Authorization: `Bearer ${app.keyA.apiKey}`}}
    );
    assert.equal((await delA2.json()).blobsDeletedCount, 0);
    assert.equal(fs.existsSync(blobDiskPath), true, 'Physical blob must remain while Tenant B still references it');

    // Delete Tenant B's artifact -> 0 active references remain, physical blob MUST be garbage-collected
    const delB1 = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${upB1.json.artifact.artifactId}`,
      {method: 'DELETE', headers: {Authorization: `Bearer ${app.keyB.apiKey}`}}
    );
    const delB1Json = await delB1.json();
    assert.equal(delB1.status, 200);
    assert.equal(delB1Json.blobsDeletedCount, 1);
    assert.equal(fs.existsSync(blobDiskPath), false, 'Physical blob must be removed when ref count reaches 0');
  } finally {
    await app.cleanup();
  }
});

test('Raw Vault Scenario 18: tenant isolation, project-scoped API key enforcement, and unauthenticated rejection', async () => {
  const app = await createVaultTestApp();
  try {
    // Unauthenticated rejected
    const unauth = await fetch(`${app.apiBase}/api/model-intelligence/vault/artifacts`);
    assert.equal(unauth.status, 401);

    const suffix = crypto.randomUUID().slice(0, 8);
    const {orgId, projects} = await createOrgAndProjects(suffix, ['Proj 1', 'Proj 2']);
    const [proj1, proj2] = projects;

    const keyProj1 = app.authRegistry.issueTenantApiKey('Proj1 Key', {
      orgId,
      projectId: proj1.projectId,
    });
    const keyProj2 = app.authRegistry.issueTenantApiKey('Proj2 Key', {
      orgId,
      projectId: proj2.projectId,
    });

    // Proj1 uploads artifact
    const up = await uploadMultipart(app.apiBase, keyProj1.apiKey, {
      filename: 'secret-p1.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('project-1 confidential data', 'utf8'),
    });
    assert.equal(up.status, 201);
    const artId = up.json.artifact.artifactId;

    // Proj1 key cannot upload targeting Proj2
    const crossProjUpload = await uploadMultipart(app.apiBase, keyProj1.apiKey, {
      filename: 'bad.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('nope', 'utf8'),
      fields: {projectId: proj2.projectId},
    });
    assert.equal(crossProjUpload.status, 403);
    assert.equal(crossProjUpload.json.code, 'PROJECT_SCOPE_MISMATCH');

    // Proj2 key cannot inspect, download, or delete Proj1's artifact
    const crossProjGet = await fetch(`${app.apiBase}/api/model-intelligence/vault/artifacts/${artId}`, {
      headers: {Authorization: `Bearer ${keyProj2.apiKey}`},
    });
    assert.equal(crossProjGet.status, 403);

    const crossProjDl = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${artId}/download`,
      {headers: {Authorization: `Bearer ${keyProj2.apiKey}`}}
    );
    assert.equal(crossProjDl.status, 403);

    // Separate Tenant B cannot list, inspect, download, or delete Org's artifact
    const tenantBGet = await fetch(`${app.apiBase}/api/model-intelligence/vault/artifacts/${artId}`, {
      headers: {Authorization: `Bearer ${app.keyB.apiKey}`},
    });
    assert.ok(tenantBGet.status === 403 || tenantBGet.status === 404);

    const tenantBDl = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${artId}/download`,
      {headers: {Authorization: `Bearer ${app.keyB.apiKey}`}}
    );
    assert.ok(tenantBDl.status === 403 || tenantBDl.status === 404);

    const tenantBDel = await fetch(`${app.apiBase}/api/model-intelligence/vault/artifacts/${artId}`, {
      method: 'DELETE',
      headers: {Authorization: `Bearer ${app.keyB.apiKey}`},
    });
    assert.ok(tenantBDel.status === 403 || tenantBDel.status === 404);
  } finally {
    await app.cleanup();
  }
});

test('Raw Vault Scenario 19: S3CompatibleBlobAdapter signs SigV4 requests and executes HEAD dedup, PUT, GET stream, and DELETE', async () => {
  const objects = new Map<string, {body: Buffer; contentType: string}>();
  const seenMethods: Array<{method: string; auth: string; shaHeader: string}> = [];

  const mockS3 = http.createServer((req, res) => {
    const key = (req.url || '/').replace(/^\/+/, '');
    seenMethods.push({
      method: req.method || '',
      auth: String(req.headers.authorization || ''),
      shaHeader: String(req.headers['x-amz-content-sha256'] || ''),
    });

    if (req.method === 'HEAD') {
      const obj = objects.get(key);
      if (!obj) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Length', String(obj.body.byteLength));
      res.end();
      return;
    }
    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        objects.set(key, {
          body: Buffer.concat(chunks),
          contentType: String(req.headers['content-type'] || 'application/octet-stream'),
        });
        res.statusCode = 200;
        res.end();
      });
      return;
    }
    if (req.method === 'GET') {
      const obj = objects.get(key);
      if (!obj) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', obj.contentType);
      res.end(obj.body);
      return;
    }
    if (req.method === 'DELETE') {
      const existed = objects.delete(key);
      res.statusCode = existed ? 204 : 404;
      res.end();
      return;
    }
    res.statusCode = 405;
    res.end();
  });

  await new Promise<void>((resolve) => mockS3.listen(0, '127.0.0.1', resolve));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-s3-mock-'));
  try {
    const port = (mockS3.address() as {port: number}).port;
    const adapter = new S3CompatibleBlobAdapter({
      endpoint: `http://127.0.0.1:${port}`,
      region: 'us-east-1',
      bucket: 'vault-bucket',
      prefix: 'tenant-blobs',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      forcePathStyle: true,
    });

    const payload = Buffer.from('S3_STREAMING_PAYLOAD_VERIFICATION_999', 'utf8');
    const digest = sha256Hex(payload);
    const localSrc = path.join(tmpDir, 'upload.bin');
    fs.writeFileSync(localSrc, payload);

    const put1 = await adapter.putBlobStream({
      sha256: digest,
      sourceFilePath: localSrc,
      byteSize: payload.byteLength,
      contentType: 'text/plain',
    });
    assert.equal(put1.written, true);
    assert.ok(seenMethods.some((m) => m.method === 'PUT' && m.auth.startsWith('AWS4-HMAC-SHA256') && m.shaHeader === digest));

    // Second put skips upload via HEAD dedup
    const put2 = await adapter.putBlobStream({
      sha256: digest,
      sourceFilePath: localSrc,
      byteSize: payload.byteLength,
      contentType: 'text/plain',
    });
    assert.equal(put2.written, false);

    // Download stream matches exact bytes
    const readStream = await adapter.openBlobReadStream(put1.storageKey);
    const dlChunks: Buffer[] = [];
    for await (const chunk of readStream) {
      dlChunks.push(Buffer.from(chunk));
    }
    assert.ok(Buffer.concat(dlChunks).equals(payload));

    // Delete removes object
    const deleted = await adapter.deleteBlob(put1.storageKey);
    assert.equal(deleted, true);
    assert.equal((await adapter.headBlob(put1.storageKey)).exists, false);
  } finally {
    await new Promise<void>((resolve) => mockS3.close(() => resolve()));
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('Raw Vault Scenario 20: reversible SQLite & PostgreSQL migrations, audit logging, and Web/Temporal non-interference', async () => {
  // 20a. SQLite schema UP -> DOWN -> re-UP idempotency
  const memDb = new DatabaseSync(':memory:');
  applySqliteVaultSchema(memDb);
  applySqliteVaultSchema(memDb); // idempotent re-run
  const tablesAfterUp = memDb
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'mi_%' ORDER BY name`)
    .all() as Array<{name: string}>;
  assert.deepEqual(
    tablesAfterUp.map((r) => r.name),
    ['mi_artifact_versions', 'mi_raw_artifacts', 'mi_storage_blobs']
  );

  rollbackSqliteVaultSchema(memDb);
  const tablesAfterDown = memDb
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'mi_%'`)
    .all();
  assert.equal(tablesAfterDown.length, 0);

  applySqliteVaultSchema(memDb); // clean re-UP after rollback
  memDb.close();

  // 20b. PostgreSQL migration v3 registered cleanly with non-empty UP & DOWN SQL
  const pgMigrations = getDefaultPostgresMigrations();
  const v3 = pgMigrations.find((m) => m.version === 3);
  assert.ok(v3, 'Migration version 3 (003_model_intelligence) must be registered');
  assert.equal(v3.name, '003_model_intelligence');
  assert.match(v3.sql, /CREATE TABLE IF NOT EXISTS mi_raw_artifacts/);
  assert.match(v3.sql, /mi_prevent_artifact_version_update/);
  assert.ok(v3.downSql, 'Migration v3 must define downSql');
  assert.match(v3.downSql, /DROP TABLE IF EXISTS mi_raw_artifacts/);

  // 20c. Audit logging & Web/Temporal Intelligence non-interference
  const app = await createVaultTestApp();
  try {
    const up = await uploadMultipart(app.apiBase, app.keyA.apiKey, {
      filename: 'audit-check.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('audit trail verification', 'utf8'),
    });
    assert.equal(up.status, 201);

    const dl = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${up.json.artifact.artifactId}/download`,
      {headers: {Authorization: `Bearer ${app.keyA.apiKey}`}}
    );
    assert.equal(dl.status, 200);
    await dl.arrayBuffer();

    const logs = (getDatabase() as unknown as PersistentDatabase)
      .getSqliteConnection()
      .prepare(`SELECT action, resource_id FROM audit_logs WHERE resource_type = 'vault_artifact' ORDER BY created_at`)
      .all() as Array<{action: string; resource_id: string}>;
    assert.ok(logs.some((l) => l.action === 'vault.artifact.uploaded' && l.resource_id === up.json.artifact.artifactId));
    assert.ok(logs.some((l) => l.action === 'vault.artifact.downloaded' && l.resource_id === up.json.artifact.artifactId));

    // Temporal Intelligence endpoint unaffected
    const temporalRes = await fetch(`${app.apiBase}/api/temporal/history`, {
      headers: {Authorization: `Bearer ${app.keyA.apiKey}`},
    });
    assert.equal(temporalRes.status, 200);

    // Web Intelligence endpoint contract unaffected (rejects invalid URL cleanly via existing engine validation)
    const webRes = await fetch(`${app.apiBase}/api/retrieve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${app.keyA.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: 'http://127.0.0.1/blocked-check'}),
    });
    assert.notEqual(webRes.status, 404);
  } finally {
    await app.cleanup();
  }
});

test('Raw Vault Performance Benchmark: measures 20 MB streaming upload throughput, RSS/heap delta, dedup speed, and download speed', async () => {
  const app = await createVaultTestApp({
    maxUploadBytes: 30 * 1024 * 1024,
  });
  try {
    const line = Buffer.from('2026-12-19,enterprise_account,active,1499.00,verified_source\n', 'utf8');
    const targetBytes = 20 * 1024 * 1024;
    const repeats = Math.ceil(targetBytes / line.byteLength);
    const bigCsv = Buffer.concat(Array.from({length: repeats}, () => line)).subarray(0, targetBytes);
    const expectedSha = sha256Hex(bigCsv);
    const sizeMb = bigCsv.byteLength / (1024 * 1024);

    // Direct streaming hash + ingest benchmark
    const heapBefore = process.memoryUsage().heapUsed;
    const rssBefore = process.memoryUsage().rss;

    const t0 = performance.now();
    const res1 = await fetch(`${app.apiBase}/api/model-intelligence/vault/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${app.keyA.apiKey}`,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': 'benchmark-20mb.csv',
      },
      // Stream in 64 KB chunks
      body: Readable.toWeb(
        Readable.from(
          (async function* () {
            for (let i = 0; i < bigCsv.byteLength; i += 65_536) {
              yield bigCsv.subarray(i, Math.min(i + 65_536, bigCsv.byteLength));
            }
          })()
        )
      ) as BodyInit,
      // @ts-expect-error Node fetch supports duplex: 'half' for ReadableStream request bodies
      duplex: 'half',
    });
    const j1 = await res1.json();
    const uploadMs = performance.now() - t0;
    const heapAfter = process.memoryUsage().heapUsed;
    const rssAfter = process.memoryUsage().rss;

    assert.equal(res1.status, 201);
    assert.equal(j1.artifact.latestSha256, expectedSha);
    assert.equal(j1.artifact.byteSize, bigCsv.byteLength);

    // Duplicate ingest speed (dedup hit)
    const tDedup = performance.now();
    const res2 = await fetch(`${app.apiBase}/api/model-intelligence/vault/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${app.keyA.apiKey}`,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': 'benchmark-20mb-copy.csv',
      },
      body: bigCsv,
    });
    const j2 = await res2.json();
    const dedupMs = performance.now() - tDedup;
    assert.equal(res2.status, 201);
    assert.equal(j2.deduplicated, true);
    assert.equal(j2.physicalBlobCreated, false);

    // Streaming download throughput
    const tDl = performance.now();
    const dl = await fetch(
      `${app.apiBase}/api/model-intelligence/vault/artifacts/${j1.artifact.artifactId}/download`,
      {headers: {Authorization: `Bearer ${app.keyA.apiKey}`}}
    );
    const dlBuf = Buffer.from(await dl.arrayBuffer());
    const dlMs = performance.now() - tDl;
    assert.equal(dl.status, 200);
    assert.equal(dlBuf.byteLength, bigCsv.byteLength);
    assert.equal(sha256Hex(dlBuf), expectedSha);

    const uploadMbps = sizeMb / (uploadMs / 1000);
    const downloadMbps = sizeMb / (dlMs / 1000);
    const heapDeltaMb = (heapAfter - heapBefore) / (1024 * 1024);
    const rssDeltaMb = (rssAfter - rssBefore) / (1024 * 1024);

    console.info(
      `[RAW_VAULT_BENCHMARK] size=${sizeMb.toFixed(2)}MB upload_ms=${uploadMs.toFixed(1)} upload_MBps=${uploadMbps.toFixed(1)} dedup_ms=${dedupMs.toFixed(1)} download_ms=${dlMs.toFixed(1)} download_MBps=${downloadMbps.toFixed(1)} heap_delta_MB=${heapDeltaMb.toFixed(2)} rss_delta_MB=${rssDeltaMb.toFixed(2)}`
    );
  } finally {
    await app.cleanup();
  }
});
