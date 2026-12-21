/**
 * OriginZero GIE Route Security Tests — Feature-Flag Fail-Closed Gate,
 * Authentication Enforcement, Tenant Isolation, and Cross-Tenant Merge Guards.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import express, {type NextFunction, type Request, type Response} from 'express';
import {
  CORE_NAMESPACE_URI,
  EntityService,
  EntityStore,
  OntologyService,
  OntologyStore,
  createGieRouter,
} from '../server/global-intelligence/index.ts';
import type {TenantContext} from '../server/types.ts';

function buildSecuredGieTestServer() {
  const db = new DatabaseSync(':memory:');
  const ontologyStore = new OntologyStore({sqliteDb: db});
  const ontologyService = new OntologyService(ontologyStore);
  const entityStore = new EntityStore({sqliteDb: db});
  const entityService = new EntityService({store: entityStore, ontologyService});

  const app = express();
  app.use(express.json());

  const tenantsByToken: Record<string, TenantContext> = {
    'tok-alpha-owner': {
      tenantId: 'org_alpha',
      orgId: 'org_alpha',
      userId: 'usr_alpha_owner',
      orgRole: 'owner',
      label: 'Alpha Owner',
      concurrencyLimit: 4,
      authMode: 'customer_session',
    },
    'tok-alpha-viewer': {
      tenantId: 'org_alpha',
      orgId: 'org_alpha',
      userId: 'usr_alpha_viewer',
      orgRole: 'viewer',
      label: 'Alpha Viewer',
      concurrencyLimit: 4,
      authMode: 'customer_session',
    },
    'tok-beta-owner': {
      tenantId: 'org_beta',
      orgId: 'org_beta',
      userId: 'usr_beta_owner',
      orgRole: 'owner',
      label: 'Beta Owner',
      concurrencyLimit: 4,
      authMode: 'customer_session',
    },
  };

  const requireAuth = (req: Request & {tenant?: TenantContext}, res: Response, next: NextFunction) => {
    const auth = req.header('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const tenant = tenantsByToken[token];
    if (!tenant) {
      return res.status(401).json({error: 'Authentication required.', code: 'UNAUTHORIZED'});
    }
    req.tenant = tenant;
    return next();
  };

  app.use('/api/v1/gie', requireAuth, createGieRouter(ontologyService, {entityService}));

  return {app, db};
}

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('GIE Route Security: Inert 503 when ORIGINZERO_GIE_ENABLED is off & requires auth', async () => {
  const prevFlag = process.env.ORIGINZERO_GIE_ENABLED;
  delete process.env.ORIGINZERO_GIE_ENABLED;
  const {app, db} = buildSecuredGieTestServer();

  try {
    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      const unauth = await fetch(`${baseUrl}/api/v1/gie/entities`);
      assert.strictEqual(unauth.status, 401);

      // Authenticated with GIE disabled -> 503 fail-closed
      const disabled = await fetch(`${baseUrl}/api/v1/gie/entities`, {
        headers: {Authorization: 'Bearer tok-alpha-owner'},
      });
      assert.strictEqual(disabled.status, 503);
      const body = (await disabled.json()) as {code?: string};
      assert.strictEqual(body.code, 'GIE_DISABLED');
    });
  } finally {
    if (prevFlag !== undefined) process.env.ORIGINZERO_GIE_ENABLED = prevFlag;
    else delete process.env.ORIGINZERO_GIE_ENABLED;
    db.close();
  }
});

test('GIE Route Security: Enforces strict tenant isolation, body tenantId immunity, and role guards', async () => {
  const prevFlag = process.env.ORIGINZERO_GIE_ENABLED;
  process.env.ORIGINZERO_GIE_ENABLED = 'true';
  const {app, db} = buildSecuredGieTestServer();

  try {
    await withServer(app, async (baseUrl) => {
      // Tenant Alpha creates an entity (attempting to pass spoofed tenantId in body must be ignored)
      const createA = await fetch(`${baseUrl}/api/v1/gie/entities`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-alpha-owner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tenantId: 'org_beta',
          tenantScope: 'tenant:org_beta',
          entityTypeUri: `${CORE_NAMESPACE_URI}Company`,
          canonicalName: 'Alpha Private Labs Inc.',
        }),
      });
      assert.strictEqual(createA.status, 201);
      const bodyA = (await createA.json()) as {entity: {entityId: string; tenantScope: string}};
      assert.strictEqual(bodyA.entity.tenantScope, 'tenant:org_alpha');
      const alphaEntityId = bodyA.entity.entityId;

      // Tenant Beta cannot read Tenant Alpha's entity (fails closed 404)
      const crossRead = await fetch(`${baseUrl}/api/v1/gie/entities/${alphaEntityId}`, {
        headers: {Authorization: 'Bearer tok-beta-owner'},
      });
      assert.strictEqual(crossRead.status, 404);

      // Tenant Beta cannot add an alias to Tenant Alpha's entity
      const crossAlias = await fetch(`${baseUrl}/api/v1/gie/entities/${alphaEntityId}/aliases`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-beta-owner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({aliasText: 'Hijacked Alias'}),
      });
      assert.strictEqual(crossAlias.status, 404);

      // Tenant Beta creates its own entity, then tries to merge Alpha's entity into Beta's -> fails closed 404
      const createB = await fetch(`${baseUrl}/api/v1/gie/entities`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-beta-owner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entityTypeUri: `${CORE_NAMESPACE_URI}Company`,
          canonicalName: 'Beta Ventures Ltd.',
        }),
      });
      assert.strictEqual(createB.status, 201);
      const bodyB = (await createB.json()) as {entity: {entityId: string}};

      const crossMerge = await fetch(`${baseUrl}/api/v1/gie/entities/merge`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-beta-owner',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          survivingEntityId: bodyB.entity.entityId,
          absorbedEntityId: alphaEntityId,
          reason: 'Cross-tenant probe attempt',
        }),
      });
      assert.strictEqual(crossMerge.status, 404);

      // Viewer role in Tenant Alpha cannot merge or split
      const viewerMerge = await fetch(`${baseUrl}/api/v1/gie/entities/merge`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-alpha-viewer',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          survivingEntityId: alphaEntityId,
          absorbedEntityId: alphaEntityId,
          reason: 'Unauthorized viewer merge',
        }),
      });
      assert.strictEqual(viewerMerge.status, 403);
    });
  } finally {
    if (prevFlag !== undefined) process.env.ORIGINZERO_GIE_ENABLED = prevFlag;
    else delete process.env.ORIGINZERO_GIE_ENABLED;
    db.close();
  }
});
