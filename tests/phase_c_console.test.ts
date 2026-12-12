import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createOriginZeroApp } from '../server.ts';
import { loadOriginZeroConfig } from '../server/config/env.ts';
import type { DispatchTokenHookPayload } from '../server/security/customerAuth.ts';

function extractCookieValue(setCookieHeader: string | null, cookieName: string): string | null {
  if (!setCookieHeader) return null;
  const parts = setCookieHeader.split(';')[0]?.trim() || '';
  const eqIdx = parts.indexOf('=');
  if (eqIdx <= 0) return null;
  if (parts.slice(0, eqIdx) !== cookieName) return null;
  return `${cookieName}=${parts.slice(eqIdx + 1)}`;
}

test('Phase C Control Plane: Change Password, Sanitized Settings, Individual Session Revocation, Portal Intent & Downgrade Checkout Validation', async () => {
  const dispatchedTokens: DispatchTokenHookPayload[] = [];
  const cfg = loadOriginZeroConfig(
    {
      NODE_ENV: 'production',
      ORIGINZERO_ADMIN_KEY: 'phase-c-admin-key-0123456789abcdef',
      ORIGINZERO_SESSION_SECRET: 'phase-c-session-secret-0123456789abcdef',
      ORIGINZERO_API_SECRET: 'phase-c-api-secret-0123456789abcdef',
      ORIGINZERO_APP_PUBLIC_URL: 'https://originzero.test',
    },
    ['node', 'server.ts']
  );

  const { app, engine, customerAuth, tenantRateLimiter } = await createOriginZeroApp({
    config: cfg,
    skipVite: true,
    enableRegistryScheduler: false,
    onDispatchAuthToken: (payload) => dispatchedTokens.push(payload),
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const suffix = crypto.randomUUID().slice(0, 8);
  const email = `phasec-${suffix}@originzero.test`;
  const pwd1 = 'InitialPass!2026C';
  const pwd2 = 'ChangedPass!2026C';

  try {
    // Register and verify customer
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'OriginZeroTestRunner/1.0',
      },
      body: JSON.stringify({
        name: 'Phase C User',
        email,
        password: pwd1,
        organizationName: `PhaseC Labs ${suffix}`,
      }),
    });
    assert.equal(regRes.status, 201);
    const cookie1 = extractCookieValue(regRes.headers.get('set-cookie'), 'oz_customer_sess')!;
    const regJson = (await regRes.json()) as { csrfToken: string };
    const csrf1 = regJson.csrfToken;

    const verifyEntry = dispatchedTokens.find(
      (t) => t.email === email && t.purpose === 'email_verification'
    );
    assert.ok(verifyEntry?.token);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: verifyEntry.token }),
        })
      ).status,
      200
    );

    // Create two more browser sessions to test individual revocation + change-password revocation
    const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'MobileSafari/18.0' },
      body: JSON.stringify({ email, password: pwd1 }),
    });
    assert.equal(login2Res.status, 200);
    const cookie2 = extractCookieValue(login2Res.headers.get('set-cookie'), 'oz_customer_sess')!;

    const login3Res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Firefox/132.0' },
      body: JSON.stringify({ email, password: pwd1 }),
    });
    assert.equal(login3Res.status, 200);
    const cookie3 = extractCookieValue(login3Res.headers.get('set-cookie'), 'oz_customer_sess')!;

    // Verify GET /api/settings strips raw ipAddress and exposes orgRole + securitySummary
    const settingsRes = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: cookie1 },
    });
    assert.equal(settingsRes.status, 200);
    const settingsJson = (await settingsRes.json()) as {
      orgRole: string;
      currentSessionId: string;
      securitySummary: { passwordHashing: string; sessionCookieHttpOnly: boolean };
      sessions: Array<{
        sessionId: string;
        deviceLabel: string;
        revokedAt: string | null;
        ipAddress?: string | null;
      }>;
    };
    assert.equal(settingsJson.orgRole, 'owner');
    assert.equal(settingsJson.securitySummary.sessionCookieHttpOnly, true);
    assert.ok(settingsJson.sessions.length >= 3);
    for (const s of settingsJson.sessions) {
      assert.equal('ipAddress' in s, false, 'GET /api/settings must not expose raw ipAddress');
      assert.ok(typeof s.deviceLabel === 'string' && s.deviceLabel.length > 0);
    }

    // Revoke one specific other session via DELETE /api/auth/sessions/:sessionId
    const targetOtherSession = settingsJson.sessions.find(
      (s) => s.sessionId !== settingsJson.currentSessionId && !s.revokedAt
    );
    assert.ok(targetOtherSession);
    const revokeOneRes = await fetch(
      `${baseUrl}/api/auth/sessions/${encodeURIComponent(targetOtherSession.sessionId)}`,
      {
        method: 'DELETE',
        headers: { Cookie: cookie1, 'X-CSRF-Token': csrf1 },
      }
    );
    assert.equal(revokeOneRes.status, 200);

    // Wrong current password rejected (403)
    const wrongPwdRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        Cookie: cookie1,
        'X-CSRF-Token': csrf1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ currentPassword: 'WrongPassword!123', newPassword: pwd2 }),
    });
    assert.equal(wrongPwdRes.status, 403);

    // Valid password change keeps current session cookie1 active and revokes remaining sessions
    const chPwdRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        Cookie: cookie1,
        'X-CSRF-Token': csrf1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ currentPassword: pwd1, newPassword: pwd2 }),
    });
    assert.equal(chPwdRes.status, 200);

    assert.equal(
      (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie1 } })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie2 } })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie3 } })).status,
      401
    );

    // Old password rejected, new password accepted
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd1 }),
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd2 }),
        })
      ).status,
      200
    );

    // Create project + API key and verify createdAt field exists on GET /api/keys
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        Cookie: cookie1,
        'X-CSRF-Token': csrf1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Console Test Proj', environment: 'development' }),
    });
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { projectId: string } };

    const keyRes = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        Cookie: cookie1,
        'X-CSRF-Token': csrf1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        label: 'Test Key',
        projectId: project.projectId,
        environment: 'development',
      }),
    });
    assert.equal(keyRes.status, 201);

    const listKeysRes = await fetch(`${baseUrl}/api/keys`, {
      headers: { Cookie: cookie1 },
    });
    assert.equal(listKeysRes.status, 200);
    const listKeysJson = (await listKeysRes.json()) as {
      keys: Array<{ keyId: string; createdAt: string; environment: string }>;
    };
    assert.ok(listKeysJson.keys.length >= 1);
    assert.ok(listKeysJson.keys[0].createdAt);

    // Billing summary includes portalConfigured and checkout/portal intents fail closed (503) without Stripe
    const billingRes = await fetch(`${baseUrl}/api/billing/summary`, {
      headers: { Cookie: cookie1 },
    });
    assert.equal(billingRes.status, 200);
    const billingJson = (await billingRes.json()) as {
      billingConfigured: boolean;
      portalConfigured: boolean;
    };
    assert.equal(billingJson.billingConfigured, false);
    assert.equal(billingJson.portalConfigured, false);

    const downgradeRes = await fetch(`${baseUrl}/api/billing/checkout-intent`, {
      method: 'POST',
      headers: {
        Cookie: cookie1,
        'X-CSRF-Token': csrf1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ planCode: 'FREE' }),
    });
    assert.equal(downgradeRes.status, 503);

    const portalRes = await fetch(`${baseUrl}/api/billing/portal-intent`, {
      method: 'POST',
      headers: {
        Cookie: cookie1,
        'X-CSRF-Token': csrf1,
      },
    });
    assert.equal(portalRes.status, 503);
  } finally {
    await Promise.allSettled([engine.close(), customerAuth.close(), tenantRateLimiter.close()]);
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
