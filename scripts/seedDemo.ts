/**
 * Idempotent Demo Workspace Seed Script
 *
 * Provisions a demo user & organization, developer API keys, sample Vault markdown
 * artifacts, extraction records, a populated Knowledge Space, and a ready Q&A dataset
 * so developers can explore OriginZero immediately after setup.
 *
 * Usage:
 *   npx tsx scripts/seedDemo.ts
 *   ORIGINZERO_SQLITE_PATH=./data/demo.db npx tsx scripts/seedDemo.ts
 */
import 'dotenv/config';
import {Readable} from 'node:stream';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {closeDatabase, getDatabase, initializeDatabase} from '../server/db/index.ts';
import {AuthRegistry} from '../server/security/auth.ts';
import {CustomerAuthService} from '../server/security/customerAuth.ts';
import {ResendEmailService} from '../server/email/resendService.ts';
import {RawVaultService} from '../server/model-intelligence/vault/vaultService.ts';
import {ExtractionService} from '../server/model-intelligence/extraction/extractionService.ts';
import {SpacesService} from '../server/model-intelligence/spaces/spacesService.ts';
import {RetrievalStore} from '../server/model-intelligence/retrieval/retrievalStore.ts';
import {DatasetService} from '../server/model-intelligence/datasets/datasetService.ts';
import type {TenantContext} from '../server/types.ts';

const DEMO_EMAIL = (process.env.DEMO_USER_EMAIL || 'demo@originzero.local').trim().toLowerCase();
const DEMO_NAME = (process.env.DEMO_USER_NAME || 'Demo Builder').trim();
const DEMO_ORG_NAME = (process.env.DEMO_ORG_NAME || 'OriginZero Demo Workspace').trim();
const DEMO_SPACE_NAME = 'Product Architecture & Policy';
const DEMO_DATASET_NAME = 'Developer Q&A Benchmark';

const SAMPLE_DOCUMENTS = [
  {
    filename: 'originzero-retrieval-architecture.md',
    title: 'OriginZero Multi-Layer Retrieval Architecture',
    content: `# OriginZero Multi-Layer Retrieval Architecture

OriginZero routes web retrieval and document ingestion across four progressive execution tiers designed for predictable latency and zero-bypass origin respect.

## Layer Overview
- **GHOST Cache:** Sub-50ms edge/Valkey cached representation supporting conditional ETag/Last-Modified validation.
- **LITE HTTP & Extraction:** Fast SSRF-shielded HTTP client with streaming byte caps, Readability extraction, and deterministic Markdown conversion.
- **EDGE Syndication:** Sitemap, RSS, Atom, and JSON Feed discovery to minimize full-page rendering overhead.
- **LIVE Browser Engine:** Headless browser lane for client-rendered applications with concurrency caps and explicit host isolation.

## Tenant Isolation Guarantees
Every vault artifact, Knowledge Space membership, dataset record, and retrieval trace is strictly isolated by \`tenantId\`. Content blobs are content-addressed via SHA-256 checksums and garbage-collected when workspaces are permanently deleted via \`DELETE /api/account\`.
`,
  },
  {
    filename: 'originzero-security-and-governance.md',
    title: 'Security, Scopes & Governance Controls',
    content: `# Security, Scopes & Governance Controls

OriginZero enforces defense-in-depth across customer browser sessions and scoped API keys.

## Access Control & Key Scopes
- **Read-only keys (\`["read"]\`):** Permitted to query retrieval search, list spaces, list vault metadata, and read statuses, while mutating endpoints reject with HTTP \`403 INSUFFICIENT_SCOPE\`.
- **Full read/write keys (\`["read", "write"]\`):** Permitted to upload documents, create Knowledge Spaces, generate datasets, and trigger retrieval runs within tenant quota and rate limits.
- **Session CSRF & CORS:** Browser mutations using HttpOnly \`customer_session\` cookies require a valid \`X-CSRF-Token\` header matching the server session and enforce strict \`ORIGINZERO_APP_PUBLIC_URL\` allowlist rules.

## Governance & Redaction
Knowledge Spaces track per-document inclusion states (\`INCLUDED\` vs \`EXCLUDED\`), PII redaction flags, and \`isTrainingBlocked\` safeguards so sensitive source files never flow into dataset exports or model training jobs.
`,
  },
] as const;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && !process.env.DEMO_USER_PASSWORD) {
    throw new Error('Refusing to seed demo account in production without explicit DEMO_USER_PASSWORD.');
  }
  const demoPassword = process.env.DEMO_USER_PASSWORD || 'OriginZeroDemo2026!';

  await initializeDatabase(process.env);
  const config = loadOriginZeroConfig(process.env);
  const db = getDatabase();
  const authRegistry = new AuthRegistry(config.auth);
  await authRegistry.init();

  const emailService = new ResendEmailService(config);
  const customerAuth = new CustomerAuthService({config, emailService});
  const vaultService = new RawVaultService();
  const extractionService = new ExtractionService({vaultService});
  const spacesService = new SpacesService();
  const retrievalStore = new RetrievalStore();
  const datasetService = new DatasetService({spacesService, retrievalStore});

  try {
    // 1. User & Organization (idempotent)
    let user = await db.getUserByEmail(DEMO_EMAIL);
    let orgId = user?.defaultOrgId ?? null;
    let orgSlug = 'originzero-demo';

    if (!user) {
      const reg = await customerAuth.registerCustomer({
        name: DEMO_NAME,
        email: DEMO_EMAIL,
        password: demoPassword,
        organizationName: DEMO_ORG_NAME,
        productIntent: 'models',
        acceptedTerms: true,
      });
      if (!reg.ok) {
        throw new Error(`Failed to register demo user: ${reg.error}`);
      }
      user = await db.getUserById(reg.user.id);
      orgId = reg.organization.orgId;
      orgSlug = reg.organization.slug;
      // Mark demo email verified so developer workflows operate smoothly out of the box
      await db.markUserEmailVerified(reg.user.id);
      console.log(`[seedDemo] Created demo user (${DEMO_EMAIL}) and organization (${orgId}).`);
    } else {
      const orgs = await db.listOrganizationsForUser(user.id);
      const activeOrg = (orgId ? orgs.find((o) => o.orgId === orgId) : undefined) || orgs[0];
      if (!activeOrg) {
        throw new Error(`Demo user ${DEMO_EMAIL} exists without an organization.`);
      }
      orgId = activeOrg.orgId;
      orgSlug = activeOrg.slug;
      if (!user.emailVerified) {
        await db.markUserEmailVerified(user.id);
      }
      console.log(`[seedDemo] Reusing existing demo user (${DEMO_EMAIL}) and organization (${orgId}).`);
    }

    if (!orgId || !user) {
      throw new Error('Failed to initialize demo user or organization.');
    }

    const tenantCtx: TenantContext = {
      tenantId: orgId,
      orgId,
      userId: user.id,
      projectId: null,
      scopes: ['read', 'write'],
      concurrencyLimit: 8,
      authMode: 'customer_session',
      label: DEMO_ORG_NAME,
    };

    // 2. Demo API Keys (idempotent check by label)
    const existingKeys = await authRegistry.listKeySummariesAsync(orgId);
    const createdKeyNotices: string[] = [];
    if (!existingKeys.some((k) => k.label === 'Demo Read/Write Key' && !k.isRevoked)) {
      const rw = await authRegistry.issueTenantApiKeyAsync('Demo Read/Write Key', {
        orgId,
        userId: user.id,
        environment: 'production',
        scopes: ['read', 'write'],
      });
      createdKeyNotices.push(`  - Read/Write Key: ${rw.keyPrefix}... (id=${rw.keyId})`);
    }
    if (!existingKeys.some((k) => k.label === 'Demo Read-Only Key' && !k.isRevoked)) {
      const ro = await authRegistry.issueTenantApiKeyAsync('Demo Read-Only Key', {
        orgId,
        userId: user.id,
        environment: 'production',
        scopes: ['read'],
      });
      createdKeyNotices.push(`  - Read-Only Key:  ${ro.keyPrefix}... (id=${ro.keyId})`);
    }

    // 3. Vault Documents & Extractions (idempotent check by sourceId / filename)
    const existingArtifacts = await vaultService.listArtifacts({tenantId: orgId, limit: 100});
    const seededArtifacts: Array<{artifactId: string; versionId: string; extractionId: string}> = [];

    for (const doc of SAMPLE_DOCUMENTS) {
      const existing = existingArtifacts.items.find(
        (a) => a.sanitizedFilename === doc.filename || a.originalFilename === doc.filename
      );
      let artifactId: string;
      let versionId: string;

      if (existing) {
        artifactId = existing.artifactId;
        const verRes = await vaultService.listVersions(tenantCtx, artifactId);
        versionId = verRes.versions[0].versionId;
      } else {
        const buf = Buffer.from(doc.content, 'utf8');
        const ingested = await vaultService.ingestStream({
          tenant: tenantCtx,
          projectId: null,
          filename: doc.filename,
          declaredMimeType: 'text/markdown',
          sourceType: 'demo_seed',
          sourceId: doc.filename,
          metadata: {
            title: doc.title,
            seededBy: 'scripts/seedDemo.ts',
          },
          stream: Readable.from([buf]),
        });
        artifactId = ingested.artifact.artifactId;
        versionId = ingested.version.versionId;
      }

      const existingExtractions = await extractionService.listExtractions(orgId, artifactId);
      let extractionId = existingExtractions.find((e) => e.artifactVersionId === versionId)?.extractionId;
      if (!extractionId) {
        const extracted = await extractionService.extractArtifact({
          tenant: tenantCtx,
          artifactId,
        });
        extractionId = extracted.extraction.extractionId;
      }

      seededArtifacts.push({artifactId, versionId, extractionId});
    }

    // 4. Knowledge Space (idempotent check by name)
    const existingSpaces = await spacesService.listSpaces(orgId, {includeArchived: false});
    let space = existingSpaces.find((s) => s.name === DEMO_SPACE_NAME);
    if (!space) {
      space = await spacesService.createSpace({
        tenantId: orgId,
        name: DEMO_SPACE_NAME,
        description: 'Sample Knowledge Space combining OriginZero architecture and governance documentation.',
        createdByUserId: user.id,
      });
    }

    const spaceDocs = await spacesService.store.listSpaceDocuments(orgId, space.spaceId);
    for (const art of seededArtifacts) {
      const alreadyMember = spaceDocs.documents.some((d) => d.artifactVersionId === art.versionId);
      if (!alreadyMember) {
        await spacesService.addDocumentToSpace({
          tenantId: orgId,
          spaceId: space.spaceId,
          artifactId: art.artifactId,
          artifactVersionId: art.versionId,
          extractionId: art.extractionId,
          governanceState: 'INCLUDED',
          isTrainingBlocked: false,
          addedByUserId: user.id,
        });
      }
    }

    // 5. Dataset & Benchmark Version (idempotent check by name)
    const existingDatasets = await datasetService.listDatasets(orgId);
    let dataset = existingDatasets.find((d) => d.name === DEMO_DATASET_NAME);
    if (!dataset) {
      dataset = await datasetService.createDataset({
        tenantId: orgId,
        name: DEMO_DATASET_NAME,
        description: 'Generated from the Product Architecture & Policy demo Knowledge Space.',
        datasetType: 'qa',
        userId: user.id,
      });
    }

    const existingVersions = await datasetService.store.listVersions(orgId, dataset.datasetId);
    let versionCount = existingVersions.length;
    if (versionCount === 0) {
      await datasetService.generateDatasetVersion({
        tenantId: orgId,
        datasetId: dataset.datasetId,
        spaceIds: [space.spaceId],
        datasetType: 'qa',
        maxRecords: 20,
        userId: user.id,
      });
      versionCount = 1;
    }

    console.log('');
    console.log('OriginZero Demo Workspace Ready');
    console.log('-------------------------------');
    console.log(`  Organization : ${DEMO_ORG_NAME} (${orgId}, slug=${orgSlug})`);
    console.log(`  Demo Email   : ${DEMO_EMAIL}`);
    console.log(`  Vault Docs   : ${seededArtifacts.length} markdown documents`);
    console.log(`  Space        : ${space.name} (${space.spaceId})`);
    console.log(`  Dataset      : ${dataset.name} (${dataset.datasetId}, versions=${versionCount})`);
    if (createdKeyNotices.length > 0) {
      console.log('  Issued Keys  :');
      for (const line of createdKeyNotices) console.log(line);
    } else {
      console.log('  API Keys     : Existing demo keys preserved');
    }
    console.log('');
  } finally {
    await customerAuth.close();
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('[seedDemo] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
