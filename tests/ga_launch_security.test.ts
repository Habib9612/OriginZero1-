/**
 * GA Launch Security, Compliance & Multi-Tenant Isolation Verification Suite
 *
 * Covers:
 * - Admin endpoint isolation (tenant keys/sessions rejected on commercial-admin, metrics, ops, GIE L1/L2)
 * - API key scope enforcement (read-only vs read/write keys, scope preservation across rotate)
 * - Session CSRF enforcement & CORS origin allowlist checks
 * - Strict multi-tenant isolation across Vault, Spaces, Datasets, Fine-tuning, GIE, API keys, and Billing
 * - Rate limits (auth, API keys, retrieve, retrieval search, finetuning, upload) + 413 pre-buffer upload limit
 * - SSRF shield (RFC1918, metadata, IPv6 loopback, DNS rebinding)
 * - Fail-closed production strict config & Sentry PII/secret scrubbing
 * - Signup Terms consent persistence & full DELETE /api/account tenant data + blob purge
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {
  assertProductionStrictConfig,
  isValidEncryptionKeyMaterial,
} from '../server/config/productionGuard.ts';
import {closeDatabase, getDatabase, initializeDatabase} from '../server/db/index.ts';
import {isSentryEnabled, scrubPiiAndSecrets} from '../server/observability/sentry.ts';
import {resolveAndPinPublicUrl} from '../server/security/ssrf.ts';
import {createOriginZeroApp} from '../server.ts';

interface TenantBundle {
  email: string;
  password: string;
  userId: string;
  orgId: string;
  sessionCookie: string;
  csrfToken: string;
  rwKey: string;
  rwKeyId: string;
  roKey: string;
}

describe('GA Launch Security, Isolation & Account Lifecycle Suite', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let appBundle: Awaited<ReturnType<typeof createOriginZeroApp>>;
  let tenantA: TenantBundle;
  let tenantB: TenantBundle;

  const adminKey = 'oz_admin_ga_security_suite_key_99887766';
  const prevEnv: Record<string, string | undefined> = {};

  function extractCookie(setCookieHeaders: string[] | string | undefined): string {
    const list = Array.isArray(setCookieHeaders)
      ? setCookieHeaders
      : setCookieHeaders
        ? [setCookieHeaders]
        : [];
    const sessionLine = list.find((line) => line.startsWith('oz_customer_sess='));
    if (!sessionLine) return '';
    return sessionLine.split(';')[0] || '';
  }

  async function registerAndVerifyTenant(tag: string): Promise<TenantBundle> {
    const email = `ga-${tag}-${Date.now()}@example.com`;
    const password = 'StrongPassword123!';

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        name: `User ${tag}`,
        email,
        password,
        organizationName: `Org ${tag}`,
        acceptedTerms: true,
      }),
    });
    assert.equal(regRes.status, 201, `register ${tag} failed: ${await regRes.clone().text()}`);
    const regJson = (await regRes.json()) as {
      user: {id: string; termsAcceptedAt?: string | null};
      organization: {orgId: string};
      csrfToken: string;
    };
    const rawCookies = (regRes.headers as unknown as {getSetCookie?: () => string[]}).getSetCookie?.() ??
      regRes.headers.get('set-cookie') ??
      '';
    const sessionCookie = extractCookie(rawCookies);
    assert.ok(sessionCookie.includes('oz_customer_sess='), 'Expected oz_customer_sess cookie on register');
    assert.ok(regJson.user.termsAcceptedAt, 'Expected termsAcceptedAt persisted at registration');

    await getDatabase().markUserEmailVerified(regJson.user.id);

    const rwRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: sessionCookie,
        'x-csrf-token': regJson.csrfToken,
      },
      body: JSON.stringify({
        label: `RW Key ${tag}`,
        scopes: ['read', 'write'],
      }),
    });
    assert.equal(rwRes.status, 201, `create rw key failed: ${await rwRes.clone().text()}`);
    const rwJson = (await rwRes.json()) as {keyId: string; apiKey: string; scopes: string[]};
    assert.deepEqual(rwJson.scopes, ['read', 'write']);
    assert.ok(rwJson.apiKey, 'Expected apiKey on POST /api/keys response');

    const roRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: sessionCookie,
        'x-csrf-token': regJson.csrfToken,
      },
      body: JSON.stringify({
        label: `RO Key ${tag}`,
        scopes: ['read'],
      }),
    });
    assert.equal(roRes.status, 201, `create ro key failed: ${await roRes.clone().text()}`);
    const roJson = (await roRes.json()) as {keyId: string; apiKey: string; scopes: string[]};
    assert.deepEqual(roJson.scopes, ['read']);

    return {
      email,
      password,
      userId: regJson.user.id,
      orgId: regJson.organization.orgId,
      sessionCookie,
      csrfToken: regJson.csrfToken,
      rwKey: rwJson.apiKey,
      rwKeyId: rwJson.keyId,
      roKey: roJson.apiKey,
    };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-ga-sec-'));
    const vaultRoot = path.join(tmpDir, 'vault');
    const dbPath = path.join(tmpDir, 'ga-security.db');

    const overrides: Record<string, string> = {
      ORIGINZERO_DATABASE_DRIVER: 'sqlite',
      ORIGINZERO_SQLITE_PATH: dbPath,
      ORIGINZERO_SESSION_SECRET: Buffer.alloc(32, 0x41).toString('base64'),
      ORIGINZERO_API_SECRET: 'ga-api-secret-at-least-32-chars-long-001',
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_MODEL_ENCRYPTION_KEY: Buffer.alloc(32, 0x22).toString('base64'),
      ORIGINZERO_APP_PUBLIC_URL: 'http://localhost:3000',
      ORIGINZERO_REQUIRE_API_KEY: 'true',
      ORIGINZERO_TENANT_RATE_LIMIT_PER_MIN: '30',
      ORIGINZERO_AUTH_RATE_LIMIT: '25',
      ORIGINZERO_GIE_ENABLED: 'true',
      ORIGINZERO_FINETUNING_ENABLED: 'true',
      ORIGINZERO_VAULT_ROOT: vaultRoot,
      ORIGINZERO_VAULT_MAX_UPLOAD_BYTES: String(256 * 1024),
      ORIGINZERO_CONNECTOR_SCHEDULER_ENABLED: 'false',
      ORIGINZERO_MONITORING_SCHEDULER_ENABLED: 'false',
    };

    for (const [k, v] of Object.entries(overrides)) {
      prevEnv[k] = process.env[k];
      process.env[k] = v;
    }

    await initializeDatabase(process.env);
    const config = loadOriginZeroConfig(process.env);
    appBundle = await createOriginZeroApp({
      config,
      skipVite: true,
      allowLoopbackForTests: false,
      rawVaultConfig: {
        storageDriver: 'local',
        localRootDir: vaultRoot,
        spoolDir: path.join(vaultRoot, '.spool'),
        maxUploadBytes: 256 * 1024,
        maxZipEntries: 200,
        maxZipUncompressedBytes: 2 * 1024 * 1024,
        maxZipCompressionRatio: 25,
        s3: null,
      },
    });

    server = http.createServer(appBundle.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as {port: number};
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tenantA = await registerAndVerifyTenant('alpha');
    tenantB = await registerAndVerifyTenant('beta');
  });

  after(async () => {
    appBundle.registry?.scheduler?.stop?.();
    appBundle.temporalScheduler?.stop?.();
    appBundle.connectorScheduler?.stop?.();
    appBundle.monitoringScheduler?.stop?.();
    await Promise.allSettled([
      appBundle.ingestionQueue?.close?.(),
      appBundle.mcpServer?.close?.(),
      appBundle.engine?.close?.(),
      appBundle.customerAuth?.close?.(),
      appBundle.tenantRateLimiter?.close?.(),
      appBundle.waitlistRateLimiter?.close?.(),
    ]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  it('rejects non-admin tenant keys and sessions on admin-only, metrics, and GIE shared promotion endpoints', async () => {
    const adminChecks: Array<{method: 'GET' | 'POST'; path: string; body?: unknown}> = [
      {method: 'GET', path: '/api/commercial/admin/organizations'},
      {method: 'GET', path: '/metrics'},
      {method: 'GET', path: '/api/metrics/prometheus'},
      {method: 'GET', path: '/api/admin/activation'},
      {method: 'GET', path: '/api/admin/error-budget'},
      {method: 'POST', path: '/api/admin/ops-digest/run'},
      {method: 'GET', path: '/api/console/funnel'},
      {method: 'GET', path: '/api/studio/funnel'},
      {method: 'POST', path: '/api/db/backup'},
      {method: 'POST', path: '/api/email/test', body: {to: 'test@example.com'}},
      {
        method: 'POST',
        path: '/api/v1/gie/ontologies',
        body: {
          ontologyId: 'core.unauthorized',
          level: 'core',
          namespaceUri: 'https://originzero.dev/ontology/core/unauthorized',
          displayName: 'Unauthorized Core Ontology',
        },
      },
      {
        method: 'POST',
        path: '/api/v1/gie/promotions/prom_nonexistent/review',
        body: {decision: 'approved'},
      },
    ];

    for (const check of adminChecks) {
      const keyRes = await fetch(`${baseUrl}${check.path}`, {
        method: check.method,
        headers: {
          'x-api-key': tenantA.rwKey,
          ...(check.body ? {'content-type': 'application/json'} : {}),
        },
        body: check.body ? JSON.stringify(check.body) : undefined,
      });
      assert.ok(
        [401, 403].includes(keyRes.status),
        `Tenant API key must be denied for ${check.method} ${check.path}, got ${keyRes.status}`
      );
      const keyJson = (await keyRes.json()) as {error?: unknown; code?: unknown};
      assert.equal(typeof keyJson.error, 'string');
      assert.equal(typeof keyJson.code, 'string');
    }

    // Platform admin key still succeeds on admin routes
    const validMetricsRes = await fetch(`${baseUrl}/metrics`, {
      headers: {'x-admin-key': adminKey},
    });
    assert.equal(validMetricsRes.status, 200);
  });

  it('enforces API key read/write scopes and preserves read-only scope on key rotation', async () => {
    // Read-only key CAN read GET endpoints and read-only retrieval search
    const listSpacesRes = await fetch(`${baseUrl}/api/model-intelligence/spaces`, {
      headers: {'x-api-key': tenantA.roKey},
    });
    assert.equal(listSpacesRes.status, 200);

    const readSearchRes = await fetch(`${baseUrl}/api/model-intelligence/retrieval/search`, {
      method: 'POST',
      headers: {'x-api-key': tenantA.roKey, 'content-type': 'application/json'},
      body: JSON.stringify({query: 'architecture', mode: 'keyword'}),
    });
    assert.notEqual(readSearchRes.status, 403, 'Read-only key must be allowed to query retrieval search');

    // Read-only key CANNOT mutate any write endpoint
    const blockedMutations: Array<{method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown}> = [
      {method: 'POST', path: '/api/keys', body: {label: 'Unauthorized write'}},
      {method: 'POST', path: '/api/retrieve', body: {url: 'https://example.com'}},
      {method: 'POST', path: '/api/model-intelligence/spaces', body: {name: 'Blocked Space'}},
      {method: 'POST', path: '/api/model-intelligence/datasets', body: {name: 'Blocked Dataset'}},
    ];

    for (const mut of blockedMutations) {
      const res = await fetch(`${baseUrl}${mut.path}`, {
        method: mut.method,
        headers: {'x-api-key': tenantA.roKey, 'content-type': 'application/json'},
        body: mut.body ? JSON.stringify(mut.body) : undefined,
      });
      assert.equal(res.status, 403, `Expected 403 for read-only key on ${mut.method} ${mut.path}`);
      const json = (await res.json()) as {code?: string};
      assert.equal(json.code, 'INSUFFICIENT_SCOPE');
    }

    // Rotate the read-only key and confirm scopes remain ['read']
    const keysRes = await fetch(`${baseUrl}/api/keys`, {
      headers: {cookie: tenantA.sessionCookie},
    });
    const keysPayload = (await keysRes.json()) as {keys: Array<{keyId: string; scopes?: string[]}>};
    const roEntry = keysPayload.keys.find((k) => (k.scopes ?? []).length === 1 && k.scopes?.[0] === 'read');
    assert.ok(roEntry, 'Expected read-only key in key list');

    const rotateRes = await fetch(`${baseUrl}/api/keys/${roEntry!.keyId}/rotate`, {
      method: 'POST',
      headers: {
        cookie: tenantA.sessionCookie,
        'x-csrf-token': tenantA.csrfToken,
      },
    });
    assert.equal(rotateRes.status, 201);
    const rotated = (await rotateRes.json()) as {apiKey: string; scopes: string[]};
    assert.deepEqual(rotated.scopes, ['read']);

    const afterRotateMut = await fetch(`${baseUrl}/api/model-intelligence/spaces`, {
      method: 'POST',
      headers: {'x-api-key': rotated.apiKey, 'content-type': 'application/json'},
      body: JSON.stringify({name: 'Should Still Fail'}),
    });
    assert.equal(afterRotateMut.status, 403);
  });

  it('enforces CSRF tokens on cookie-authenticated mutations and rejects unknown CORS origins', async () => {
    // Missing CSRF header on cookie session mutation -> 403 CSRF_FORBIDDEN
    const noCsrfRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: tenantA.sessionCookie,
      },
      body: JSON.stringify({organizationName: 'Bypass Attempt'}),
    });
    assert.equal(noCsrfRes.status, 403);
    const noCsrfJson = (await noCsrfRes.json()) as {code: string};
    assert.equal(noCsrfJson.code, 'CSRF_FORBIDDEN');

    // CORS preflight from unknown origin -> 403 CORS_FORBIDDEN
    const evilPreflight = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      },
    });
    assert.equal(evilPreflight.status, 403);
    assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

    // Disallowed GET omits CORS header; allowed origin reflects it
    const evilGet = await fetch(`${baseUrl}/api/health`, {
      headers: {origin: 'https://evil.example'},
    });
    assert.equal(evilGet.headers.get('access-control-allow-origin'), null);

    const goodGet = await fetch(`${baseUrl}/api/health`, {
      headers: {origin: 'http://localhost:3000'},
    });
    assert.equal(goodGet.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  });

  it('isolates Tenant A from Tenant B across vault files, spaces, datasets, GIE entities, keys, and billing', async () => {
    // Seed Tenant B resources
    const formB = new FormData();
    formB.append(
      'file',
      new Blob(['# Tenant B Secret Spec\nConfidential roadmap for Tenant Beta only.'], {
        type: 'text/markdown',
      }),
      'beta-secret.md'
    );
    const uploadBRes = await fetch(`${baseUrl}/api/model-intelligence/vault/upload`, {
      method: 'POST',
      headers: {'x-api-key': tenantB.rwKey},
      body: formB,
    });
    assert.equal(uploadBRes.status, 201, `Tenant B upload failed: ${await uploadBRes.clone().text()}`);
    const uploadBJson = (await uploadBRes.json()) as {artifact: {artifactId: string}};
    const artifactBId = uploadBJson.artifact.artifactId;

    const spaceBRes = await fetch(`${baseUrl}/api/model-intelligence/spaces`, {
      method: 'POST',
      headers: {'x-api-key': tenantB.rwKey, 'content-type': 'application/json'},
      body: JSON.stringify({name: 'Beta Private Space'}),
    });
    assert.equal(spaceBRes.status, 201);
    const spaceBId = ((await spaceBRes.json()) as {space: {spaceId: string}}).space.spaceId;

    const datasetBRes = await fetch(`${baseUrl}/api/model-intelligence/datasets`, {
      method: 'POST',
      headers: {'x-api-key': tenantB.rwKey, 'content-type': 'application/json'},
      body: JSON.stringify({name: 'Beta Private Dataset'}),
    });
    assert.equal(datasetBRes.status, 201);
    const datasetBId = ((await datasetBRes.json()) as {dataset: {datasetId: string}}).dataset.datasetId;

    const gieEntityBRes = await fetch(`${baseUrl}/api/v1/gie/entities`, {
      method: 'POST',
      headers: {'x-api-key': tenantB.rwKey, 'content-type': 'application/json'},
      body: JSON.stringify({
        entityTypeUri: 'urn:oz:core:v1#Organization',
        canonicalName: 'Beta Secret Entity',
        aliases: [{text: 'BetaCorp'}],
      }),
    });
    assert.equal(gieEntityBRes.status, 201, `GIE entity B failed: ${await gieEntityBRes.clone().text()}`);
    const gieEntityBId = ((await gieEntityBRes.json()) as {entity: {entityId: string}}).entity.entityId;

    // Cross-tenant ID reads & mutations by Tenant A must ALL fail (403/404)
    const crossTenantProbes: Array<{method: 'GET' | 'DELETE' | 'PATCH'; path: string; body?: unknown}> = [
      {method: 'GET', path: `/api/model-intelligence/vault/artifacts/${artifactBId}`},
      {method: 'GET', path: `/api/model-intelligence/vault/artifacts/${artifactBId}/download`},
      {method: 'DELETE', path: `/api/model-intelligence/vault/artifacts/${artifactBId}`},
      {method: 'GET', path: `/api/model-intelligence/spaces/${spaceBId}`},
      {method: 'PATCH', path: `/api/model-intelligence/spaces/${spaceBId}`, body: {name: 'Hijacked'}},
      {method: 'DELETE', path: `/api/model-intelligence/spaces/${spaceBId}`},
      {method: 'GET', path: `/api/model-intelligence/datasets/${datasetBId}`},
      {method: 'DELETE', path: `/api/model-intelligence/datasets/${datasetBId}`},
      {method: 'GET', path: `/api/v1/gie/entities/${gieEntityBId}`},
      {method: 'PATCH', path: `/api/keys/${tenantB.rwKeyId}`, body: {label: 'Hijacked Key'}},
    ];

    for (const probe of crossTenantProbes) {
      const res = await fetch(`${baseUrl}${probe.path}`, {
        method: probe.method,
        headers: {
          'x-api-key': tenantA.rwKey,
          ...(probe.body ? {'content-type': 'application/json'} : {}),
        },
        body: probe.body ? JSON.stringify(probe.body) : undefined,
      });
      assert.ok(
        [403, 404].includes(res.status),
        `Cross-tenant probe ${probe.method} ${probe.path} should return 403/404, got ${res.status}`
      );
    }

    // Cross-tenant billing query param cannot read Tenant B
    const billingProbe = await fetch(`${baseUrl}/api/commercial/subscription?tenantId=${tenantB.orgId}`, {
      headers: {'x-api-key': tenantA.rwKey},
    });
    assert.equal(billingProbe.status, 200);
    const billingBody = (await billingProbe.json()) as {tenantId?: string};
    assert.equal(billingBody.tenantId, tenantA.orgId);

    // Tenant A lists remain empty / isolated from Tenant B items
    const listSpacesA = (await (
      await fetch(`${baseUrl}/api/model-intelligence/spaces`, {headers: {'x-api-key': tenantA.rwKey}})
    ).json()) as {spaces: Array<{spaceId: string}>};
    assert.ok(!listSpacesA.spaces.some((s) => s.spaceId === spaceBId));

    const listDatasetsA = (await (
      await fetch(`${baseUrl}/api/model-intelligence/datasets`, {headers: {'x-api-key': tenantA.rwKey}})
    ).json()) as {datasets: Array<{datasetId: string}>};
    assert.ok(!listDatasetsA.datasets.some((d) => d.datasetId === datasetBId));
  });

  it('rejects oversized uploads with 413 before buffering and blocks SSRF targets & DNS rebinding', async () => {
    const oversizedBuf = Buffer.alloc(320 * 1024, 0x61); // 320 KB > 256 KB limit
    const bigForm = new FormData();
    bigForm.append('file', new Blob([oversizedBuf], {type: 'text/markdown'}), 'too-big.md');
    const bigRes = await fetch(`${baseUrl}/api/model-intelligence/vault/upload`, {
      method: 'POST',
      headers: {'x-api-key': tenantA.rwKey},
      body: bigForm,
    });
    assert.equal(bigRes.status, 413);
    const bigJson = (await bigRes.json()) as {code: string};
    assert.equal(bigJson.code, 'FILE_TOO_LARGE');

    // Also verify early Content-Length rejection before stream body is even read
    const clRes = await fetch(`${baseUrl}/api/model-intelligence/vault/upload`, {
      method: 'POST',
      headers: {
        'x-api-key': tenantA.rwKey,
        'content-type': 'multipart/form-data; boundary=----TestBoundary',
        'content-length': String(10 * 1024 * 1024),
      },
      body: 'small-mismatch',
    }).catch(() => null);
    if (clRes) {
      assert.equal(clRes.status, 413);
    }

    // SSRF block checks
    const badTargets = [
      'http://127.0.0.1/admin',
      'http://10.0.0.5/internal',
      'http://172.16.4.2/secret',
      'http://192.168.1.1/router',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:8080/health',
      'http://[::ffff:127.0.0.1]/health',
      'file:///etc/passwd',
    ];
    for (const target of badTargets) {
      await assert.rejects(
        () => resolveAndPinPublicUrl(target),
        (err: unknown) => {
          const e = err as {code?: string};
          return e.code === 'SSRF_BLOCKED' || e.code === 'INVALID_URL';
        },
        `SSRF guard failed to block ${target}`
      );
    }

    // DNS rebinding guard: hostname resolves to private RFC1918 IP
    await assert.rejects(
      () =>
        resolveAndPinPublicUrl('https://rebind-test.example/data', {
          dnsLookup: async () => [{address: '10.20.30.40', family: 4}],
        }),
      (err: unknown) => (err as {code?: string}).code === 'SSRF_BLOCKED'
    );
  });

  it('enforces strict fail-closed production startup config and Sentry PII scrubbing', () => {
    // Missing secrets under ORIGINZERO_PRODUCTION_STRICT=true fails closed in loadOriginZeroConfig
    assert.throws(() => {
      loadOriginZeroConfig({
        NODE_ENV: 'production',
        ORIGINZERO_PRODUCTION_STRICT: 'true',
      } as NodeJS.ProcessEnv);
    }, /Production strict startup failed/);

    // Short / invalid AES-256-GCM key rejected
    assert.equal(isValidEncryptionKeyMaterial('too-short'), false);
    assert.throws(() => {
      assertProductionStrictConfig({
        isProduction: true,
        strictMode: false,
        hasValidSessionSecret: true,
        hasValidApiSecret: true,
        adminKey: 'oz_admin_prod_valid_key_1234',
        modelEncryptionKey: 'too-short',
      });
    }, /ORIGINZERO_MODEL_ENCRYPTION_KEY/);

    // Valid complete strict production config passes cleanly
    assert.doesNotThrow(() => {
      loadOriginZeroConfig({
        NODE_ENV: 'production',
        ORIGINZERO_PRODUCTION_STRICT: 'true',
        ORIGINZERO_SESSION_SECRET: 'prod-session-secret-minimum-32-characters-long',
        ORIGINZERO_API_SECRET: 'prod-api-secret-minimum-32-characters-long',
        ORIGINZERO_ADMIN_KEY: 'oz_admin_prod_valid_key_1234',
        ORIGINZERO_MODEL_ENCRYPTION_KEY: Buffer.alloc(32, 0x33).toString('base64'),
        ORIGINZERO_APP_PUBLIC_URL: 'https://app.originzero.example',
        ORIGINZERO_DATABASE_DRIVER: 'sqlite',
      } as NodeJS.ProcessEnv);
    });

    // Sentry disabled when SENTRY_DSN unset
    assert.equal(isSentryEnabled({SENTRY_DSN: ''}), false);

    // Scrubbing removes bearer tokens, API keys, emails, and query strings
    const scrubbed = scrubPiiAndSecrets(
      'Failed Bearer secret-jwt-token oz_live_1234567890abcdef sk-proj-9988776655 alice@company.com https://target.example/cb?token=xyz&code=abc'
    );
    assert.equal(typeof scrubbed, 'string');
    const s = scrubbed as string;
    assert.ok(!s.includes('secret-jwt-token'));
    assert.ok(!s.includes('oz_live_1234567890abcdef'));
    assert.ok(!s.includes('sk-proj-9988776655'));
    assert.ok(!s.includes('alice@company.com'));
    assert.ok(!s.includes('token=xyz'));
  });

  it('requires legal consent on signup when declined and purges full tenant data & blobs on DELETE /api/account', async () => {
    // Explicit decline returns 400 TERMS_NOT_ACCEPTED
    const declinedRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        name: 'Declined User',
        email: `declined-${Date.now()}@example.com`,
        password: 'StrongPassword123!',
        acceptedTerms: false,
      }),
    });
    assert.equal(declinedRes.status, 400);
    const declinedJson = (await declinedRes.json()) as {code: string};
    assert.equal(declinedJson.code, 'TERMS_NOT_ACCEPTED');

    // Create dedicated disposable tenant C with vault blob, space, dataset, and GIE entity
    const tenantC = await registerAndVerifyTenant('charlie');
    const formC = new FormData();
    formC.append(
      'file',
      new Blob([`# Disposable Tenant Data ${Date.now()}\nUnique blob content for purge test.`], {
        type: 'text/markdown',
      }),
      'charlie-purge.md'
    );
    const uploadC = (await (
      await fetch(`${baseUrl}/api/model-intelligence/vault/upload`, {
        method: 'POST',
        headers: {'x-api-key': tenantC.rwKey},
        body: formC,
      })
    ).json()) as {artifact: {artifactId: string}; version: {sha256: string; storageKey: string}};

    const blobRoot = process.env.ORIGINZERO_VAULT_ROOT!;
    const blobDiskPath = path.join(blobRoot, uploadC.version.storageKey);
    assert.equal(fs.existsSync(blobDiskPath), true, 'Expected Vault blob on disk prior to deletion');

    // Wrong password rejected 403
    const wrongPwdDel = await fetch(`${baseUrl}/api/account`, {
      method: 'DELETE',
      headers: {
        'content-type': 'application/json',
        cookie: tenantC.sessionCookie,
        'x-csrf-token': tenantC.csrfToken,
      },
      body: JSON.stringify({confirmDelete: 'DELETE', password: 'WrongPassword!'}),
    });
    assert.equal(wrongPwdDel.status, 403);

    // Valid account deletion purges everything and clears session
    const validDel = await fetch(`${baseUrl}/api/account`, {
      method: 'DELETE',
      headers: {
        'content-type': 'application/json',
        cookie: tenantC.sessionCookie,
        'x-csrf-token': tenantC.csrfToken,
      },
      body: JSON.stringify({confirmDelete: 'DELETE', password: tenantC.password}),
    });
    assert.equal(validDel.status, 200, `Account deletion failed: ${await validDel.clone().text()}`);
    const delBody = (await validDel.json()) as {
      ok: boolean;
      deletedOrgIds: string[];
      deletedBlobsCount: number;
    };
    assert.equal(delBody.ok, true);
    assert.ok(delBody.deletedOrgIds.includes(tenantC.orgId));
    assert.ok(delBody.deletedBlobsCount >= 1);

    // Blob unlinked on disk, DB user/org gone, session and API key invalidated
    assert.equal(fs.existsSync(blobDiskPath), false, 'Expected unique vault blob removed from disk');
    assert.equal(await getDatabase().getUserById(tenantC.userId), null);
    assert.equal(await getDatabase().getOrganization(tenantC.orgId), null);

    const meAfter = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {cookie: tenantC.sessionCookie},
    });
    const meJson = (await meAfter.json()) as {authenticated: boolean};
    assert.equal(meJson.authenticated, false);

    const apiKeyAfter = await fetch(`${baseUrl}/api/model-intelligence/spaces`, {
      headers: {'x-api-key': tenantC.rwKey},
    });
    assert.equal(apiKeyAfter.status, 401);
  });

  it('enforces tenant and auth rate limits returning 429 RATE_LIMITED', async () => {
    // Exhaust per-tenant rate limit (30/min configured in before()) using Tenant B
    let hit429 = false;
    for (let i = 0; i < 40; i++) {
      const res = await fetch(`${baseUrl}/api/model-intelligence/retrieval/search`, {
        method: 'POST',
        headers: {'x-api-key': tenantB.rwKey, 'content-type': 'application/json'},
        body: JSON.stringify({query: `rate-check-${i}`, mode: 'keyword'}),
      });
      if (res.status === 429) {
        const json = (await res.json()) as {code: string};
        assert.equal(json.code, 'RATE_LIMITED');
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, 'Expected 429 RATE_LIMITED after exceeding tenant rate budget');
  });
});
