import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import {createOriginZeroApp} from '../server.ts';
import {loadOriginZeroConfig} from '../server/config/env.ts';
import {persistentDb} from '../server/db/persistentDb.ts';
import type {DispatchTokenHookPayload} from '../server/security/customerAuth.ts';

function extractCookieValue(setCookieHeader: string | null, cookieName: string): string | null {
  if (!setCookieHeader) return null;
  const parts = setCookieHeader.split(';')[0]?.trim() || '';
  const eqIdx = parts.indexOf('=');
  if (eqIdx <= 0) return null;
  if (parts.slice(0, eqIdx) !== cookieName) return null;
  return `${cookieName}=${parts.slice(eqIdx + 1)}`;
}

function buildStripeSignatureHeader(rawBody: string, secret: string, tsSec?: number): string {
  const timestamp = tsSec ?? Math.floor(Date.now() / 1000);
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

test('SaaS Platform & Phase B: Auth, Verification, Reset, Sessions, CSRF, Cross-Tenant Isolation, Legacy Keys, Telemetry & Billing', async () => {
  const dispatchedTokens: DispatchTokenHookPayload[] = [];
  const webhookSecret = 'whsec_test_originzero_secret_0123456789abcdef';
  const adminKey = 'saas-test-admin-key-0123456789abcdef';

  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: adminKey,
      ORIGINZERO_SESSION_SECRET: 'saas-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'saas-test-api-secret-0123456789abcdef',
      STRIPE_WEBHOOK_SECRET: webhookSecret,
      ORIGINZERO_APP_PUBLIC_URL: 'https://originzero.test',
    },
    ['node', 'server.ts']
  );

  const targetServer = http.createServer((req, res) => {
    if (req.url === '/article') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`
        <!doctype html>
        <html>
          <head><title>OriginZero SaaS Verification Page</title></head>
          <body>
            <article>
              <h1>OriginZero Verification Article</h1>
              <p>This verification document validates live HTTP retrieval, semantic HTML extraction quality scoring, request history persistence, and per-project analytics counters across the entire pipeline.</p>
              <p>Every request is traced through GHOST, LITE, EDGE, LIVE, and SIR intelligence records with complete tenant isolation, immutable audit trails, and real-time latency accounting.</p>
              <p>Teams rely on OriginZero to deliver clean Markdown payloads directly from modern websites without brittle selectors or stale snapshots.</p>
            </article>
          </body>
        </html>
      `);
      return;
    }
    res.writeHead(404, {'Content-Type': 'text/plain'});
    res.end('Not found');
  });

  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = (targetServer.address() as AddressInfo).port;
  const targetUrl = `http://127.0.0.1:${targetPort}/article`;

  const {app, engine, authRegistry, customerAuth, tenantRateLimiter} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    allowLoopbackForTests: true,
    onDispatchAuthToken: (payload) => {
      dispatchedTokens.push(payload);
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = crypto.randomUUID().slice(0, 8);
  const emailA = `founder-${suffix}@originzero.test`;
  const emailB = `peer-${suffix}@originzero.test`;
  const passwordInitial = 'StrongPass!2026A';
  const passwordUpdated = 'RotatedPass!2026B';

  try {
    // 0. Unauthenticated access to protected routes must be rejected
    for (const protectedPath of ['/api/auth/me', '/api/projects', '/api/requests', '/api/overview', '/api/settings']) {
      const unauthRes = await fetch(`${baseUrl}${protectedPath}`);
      assert.equal(unauthRes.status, 401, `Expected 401 for unauthenticated GET ${protectedPath}`);
    }

    // 1. Weak password rejected (400)
    const weakRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Founder Test',
        email: emailA,
        password: 'short',
      }),
    });
    assert.equal(weakRegRes.status, 400);

    // 2. Register Customer A -> HttpOnly cookie + CSRF + default org + FREE subscription + verification token
    const regARes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Founder Alice',
        email: emailA,
        password: passwordInitial,
        organizationName: `Acme Labs ${suffix}`,
      }),
    });
    assert.equal(regARes.status, 201);
    const setCookieA = regARes.headers.get('set-cookie') || '';
    assert.ok(setCookieA.includes('HttpOnly'), 'Session cookie must set HttpOnly');
    let cookieA = extractCookieValue(setCookieA, 'oz_customer_sess')!;
    assert.ok(cookieA, 'Expected oz_customer_sess HttpOnly cookie on register');
    const regAJson = (await regARes.json()) as {
      user: {id: string; email: string; emailVerified: boolean; defaultOrgId: string};
      organization: {orgId: string; name: string};
      csrfToken: string;
      verificationEmailSent: boolean;
    };
    assert.ok(regAJson.user?.id);
    assert.equal(regAJson.user.emailVerified, false);
    let csrfA = regAJson.csrfToken;
    const orgIdA = regAJson.organization.orgId;
    assert.ok(csrfA.length >= 16);

    // 3. Duplicate registration rejected (409)
    const dupRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Founder Alice',
        email: emailA,
        password: passwordInitial,
      }),
    });
    assert.equal(dupRegRes.status, 409);

    // 4. Verify Email via single-use dispatched verification token
    const verifyTokenEntry = dispatchedTokens.find(
      (d) => d.email === emailA && d.purpose === 'email_verification'
    );
    assert.ok(verifyTokenEntry?.token, 'Expected verification token dispatched on registration');

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: verifyTokenEntry.token}),
    });
    assert.equal(verifyRes.status, 200);

    // Token replay must fail (single-use)
    const replayVerifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: verifyTokenEntry.token}),
    });
    assert.equal(replayVerifyRes.status, 400);

    // GET /api/auth/me reflects emailVerified: true and never exposes sensitive hashes
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: cookieA},
    });
    assert.equal(meRes.status, 200);
    const meText = await meRes.text();
    assert.equal(meText.includes('passwordHash'), false);
    assert.equal(meText.includes('password_hash'), false);
    const meJson = JSON.parse(meText) as {
      authenticated: boolean;
      user: {emailVerified: boolean};
      organizations: Array<{orgId: string}>;
      onboarding: {hasProject: boolean; hasApiKey: boolean; hasSuccessfulRequest: boolean};
    };
    assert.equal(meJson.authenticated, true);
    assert.equal(meJson.user.emailVerified, true);
    assert.equal(meJson.organizations.length, 1);
    assert.equal(meJson.onboarding.hasProject, false);

    // 4b. Verify expired session cookie is rejected cleanly (401)
    const expiredRawToken = `oz_csess_expired_${crypto.randomBytes(24).toString('base64url')}`;
    const expiredTokenHash = crypto
      .createHmac('sha256', cfg.auth.sessionSecret)
      .update(expiredRawToken)
      .digest('hex');
    persistentDb.saveCustomerSession({
      sessionId: `sess_exp_${suffix}`,
      userId: regAJson.user.id,
      tokenHash: expiredTokenHash,
      activeOrgId: orgIdA,
      csrfToken: 'csrf_expired_check',
      userAgent: null,
      ipAddress: null,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const expiredSessRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: `oz_customer_sess=${expiredRawToken}`},
    });
    assert.equal(expiredSessRes.status, 401);

    // 5. Forgot Password non-enumeration & Password Reset invalidates prior sessions
    const unknownForgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: `nonexistent-${suffix}@originzero.test`}),
    });
    assert.equal(unknownForgotRes.status, 200);
    const unknownForgotJson = (await unknownForgotRes.json()) as {ok: boolean; message: string};

    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: emailA}),
    });
    assert.equal(forgotRes.status, 200);
    const knownForgotJson = (await forgotRes.json()) as {ok: boolean; message: string};
    assert.equal(knownForgotJson.message, unknownForgotJson.message);

    const resetTokenEntry = dispatchedTokens.find(
      (d) => d.email === emailA && d.purpose === 'password_reset'
    );
    assert.ok(resetTokenEntry?.token, 'Expected password reset token dispatched');

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: resetTokenEntry.token, password: passwordUpdated}),
    });
    assert.equal(resetRes.status, 200);

    // Old session cookieA must now be rejected on protected routes
    const oldSessRes = await fetch(`${baseUrl}/api/projects`, {
      headers: {Cookie: cookieA},
    });
    assert.equal(oldSessRes.status, 401);

    // Invalid login rejected
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: emailA, password: passwordInitial}),
    });
    assert.equal(badLoginRes.status, 401);

    // Login with updated password preserves existing single organization (no duplicate tenants!)
    const loginARes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: emailA, password: passwordUpdated}),
    });
    assert.equal(loginARes.status, 200);
    cookieA = extractCookieValue(loginARes.headers.get('set-cookie'), 'oz_customer_sess')!;
    assert.ok(cookieA);
    const loginAJson = (await loginARes.json()) as {
      csrfToken: string;
      organizations: Array<{orgId: string}>;
    };
    csrfA = loginAJson.csrfToken;
    assert.equal(loginAJson.organizations.length, 1);
    assert.equal(loginAJson.organizations[0].orgId, orgIdA);

    // Logout & Session Revocation check
    const tempLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: emailA, password: passwordUpdated}),
    });
    assert.equal(tempLoginRes.status, 200);
    const tempCookie = extractCookieValue(tempLoginRes.headers.get('set-cookie'), 'oz_customer_sess')!;
    const tempLoginJson = (await tempLoginRes.json()) as {csrfToken: string};

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {Cookie: tempCookie, 'X-CSRF-Token': tempLoginJson.csrfToken},
    });
    assert.equal(logoutRes.status, 200);
    const revokedMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: tempCookie},
    });
    assert.equal(revokedMeRes.status, 401);

    // 6. CSRF check on mutating cookie routes
    const noCsrfProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({name: 'No CSRF Project', environment: 'development'}),
    });
    assert.equal(noCsrfProjRes.status, 403);

    // Create Project #1 and Project #2 (reaches FREE plan cap of 2 projects)
    const createProj1Res = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Primary Scraper',
        environment: 'production',
      }),
    });
    assert.equal(createProj1Res.status, 201);

    const createProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Staging Crawler',
        environment: 'development',
      }),
    });
    assert.equal(createProjRes.status, 201);
    const projJson = (await createProjRes.json()) as {
      project: {projectId: string; name: string; environment: string};
    };
    const projectIdA = projJson.project.projectId;
    assert.ok(projectIdA.startsWith('proj_'));

    const createProj3Res = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({name: 'Third Project', environment: 'production'}),
    });
    assert.equal(createProj3Res.status, 201);

    // Exceeding FREE plan project limit (4th project) must fail with 403 PLAN_LIMIT_REACHED
    const limitProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({name: 'Fourth Project', environment: 'production'}),
    });
    assert.equal(limitProjRes.status, 403);

    // 7. Issue API Keys (development -> oz_test_), rename, and rotate
    const devKeyRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        label: 'Dev Worker Key',
        projectId: projectIdA,
        environment: 'development',
      }),
    });
    assert.equal(devKeyRes.status, 201);
    const devKeyJson = (await devKeyRes.json()) as {
      keyId: string;
      apiKey: string;
      keyPrefix: string;
      environment: string;
    };
    assert.ok(devKeyJson.apiKey.startsWith('oz_test_'));
    assert.equal(devKeyJson.environment, 'development');

    // Rename key
    const renameKeyRes = await fetch(`${baseUrl}/api/keys/${devKeyJson.keyId}`, {
      method: 'PATCH',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Staging Worker Key'}),
    });
    assert.equal(renameKeyRes.status, 200);

    // Rotate key -> old key immediately invalidated (401), new key works
    const rotateKeyRes = await fetch(`${baseUrl}/api/keys/${devKeyJson.keyId}/rotate`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
    });
    assert.equal(rotateKeyRes.status, 201);
    const rotatedKeyJson = (await rotateKeyRes.json()) as {
      keyId: string;
      apiKey: string;
      rotatedFromKeyId: string;
      revokedPrevious: boolean;
    };
    assert.equal(rotatedKeyJson.rotatedFromKeyId, devKeyJson.keyId);
    assert.equal(rotatedKeyJson.revokedPrevious, true);
    assert.notEqual(rotatedKeyJson.apiKey, devKeyJson.apiKey);

    const staleKeyAttempt = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${devKeyJson.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: targetUrl, policy: 'fast'}),
    });
    assert.equal(staleKeyAttempt.status, 401);

    // 8. Real Loopback Retrieval using rotated API key -> verify Explorer, Trace, Overview & Analytics
    const retrieveRes = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rotatedKeyJson.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: targetUrl, policy: 'balanced'}),
    });
    assert.equal(retrieveRes.status, 200);
    const retrieveJson = (await retrieveRes.json()) as {
      requestId: string;
      httpStatus: number;
      markdown: string;
      structuredJson?: Record<string, unknown>;
      decision: {resultStatus: string};
    };
    assert.equal(retrieveJson.httpStatus, 200);
    assert.equal(retrieveJson.decision.resultStatus, 'success');
    assert.ok(
      retrieveJson.markdown.includes('live HTTP retrieval') ||
        String(retrieveJson.structuredJson?.title || '').includes('OriginZero')
    );

    // Legacy customer API key compatibility (pre-org key without orgId/projectId)
    const legacyKey = authRegistry.issueTenantApiKey(`Legacy Tenant ${suffix}`);
    assert.ok(legacyKey.apiKey.startsWith('oz_live_'));
    const legacyRetrieveRes = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${legacyKey.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: targetUrl, policy: 'lowest_latency'}),
    });
    assert.equal(legacyRetrieveRes.status, 200);

    // Explorer list scoped to User A's project
    const explorerRes = await fetch(
      `${baseUrl}/api/requests?projectId=${encodeURIComponent(projectIdA)}`,
      {headers: {Cookie: cookieA}}
    );
    assert.equal(explorerRes.status, 200);
    const explorerJson = (await explorerRes.json()) as {
      total: number;
      items: Array<{requestId: string; projectId: string | null; resultStatus: string}>;
    };
    assert.ok(explorerJson.total >= 1);
    const recorded = explorerJson.items.find((i) => i.requestId === retrieveJson.requestId);
    assert.ok(recorded, 'Expected newly executed retrieval in /api/requests explorer');
    assert.equal(recorded.projectId, projectIdA);

    // Explorer detail trace drawer
    const detailRes = await fetch(
      `${baseUrl}/api/requests/${encodeURIComponent(retrieveJson.requestId)}`,
      {headers: {Cookie: cookieA}}
    );
    assert.equal(detailRes.status, 200);
    const detailJson = (await detailRes.json()) as {
      request: {requestId: string; steps: Array<{step: string}>; markdownPreview: string | null};
    };
    assert.ok(Array.isArray(detailJson.request.steps) && detailJson.request.steps.length > 0);
    assert.ok((detailJson.request.markdownPreview || '').includes('live HTTP retrieval'));

    // Overview & Analytics real aggregations
    const overviewRes = await fetch(`${baseUrl}/api/overview`, {headers: {Cookie: cookieA}});
    assert.equal(overviewRes.status, 200);
    const overviewJson = (await overviewRes.json()) as {
      kpis: {totalRequests: number};
      onboarding: {hasSuccessfulRequest: boolean; hasProject: boolean; hasApiKey: boolean};
    };
    assert.ok(overviewJson.kpis.totalRequests >= 1);
    assert.equal(overviewJson.onboarding.hasSuccessfulRequest, true);
    assert.equal(overviewJson.onboarding.hasProject, true);
    assert.equal(overviewJson.onboarding.hasApiKey, true);

    const analyticsRes = await fetch(`${baseUrl}/api/analytics?days=7`, {
      headers: {Cookie: cookieA},
    });
    assert.equal(analyticsRes.status, 200);
    const analyticsJson = (await analyticsRes.json()) as {
      totalRequests: number;
    };
    assert.ok(analyticsJson.totalRequests >= 1);

    // 9. Cross-tenant isolation: User B cannot view User A's request trace or mutate User A's key/project
    const regBRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Peer Bob',
        email: emailB,
        password: passwordInitial,
      }),
    });
    assert.equal(regBRes.status, 201);
    const cookieB = extractCookieValue(regBRes.headers.get('set-cookie'), 'oz_customer_sess')!;
    const regBJson = (await regBRes.json()) as {csrfToken: string};

    const crossHistoryRes = await fetch(`${baseUrl}/api/requests`, {
      headers: {Cookie: cookieB},
    });
    assert.equal(crossHistoryRes.status, 200);
    const crossHistoryJson = (await crossHistoryRes.json()) as {
      items: Array<{requestId: string}>;
    };
    assert.equal(
      crossHistoryJson.items.some((r) => r.requestId === retrieveJson.requestId),
      false
    );

    const crossDetailRes = await fetch(
      `${baseUrl}/api/requests/${encodeURIComponent(retrieveJson.requestId)}`,
      {headers: {Cookie: cookieB}}
    );
    assert.equal(crossDetailRes.status, 404);

    const crossProjPatchRes = await fetch(`${baseUrl}/api/projects/${projectIdA}`, {
      method: 'PATCH',
      headers: {
        Cookie: cookieB,
        'X-CSRF-Token': regBJson.csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({name: 'Hijacked'}),
    });
    assert.equal(crossProjPatchRes.status, 403);

    const crossRenameKeyRes = await fetch(`${baseUrl}/api/keys/${rotatedKeyJson.keyId}`, {
      method: 'PATCH',
      headers: {
        Cookie: cookieB,
        'X-CSRF-Token': regBJson.csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Hijacked Key'}),
    });
    assert.equal(crossRenameKeyRes.status, 403);

    const crossRotateRes = await fetch(`${baseUrl}/api/keys/${rotatedKeyJson.keyId}/rotate`, {
      method: 'POST',
      headers: {
        Cookie: cookieB,
        'X-CSRF-Token': regBJson.csrfToken,
      },
    });
    assert.equal(crossRotateRes.status, 403);

    const crossRevokeRes = await fetch(`${baseUrl}/api/keys/revoke`, {
      method: 'POST',
      headers: {
        Cookie: cookieB,
        'X-CSRF-Token': regBJson.csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({keyId: rotatedKeyJson.keyId}),
    });
    assert.equal(crossRevokeRes.status, 403);

    // 10. Billing Summary, Fail-Closed Checkout, & Signed Idempotent Webhook Processing
    const billingBeforeRes = await fetch(`${baseUrl}/api/billing/summary`, {
      headers: {Cookie: cookieA},
    });
    assert.equal(billingBeforeRes.status, 200);
    const billingBeforeJson = (await billingBeforeRes.json()) as {
      billingConfigured: boolean;
      subscription: {planCode: string};
      usage: {requestsUsed: number};
    };
    assert.equal(billingBeforeJson.billingConfigured, false);
    assert.equal(billingBeforeJson.subscription.planCode, 'FREE');
    assert.ok(billingBeforeJson.usage.requestsUsed >= 1);

    const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout-intent`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({planCode: 'PRO'}),
    });
    assert.equal(checkoutRes.status, 503);

    const checkoutEventBody = JSON.stringify({
      id: `evt_checkout_${suffix}`,
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: `cus_${suffix}`,
          subscription: `sub_${suffix}`,
          status: 'active',
          metadata: {orgId: orgIdA, planCode: 'PRO'},
        },
      },
    });

    const badSigRes = await fetch(`${baseUrl}/api/webhooks/billing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': 't=1700000000,v1=deadbeef',
      },
      body: checkoutEventBody,
    });
    assert.equal(badSigRes.status, 401);

    const validSigHeader = buildStripeSignatureHeader(checkoutEventBody, webhookSecret);
    const goodWebhookRes = await fetch(`${baseUrl}/api/webhooks/billing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': validSigHeader,
      },
      body: checkoutEventBody,
    });
    assert.equal(goodWebhookRes.status, 200);
    const goodWebhookJson = (await goodWebhookRes.json()) as {
      received: boolean;
      processed: boolean;
      planCode: string;
    };
    assert.equal(goodWebhookJson.received, true);
    assert.equal(goodWebhookJson.processed, true);
    assert.equal(goodWebhookJson.planCode, 'PRO');

    const replayWebhookRes = await fetch(`${baseUrl}/api/webhooks/billing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': validSigHeader,
      },
      body: checkoutEventBody,
    });
    assert.equal(replayWebhookRes.status, 200);
    const replayWebhookJson = (await replayWebhookRes.json()) as {duplicate: boolean};
    assert.equal(replayWebhookJson.duplicate, true);

    const invoiceBody = JSON.stringify({
      id: `evt_inv_${suffix}`,
      type: 'invoice.paid',
      data: {
        object: {
          id: `in_${suffix}`,
          amount_paid: 4900,
          currency: 'usd',
          metadata: {orgId: orgIdA, planCode: 'PRO'},
        },
      },
    });
    const invSig = buildStripeSignatureHeader(invoiceBody, webhookSecret);
    const invWebhookRes = await fetch(`${baseUrl}/api/webhooks/billing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': invSig,
      },
      body: invoiceBody,
    });
    assert.equal(invWebhookRes.status, 200);

    const billingAfterRes = await fetch(`${baseUrl}/api/billing/summary`, {
      headers: {Cookie: cookieA},
    });
    assert.equal(billingAfterRes.status, 200);
    const billingAfterJson = (await billingAfterRes.json()) as {
      subscription: {planCode: string; maxProjects: number};
      invoices: Array<{amountCents: number; status: string}>;
    };
    assert.equal(billingAfterJson.subscription.planCode, 'PRO');
    assert.equal(billingAfterJson.subscription.maxProjects, 15);
    assert.ok(billingAfterJson.invoices.some((i) => i.amountCents === 4900 && i.status === 'paid'));

    // 11. Revoke all sessions for User A -> subsequent /api/auth/me returns 401
    const revokeAllRes = await fetch(`${baseUrl}/api/auth/sessions/revoke-all`, {
      method: 'POST',
      headers: {
        Cookie: cookieA,
        'X-CSRF-Token': csrfA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({keepCurrent: false}),
    });
    assert.equal(revokeAllRes.status, 200);
    const afterRevokeAllMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: cookieA},
    });
    assert.equal(afterRevokeAllMe.status, 401);
  } finally {
    await Promise.allSettled([engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
    server.closeAllConnections?.();
    targetServer.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
  }
});

test('Phase B.1 Security Remediation: Foreign keys, Verified-Email Gate, Logout CSRF, Preview Auth, Rotation Quota, RBAC, Benchmark Isolation & Cleanup', async () => {
  // 1. SQLite foreign_key_list (including audit_logs), unique org slug & orphan write rejection
  const expectedFkTables = [
    'organizations',
    'organization_members',
    'projects',
    'customer_sessions',
    'auth_tokens',
    'subscriptions',
    'invoices',
    'api_keys',
    'audit_logs',
  ];
  for (const tbl of expectedFkTables) {
    const fks = persistentDb.getTableForeignKeys(tbl);
    assert.ok(fks.length > 0, `Expected foreign keys enabled on table ${tbl}`);
  }
  assert.throws(
    () => {
      persistentDb.createProject({
        projectId: `proj_orphan_${crypto.randomUUID().slice(0, 8)}`,
        orgId: 'org_nonexistent_fk_check',
        name: 'Orphan Project',
        environment: 'development',
      });
    },
    /FOREIGN KEY constraint failed/i
  );

  // Registration transaction atomicity: rolling back mid-registration leaves zero orphan rows
  const rbSuffix = crypto.randomUUID().slice(0, 8);
  const rbEmail = `rollback-${rbSuffix}@originzero.test`;
  const rbUserId = `usr_rb_${rbSuffix}`;
  const rbOrgId = `org_rb_${rbSuffix}`;
  assert.throws(() => {
    persistentDb.runInTransaction(() => {
      persistentDb.createUser({
        id: rbUserId,
        email: rbEmail,
        name: 'Rollback User',
        passwordHash: 'scrypt$salt$hash',
        role: 'customer',
        emailVerified: false,
        defaultOrgId: rbOrgId,
      });
      persistentDb.createOrganizationWithOwner({
        orgId: rbOrgId,
        name: `Rollback Org ${rbSuffix}`,
        slug: `rollback-org-${rbSuffix}`,
        ownerUserId: rbUserId,
      });
      throw new Error('simulated_mid_registration_failure');
    });
  }, /simulated_mid_registration_failure/);
  assert.equal(persistentDb.getUserByEmail(rbEmail), null);
  assert.equal(persistentDb.getOrganization(rbOrgId), null);

  // 2. Preview auth hardening:
  // 2a. Production ignores ORIGINZERO_ALLOW_PREVIEW_AUTH=true
  const prodIgnorePreviewCfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ALLOW_PREVIEW_AUTH: 'true',
      ORIGINZERO_ADMIN_KEY: 'b1-prod-admin-key-0123456789abcdef',
      ORIGINZERO_SESSION_SECRET: 'b1-prod-sess-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'b1-prod-api-secret-0123456789abcdef',
    },
    ['node', 'server.ts']
  );
  assert.equal(prodIgnorePreviewCfg.auth.allowPreviewAuth, false);

  // 2b. Non-production defaults ORIGINZERO_ALLOW_PREVIEW_AUTH=false
  const devCfg = loadOriginZeroConfig({NODE_ENV: 'development'}, ['node', 'server.ts']);
  assert.equal(devCfg.auth.allowPreviewAuth, false);
  const devBundle = await createOriginZeroApp({
    config: devCfg,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const devServer = http.createServer(devBundle.app);
  await new Promise<void>((resolve) => devServer.listen(0, '127.0.0.1', resolve));
  const devBaseUrl = `http://127.0.0.1:${(devServer.address() as AddressInfo).port}`;
  try {
    const previewRes = await fetch(`${devBaseUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(previewRes.status, 403);
    const previewJson = (await previewRes.json()) as {code: string};
    assert.equal(previewJson.code, 'PREVIEW_AUTH_DISABLED');
  } finally {
    await Promise.allSettled([
      devBundle.engine.close(),
      devBundle.customerAuth.close(),
      devBundle.tenantRateLimiter.close(),
    ]);
    devServer.closeAllConnections?.();
    await new Promise<void>((resolve) => devServer.close(() => resolve()));
  }

  // 2c. Explicit dev ORIGINZERO_ALLOW_PREVIEW_AUTH=true can mint oz_test_, never oz_live_, and cannot access billing/settings
  const devPreviewCfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'development',
      ORIGINZERO_ALLOW_PREVIEW_AUTH: 'true',
    },
    ['node', 'server.ts']
  );
  assert.equal(devPreviewCfg.auth.allowPreviewAuth, true);
  const devPreviewBundle = await createOriginZeroApp({
    config: devPreviewCfg,
    skipVite: true,
    enableRegistryScheduler: false,
  });
  const devPreviewServer = http.createServer(devPreviewBundle.app);
  await new Promise<void>((resolve) => devPreviewServer.listen(0, '127.0.0.1', resolve));
  const devPreviewBaseUrl = `http://127.0.0.1:${(devPreviewServer.address() as AddressInfo).port}`;
  try {
    const sessRes = await fetch(`${devPreviewBaseUrl}/api/auth/session`, {method: 'POST'});
    assert.equal(sessRes.status, 201);
    const sessJson = (await sessRes.json()) as {token: string};
    assert.ok(sessJson.token);

    const devKeyRes = await fetch(`${devPreviewBaseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessJson.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Preview Dev Key', environment: 'development'}),
    });
    assert.equal(devKeyRes.status, 201);
    const devKeyJson = (await devKeyRes.json()) as {apiKey: string};
    assert.ok(devKeyJson.apiKey.startsWith('oz_test_'));

    const prodKeyDenied = await fetch(`${devPreviewBaseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessJson.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Preview Live Key', environment: 'production'}),
    });
    assert.equal(prodKeyDenied.status, 403);

    assert.equal(
      (
        await fetch(`${devPreviewBaseUrl}/api/billing/summary`, {
          headers: {Authorization: `Bearer ${sessJson.token}`},
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${devPreviewBaseUrl}/api/settings`, {
          headers: {Authorization: `Bearer ${sessJson.token}`},
        })
      ).status,
      403
    );
  } finally {
    await Promise.allSettled([
      devPreviewBundle.engine.close(),
      devPreviewBundle.customerAuth.close(),
      devPreviewBundle.tenantRateLimiter.close(),
    ]);
    devPreviewServer.closeAllConnections?.();
    await new Promise<void>((resolve) => devPreviewServer.close(() => resolve()));
  }

  // 3. Full Phase B.1 SaaS security flows in production mode with deterministic loopback target
  const targetServer = http.createServer((req, res) => {
    if (req.url === '/doc') {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(
        '<!doctype html><html><head><title>B1 Verification Doc</title></head><body><main><h1>Phase B.1 Security Target</h1><p>This controlled HTML response tests verified customer retrieval, legacy oz_live_ key compatibility, and project-scoped request trace isolation cleanly without external network dependency.</p></main></body></html>'
      );
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });
  await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetUrl = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}/doc`;

  const dispatchedTokens: DispatchTokenHookPayload[] = [];
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: 'b1-test-admin-key-0123456789abcdef',
      ORIGINZERO_SESSION_SECRET: 'b1-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'b1-test-api-secret-0123456789abcdef',
      ORIGINZERO_APP_PUBLIC_URL: 'https://originzero.test',
    },
    ['node', 'server.ts']
  );

  const {app, engine, authRegistry, customerAuth, tenantRateLimiter} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    allowLoopbackForTests: true,
    onDispatchAuthToken: (payload) => dispatchedTokens.push(payload),
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = crypto.randomUUID().slice(0, 8);
  const ownerEmail = `b1-owner-${suffix}@originzero.test`;
  const memberEmail = `b1-member-${suffix}@originzero.test`;
  const password = 'StrongPass!2026B1';

  try {
    // Register unverified owner
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'B1 Owner',
        email: ownerEmail,
        password,
        organizationName: `B1 Org ${suffix}`,
      }),
    });
    assert.equal(regRes.status, 201);
    const ownerCookie = extractCookieValue(regRes.headers.get('set-cookie'), 'oz_customer_sess')!;
    const regJson = (await regRes.json()) as {
      user: {id: string; emailVerified: boolean};
      organization: {orgId: string; slug: string};
      csrfToken: string;
    };
    assert.equal(regJson.user.emailVerified, false);
    const ownerCsrf = regJson.csrfToken;
    const orgId = regJson.organization.orgId;

    // Duplicate organization slug is rejected by SQLite UNIQUE index
    assert.throws(() => {
      persistentDb.createOrganizationWithOwner({
        orgId: `org_dup_slug_${suffix}`,
        name: 'Duplicate Slug Org',
        slug: regJson.organization.slug,
        ownerUserId: regJson.user.id,
      });
    }, /UNIQUE constraint failed/i);

    // 3a. Unverified email blocked on control-plane routes AND retrieval routes (403 EMAIL_NOT_VERIFIED)
    const unverifiedChecks: Array<{method: string; path: string; body?: unknown}> = [
      {method: 'POST', path: '/api/projects', body: {name: 'Blocked Proj', environment: 'development'}},
      {method: 'POST', path: '/api/keys', body: {label: 'Blocked Key'}},
      {method: 'GET', path: '/api/billing/summary'},
      {method: 'POST', path: '/api/billing/checkout-intent', body: {planCode: 'PRO'}},
      {method: 'PATCH', path: '/api/settings', body: {name: 'Still Blocked'}},
      {method: 'POST', path: '/api/keys/revoke', body: {keyId: 'key_fake'}},
      {method: 'POST', path: '/api/retrieve', body: {url: targetUrl, policy: 'lowest_latency'}},
    ];
    for (const chk of unverifiedChecks) {
      const r = await fetch(`${baseUrl}${chk.path}`, {
        method: chk.method,
        headers: {
          Cookie: ownerCookie,
          'X-CSRF-Token': ownerCsrf,
          ...(chk.body ? {'Content-Type': 'application/json'} : {}),
        },
        body: chk.body ? JSON.stringify(chk.body) : undefined,
      });
      assert.equal(r.status, 403, `Expected 403 EMAIL_NOT_VERIFIED for ${chk.method} ${chk.path}`);
      const j = (await r.json()) as {code: string};
      assert.equal(j.code, 'EMAIL_NOT_VERIFIED');
    }

    // Legacy oz_live_ API key remains operational on /api/retrieve without customer email verification
    const legacyB1Key = authRegistry.issueTenantApiKey(`Legacy B1 ${suffix}`);
    assert.ok(legacyB1Key.apiKey.startsWith('oz_live_'));
    const legacyRetrieveRes = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${legacyB1Key.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: targetUrl, policy: 'lowest_latency'}),
    });
    assert.equal(legacyRetrieveRes.status, 200);

    // 3b. Single-active-token invalidation on resend-verification
    const firstVerifyToken = dispatchedTokens.find(
      (d) => d.email === ownerEmail && d.purpose === 'email_verification'
    )?.token;
    assert.ok(firstVerifyToken);

    const resendRes = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
      },
    });
    assert.equal(resendRes.status, 200);

    const verifyTokensForOwner = dispatchedTokens.filter(
      (d) => d.email === ownerEmail && d.purpose === 'email_verification'
    );
    assert.equal(verifyTokensForOwner.length, 2);
    const secondVerifyToken = verifyTokensForOwner[1].token;

    // First token must now be invalid (400)
    const staleVerifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: firstVerifyToken}),
    });
    assert.equal(staleVerifyRes.status, 400);

    // Second token succeeds (200)
    const goodVerifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: secondVerifyToken}),
    });
    assert.equal(goodVerifyRes.status, 200);

    // Verified customer session succeeds on /api/retrieve (and produces an org-level trace with projectId=null)
    const orgLevelRetrieve = await fetch(`${baseUrl}/api/retrieve`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: targetUrl, policy: 'lowest_latency'}),
    });
    assert.equal(orgLevelRetrieve.status, 200);
    const orgLevelRetrieveJson = (await orgLevelRetrieve.json()) as {requestId: string};

    // 3c. POST /api/auth/logout rejects missing CSRF and preserves session until valid CSRF
    const badLogoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {Cookie: ownerCookie},
    });
    assert.equal(badLogoutRes.status, 403);
    const badLogoutJson = (await badLogoutRes.json()) as {code: string};
    assert.equal(badLogoutJson.code, 'CSRF_FORBIDDEN');

    const stillLoggedInRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: ownerCookie},
    });
    assert.equal(stillLoggedInRes.status, 200);

    const tempLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: ownerEmail, password}),
    });
    assert.equal(tempLogin.status, 200);
    const tempCookie = extractCookieValue(tempLogin.headers.get('set-cookie'), 'oz_customer_sess')!;
    const tempCsrf = ((await tempLogin.json()) as {csrfToken: string}).csrfToken;

    const validLogoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {Cookie: tempCookie, 'X-CSRF-Token': tempCsrf},
    });
    assert.equal(validLogoutRes.status, 200);
    const afterLogoutMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: tempCookie},
    });
    assert.equal(afterLogoutMe.status, 401);

    // 3d. Project-scoped API key isolation & full control-plane lockouts
    const projARes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({name: 'Project Alpha', environment: 'development'}),
    });
    assert.equal(projARes.status, 201);
    const projA = ((await projARes.json()) as {project: {projectId: string}}).project.projectId;

    const projBRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({name: 'Project Beta', environment: 'development'}),
    });
    assert.equal(projBRes.status, 201);
    const projB = ((await projBRes.json()) as {project: {projectId: string}}).project.projectId;

    const keyARes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Alpha Key', projectId: projA, environment: 'development'}),
    });
    assert.equal(keyARes.status, 201);
    const keyA = (await keyARes.json()) as {keyId: string; apiKey: string};

    const keyBRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Beta Key', projectId: projB, environment: 'development'}),
    });
    assert.equal(keyBRes.status, 201);
    const keyB = (await keyBRes.json()) as {keyId: string; apiKey: string};

    // Machine api_key cannot access control-plane routes or mutate keys/projects/billing/settings/cache
    const apiKeyDeniedChecks: Array<{method: string; path: string; body?: unknown}> = [
      {method: 'GET', path: '/api/projects'},
      {method: 'POST', path: '/api/projects', body: {name: 'Machine Proj'}},
      {method: 'PATCH', path: `/api/projects/${projA}`, body: {name: 'Renamed By Key'}},
      {method: 'GET', path: '/api/billing/summary'},
      {method: 'POST', path: '/api/billing/checkout-intent', body: {planCode: 'PRO'}},
      {method: 'GET', path: '/api/settings'},
      {method: 'PATCH', path: '/api/settings', body: {name: 'Key Settings'}},
      {method: 'POST', path: '/api/keys', body: {label: 'Escalated'}},
      {method: 'PATCH', path: `/api/keys/${keyB.keyId}`, body: {label: 'Renamed'}},
      {method: 'POST', path: `/api/keys/${keyB.keyId}/rotate`},
      {method: 'POST', path: '/api/keys/revoke', body: {keyId: keyB.keyId}},
      {method: 'POST', path: '/api/keys/revoke', body: {keyId: keyA.keyId}},
      {method: 'POST', path: '/api/cache/invalidate', body: {all: true}},
      {method: 'GET', path: `/api/keys?projectId=${encodeURIComponent(projB)}`},
      {method: 'GET', path: `/api/history?projectId=${encodeURIComponent(projB)}`},
      {method: 'POST', path: '/api/retrieve', body: {url: targetUrl, projectId: projB}},
      {method: 'GET', path: `/api/requests/${encodeURIComponent(orgLevelRetrieveJson.requestId)}`},
    ];
    for (const chk of apiKeyDeniedChecks) {
      const r = await fetch(`${baseUrl}${chk.path}`, {
        method: chk.method,
        headers: {
          Authorization: `Bearer ${keyA.apiKey}`,
          ...(chk.body ? {'Content-Type': 'application/json'} : {}),
        },
        body: chk.body ? JSON.stringify(chk.body) : undefined,
      });
      assert.equal(r.status, 403, `Expected 403 for project api_key on ${chk.method} ${chk.path}`);
    }

    const listKeysForA = await fetch(`${baseUrl}/api/keys`, {
      headers: {Authorization: `Bearer ${keyA.apiKey}`},
    });
    assert.equal(listKeysForA.status, 200);
    const listKeysJson = (await listKeysForA.json()) as {keys: Array<{keyId: string; projectId: string}>};
    assert.equal(listKeysJson.keys.length, 1);
    assert.equal(listKeysJson.keys[0].keyId, keyA.keyId);

    // 3e. API key rotation at maxApiKeys quota (revokePrevious: false -> 403, revokePrevious: true -> 201)
    const mintedExtraKeys: Array<{keyId: string}> = [];
    for (let i = 3; i <= 10; i++) {
      const kRes = await fetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: {
          Cookie: ownerCookie,
          'X-CSRF-Token': ownerCsrf,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({label: `Quota Key ${i}`, projectId: projA, environment: 'development'}),
      });
      assert.equal(kRes.status, 201);
      mintedExtraKeys.push((await kRes.json()) as {keyId: string});
    }

    const overQuotaCreate = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Key 11', projectId: projA}),
    });
    assert.equal(overQuotaCreate.status, 403);

    const overQuotaOverlapRotate = await fetch(`${baseUrl}/api/keys/${keyA.keyId}/rotate`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({revokePrevious: false}),
    });
    assert.equal(overQuotaOverlapRotate.status, 403);

    const atomicRotateAtCap = await fetch(`${baseUrl}/api/keys/${keyA.keyId}/rotate`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({revokePrevious: true}),
    });
    assert.equal(atomicRotateAtCap.status, 201);
    const rotatedKeyA = (await atomicRotateAtCap.json()) as {keyId: string; apiKey: string};

    // Rename & revoke produce audit logs alongside created and rotated
    const renameAuditRes = await fetch(`${baseUrl}/api/keys/${rotatedKeyA.keyId}`, {
      method: 'PATCH',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({label: 'Alpha Rotated Label'}),
    });
    assert.equal(renameAuditRes.status, 200);

    const revokeAuditRes = await fetch(`${baseUrl}/api/keys/revoke`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({keyId: mintedExtraKeys[0].keyId}),
    });
    assert.equal(revokeAuditRes.status, 200);

    const settingsAuditRes = await fetch(`${baseUrl}/api/settings`, {
      headers: {Cookie: ownerCookie},
    });
    assert.equal(settingsAuditRes.status, 200);
    const settingsAuditJson = (await settingsAuditRes.json()) as {
      auditLogs: Array<{action: string}>;
    };
    const loggedActions = new Set(settingsAuditJson.auditLogs.map((a) => a.action));
    for (const expectedAction of [
      'api_key.created',
      'api_key.renamed',
      'api_key.rotated',
      'api_key.revoked',
    ]) {
      assert.ok(loggedActions.has(expectedAction), `Expected audit log entry for ${expectedAction}`);
    }

    // 3f. RBAC orgRole enforcement & membership removal revokes session (no defaultOrgId bypass)
    const memberReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name: 'B1 Member', email: memberEmail, password}),
    });
    assert.equal(memberReg.status, 201);
    const memberCookieOwn = extractCookieValue(memberReg.headers.get('set-cookie'), 'oz_customer_sess')!;
    const memberRegJson = (await memberReg.json()) as {
      user: {id: string};
      organization: {orgId: string};
    };
    const memberVerifyTok = dispatchedTokens.find(
      (d) => d.email === memberEmail && d.purpose === 'email_verification'
    )!.token;
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/verify-email`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({token: memberVerifyTok}),
        })
      ).status,
      200
    );

    persistentDb.upsertOrganizationMember(orgId, memberRegJson.user.id, 'member');
    const memberSess = await customerAuth.createSession({
      userId: memberRegJson.user.id,
      activeOrgId: orgId,
      userAgent: 'test-suite',
      ipAddress: '127.0.0.1',
    });
    const memberCookie = `oz_customer_sess=${encodeURIComponent(memberSess.rawToken)}`;

    assert.equal(
      (
        await fetch(`${baseUrl}/api/projects`, {
          method: 'POST',
          headers: {
            Cookie: memberCookie,
            'X-CSRF-Token': memberSess.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({name: 'Member Denied'}),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/settings`, {
          method: 'PATCH',
          headers: {
            Cookie: memberCookie,
            'X-CSRF-Token': memberSess.csrfToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({organizationName: 'Member Hijack'}),
        })
      ).status,
      403
    );

    // 3g. Benchmark tenant & project isolation
    const ownerRunId = `bench_owner_${suffix}`;
    persistentDb.saveBenchmarkRun(
      {
        runId: ownerRunId,
        tenantId: orgId,
        projectId: projA,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        datasetVersion: 'test-1.0',
        totalUrls: 1,
        successfulRetrievals: 1,
        failedRetrievals: 0,
        timeoutCount: 0,
        successRate: 1,
        avgLatencyMs: 25,
        p50LatencyMs: 25,
        p90LatencyMs: 25,
        p95LatencyMs: 25,
        p99LatencyMs: 25,
      },
      [
        {
          runId: ownerRunId,
          itemId: 'item-1',
          url: targetUrl,
          category: 'static_html',
          success: true,
          layer: 'LITE',
          latencyMs: 25,
          qualityScore: 0.9,
          cacheStatus: 'MISS',
          titleMatch: true,
        },
      ]
    );

    const ownerBenchHistory = await fetch(`${baseUrl}/api/benchmarks/history`, {
      headers: {Cookie: ownerCookie},
    });
    assert.equal(ownerBenchHistory.status, 200);
    const ownerBenchHistoryJson = (await ownerBenchHistory.json()) as {
      runs: Array<{runId: string}>;
    };
    assert.ok(ownerBenchHistoryJson.runs.some((r) => r.runId === ownerRunId));

    // Other tenant (member in their own default org) cannot see owner's benchmark run in history or detail
    const otherTenantBenchHistory = await fetch(`${baseUrl}/api/benchmarks/history`, {
      headers: {Cookie: memberCookieOwn},
    });
    assert.equal(otherTenantBenchHistory.status, 200);
    const otherTenantBenchJson = (await otherTenantBenchHistory.json()) as {
      runs: Array<{runId: string}>;
    };
    assert.equal(otherTenantBenchJson.runs.some((r) => r.runId === ownerRunId), false);

    const crossTenantBenchDetail = await fetch(
      `${baseUrl}/api/benchmarks/run/${encodeURIComponent(ownerRunId)}`,
      {headers: {Cookie: memberCookieOwn}}
    );
    assert.equal(crossTenantBenchDetail.status, 403);

    // Project B key cannot view Project A's benchmark run, while Project A's rotated key can
    const crossProjBenchDetail = await fetch(
      `${baseUrl}/api/benchmarks/run/${encodeURIComponent(ownerRunId)}`,
      {headers: {Authorization: `Bearer ${keyB.apiKey}`}}
    );
    assert.equal(crossProjBenchDetail.status, 403);

    const sameProjBenchDetail = await fetch(
      `${baseUrl}/api/benchmarks/run/${encodeURIComponent(ownerRunId)}`,
      {headers: {Authorization: `Bearer ${rotatedKeyA.apiKey}`}}
    );
    assert.equal(sameProjBenchDetail.status, 200);

    // Removing membership even on a user's defaultOrgId immediately invalidates their session
    const memberOwnSess = await customerAuth.createSession({
      userId: memberRegJson.user.id,
      activeOrgId: memberRegJson.organization.orgId,
      userAgent: 'test-suite',
      ipAddress: '127.0.0.1',
    });
    const memberOwnCookie = `oz_customer_sess=${encodeURIComponent(memberOwnSess.rawToken)}`;
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/me`, {headers: {Cookie: memberOwnCookie}})).status,
      200
    );
    persistentDb.removeOrganizationMember(memberRegJson.organization.orgId, memberRegJson.user.id);
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/me`, {headers: {Cookie: memberOwnCookie}})).status,
      401
    );

    // 3h. Auth token & session retention cleanup preserves valid rows and removes expired/old rows
    const expiredTokHash = crypto.createHash('sha256').update(`exp-${suffix}`).digest('hex');
    const validTokHash = crypto.createHash('sha256').update(`val-${suffix}`).digest('hex');
    persistentDb.saveAuthToken({
      tokenHash: expiredTokHash,
      userId: regJson.user.id,
      purpose: 'email_verification',
      expiresAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    persistentDb.saveAuthToken({
      tokenHash: validTokHash,
      userId: regJson.user.id,
      purpose: 'password_reset',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const expiredSessHash = crypto.createHash('sha256').update(`sess-exp-${suffix}`).digest('hex');
    const validSessHash = crypto.createHash('sha256').update(`sess-val-${suffix}`).digest('hex');
    persistentDb.saveCustomerSession({
      sessionId: `sess_clean_exp_${suffix}`,
      userId: regJson.user.id,
      tokenHash: expiredSessHash,
      activeOrgId: orgId,
      csrfToken: 'csrf_exp',
      userAgent: null,
      ipAddress: null,
      expiresAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    persistentDb.saveCustomerSession({
      sessionId: `sess_clean_val_${suffix}`,
      userId: regJson.user.id,
      tokenHash: validSessHash,
      activeOrgId: orgId,
      csrfToken: 'csrf_val',
      userAgent: null,
      ipAddress: null,
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });

    const cleanupRes = persistentDb.cleanupExpiredAuthState();
    assert.ok(cleanupRes.deletedTokens >= 1);
    assert.ok(cleanupRes.deletedSessions >= 1);
    assert.ok(persistentDb.getCustomerSessionByTokenHash(validSessHash));
    assert.equal(persistentDb.getCustomerSessionByTokenHash(expiredSessHash), null);
    assert.ok(persistentDb.consumeAuthToken(validTokHash, 'password_reset'));

    // 3i. Benchmark endpoints enforce monthly quota (402 QUOTA_EXCEEDED)
    persistentDb.updateSubscriptionMonthlyLimit(orgId, 0);
    const benchSingle = await fetch(`${baseUrl}/api/benchmark`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({url: targetUrl}),
    });
    assert.equal(benchSingle.status, 402);

    const benchRun = await fetch(`${baseUrl}/api/benchmarks/run`, {
      method: 'POST',
      headers: {
        Cookie: ownerCookie,
        'X-CSRF-Token': ownerCsrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({subsetCategories: ['static_html']}),
    });
    assert.equal(benchRun.status, 402);
  } finally {
    await Promise.allSettled([engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
    server.closeAllConnections?.();
    targetServer.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
  }
});

test('Registration productIntent persists on organization, stays backward compatible, and rejects invalid values', async () => {
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'test',
      ORIGINZERO_ADMIN_KEY: 'intent-test-admin-key-0123456789abcdef',
      ORIGINZERO_SESSION_SECRET: 'intent-test-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'intent-test-api-secret-0123456789abcdef',
      ORIGINZERO_APP_PUBLIC_URL: 'https://originzero.test',
    },
    ['node', 'server.ts']
  );

  const {app, engine, customerAuth, tenantRateLimiter} = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    allowLoopbackForTests: true,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = crypto.randomUUID().slice(0, 8);
  const modelsEmail = `models-${suffix}@originzero.test`;
  const defaultEmail = `default-${suffix}@originzero.test`;
  const invalidEmail = `invalid-${suffix}@originzero.test`;
  const password = 'StrongPass!2026Intent';

  try {
    // 1. Invalid productIntent must be rejected with 400
    const badRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Bad Intent',
        email: invalidEmail,
        password,
        productIntent: 'unknown_product',
      }),
    });
    assert.equal(badRes.status, 400);
    const badBody = (await badRes.json()) as {code?: string};
    assert.equal(badBody.code, 'VALIDATION_ERROR');

    // 2. Register with productIntent: 'models' persists intent on organization
    const modelsRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Studio Builder',
        email: modelsEmail,
        password,
        organizationName: `Studio Org ${suffix}`,
        productIntent: 'models',
      }),
    });
    assert.equal(modelsRegRes.status, 201);
    const modelsRegBody = (await modelsRegRes.json()) as any;
    assert.equal(modelsRegBody.organization?.productIntent, 'models');
    const modelsCookie = extractCookieValue(modelsRegRes.headers.get('set-cookie'), 'oz_customer_sess');
    assert.ok(modelsCookie);

    const persistedOrg = persistentDb.getOrganization(modelsRegBody.organization.orgId);
    assert.equal(persistedOrg?.productIntent, 'models');

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {Cookie: modelsCookie},
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as any;
    assert.equal(meBody.activeOrg?.productIntent, 'models');

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: modelsEmail, password}),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as any;
    assert.equal(loginBody.organizations?.[0]?.productIntent, 'models');

    // 3. Register without productIntent remains backward compatible (null)
    const defaultRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Legacy User',
        email: defaultEmail,
        password,
      }),
    });
    assert.equal(defaultRegRes.status, 201);
    const defaultRegBody = (await defaultRegRes.json()) as any;
    assert.equal(defaultRegBody.organization?.productIntent, null);
    const defaultOrg = persistentDb.getOrganization(defaultRegBody.organization.orgId);
    assert.equal(defaultOrg?.productIntent, null);

    // 4. SQLite write path normalizes invalid productIntent values to NULL
    const normUserId = `usr_norm_${suffix}`;
    const normOrgId = `org_norm_${suffix}`;
    persistentDb.createUser({
      id: normUserId,
      email: `norm-${suffix}@originzero.test`,
      name: 'Norm Tester',
      passwordHash: 'scrypt$00$00',
      role: 'customer',
      emailVerified: true,
      defaultOrgId: normOrgId,
    });
    persistentDb.createOrganizationWithOwner({
      orgId: normOrgId,
      name: `Norm Org ${suffix}`,
      slug: `norm-org-${suffix}`,
      ownerUserId: normUserId,
      productIntent: 'invalid_value' as unknown as 'agents',
    });
    const normOrg = persistentDb.getOrganization(normOrgId);
    assert.equal(normOrg?.productIntent, null);
  } finally {
    await Promise.allSettled([engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

