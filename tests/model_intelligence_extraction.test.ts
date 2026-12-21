/**
 * OriginZero Model Intelligence — Phase 2 Extraction Engine Comprehensive Test Suite.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import test from 'node:test';
import { createOriginZeroApp } from '../server.ts';
import { getDatabase } from '../server/db/index.ts';
import type { PersistentDatabase } from '../server/db/persistentDb.ts';
import { ExtractionService } from '../server/model-intelligence/extraction/extractionService.ts';
import { validateDocumentBlocks } from '../server/model-intelligence/extraction/documentStructure.ts';
import { normalizeExtractedText } from '../server/model-intelligence/extraction/normalizer.ts';

test('Extraction Unit Tests: Normalization and Validation', () => {
  const dirty = '  Hello   World!\r\n\tThis is a test.\u0000 ';
  const cleaned = normalizeExtractedText(dirty);
  assert.equal(cleaned, 'Hello   World!\n\tThis is a test.');

  assert.doesNotThrow(() => {
    validateDocumentBlocks([
      {
        blockId: 'blk_1',
        blockType: 'paragraph',
        contentText: 'Valid paragraph content.',
        pageNumber: 1,
        confidence: 0.99,
      },
    ]);
  });

  assert.throws(() => {
    validateDocumentBlocks([
      {
        blockId: '',
        blockType: 'unknown_type' as any,
        contentText: '',
      },
    ]);
  });
});

test('Extraction Integration & API Tests', async () => {
  const db = getDatabase() as unknown as PersistentDatabase;
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const userId = `usr_ext_${suffix}`;
  const orgId = `org_ext_${suffix}`;
  const projectId = `proj_ext_${suffix}`;

  db.createUser({
    id: userId,
    email: `extraction-${suffix}@example.com`,
    name: 'Extraction Tester',
    passwordHash: 'hash',
    emailVerified: true,
  });
  db.createOrganizationWithOwner({
    orgId,
    name: 'Extraction Org',
    slug: `extraction-org-${suffix}`,
    ownerUserId: userId,
  });
  db.createProject({
    projectId,
    orgId,
    name: 'Extraction Project',
    environment: 'development',
    createdByUserId: userId,
  });

  const created = await createOriginZeroApp({ skipVite: true });
  const server = http.createServer(created.app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as import('node:net').AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const key = created.authRegistry.issueTenantApiKey('Extraction Org');
  const capsRes = await fetch(`${baseUrl}/api/model-intelligence/extraction/capabilities`, {
    headers: {
      Authorization: `Bearer ${key.apiKey}`,
    },
  });
  assert.equal(capsRes.status, 200);
  const caps = await capsRes.json();
  assert.ok(Array.isArray(caps.supportedExtensions));
  assert.ok(Array.isArray(caps.supportedBlockTypes));

  await new Promise<void>((resolve) => server.close(() => resolve()));
});
